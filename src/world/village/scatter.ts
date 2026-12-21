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
} from "../layout";
import { fallbackTree } from "./fallback";
import {
  applySway,
  getModel,
  hash2,
  loadModelFile,
  mulberry32,
  resolveModelPath,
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
  /** full-detail trees closer than this (m) */
  treeLod0: 55,
  /** max number of full-detail trees per type */
  treeLod0Cap: 14,
  /** total triangle budgets for full-detail / LOD1 trees (all types together) */
  lod0TriBudget: 700000,
  lod1TriBudget: 500000,
  /** LOD1 trees up to this distance, billboards beyond */
  treeLod1: 135,
  villageTrees: 150,
  forestTrees: 1000,
  shrubCullDist: 95,
  rockCullDist: 150,
  coverRadius: 40,
  rebucketInterval: 0.25,
};

const V3 = THREE.Vector3;

/* ------------------------------------------------------------------ */
/* LOD instanced field                                                 */
/* ------------------------------------------------------------------ */

interface LevelDef {
  /** distance (m) up to which this level is used */
  max: number;
  cap: number;
  parts: ModelPart[];
  cast: boolean;
  solid?: boolean;
}

interface Level {
  max: number;
  cap: number;
  meshes: THREE.InstancedMesh[];
}

export class LodField {
  n = 0;
  mats = new Float32Array(0);
  private xs = new Float32Array(0);
  private zs = new Float32Array(0);
  private levels: Level[] = [];
  private d2 = new Float32Array(0);
  private lv = new Int8Array(0);
  private counts: number[];
  private lastX = 1e9;
  private lastZ = 1e9;

  constructor(
    defs: LevelDef[],
    private capacity: number,
    group: THREE.Group,
    solidList: THREE.Object3D[],
    name: string,
  ) {
    this.counts = defs.map(() => 0);
    this.mats = new Float32Array(capacity * 16);
    this.xs = new Float32Array(capacity);
    this.zs = new Float32Array(capacity);
    this.d2 = new Float32Array(capacity);
    this.lv = new Int8Array(capacity);
    const bound = new THREE.Sphere(new V3(0, 40, 0), MAP_HALF * 1.6);
    for (const d of defs) {
      const meshes: THREE.InstancedMesh[] = [];
      for (const p of d.parts) {
        const im = new THREE.InstancedMesh(p.geometry, p.material, capacity);
        im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        im.count = 0;
        im.frustumCulled = false;
        im.boundingSphere = bound;
        im.castShadow = d.cast;
        im.receiveShadow = true;
        im.name = `${name}_L${this.levels.length}`;
        group.add(im);
        if (d.solid) solidList.push(im);
        meshes.push(im);
      }
      this.levels.push({ max: d.max, cap: d.cap, meshes });
    }
  }

  setInstances(list: THREE.Matrix4[]): void {
    this.n = Math.min(list.length, this.capacity);
    const p = new V3();
    for (let i = 0; i < this.n; i++) {
      list[i].toArray(this.mats, i * 16);
      p.setFromMatrixPosition(list[i]);
      this.xs[i] = p.x;
      this.zs[i] = p.z;
    }
  }

  rebucket(cx: number, cz: number, force = false): void {
    if (!force) {
      const dx = cx - this.lastX;
      const dz = cz - this.lastZ;
      if (dx * dx + dz * dz < 1.5 * 1.5) return;
    }
    this.lastX = cx;
    this.lastZ = cz;
    const L = this.levels.length;
    const cnt = this.counts;
    cnt.fill(0);
    const { n, xs, zs, d2, lv } = this;
    let overflow = false;
    for (let i = 0; i < n; i++) {
      const dx = xs[i] - cx;
      const dz = zs[i] - cz;
      const dd = dx * dx + dz * dz;
      d2[i] = dd;
      let l = 0;
      while (l < L && dd >= this.levels[l].max * this.levels[l].max) l++;
      lv[i] = l < L ? l : -1;
      if (l < L && ++cnt[l] > this.levels[l].cap) overflow = true;
    }
    if (overflow) {
      const order = Array.from({ length: n }, (_, i) => i).sort(
        (a, b) => d2[a] - d2[b],
      );
      cnt.fill(0);
      for (const i of order) {
        let l = lv[i];
        while (l >= 0 && l < L && cnt[l] >= this.levels[l].cap) l++;
        if (l >= L) l = -1;
        lv[i] = l;
        if (l >= 0) cnt[l]++;
      }
    }
    cnt.fill(0);
    for (let i = 0; i < n; i++) {
      const l = lv[i];
      if (l < 0) continue;
      const c = cnt[l]++;
      const src = this.mats.subarray(i * 16, i * 16 + 16);
      for (const m of this.levels[l].meshes)
        (m.instanceMatrix.array as Float32Array).set(src, c * 16);
    }
    for (let l = 0; l < L; l++)
      for (const m of this.levels[l].meshes) {
        m.count = cnt[l];
        m.instanceMatrix.needsUpdate = true;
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

/** Hard keep-out used by everything (structures, water, paths). */
function blocked(
  ctx: GameContext,
  x: number,
  z: number,
  pathMargin: number,
  houseMargin: number,
  rectMargin: number,
): boolean {
  if (ctx.terrain.waterAt(x, z) !== null) return true;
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

interface TreeType {
  id: string;
  weight: number;
  /** trunk collider radius at scale 1 */
  trunkR: number;
}

const TREE_TYPES: TreeType[] = [
  { id: "island_tree_01", weight: 3, trunkR: 0.5 },
  { id: "island_tree_02", weight: 3, trunkR: 0.5 },
  { id: "island_tree_03", weight: 3, trunkR: 0.5 },
  { id: "tree_small_02", weight: 2, trunkR: 0.3 },
];

async function loadBillboard(
  ctx: GameContext,
  id: string,
  model: Model,
): Promise<ModelPart | null> {
  try {
    const path = await resolveModelPath(id, "_billboard");
    const tex = await ctx.assets.texture(path, true, 1);
    const img = tex.image as { width: number; height: number } | undefined;
    const aspect = img && img.height ? img.width / img.height : 0.8;
    const H = model.height;
    const W = H * aspect;
    const geos: THREE.BufferGeometry[] = [];
    for (let k = 0; k < 2; k++) {
      const g = new THREE.PlaneGeometry(W, H);
      g.translate(0, H / 2, 0);
      g.rotateY((k * Math.PI) / 2);
      geos.push(g);
    }
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    let base = 0;
    for (const g of geos) {
      const p = g.getAttribute("position");
      const u = g.getAttribute("uv");
      for (let i = 0; i < p.count; i++) {
        pos.push(p.getX(i), p.getY(i), p.getZ(i));
        uv.push(u.getX(i), u.getY(i));
      }
      const ix = g.index!;
      for (let i = 0; i < ix.count; i++) idx.push(base + ix.getX(i));
      base += p.count;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    const nrm: number[] = [];
    for (let i = 0; i < pos.length / 3; i++) nrm.push(0, 1, 0);
    geo.setAttribute("normal", new THREE.Float32BufferAttribute(nrm, 3));
    geo.setIndex(idx);
    geo.computeBoundingSphere();
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      alphaTest: 0.5,
      side: THREE.DoubleSide,
      roughness: 1,
      metalness: 0,
      // up-facing normals catch the full sky light; darken so far trees match the 3D ones
      color: new THREE.Color(1.2, 1.32, 0.82),
      envMapIntensity: 0.5,
    });
    // both sides of the card keep the up-facing normal (three flips it on back faces -> near-black trees)
    mat.customProgramCacheKey = () => "tree-billboard";
    mat.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace(
        "#include <normal_fragment_begin>",
        "#include <normal_fragment_begin>\nnormal = normalize(vNormal);",
      );
    };
    return { geometry: geo, material: mat };
  } catch {
    return null;
  }
}

export interface ScatterOut {
  update(dt: number, time: number): void;
  report: Record<string, string>;
}

export async function buildScatter(
  ctx: GameContext,
  mats: Mats,
  group: THREE.Group,
): Promise<ScatterOut> {
  const report: Record<string, string> = {};
  const rng = mulberry32(777);
  const fields: LodField[] = [];
  const solid = ctx.solidMeshes;
  const camera = ctx.camera;

  /* ---------- load tree models ---------- */
  interface TreeLoaded {
    type: TreeType;
    lod0: Model;
    lod1: Model;
    bb: ModelPart | null;
  }
  const trees: TreeLoaded[] = [];
  await Promise.all(
    TREE_TYPES.map(async (t, vi) => {
      let l0 = await loadModelFile(ctx, t.id);
      let l1 = await loadModelFile(ctx, t.id, "_lod1");
      report[t.id] = l0 ? "model" : "FALLBACK";
      if (!l0) {
        l0 = fallbackTree(mats, vi, 0);
        for (const p of l0.parts)
          p.material = (p.material as THREE.Material).clone();
        l1 = fallbackTree(mats, vi, 1);
        for (const p of l1.parts)
          p.material = (p.material as THREE.Material).clone();
      } else if (!l1) {
        l1 = l0;
        report[t.id] += " (no lod1)";
      }
      const bb = l0.fallback ? null : await loadBillboard(ctx, t.id, l0);
      if (!bb && !l0.fallback) report[t.id] += " (no billboard)";
      for (const p of [...l0.parts, ...l1.parts])
        if (!l0.fallback)
          for (const mm of [
            p.material,
          ].flat() as THREE.MeshStandardMaterial[]) {
            // leaves and bark are matte: no blue sky sheen
            mm.roughness = 1;
            mm.roughnessMap = null;
            mm.envMapIntensity = 0.3;
            mm.color.setRGB(1.12, 1.08, 0.8);
            // the scanned bark is very pale: without this trunks read as white ghosts
            if (!/leaves/i.test(mm.name)) mm.color.setRGB(0.7, 0.6, 0.47);
          }
      for (const p of [...l0.parts, ...l1.parts])
        applySway(p.material, 1, Math.max(4, l0.height));
      trees.push({ type: t, lod0: l0, lod1: l1, bb });
    }),
  );
  trees.sort((a, b) => TREE_TYPES.indexOf(a.type) - TREE_TYPES.indexOf(b.type));

  /* ---------- tree placement ---------- */
  const perType: THREE.Matrix4[][] = trees.map(() => []);
  const totalW = trees.reduce((s, t) => s + t.type.weight, 0);
  const pickType = () => {
    let r = rng() * totalW;
    for (let i = 0; i < trees.length; i++) {
      r -= trees[i].type.weight;
      if (r <= 0) return i;
    }
    return 0;
  };
  const spacing = new Spacing(8);
  const addTree = (x: number, z: number): void => {
    const ti = pickType();
    const t = trees[ti];
    // source trees are only 2.6-5 m tall; real village trees are ~8-14 m
    const s = (0.85 + rng() * 0.45) * 2.4;
    const y = ctx.terrain.heightAt(x, z) - 0.12;
    perType[ti].push(placeMatrix(x, y, z, rng() * 6.283, s, 0.06, rng));
    spacing.add(x, z);
    if (Math.abs(x) < PLAY_HALF + 3 && Math.abs(z) < PLAY_HALF + 3)
      ctx.collision.addCircle(x, z, t.type.trunkR * s);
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

  const triCount = (m: Model): number =>
    m.parts.reduce(
      (a, p) =>
        a +
        (p.geometry.index
          ? p.geometry.index.count
          : p.geometry.getAttribute("position").count) /
          3,
      0,
    );
  trees.forEach((t, i) => {
    const total = perType[i].length;
    if (!total) return;
    const t0 = Math.max(1, triCount(t.lod0));
    const t1 = Math.max(1, triCount(t.lod1));
    // keep the tree triangle budget bounded whatever the assets weigh
    const cap0 = Math.max(
      2,
      Math.min(SCATTER.treeLod0Cap, Math.floor(SCATTER.lod0TriBudget / 4 / t0)),
    );
    const cap1 = Math.max(
      8,
      Math.min(400, Math.floor(SCATTER.lod1TriBudget / 4 / t1)),
    );
    report[t.type.id] +=
      ` tris ${Math.round(t0)}/${Math.round(t1)} caps ${cap0}/${cap1}`;
    const defs: LevelDef[] = [
      {
        max: SCATTER.treeLod0,
        cap: cap0,
        parts: t.lod0.parts,
        cast: true,
        solid: true,
      },
      {
        max: SCATTER.treeLod1,
        cap: cap1,
        parts: t.lod1.parts,
        cast: false,
        solid: true,
      },
    ];
    if (t.bb) defs.push({ max: 1e5, cap: 1e9, parts: [t.bb], cast: false });
    else {
      // no billboard yet: very cheap procedural silhouette for the far forest
      const far = fallbackTree(mats, TREE_TYPES.indexOf(t.type), 1);
      for (const p of far.parts)
        p.material = (p.material as THREE.Material).clone();
      defs.push({ max: 1e5, cap: 1e9, parts: far.parts, cast: false });
    }
    const f = new LodField(defs, total, group, solid, "tree_" + t.type.id);
    f.setInstances(perType[i]);
    fields.push(f);
  });

  /* ---------- shrubs ---------- */
  const shrubIds = ["shrub_01", "shrub_02", "shrub_03", "shrub_04"];
  const shrubModels: Model[] = [];
  for (const id of shrubIds) {
    const m = await getModel(ctx, id, mats);
    if (m) {
      if (m.fallback) {
        for (const p of m.parts)
          p.material = (p.material as THREE.Material).clone();
        report[id] = "FALLBACK";
      } else report[id] = "model";
      for (const p of m.parts)
        applySway(p.material, 0.7, Math.max(1, m.height));
      shrubModels.push(m);
    }
  }
  if (shrubModels.length) {
    const lists: THREE.Matrix4[][] = shrubModels.map(() => []);
    const addShrub = (x: number, z: number, s = 0.8 + rng() * 0.6): void => {
      if (ctx.terrain.waterAt(x, z) !== null) return;
      const k = Math.floor(rng() * shrubModels.length);
      lists[k].push(
        placeMatrix(
          x,
          ctx.terrain.heightAt(x, z) - 0.05,
          z,
          rng() * 6.283,
          s,
          0.1,
          rng,
        ),
      );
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
      const f = new LodField(
        [{ max: SCATTER.shrubCullDist, cap: 1e9, parts: m.parts, cast: false }],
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
    const m = await getModel(ctx, rd.id, mats);
    if (!m) {
      report[rd.id] = "MISSING";
      continue;
    }
    report[rd.id] = m.fallback ? "FALLBACK" : "model";
    const list: THREE.Matrix4[] = [];
    const place = (x: number, z: number, s: number) => {
      list.push(
        placeMatrix(
          x,
          ctx.terrain.heightAt(x, z) - 0.08,
          z,
          rng() * 6.283,
          s,
          0.12,
          rng,
        ),
      );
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
      if (ctx.terrain.waterAt(x, z) !== null || distPath(x, z) < 1.2) continue;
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
    if (!list.length) continue;
    const f = new LodField(
      [
        {
          max: SCATTER.rockCullDist,
          cap: 1e9,
          parts: m.parts,
          cast: rd.cast,
          solid: rd.colR > 0,
        },
      ],
      list.length,
      group,
      solid,
      "rock_" + rd.id,
    );
    f.setInstances(list);
    fields.push(f);
  }

  /* ---------- ground cover (cell streamed) ---------- */
  const cover = await buildCover(ctx, mats, group, report);

  const first = camera.position;
  for (const f of fields) f.rebucket(first.x, first.z, true);

  let timer = 0;
  return {
    report,
    update(dt: number, time: number) {
      windTime.value = time;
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

interface CoverType {
  id: string;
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
  ];
  const types: CoverType[] = [];
  for (const d of defs) {
    const model = await loadModelFile(ctx, d.id);
    report[d.id] = model ? "model" : "MISSING (skipped)";
    if (!model) continue;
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
        if (ctx.terrain.waterAt(x, z) !== null) continue;
        if (distPath(x, z) < 0.4) continue;
        if (Math.hypot(x, z) < SQUARE.r * 0.9) continue;
        if (nearHouse(x, z, -0.5)) continue;
        if (inRect(x, z, CROP_FIELD, 0)) continue;
        if (inPondArea(x, z, 0.5)) continue;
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
      if ((cx - lx) ** 2 + (cz - lz) ** 2 < 4 * 4) return;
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
          m.instanceMatrix.needsUpdate = true;
        }
      });
    },
  };
}
