import { sfx } from "../player/audio";
import { HOUSES, PATHS } from "../ground/layout";
import { rand, type Danger, type Gait, type Pasture, Roamer } from "./roam";
import type { BeastRig } from "./beast-rig";

/**
 * Sheep and pigs. A flock is a handful of animals round an anchor that drifts from place to
 * place; each member grazes or roots near it, lambs keep to their mother, all run together.
 */

export interface FlockRules {
  kind: "sheep" | "pig";
  spread: number; // m, how far they stray from the anchor
  hop: [number, number]; // m, from one place to the next
  stay: [number, number]; // s, at one place
  fear: number; // m
  /** Middle of the part of the map they like, and how far they go from it (m). */
  home: [x: number, z: number, r: number];
  /** Keeps to houses and lanes. */
  village: boolean;
}

type State = "graze" | "stand" | "walk" | "rest" | "flee" | "watch" | "play";

const THINK = 0.3;
const danger: Danger = { x: 0, y: 0, z: 0, d: 0 };

export class Grazer extends Roamer {
  state: State = "graze";
  timer = rand(2, 12);
  creep = rand(1, 5);
  calm = 0;
  spook = -1;
  voice = rand(6, 40);
  constructor(
    rig: BeastRig,
    gait: Gait,
    /** The ewe this lamb belongs to. */
    readonly mother: Grazer | null,
  ) {
    super(rig, gait);
  }
}

export class Flock {
  readonly members: Grazer[] = [];
  private anchor: { x: number; z: number; timer: number };

  constructor(
    private field: Pasture,
    private rules: FlockRules,
    x: number,
    z: number,
  ) {
    this.anchor = { x, z, timer: rand(rules.stay[0], rules.stay[1]) };
  }

  add(m: Grazer): void {
    const a = (this.members.length * 2.4) % (Math.PI * 2);
    const r = m.mother ? 1.1 : this.rules.spread * 0.55;
    const from = m.mother ? m.mother.position : this.anchor;
    this.members.push(m);
    if (this.field.night) this.enter(m, "rest", rand(5, 20));
    else this.enter(m, "graze", m.timer);
    this.field.add(
      m,
      from.x + Math.cos(a) * r,
      from.z + Math.sin(a) * r,
      rand(-Math.PI, Math.PI),
    );
  }

  private enter(m: Grazer, state: State, time: number): void {
    m.state = state;
    m.timer = time;
    const { rig } = m;
    rig.graze = state === "graze" ? 1 : 0;
    rig.lie = state === "rest" ? 1 : 0;
    rig.sleepy = 0;
    rig.hurry = state === "flee" ? 3 : 1;
    if (state !== "walk" && state !== "flee" && state !== "play") m.want = 0;
  }

  private go(m: Grazer, x: number, z: number, state: State = "walk"): void {
    m.tx = x;
    m.tz = z;
    m.stuck = 0;
    this.enter(m, state, 5 + m.left / (m.gait.walk * 0.6));
  }

  /** How good a place is for them; -Infinity if they cannot stand there. */
  private rate(x: number, z: number): number {
    const { home, village } = this.rules;
    if (!this.field.ground.stopping(x, z, 1)) return -Infinity;
    let s = rand(0, 4);
    const out = Math.hypot(x - home[0], z - home[1]) - home[2];
    if (out > 0) s -= out * 0.8;
    if (village) {
      let near = 99;
      for (const h of HOUSES)
        near = Math.min(near, Math.hypot(x - h.x, z - h.z) - h.w / 2);
      for (const p of PATHS)
        for (const [px, pz] of p.pts)
          near = Math.min(near, Math.hypot(x - px, z - pz));
      s -= Math.max(0, near - 3) * 0.6;
    }
    return s;
  }

  private drift(): void {
    const { anchor, rules, field } = this;
    anchor.timer = rand(rules.stay[0], rules.stay[1]);
    let best = -Infinity;
    let bx = anchor.x;
    let bz = anchor.z;
    for (let i = 0; i < 16; i++) {
      const a = rand(-Math.PI, Math.PI);
      const r = rand(rules.hop[0], rules.hop[1]);
      const x = anchor.x + Math.sin(a) * r;
      const z = anchor.z + Math.cos(a) * r;
      const s = this.rate(x, z);
      if (s > best && field.ground.open(anchor.x, anchor.z, x, z, 0.5)) {
        best = s;
        bx = x;
        bz = z;
      }
    }
    anchor.x = bx;
    anchor.z = bz;
  }

  private newSpot(m: Grazer): void {
    const { ground } = this.field;
    const { spread } = this.rules;
    const c = m.mother?.position ?? this.anchor;
    const wide = m.mother ? 1.8 : spread;
    const p = m.position;
    for (let i = 0; i < 12; i++) {
      const a = rand(-Math.PI, Math.PI);
      const r = m.mother ? rand(0.9, wide) : Math.sqrt(Math.random()) * wide;
      const x = c.x + Math.sin(a) * r;
      const z = c.z + Math.cos(a) * r;
      if (!ground.stopping(x, z, 0.6)) continue;
      if (i < 8 && !ground.open(p.x, p.z, x, z, 0.35)) continue;
      let taken = false;
      for (const o of this.members)
        if (o !== m && Math.hypot(o.tx - x, o.tz - z) < 1) taken = true;
      if (!taken) return this.go(m, x, z);
    }
    this.enter(m, "graze", rand(2, 5));
  }

  private choose(m: Grazer): void {
    const { field, anchor, rules } = this;
    const p = m.position;
    const c = m.mother?.position ?? anchor;
    const off = Math.hypot(p.x - c.x, p.z - c.z);
    const far = off > (m.mother ? 2.6 : rules.spread + 1);
    if (far) return this.newSpot(m);
    if (field.night) return this.enter(m, "rest", rand(12, 30));
    const r = Math.random();
    // a lamb has its mad moments
    if (m.mother && r < 0.22) {
      const a = rand(-Math.PI, Math.PI);
      const x = p.x + Math.sin(a) * rand(3, 6);
      const z = p.z + Math.cos(a) * rand(3, 6);
      if (field.ground.free(x, z, 0.5)) return this.go(m, x, z, "play");
    }
    if (r < 0.38) this.newSpot(m);
    else if (r < 0.88) {
      this.enter(m, "graze", rand(8, 24));
      m.creep = rand(1, 4);
    } else this.enter(m, "stand", rand(3, 8));
  }

  private startle(m: Grazer): void {
    if (m.state !== "flee") {
      m.rig.startle();
      if (Math.random() < 0.4) this.speak(m);
    }
    m.calm = 0;
    this.enter(m, "flee", 8);
    this.field.away(m, danger, 15);
    // keep together: lean towards where the first of them is heading
    for (const o of this.members) {
      if (o === m) continue;
      if (o.state === "flee") {
        const x = m.tx * 0.5 + (o.tx + rand(-1.5, 1.5)) * 0.5;
        const z = m.tz * 0.5 + (o.tz + rand(-1.5, 1.5)) * 0.5;
        if (this.field.ground.free(x, z, 0.5)) {
          m.tx = x;
          m.tz = z;
        }
        break;
      }
    }
    for (const o of this.members)
      if (o !== m && o.state !== "flee" && o.spook < 0)
        if (o.position.distanceToSquared(m.position) < 90)
          o.spook = rand(0.05, 0.45);
  }

  private speak(m: Grazer): void {
    const kind = m.mother ? "lamb" : this.rules.kind;
    sfx.animal(kind, m.position);
    m.rig.call(kind === "pig" ? 0.6 : 0.95);
    m.voice = rand(15, 45) * (this.field.night ? 5 : 1);
  }

  private decide(m: Grazer): void {
    const { field, rules } = this;
    const { rig, position: p } = m;
    const scared =
      field.zombie(p.x, p.z, rules.fear, danger) ||
      field.charged(p.x, p.z, 7, danger);
    if (scared) {
      rig.look.set(danger.x, danger.y, danger.z);
      if (m.state !== "flee" || m.left < 1.5 || m.stuck > 0.6) this.startle(m);
      m.calm = 0;
    } else if (m.state === "flee") {
      m.calm += THINK;
      if (m.left < 1.2 || m.calm > 4 || m.stuck > 0.8) {
        this.anchor.x += (p.x - this.anchor.x) * 0.5;
        this.anchor.z += (p.z - this.anchor.z) * 0.5;
        if (!field.ground.free(this.anchor.x, this.anchor.z, 0.8)) {
          this.anchor.x = p.x;
          this.anchor.z = p.z;
        }
        this.enter(m, "watch", rand(3, 7));
      }
    }

    const dp = field.playerDistance(p.x, p.z);
    rig.alert = 0;
    rig.lookOn = false;
    if (m.state === "flee" || m.state === "watch") {
      rig.alert = 1;
      rig.lookOn = m.state === "watch";
    } else if (dp < 5 && rig.sleepy < 0.5 && m.state !== "play") {
      rig.look.copy(field.ctx.player.position);
      rig.lookOn = dp < 3.4 || m.state !== "graze";
      rig.alert = dp < 3.4 ? 0.8 : 0.4;
      rig.graze = m.state === "graze" && dp > 3.4 ? 1 : 0;
      if (dp < 1.5 && field.player.speed > 0.3 && m.v < 0.2 && !rig.lying) {
        field.away(m, asDanger(field.ctx.player.position), 3.2);
        this.go(m, m.tx, m.tz);
      }
    } else rig.graze = m.state === "graze" ? 1 : 0;
    rig.chewing =
      m.state === "graze" ||
      ((m.state === "stand" || m.state === "rest") &&
        !rig.sleepy &&
        Math.sin(rig.clock * 0.3) > 0);
    rig.wag = m.state === "play" || (m.mother && dp < 4) ? 1 : 0;

    if (m.state === "walk" || m.state === "flee" || m.state === "play") {
      field.steer(m, m.state === "flee" ? 0.9 : 1.2);
      if (m.state === "flee") m.want = m.gait.run;
      else if (m.state === "play") m.want = m.gait.run * 0.8;
      else {
        // hurry after the others when left behind
        const late = m.left > 7 ? 1.5 : 1;
        m.want = m.gait.walk * late * Math.min(1, 0.4 + m.left * 0.6);
      }
      if (m.state !== "flee" && (m.left < 0.5 || m.stuck > 1.2)) this.choose(m);
    } else if (m.state === "graze") {
      m.creep -= THINK;
      if (m.creep <= 0) {
        const on = m.want === 0 && rig.graze > 0;
        m.want = on ? m.gait.walk * 0.32 : 0;
        m.creep = on ? rand(1.2, 3) : rand(2, 7);
        if (on) m.aim = m.yaw + rand(-1, 1);
      }
      if (m.want > 0) {
        const s = Math.sin(m.aim) * 0.9;
        const c = Math.cos(m.aim) * 0.9;
        if (!field.ground.free(p.x + s, p.z + c, 0.35)) m.aim += 0.8;
      }
    }

    if (m.state === "rest") {
      if (!field.night && field.ctx.time?.phase !== "dawn") this.choose(m);
      else if (m.timer <= 0) {
        m.timer = rand(12, 35);
        rig.sleepy = Math.random() < 0.55 ? 1 : 0;
      }
    } else if (m.timer <= 0) this.choose(m);
    else if (field.night && m.state !== "flee" && m.timer > 8)
      m.timer = rand(0, 8);
  }

  update(dt: number): void {
    const { field, anchor } = this;
    if (!field.night) {
      anchor.timer -= dt;
      if (anchor.timer <= 0) this.drift();
    }
    for (const m of this.members) {
      m.timer -= dt;
      m.think -= dt;
      m.voice -= dt;
      if (m.voice <= 0) {
        if (m.rig.sleepy) m.voice = 20;
        else this.speak(m);
      }
      if (m.spook >= 0) {
        m.spook -= dt;
        if (m.spook < 0) this.startle(m);
      }
      if (m.think <= 0) {
        m.think += THINK;
        this.decide(m);
      }
      field.move(m, dt);
    }
  }
}

const asked: Danger = { x: 0, y: 0, z: 0, d: 0 };
function asDanger(p: { x: number; y: number; z: number }): Danger {
  asked.x = p.x;
  asked.y = p.y;
  asked.z = p.z;
  return asked;
}
