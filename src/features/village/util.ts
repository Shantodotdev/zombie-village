import { fetchFile } from "../../core/fetch-file";
import * as THREE from "three";
import type { GameContext } from "../../core/types";

export type Rng = () => number;

export function mulberry32(seed: number): Rng {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deterministic hash of 2 ints -> [0,1). */
export function hash2(x: number, z: number, seed = 0): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(z | 0, 668265263) ^ seed;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function rrange(r: Rng, a: number, b: number): number {
  return a + (b - a) * r();
}

const V = THREE.Vector3;
type V3 = THREE.Vector3;

/**
 * Accumulates world-space geometry with world-scale UVs (1 UV unit = `tile` metres),
 * flat or smooth normals and per-vertex colour. Local coordinates are transformed by
 * the current matrix `m` (push/pop to compose).
 */
export class MeshBuilder {
  private pos: number[] = [];
  private nor: number[] = [];
  private uv: number[] = [];
  private col: number[] = [];
  private idx: number[] = [];
  m = new THREE.Matrix4();
  color = new THREE.Color(1, 1, 1);
  tile = 2;
  private longGrain = false;
  private stack: THREE.Matrix4[] = [];

  push(m: THREE.Matrix4): this {
    this.stack.push(this.m.clone());
    this.m.multiply(m);
    return this;
  }
  pop(): this {
    const p = this.stack.pop();
    if (p) this.m = p;
    return this;
  }
  reset(m?: THREE.Matrix4): this {
    this.stack.length = 0;
    if (m) this.m.copy(m);
    else this.m.identity();
    return this;
  }
  get empty(): boolean {
    return this.pos.length === 0;
  }
  setColor(c: THREE.ColorRepresentation, jitter = 0, r?: Rng): this {
    this.color.set(c);
    if (jitter && r) {
      const j = 1 + (r() - 0.5) * 2 * jitter;
      this.color.multiplyScalar(j);
    }
    return this;
  }

  private w(p: V3): V3 {
    return p.clone().applyMatrix4(this.m);
  }

  private vert(p: V3, n: V3, u: number, v: number): number {
    const i = this.pos.length / 3;
    this.pos.push(p.x, p.y, p.z);
    this.nor.push(n.x, n.y, n.z);
    this.uv.push(u, v);
    this.col.push(this.color.r, this.color.g, this.color.b);
    return i;
  }

  private poly(P: V3[], n: V3): void {
    const e1 = new V().subVectors(P[1], P[0]);
    const e2 = new V().subVectors(P[P.length - 1], P[0]);
    // beams, posts and boards: wood grain (texture v) runs along the long side
    if (this.longGrain && e1.lengthSq() > e2.lengthSq()) e1.crossVectors(e1, n);
    e1.normalize();
    const v = new V().crossVectors(n, e1);
    const ids: number[] = [];
    for (const p of P) {
      const d = new V().subVectors(p, P[0]);
      ids.push(this.vert(p, n, d.dot(e1) / this.tile, d.dot(v) / this.tile));
    }
    for (let i = 1; i < P.length - 1; i++)
      this.idx.push(ids[0], ids[i], ids[i + 1]);
  }

  /** Quad a,b,c,d counter-clockwise from the outside; `ref` is an interior point (local) used to fix winding. */
  quad(a: V3, b: V3, c: V3, d: V3, ref?: V3): void {
    const A = this.w(a);
    let B = this.w(b);
    const C = this.w(c);
    let D = this.w(d);
    const n = new V().subVectors(B, A).cross(new V().subVectors(D, A));
    if (n.lengthSq() < 1e-14) return;
    n.normalize();
    if (ref) {
      const R = this.w(ref);
      const cen = A.clone().add(B).add(C).add(D).multiplyScalar(0.25);
      if (n.dot(cen.sub(R)) < 0) {
        [B, D] = [D, B];
        n.negate();
      }
    }
    this.poly([A, B, C, D], n);
  }

  tri(a: V3, b: V3, c: V3, ref?: V3): void {
    const A = this.w(a);
    let B = this.w(b);
    let C = this.w(c);
    const n = new V().subVectors(B, A).cross(new V().subVectors(C, A));
    if (n.lengthSq() < 1e-14) return;
    n.normalize();
    if (ref) {
      const R = this.w(ref);
      const cen = A.clone()
        .add(B)
        .add(C)
        .multiplyScalar(1 / 3);
      if (n.dot(cen.sub(R)) < 0) {
        [B, C] = [C, B];
        n.negate();
      }
    }
    this.poly([A, B, C], n);
  }

  /** Convex prism between two 4-corner rings (cyclic order). */
  prism(c0: V3[], c1: V3[]): void {
    const ref = new V();
    for (const p of c0) ref.add(p);
    for (const p of c1) ref.add(p);
    ref.multiplyScalar(1 / 8);
    const dims = [
      c0[0].distanceTo(c0[1]),
      c0[1].distanceTo(c0[2]),
      c0[0].distanceTo(c1[0]),
    ].sort((a, b) => b - a);
    this.longGrain = dims[0] > dims[1] * 4;
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      this.quad(c0[i], c0[j], c1[j], c1[i], ref);
    }
    this.quad(c0[0], c0[1], c0[2], c0[3], ref);
    this.quad(c1[0], c1[1], c1[2], c1[3], ref);
    this.longGrain = false;
  }

  box(
    cx: number,
    cy: number,
    cz: number,
    sx: number,
    sy: number,
    sz: number,
    rotY = 0,
  ): void {
    const hx = sx / 2;
    const hy = sy / 2;
    const hz = sz / 2;
    const cs = Math.cos(rotY);
    const sn = Math.sin(rotY);
    const ring = (y: number) =>
      [
        [-hx, -hz],
        [hx, -hz],
        [hx, hz],
        [-hx, hz],
      ].map(
        ([x, z]) => new V(cx + x * cs + z * sn, cy + y, cz - x * sn + z * cs),
      );
    this.prism(ring(-hy), ring(hy));
  }

  /** Beam with rectangular cross-section from a to b. */
  beam(a: V3, b: V3, width: number, height: number, up = new V(0, 1, 0)): void {
    const dir = new V().subVectors(b, a).normalize();
    const side = new V().crossVectors(up, dir);
    if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
    side.normalize();
    const up2 = new V().crossVectors(dir, side).normalize();
    const ring = (p: V3) =>
      [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ].map(([sx, sy]) =>
        p
          .clone()
          .addScaledVector(side, (sx * width) / 2)
          .addScaledVector(up2, (sy * height) / 2),
      );
    this.prism(ring(a), ring(b));
  }

  /** Slab with top face p0..p3 (any winding), thickness t extruded downwards. */
  slab(p0: V3, p1: V3, p2: V3, p3: V3, t: number): V3 {
    const n = new V()
      .subVectors(p1, p0)
      .cross(new V().subVectors(p3, p0))
      .normalize();
    let a = [p0, p1, p2, p3];
    if (n.y < 0) {
      a = [p0, p3, p2, p1];
      n.negate();
    }
    const off = n.clone().multiplyScalar(-t);
    this.prism(
      a.map((p) => p.clone()),
      a.map((p) => p.clone().add(off)),
    );
    return n;
  }

  cylinder(a: V3, b: V3, r0: number, r1 = r0, seg = 8, caps = true): void {
    const A = this.w(a);
    const B = this.w(b);
    const axis = new V().subVectors(B, A);
    const len = axis.length();
    if (len < 1e-5) return;
    const dir = axis.clone().divideScalar(len);
    const t = Math.abs(dir.y) < 0.9 ? new V(0, 1, 0) : new V(1, 0, 0);
    const u = new V().crossVectors(dir, t).normalize();
    const vv = new V().crossVectors(dir, u).normalize();
    const base = this.pos.length / 3;
    const nrm = new V();
    const p = new V();
    for (let i = 0; i <= seg; i++) {
      const ang = (i / seg) * Math.PI * 2;
      nrm
        .copy(u)
        .multiplyScalar(Math.cos(ang))
        .addScaledVector(vv, Math.sin(ang));
      const uu = (ang * Math.max(r0, r1)) / this.tile;
      this.vert(p.copy(A).addScaledVector(nrm, r0), nrm, uu, 0);
      this.vert(p.copy(B).addScaledVector(nrm, r1), nrm, uu, len / this.tile);
    }
    for (let i = 0; i < seg; i++) {
      const a0 = base + i * 2;
      const a1 = a0 + 1;
      const b0 = a0 + 2;
      const b1 = a0 + 3;
      this.idx.push(a0, b0, b1, a0, b1, a1);
    }
    if (caps) {
      for (const end of [0, 1]) {
        const c = end ? B : A;
        const r = end ? r1 : r0;
        if (r < 1e-4) continue;
        const n = end ? dir : dir.clone().negate();
        const ci = this.vert(c, n, 0.5, 0.5);
        const ring: number[] = [];
        for (let i = 0; i <= seg; i++) {
          const ang = (i / seg) * Math.PI * 2;
          nrm
            .copy(u)
            .multiplyScalar(Math.cos(ang))
            .addScaledVector(vv, Math.sin(ang));
          ring.push(
            this.vert(
              p.copy(c).addScaledVector(nrm, r),
              n,
              0.5 + (Math.cos(ang) * r) / this.tile,
              0.5 + (Math.sin(ang) * r) / this.tile,
            ),
          );
        }
        for (let i = 0; i < seg; i++) {
          if (end) this.idx.push(ci, ring[i], ring[i + 1]);
          else this.idx.push(ci, ring[i + 1], ring[i]);
        }
      }
    }
  }

  /** Append an existing geometry transformed by `mat` (then the builder matrix). */
  addGeometry(geo: THREE.BufferGeometry, mat?: THREE.Matrix4): void {
    const full = this.m.clone();
    if (mat) full.multiply(mat);
    const nm = new THREE.Matrix3().getNormalMatrix(full);
    const p = geo.getAttribute("position");
    const n = geo.getAttribute("normal");
    const uv = geo.getAttribute("uv");
    const base = this.pos.length / 3;
    const tp = new V();
    const tn = new V();
    for (let i = 0; i < p.count; i++) {
      tp.fromBufferAttribute(p, i).applyMatrix4(full);
      if (n) tn.fromBufferAttribute(n, i).applyMatrix3(nm).normalize();
      else tn.set(0, 1, 0);
      this.vert(tp, tn, uv ? uv.getX(i) : 0, uv ? uv.getY(i) : 0);
    }
    const ix = geo.index;
    if (ix) for (let i = 0; i < ix.count; i++) this.idx.push(base + ix.getX(i));
    else for (let i = 0; i < p.count; i++) this.idx.push(base + i);
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3));
    const n = this.pos.length / 3;
    g.setIndex(
      n > 65535
        ? new THREE.Uint32BufferAttribute(this.idx, 1)
        : new THREE.Uint16BufferAttribute(this.idx, 1),
    );
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

/* ------------------------------------------------------------------ */
/* Materials                                                          */
/* ------------------------------------------------------------------ */

export interface Mats {
  plaster: THREE.MeshStandardMaterial;
  plasterStone: THREE.MeshStandardMaterial;
  stone: THREE.MeshStandardMaterial;
  timber: THREE.MeshStandardMaterial;
  roofTile: THREE.MeshStandardMaterial;
  thatch: THREE.MeshStandardMaterial;
  planks: THREE.MeshStandardMaterial;
  plankDirt: THREE.MeshStandardMaterial;
  door: THREE.MeshStandardMaterial;
  shutter: THREE.MeshStandardMaterial;
  bark: THREE.MeshStandardMaterial;
  /** plain vertex-coloured material for procedural foliage/soil */
  plain: THREE.MeshStandardMaterial;
  glass: THREE.MeshStandardMaterial[];
  glassDark: THREE.MeshStandardMaterial;
}

async function loadMat(
  ctx: GameContext,
  name: string,
  fallback: number,
  extra: THREE.MeshStandardMaterialParameters = {},
): Promise<THREE.MeshStandardMaterial> {
  try {
    return (await ctx.assets.pbrMaterial(name, 1, {
      vertexColors: true,
      ...extra,
    })) as THREE.MeshStandardMaterial;
  } catch (e) {
    console.warn("[village] texture missing", name, e);
    return new THREE.MeshStandardMaterial({
      color: fallback,
      roughness: 0.9,
      vertexColors: true,
    });
  }
}

export async function loadMats(ctx: GameContext): Promise<Mats> {
  const ns = { normalScale: new THREE.Vector2(1, 1) };
  const [
    plaster,
    plasterStone,
    stone,
    timber,
    roofTile,
    thatch,
    planks,
    plankDirt,
    door,
    shutter,
    bark,
  ] = await Promise.all([
    loadMat(ctx, "white_plaster_rough_01", 0xd8d0c0, ns),
    loadMat(ctx, "plastered_stone_wall", 0xc9bfa8, ns),
    loadMat(ctx, "stone_wall", 0x8a8579, ns),
    loadMat(ctx, "medieval_wood", 0x4a3524, ns),
    loadMat(ctx, "clay_roof_tiles_02", 0x9a4e36, ns),
    loadMat(ctx, "thatch_roof_angled", 0xa08a50, ns),
    loadMat(ctx, "weathered_planks", 0x7b6a58, ns),
    loadMat(ctx, "wood_planks_dirt", 0x6a5646, ns),
    loadMat(ctx, "wooden_gate", 0x5b4630, ns),
    loadMat(ctx, "wood_shutter", 0x4d6a58, ns),
    loadMat(ctx, "bark_brown_02", 0x4a3b2d, ns),
  ]);
  for (const m of [roofTile, thatch]) m.side = THREE.FrontSide;
  // The scans are dark and strongly tinted; rebalance them (values > 1 are fine in linear light)
  plaster.color.setRGB(1.75, 1.72, 1.85);
  plasterStone.color.setRGB(5.2, 4.7, 4.0);
  timber.color.setRGB(4.6, 4.1, 3.6);
  roofTile.color.setRGB(0.62, 0.86, 1.15);
  thatch.color.setRGB(1.9, 1.62, 1.2);
  planks.color.setRGB(1.7, 1.65, 1.55);
  door.color.setRGB(1.9, 1.9, 1.8);
  const plain = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0,
  });
  const mk = () =>
    new THREE.MeshStandardMaterial({
      color: 0x1d2a33,
      roughness: 0.12,
      metalness: 0.2,
      emissive: new THREE.Color(0xffa648),
      emissiveIntensity: 0,
    });
  const glassDark = new THREE.MeshStandardMaterial({
    color: 0x151d24,
    roughness: 0.12,
    metalness: 0.2,
  });
  return {
    plaster,
    plasterStone,
    stone,
    timber,
    roofTile,
    thatch,
    planks,
    plankDirt,
    door,
    shutter,
    bark,
    plain,
    glass: [mk(), mk(), mk()],
    glassDark,
  };
}

/* ------------------------------------------------------------------ */
/* Models                                                             */
/* ------------------------------------------------------------------ */

export interface ModelPart {
  geometry: THREE.BufferGeometry;
  material: THREE.Material | THREE.Material[];
}
export interface Model {
  parts: ModelPart[];
  height: number;
  width: number;
  /** true when this is a procedural stand-in */
  fallback: boolean;
}

let manifestStrings: string[] | null = null;
let manifestP: Promise<string[]> | null = null;

async function manifest(): Promise<string[]> {
  if (manifestStrings) return manifestStrings;
  if (!manifestP)
    manifestP = (async () => {
      const out: string[] = [];
      try {
        const res = await fetchFile("/assets/manifest.json", {
          cache: "no-cache",
        });
        if (res.ok) {
          const walk = (o: unknown) => {
            if (typeof o === "string") out.push(o);
            else if (Array.isArray(o)) o.forEach(walk);
            else if (o && typeof o === "object")
              Object.values(o as object).forEach(walk);
          };
          walk(await res.json());
        }
      } catch {
        /* ignore */
      }
      manifestStrings = out;
      return out;
    })();
  return manifestP;
}

/** Resolve a file for model `id` (kind: "" | "_lod1" | "_billboard") relative to assets/. */
export async function resolveModelPath(
  id: string,
  kind: "" | "_lod1" | "_billboard",
): Promise<string> {
  const ext = kind === "_billboard" ? ".png" : ".glb";
  const want = `${id}${kind}${ext}`;
  const m = await manifest();
  for (const s of m) {
    if (s === want || s.endsWith("/" + want)) {
      return s.replace(/^\/?assets\//, "").replace(/^\//, "");
    }
  }
  return `models/${want}`;
}

/** Expected real-world height (m) and whether to rest the model on y=0. */
const MODEL_CFG: Record<string, { h?: number; ground?: boolean }> = {
  wooden_bucket_01: { h: 0.35, ground: true },
  wooden_barrels_01: { h: 1.0, ground: true },
  wooden_crate_01: { h: 0.6, ground: true },
  wooden_lantern_01: { h: 0.4, ground: true },
  Lantern_01: { h: 0.45, ground: true },
  stone_fire_pit: { h: 0.35, ground: true },
  wooden_picnic_table: { h: 0.8, ground: true },
  wicker_basket_01: { h: 0.2, ground: true },
  hatchet: { h: 0.4 },
  tree_stump_01: { h: 0.55, ground: true },
  dead_tree_trunk: { h: 0.3, ground: true },
  boulder_01: { h: 1.4, ground: true },
  rock_moss_set_01: { h: 0.9, ground: true },
  stone_01: { h: 0.5, ground: true },
  shrub_01: { h: 1.2, ground: true },
  shrub_02: { h: 1.2, ground: true },
  shrub_03: { h: 1.0, ground: true },
  shrub_04: { h: 1.0, ground: true },
  grass_medium_01: { h: 0.45, ground: true },
  grass_medium_02: { h: 0.45, ground: true },
  dandelion_01: { h: 0.3, ground: true },
  celandine_01: { h: 0.25, ground: true },
  nettle_plant: { h: 0.7, ground: true },
};

const modelCache = new Map<string, Promise<Model | null>>();

export function loadModelFile(
  ctx: GameContext,
  id: string,
  kind: "" | "_lod1" = "",
): Promise<Model | null> {
  const key = id + kind;
  const hit = modelCache.get(key);
  if (hit) return hit;
  const p = (async (): Promise<Model | null> => {
    try {
      const path = await resolveModelPath(id, kind);
      const gltf = await ctx.assets.gltf(path);
      const root = gltf.scene;
      root.updateMatrixWorld(true);
      const parts: ModelPart[] = [];
      const box = new THREE.Box3();
      root.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh || (mesh as THREE.SkinnedMesh).isSkinnedMesh) return;
        const g = mesh.geometry.clone();
        g.applyMatrix4(mesh.matrixWorld);
        g.computeBoundingBox();
        if (g.boundingBox) box.union(g.boundingBox);
        for (const mm of [mesh.material].flat()) cheapGlass(mm);
        parts.push({ geometry: g, material: mesh.material });
      });
      if (!parts.length || box.isEmpty()) return null;
      const cfg = MODEL_CFG[id];
      let s = 1;
      const h0 = box.max.y - box.min.y;
      if (cfg?.h && kind === "") {
        // trust sane assets; only rescale when clearly off (> 3x)
        if (h0 > cfg.h * 3 || h0 < cfg.h / 3) s = cfg.h / h0;
      }
      const dy = cfg?.ground ? -box.min.y * s : 0;
      if (s !== 1 || dy !== 0) {
        const m = new THREE.Matrix4().makeScale(s, s, s);
        m.setPosition(0, dy, 0);
        for (const pt of parts) {
          pt.geometry.applyMatrix4(m);
          pt.geometry.computeBoundingBox();
        }
        box.applyMatrix4(m);
      }
      for (const pt of parts) pt.geometry.computeBoundingSphere();
      return {
        parts,
        height: box.max.y - box.min.y,
        width: Math.max(box.max.x - box.min.x, box.max.z - box.min.z),
        fallback: false,
      };
    } catch (e) {
      console.warn(`[village] model ${id}${kind} unavailable`, e);
      return null;
    }
  })();
  modelCache.set(key, p);
  return p;
}

/**
 * Transmissive glass makes three render the whole scene a second time (transmission pass).
 * Plain blended glass looks the same on a small lantern and costs nothing.
 */
function cheapGlass(m: THREE.Material): void {
  const p = m as THREE.MeshPhysicalMaterial;
  if (!p.isMeshPhysicalMaterial || p.transmission <= 0) return;
  p.transmission = 0;
  p.transparent = true;
  p.opacity = 0.28;
  p.depthWrite = false;
}

/** Make a material safe to share across instanced meshes. */
export function prepMaterial(m: THREE.Material): void {
  const mm = m as THREE.MeshStandardMaterial;
  if (mm.map) mm.map.anisotropy = Math.max(mm.map.anisotropy, 4);
}

/* wind sway shared uniform */
export const windTime = { value: 0 };

export function applySway(
  mat: THREE.Material | THREE.Material[],
  strength = 1,
  heightRef = 8,
): void {
  const arr = Array.isArray(mat) ? mat : [mat];
  for (const m of arr) {
    if (m.userData.swayApplied) continue;
    m.userData.swayApplied = true;
    const prev = m.onBeforeCompile;
    m.onBeforeCompile = (shader, renderer) => {
      prev?.call(m, shader, renderer);
      shader.uniforms.uWindT = windTime;
      shader.vertexShader =
        "uniform float uWindT;\n" +
        shader.vertexShader.replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
          {
            float sw = clamp(position.y / ${heightRef.toFixed(1)}, 0.0, 1.0);
            sw *= sw;
            #ifdef USE_INSTANCING
              vec3 ip = instanceMatrix[3].xyz;
            #else
              vec3 ip = vec3(0.0);
            #endif
            float ph = ip.x * 0.21 + ip.z * 0.17;
            transformed.x += (sin(uWindT * 1.3 + ph) + 0.5 * sin(uWindT * 2.9 + ph * 1.7)) * 0.045 * ${strength.toFixed(2)} * sw * ${heightRef.toFixed(1)} * 0.25;
            transformed.z += (cos(uWindT * 1.1 + ph * 1.3) + 0.4 * sin(uWindT * 3.3 + ph)) * 0.035 * ${strength.toFixed(2)} * sw * ${heightRef.toFixed(1)} * 0.25;
          }`,
        );
    };
    m.customProgramCacheKey = () => `sway${strength}_${heightRef}`;
    m.needsUpdate = true;
  }
}

/** Finalize a MeshBuilder into a mesh. */
export function toMesh(
  b: MeshBuilder,
  mat: THREE.Material,
  opts: { cast?: boolean; receive?: boolean } = {},
): THREE.Mesh | null {
  if (b.empty) return null;
  const m = new THREE.Mesh(b.build(), mat);
  m.castShadow = opts.cast ?? true;
  m.receiveShadow = opts.receive ?? true;
  return m;
}

export const tmpV = new THREE.Vector3();

import { fallbackModel } from "./fallback";

const propModelCache = new Map<string, Promise<Model | null>>();
/** Real model if available, else procedural stand-in (or null for unknown ids). */
export function getModel(
  ctx: GameContext,
  id: string,
  mats: Mats,
): Promise<Model | null> {
  let p = propModelCache.get(id);
  if (!p) {
    p = loadModelFile(ctx, id).then((m) => m ?? fallbackModel(id, mats));
    propModelCache.set(id, p);
  }
  return p;
}
