import * as THREE from "three";
import type { GameContext } from "../../core/types";
import {
  CROP_FIELD,
  GARDENS,
  HOUSES,
  SQUARE,
  type HouseSpot,
} from "../ground/layout";
import { impact } from "../effects/impact";
import { sfx } from "../player/audio";
import type { Ground } from "./ground";
import type { BirdRig } from "./bird-rig";
import type { Dangers } from "./bird-fear";

/**
 * What the chickens are up to. They live in small groups that drift about a yard: pecking,
 * scratching, preening, a dust bath now and then. They run from anything fast, and at night
 * they sit down in a row against the nearest house wall.
 */

const { clamp, damp } = THREE.MathUtils;
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

const T = {
  walk: 0.42, // m/s
  run: 2.7,
  yard: 9, // m, how far a group drifts from home
  spread: 2.6, // m, how loosely it hangs together
  think: 0.2, // s between decisions
  radius: 0.13,
};
/** Headings tried when something is in the way, nearest first. */
const DETOURS = [0, 0.5, -0.5, 1, -1, 1.6, -1.6, 2.3, -2.3];
const UP = new THREE.Vector3(0, 1, 0);

type State =
  "peck" | "walk" | "look" | "preen" | "dust" | "flee" | "home" | "roost";

export interface Group {
  /** Middle of its yard. */
  x: number;
  z: number;
  /** Where the group is heading now. */
  ax: number;
  az: number;
  next: number;
  wall: HouseSpot;
}

export function makeGroup(x: number, z: number): Group {
  let wall = HOUSES[0]!;
  let best = Infinity;
  for (const h of HOUSES) {
    const d = Math.hypot(h.x - x, h.z - z);
    if (h.style !== "shed" && d < best) {
      best = d;
      wall = h;
    }
  }
  return { x, z, ax: x, az: z, next: 0, wall };
}

export class Hen {
  state: State = "look";
  readonly position = new THREE.Vector3();
  private timer = rand(1, 6);
  private think = rand(0, T.think);
  private tx = 0;
  private tz = 0;
  private aim = 0;
  private want = 0;
  private vy = 0;
  private stuck = 0;
  private bed = false;
  private bedtime = rand(0.35, 0.62);
  private voice = rand(3, 40);
  private hops = 0;
  private puff = 0;

  constructor(
    private ctx: GameContext,
    readonly rig: BirdRig,
    private group: Group,
    private flock: Hen[],
    private index: number,
    private ground: Ground,
    private danger: Dangers,
    private rooster: boolean,
  ) {
    const p = { x: group.x, z: group.z };
    for (let k = 0; k < 40; k++) {
      p.x = group.x + Math.cos(index * 2.4 + k) * (0.8 + k * 0.12);
      p.z = group.z + Math.sin(index * 2.4 + k) * (0.8 + k * 0.12);
      if (this.room(p.x, p.z) && this.apart(p.x, p.z) > 0.5) break;
    }
    rig.x = p.x;
    rig.z = p.z;
    rig.yaw = this.aim = rand(-3, 3);
    this.tx = p.x;
    this.tz = p.z;
    this.sync();
    const at = this.position;
    ctx.crowd.add({
      kind: "bird",
      at: {
        get x() {
          return rig.x;
        },
        set x(v) {
          rig.x = v;
        },
        get z() {
          return rig.z;
        },
        set z(v) {
          rig.z = v;
        },
        get y() {
          return at.y;
        },
      },
      radius: 0.13,
      half: 0,
      yaw: () => rig.yaw,
      firm: () => (rig.air > 0.25 ? 0 : 0.03),
    });
    if (this.dark()) this.toBed(true);
  }

  private dark(): boolean {
    return (this.ctx.time?.nightFactor ?? 0) > this.bedtime;
  }

  /** Room for a chicken: nothing solid, no water, not the fire. */
  private room(x: number, z: number, r = T.radius + 0.05): boolean {
    if (Math.hypot(x - SQUARE.x, z - SQUARE.z) < 2.6) return false;
    return this.ground.free(x, z, r);
  }

  private yard(x: number, z: number): boolean {
    for (const f of [CROP_FIELD, ...GARDENS])
      if (x > f.x0 && x < f.x1 && z > f.z0 && z < f.z1) return false;
    return this.room(x, z);
  }

  /** Distance to the nearest other chicken. */
  private apart(x: number, z: number): number {
    let d = Infinity;
    for (const o of this.flock)
      if (o !== this) d = Math.min(d, Math.hypot(o.rig.x - x, o.rig.z - z));
    return d;
  }

  private enter(state: State, time: number): void {
    this.state = state;
    this.timer = time;
    const r = this.rig;
    r.feed = state === "peck" ? 1 : 0;
    r.preen = state === "preen" ? (Math.random() < 0.5 ? 1 : -1) : 0;
    r.dust = state === "dust" ? 1 : 0;
    r.sit = state === "dust" || state === "roost" ? 1 : 0;
    r.sleep = 0;
    if (state !== "flee") {
      r.flap = 0;
      r.alert = state === "look" ? 0.45 : 0;
    }
    if (state !== "walk" && state !== "flee" && state !== "home") this.want = 0;
  }

  private walkTo(x: number, z: number): void {
    this.tx = x;
    this.tz = z;
    this.stuck = 0;
    const d = Math.hypot(x - this.rig.x, z - this.rig.z);
    this.enter("walk", 2 + d / (T.walk * 0.6));
  }

  /** The group moves on every now and then; whoever thinks first picks the place. */
  private drift(): void {
    const g = this.group;
    for (let k = 0; k < 8; k++) {
      const a = rand(-Math.PI, Math.PI);
      const r = Math.sqrt(Math.random()) * T.yard;
      const x = g.x + Math.sin(a) * r;
      const z = g.z + Math.cos(a) * r;
      if (!this.yard(x, z) || !this.ground.open(g.ax, g.az, x, z, 0.3))
        continue;
      g.ax = x;
      g.az = z;
      break;
    }
    g.next = rand(18, 45);
  }

  private choose(): void {
    if (this.dark()) {
      this.toBed(false);
      return;
    }
    const r = this.rig;
    const g = this.group;
    const away = Math.hypot(r.x - g.ax, r.z - g.az);
    const roll = Math.random();
    if (away > T.spread * 1.6 || roll < 0.42) {
      for (let k = 0; k < 8; k++) {
        const near = away < T.spread * 1.6 && Math.random() < 0.6;
        const a = rand(-Math.PI, Math.PI);
        const d = near ? rand(0.4, 1.6) : rand(0.2, T.spread);
        const x = (near ? r.x : g.ax) + Math.sin(a) * d;
        const z = (near ? r.z : g.az) + Math.cos(a) * d;
        if (this.yard(x, z) && this.apart(x, z) > 0.42) {
          this.walkTo(x, z);
          return;
        }
      }
      this.enter("look", rand(1, 2));
    } else if (roll < 0.84) {
      this.enter("peck", rand(3, 11));
    } else if (roll < 0.91) {
      this.enter("look", rand(1.5, 4));
      if (Math.random() < 0.4) r.shake();
    } else if (roll < 0.975 || this.rooster) {
      this.enter("preen", rand(4, 9));
    } else this.enter("dust", rand(8, 16));
  }

  // ---------------------------------------------------------------- night

  /** A place in the row along a side or back wall of the group's house. */
  private toBed(now: boolean): void {
    const r = this.rig;
    if (!this.bed) {
      const h = this.group.wall;
      const c = Math.cos(h.rot);
      const s = Math.sin(h.rot);
      let best = -Infinity;
      for (let k = 0; k < 26; k++) {
        const side = k % 3; // 0, 1 = gable ends, 2 = back
        const slot = (this.index % 5) * 0.34 + Math.floor(k / 3) * 0.3;
        const along = (side === 2 ? h.w : h.d) / 2 - 0.7 - slot;
        const off = (side === 2 ? h.d : h.w) / 2 + 0.42 + (k % 2) * 0.12;
        const lx = side === 2 ? along : side === 0 ? off : -off;
        const lz = side === 2 ? -off : -along;
        const x = h.x + lx * c + lz * s;
        const z = h.z - lx * s + lz * c;
        if (!this.room(x, z, 0.24)) continue;
        let crowd = Infinity;
        for (const o of this.flock)
          if (o !== this && o.bed)
            crowd = Math.min(crowd, Math.hypot(o.tx - x, o.tz - z));
        if (crowd < 0.31) continue;
        const score =
          (crowd < 1 ? 3 : 0) -
          Math.hypot(x - this.group.x, z - this.group.z) * 0.6 -
          k * 0.05;
        if (score > best) {
          best = score;
          this.tx = x;
          this.tz = z;
        }
      }
      this.bed = true;
      if (best === -Infinity) {
        this.tx = r.x;
        this.tz = r.z;
      }
    }
    this.stuck = 0;
    if (now) {
      r.x = this.tx;
      r.z = this.tz;
      this.settle();
    } else this.enter("home", 60);
  }

  private settle(): void {
    this.enter("roost", rand(2, 8));
    // side by side, facing away from the wall
    const h = this.group.wall;
    this.aim = Math.atan2(this.rig.x - h.x, this.rig.z - h.z) + rand(-0.5, 0.5);
  }

  // ---------------------------------------------------------------- fright

  private flee(): void {
    const r = this.rig;
    const d = this.danger;
    if (this.state !== "flee") {
      r.shake();
      if (Math.random() < 0.5) this.speak(1, 4);
      this.hops = Math.random() < 0.75 ? 1 + Math.floor(rand(0, 3)) : 0;
    }
    this.enter("flee", rand(1.1, 2.4));
    r.alert = 1;
    this.bed = false;
    const away = Math.atan2(r.x - d.x, r.z - d.z) + rand(-0.8, 0.8);
    this.aim = away;
    for (const off of DETOURS) {
      const a = away + off;
      if (
        this.room(r.x + Math.sin(a) * 1.2, r.z + Math.cos(a) * 1.2) &&
        this.room(r.x + Math.sin(a) * 2.4, r.z + Math.cos(a) * 2.4)
      ) {
        this.aim = a;
        break;
      }
    }
    this.tx = r.x + Math.sin(this.aim) * 4;
    this.tz = r.z + Math.cos(this.aim) * 4;
    this.want = T.run * rand(0.85, 1.1);
  }

  private speak(gain = 1, next = rand(15, 45)): void {
    this.voice = next;
    this.rig.call();
    sfx.animal("hen", this.position, gain);
  }

  // ---------------------------------------------------------------- thinking

  private decide(): void {
    const r = this.rig;
    const d = this.danger;
    const asleep = this.state === "roost";
    const near = d.look(r.x, r.z, asleep ? 0.45 : 1);
    if (near) {
      if (this.state !== "flee" || this.timer < 0.6) this.flee();
    } else if (this.state === "flee" && this.timer <= 0) {
      this.enter("look", rand(1.5, 4));
      r.alert = 1;
      if (Math.random() < 0.5) r.shake();
    }

    // someone standing about is worth an eye, and room is made for him
    const q = this.ctx.player?.position;
    const dp = q ? Math.hypot(q.x - r.x, q.z - r.z) : 99;
    r.lookOn = dp < 5 && this.state !== "roost";
    if (q && r.lookOn) r.look.copy(q);
    if (q && dp < 1.1 && this.state !== "flee" && !asleep) {
      const a = Math.atan2(r.x - q.x, r.z - q.z) + rand(-0.5, 0.5);
      const x = r.x + Math.sin(a) * 1.3;
      const z = r.z + Math.cos(a) * 1.3;
      if (this.room(x, z)) this.walkTo(x, z);
    }

    const g = this.group;
    if ((g.next -= T.think / 3) <= 0) this.drift();

    if (this.state === "walk" || this.state === "home") {
      const dx = this.tx - r.x;
      const dz = this.tz - r.z;
      const dist = Math.hypot(dx, dz);
      const base = Math.atan2(dx, dz);
      this.aim = base;
      if (dist > 0.35)
        for (const off of DETOURS) {
          const a = base + off * (this.index % 2 ? 1 : -1);
          const s = Math.sin(a);
          const c = Math.cos(a);
          if (
            this.room(r.x + s * 0.4, r.z + c * 0.4) &&
            this.room(r.x + s * 0.9, r.z + c * 0.9)
          ) {
            this.aim = a;
            break;
          }
        }
      this.want = T.walk * (this.state === "home" ? 1.35 : 1);
      this.stuck = r.v < 0.05 ? this.stuck + T.think : 0;
      if (
        dist < (this.state === "home" ? 0.2 : 0.12) ||
        this.stuck > 3 ||
        this.timer <= 0
      ) {
        if (this.state === "home") this.settle();
        else if (Math.random() < 0.7) this.enter("peck", rand(3, 9));
        else this.choose();
      }
    } else if (this.state === "roost") {
      if (!this.dark() && this.ctx.time.phase !== "night") {
        if (this.timer <= 0) {
          this.bed = false;
          this.enter("look", rand(1, 3));
          r.shake();
        }
      } else if (this.timer <= 0) {
        // mostly fast asleep, now and then an eye opens
        r.sleep = Math.random() < 0.85 ? 1 : 0.3;
        this.timer = r.sleep === 1 ? rand(12, 50) : rand(1, 4);
      }
    } else if (this.state === "peck") {
      if (this.dark()) this.timer = Math.min(this.timer, 1);
      // a step or two while feeding, a scratch, back to it
      const roll = Math.random();
      if (this.want > 0) {
        if (roll < 0.4) this.want = 0;
      } else if (roll < 0.05) {
        this.want = 0.14;
        this.aim = r.yaw + rand(-1, 1);
        if (
          !this.room(
            r.x + Math.sin(this.aim) * 0.4,
            r.z + Math.cos(this.aim) * 0.4,
          )
        )
          this.want = 0;
      } else if (roll < 0.09) {
        r.rake();
        this.puff = 0.45;
        r.feed = 0;
      } else if (roll < 0.3) r.feed = 1;
      if (this.timer <= 0) this.choose();
    } else if (this.state !== "flee" && this.timer <= 0) this.choose();
  }

  private sync(): void {
    const r = this.rig;
    this.position.set(
      r.x,
      this.ctx.terrain.heightAt(r.x, r.z) + r.air + 0.2,
      r.z,
    );
  }

  /** `heard`: near enough for anyone to notice. */
  update(dt: number, heard: boolean): void {
    const r = this.rig;
    this.timer -= dt;
    this.think -= dt;
    if (this.think <= 0) {
      this.think += T.think;
      if (this.think < 0) this.think = 0;
      this.decide();
    }

    // ---- moving
    const flee = this.state === "flee";
    const diff = wrap(this.aim - r.yaw);
    const want = this.want * (flee ? 1 : Math.max(0, Math.cos(diff)));
    r.v = damp(r.v, want, flee ? 9 : 7, dt);
    if (Math.abs(diff) > 0.02) {
      const max = (flee ? 9 : 3.2) * dt;
      r.yaw = wrap(r.yaw + clamp(diff * Math.min(1, dt * 12), -max, max));
    }
    if (r.v > 0.01) {
      r.x += Math.sin(r.yaw) * r.v * dt;
      r.z += Math.cos(r.yaw) * r.v * dt;
      this.elbow(dt);
      if (this.ctx.collision.resolve(PROBE.set(r), T.radius)) {
        r.x = PROBE.x;
        r.z = PROBE.z;
        if (flee) this.aim += rand(-1, 1) * 0.4;
      }
    }

    // ---- fluttering hops
    if (r.air > 0 || this.vy > 0) {
      this.vy -= 5.2 * dt; // the wings carry part of the weight
      r.air = Math.max(0, r.air + this.vy * dt);
      if (r.air === 0) this.vy = 0;
    } else if (flee && this.hops > 0 && Math.random() < dt * 4) {
      this.hops--;
      this.vy = rand(1.1, 2);
    }
    r.flap = r.air > 0 || (flee && this.timer > 0.9 && r.v > 1.8) ? 1 : 0;

    // ---- dust
    if (heard && (this.puff > 0 || this.state === "dust")) {
      this.puff -= dt;
      if (Math.random() < dt * (this.state === "dust" ? 1.8 : 4)) {
        this.sync();
        this.position.y -= 0.18;
        impact.burst("dust", this.position, UP, 2);
      }
    }
    this.sync();

    // ---- voices
    this.voice -= dt;
    if (this.voice <= 0) {
      this.voice = rand(15, 45);
      if (this.rooster || this.state === "roost" || !heard) return;
      this.speak(0.8);
    }
  }

  /** Chickens give way to each other. */
  private elbow(dt: number): void {
    const r = this.rig;
    const room = this.state === "home" ? 0.27 : 0.36;
    for (const o of this.flock) {
      if (o === this) continue;
      const dx = r.x - o.rig.x;
      const dz = r.z - o.rig.z;
      const d = Math.hypot(dx, dz);
      if (d > room || d < 1e-4) continue;
      const k = ((room - d) / d) * Math.min(1, dt * 6);
      r.x += dx * k;
      r.z += dz * k;
    }
  }
}

const PROBE = {
  x: 0,
  z: 0,
  set(r: { x: number; z: number }) {
    this.x = r.x;
    this.z = r.z;
    return this;
  },
};
