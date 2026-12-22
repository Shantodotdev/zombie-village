import { BRIDGE, MILL, RIVER } from "../layout";
import { mix, smoothstep, valueNoise } from "./noise";
import { RIVER_LINE, riverAt, type RiverSample } from "./riverShape";

/**
 * The river's valley, banks and bed, cut into the height field at one level (the caller's water
 * level), and where its mud and gravel lie. At a bend the inner bank is a flat gravel beach and
 * the outer one drops steeply into the deepest water, as the current shapes them.
 */

/** Signed curvature of the course per sample, -1..1; positive bends towards the right bank. */
const BEND = new Map<RiverSample, number>();
{
  const L = RIVER_LINE;
  const K = 9;
  const raw = L.map((_, i) => {
    const a = L[Math.max(0, i - K)];
    const b = L[Math.min(L.length - 1, i + K)];
    const turn = Math.asin(
      Math.max(-1, Math.min(1, a.dx * b.dz - a.dz * b.dx)),
    );
    return (turn / Math.max(1, b.along - a.along)) * 34;
  });
  L.forEach((s, i) => {
    let sum = 0;
    let n = 0;
    for (let k = -6; k <= 6; k++) {
      const v = raw[i + k];
      if (v === undefined) continue;
      sum += v;
      n++;
    }
    BEND.set(s, Math.max(-1, Math.min(1, sum / n)));
  });
}

export interface BankSpot {
  /** Metres from the water line: positive on land, negative in the water. */
  d: number;
  /** 0 mid-stream .. 1 at the shore. */
  u: number;
  /** 1 = inner bank of a tight bend, -1 = outer bank. */
  inner: number;
  mid: RiverSample;
  off: number;
}

/** Like riverAt, but with the uneven shore line the ground really has. */
export function bankAt(x: number, z: number): BankSpot | null {
  const r = riverAt(x, z);
  if (!r) return null;
  const wander =
    (valueNoise(x * 0.38, z * 0.38, 21) - 0.5) * 0.7 +
    (valueNoise(x * 0.12, z * 0.12, 22) - 0.5) * 1.1;
  const half = r.mid.half + wander;
  const a = Math.abs(r.off);
  return {
    d: a - half,
    u: a / half,
    inner: Math.sign(r.off) * BEND.get(r.mid)!,
    mid: r.mid,
    off: r.off,
  };
}

/** Smooth minimum; k = how far apart the two may be and still blend. */
function softMin(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

const BC = Math.cos(BRIDGE.rot);
const BS = Math.sin(BRIDGE.rot);
const MC = Math.cos(MILL.rot);
const MS = Math.sin(MILL.rot);

/** Distance to the mill's walls, negative inside. */
export function millDist(x: number, z: number): number {
  const dx = x - MILL.x;
  const dz = z - MILL.z;
  const qx = Math.abs(dx * MC - dz * MS) - MILL.w / 2;
  const qz = Math.abs(dx * MS + dz * MC) - MILL.d / 2;
  return (
    Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0)
  );
}

/** Height of the banks where the bridge and the mill stand, above the water. */
export const BANK_TOP = 0.6;

/** Where the middle of the river passes this x. */
function courseZ(x: number): number {
  const L = RIVER_LINE;
  let lo = 0;
  let hi = L.length - 1;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (L[m].x < x) lo = m + 1;
    else hi = m;
  }
  return L[lo].z;
}

/** The land with the river cut into it. */
export function carveRiver(h: number, x: number, z: number, W: number): number {
  // the meadows south of it would otherwise lie below its water
  const low = W + 0.5;
  if (h < low && z > courseZ(x)) h = low + (h - low) * 0.22;
  const b = bankAt(x, z);
  if (!b) return h;
  const { d, u, inner, mid } = b;
  if (d <= 0) {
    // a run of deep pools and rapids over higher ground, the deep side along the outer bank
    const p = inner > 0 ? mix(2.2, 1.2, inner) : mix(2.2, 4, -inner);
    const pool = smoothstep(0.25, 0.7, valueNoise(mid.along * 0.05, 5.5, 23));
    const depth = RIVER.depth * mix(0.5, 1.08, pool);
    const lumps =
      (valueNoise(x * 0.7, z * 0.7, 24) - 0.5) * 0.2 * (1 - u * u) +
      (valueNoise(x * 0.16, z * 0.16, 29) - 0.5) * 0.9 * (1 - u * u);
    return W - Math.max(0.02, depth * (1 - Math.pow(u, p)) + lumps);
  }
  // level ground by the mill, and room for its wheel
  const md = millDist(x, z);
  if (md < 7) h = mix(h, W + BANK_TOP, 1 - smoothstep(1, 7, md));

  // the hills open into a valley, and low meadows are kept above the water by the bank
  const roof =
    W + 0.55 + 0.1 * Math.max(0, d - 3) + 0.017 * Math.max(0, d - 5) ** 2;
  let land = softMin(h, roof, 1);
  land = mix(
    Math.max(land, W + 0.34 + 0.1 * valueNoise(x * 0.15, z * 0.15, 25)),
    land,
    smoothstep(9, 17, d),
  );
  const top =
    0.42 +
    0.28 * Math.max(0, -inner) +
    0.16 * (valueNoise(x * 0.2, z * 0.2, 26) - 0.3);
  const wide = inner > 0 ? mix(1.5, 4.4, inner) : mix(1.5, 0.75, -inner);
  const bank = W + 0.02 + top * (1 - Math.exp(-Math.pow(d / wide, 1.25)));
  let out = mix(bank, land, smoothstep(1.4, 8.5, d));

  // the lane comes level onto both ends of the bridge
  const dx = x - BRIDGE.x;
  const dz = z - BRIDGE.z;
  const across = Math.abs(dx * BC - dz * BS);
  const along = Math.abs(dx * BS + dz * BC);
  if (across < 6 && along < BRIDGE.length / 2 + 12.5) {
    const w =
      (1 - smoothstep(2.4, 6, across)) *
      (1 -
        smoothstep(BRIDGE.length / 2 + 2.5, BRIDGE.length / 2 + 12.5, along)) *
      smoothstep(BRIDGE.length / 2 - 2, BRIDGE.length / 2 - 0.8, along);
    out = mix(out, W + BANK_TOP, w);
  }
  return out;
}

/** What covers the ground by the river: mud 0..1 and gravel 0..1 (gravel lies on the mud). */
export function riverCover(
  x: number,
  z: number,
  out: { mud: number; gravel: number; d: number },
) {
  out.mud = out.gravel = 0;
  out.d = 1e3;
  const b = bankAt(x, z);
  if (!b) return out;
  const { d, inner } = b;
  out.d = d;
  const reach =
    (inner > 0 ? mix(1.5, 5.2, inner) : mix(1.5, 0.9, -inner)) *
    (0.55 + 0.9 * valueNoise(x * 0.23, z * 0.23, 27));
  out.mud = 1 - smoothstep(reach * 0.45, reach, d);
  const patch = valueNoise(x * 0.31, z * 0.31, 28);
  const bar = d > 0 ? 1 - smoothstep(reach * 0.3, reach * 0.8, d) : 1;
  out.gravel =
    bar * smoothstep(0.3 - 0.35 * inner, 0.62 - 0.3 * inner, patch + 0.12);
  return out;
}
