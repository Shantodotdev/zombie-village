import { RIVER } from "../layout";

/** The river's course, shared by the ground, the water, the plants, the bridge and the wildlife. */

export interface RiverSample {
  x: number;
  z: number;
  /** Unit direction of the flow. */
  dx: number;
  dz: number;
  /** Half the width at the water line, in metres. */
  half: number;
  /** Metres travelled from the source end. */
  along: number;
}

const STEP = 1;

function build(): RiverSample[] {
  const p = RIVER.pts;
  const raw: { x: number; z: number }[] = [];
  for (let i = 0; i < p.length - 1; i++) {
    const a = p[Math.max(0, i - 1)];
    const b = p[i];
    const c = p[i + 1];
    const d = p[Math.min(p.length - 1, i + 2)];
    const n = Math.ceil(Math.hypot(c[0] - b[0], c[1] - b[1]) / STEP);
    for (let k = 0; k < n; k++) {
      const t = k / n;
      const cr = (j: 0 | 1) =>
        0.5 *
        (2 * b[j] +
          (c[j] - a[j]) * t +
          (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * t * t +
          (3 * b[j] - a[j] - 3 * c[j] + d[j]) * t * t * t);
      raw.push({ x: cr(0), z: cr(1) });
    }
  }
  raw.push({ x: p[p.length - 1][0], z: p[p.length - 1][1] });
  let along = 0;
  return raw.map((q, i) => {
    const a = raw[Math.max(0, i - 1)];
    const b = raw[Math.min(raw.length - 1, i + 1)];
    const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    if (i) along += Math.hypot(q.x - a.x, q.z - a.z);
    const vary =
      1 + 0.16 * Math.sin(along * 0.061 + 0.6) + 0.1 * Math.sin(along * 0.137);
    return {
      ...q,
      dx: (b.x - a.x) / l,
      dz: (b.z - a.z) / l,
      half: (RIVER.width / 2) * vary,
      along,
    };
  });
}

/** Points along the middle of the river, about 1 m apart, running downstream. */
export const RIVER_LINE: readonly RiverSample[] = build();

export interface RiverSpot {
  /** Distance from the middle line; positive on the right bank (south), negative on the left. */
  off: number;
  /** |off| divided by the half width: below 1 is water, 1 is the shore. */
  q: number;
  /** The closest point of the middle line. */
  mid: RiverSample;
}

const REACH = 38;

/** Where (x, z) lies relative to the river, or null when it is more than about 38 m away. */
export function riverAt(x: number, z: number): RiverSpot | null {
  const L = RIVER_LINE;
  let lo = 0;
  let hi = L.length - 1;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (L[m].x < x) lo = m + 1;
    else hi = m;
  }
  // the course never turns steeper than about 45 degrees
  if (Math.abs(L[lo].z - z) > REACH * 1.5) return null;
  let best = Infinity;
  let bi = lo;
  for (let i = lo; i < L.length && L[i].x - x < REACH; i++) {
    const d = (L[i].x - x) ** 2 + (L[i].z - z) ** 2;
    if (d < best) {
      best = d;
      bi = i;
    }
  }
  for (let i = lo - 1; i >= 0 && x - L[i].x < REACH; i--) {
    const d = (L[i].x - x) ** 2 + (L[i].z - z) ** 2;
    if (d < best) {
      best = d;
      bi = i;
    }
  }
  if (best > REACH * REACH) return null;
  const mid = L[bi];
  const ox = x - mid.x;
  const oz = z - mid.z;
  // distance to the tangent through the closest sample, so the 1 m steps do not show
  const off = oz * mid.dx - ox * mid.dz;
  return { off, q: Math.abs(off) / mid.half, mid };
}
