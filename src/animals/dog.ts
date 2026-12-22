import { sfx } from "../player/audio";
import { FIRE } from "../world/village/bonfire";
import { rand, Roamer, type Danger, type Gait, type Pasture } from "./roam";
import type { BeastRig } from "./beastRig";

/**
 * The farm dog. By day it trots about, calls on villagers and cows, and tags along with the
 * player for a while; at night it lies by the fire and barks at zombies from a safe distance.
 */

type State =
  | "stand"
  | "trot" // to somewhere
  | "visit" // to someone, then a while with them
  | "sniff"
  | "sit"
  | "follow"
  | "lie"
  | "bark"
  | "run"; // from a zombie

const RULE = {
  hears: 25, // m, zombies it barks at
  near: 9, // m, closer than this it backs off
  calls: 12, // m, player it comes to
  company: [28, 55] as const, // s
  apart: [45, 100] as const, // s until it comes again
  fire: 3.3, // m from the flames
};
const THINK = 0.2;
const foe: Danger = { x: 0, y: 0, z: 0, d: 0 };

export class Dog extends Roamer {
  private state: State = "stand";
  private timer = 3;
  private alone = 8; // s until it seeks the player
  private friend: { x: number; z: number } | null = null;
  private barks = 0;
  private barkIn = 0;
  private still = 0;
  private side = 1;
  private hush = 0;

  constructor(
    rig: BeastRig,
    gait: Gait,
    private field: Pasture,
  ) {
    super(rig, gait);
  }

  private enter(state: State, time: number): void {
    this.state = state;
    this.timer = time;
    this.stuck = 0;
    const { rig } = this;
    rig.sit = state === "sit" ? 1 : 0;
    rig.lie = state === "lie" ? 1 : 0;
    rig.graze = state === "sniff" ? 1 : 0;
    rig.sleepy = 0;
    rig.hurry = state === "run" || state === "bark" ? 2.5 : 1;
    const moves =
      state === "trot" ||
      state === "visit" ||
      state === "follow" ||
      state === "run";
    if (!moves) this.want = 0;
  }

  private bark(gain = 1): void {
    sfx.animal("dog", this.position, gain);
    this.rig.call(0.26);
  }

  private wander(): void {
    const { ctx, ground, night } = this.field;
    const p = this.position;
    this.friend = null;
    if (night) {
      // a warm place by the fire, on the side it comes from
      const a = Math.atan2(p.x - FIRE.x, p.z - FIRE.z) + rand(-0.5, 0.5);
      for (let i = 0; i < 14; i++) {
        const b = a + (i % 2 ? i : -i) * 0.22;
        const x = FIRE.x + Math.sin(b) * RULE.fire;
        const z = FIRE.z + Math.cos(b) * RULE.fire;
        if (!ground.free(x, z, 0.5)) continue;
        this.tx = x;
        this.tz = z;
        if (this.left < 0.9) this.enter("lie", rand(20, 60));
        else this.enter("trot", 60);
        return;
      }
    }
    const r = Math.random();
    if (r < 0.45 && ctx.villagers) {
      const out = ctx.villagers.people.filter(
        (v) =>
          (v.state === "busy" || v.state === "walk") &&
          v.position.distanceTo(p) < 70,
      );
      const v = out[Math.floor(Math.random() * out.length)];
      if (v) {
        this.friend = v.position;
        return this.enter("visit", 40);
      }
    }
    if (r > 0.88 && ctx.herd?.length) {
      const c = ctx.herd[Math.floor(Math.random() * ctx.herd.length)]!;
      if (c.position.distanceTo(p) < 50) {
        this.friend = c.position;
        return this.enter("visit", 30);
      }
    }
    for (let i = 0; i < 16; i++) {
      const home = Math.hypot(p.x, p.z) > 38 && Math.random() < 0.7;
      const a = home
        ? Math.atan2(-p.x, -p.z) + rand(-0.8, 0.8)
        : rand(-3.1, 3.1);
      const d = rand(6, 22);
      const x = p.x + Math.sin(a) * d;
      const z = p.z + Math.cos(a) * d;
      if (!ground.stopping(x, z, 0.6)) continue;
      if (i < 12 && !ground.open(p.x, p.z, x, z, 0.35)) continue;
      this.tx = x;
      this.tz = z;
      return this.enter("trot", 5 + d);
    }
    this.enter("sniff", 3);
  }

  private rest(): void {
    const r = Math.random();
    if (r < 0.4) this.enter("sniff", rand(3, 7));
    else if (r < 0.7) this.enter("sit", rand(6, 16));
    else if (r < 0.82) this.enter("lie", rand(12, 25));
    else this.enter("stand", rand(2, 5));
  }

  private decide(): void {
    const { field, rig, position: p } = this;
    const { ctx } = field;
    const dp = field.playerDistance(p.x, p.z);
    rig.lookOn = false;
    rig.alert = 0;
    rig.wag = 0;
    rig.pant = this.v > 1.2 || this.state === "sit" ? 1 : 0;

    // ---- zombies come first
    if (field.zombie(p.x, p.z, RULE.hears, foe)) {
      rig.look.set(foe.x, foe.y, foe.z);
      rig.alert = 1;
      rig.pant = 0;
      const running = this.state === "run";
      if (foe.d < RULE.near || (running && foe.d < 14)) {
        if (!running || this.left < 1.5 || this.stuck > 0.5) {
          this.enter("run", 9);
          field.away(this, foe, 14);
        }
        this.want = this.gait.run;
        field.steer(this, 0.8);
      } else {
        if (this.state !== "bark") {
          this.enter("bark", 9);
          this.barks = 3;
          this.barkIn = 0.3;
        }
        rig.lookOn = true;
      }
      return;
    }
    if (this.state === "bark" || this.state === "run")
      this.enter("stand", rand(2, 4));

    // ---- the player
    const { player } = field;
    this.still = player.speed < 0.4 ? this.still + THINK : 0;
    const day = !field.night;
    if (
      day &&
      this.alone <= 0 &&
      dp < RULE.calls &&
      this.state !== "follow" &&
      ctx.player.alive
    ) {
      this.enter("follow", rand(...RULE.company));
      this.side = Math.random() < 0.5 ? 1 : -1;
      if (this.hush <= 0) this.bark(0.7);
      this.hush = 20;
    }
    if (this.state === "follow") {
      const q = ctx.player.position;
      rig.look.copy(q);
      if (this.timer <= 0 || dp > 40 || field.night) {
        this.alone = rand(...RULE.apart);
        return this.wander();
      }
      // at heel, a little behind and to one side
      const f = ctx.player.forward;
      const n = Math.hypot(f.x, f.z) || 1;
      const fx = f.x / n;
      const fz = f.z / n;
      const calm = player.speed < 0.4;
      if (calm && dp < 3) {
        // waits, looking up
        this.want = 0;
        rig.lookOn = true;
        rig.wag = 1;
        rig.sit = this.still > 1.6 && dp > 1 ? 1 : 0;
        rig.pant = 1;
        return;
      }
      rig.sit = 0;
      const back = calm ? -1.9 : 0.7;
      this.tx = q.x - fx * back - fz * 1.5 * this.side;
      this.tz = q.z - fz * back + fx * 1.5 * this.side;
      if (!field.ground.free(this.tx, this.tz, 0.4)) {
        this.tx = q.x - fx * 1.6;
        this.tz = q.z - fz * 1.6;
      }
      const left = this.left;
      this.want =
        left < 0.4
          ? player.speed
          : Math.min(this.gait.run, player.speed * 0.9 + left * 1.1);
      rig.lookOn = left < 3;
      rig.wag = 0.6;
      field.steer(this, 0.7);
      return;
    }

    if (dp < 5 && this.state !== "trot" && !rig.sleepy) {
      rig.look.copy(ctx.player.position);
      rig.lookOn = this.state !== "sniff";
      rig.wag = 0.7;
    }

    // ---- its own business
    if (this.state === "visit" && this.friend) {
      this.tx = this.friend.x;
      this.tz = this.friend.z;
      if (this.left < 1.9) {
        this.want = 0;
        rig.look.set(this.tx, p.y + 1.5, this.tz);
        rig.lookOn = true;
        rig.wag = 1;
        rig.sit = this.v < 0.1 && this.timer < 30 ? 1 : 0;
        if (this.timer > 14) this.timer = Math.min(this.timer, rand(14, 24));
      } else {
        rig.sit = 0;
        this.want = Math.min(this.gait.walk, 0.6 + this.left * 0.4);
        field.steer(this, 0.8);
        if (this.stuck > 1.2) this.wander();
      }
    } else if (this.state === "trot") {
      field.steer(this, 0.8);
      this.want = this.gait.walk * Math.min(1, 0.35 + this.left * 0.5);
      if (this.left < 0.5 || this.stuck > 1.2) {
        if (field.night && this.left < 1.2) this.enter("lie", rand(20, 60));
        else if (this.stuck > 1.2) this.wander();
        else this.rest();
      }
    } else if (
      this.state === "lie" &&
      this.timer <= 0 &&
      field.night &&
      Math.hypot(p.x - FIRE.x, p.z - FIRE.z) < 5
    ) {
      this.timer = rand(15, 40);
      rig.sleepy = Math.random() < 0.6 ? 1 : 0;
    }
    if (this.timer <= 0) this.wander();
  }

  update(dt: number): void {
    const { field, rig } = this;
    this.timer -= dt;
    this.alone -= dt;
    this.hush -= dt;
    this.think -= dt;
    if (this.think <= 0) {
      this.think += THINK;
      this.decide();
    }
    if (this.state === "bark") {
      field.face(this, rig.look.x, rig.look.z, dt);
      this.barkIn -= dt;
      if (this.barkIn <= 0) {
        this.bark();
        this.barks--;
        if (this.barks > 0) this.barkIn = rand(0.35, 0.6);
        else {
          this.barks = 1 + Math.floor(Math.random() * 4);
          this.barkIn = rand(2.5, 6);
        }
      }
    } else if (
      (this.state === "follow" || this.state === "visit") &&
      this.want === 0 &&
      this.v < 0.1 &&
      rig.sitting < 0.1
    )
      field.face(this, rig.look.x, rig.look.z, dt, 1.8);
    field.move(this, dt);
  }
}
