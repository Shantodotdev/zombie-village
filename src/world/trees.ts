/**
 * Procedural trees: branch skeletons grown towards crown targets, photo twig sprays
 * (tools/trees/build_foliage.py) as foliage, photo bark, and camera-facing impostors baked
 * at load time from the very same meshes, so near and far trees match.
 */
import * as THREE from "three";
import type { GameContext } from "../core/types";
import {
  mulberry32,
  windTime,
  type Model,
  type ModelPart,
  type Rng,
} from "./village/util";

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = new THREE.Vector3(0, 1, 0);
const clamp = THREE.MathUtils.clamp;
const smooth = THREE.MathUtils.smoothstep;

const randDir = (r: Rng) => {
  const y = r() * 2 - 1;
  const a = r() * 6.2832;
  const s = Math.sqrt(1 - y * y);
  return V(Math.cos(a) * s, y, Math.sin(a) * s);
};

/* ---------------- geometry ---------------- */

type Rgb = [number, number, number];
/** u0, v0 (stem end), u1, v1 */
type Cell = [number, number, number, number];

/** Cell `i` of an atlas whose first cell is top left (textures load flipped). */
const cell = (i: number, cols: number, rows: number): Cell => {
  const x = i % cols;
  const y = Math.floor(i / cols);
  return [x / cols, 1 - (y + 1) / rows, (x + 1) / cols, 1 - y / rows];
};

class Geo {
  pos: number[] = [];
  nor: number[] = [];
  uv: number[] = [];
  col: number[] = [];
  idx: number[] = [];

  vert(p: THREE.Vector3, n: THREE.Vector3, u: number, v: number, c: Rgb) {
    this.pos.push(p.x, p.y, p.z);
    this.nor.push(n.x, n.y, n.z);
    this.uv.push(u, v);
    this.col.push(...c);
    return this.pos.length / 3 - 1;
  }

  /** Tapered bark tube; `flare` > 0 spreads buttress roots at its foot. */
  tube(
    pts: THREE.Vector3[],
    radii: number[],
    sides: number,
    shade: (p: THREE.Vector3) => Rgb,
    flare = 0,
    seed = 0,
  ) {
    const base = this.pos.length / 3;
    const p = V();
    const n = V();
    const dir = V();
    const u = V();
    const w = V();
    const circ = Math.PI * 2 * Math.max(...radii.slice(1, 3), 0.02);
    const wraps = Math.max(1, Math.round(circ));
    const vScale = wraps / Math.max(circ, 0.55);
    let len = 0;
    for (let i = 0; i < pts.length; i++) {
      dir
        .subVectors(
          pts[Math.min(pts.length - 1, i + 1)],
          pts[Math.max(0, i - 1)],
        )
        .normalize();
      // parallel transport keeps the bark from twisting round a bend
      if (!i) u.crossVectors(dir, Math.abs(dir.y) > 0.9 ? V(1, 0, 0) : UP);
      else u.addScaledVector(dir, -u.dot(dir));
      u.normalize();
      w.crossVectors(dir, u);
      if (i) len += pts[i].distanceTo(pts[i - 1]);
      for (let s = 0; s <= sides; s++) {
        const a = ((s % sides) / sides) * Math.PI * 2;
        n.copy(u).multiplyScalar(Math.cos(a)).addScaledVector(w, Math.sin(a));
        let rad = radii[i];
        if (flare) {
          const y = Math.max(0, pts[i].y);
          const root =
            0.5 +
            0.5 * Math.cos(a * 4 + seed + 0.8 * Math.sin(a * 2 + seed * 2));
          rad *=
            1 +
            flare * Math.exp(-y / 0.32) * (0.35 + 0.95 * root) +
            // fluted, slightly lumpy bole
            0.07 * Math.sin(a * 3 + seed + y * 0.5) +
            0.05 * Math.sin(a * 5 - y * 0.9 + seed * 3);
        }
        p.copy(pts[i]).addScaledVector(n, rad);
        if (flare) n.y += 0.55 * flare * Math.exp(-Math.max(0, p.y) / 0.32);
        this.vert(
          p,
          n.normalize(),
          // a slight spiral, so knots do not line up tile after tile
          (s / sides) * wraps + len * vScale * 0.19,
          len * vScale,
          shade(p),
        );
      }
    }
    for (let i = 0; i < pts.length - 1; i++)
      for (let s = 0; s < sides; s++) {
        const a = base + i * (sides + 1) + s;
        const b = a + sides + 1;
        this.idx.push(a, a + 1, b, a + 1, b + 1, b);
      }
  }

  /**
   * Twig spray growing from `at` along `dir`, bent by gravity and cupped across.
   * Lighting comes from the crown volume (`nrm`, `shade`), not from the flat card.
   */
  spray(o: {
    at: THREE.Vector3;
    dir: THREE.Vector3;
    face: THREE.Vector3;
    size: number;
    width?: number;
    /** segments along the stem; 1 = plain quad */
    rows: number;
    sag: number;
    /** droop of the two edges (0 = flat, adds a middle column) */
    cup?: number;
    cell: Cell;
    flip: boolean;
    nrm: (p: THREE.Vector3, face: THREE.Vector3) => THREE.Vector3;
    shade: (p: THREE.Vector3) => Rgb;
  }) {
    const side = V().crossVectors(o.dir, o.face);
    if (side.lengthSq() < 1e-4) side.crossVectors(o.dir, V(1, 0.1, 0));
    side.normalize();
    const face = V().crossVectors(side, o.dir).normalize();
    const half = (o.width ?? o.size) / 2;
    const cols = o.cup ? [-1, 0, 1] : [-1, 1];
    const [u0, v0, u1, v1] = o.cell;
    let prev: number[] = [];
    const p = V();
    for (let j = 0; j <= o.rows; j++) {
      const t = j / o.rows;
      const row = cols.map((s) => {
        p.copy(o.at)
          .addScaledVector(o.dir, t * o.size)
          .addScaledVector(side, s * half);
        p.y -= o.sag * o.size * t * t;
        if (o.cup) p.addScaledVector(face, -Math.abs(s) * o.cup * half);
        const u = (o.flip ? -s : s) * 0.5 + 0.5;
        return this.vert(
          p,
          o.nrm(p, face),
          u0 + (u1 - u0) * u,
          v0 + (v1 - v0) * t,
          o.shade(p),
        );
      });
      if (j)
        for (let c = 0; c < cols.length - 1; c++)
          this.idx.push(
            prev[c],
            prev[c + 1],
            row[c],
            prev[c + 1],
            row[c + 1],
            row[c],
          );
      prev = row;
    }
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

/* ---------------- materials ---------------- */

/** Keeps thin leaves from vanishing in the small mipmaps. */
const mipAlpha = (gain: number, bias = 0) => /* glsl */ `
#ifdef USE_MAP
{
  diffuseColor *= texture2D(map, vMapUv, ${bias.toFixed(1)});
  vec2 px = vMapUv * vec2(textureSize(map, 0));
  float lod = 0.5 * log2(max(dot(dFdx(px), dFdx(px)), dot(dFdy(px), dFdy(px))));
  diffuseColor.a *= 1.0 + clamp(lod, 0.0, 6.0) * ${gain.toFixed(3)};
}
#endif
`;

/** Cards seen edge-on would show as flat streaks: let them dissolve. */
const EDGE_FADE = /* glsl */ `
{
  vec3 gn = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
  diffuseColor.a *= smoothstep(0.1, 0.45, abs(dot(gn, normalize(vViewPosition))));
}
`;

/** Diffuse only: light wraps round the crown and glows through leaves held against it. */
const LEAF_LIGHT = /* glsl */ `
#include <lights_physical_pars_fragment>
void RE_Direct_Leaf( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
  float nl = dot( geometryNormal, directLight.direction );
  float lit = saturate( ( nl + 0.3 ) / 1.3 );
  float through = saturate( - dot( directLight.direction, geometryViewDir ) );
  through *= through;
  vec3 trans = material.diffuseColor * vec3( 1.1, 1.15, 0.55 ) * ( 0.08 + 0.85 * through * through );
  reflectedLight.directDiffuse += RECIPROCAL_PI * directLight.color *
    ( material.diffuseColor * lit + trans );
}
#undef RE_Direct
#define RE_Direct RE_Direct_Leaf
// light bounced from leaf to leaf: crowns never go black inside
void RE_IndirectDiffuse_Leaf( const in vec3 irradiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
  reflectedLight.indirectDiffuse += 1.7 * irradiance * BRDF_Lambert( material.diffuseColor );
}
#undef RE_IndirectDiffuse
#define RE_IndirectDiffuse RE_IndirectDiffuse_Leaf
`;

const SOFT_NORMAL =
  "float faceDirection = 1.0;\nvec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;";

/** Alpha-tested foliage that lights like a soft volume (no back-face flipping). */
export function foliageMaterial(
  map: THREE.Texture,
  color: THREE.Color,
  vertexColors = true,
  /** tree sprays: edge-on fade and leaf flutter */
  spray = false,
): THREE.MeshPhysicalMaterial {
  // no specular: leaf cards seen at grazing angles would turn white
  const m = new THREE.MeshPhysicalMaterial({
    map,
    color,
    alphaTest: spray ? 0.4 : 0.45,
    alphaToCoverage: true,
    side: THREE.DoubleSide,
    vertexColors,
    roughness: 1,
    metalness: 0,
    specularIntensity: 0,
    envMapIntensity: 0.35,
  });
  m.name = spray ? "card_leaves" : "soft_leaves";
  m.onBeforeCompile = (sh) => {
    if (spray) {
      sh.uniforms.uFlutterT = windTime;
      sh.vertexShader =
        "uniform float uFlutterT;\n" +
        sh.vertexShader.replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
          {
            float fp = dot(position, vec3(3.1, 4.7, 2.3)) + instanceMatrix[3].x;
            transformed += normal * (sin(uFlutterT * 3.7 + fp) + sin(uFlutterT * 5.9 + fp * 1.7)) * 0.012;
          }`,
        );
    }
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <lights_physical_pars_fragment>", LEAF_LIGHT)
      .replace(
        "#include <map_fragment>",
        spray ? mipAlpha(0.03, -0.8) + EDGE_FADE : mipAlpha(0.22),
      )
      .replace("#include <normal_fragment_begin>", SOFT_NORMAL);
  };
  return m;
}

/** Shadow pass for sprays: the plain one drops nearly every leaf at shadow-map scale. */
export const leafDepthMaterial = (() => {
  const m = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide });
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace(
      "#include <map_fragment>",
      mipAlpha(0.12),
    );
  };
  m.customProgramCacheKey = () => "leaf-depth";
  return m;
})();

/* ---------------- species ---------------- */

/** Nearest first: full, reduced, distant. */
export interface Species {
  lods: Model[];
}

/** Share of the sprays kept per level, and how much the rest grow to cover for them. */
const LOD_KEEP = [1, 0.42, 0.16];
const LOD_GROW = [1, 1.38, 2.0];

function toModel(parts: ModelPart[]): Model {
  const box = new THREE.Box3();
  for (const p of parts) box.union(p.geometry.boundingBox!);
  return {
    parts,
    height: box.max.y,
    width: 2 * Math.max(-box.min.x, box.max.x, -box.min.z, box.max.z),
    fallback: false,
  };
}

interface Node {
  p: THREE.Vector3;
  parent: number;
  r: number;
  trunk: boolean;
}

interface Tip {
  p: THREE.Vector3;
  out: THREE.Vector3;
  /** points of the branch that ends here, stem first */
  path: THREE.Vector3[];
}

interface Broad {
  seed: number;
  trunkR: number;
  /** height of the lowest limb */
  bare: number;
  /** where the leader ends */
  top: number;
  centre: number;
  rx: number;
  ry: number;
  /** crown targets, each fed by its own branch */
  tips: number;
  /** sprays per target */
  sprays: number;
  size: number;
  /** <0 hanging twigs, >0 ascending */
  lift: number;
  sag: number;
  lean: number;
  cells: number[];
  tint: Rgb;
}

/** Crown targets and the branches that reach them. */
function growSkeleton(o: Broad, r: Rng) {
  const nodes: Node[] = [];
  const forks: number[] = [];
  const ph = r() * 6;
  const la = r() * 6.28;
  const trunkAt = (y: number) => {
    const t = y / o.top;
    const k = o.lean * t * t;
    return V(
      Math.cos(la) * k + Math.sin(t * 5 + ph) * 0.16 * t * o.lean,
      y,
      Math.sin(la) * k + Math.cos(t * 4.2 + ph) * 0.16 * t * o.lean,
    );
  };
  const ys = [-0.6, 0, 0.16, 0.36, 0.7];
  for (let y = 1.25; y < o.top; y += 0.6) ys.push(y);
  ys.push(o.top);
  ys.forEach((y, i) =>
    nodes.push({ p: trunkAt(y), parent: i - 1, r: 0, trunk: true }),
  );
  const centre = trunkAt(Math.min(o.centre, o.top)).setY(o.centre);
  const tips: Tip[] = [];
  for (let i = 0; i < o.tips; i++) {
    const y = 1 - (2 * (i + 0.5)) / o.tips;
    const a = i * 2.39996 + r() * 0.9;
    const s = Math.sqrt(1 - y * y);
    // a few big lobes and dents keep the outline from being an egg
    const lobe =
      1 +
      0.16 * Math.sin(a * 2 + ph + y * 2) +
      0.12 * Math.sin(a * 3 - ph * 2 + y * 5);
    const d = i % 5 === 4 ? 0.42 : (0.72 + r() * 0.26) * lobe;
    const p = V(
      centre.x + Math.cos(a) * s * o.rx * d,
      centre.y + y * o.ry * d * (y < 0 ? 0.8 : 1),
      centre.z + Math.sin(a) * s * o.rx * d,
    );
    tips.push({ p, out: V().subVectors(p, centre).normalize(), path: [] });
  }
  // inner targets first, so outer ones fork off existing limbs
  const root = V(centre.x, o.bare, centre.z);
  const order = [...tips].sort(
    (a, b) => a.p.distanceTo(root) - b.p.distanceTo(root),
  );
  for (const tip of order) {
    let best = 0;
    let cost = 1e9;
    nodes.forEach((n, i) => {
      if (n.trunk && n.p.y < o.bare) return;
      const h = Math.hypot(n.p.x - tip.p.x, n.p.z - tip.p.z);
      const d = n.p.distanceTo(tip.p);
      // forks point forwards: no hairpin limbs
      let turn = 0;
      if (!n.trunk)
        turn =
          1 -
          V()
            .subVectors(tip.p, n.p)
            .normalize()
            .dot(V().subVectors(n.p, nodes[n.parent].p).normalize());
      const c =
        d * (1 + 0.55 * turn) +
        1.6 * Math.max(0, n.p.y - tip.p.y + h * 0.45) +
        0.7 * (forks[i] ?? 0);
      if (c < cost) {
        cost = c;
        best = i;
      }
    });
    const a = nodes[best];
    forks[best] = (forks[best] ?? 0) + 1;
    const from = a.p;
    const len = from.distanceTo(tip.p);
    if (len < 0.25) continue;
    const to = V().subVectors(tip.p, from).normalize();
    const along = V();
    if (a.parent >= 0) along.subVectors(from, nodes[a.parent].p).normalize();
    const t0 = V()
      .copy(to)
      .addScaledVector(along, a.trunk ? 0.35 : 0.7)
      .normalize()
      .multiplyScalar(len);
    const t1 = V()
      .copy(to)
      .add(V(0, o.lift, 0))
      .addScaledVector(randDir(r), 0.35)
      .normalize()
      .multiplyScalar(len);
    const n = Math.max(2, Math.round(len / 0.6));
    let parent = best;
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      const t2 = t * t;
      const t3 = t2 * t;
      const p = V()
        .addScaledVector(from, 2 * t3 - 3 * t2 + 1)
        .addScaledVector(t0, t3 - 2 * t2 + t)
        .addScaledVector(tip.p, -2 * t3 + 3 * t2)
        .addScaledVector(t1, t3 - t2);
      if (k < n) p.addScaledVector(randDir(r), 0.05 * Math.min(1, len / 2));
      nodes.push({ p, parent, r: 0, trunk: false });
      tip.path.push(p);
      parent = nodes.length - 1;
    }
  }
  // pipe model: a limb is as thick as the twigs it carries
  const E = 1.75;
  const load = nodes.map(() => 0);
  for (let i = nodes.length - 1; i >= 0; i--) {
    load[i] += 0.35;
    const p = nodes[i].parent;
    if (p >= 0) load[p] += load[i];
  }
  nodes.forEach((n, i) => {
    n.r = Math.max(0.011, o.trunkR * (load[i] / load[0]) ** (1 / E));
    if (n.trunk) n.r *= 1 - 0.16 * Math.min(1, n.p.y / o.bare);
  });
  return { nodes, tips, centre };
}

function woodGeometry(
  nodes: Node[],
  lod: number,
  o: { seed: number; flare: number; crownFrom: number },
): THREE.BufferGeometry {
  const g = new Geo();
  const kids: number[][] = nodes.map(() => []);
  nodes.forEach((n, i) => n.parent >= 0 && kids[n.parent].push(i));
  const minR = [0, 0.032, 0.085][lod];
  const shade = (p: THREE.Vector3): Rgb => {
    // contact shadow and moss at the foot, shade inside the crown
    const foot = smooth(p.y, -0.1, 1.1);
    const s =
      (0.42 + 0.58 * foot) *
      (1 - 0.42 * smooth(p.y, o.crownFrom, o.crownFrom + 2.5));
    return [s * (0.9 + 0.1 * foot), s, s * (0.76 + 0.24 * foot)];
  };
  const emit = (start: number, from: number) => {
    const chain = from >= 0 ? [from, start] : [start];
    for (;;) {
      const at = chain[chain.length - 1];
      const ks = kids[at];
      if (!ks.length) break;
      let main = ks[0];
      for (const k of ks)
        if (
          nodes[k].trunk > nodes[main].trunk ||
          (nodes[k].trunk === nodes[main].trunk && nodes[k].r > nodes[main].r)
        )
          main = k;
      for (const k of ks) if (k !== main) emit(k, at);
      chain.push(main);
    }
    const isTrunk = nodes[start].trunk;
    if (!isTrunk && nodes[start].r < minR) return;
    let keep = chain;
    if (lod) {
      const step = isTrunk ? lod + 1 : lod + 1;
      keep = chain.filter(
        (_, i) =>
          i === 0 ||
          i === chain.length - 1 ||
          (isTrunk && lod === 1 && i < 4) ||
          i % step === 0,
      );
    }
    const pts = keep.map((i) => nodes[i].p);
    const radii = keep.map((i) => nodes[i].r);
    // a limb swells into its parent instead of butting against it
    if (from >= 0)
      radii[0] = Math.min(nodes[from].r * 0.92, nodes[start].r * 1.7);
    // no sudden steps where a side limb leaves
    for (let k = 0; k < 2; k++)
      for (let i = 1; i < radii.length - 1; i++)
        radii[i] = (radii[i - 1] + 2 * radii[i] + radii[i + 1]) / 4;
    radii[radii.length - 1] = 0.006;
    const r0 = nodes[start].r;
    const sides = isTrunk
      ? [18, 9, 5][lod]
      : lod === 0
        ? Math.round(clamp(3 + r0 * 34, 3, 9))
        : lod === 1
          ? r0 > 0.08
            ? 5
            : 3
          : 3;
    g.tube(pts, radii, sides, shade, isTrunk ? o.flare : 0, o.seed);
  };
  emit(0, -1);
  return g.build();
}

function broadleaf(
  o: Broad,
  lod: number,
  bark: THREE.Material | null,
  leaves: THREE.Material,
): Model {
  const r = mulberry32(o.seed);
  const { nodes, tips, centre } = growSkeleton(o, r);
  const g = new Geo();
  const rr = mulberry32(o.seed * 7 + 1);
  // golden-ratio sequence: every level keeps an evenly spread subset of the same sprays
  let n = 0;
  for (const tip of tips) {
    for (let k = 0; k < o.sprays; k++) {
      // half at the tip, half strung back along the branch
      const back = rr();
      const q = tip.path.length - 1;
      const origin =
        k % 2 && q > 0 ? tip.path[Math.floor(q * (0.35 + 0.65 * back))] : tip.p;
      const jitter = randDir(rr).multiplyScalar(o.size * (0.15 + 0.65 * rr()));
      const dir = randDir(rr)
        .multiplyScalar(0.8)
        .addScaledVector(tip.out, 0.75)
        .add(V(0, o.lift * 0.6, 0))
        .normalize();
      const face = randDir(rr)
        .addScaledVector(tip.out, 0.5)
        .add(V(0, 0.35, 0));
      const size = o.size * (0.75 + rr() * 0.5);
      const c = o.cells[Math.floor(rr() * o.cells.length)];
      const flip = rr() < 0.5;
      const tone = 0.86 + rr() * 0.28;
      const warm = (rr() - 0.5) * 0.16;
      if ((n++ * 0.6180339) % 1 >= LOD_KEEP[lod]) continue;
      const s = size * LOD_GROW[lod];
      const at = V()
        .copy(origin)
        .add(jitter)
        .addScaledVector(dir, -s * 0.45);
      const rel = V();
      g.spray({
        at,
        dir,
        face,
        size: s,
        rows: lod ? 1 : 2,
        sag: o.sag * 0.6 * (lod ? 0.6 : 1),
        cell: cell(c, 4, 2),
        flip,
        nrm: (p, f) => {
          const out = V().subVectors(p, centre);
          out.set(out.x / o.rx, out.y / o.ry, out.z / o.rx).normalize();
          const lump = V().subVectors(p, origin).normalize();
          return out
            .multiplyScalar(0.75)
            .addScaledVector(lump, 0.45)
            .addScaledVector(f, f.dot(tip.out) < 0 ? -0.22 : 0.22)
            .add(V(0, 0.22, 0))
            .normalize();
        },
        shade: (p) => {
          rel.subVectors(p, centre);
          const e = Math.hypot(rel.x / o.rx, rel.y / o.ry, rel.z / o.rx);
          const hn = rel.y / o.ry;
          // dark inside and underneath, and in the hollows between the boughs
          const lump = V().subVectors(p, origin).dot(tip.out) / o.size;
          const ao =
            (0.3 + 0.7 * smooth(e, 0.3, 1.0)) *
            (0.78 + 0.22 * clamp(hn + 0.4, 0, 1)) *
            (0.86 + 0.2 * clamp(lump, -1, 0.7)) *
            tone;
          return [
            ao * o.tint[0] * (1 + warm),
            ao * o.tint[1],
            ao * o.tint[2] * (1 - warm),
          ];
        },
      });
    }
  }
  const parts: ModelPart[] = [{ geometry: g.build(), material: leaves }];
  if (bark)
    parts.push({
      geometry: woodGeometry(nodes, lod, {
        seed: o.seed,
        flare: 0.75,
        crownFrom: o.bare,
      }),
      material: bark,
    });
  return toModel(parts);
}

function spruce(
  lod: number,
  bark: THREE.Material,
  needles: THREE.Material,
): Model {
  const r = mulberry32(512);
  const g = new Geo();
  const H = 14;
  const nodes: Node[] = [];
  const ys = [-0.6, 0, 0.16, 0.36, 0.7];
  for (let y = 1.4; y < H - 0.4; y += 0.9) ys.push(y);
  ys.push(H - 0.3);
  ys.forEach((y, i) =>
    nodes.push({
      p: V(Math.sin(y * 0.5) * 0.05, y, Math.cos(y * 0.4) * 0.05),
      parent: i - 1,
      r: 0.29 * (1 - Math.max(0, y) / H) ** 0.8 + 0.01,
      trunk: true,
    }),
  );
  const trunkNodes = nodes.length;
  const whorls = 30;
  let n = 0;
  for (let i = 0; i < whorls; i++) {
    const t = i / (whorls - 1);
    const y0 = 1.0 + t ** 0.94 * (H - 1.7);
    // long lower boughs, a slim spire, uneven whorls
    const reach =
      (3.05 * (1 - t) ** 0.82 + 0.32) * (0.86 + 0.24 * Math.sin(i * 2.3));
    const per = t > 0.85 ? 5 : 7;
    for (let k = 0; k < per; k++) {
      const a = ((k + r() * 0.7) / per) * Math.PI * 2 + i * 2.1;
      const L = reach * (0.72 + r() * 0.42);
      const out = V(Math.cos(a), 0, Math.sin(a));
      const side = V(-out.z, 0, out.x);
      const y = y0 + (r() - 0.5) * 0.3;
      // boughs leave level, sag under their own weight and lift at the tip
      const sag = L * (0.38 - 0.42 * t);
      const curve = (u: number) =>
        V(out.x * L * u, y - sag * (u * 1.5 - 0.62 * u * u * u), out.z * L * u);
      const tone = 0.86 + r() * 0.26;
      const nrm = (p: THREE.Vector3, f: THREE.Vector3) =>
        V(p.x, 0, p.z)
          .normalize()
          .multiplyScalar(0.62)
          .add(V(0, 0.55, 0))
          .addScaledVector(f, f.y < 0 ? -0.3 : 0.3)
          .normalize();
      const edge = L * 0.95;
      const shade = (p: THREE.Vector3): Rgb => {
        const e = Math.hypot(p.x, p.z) / edge;
        const s = (0.38 + 0.62 * smooth(e, 0.1, 0.9)) * (0.82 + 0.2 * t) * tone;
        return [s, s, s];
      };
      if (lod === 2) {
        if ((n++ * 0.6180339) % 1 >= 0.72) continue;
        const p0 = curve(0.02);
        const dir = curve(0.95).sub(p0);
        const len = dir.length();
        g.spray({
          at: p0,
          dir: dir.normalize(),
          face: V(0, k % 2 ? 0.5 : 1, 0)
            .addScaledVector(out, k % 2 ? 0.8 : 0)
            .addScaledVector(side, (r() - 0.5) * 0.9),
          size: len * 1.1,
          width: Math.max(0.7, len * 0.95),
          rows: 1,
          sag: 0,
          cup: 0.55,
          cell: cell(k % 2, 2, 1),
          flip: r() < 0.5,
          nrm,
          shade,
        });
        continue;
      }
      // sprays shingled along the bough, alternately to each side and hanging
      const step = lod ? 0.62 : 0.34;
      const count = Math.max(1, Math.round(L / step));
      const base = clamp(L * 0.55, 0.5, 1.15) * (lod ? 1.32 : 1);
      for (let j = 0; j < count; j++) {
        const u = clamp(0.0 + (0.84 * (j + 0.4)) / count, 0, 0.9);
        const at = curve(u);
        const ahead = curve(u + 0.08)
          .sub(at)
          .normalize();
        const s = j === count - 1 ? 0 : j % 2 ? 1 : -1;
        const dir = V()
          .copy(ahead)
          .addScaledVector(side, s * (0.65 + r() * 0.4))
          .add(V(0, -0.12 - r() * 0.3 * (1 - t), 0));
        // every other twig hangs like a curtain, which also hides the stem
        const hang = j % 2 === 0;
        if (hang) dir.multiplyScalar(0.55).add(V(0, -0.75, 0));
        dir.normalize();
        g.spray({
          at: at.addScaledVector(dir, -0.08),
          dir,
          face: V(0, hang ? 0.35 : 1, 0)
            .addScaledVector(side, s * 0.45 + (r() - 0.5) * 0.5)
            .addScaledVector(out, hang ? 1 : 0.15),
          size: base * (0.8 + r() * 0.4),
          rows: lod ? 1 : 2,
          sag: 0.14 + 0.16 * (1 - t),
          cup: lod ? 0 : 0.3,
          cell: cell(Math.floor(r() * 2), 2, 1),
          flip: r() < 0.5,
          nrm,
          shade,
        });
      }
      if (lod === 0) {
        let parent = 0;
        for (let q = 0; q < trunkNodes; q++) if (nodes[q].p.y < y) parent = q;
        nodes.push({ p: curve(0.06), parent, r: 0.016, trunk: false });
        nodes.push({
          p: curve(0.45),
          parent: nodes.length - 1,
          r: 0.012,
          trunk: false,
        });
        nodes.push({
          p: curve(0.85),
          parent: nodes.length - 1,
          r: 0.008,
          trunk: false,
        });
      }
    }
  }
  // leader
  for (let k = 0; k < 3; k++) {
    const a = k * 1.05;
    g.spray({
      at: V(0, H - 1.0, 0),
      dir: UP,
      face: V(Math.cos(a), 0, Math.sin(a)),
      size: 1.15,
      width: 0.6,
      rows: 1,
      sag: 0,
      cell: cell(k % 2, 2, 1),
      flip: false,
      nrm: () => V(0, 1, 0),
      shade: () => [1, 1, 1],
    });
  }
  return toModel([
    { geometry: g.build(), material: needles },
    {
      geometry: woodGeometry(nodes, lod, {
        seed: 3,
        flare: 0.7,
        crownFrom: 1,
      }),
      material: bark,
    },
  ]);
}

export interface Foliage {
  oakA: Species;
  oakB: Species;
  beech: Species;
  birch: Species;
  spruce: Species;
  bush: Species;
}

export async function buildFoliage(ctx: GameContext): Promise<Foliage> {
  const barkMat = async (kind: string, color: THREE.Color, bump: number) => {
    const m = new THREE.MeshStandardMaterial({
      color,
      vertexColors: true,
      roughness: 1,
      metalness: 0,
      envMapIntensity: 0.3,
      normalScale: new THREE.Vector2(bump, bump),
    });
    m.name = "bark_" + kind;
    try {
      const s = await ctx.assets.pbr("bark_" + kind);
      m.map = s.map;
      m.normalMap = s.normalMap;
      m.roughnessMap = s.arm;
    } catch {
      m.color.setRGB(0.12, 0.09, 0.07);
    }
    return m;
  };
  const atlas = async (name: string) => {
    const t = await ctx.assets.texture(`textures/foliage/${name}.webp`, true);
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    t.anisotropy = 4;
    return t;
  };
  const C = (r: number, g: number, b: number) => new THREE.Color(r, g, b);
  const [leaves, boughs, oakB, beechB, birchB, spruceB] = await Promise.all([
    atlas("leaves"),
    atlas("spruce"),
    barkMat("oak", C(0.56, 0.5, 0.42), 2),
    barkMat("beech", C(0.58, 0.55, 0.48), 2),
    barkMat("birch", C(0.62, 0.58, 0.52), 1.4),
    barkMat("spruce", C(0.72, 0.6, 0.5), 2),
  ]);
  const leafMat = () =>
    foliageMaterial(leaves, C(0.95, 0.77, 1.02), true, true);
  const lods = (make: (lod: number) => Model): Species => ({
    lods: [0, 1, 2].map(make),
  });
  const broad = (o: Broad, bark: THREE.Material | null) => {
    const m = leafMat();
    return lods((l) => broadleaf(o, l, bark, m));
  };
  const needles = foliageMaterial(boughs, C(1.35, 1.3, 1.15), true, true);
  const oak: Broad = {
    seed: 17,
    trunkR: 0.54,
    bare: 2.3,
    top: 7.2,
    centre: 6.3,
    rx: 5.2,
    ry: 3.9,
    tips: 92,
    sprays: 15,
    size: 1.15,
    lift: 0.25,
    sag: 0.12,
    lean: 0.7,
    cells: [2, 3],
    tint: [1.0, 0.98, 0.9],
  };
  return {
    oakA: broad(oak, oakB),
    oakB: broad(
      {
        ...oak,
        seed: 29,
        trunkR: 0.47,
        bare: 2.0,
        top: 6.8,
        centre: 5.8,
        rx: 4.3,
        ry: 3.8,
        tips: 80,
        lean: 1.3,
        tint: [1.06, 0.97, 0.82],
      },
      oakB,
    ),
    beech: broad(
      {
        seed: 11,
        trunkR: 0.36,
        bare: 2.9,
        top: 9.4,
        centre: 7.0,
        rx: 3.9,
        ry: 4.4,
        tips: 88,
        sprays: 15,
        size: 1.0,
        lift: 0.35,
        sag: 0.1,
        lean: 0.5,
        cells: [0, 1],
        tint: [0.98, 1.0, 0.95],
      },
      beechB,
    ),
    birch: broad(
      {
        seed: 23,
        trunkR: 0.21,
        bare: 3.4,
        top: 12.0,
        centre: 8.2,
        rx: 2.3,
        ry: 4.9,
        tips: 58,
        sprays: 13,
        size: 1.05,
        lift: -0.55,
        sag: 0.35,
        lean: 0.7,
        cells: [4, 5],
        tint: [1.0, 1.0, 0.9],
      },
      birchB,
    ),
    spruce: lods((l) => spruce(l, spruceB, needles)),
    bush: broad(
      {
        seed: 37,
        trunkR: 0.08,
        bare: 0.2,
        top: 0.9,
        centre: 0.8,
        rx: 1.65,
        ry: 1.0,
        tips: 30,
        sprays: 12,
        size: 0.72,
        lift: 0.12,
        sag: 0.12,
        lean: 0.1,
        cells: [6, 7],
        tint: [0.95, 1.0, 0.92],
      },
      null,
    ),
  };
}

/* ---------------- impostors ---------------- */

export interface Impostor {
  part: ModelPart;
  height: number;
}

/** Render the model once (albedo with baked self-shading) and return a camera-facing card. */
export function bakeImpostor(
  renderer: THREE.WebGLRenderer,
  model: Model,
): Impostor {
  const H = model.height * 1.02;
  const W = model.width;
  const th = 512;
  const tw = Math.min(512, Math.max(128, Math.round((th * W) / H)));
  const rt = new THREE.WebGLRenderTarget(tw, th, {
    samples: 4,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
  });
  rt.texture.colorSpace = THREE.SRGBColorSpace;
  rt.texture.anisotropy = 4;
  const scene = new THREE.Scene();
  const temp: THREE.Material[] = [];
  for (const part of model.parts) {
    const src = part.material as THREE.MeshStandardMaterial;
    const m = new THREE.MeshBasicMaterial({
      map: src.map,
      color: src.color,
      alphaTest: src.alphaTest > 0 ? 0.4 : 0,
      side: THREE.DoubleSide,
      vertexColors: src.vertexColors,
    });
    m.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace(
          "#include <common>",
          "#include <common>\nvarying float vShade;",
        )
        .replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
          vShade = (0.8 + 0.46 * clamp(normal.y, -0.4, 1.0)) *
            (0.68 + 0.45 * clamp(position.y / ${model.height.toFixed(2)}, 0.0, 1.0));`,
        );
      sh.fragmentShader = sh.fragmentShader
        .replace(
          "#include <common>",
          "#include <common>\nvarying float vShade;",
        )
        .replace(
          "#include <color_fragment>",
          "#include <color_fragment>\ndiffuseColor.rgb *= vShade;",
        );
    };
    m.customProgramCacheKey = () => "impostor-bake" + model.height.toFixed(2);
    temp.push(m);
    scene.add(new THREE.Mesh(part.geometry, m));
  }
  const cam = new THREE.OrthographicCamera(-W / 2, W / 2, H, 0, 0.1, 100);
  cam.position.set(0, 0, 50);
  const prevTarget = renderer.getRenderTarget();
  const prevColor = renderer.getClearColor(new THREE.Color());
  const prevAlpha = renderer.getClearAlpha();
  // transparent texels carry a leaf-green so mipmaps do not fringe black
  renderer.setClearColor(new THREE.Color(0.035, 0.055, 0.018), 0);
  renderer.setRenderTarget(rt);
  renderer.clear();
  renderer.render(scene, cam);
  renderer.setRenderTarget(prevTarget);
  renderer.setClearColor(prevColor, prevAlpha);
  for (const m of temp) m.dispose();

  const geo = new THREE.PlaneGeometry(W, H);
  geo.translate(0, H / 2, 0);
  const mat = new THREE.MeshPhysicalMaterial({
    specularIntensity: 0,
    map: rt.texture,
    alphaTest: 0.4,
    alphaToCoverage: true,
    roughness: 1,
    metalness: 0,
    envMapIntensity: 0.35,
  });
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace(
        "#include <beginnormal_vertex>",
        `mat3 iR = mat3(instanceMatrix);
        float iS = length(iR[0]);
        vec3 toC = cameraPosition - instanceMatrix[3].xyz;
        toC.y = 0.0;
        toC = normalize(toC);
        vec3 rt_ = vec3(toC.z, 0.0, -toC.x);
        vec3 nW = normalize(rt_ * (uv.x - 0.5) * 1.5 + vec3(0.0, 0.35 + uv.y * 0.8, 0.0) + toC * 0.55);
        vec3 objectNormal = (nW * iR) / iS;`,
      )
      .replace(
        "#include <begin_vertex>",
        // mirror every other tree so the same picture does not repeat
        `float flip = fract(instanceMatrix[3].x * 0.731 + instanceMatrix[3].z * 0.377) > 0.5 ? -1.0 : 1.0;
        vec3 transformed = (rt_ * position.x * flip * iR) / iS + vec3(0.0, position.y, 0.0);`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <lights_physical_pars_fragment>", LEAF_LIGHT)
      .replace("#include <map_fragment>", mipAlpha(0.06, -1))
      .replace("#include <normal_fragment_begin>", SOFT_NORMAL);
  };
  // flipped cards wind backwards
  mat.side = THREE.DoubleSide;
  mat.customProgramCacheKey = () => "tree-impostor";
  return { part: { geometry: geo, material: mat }, height: model.height };
}
