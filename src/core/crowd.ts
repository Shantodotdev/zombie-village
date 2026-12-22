import type { CollisionWorld } from "./collision";

/**
 * Bodies that move: people, animals and the dead take up room and cannot walk through each other.
 * A body is a circle, or a row of circles along its back for the long ones. The heavier of two
 * gives way less. Modules register their bodies once; positions are read live.
 */
export type BodyKind = "person" | "zombie" | "cow" | "beast" | "bird";

export interface Body {
  kind: BodyKind;
  /** Live position; only x and z are read and written (y, if there, to tell heights apart). */
  at: { x: number; z: number; y?: number };
  radius: number;
  /** Distance of the outer circles from the middle along `yaw`; 0 for a round body. */
  half: number;
  yaw(): number;
  /** How little it gives way: 1 = a grown person, 0 = not there, Infinity = will not budge. */
  firm(): number;
}

/** These already keep out of each other in their own modules. */
const SORTED_OUT = new Set([
  "cow/cow",
  "beast/beast",
  "beast/cow",
  "bird/bird",
  "zombie/zombie",
]);
const known = (a: BodyKind, b: BodyKind) =>
  SORTED_OUT.has(a < b ? `${a}/${b}` : `${b}/${a}`);

const REACH = 3;

export class Crowd {
  readonly bodies: Body[] = [];
  private pairs = new Map<BodyKind, Map<BodyKind, boolean>>();
  private gap = { x: 0, z: 0, d: 0 };

  constructor(private readonly walls: CollisionWorld) {}

  add(b: Body): Body {
    this.bodies.push(b);
    return b;
  }

  remove(b: Body): void {
    const i = this.bodies.indexOf(b);
    if (i >= 0) this.bodies.splice(i, 1);
  }

  private skip(a: BodyKind, b: BodyKind): boolean {
    let m = this.pairs.get(a);
    if (!m) this.pairs.set(a, (m = new Map()));
    let v = m.get(b);
    if (v === undefined) m.set(b, (v = known(a, b)));
    return v;
  }

  /**
   * Deepest overlap of circle (x, z, r) with a body: the way out in `gap`, as a unit vector and a
   * depth. False if they do not touch.
   */
  private touch(x: number, z: number, r: number, b: Body): boolean {
    const g = this.gap;
    const min = r + b.radius;
    let cx = b.at.x;
    let cz = b.at.z;
    if (b.half > 0) {
      // closest point on the line along the back
      const s = Math.sin(b.yaw());
      const c = Math.cos(b.yaw());
      const t = Math.max(
        -b.half,
        Math.min(b.half, (x - cx) * s + (z - cz) * c),
      );
      cx += s * t;
      cz += c * t;
    }
    const dx = x - cx;
    const dz = z - cz;
    const d = Math.hypot(dx, dz);
    if (d >= min) return false;
    if (d > 1e-4) {
      g.x = dx / d;
      g.z = dz / d;
    } else {
      g.x = 1;
      g.z = 0;
    }
    g.d = min - d;
    return true;
  }

  /**
   * Keeps the player's circle out of everybody and moves the light ones aside. `feet` is the height
   * of the soles: whoever jumps over a hen does not touch it. True if anything was touched.
   */
  block(
    pos: { x: number; z: number },
    r: number,
    feet: number,
    firm: number,
  ): boolean {
    let hit = false;
    for (const b of this.bodies) {
      if (Math.abs(b.at.x - pos.x) > REACH || Math.abs(b.at.z - pos.z) > REACH)
        continue;
      const w = b.firm();
      if (w <= 0) continue;
      if (b.at.y !== undefined && feet - b.at.y > TALL[b.kind]) continue;
      if (!this.touch(pos.x, pos.z, r, b)) continue;
      const { x, z, d } = this.gap;
      const mine = w === Infinity ? 1 : w / (w + firm);
      pos.x += x * d * mine;
      pos.z += z * d * mine;
      if (mine < 1) this.shift(b, -x * d * (1 - mine), -z * d * (1 - mine));
      hit = true;
    }
    return hit;
  }

  private shift(b: Body, dx: number, dz: number): void {
    b.at.x += dx;
    b.at.z += dz;
    this.walls.resolve(b.at, b.radius * 0.9);
  }

  /**
   * Adds to the wanted direction (`dir`, about unit length) so that `self` walks round whoever is
   * in the way instead of into them. `but` is the position of somebody it means to reach.
   */
  steer(self: Body, dir: { x: number; z: number }, but?: object): void {
    const { x, z } = self.at;
    for (const b of this.bodies) {
      if (b === self || b.at === but) continue;
      if (self.kind === "zombie" && b.kind === "person") continue; // prey
      const ox = b.at.x - x;
      const oz = b.at.z - z;
      if (Math.abs(ox) > REACH || Math.abs(oz) > REACH) continue;
      if (this.skip(self.kind, b.kind) || b.firm() < 0.3) continue;
      const room = self.radius + b.radius + b.half * 0.8 + 0.7;
      const d = Math.hypot(ox, oz);
      if (d > room || d < 1e-3) continue;
      const nx = ox / d;
      const nz = oz / d;
      const ahead = nx * dir.x + nz * dir.z;
      if (ahead < -0.1) continue; // already past
      const k = ((room - d) / room) * (0.5 + ahead);
      // round it on the side the way already leads to
      const side = nx * dir.z - nz * dir.x >= 0 ? 1.3 : -1.3;
      dir.x += (-nx * 0.7 - nz * side) * k;
      dir.z += (-nz * 0.7 + nx * side) * k;
    }
  }

  /** Parts everyone who overlaps. Once per frame, after all have moved. */
  update(dt: number): void {
    if (dt <= 0) return;
    const soft = 1 - Math.exp(-18 * dt);
    const list = this.bodies;
    for (let i = 0; i < list.length; i++) {
      const a = list[i]!;
      const wa = a.firm();
      if (wa <= 0) continue;
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j]!;
        if (Math.abs(a.at.x - b.at.x) > REACH) continue;
        if (Math.abs(a.at.z - b.at.z) > REACH) continue;
        if (this.skip(a.kind, b.kind)) continue;
        const wb = b.firm();
        if (wb <= 0 || (wa === Infinity && wb === Infinity)) continue;
        // the ends and the middle of the one against the line of the other
        const n = a.half > 0 ? 1 : 0;
        const s = n ? Math.sin(a.yaw()) : 0;
        const c = n ? Math.cos(a.yaw()) : 0;
        for (let k = -n; k <= n; k++) {
          const x = a.at.x + s * a.half * k;
          const z = a.at.z + c * a.half * k;
          if (!this.touch(x, z, a.radius, b)) continue;
          const g = this.gap;
          const ga = wa === Infinity ? 0 : wb === Infinity ? 1 : wb / (wa + wb);
          const f = g.d * soft;
          const { x: gx, z: gz } = g;
          if (ga > 0) this.shift(a, gx * f * ga, gz * f * ga);
          if (ga < 1) this.shift(b, -gx * f * (1 - ga), -gz * f * (1 - ga));
        }
      }
    }
  }
}

/** Height one must be above the ground to pass over a body (m). */
const TALL: Record<BodyKind, number> = {
  person: 1.7,
  zombie: 1.7,
  cow: 1.4,
  beast: 0.7,
  bird: 0.3,
};
