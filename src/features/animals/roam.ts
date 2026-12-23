import * as THREE from "three";
import type { Body } from "../../core/crowd";
import type { Damageable, GameContext } from "../../core/types";
import type { BeastRig } from "./beast-rig";
import { createGround, type Ground } from "./ground";

/** Walking about, shared by the sheep, pigs and dog: steering, room for each other, posing. */

const { clamp, damp } = THREE.MathUtils;

export const rand = (a: number, b: number) => a + Math.random() * (b - a);
export const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Headings tried when something is in the way, nearest first. */
const DETOURS = [0, 0.45, -0.45, 0.9, -0.9, 1.4, -1.4, 2.1, -2.1];

export interface Gait {
  walk: number; // m/s
  run: number;
  /** Tightest arc it walks (m). */
  arc: number;
  accel: number;
  /** Body = two circles, this far before and behind the middle, of this radius (m). */
  half: number;
  radius: number;
}

export class Roamer {
  readonly position: THREE.Vector3;
  yaw = 0;
  v = 0;
  /** Speed and heading wanted. */
  want = 0;
  aim = 0;
  tx = 0;
  tz = 0;
  /** Seconds without getting on although it wants to. */
  stuck = 0;
  think = Math.random() * 0.3;
  owed = 0;
  skip = 0;
  body?: Body;
  /** Where this one may go, if not where the others do. */
  ground?: Ground;
  range?: number;
  constructor(
    readonly rig: BeastRig,
    readonly gait: Gait,
  ) {
    this.position = rig.root.position;
  }

  get left(): number {
    return Math.hypot(this.tx - this.position.x, this.tz - this.position.z);
  }
}

export interface Danger {
  x: number;
  y: number;
  z: number;
  d: number;
}

export class Pasture {
  readonly all: Roamer[] = [];
  readonly ground: Ground;
  /** Speed (m/s) and direction of the player. */
  readonly player = { vx: 0, vz: 0, speed: 0 };
  private last = { x: 0, z: 0, seen: false };
  private probe = { x: 0, z: 0 };
  private frame = 0;

  constructor(
    readonly ctx: GameContext,
    readonly range: number,
  ) {
    this.ground = createGround(ctx, range);
  }

  get night(): boolean {
    return (this.ctx.time?.nightFactor ?? 0) > 0.55;
  }

  add(r: Roamer, x: number, z: number, yaw: number): void {
    r.skip = this.all.length;
    this.all.push(r);
    r.body = this.ctx.crowd.add({
      kind: "beast",
      at: r.position,
      radius: r.gait.radius,
      half: r.gait.half,
      yaw: () => r.yaw,
      // lying down it stays put; otherwise a pig is harder to move than a lamb
      firm: () => (r.rig.lying > 0 ? 6 : r.gait.radius * r.gait.radius * 8),
    });
    // the wished-for place, or the nearest one with room
    let px = x;
    let pz = z;
    for (let k = 0; k < 80 && !this.ground.free(px, pz, 0.6); k++) {
      px = x + Math.cos(k * 2.4) * k * 0.25;
      pz = z + Math.sin(k * 2.4) * k * 0.25;
    }
    r.yaw = r.aim = yaw;
    r.tx = px;
    r.tz = pz;
    r.rig.place(px, pz, yaw);
    this.ctx.scene.add(r.rig.root);
    for (let k = 0; k < 3; k++) r.rig.update(0.05);
  }

  playerDistance(x: number, z: number): number {
    const q = this.ctx.player?.position;
    return q ? Math.hypot(q.x - x, q.z - z) : 999;
  }

  /** Closest living zombie within `r`; false if there is none. */
  zombie(x: number, z: number, r: number, out: Danger): boolean {
    out.d = r;
    let found = false;
    for (const d of this.ctx.damageables as Set<Damageable>) {
      if (!d.alive || !("prey" in d)) continue;
      const p = d.root.position;
      const dist = Math.hypot(p.x - x, p.z - z);
      if (dist >= out.d) continue;
      found = true;
      out.d = dist;
      out.x = p.x;
      out.y = p.y + 1.6;
      out.z = p.z;
    }
    return found;
  }

  /** The player running straight at this place from within `r`. */
  charged(x: number, z: number, r: number, out: Danger): boolean {
    const q = this.ctx.player?.position;
    const { vx, vz, speed } = this.player;
    if (!q || speed < 4.3) return false;
    const d = Math.hypot(q.x - x, q.z - z);
    if (d > r || (x - q.x) * vx + (z - q.z) * vz < 0.6 * d * speed)
      return false;
    out.d = d;
    out.x = q.x;
    out.y = q.y;
    out.z = q.z;
    return true;
  }

  /** Somewhere to run to, away from a danger. Writes into the roamer's target. */
  away(r: Roamer, from: Danger, far: number): void {
    const p = r.position;
    const base = Math.atan2(p.x - from.x, p.z - from.z);
    let best = -Infinity;
    for (let i = 0; i < 11; i++) {
      const a = base + (i - 5) * 0.4;
      const d = i % 2 ? far * 0.65 : far;
      const x = p.x + Math.sin(a) * d;
      const z = p.z + Math.cos(a) * d;
      if (!this.ground.free(x, z, 0.6)) continue;
      let s = Math.hypot(x - from.x, z - from.z) - Math.abs(i - 5) * 0.5;
      if (this.zombie(x, z, 12, scan)) s -= (12 - scan.d) * 1.4;
      if (!this.ground.open(p.x, p.z, x, z, 0.35)) s -= 6;
      if (s > best) {
        best = s;
        r.tx = x;
        r.tz = z;
      }
    }
  }

  /** Points the roamer at its target, round obstacles and past the others. */
  steer(r: Roamer, room: number): void {
    const p = r.position;
    const ground = r.ground ?? this.ground;
    const dist = Math.max(r.left, 1e-3);
    let sx = (r.tx - p.x) / dist;
    let sz = (r.tz - p.z) / dist;
    const shy = (x: number, z: number, reach: number, k: number) => {
      const ox = p.x - x;
      const oz = p.z - z;
      const d = Math.hypot(ox, oz);
      if (d > reach || d < 1e-3) return;
      sx += (ox / d) * (reach - d) * k;
      sz += (oz / d) * (reach - d) * k;
    };
    for (const o of this.all)
      if (o !== r) shy(o.position.x, o.position.z, room, 0.6);
    const herd = this.ctx.herd;
    if (herd)
      for (const c of herd) shy(c.position.x, c.position.z, room + 1.1, 0.5);
    way.x = sx;
    way.z = sz;
    if (r.body) this.ctx.crowd.steer(r.body, way); // round people
    const base = Math.atan2(way.x, way.z);
    r.aim = base;
    const near = 0.7 + r.v * 0.35;
    for (const off of DETOURS) {
      const s = Math.sin(base + off);
      const c = Math.cos(base + off);
      if (
        ground.free(p.x + s * near, p.z + c * near, 0.3) &&
        (dist < near * 2.2 ||
          ground.free(p.x + s * near * 2, p.z + c * near * 2, 0.35))
      ) {
        r.aim = base + off;
        break;
      }
    }
  }

  /** Speed, turning and moving on. */
  move(r: Roamer, dt: number): void {
    const { rig, gait } = r;
    if (rig.lying > 0 || rig.sitting > 0.3) {
      r.v = 0;
      return;
    }
    const diff = wrap(r.aim - r.yaw);
    const slow = 0.35 + 0.65 * Math.max(0, Math.cos(diff * 0.8));
    r.v += clamp(r.want * slow - r.v, -gait.accel * 1.8 * dt, gait.accel * dt);
    if (r.v < 0.02) {
      r.stuck = 0;
      return;
    }
    const p = r.position;
    const turn = r.v / (gait.arc + r.v * 0.22);
    r.yaw = wrap(r.yaw + clamp(diff * 3, -turn, turn) * dt);
    const ox = p.x;
    const oz = p.z;
    p.x += Math.sin(r.yaw) * r.v * dt;
    p.z += Math.cos(r.yaw) * r.v * dt;
    const { terrain } = this.ctx;
    const nx = p.x + Math.sin(r.yaw) * gait.half;
    const nz = p.z + Math.cos(r.yaw) * gait.half;
    if (terrain.waterAt(nx, nz) !== null && terrain.waterAt(ox, oz) === null) {
      // stops at the bank
      p.x = ox;
      p.z = oz;
      r.v = Math.min(r.v, 0.3);
      r.stuck += dt * 2;
      return;
    }
    const x = p.x;
    const z = p.z;
    this.solid(r);
    const back = Math.hypot(p.x - x, p.z - z);
    r.stuck = back > r.v * dt * 0.5 ? r.stuck + dt : Math.max(0, r.stuck - dt);
  }

  /** Turns on the spot, stepping. */
  face(r: Roamer, x: number, z: number, dt: number, rate = 2.4): void {
    const p = r.position;
    const d = wrap(Math.atan2(x - p.x, z - p.z) - r.yaw);
    if (Math.abs(d) > 0.25)
      r.yaw = wrap(r.yaw + clamp(d * 3, -rate, rate) * dt);
    r.aim = r.yaw;
  }

  private push(r: Roamer, dx: number, dz: number, end: number): void {
    const p = r.position;
    p.x += dx * 0.6;
    p.z += dz * 0.6;
    const side = dx * Math.cos(r.yaw) - dz * Math.sin(r.yaw);
    r.yaw = wrap(r.yaw + ((side * end) / (r.gait.half * 2)) * 0.6);
  }

  /** Walls, trees, water's edge. */
  private solid(r: Roamer): void {
    const { half, radius } = r.gait;
    const { probe } = this;
    const range = r.range ?? this.range;
    for (let k = -1; k <= 1; k += 2) {
      const x = r.position.x + Math.sin(r.yaw) * half * k;
      const z = r.position.z + Math.cos(r.yaw) * half * k;
      probe.x = clamp(x, -range, range);
      probe.z = clamp(z, -range, range);
      this.ctx.collision.resolve(probe, radius);
      if (probe.x !== x || probe.z !== z)
        this.push(r, probe.x - x, probe.z - z, k);
    }
  }

  /** Keeps a circle at (x,z) out of the body; `soft` 0..1 is how fast it gives way. */
  private shove(
    r: Roamer,
    x: number,
    z: number,
    min: number,
    soft: number,
  ): boolean {
    let hit = false;
    for (let k = -1; k <= 1; k += 2) {
      const dx = r.position.x + Math.sin(r.yaw) * r.gait.half * k - x;
      const dz = r.position.z + Math.cos(r.yaw) * r.gait.half * k - z;
      const d = Math.hypot(dx, dz);
      if (d >= min || d < 1e-4) continue;
      const f = ((min - d) / d) * soft;
      this.push(r, dx * f, dz * f, k);
      hit = true;
    }
    return hit;
  }

  private separate(dt: number): void {
    const soft = Math.min(1, dt * 9);
    const { all } = this;
    const q = this.ctx.player?.position;
    const herd = this.ctx.herd;
    for (let i = 0; i < all.length; i++) {
      const a = all[i]!;
      const p = a.position;
      let hit = false;
      if (q && Math.abs(q.x - p.x) < 2 && Math.abs(q.z - p.z) < 2)
        hit = this.shove(
          a,
          q.x,
          q.z,
          a.gait.radius + 0.34,
          Math.min(1, dt * 14),
        );
      for (let j = 0; j < all.length; j++) {
        const b = all[j]!;
        if (j === i || p.distanceToSquared(b.position) > 3) continue;
        const min = a.gait.radius + b.gait.radius;
        // two bodies crossed over each other push at both ends alike: part the middles
        const gx = p.x - b.position.x;
        const gz = p.z - b.position.z;
        const gap = Math.hypot(gx, gz);
        if (gap < min && a.rig.lying === 0) {
          const f = ((min - gap) / Math.max(gap, 0.02)) * soft * 0.6;
          p.x += (gx + (i > j ? 0.01 : -0.01)) * f;
          p.z += gz * f;
          hit = true;
        }
        for (let k = -1; k <= 1; k += 2)
          hit =
            this.shove(
              a,
              b.position.x + Math.sin(b.yaw) * b.gait.half * k,
              b.position.z + Math.cos(b.yaw) * b.gait.half * k,
              min,
              soft * (a.rig.lying > 0 ? 0 : 0.5),
            ) || hit;
      }
      if (herd)
        for (const c of herd) {
          if (p.distanceToSquared(c.position) > 4.5) continue;
          for (let k = -1; k <= 1; k += 2)
            hit =
              this.shove(
                a,
                c.position.x + Math.sin(c.yaw) * 0.55 * k,
                c.position.z + Math.cos(c.yaw) * 0.55 * k,
                a.gait.radius + 0.45,
                soft,
              ) || hit;
        }
      if (hit) this.solid(a);
    }
  }

  /** Call first in a frame. */
  watchPlayer(dt: number): void {
    const q = this.ctx.player?.position;
    if (!q) return;
    const { last, player } = this;
    const vx = (q.x - last.x) / dt;
    const vz = (q.z - last.z) / dt;
    const ok = last.seen && Math.hypot(vx, vz) < 12; // not a teleport
    player.vx = damp(player.vx, ok ? vx : 0, 8, dt);
    player.vz = damp(player.vz, ok ? vz : 0, 8, dt);
    player.speed = Math.hypot(player.vx, player.vz);
    last.x = q.x;
    last.z = q.z;
    last.seen = true;
  }

  /** Call last in a frame: bodies out of each other, then the poses; far ones less often. */
  pose(dt: number): void {
    this.separate(dt);
    this.frame++;
    const cp = this.ctx.camera.position;
    const e = this.ctx.camera.matrixWorld.elements;
    const glint = 1 - 0.72 * (this.ctx.time?.nightFactor ?? 0);
    for (const r of this.all) {
      const dx = r.position.x - cp.x;
      const dz = r.position.z - cp.z;
      const d = Math.hypot(dx, dz);
      const behind = dx * -e[8]! + dz * -e[10]! < -2;
      const every = behind || d > 70 ? 6 : d > 38 ? 3 : d > 20 ? 2 : 1;
      r.owed += dt;
      if ((this.frame + r.skip) % every) continue;
      r.rig.yaw = r.yaw;
      r.rig.uniforms.uGlint.value = glint;
      r.rig.setShadow(d < 30);
      r.rig.update(Math.min(r.owed, 0.25));
      r.owed = 0;
    }
  }
}

const scan: Danger = { x: 0, y: 0, z: 0, d: 0 };
const way = { x: 0, z: 0 };
