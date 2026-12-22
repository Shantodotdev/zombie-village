/**
 * Shared ground data: analytic heightfield, baked height grid, splat maps and the noise texture.
 * Built once by terrain.ts; grass.ts and water.ts read it through getGround().
 */
import * as THREE from "three";
import {
  CROP_FIELD,
  FOREST_INNER,
  GARDENS,
  HOUSES,
  MAP_HALF,
  PASTURE,
  PATHS,
  POND,
  SQUARE,
} from "./layout";
import { fbm, mix, smoothstep, tileableNoise, valueNoise } from "./noise";
import { carveRiver, millDist, riverCover } from "./river-bed";

export const CELLS = MAP_HALF * 2; // 1 m cells
export const GRID = CELLS + 1;
export const SPLAT_SIZE = 1024;
export const FURROW_PERIOD = 1.15;
export const FURROW_AMP = 0.04;

type Rect = { x0: number; x1: number; z0: number; z1: number };

function sdRect(x: number, z: number, r: Rect): number {
  const cx = (r.x0 + r.x1) / 2;
  const cz = (r.z0 + r.z1) / 2;
  const qx = Math.abs(x - cx) - (r.x1 - r.x0) / 2;
  const qz = Math.abs(z - cz) - (r.z1 - r.z0) / 2;
  return (
    Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0)
  );
}

function sdRotBox(
  x: number,
  z: number,
  cx: number,
  cz: number,
  rot: number,
  hx: number,
  hz: number,
): number {
  const dx = x - cx;
  const dz = z - cz;
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  const lx = dx * c - dz * s;
  const lz = dx * s + dz * c;
  const qx = Math.abs(lx) - hx;
  const qz = Math.abs(lz) - hz;
  return (
    Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0)
  );
}

/* ---------------- pond shape ---------------- */

const PC = Math.cos(POND.rot);
const PS = Math.sin(POND.rot);
function pondWobble(a: number): number {
  return 1 + 0.1 * Math.sin(3 * a + 1.3) + 0.06 * Math.sin(5 * a + 0.4);
}

/** Normalised pond radius: <1 inside the waterline, 1 on the shore. */
export function pondQ(x: number, z: number): number {
  const dx = x - POND.x;
  const dz = z - POND.z;
  const u = (dx * PC + dz * PS) / POND.rx;
  const v = (-dx * PS + dz * PC) / POND.rz;
  return Math.hypot(u, v) / pondWobble(Math.atan2(v, u));
}

/** World point on the pond at polar angle `a` and normalised radius `q`. */
export function pondPoint(a: number, q: number, out: { x: number; z: number }) {
  const m = pondWobble(a) * q;
  const u = POND.rx * m * Math.cos(a);
  const v = POND.rz * m * Math.sin(a);
  out.x = POND.x + u * PC - v * PS;
  out.z = POND.z + u * PS + v * PC;
  return out;
}

/* ---------------- paths ---------------- */

function segDist(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const abx = bx - ax;
  const abz = bz - az;
  const t = Math.max(
    0,
    Math.min(1, ((px - ax) * abx + (pz - az) * abz) / (abx * abx + abz * abz)),
  );
  return Math.hypot(px - (ax + abx * t), pz - (az + abz * t));
}

interface Seg {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  min: number[];
  max: number[];
  path: number;
}
const SEGS: Seg[] = [];
PATHS.forEach((p, pi) => {
  for (let i = 0; i < p.pts.length - 1; i++) {
    const a = p.pts[i];
    const b = p.pts[i + 1];
    const pad = p.width + 1;
    SEGS.push({
      ax: a[0],
      az: a[1],
      bx: b[0],
      bz: b[1],
      min: [Math.min(a[0], b[0]) - pad, Math.min(a[1], b[1]) - pad],
      max: [Math.max(a[0], b[0]) + pad, Math.max(a[1], b[1]) + pad],
      path: pi,
    });
  }
});

/** 0..1, 1 on the path centre line. `narrow` 0..1 tightens the footprint. */
export function pathMask(x: number, z: number, narrow = 0): number {
  let best = 0;
  for (const s of SEGS) {
    if (x < s.min[0] || x > s.max[0] || z < s.min[1] || z > s.max[1]) continue;
    const width = PATHS[s.path].width;
    const d = segDist(x, z, s.ax, s.az, s.bx, s.bz);
    const w =
      1 -
      smoothstep(
        width * (0.3 - narrow * 0.1),
        width * 0.5 + 0.7 - narrow * 0.6,
        d,
      );
    if (w > best) best = w;
  }
  return best;
}

/* ---------------- heightfield ---------------- */

function rawBase(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const vf = smoothstep(18, 95, r);
  const hills = smoothstep(100, 185, r);
  const n = fbm(x * 0.006, z * 0.006, 4, 1);
  const mid = fbm(x * 0.025 + 10, z * 0.025, 3, 2);
  const fine = fbm(x * 0.11 + 3, z * 0.11, 2, 3);
  const hn = 0.5 + 0.5 * fbm(x * 0.012 + 50, z * 0.012, 3, 4);
  return (
    n * 2.2 * (0.15 + 0.85 * vf) +
    mid * 0.9 * (0.1 + 0.9 * vf) +
    fine * 0.08 * (0.3 + 0.7 * vf) +
    hills * (3.5 + 6 * hn)
  );
}
const REF0 = rawBase(0, 0);
function baseHeight(x: number, z: number): number {
  const hills = smoothstep(100, 185, Math.hypot(x, z));
  return rawBase(x, z) - REF0 * (1 - hills);
}

const rectCenter = (r: Rect) => [(r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2] as const;
const PASTURE_MEAN = baseHeight(...rectCenter(PASTURE));
const CROP_MEAN = baseHeight(...rectCenter(CROP_FIELD));
const GARDEN_MEAN = GARDENS.map((g) => baseHeight(...rectCenter(g)));
const POND_LEVEL = baseHeight(POND.x, POND.z) - 0.1;
export const WATER_Y = POND_LEVEL - 0.28;
const HOUSE_H = HOUSES.map((h) => baseHeight(h.x, h.z));

function rectFlatten(
  h: number,
  x: number,
  z: number,
  r: Rect,
  mean: number,
  keep: number,
  fall: number,
): number {
  const w = 1 - smoothstep(0, fall, sdRect(x, z, r));
  if (w <= 0) return h;
  return mix(h, mean + (h - mean) * keep, w);
}

/** Terrain height without the per-furrow detail. */
export function groundHeightBase(x: number, z: number): number {
  let h = baseHeight(x, z);
  h = rectFlatten(h, x, z, PASTURE, PASTURE_MEAN, 0.3, 12);
  h = rectFlatten(h, x, z, CROP_FIELD, CROP_MEAN, 0.12, 10);
  for (let i = 0; i < GARDENS.length; i++)
    h = rectFlatten(h, x, z, GARDENS[i], GARDEN_MEAN[i], 0.2, 5);

  // pond basin
  const q = pondQ(x, z);
  if (q < 2.7) {
    const hFlat = mix(h, POND_LEVEL, 1 - smoothstep(1.3, 2.6, q));
    if (q < 1.6) {
      const pw = 1 - smoothstep(1.3, 1.6, q);
      const pp =
        q < 1
          ? WATER_Y - POND.depth * Math.pow(1 - q * q, 1.25)
          : mix(WATER_Y, POND_LEVEL, smoothstep(1, 1.45, q));
      h = mix(hFlat, pp, pw);
    } else h = hFlat;
  }

  // houses
  for (let i = 0; i < HOUSES.length; i++) {
    const s = HOUSES[i];
    const sd = sdRotBox(x, z, s.x, s.z, s.rot, s.w / 2 + 2, s.d / 2 + 2);
    if (sd < 9) h = mix(h, HOUSE_H[i], 1 - smoothstep(0, 9, sd));
  }

  // village square
  const r = Math.hypot(x - SQUARE.x, z - SQUARE.z);
  if (r < SQUARE.r + 16) {
    h = mix(h, 0, 1 - smoothstep(4, 16, r - SQUARE.r));
    h -= 0.03 * (1 - smoothstep(SQUARE.r - 2, SQUARE.r + 1, r));
  }

  // paths sunk ~5 cm
  h -= 0.05 * pathMask(x, z, 1);

  // the river, clear of the pond's own shore
  const clear = smoothstep(1.2, 1.6, q);
  return clear > 0 ? mix(h, carveRiver(h, x, z, WATER_Y), clear) : h;
}

function furrowMask(x: number, z: number): number {
  const sd = sdRect(x, z, CROP_FIELD);
  const t = Math.min(1, Math.max(0, -sd / 2.5));
  return t * t * (3 - 2 * t);
}

/** Procedural furrow height on the crop field (rows run along x). */
export function furrowAt(x: number, z: number): number {
  const m = furrowMask(x, z);
  return m > 0
    ? FURROW_AMP * m * Math.sin((z * Math.PI * 2) / FURROW_PERIOD)
    : 0;
}

/* ---------------- ground data ---------------- */

export interface GroundData {
  heights: Float32Array;
  normals: Float32Array;
  heightTex: THREE.DataTexture;
  splatA: THREE.DataTexture;
  splatB: THREE.DataTexture;
  noiseTex: THREE.DataTexture;
  waterY: number;
  /** Bilinear height of the baked grid (matches the rendered mesh) + furrows. */
  heightAt(x: number, z: number): number;
}

let current: GroundData | null = null;
export function getGround(): GroundData {
  if (!current)
    throw new Error("ground not built: createTerrain must run first");
  return current;
}

export function buildGround(): GroundData {
  const heights = new Float32Array(GRID * GRID);
  for (let j = 0; j < GRID; j++)
    for (let i = 0; i < GRID; i++)
      heights[j * GRID + i] = groundHeightBase(i - MAP_HALF, j - MAP_HALF);

  const normals = new Float32Array(GRID * GRID * 3);
  const H = (i: number, j: number) =>
    heights[
      Math.min(GRID - 1, Math.max(0, j)) * GRID +
        Math.min(GRID - 1, Math.max(0, i))
    ];
  for (let j = 0; j < GRID; j++)
    for (let i = 0; i < GRID; i++) {
      const dx = (H(i + 1, j) - H(i - 1, j)) / 2;
      const dz = (H(i, j + 1) - H(i, j - 1)) / 2;
      const inv = 1 / Math.hypot(dx, 1, dz);
      const o = (j * GRID + i) * 3;
      normals[o] = -dx * inv;
      normals[o + 1] = inv;
      normals[o + 2] = -dz * inv;
    }

  const heightTex = new THREE.DataTexture(
    heights,
    GRID,
    GRID,
    THREE.RedFormat,
    THREE.FloatType,
  );
  heightTex.minFilter = heightTex.magFilter = THREE.NearestFilter;
  heightTex.generateMipmaps = false;
  heightTex.needsUpdate = true;

  const { a, b } = bakeSplats();
  const noiseTex = bakeNoise();

  const heightAt = (x: number, z: number) => {
    let gx = x + MAP_HALF;
    let gz = z + MAP_HALF;
    gx = gx < 0 ? 0 : gx > CELLS - 1e-4 ? CELLS - 1e-4 : gx;
    gz = gz < 0 ? 0 : gz > CELLS - 1e-4 ? CELLS - 1e-4 : gz;
    const i = gx | 0;
    const j = gz | 0;
    const fx = gx - i;
    const fz = gz - j;
    const o = j * GRID + i;
    const h00 = heights[o];
    const h10 = heights[o + 1];
    const h01 = heights[o + GRID];
    const h11 = heights[o + GRID + 1];
    return (
      (h00 * (1 - fx) + h10 * fx) * (1 - fz) +
      (h01 * (1 - fx) + h11 * fx) * fz +
      furrowAt(x, z)
    );
  };

  current = {
    heights,
    normals,
    heightTex,
    splatA: a,
    splatB: b,
    noiseTex,
    waterY: WATER_Y,
    heightAt,
  };
  return current;
}

/* ---------------- splat maps ---------------- */

function bakeSplats() {
  const S = SPLAT_SIZE;
  const A = new Uint8Array(S * S * 4);
  const B = new Uint8Array(S * S * 4);
  const cell = (MAP_HALF * 2) / S;
  const u8 = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  const river = { mud: 0, gravel: 0, d: 0 };
  for (let j = 0; j < S; j++) {
    const z = -MAP_HALF + (j + 0.5) * cell;
    for (let i = 0; i < S; i++) {
      const x = -MAP_HALF + (i + 0.5) * cell;
      const o = (j * S + i) * 4;

      // dirt: paths, square, house aprons
      let dirt = pathMask(x, z);
      const r = Math.hypot(x - SQUARE.x, z - SQUARE.z);
      dirt = Math.max(dirt, 1 - smoothstep(SQUARE.r - 1, SQUARE.r + 2, r));
      for (const s of HOUSES) {
        if (Math.abs(x - s.x) > 14 || Math.abs(z - s.z) > 14) continue;
        const sd = sdRotBox(
          x,
          z,
          s.x,
          s.z,
          s.rot,
          s.w / 2 + 0.3,
          s.d / 2 + 0.3,
        );
        if (sd < 3) dirt = Math.max(dirt, 0.85 * (1 - smoothstep(0.2, 3, sd)));
      }

      // pond mud
      let mud =
        Math.abs(x - POND.x) > 45 || Math.abs(z - POND.z) > 45
          ? 0
          : 1 - smoothstep(1.02, 1.6, pondQ(x, z));

      // river mud and gravel; the lane ends at the water, the mill stands on bare ground
      riverCover(x, z, river);
      if (river.d < 30) {
        mud = Math.max(mud, river.mud);
        dirt *= smoothstep(-0.2, 1.2, river.d);
        dirt = Math.max(
          dirt,
          0.85 * (1 - smoothstep(0.2, 2.4, millDist(x, z))),
        );
        dirt = Math.min(dirt, smoothstep(-0.2, 0.8, river.d));
      }

      // forest floor
      const m =
        0.5 * Math.hypot(x, z) + 0.5 * Math.max(Math.abs(x), Math.abs(z));
      const forest =
        m < FOREST_INNER - 30
          ? 0
          : smoothstep(
              FOREST_INNER - 20,
              FOREST_INNER + 6,
              m + (valueNoise(x * 0.03, z * 0.03, 9) - 0.5) * 22,
            );

      // tilled soil
      let crop = 1 - smoothstep(-1.5, 1.5, sdRect(x, z, CROP_FIELD));
      for (const g of GARDENS)
        crop = Math.max(
          crop,
          0.85 * (1 - smoothstep(-1, 1.2, sdRect(x, z, g))),
        );

      const pasture = 1 - smoothstep(-2, 4, sdRect(x, z, PASTURE));
      const furrow = furrowMask(x, z);

      A[o] = u8(dirt);
      A[o + 1] = u8(mud);
      A[o + 2] = u8(forest);
      A[o + 3] = u8(crop);
      B[o] = u8(pasture);
      B[o + 1] = u8(river.gravel);
      B[o + 2] = u8(furrow);
      B[o + 3] = 255;
    }
  }
  const mk = (d: Uint8Array) => {
    const t = new THREE.DataTexture(
      d,
      S,
      S,
      THREE.RGBAFormat,
      THREE.UnsignedByteType,
    );
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    t.generateMipmaps = true;
    t.anisotropy = 4;
    t.needsUpdate = true;
    return t;
  };
  return { a: mk(A), b: mk(B) };
}

/** 256² tileable noise, one octave lattice per channel (R 6, G 10, B 8, A 24 cells). */
function bakeNoise() {
  const S = 256;
  const lat = [6, 10, 8, 24];
  const data = new Uint8Array(S * S * 4);
  lat.forEach((l, c) => {
    const n = tileableNoise(S, l, 100 + c);
    for (let i = 0; i < S * S; i++) data[i * 4 + c] = Math.round(n[i] * 255);
  });
  const t = new THREE.DataTexture(
    data,
    S,
    S,
    THREE.RGBAFormat,
    THREE.UnsignedByteType,
  );
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}
