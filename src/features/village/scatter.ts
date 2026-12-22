import * as THREE from "three";
import type { GameContext } from "../../core/types";
import {
  CLEARINGS,
  CROP_FIELD,
  FOREST_INNER,
  GARDENS,
  HOUSES,
  MAP_HALF,
  PASTURE,
  PATHS,
  PLAY_HALF,
  POND,
  SQUARE,
} from "../ground/layout";
import { getGround, pondPoint, pondQ } from "../ground/ground";
import { bankAt, millDist } from "../ground/river-bed";
import { RIVER_LINE } from "../ground/river-shape";
import { openBank } from "../river/river-plants";
import { riverStones } from "../river/river-stones";
import {
  buildFoliage,
  foliageMaterial,
  shrinkAway,
  TreeDetail,
  TreeField,
  type Species,
} from "../plants/trees";
import {
  applySway,
  getModel,
  hash2,
  loadModelFile,
  mulberry32,
  windTime,
  type Mats,
  type Model,
  type ModelPart,
  type Rng,
} from "./util";

/* ------------------------------------------------------------------ */
/* Tuning knobs                                                        */
/* ------------------------------------------------------------------ */
export const SCATTER = {
  villageTrees: 150,
  forestTrees: 1000,
  /** trees between the houses, round the fields and the pond, and out in the meadows */
  innerTrees: { yards: 46, hedgerows: 90, shore: 20, meadows: 225 },
  /** extra trees and bushes outside the walkable area that close the horizon */
  backdropTrees: 1700,
  backdropBushes: 1800,
  forestBushes: 1100,
  pebbles: 2600,
  shrubCullDist: 95,
  rockCullDist: 150,
  coverRadius: 40,
  rebucketInterval: 0.25,
};

const V3 = THREE.Vector3;

/* ------------------------------------------------------------------ */
/* Instances near the player                                           */
/* ------------------------------------------------------------------ */

interface NearDef {
  /** distance (m) up to which they are drawn; they shrink away on the last stretch */
  max: number;
  parts: ModelPart[];
  cast: boolean;
  solid?: boolean;
}

export class NearField {
  private n = 0;
  private mats: Float32Array;
  private cols: Float32Array | null = null;
  private meshes: THREE.InstancedMesh[] = [];
  private lastX = 1e9;
  private lastZ = 1e9;

  constructor(
    private def: NearDef,
    private capacity: number,
    group: THREE.Group,
    solidList: THREE.Object3D[],
    name: string,
  ) {
    this.mats = new Float32Array(capacity * 16);
    const bound = new THREE.Sphere(new V3(0, 40, 0), MAP_HALF * 1.6);
    for (const p of def.parts) {
      // three metres to spare: the list is only renewed every now and then
      for (const m of [p.material].flat())
        shrinkAway(m, (def.max - 3) * 0.75, def.max - 3);
      const im = new THREE.InstancedMesh(p.geometry, p.material, capacity);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.count = 0;
      im.frustumCulled = false;
      im.boundingSphere = bound;
      im.castShadow = def.cast;
      im.receiveShadow = true;
      im.name = `${name}_L0`;
      group.add(im);
      if (def.solid) solidList.push(im);
      this.meshes.push(im);
    }
  }

  setInstances(list: THREE.Matrix4[], colors?: THREE.Color[]): void {
    if (colors) {
      this.cols = new Float32Array(this.capacity * 3);
      colors.forEach((c, i) => c.toArray(this.cols!, i * 3));
      for (const m of this.meshes)
        m.instanceColor = new THREE.InstancedBufferAttribute(
          new Float32Array(this.capacity * 3).fill(1),
          3,
        );
    }
    this.n = Math.min(list.length, this.capacity);
    for (let i = 0; i < this.n; i++) list[i].toArray(this.mats, i * 16);
  }

  rebucket(cx: number, cz: number, force = false): void {
    if (!force && Math.hypot(cx - this.lastX, cz - this.lastZ) < 1.5) return;
    this.lastX = cx;
    this.lastZ = cz;
    const { mats, cols, meshes } = this;
    let k = 0;
    for (let i = 0; i < this.n; i++) {
      const o = i * 16;
      if (Math.hypot(mats[o + 12] - cx, mats[o + 14] - cz) >= this.def.max)
        continue;
      for (const m of meshes) {
        m.instanceMatrix.array.set(mats.subarray(o, o + 16), k * 16);
        if (cols)
          m.instanceColor!.array.set(cols.subarray(i * 3, i * 3 + 3), k * 3);
      }
      k++;
    }
    for (const m of meshes) {
      m.count = k;
      for (const a of [m.instanceMatrix, m.instanceColor]) {
        if (!a || !k) continue;
        a.clearUpdateRanges();
        a.addUpdateRange(0, k * a.itemSize);
        a.needsUpdate = true;
      }
    }
  }
}

/* ------------------------------------------------------------------ */
/* Placement helpers                                                   */
/* ------------------------------------------------------------------ */

interface Seg {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  hw: number;
}
const PATH_SEGS: Seg[] = [];
for (const p of PATHS)
  for (let i = 0; i < p.pts.length - 1; i++)
    PATH_SEGS.push({
      ax: p.pts[i][0],
      az: p.pts[i][1],
      bx: p.pts[i + 1][0],
      bz: p.pts[i + 1][1],
      hw: p.width / 2,
    });

function distPath(x: number, z: number): number {
  let best = 1e9;
  for (const s of PATH_SEGS) {
    const dx = s.bx - s.ax;
    const dz = s.bz - s.az;
    const t = Math.max(
      0,
      Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / (dx * dx + dz * dz)),
    );
    const d = Math.hypot(x - (s.ax + dx * t), z - (s.az + dz * t)) - s.hw;
    if (d < best) best = d;
  }
  return best;
}

function inRect(
  x: number,
  z: number,
  r: { x0: number; x1: number; z0: number; z1: number },
  m: number,
): boolean {
  return x > r.x0 - m && x < r.x1 + m && z > r.z0 - m && z < r.z1 + m;
}

function nearHouse(x: number, z: number, margin: number): boolean {
  for (const h of HOUSES)
    if (Math.hypot(x - h.x, z - h.z) < Math.hypot(h.w, h.d) / 2 + margin)
      return true;
  return false;
}

function inPondArea(x: number, z: number, margin: number): boolean {
  // ellipse (rotated) with margin
  const dx = x - POND.x;
  const dz = z - POND.z;
  const c = Math.cos(POND.rot);
  const s = Math.sin(POND.rot);
  const lx = dx * c + dz * s;
  const lz = -dx * s + dz * c;
  const a = POND.rx + margin;
  const b = POND.rz + margin;
  return (lx * lx) / (a * a) + (lz * lz) / (b * b) < 1;
}

function inClearing(x: number, z: number, scale = 1): boolean {
  for (const [cx, cz, r] of CLEARINGS)
    if (Math.hypot(x - cx, z - cz) < r * scale) return true;
  return false;
}

const pondWater = (ctx: GameContext, x: number, z: number) =>
  pondQ(x, z) <= 1.6 && ctx.terrain.waterAt(x, z) !== null;

/**
 * In the river, closer than `bank` metres to it, or by the mill. Asked only once a plant or stone
 * has drawn its random numbers, so the river does not reshuffle the rest of the map.
 */
function onRiver(x: number, z: number, bank: number, mill = 3): boolean {
  if (millDist(x, z) < mill) return true;
  const b = bankAt(x, z);
  return b !== null && b.d < bank;
}

/** Hard keep-out used by everything (structures, the pond, paths). */
function blocked(
  ctx: GameContext,
  x: number,
  z: number,
  pathMargin: number,
  houseMargin: number,
  rectMargin: number,
): boolean {
  if (pondWater(ctx, x, z)) return true;
  if (inPondArea(x, z, 1.5)) return true;
  if (distPath(x, z) < pathMargin) return true;
  if (Math.hypot(x - SQUARE.x, z - SQUARE.z) < SQUARE.r + pathMargin)
    return true;
  if (nearHouse(x, z, houseMargin)) return true;
  if (inRect(x, z, PASTURE, rectMargin)) return true;
  if (inRect(x, z, CROP_FIELD, rectMargin)) return true;
  for (const g of GARDENS) if (inRect(x, z, g, rectMargin)) return true;
  return false;
}

/** In front of a house door, where people and zombies have to get through. */
function doorway(x: number, z: number): boolean {
  for (const h of HOUSES) {
    const dx = x - h.x;
    const dz = z - h.z;
    const out = dx * Math.sin(h.rot) + dz * Math.cos(h.rot);
    const side = dx * Math.cos(h.rot) - dz * Math.sin(h.rot);
    if (out > 0 && out < h.d / 2 + 8 && Math.abs(side) < 3.2) return true;
  }
  return false;
}

class Spacing {
  private cells = new Map<string, number[]>();
  constructor(private cell: number) {}
  ok(x: number, z: number, r: number): boolean {
    const ci = Math.floor(x / this.cell);
    const cj = Math.floor(z / this.cell);
    const k = Math.ceil(r / this.cell);
    for (let i = ci - k; i <= ci + k; i++)
      for (let j = cj - k; j <= cj + k; j++) {
        const a = this.cells.get(i + "," + j);
        if (!a) continue;
        for (let q = 0; q < a.length; q += 2)
          if (Math.hypot(a[q] - x, a[q + 1] - z) < r) return false;
      }
    return true;
  }
  add(x: number, z: number): void {
    const key = Math.floor(x / this.cell) + "," + Math.floor(z / this.cell);
    let a = this.cells.get(key);
    if (!a) this.cells.set(key, (a = []));
    a.push(x, z);
  }
}

function placeMatrix(
  x: number,
  y: number,
  z: number,
  rot: number,
  s: number,
  tilt = 0,
  rng?: Rng,
): THREE.Matrix4 {
  const q = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(
      rng ? (rng() - 0.5) * tilt : 0,
      rot,
      rng ? (rng() - 0.5) * tilt : 0,
      "YXZ",
    ),
  );
  return new THREE.Matrix4().compose(new V3(x, y, z), q, new V3(s, s, s));
}

/* ------------------------------------------------------------------ */
/* Trees                                                               */
/* ------------------------------------------------------------------ */

/**
 * Layout slots: the slot draws the random numbers and sets the trunk collider, so
 * positions and navigation stay as they were. Which species grows there is separate.
 */
const SLOTS = [
  { weight: 3, trunkR: 0.5 },
  { weight: 3, trunkR: 0.5 },
  { weight: 3, trunkR: 0.5 },
  { weight: 2, trunkR: 0.3 },
];

interface Kind {
  name: string;
  species: Species;
}

export interface ScatterOut {
  update(dt: number, time: number): void;
  report: Record<string, string>;
}

/** Natural tint variation per plant: a little deeper, yellower or cooler. */
function leafTint(r: Rng, far: boolean): THREE.Color {
  const l = 0.84 + r() * 0.3;
  const warm = r();
  const k = far ? 0.92 : 1;
  return new THREE.Color(
    l * k * (0.92 + 0.22 * warm),
    l * k * (0.97 + 0.06 * warm),
    l * k * (0.94 - 0.12 * warm),
  );
}

async function buildKinds(
  ctx: GameContext,
  report: Record<string, string>,
): Promise<{ kinds: Kind[]; bush: Kind }> {
  const fol = await buildFoliage(ctx);
  const kind = (name: string, species: Species): Kind => {
    report[name] = "ok";
    return { name, species };
  };
  return {
    kinds: [
      kind("oak_a", fol.oakA),
      kind("oak_b", fol.oakB),
      kind("beech", fol.beech),
      kind("birch", fol.birch),
      kind("spruce", fol.spruce),
    ],
    bush: kind("bush", fol.bush),
  };
}

export async function buildScatter(
  ctx: GameContext,
  mats: Mats,
  group: THREE.Group,
): Promise<ScatterOut> {
  const report: Record<string, string> = {};
  const rng = mulberry32(777);
  const fields: NearField[] = [];
  const solid = ctx.solidMeshes;
  const camera = ctx.camera;

  const { kinds, bush } = await buildKinds(ctx, report);
  const [OAK_A, OAK_B, BEECH, BIRCH, SPRUCE] = [0, 1, 2, 3, 4];
  // separate stream: looks must not disturb the layout stream
  const look = mulberry32(4242);

  /* ---------- tree placement ---------- */
  const perKind: THREE.Matrix4[][] = kinds.map(() => []);
  const tints: THREE.Color[][] = kinds.map(() => []);
  const bushes: THREE.Matrix4[] = [];
  const bushTints: THREE.Color[] = [];
  const totalW = SLOTS.reduce((s, t) => s + t.weight, 0);
  const pickSlot = () => {
    let r = rng() * totalW;
    for (let i = 0; i < SLOTS.length; i++) {
      r -= SLOTS[i].weight;
      if (r <= 0) return i;
    }
    return 0;
  };
  const speciesAt = (x: number, z: number, slot: number, h: number) => {
    if (Math.abs(x) < PLAY_HALF + 3 && Math.abs(z) < PLAY_HALF + 3) {
      if (slot === 3) return BIRCH;
      return h < 0.2 ? OAK_A : h < 0.36 ? OAK_B : BEECH;
    }
    // forest: species gather in stands
    const stand = hash2(Math.floor(x / 34), Math.floor(z / 34), 71);
    if (h < 0.55) return stand < 0.42 ? SPRUCE : stand < 0.78 ? BEECH : BIRCH;
    return h < 0.66 ? OAK_A : h < 0.8 ? SPRUCE : h < 0.92 ? BEECH : BIRCH;
  };
  const spacing = new Spacing(8);
  const addTree = (x: number, z: number): void => {
    const slot = pickSlot();
    const s = (0.85 + rng() * 0.45) * 2.4;
    const y = ctx.terrain.heightAt(x, z) - 0.12;
    const m = placeMatrix(x, y, z, rng() * 6.283, s, 0.06, rng);
    const k = speciesAt(x, z, slot, look());
    // species are authored in metres; oaks follow the layout scale (0.85 .. 1.3)
    if (k !== OAK_A && k !== OAK_B) {
      const f = (0.8 + look() * 0.55) / s;
      m.scale(new V3(f, f * (0.9 + look() * 0.25), f));
    } else m.scale(new V3(1 / 2.4, 1 / 2.4, 1 / 2.4));
    const tint = leafTint(look, false);
    spacing.add(x, z);
    // the lower valley stays open: a view of the water, not a wall of trunks
    if (onRiver(x, z, 1.8, 5)) return;
    perKind[k].push(m);
    tints[k].push(tint);
    if (Math.abs(x) < PLAY_HALF + 3 && Math.abs(z) < PLAY_HALF + 3)
      ctx.collision.addCircle(x, z, SLOTS[slot].trunkR * s);
  };
  // village zone: sparse groves
  let placed = 0;
  for (let a = 0; a < 60000 && placed < SCATTER.villageTrees; a++) {
    const x = (rng() - 0.5) * 2 * (FOREST_INNER + 8);
    const z = (rng() - 0.5) * 2 * (FOREST_INNER + 8);
    const c = Math.max(Math.abs(x), Math.abs(z));
    if (c > FOREST_INNER + 8) continue;
    if (inClearing(x, z)) continue;
    if (blocked(ctx, x, z, 5, 11, 5)) continue;
    const grove = hash2(Math.floor(x / 24), Math.floor(z / 24), 5);
    const p =
      (0.08 + 0.55 * Math.max(0, (c - 50) / 65)) * (grove > 0.5 ? 1.7 : 0.35);
    if (rng() > p) continue;
    if (!spacing.ok(x, z, 6)) continue;
    addTree(x, z);
    placed++;
  }
  report.villageTrees = String(placed);
  // forest ring
  let fp = 0;
  const fin = FOREST_INNER - 12;
  for (let a = 0; a < 200000 && fp < SCATTER.forestTrees; a++) {
    const x = (rng() - 0.5) * 2 * (MAP_HALF - 2);
    const z = (rng() - 0.5) * 2 * (MAP_HALF - 2);
    const c = Math.max(Math.abs(x), Math.abs(z));
    if (c < fin) continue;
    const pr = Math.min(1, Math.max(0.12, (c - fin) / 22));
    if (rng() > pr) continue;
    if (blocked(ctx, x, z, 4, 8, 4)) continue;
    if (!spacing.ok(x, z, 3.6)) continue;
    addTree(x, z);
    fp++;
  }
  report.forestTrees = String(fp);

  /* ---------- trees everywhere else: own stream, so the layout above stays put ---------- */
  {
    const ir = mulberry32(3131);
    const plant = (
      want: number,
      gap: number,
      clear: number,
      at: () => [number, number],
    ): number => {
      let n = 0;
      for (let a = 0; a < want * 60 && n < want; a++) {
        const [x, z] = at();
        if (Math.max(Math.abs(x), Math.abs(z)) > PLAY_HALF - 4) continue;
        if (blocked(ctx, x, z, 2.4, 2.6, 1.8)) continue;
        // leave room to walk between the trunk and whatever stands there already
        if (!ctx.collision.isFree(x, z, clear)) continue;
        if (doorway(x, z)) continue;
        if (!spacing.ok(x, z, gap)) continue;
        addTree(x, z);
        n++;
      }
      return n;
    };
    const along = (
      r: { x0: number; x1: number; z0: number; z1: number },
      off: number,
    ): [number, number] => {
      const w = r.x1 - r.x0;
      const d = r.z1 - r.z0;
      const t = ir() * 2 * (w + d);
      const o = off + ir() * 5;
      if (t < w) return [r.x0 + t, r.z0 - o];
      if (t < 2 * w) return [r.x0 + t - w, r.z1 + o];
      if (t < 2 * w + d) return [r.x0 - o, r.z0 + t - 2 * w];
      return [r.x1 + o, r.z0 + t - 2 * w - d];
    };
    const disc = (r0: number, r1: number): [number, number] => {
      const r = Math.sqrt(r0 * r0 + ir() * (r1 * r1 - r0 * r0));
      const t = ir() * Math.PI * 2;
      return [Math.cos(t) * r, Math.sin(t) * r];
    };
    const want = SCATTER.innerTrees;
    const yards = plant(want.yards, 7, 1.9, () => disc(SQUARE.r + 4, 62));
    const hedges = plant(want.hedgerows, 5, 1.7, () =>
      along(ir() < 0.5 ? PASTURE : CROP_FIELD, 2.2),
    );
    const shore = plant(want.shore, 6, 1.7, () => {
      const t = ir() * Math.PI * 2;
      const k = 1.22 + ir() * 0.35;
      const lx = Math.cos(t) * POND.rx * k;
      const lz = Math.sin(t) * POND.rz * k;
      const c = Math.cos(POND.rot);
      const s = Math.sin(POND.rot);
      return [POND.x + lx * c - lz * s, POND.z + lx * s + lz * c];
    });
    const meadows = plant(want.meadows, 5.5, 1.7, () => [
      (ir() - 0.5) * 2 * (FOREST_INNER + 4),
      (ir() - 0.5) * 2 * (FOREST_INNER + 4),
    ]);
    report.innerTrees = `${yards} yards, ${hedges} hedgerows, ${shore} shore, ${meadows} meadows`;
  }

  /* ---------- trees leaning out over the river ---------- */
  {
    const lr = mulberry32(6161);
    let n = 0;
    for (let i = 20; i < RIVER_LINE.length - 20; i += 4) {
      const s = RIVER_LINE[i];
      if (Math.abs(s.x) > PLAY_HALF + 10 || lr() > 0.8) continue;
      const side = lr() < 0.5 ? -1 : 1;
      const off = side * (s.half + 1.3 + lr() * 1.6);
      const x = s.x - s.dz * off;
      const z = s.z + s.dx * off;
      const lean = 0.1 + lr() * 0.24;
      const turn = lr() * 6.283;
      const size = 0.75 + lr() * 0.4;
      const pick = lr();
      const tint = leafTint(lr, false);
      if (onRiver(x, z, 0.7, 6) || openBank(x, z)) continue;
      if (blocked(ctx, x, z, 3, 5, 3) || !spacing.ok(x, z, 6)) continue;
      const k = pick < 0.4 ? BIRCH : pick < 0.8 ? BEECH : OAK_A;
      // tip the trunk about the axis along the bank, crown towards the water
      const q = new THREE.Quaternion()
        .setFromAxisAngle(
          new V3(s.dx * side, 0, s.dz * side).normalize(),
          -lean,
        )
        .multiply(
          new THREE.Quaternion().setFromAxisAngle(new V3(0, 1, 0), turn),
        );
      const f = k === OAK_A ? size * 0.9 : size;
      perKind[k].push(
        new THREE.Matrix4().compose(
          new V3(x, ctx.terrain.heightAt(x, z) - 0.25, z),
          q,
          new V3(f, f, f),
        ),
      );
      tints[k].push(tint);
      spacing.add(x, z);
      if (Math.abs(x) < PLAY_HALF + 3) ctx.collision.addCircle(x, z, 0.5 * f);
      n++;
    }
    report.riverTrees = String(n);
  }

  /* ---------- understorey and backdrop (close the gaps under the canopy) ---------- */
  const back = mulberry32(9001);
  const addBush = (x: number, z: number, s: number) => {
    if (pondWater(ctx, x, z)) return;
    const m = placeMatrix(
      x,
      ctx.terrain.heightAt(x, z) - 0.15,
      z,
      back() * 6.283,
      s,
      0.08,
      back,
    );
    const tint = leafTint(back, false);
    if (onRiver(x, z, 1.6)) return;
    bushes.push(m);
    bushTints.push(tint);
  };
  for (let a = 0; a < 40000 && bushes.length < SCATTER.forestBushes; a++) {
    const x = (back() - 0.5) * 2 * (MAP_HALF - 3);
    const z = (back() - 0.5) * 2 * (MAP_HALF - 3);
    if (Math.max(Math.abs(x), Math.abs(z)) < FOREST_INNER - 14) continue;
    if (blocked(ctx, x, z, 3, 8, 4)) continue;
    addBush(x, z, 0.6 + back() * 0.9);
  }
  // behind the walkable area only, so nothing here can be walked through
  const outer = PLAY_HALF + 3;
  const ring = (
    count: number,
    from: number,
    scale: () => number,
    list: THREE.Matrix4[],
    colors: THREE.Color[],
  ) => {
    for (let a = 0, n = 0; a < count * 12 && n < count; a++) {
      const x = (back() - 0.5) * 2 * (MAP_HALF - 1);
      const z = (back() - 0.5) * 2 * (MAP_HALF - 1);
      if (Math.max(Math.abs(x), Math.abs(z)) < from) continue;
      if (blocked(ctx, x, z, 3, 8, 4)) continue;
      const m = placeMatrix(
        x,
        ctx.terrain.heightAt(x, z) - 0.3,
        z,
        back() * 6.283,
        scale(),
      );
      const tint = leafTint(back, true);
      n++;
      if (onRiver(x, z, 1.8)) continue;
      list.push(m);
      colors.push(tint);
    }
  };
  // two silhouettes are enough at this range
  for (const [i, share] of [
    [BEECH, 0.55],
    [SPRUCE, 0.45],
  ])
    ring(
      Math.round(SCATTER.backdropTrees * share),
      outer,
      () => 0.8 + back() * 0.7,
      perKind[i],
      tints[i],
    );
  ring(
    SCATTER.backdropBushes,
    PLAY_HALF - 6,
    () => 1 + back() * 1.3,
    bushes,
    bushTints,
  );
  // where the river leaves the map the forest closes behind it, or the sky would show below
  {
    const er = mulberry32(2727);
    const ends = RIVER_LINE.filter(
      (s) => Math.abs(s.x) > MAP_HALF - 14 && Math.abs(s.x) < MAP_HALF - 2,
    );
    for (let i = 0; i < 110; i++) {
      const s = ends[Math.floor(er() * ends.length)];
      const off = (er() * 2 - 1) * (s.half + 8);
      const x = s.x - s.dz * off;
      const z = s.z + s.dx * off;
      if (Math.abs(x) > MAP_HALF - 1) continue;
      const tree = i % 2 === 0;
      const k = er() < 0.55 ? BEECH : SPRUCE;
      const m = placeMatrix(
        x,
        ctx.terrain.heightAt(x, z) - 0.2,
        z,
        er() * 6.283,
        tree ? 0.75 + er() * 0.6 : 1.3 + er() * 1.2,
      );
      (tree ? perKind[k] : bushes).push(m);
      (tree ? tints[k] : bushTints).push(leafTint(er, true));
    }
  }

  const trees: TreeField[] = [];
  kinds.forEach((k, i) => {
    const total = perKind[i].length;
    if (!total) return;
    report[k.name] = `x${total}`;
    trees.push(
      new TreeField(k.species, perKind[i], tints[i], {
        group,
        name: "tree_" + k.name,
        cast: true,
        solid,
      }),
    );
  });
  const treeDetail = new TreeDetail(camera, trees, [
    new TreeField(bush.species, bushes, bushTints, {
      group,
      name: "bush",
      cast: false,
    }),
  ]);
  /* ---------- pebbles along path edges, the square and the shore ---------- */
  {
    const geo = new THREE.IcosahedronGeometry(1, 0);
    geo.scale(1, 0.5, 0.8);
    geo.computeVertexNormals();
    const mat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 1,
      specularIntensity: 0.15,
      flatShading: true,
    });
    const list: THREE.Matrix4[] = [];
    const cols: THREE.Color[] = [];
    const add = (x: number, z: number) => {
      if (pondWater(ctx, x, z) || nearHouse(x, z, 0)) return;
      const s = 0.018 + back() ** 3 * 0.075;
      const m = placeMatrix(
        x,
        ctx.terrain.heightAt(x, z) + s * 0.12,
        z,
        back() * 6.283,
        s,
        0.5,
        back,
      );
      const v = 0.11 + back() * 0.17;
      if (onRiver(x, z, 0, 0.3)) return;
      list.push(m);
      cols.push(new THREE.Color(v * 1.2, v, v * 0.72));
    };
    for (let a = 0; a < 20000 && list.length < SCATTER.pebbles * 0.65; a++) {
      const seg = PATH_SEGS[Math.floor(back() * PATH_SEGS.length)];
      const t = back();
      const dx = seg.bx - seg.ax;
      const dz = seg.bz - seg.az;
      const len = Math.hypot(dx, dz);
      const off =
        (back() < 0.5 ? -1 : 1) * (seg.hw + (back() - 0.6) * (back() * 1.4));
      const x = seg.ax + dx * t - (dz / len) * off;
      const z = seg.az + dz * t + (dx / len) * off;
      if (Math.max(Math.abs(x), Math.abs(z)) < 90) add(x, z);
    }
    for (let i = 0; i < SCATTER.pebbles * 0.2; i++) {
      const a = back() * Math.PI * 2;
      const r = SQUARE.r + 1 - back() ** 2 * 7;
      add(SQUARE.x + Math.cos(a) * r, SQUARE.z + Math.sin(a) * r);
    }
    for (let i = 0; i < SCATTER.pebbles * 0.25; i++) {
      const p = pondPoint(back() * Math.PI * 2, 0.95 + back() * 0.4, {
        x: 0,
        z: 0,
      });
      add(p.x, p.z);
    }
    // cobbles washed up along the river, most of them on the inside of the bends
    {
      const pr = mulberry32(8181);
      const ground = getGround();
      for (const s of RIVER_LINE) {
        if (Math.abs(s.x) > PLAY_HALF) continue;
        for (let k = 0; k < 7; k++) {
          const off = (pr() < 0.5 ? -1 : 1) * (s.half - 1.1 + pr() * 3.4);
          const x = s.x - s.dz * off + pr() - 0.5;
          const z = s.z + s.dx * off + pr() - 0.5;
          const size = 0.03 + pr() ** 3 * 0.13;
          const v = 0.09 + pr() * 0.15;
          const spin = pr() * 6.283;
          const b = bankAt(x, z);
          if (!b || pr() > 0.5 + 0.7 * b.inner - 0.2 * Math.max(0, b.d))
            continue;
          if (distPath(x, z) < 0.2) continue;
          list.push(
            placeMatrix(
              x,
              ground.heightAt(x, z) + size * 0.1,
              z,
              spin,
              size,
              0.4,
              pr,
            ),
          );
          cols.push(new THREE.Color(v * 1.12, v, v * 0.8));
        }
      }
    }
    const f = new NearField(
      { max: 34, parts: [{ geometry: geo, material: mat }], cast: false },
      list.length,
      group,
      solid,
      "pebble",
    );
    f.setInstances(list, cols);
    fields.push(f);
  }

  /* ---------- shrubs ---------- */
  const shrubIds = ["shrub_01", "shrub_02", "shrub_03", "shrub_04"];
  const SHRUB_TINT = [
    new THREE.Color(0.75, 0.72, 0.6),
    new THREE.Color(0.42, 0.5, 0.26),
    new THREE.Color(0.68, 0.7, 0.55),
    new THREE.Color(0.48, 0.55, 0.34),
  ];
  const shrubModels: Model[] = [];
  for (const id of shrubIds) {
    const m = await getModel(ctx, id, mats);
    if (m) {
      if (m.fallback) {
        for (const p of m.parts)
          p.material = (p.material as THREE.Material).clone();
        report[id] = "FALLBACK";
      } else report[id] = "model";
      for (const p of m.parts) {
        // the scans are pale and glossy: matte and greener, or they read as dead sticks
        const src = p.material as THREE.MeshStandardMaterial;
        if (src.map)
          p.material = foliageMaterial(
            src.map,
            SHRUB_TINT[shrubModels.length],
            false,
          );
        applySway(p.material, 0.7, Math.max(1, m.height));
      }
      shrubModels.push(m);
    }
  }
  if (shrubModels.length) {
    const lists: THREE.Matrix4[][] = shrubModels.map(() => []);
    const addShrub = (x: number, z: number, s = 0.8 + rng() * 0.6): void => {
      if (pondWater(ctx, x, z)) return;
      const k = Math.floor(rng() * shrubModels.length);
      const m = placeMatrix(
        x,
        ctx.terrain.heightAt(x, z) - 0.05,
        z,
        rng() * 6.283,
        s,
        0.1,
        rng,
      );
      if (!onRiver(x, z, 1.2)) lists[k].push(m);
    };
    // around houses
    for (const h of HOUSES) {
      if (h.style === "barn") continue;
      const cs = Math.cos(h.rot);
      const sn = Math.sin(h.rot);
      const cnt = h.style === "shed" ? 3 : 6;
      for (let i = 0; i < cnt; i++) {
        const side = Math.floor(rng() * 3); // 0 back,1 left,2 right
        let lx: number;
        let lz: number;
        if (side === 0) {
          lx = (rng() - 0.5) * h.w;
          lz = -h.d / 2 - 0.8;
        } else {
          lx = (side === 1 ? -1 : 1) * (h.w / 2 + 0.9);
          lz = (rng() - 0.5) * h.d;
        }
        addShrub(
          h.x + lx * cs + lz * sn,
          h.z - lx * sn + lz * cs,
          0.6 + rng() * 0.4,
        );
      }
    }
    // along the outside of the pasture fence
    const { x0, x1, z0, z1 } = PASTURE;
    for (let i = 0; i < 40; i++) {
      const side = Math.floor(rng() * 4);
      let x: number;
      let z: number;
      const o = 0.9 + rng() * 0.8;
      if (side === 0) [x, z] = [x0 + rng() * (x1 - x0), z0 - o];
      else if (side === 1) [x, z] = [x0 + rng() * (x1 - x0), z1 + o];
      else if (side === 2) [x, z] = [x1 + o, z0 + rng() * (z1 - z0)];
      else [x, z] = [x0 - o, z0 + rng() * (z1 - z0)];
      if (side === 3 && Math.abs(z - PASTURE.gateZ) < 5) continue;
      if (distPath(x, z) < 1.5) continue;
      addShrub(x, z);
    }
    // pond shore
    for (let i = 0; i < 26; i++) {
      const a = rng() * Math.PI * 2;
      const f = 1.12 + rng() * 0.45;
      const lx = Math.cos(a) * POND.rx * f;
      const lz = Math.sin(a) * POND.rz * f;
      const c = Math.cos(POND.rot);
      const s = Math.sin(POND.rot);
      const x = POND.x + lx * c - lz * s;
      const z = POND.z + lx * s + lz * c;
      if (distPath(x, z) < 1.5) continue;
      addShrub(x, z, 0.7 + rng() * 0.7);
    }
    // random village scatter + forest understory
    let n = 0;
    for (let a = 0; a < 20000 && n < 70; a++) {
      const x = (rng() - 0.5) * 2 * PLAY_HALF;
      const z = (rng() - 0.5) * 2 * PLAY_HALF;
      if (inClearing(x, z, 0.7)) continue;
      if (blocked(ctx, x, z, 2, 6, 3)) continue;
      addShrub(x, z);
      n++;
    }
    n = 0;
    for (let a = 0; a < 20000 && n < 230; a++) {
      const x = (rng() - 0.5) * 2 * (MAP_HALF - 4);
      const z = (rng() - 0.5) * 2 * (MAP_HALF - 4);
      if (Math.max(Math.abs(x), Math.abs(z)) < FOREST_INNER - 15) continue;
      if (blocked(ctx, x, z, 2, 6, 3)) continue;
      addShrub(x, z, 0.9 + rng() * 0.8);
      n++;
    }
    shrubModels.forEach((m, i) => {
      if (!lists[i].length) return;
      const f = new NearField(
        { max: SCATTER.shrubCullDist, parts: m.parts, cast: false },
        lists[i].length,
        group,
        solid,
        "shrub" + i,
      );
      f.setInstances(lists[i]);
      fields.push(f);
    });
  }

  /* ---------- rocks, stumps, dead trunks ---------- */
  interface RockDef {
    id: string;
    count: number;
    colR: number;
    cast: boolean;
    forestOnly?: boolean;
  }
  const rockDefs: RockDef[] = [
    { id: "boulder_01", count: 34, colR: 0.42, cast: true },
    { id: "rock_moss_set_01", count: 40, colR: 0.0, cast: true },
    { id: "stone_01", count: 60, colR: 0.0, cast: false },
    { id: "tree_stump_01", count: 26, colR: 0.35, cast: true },
    {
      id: "dead_tree_trunk",
      count: 14,
      colR: 0.3,
      cast: true,
      forestOnly: true,
    },
  ];
  for (const rd of rockDefs) {
    // the mossy rock set was processed into one file per rock
    const file = rd.id === "rock_moss_set_01" ? "rock_moss_01" : rd.id;
    const m = await getModel(ctx, file, mats);
    if (!m) {
      report[rd.id] = "MISSING";
      continue;
    }
    report[rd.id] = m.fallback ? "FALLBACK" : "model";
    const list: THREE.Matrix4[] = [];
    // the per-rock files are not normalised: bring them to shin height
    const fit = rd.id === "rock_moss_set_01" ? Math.min(1, 0.45 / m.height) : 1;
    const place = (x: number, z: number, size: number) => {
      const s = size * fit;
      const at = placeMatrix(
        x,
        ctx.terrain.heightAt(x, z) - 0.08,
        z,
        rng() * 6.283,
        s,
        0.12,
        rng,
      );
      if (onRiver(x, z, 0.4)) return;
      list.push(at);
      if (rd.colR > 0)
        ctx.collision.addCircle(
          x,
          z,
          Math.max(0.3, (m.width / 2) * rd.colR * 2 * s),
        );
    };
    let n = 0;
    // pond shore share
    const shore =
      rd.id === "stone_01" || rd.id === "rock_moss_set_01"
        ? 12
        : rd.id === "boulder_01"
          ? 5
          : 0;
    for (let i = 0; i < shore; i++) {
      const a = rng() * Math.PI * 2;
      const f = 1.0 + rng() * 0.5;
      const lx = Math.cos(a) * POND.rx * f;
      const lz = Math.sin(a) * POND.rz * f;
      const c = Math.cos(POND.rot);
      const s = Math.sin(POND.rot);
      const x = POND.x + lx * c - lz * s;
      const z = POND.z + lx * s + lz * c;
      if (pondWater(ctx, x, z) || distPath(x, z) < 1.2) continue;
      place(x, z, 0.7 + rng() * 0.7);
      n++;
    }
    for (let a = 0; a < 40000 && n < rd.count; a++) {
      const x =
        (rng() - 0.5) * 2 * (rd.forestOnly ? MAP_HALF - 6 : PLAY_HALF + 20);
      const z =
        (rng() - 0.5) * 2 * (rd.forestOnly ? MAP_HALF - 6 : PLAY_HALF + 20);
      const c = Math.max(Math.abs(x), Math.abs(z));
      if (rd.forestOnly && c < FOREST_INNER - 20) continue;
      if (inClearing(x, z, 0.75)) continue;
      if (blocked(ctx, x, z, 2.5, 7, 3)) continue;
      // clusters: bias to a few seeds
      if (
        hash2(Math.floor(x / 30), Math.floor(z / 30), 11) > 0.55 &&
        rng() > 0.25
      )
        continue;
      place(x, z, 0.7 + rng() * 0.9);
      n++;
    }
    // stones standing in the river: sunk so that just the top breaks the water
    const kindOf = ["rock_moss_set_01", "stone_01", "boulder_01"].indexOf(
      rd.id,
    );
    const shades: THREE.Color[] = [];
    if (kindOf >= 0) {
      for (let i = 0; i < list.length; i++)
        shades.push(new THREE.Color(1, 1, 1));
      const sr = mulberry32(515 + kindOf);
      const waterY = getGround().waterY;
      riverStones().forEach((st, i) => {
        // the large ones are boulders, the rest a mix of the other two
        const kind = st.r > 0.4 && i % 2 ? 2 : hash2(i, 3, 57) < 0.62 ? 0 : 1;
        const m4 = placeMatrix(0, 0, 0, sr() * 6.283, 1, 0.5, sr);
        if (kind !== kindOf) return;
        const f = (st.r * 2.5) / m.width;
        // the ones in the deep are stretched down to the bed
        const fy = Math.max(f, (st.top + st.deep + 0.35) / m.height);
        m4.scale(new V3(f, fy, f)).setPosition(
          st.x,
          waterY + st.top - m.height * fy,
          st.z,
        );
        list.push(m4);
        // wet, silted grey-brown instead of the dry rock's red
        const l = 0.32 + 0.22 * hash2(i, 5, 57);
        shades.push(new THREE.Color(l * 0.66, l * 1.04, l * 0.9));
        if (st.r > 0.3) ctx.collision.addCircle(st.x, st.z, st.r * 0.9);
      });
    }
    if (!list.length) continue;
    const f = new NearField(
      {
        max: SCATTER.rockCullDist,
        parts: m.parts,
        cast: rd.cast,
        solid: rd.colR > 0,
      },
      list.length,
      group,
      solid,
      "rock_" + rd.id,
    );
    f.setInstances(list, shades.length ? shades : undefined);
    fields.push(f);
  }

  /* ---------- ground cover (cell streamed) ---------- */
  const cover = await buildCover(ctx, mats, group, report);

  const first = camera.position;
  for (const f of fields) f.rebucket(first.x, first.z, true);
  treeDetail.update();

  let timer = 0;
  return {
    report,
    update(dt: number, time: number) {
      windTime.value = time;
      treeDetail.update();
      timer += dt;
      if (timer >= SCATTER.rebucketInterval) {
        timer = 0;
        const p = camera.position;
        // amortise: at most half the fields per tick
        for (const f of fields) f.rebucket(p.x, p.z);
        cover?.update(p.x, p.z);
      }
    },
  };
}

/* ------------------------------------------------------------------ */
/* Ground cover                                                        */
/* ------------------------------------------------------------------ */

const CELL = 16;
/** Metres the player can walk before the plants in range are listed anew. */
const COVER_STEP = 2;

/** Every plant thins away at its own distance, all of them before the list ends. */
function fadeCover(m: THREE.Material): void {
  const prev = m.onBeforeCompile;
  const end = SCATTER.coverRadius - COVER_STEP - 2;
  m.onBeforeCompile = (shader, renderer) => {
    prev?.call(m, shader, renderer);
    shader.vertexShader = shader.vertexShader.replace(
      "#include <begin_vertex>",
      `#include <begin_vertex>
      {
        vec2 root = instanceMatrix[3].xz;
        float gone = ${end.toFixed(1)} * mix(0.62, 1.0, fract(sin(dot(root, vec2(12.9898, 78.233))) * 43758.5453));
        float keep = 1.0 - smoothstep(gone * 0.68, gone, distance(root, cameraPosition.xz));
        transformed *= vec3(keep, 0.4 + 0.6 * keep, keep);
        if (keep <= 0.0) transformed = vec3(0.0);
      }`,
    );
  };
  m.customProgramCacheKey = () => "cover-fade";
}

interface CoverType {
  id: string;
  /** only grows as a ragged fringe along paths, the square and the shore */
  edge?: boolean;
  density: number;
  cap: number;
  scale: [number, number];
  model: Model | null;
  mesh: THREE.InstancedMesh[];
}

async function buildCover(
  ctx: GameContext,
  mats: Mats,
  group: THREE.Group,
  report: Record<string, string>,
): Promise<{ update(x: number, z: number): void } | null> {
  const defs: Array<Omit<CoverType, "model" | "mesh">> = [
    { id: "grass_medium_01", density: 0.1, cap: 1600, scale: [0.8, 1.4] },
    { id: "grass_medium_02", density: 0.1, cap: 1600, scale: [0.8, 1.4] },
    { id: "dandelion_01", density: 0.028, cap: 600, scale: [0.8, 1.3] },
    { id: "celandine_01", density: 0.02, cap: 500, scale: [0.8, 1.3] },
    { id: "nettle_plant", density: 0.012, cap: 300, scale: [0.8, 1.3] },
    {
      id: "grass_medium_02b",
      density: 1.6,
      cap: 2000,
      scale: [0.5, 1.2],
      edge: true,
    },
  ];
  const types: CoverType[] = [];
  for (const d of defs) {
    const model = await loadModelFile(ctx, d.id);
    report[d.id] = model ? "model" : "MISSING (skipped)";
    if (!model) continue;
    // warmer and lighter than the scans, lit as soft foliage so no blade turns black
    for (const p of model.parts) {
      const src = p.material as THREE.MeshStandardMaterial;
      if (src.map)
        p.material = foliageMaterial(
          src.map,
          new THREE.Color(1.7, 1.55, 0.8),
          false,
        );
      fadeCover(p.material as THREE.Material);
    }
    const mesh: THREE.InstancedMesh[] = [];
    for (const p of model.parts) {
      const im = new THREE.InstancedMesh(p.geometry, p.material, d.cap);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.count = 0;
      im.frustumCulled = false;
      im.boundingSphere = new THREE.Sphere(new V3(0, 0, 0), 1e4);
      im.castShadow = false;
      im.receiveShadow = true;
      im.name = "cover_" + d.id;
      group.add(im);
      mesh.push(im);
    }
    types.push({ ...d, model, mesh });
  }
  if (!types.length) return null;

  const cache = new Map<string, Float32Array[]>();
  const cellOf = (i: number, j: number): Float32Array[] => {
    const key = i + "," + j;
    let c = cache.get(key);
    if (c) return c;
    c = types.map((t, ti) => {
      const r = mulberry32(Math.floor(hash2(i, j, 31 + ti) * 4e9));
      const n = Math.round(
        t.density * CELL * CELL * (0.6 + 0.8 * hash2(i, j, 99)),
      );
      const out: number[] = [];
      const m = new THREE.Matrix4();
      for (let k = 0; k < n; k++) {
        const x = (i + r()) * CELL;
        const z = (j + r()) * CELL;
        if (Math.abs(x) > PLAY_HALF + 15 || Math.abs(z) > PLAY_HALF + 15)
          continue;
        if (pondWater(ctx, x, z)) continue;
        if (t.edge) {
          const dp = distPath(x, z);
          const ds = Math.hypot(x - SQUARE.x, z - SQUARE.z) - SQUARE.r;
          const q = pondQ(x, z);
          const fringe =
            (dp > -0.25 && dp < 0.7 && ds > 0.3) ||
            (ds > 0.2 && ds < 1.8 && dp > -0.1) ||
            (q > 1.2 && q < 1.5 && dp > 0);
          if (!fringe) continue;
        } else {
          if (distPath(x, z) < 0.4) continue;
          if (Math.hypot(x, z) < SQUARE.r * 0.9) continue;
          if (inPondArea(x, z, 0.5)) continue;
        }
        if (nearHouse(x, z, -0.5)) continue;
        if (inRect(x, z, CROP_FIELD, 0)) continue;
        if (onRiver(x, z, 0.7, 1)) continue;
        const s = t.scale[0] + r() * (t.scale[1] - t.scale[0]);
        const q = new THREE.Quaternion().setFromAxisAngle(
          new V3(0, 1, 0),
          r() * 6.283,
        );
        m.compose(
          new V3(x, ctx.terrain.heightAt(x, z) - 0.02, z),
          q,
          new V3(s, s, s),
        );
        out.push(...m.elements);
      }
      return new Float32Array(out);
    });
    cache.set(key, c);
    if (cache.size > 400) {
      const first = cache.keys().next().value;
      if (first !== undefined) cache.delete(first);
    }
    return c;
  };

  let lx = 1e9;
  let lz = 1e9;
  const R = SCATTER.coverRadius;
  return {
    update(cx: number, cz: number) {
      if ((cx - lx) ** 2 + (cz - lz) ** 2 < COVER_STEP ** 2) {
        // meanwhile lay out the cells ahead, one at a time, so that no step has to plant a whole row
        const e = R + CELL;
        for (let i = Math.floor((cx - e) / CELL); i * CELL <= cx + e; i++)
          for (let j = Math.floor((cz - e) / CELL); j * CELL <= cz + e; j++)
            if (!cache.has(i + "," + j)) {
              cellOf(i, j);
              return;
            }
        return;
      }
      lx = cx;
      lz = cz;
      const i0 = Math.floor((cx - R) / CELL);
      const i1 = Math.floor((cx + R) / CELL);
      const j0 = Math.floor((cz - R) / CELL);
      const j1 = Math.floor((cz + R) / CELL);
      const counts = types.map(() => 0);
      const r2 = R * R;
      for (let i = i0; i <= i1; i++)
        for (let j = j0; j <= j1; j++) {
          const data = cellOf(i, j);
          types.forEach((t, ti) => {
            const arr = data[ti];
            for (let o = 0; o < arr.length; o += 16) {
              const dx = arr[o + 12] - cx;
              const dz = arr[o + 14] - cz;
              if (dx * dx + dz * dz > r2) continue;
              const c = counts[ti];
              if (c >= t.cap) return;
              counts[ti]++;
              const src = arr.subarray(o, o + 16);
              for (const m of t.mesh)
                (m.instanceMatrix.array as Float32Array).set(src, c * 16);
            }
          });
        }
      types.forEach((t, ti) => {
        for (const m of t.mesh) {
          m.count = counts[ti];
          m.instanceMatrix.clearUpdateRanges();
          m.instanceMatrix.addUpdateRange(0, counts[ti] * 16);
          m.instanceMatrix.needsUpdate = true;
        }
      });
    },
  };
}
