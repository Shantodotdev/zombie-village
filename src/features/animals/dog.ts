import { PLAY_HALF } from "../ground/layout";
import { sfx } from "../player/audio";
import { createGround } from "./ground";
import {
  rand,
  Roamer,
  wrap,
  type Danger,
  type Gait,
  type Pasture,
} from "./roam";
import type { BeastRig } from "./beast-rig";

/**
 * The farm dog. It stays with the player, day and night. When one of the dead comes near, it puts
 * itself a few steps out towards it, faces that way and barks; if the thing closes in, it gets
 * behind the player and goes on barking.
 */

type State = "follow" | "bark";

const RULE = {
  hears: 25, // m from the player, zombies it barks at
  near: 3.5, // m from the dog, closer than this it gets behind the player
  post: 2.2, // m it stands out from the player towards what it barks at
  crumb: 1.5, // m between places of the player's way that it remembers
  crumbs: 60,
  lost: 45, // m behind, or held up this long (s), and it catches up unseen
  held: 6,
};
const THINK = 0.2;
const foe: Danger = { x: 0, y: 0, z: 0, d: 0 };
const close: Danger = { x: 0, y: 0, z: 0, d: 0 };

export class Dog extends Roamer {
  private state: State = "follow";
  private barks = 0;
  private barkIn = 0;
  /** Which way the last barking pointed. */
  private bearing = 0;
  private still = 0;
  private side = 1;
  private held = 0;
  /** Where the player has walked, oldest first: the way round whatever stands between. */
  private trail: { x: number; z: number }[] = [];

  constructor(
    rig: BeastRig,
    gait: Gait,
    private field: Pasture,
  ) {
    super(rig, gait);
    // it follows wherever the player can go
    this.range = PLAY_HALF - 2;
    this.ground = createGround(field.ctx, this.range);
  }

  private bark(): void {
    sfx.animal("dog", this.position, 1);
    this.rig.call(0.26);
  }

  private remember(x: number, z: number): void {
    const last = this.trail[this.trail.length - 1];
    const gone = last ? Math.hypot(x - last.x, z - last.z) : Infinity;
    if (gone < RULE.crumb) return;
    // moved there at once, as on a new game: the old way leads nowhere
    if (gone > 15) this.trail.length = 0;
    this.trail.push({ x, z });
    if (this.trail.length > RULE.crumbs) this.trail.shift();
  }

  /** Sets off for (x, z), by the player's own way if something is in between. */
  private head(x: number, z: number): void {
    const p = this.position;
    const ground = this.ground!;
    this.tx = x;
    this.tz = z;
    if (ground.open(p.x, p.z, x, z, 0.25)) return;
    for (let i = this.trail.length - 1; i >= 0; i--) {
      const c = this.trail[i]!;
      if (!ground.open(p.x, p.z, c.x, c.z, 0.25)) continue;
      this.tx = c.x;
      this.tz = c.z;
      return;
    }
  }

  /** Left too far behind: it turns up again behind the player, where nobody is looking. */
  private catchUp(): void {
    const { ctx } = this.field;
    const q = ctx.player.position;
    const f = ctx.player.forward;
    const back = Math.atan2(-f.x, -f.z);
    for (let i = 0; i < 12; i++) {
      const a = back + rand(-0.9, 0.9);
      const d = rand(7, 14);
      const x = q.x + Math.sin(a) * d;
      const z = q.z + Math.cos(a) * d;
      if (!this.ground!.free(x, z, 0.6)) continue;
      if (!this.ground!.open(q.x, q.z, x, z, 0.35)) continue;
      this.rig.place(x, z, a + Math.PI);
      this.yaw = this.aim = a + Math.PI;
      this.held = this.stuck = this.v = 0;
      return;
    }
  }

  private decide(): void {
    const { field, rig, position: p } = this;
    const { ctx, player } = field;
    const q = ctx.player.position;
    const dp = field.playerDistance(p.x, p.z);
    rig.lookOn = false;
    rig.alert = 0;
    rig.wag = 0;
    rig.pant = this.v > 1.2 ? 1 : 0;

    if (!ctx.player.alive) {
      this.want = 0;
      rig.sit = 1;
      return;
    }
    this.remember(q.x, q.z);

    const behind =
      (p.x - q.x) * ctx.player.forward.x + (p.z - q.z) * ctx.player.forward.z <
      0;
    this.held = this.stuck > 0.5 || dp > 20 ? this.held + THINK : 0;
    if (dp > RULE.lost || (this.held > RULE.held && (behind || dp > 30)))
      this.catchUp();

    // ---- zombies come first
    if (field.zombie(q.x, q.z, RULE.hears, foe)) {
      const n = foe.d || 1;
      const dx = (foe.x - q.x) / n;
      const dz = (foe.z - q.z) / n;
      const shy =
        foe.d < RULE.near + 1.5 || field.zombie(p.x, p.z, RULE.near, close);
      const out = shy ? -1.6 : Math.min(RULE.post, foe.d - 2.5);
      const bearing = Math.atan2(dx, dz);
      if (this.state !== "bark") {
        this.state = "bark";
        this.barks = 3;
        this.barkIn = 0.15;
      } else if (Math.abs(wrap(bearing - this.bearing)) > 1.2)
        // another side: it says so at once
        this.barkIn = Math.min(this.barkIn, 0.3);
      this.bearing = bearing;
      rig.look.set(foe.x, foe.y, foe.z);
      rig.lookOn = true;
      rig.alert = 1;
      rig.pant = 0;
      rig.sit = 0;
      rig.hurry = 2.5;
      const x = q.x + dx * out;
      const z = q.z + dz * out;
      const far = Math.hypot(x - p.x, z - p.z);
      this.head(x, z);
      // no room out there (a wall, a step): it barks from where it stands
      const there = far < 0.5 || (dp < 3.5 && !this.ground!.free(x, z, 0.3));
      this.want = there ? 0 : Math.min(this.gait.run, player.speed + far * 2);
      if (this.want > 0) field.steer(this, 0.7);
      return;
    }
    this.state = "follow";
    rig.hurry = 1;

    // ---- at heel, a little behind and to one side
    this.still = player.speed < 0.4 ? this.still + THINK : 0;
    const calm = player.speed < 0.4;
    rig.look.copy(q);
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
    const f = ctx.player.forward;
    const n = Math.hypot(f.x, f.z) || 1;
    const fx = f.x / n;
    const fz = f.z / n;
    const lag = calm ? -1.9 : 0.7;
    let x = q.x - fx * lag - fz * 1.5 * this.side;
    let z = q.z - fz * lag + fx * 1.5 * this.side;
    if (!this.ground!.free(x, z, 0.4)) {
      // no room on that side: the other one next time
      this.side = -this.side;
      x = q.x - fx * 1.6;
      z = q.z - fz * 1.6;
    }
    const left = Math.hypot(x - p.x, z - p.z);
    this.head(x, z);
    this.want =
      left < 0.4
        ? player.speed
        : Math.min(this.gait.run, player.speed * 0.9 + left * 1.1);
    rig.lookOn = left < 3;
    rig.wag = 0.6;
    field.steer(this, 0.7);
  }

  update(dt: number): void {
    const { field, rig } = this;
    this.think -= dt;
    if (this.think <= 0) {
      this.think += THINK;
      this.decide();
    }
    if (this.state === "bark") {
      if (this.want === 0 && this.v < 0.1)
        field.face(this, rig.look.x, rig.look.z, dt, 4);
      this.barkIn -= dt;
      if (this.barkIn <= 0 && field.ctx.player.alive) {
        this.bark();
        this.barks--;
        if (this.barks > 0) this.barkIn = rand(0.35, 0.6);
        else {
          this.barks = 1 + Math.floor(Math.random() * 3);
          this.barkIn = rand(2, 4.5);
        }
      }
    } else if (this.want === 0 && this.v < 0.1 && rig.sitting < 0.1)
      field.face(this, rig.look.x, rig.look.z, dt, 1.8);
    field.move(this, dt);
  }
}
