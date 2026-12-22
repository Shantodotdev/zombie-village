import * as THREE from "three";
import type { GameContext } from "../../core/types";
import { POND } from "../ground/layout";
import { impact } from "../effects/impact";
import { sfx } from "../player/audio";
import type { Ground } from "./ground";
import type { BirdRig } from "./bird-rig";
import type { Dangers } from "./bird-fear";

/**
 * What the ducks are up to: they paddle about the pond together, dabble, tip up, go ashore for
 * a while to graze and preen, and make for open water when somebody comes too close.
 */

const { clamp, damp, smoothstep } = THREE.MathUtils;
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

const T = {
  paddle: 0.34, // m/s
  hurry: 1.25,
  walk: 0.3,
  waddle: 1.0,
  afloat: 0.13, // m of water that carries a duck
  think: 0.25,
  apart: 0.75,
};
const DETOURS = [0, 0.5, -0.5, 1, -1, 1.7, -1.7, 2.5, -2.5];

type State =
  | "swim"
  | "float"
  | "dabble"
  | "upend"
  | "preen"
  | "ashore"
  | "graze"
  | "stand"
  | "flee"
  | "sleep";

export interface Raft {
  /** Where they gather now. */
  x: number;
  z: number;
  next: number;
  /** Lily pads to swim round: x, z, radius of each. */
  pads: Float32Array;
  /** Seconds until a ring may be drawn again; the pond has room for a few only. */
  ring: number;
}

export class Duck {
  state: State = "swim";
  readonly position = new THREE.Vector3();
  private timer = rand(1, 5);
  private think = rand(0, T.think);
  private tx = 0;
  private tz = 0;
  private aim = 0;
  private want = 0;
  private wet = 1;
  /** With less time left than this it pushes through the lily pads. */
  private late = 0;
  private stroke = 0;
  private voice = rand(5, 40);
  private bedtime = rand(0.4, 0.7);
  private byNight: "bank" | "water";

  constructor(
    private ctx: GameContext,
    readonly rig: BirdRig,
    private raft: Raft,
    private flock: Duck[],
    index: number,
    private ground: Ground,
    private danger: Dangers,
  ) {
    this.byNight = index % 5 < 3 ? "bank" : "water";
    rig.x = raft.x + Math.cos(index * 2.4) * (0.7 + index * 0.35);
    rig.z = raft.z + Math.sin(index * 2.4) * (0.7 + index * 0.35);
    rig.yaw = this.aim = rand(-3, 3);
    this.tx = rig.x;
    this.tz = rig.z;
    this.medium(1);
  }

  /** Metres of water at x, z; negative on land. */
  private depth(x: number, z: number): number {
    const w = this.ctx.terrain.waterAt(x, z);
    return w === null ? -1 : w - this.ctx.terrain.heightAt(x, z);
  }

  private inPond(x: number, z: number): boolean {
    // the river has water too
    return Math.hypot(x - POND.x, z - POND.z) < POND.rx * 1.25;
  }

  private pad(x: number, z: number): boolean {
    const a = this.raft.pads;
    for (let i = 0; i < a.length; i += 3) {
      const dx = a[i]! - x;
      const dz = a[i + 1]! - z;
      const r = a[i + 2]! + 0.16;
      if (dx * dx + dz * dz < r * r) return true;
    }
    return false;
  }

  private deep(x: number, z: number): boolean {
    return this.inPond(x, z) && this.depth(x, z) > 0.28 && !this.pad(x, z);
  }

  /** Low, open ground near the water. */
  private bank(x: number, z: number): boolean {
    if (!this.inPond(x, z) || this.depth(x, z) > -0.5) return false;
    return this.ground.free(x, z, 0.25);
  }

  private passable(x: number, z: number): boolean {
    return this.depth(x, z) > 0 || this.ground.free(x, z, 0.2);
  }

  private enter(state: State, time: number): void {
    this.state = state;
    this.timer = time;
    const r = this.rig;
    r.feed = state === "dabble" || state === "graze" ? 1 : 0;
    r.upend = state === "upend" ? 1 : 0;
    r.preen = state === "preen" ? (Math.random() < 0.5 ? 1 : -1) : 0;
    r.sit = 0;
    r.sleep = 0;
    r.alert = 0;
    r.flap = 0;
    if (state !== "swim" && state !== "ashore" && state !== "flee")
      this.want = 0;
  }

  private go(state: "swim" | "ashore", x: number, z: number): void {
    this.tx = x;
    this.tz = z;
    const d = Math.hypot(x - this.rig.x, z - this.rig.z);
    this.enter(state, 4 + d / (T.walk * 0.6));
    this.late = this.timer * 0.35;
  }

  private crowd(x: number, z: number): number {
    let d = Infinity;
    for (const o of this.flock)
      if (o !== this) d = Math.min(d, Math.hypot(o.tx - x, o.tz - z));
    return d;
  }

  /** The flock moves on; whoever thinks first picks the place. */
  private drift(): void {
    const g = this.raft;
    for (let k = 0; k < 12; k++) {
      const a = rand(-Math.PI, Math.PI);
      const r = Math.sqrt(Math.random());
      const x = POND.x + Math.cos(a) * r * POND.rx * 0.8;
      const z = POND.z + Math.sin(a) * r * POND.rx * 0.8;
      if (!this.deep(x, z)) continue;
      g.x = x;
      g.z = z;
      break;
    }
    g.next = rand(25, 60);
  }

  private swimOff(): void {
    const g = this.raft;
    const r = this.rig;
    for (let k = 0; k < 10; k++) {
      const a = rand(-Math.PI, Math.PI);
      const d = rand(0.3, 3.2);
      const x = g.x + Math.sin(a) * d;
      const z = g.z + Math.cos(a) * d;
      if (!this.deep(x, z) || this.crowd(x, z) < T.apart) continue;
      this.go("swim", x, z);
      return;
    }
    this.go("swim", g.x, g.z);
    if (this.wet > 0.5 && Math.hypot(g.x - r.x, g.z - r.z) < 1)
      this.enter("float", rand(2, 5));
  }

  private goAshore(): boolean {
    const r = this.rig;
    let best = Infinity;
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2 + rand(-0.1, 0.1);
      // outward from the middle until the ground is dry
      for (let d = 6; d < POND.rx * 1.2; d += 0.5) {
        const x = POND.x + Math.cos(a) * d;
        const z = POND.z + Math.sin(a) * d;
        if (this.depth(x, z) >= 0) continue;
        const gx = x + Math.cos(a) * rand(0.4, 1.8);
        const gz = z + Math.sin(a) * rand(0.4, 1.8);
        if (!this.bank(gx, gz) || this.crowd(gx, gz) < 0.5) break;
        // where others are already, or close by
        let score = Math.hypot(gx - r.x, gz - r.z);
        for (const o of this.flock)
          if (o !== this && o.wet < 0.5)
            score = Math.min(score, Math.hypot(o.rig.x - gx, o.rig.z - gz));
        if (score < best) {
          best = score;
          this.tx = gx;
          this.tz = gz;
        }
        break;
      }
    }
    if (best === Infinity) return false;
    this.go("ashore", this.tx, this.tz);
    return true;
  }

  private night(): boolean {
    return (this.ctx.time?.nightFactor ?? 0) > this.bedtime;
  }

  private choose(): void {
    const r = this.rig;
    const wet = this.wet > 0.5;
    if (this.night()) {
      if ((this.byNight === "bank") === wet && this.byNight === "bank") {
        if (this.goAshore()) return;
      }
      this.enter("sleep", rand(4, 12));
      return;
    }
    const roll = Math.random();
    if (wet) {
      const g = this.raft;
      if (Math.hypot(g.x - r.x, g.z - r.z) > 4.5 || roll < 0.36) this.swimOff();
      else if (roll < 0.6) this.enter("dabble", rand(3, 8));
      else if (roll < 0.7 && this.deep(r.x, r.z))
        this.enter("upend", rand(3, 6));
      else if (roll < 0.8) this.enter("preen", rand(4, 9));
      else if (roll < 0.86) {
        this.enter("float", rand(1.5, 3));
        r.shake();
        r.flap = 1; // stands up in the water and beats its wings
        this.timer = 1.1;
      } else if (roll < 0.94 || !this.goAshore())
        this.enter("float", rand(2, 7));
    } else if (roll < 0.35) this.enter("graze", rand(3, 9));
    else if (roll < 0.55) this.enter("stand", rand(2, 6));
    else if (roll < 0.75) this.enter("preen", rand(4, 10));
    else if (roll < 0.88) {
      const a = rand(-Math.PI, Math.PI);
      const x = r.x + Math.sin(a) * 1.5;
      const z = r.z + Math.cos(a) * 1.5;
      if (this.bank(x, z)) this.go("ashore", x, z);
      else this.enter("stand", rand(1, 3));
    } else this.swimOff();
  }

  private flee(): void {
    const r = this.rig;
    const d = this.danger;
    const fresh = this.state !== "flee";
    this.enter("flee", rand(2.5, 4.5));
    r.alert = 1;
    if (fresh) {
      r.flap = 1;
      if (Math.random() < 0.6) this.speak(1);
    }
    // the deep spot that puts most water between them
    let best = -Infinity;
    for (let k = 0; k < 14; k++) {
      const a = rand(-Math.PI, Math.PI);
      const q = Math.sqrt(Math.random()) * POND.rx * 0.85;
      const x = POND.x + Math.cos(a) * q;
      const z = POND.z + Math.sin(a) * q;
      if (!this.deep(x, z)) continue;
      const go = Math.hypot(x - r.x, z - r.z);
      const cos =
        ((x - r.x) * (d.x - r.x) + (z - r.z) * (d.z - r.z)) /
        (go * Math.hypot(d.x - r.x, d.z - r.z) + 1e-3);
      const score =
        Math.min(Math.hypot(x - d.x, z - d.z), 14) - go * 0.25 - cos * 5;
      if (score > best) {
        best = score;
        this.tx = x;
        this.tz = z;
      }
    }
  }

  private speak(gain = 1): void {
    this.voice = rand(15, 45);
    this.rig.call();
    sfx.animal("duck", this.position, gain);
  }

  private decide(): void {
    const r = this.rig;
    const d = this.danger;
    const asleep = this.state === "sleep";
    const q = this.ctx.player?.position;
    const dp = q ? Math.hypot(q.x - r.x, q.z - r.z) : 99;
    let scared = d.look(r.x, r.z, asleep ? 0.6 : 1, 1.6);
    if (q && dp < (asleep ? 1.4 : 2.6)) {
      scared = true;
      d.x = q.x;
      d.z = q.z;
    }
    if (scared) {
      if (this.state !== "flee" || this.timer < 1) this.flee();
    } else if (this.state === "flee" && this.timer <= 0) {
      this.enter(this.wet > 0.5 ? "float" : "stand", rand(2, 5));
      r.alert = 0.7;
      r.shake();
    }
    r.lookOn = dp < 9 && !asleep;
    if (q && r.lookOn) r.look.copy(q);
    if (this.state === "flee" && this.timer < 3) r.flap = 0;

    if ((this.raft.next -= T.think / 5) <= 0) this.drift();

    if (
      this.state === "swim" ||
      this.state === "ashore" ||
      this.state === "flee"
    ) {
      const dx = this.tx - r.x;
      const dz = this.tz - r.z;
      const dist = Math.hypot(dx, dz);
      let sx = dx / Math.max(dist, 1e-3);
      let sz = dz / Math.max(dist, 1e-3);
      for (const o of this.flock) {
        if (o === this) continue;
        const ox = r.x - o.rig.x;
        const oz = r.z - o.rig.z;
        const l = Math.hypot(ox, oz);
        if (l > 1 || l < 1e-3) continue;
        sx += (ox / l) * (1 - l);
        sz += (oz / l) * (1 - l);
      }
      const base = Math.atan2(sx, sz);
      this.aim = base;
      for (const off of DETOURS) {
        const a = base + off;
        const s = Math.sin(a);
        const c = Math.cos(a);
        if (
          this.passable(r.x + s * 0.7, r.z + c * 0.7) &&
          (this.timer < this.late ||
            (!this.pad(r.x + s * 0.35, r.z + c * 0.35) &&
              !this.pad(r.x + s * 0.7, r.z + c * 0.7)))
        ) {
          this.aim = a;
          break;
        }
      }
      const wet = this.wet > 0.5;
      this.want =
        this.state === "flee"
          ? wet
            ? T.hurry
            : T.waddle
          : (wet ? T.paddle : T.walk) * Math.min(1, 0.3 + dist);
      if (dist < 0.25 && this.state !== "flee") this.choose();
      else if (this.timer <= 0 && this.state !== "flee") this.choose();
    } else if (asleep) {
      if (!this.night()) this.choose();
      else {
        r.sit = this.wet < 0.5 ? 1 : 0;
        if (this.timer <= 0) {
          r.sleep = Math.random() < 0.88 ? 1 : 0;
          this.timer = r.sleep ? rand(15, 60) : rand(1, 4);
        }
      }
    } else {
      if (this.state === "dabble" && Math.random() < 0.25) {
        this.want = this.want > 0 ? 0 : 0.12;
        this.aim = r.yaw + rand(-0.7, 0.7);
      }
      if (this.night()) this.timer = Math.min(this.timer, rand(0, 3));
      if (this.timer <= 0) this.choose();
    }
  }

  private medium(dt: number): void {
    const r = this.rig;
    const depth = this.depth(r.x, r.z);
    const w = this.ctx.terrain.waterAt(r.x, r.z);
    if (w !== null) r.water = w;
    const to = smoothstep(depth, T.afloat * 0.55, T.afloat * 1.15);
    this.wet = damp(this.wet, to, 9, dt);
    r.swim = this.wet > 0.985 ? 1 : this.wet < 0.015 ? 0 : this.wet;
    this.position.set(
      r.x,
      depth > 0 ? r.water : this.ctx.terrain.heightAt(r.x, r.z) + 0.2,
      r.z,
    );
  }

  update(dt: number, heard: boolean): void {
    const r = this.rig;
    this.timer -= dt;
    this.think -= dt;
    if (this.think <= 0) {
      this.think += T.think;
      if (this.think < 0) this.think = 0;
      this.decide();
    }
    const flee = this.state === "flee";
    const diff = wrap(this.aim - r.yaw);
    r.v = damp(
      r.v,
      this.want * (0.3 + 0.7 * Math.max(0, Math.cos(diff))),
      this.wet > 0.5 ? (this.want > r.v ? 2.2 : 0.9) : 6,
      dt,
    );
    const turn = (flee ? 3.4 : 1.5) * dt;
    if (this.want > 0 || this.wet < 0.5)
      r.yaw = wrap(r.yaw + clamp(diff * Math.min(1, dt * 5), -turn, turn));
    if (r.v > 0.005) {
      r.x += Math.sin(r.yaw) * r.v * dt;
      r.z += Math.cos(r.yaw) * r.v * dt;
      if (this.wet < 0.5) {
        PROBE.x = r.x;
        PROBE.z = r.z;
        if (this.ctx.collision.resolve(PROBE, 0.16)) {
          r.x = PROBE.x;
          r.z = PROBE.z;
        }
      }
    }
    this.medium(dt);

    // ---- rings on the water, more of them the livelier it is
    this.stroke +=
      dt *
      (r.v * 2.2 +
        (this.state === "dabble" || this.state === "upend" ? 0.9 : 0.12) +
        (r.flap ? 3 : 0));
    if (this.stroke > 1 && this.wet > 0.6 && this.raft.ring <= 0 && heard) {
      this.stroke = rand(0, 0.3);
      this.raft.ring = 0.3;
      const f = this.state === "dabble" ? 0.2 : -0.06;
      impact.ring(
        r.x + Math.sin(r.yaw) * f,
        r.z + Math.cos(r.yaw) * f,
        clamp(0.26 + r.v * 0.45 + (r.flap ? 0.25 : 0), 0.26, 0.8),
      );
    }

    this.voice -= dt;
    if (this.voice <= 0) {
      this.voice = rand(15, 45);
      if (heard && this.state !== "sleep" && !r.upend) this.speak(0.8);
    }
  }
}

const PROBE = { x: 0, z: 0 };
