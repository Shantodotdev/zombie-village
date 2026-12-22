/**
 * Simple 2D (XZ plane) static collision for the player, zombies and cows.
 * Static obstacles are circles (trees, rocks, barrels) or oriented boxes (houses, fences).
 * Uses a uniform grid for fast queries.
 */
export interface Span {
  /**
   * World heights of the feet between which the obstacle is in the way, for what stands over or
   * under a deck. One with a `to` lies below it and does not exist for who gives no height.
   */
  from?: number;
  to?: number;
}

export interface CircleCollider {
  kind: "circle";
  x: number;
  z: number;
  r: number;
  /** Height above the ground (m), used by the 3D physics only. */
  top: number;
  span?: Span;
}

export interface BoxCollider {
  kind: "box";
  /** Center */
  x: number;
  z: number;
  /** Half extents along local axes */
  hx: number;
  hz: number;
  /** Rotation around Y in radians */
  rot: number;
  /** Height above the ground (m), used by the 3D physics only. */
  top: number;
  span?: Span;
}

export type Collider = CircleCollider | BoxCollider;

const CELL = 8;
/** Grid cell to map key; numbers, because this runs thousands of times per frame. */
const key = (i: number, j: number) => (i + 512) * 1024 + (j + 512);

export class CollisionWorld {
  private grid = new Map<number, Collider[]>();
  private seen = new Set<Collider>();
  readonly all: Collider[] = [];
  private probe = { x: 0, z: 0 };
  /** Half-size of the walkable square, centred at the origin. */
  constructor(public readonly bound: number) {}

  addCircle(x: number, z: number, r: number, top = 3): Collider {
    return this.insert({ kind: "circle", x, z, r, top }, r);
  }

  /** hx/hz are half sizes; rot is the object's rotation.y */
  addBox(
    x: number,
    z: number,
    hx: number,
    hz: number,
    rot: number,
    top = 3,
  ): Collider {
    return this.insert(
      { kind: "box", x, z, hx, hz, rot, top },
      Math.hypot(hx, hz),
    );
  }

  remove(c: Collider): void {
    const i = this.all.indexOf(c);
    if (i >= 0) this.all.splice(i, 1);
    for (const arr of this.grid.values()) {
      const k = arr.indexOf(c);
      if (k >= 0) arr.splice(k, 1);
    }
  }

  private insert(c: Collider, radius: number): Collider {
    this.all.push(c);
    const x0 = Math.floor((c.x - radius) / CELL);
    const x1 = Math.floor((c.x + radius) / CELL);
    const z0 = Math.floor((c.z - radius) / CELL);
    const z1 = Math.floor((c.z + radius) / CELL);
    for (let i = x0; i <= x1; i++)
      for (let j = z0; j <= z1; j++) {
        const k = key(i, j);
        let arr = this.grid.get(k);
        if (!arr) this.grid.set(k, (arr = []));
        arr.push(c);
      }
    return c;
  }

  /**
   * Push a moving circle (radius r) at (pos.x,pos.z) out of all obstacles and keep it in bounds.
   * Mutates and returns `pos`. Returns true in `hit` if anything was touched. `feet` is the world
   * height it stands at; it matters only by the bridge.
   */
  resolve(pos: { x: number; z: number }, r: number, feet?: number): boolean {
    let hit = false;
    const seen = this.seen;
    seen.clear();
    const ci = Math.floor(pos.x / CELL);
    const cj = Math.floor(pos.z / CELL);
    for (let i = ci - 1; i <= ci + 1; i++)
      for (let j = cj - 1; j <= cj + 1; j++) {
        const arr = this.grid.get(key(i, j));
        if (!arr) continue;
        for (const c of arr) {
          if (seen.has(c)) continue;
          seen.add(c);
          if (c.span) {
            const { from, to } = c.span;
            if (to !== undefined && !(feet! <= to)) continue;
            if (from !== undefined && feet! < from) continue;
          }
          if (c.kind === "circle") {
            const dx = pos.x - c.x;
            const dz = pos.z - c.z;
            const d = Math.hypot(dx, dz);
            const min = c.r + r;
            if (d < min && d > 1e-6) {
              pos.x = c.x + (dx / d) * min;
              pos.z = c.z + (dz / d) * min;
              hit = true;
            }
          } else {
            // transform into box local space
            const cos = Math.cos(c.rot);
            const sin = Math.sin(c.rot);
            const dx = pos.x - c.x;
            const dz = pos.z - c.z;
            // inverse rotate (three.js rotation.y: x' = x cos + z sin, z' = -x sin + z cos)
            const lx = dx * cos - dz * sin;
            const lz = dx * sin + dz * cos;
            const px = Math.max(-c.hx, Math.min(c.hx, lx));
            const pz = Math.max(-c.hz, Math.min(c.hz, lz));
            let ox = lx - px;
            let oz = lz - pz;
            let d = Math.hypot(ox, oz);
            if (d < r) {
              let nlx: number, nlz: number;
              if (d < 1e-6) {
                // centre inside the box: push out along the shallowest axis
                const ex = c.hx - Math.abs(lx);
                const ez = c.hz - Math.abs(lz);
                if (ex < ez) {
                  nlx = Math.sign(lx || 1) * (c.hx + r);
                  nlz = lz;
                } else {
                  nlx = lx;
                  nlz = Math.sign(lz || 1) * (c.hz + r);
                }
              } else {
                ox /= d;
                oz /= d;
                nlx = px + ox * r;
                nlz = pz + oz * r;
              }
              // rotate back
              pos.x = c.x + nlx * cos + nlz * sin;
              pos.z = c.z - nlx * sin + nlz * cos;
              hit = true;
              d = r;
            }
          }
        }
      }
    const b = this.bound - r;
    if (pos.x > b) ((pos.x = b), (hit = true));
    if (pos.x < -b) ((pos.x = -b), (hit = true));
    if (pos.z > b) ((pos.z = b), (hit = true));
    if (pos.z < -b) ((pos.z = -b), (hit = true));
    return hit;
  }

  /** True if a circle at (x,z) with radius r overlaps nothing. Used for spawning/placement. */
  isFree(x: number, z: number, r: number): boolean {
    this.probe.x = x;
    this.probe.z = z;
    return !this.resolve(this.probe, r);
  }
}
