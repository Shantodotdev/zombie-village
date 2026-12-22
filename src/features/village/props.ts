import * as THREE from "three";
import type { GameContext } from "../../core/types";
import type { Collider } from "../../core/collision";
import { MOVABLE, movables } from "../physics/movables";
import { GARDENS, HOUSES, PATHS, SQUARE } from "../ground/layout";
import {
  getModel,
  hash2,
  MeshBuilder,
  mulberry32,
  toMesh,
  type Mats,
} from "./util";
import type { LanternSpot } from "./houses";

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

interface Placement {
  m: THREE.Matrix4;
  scale: number;
  holder: Collider | null;
}

/** Half footprint of the picnic table with its benches. */
const TABLE: [number, number] = [1.05, 1.45];

/** Collects placements per model id and builds one InstancedMesh per part. */
export class StaticProps {
  private map = new Map<string, Placement[]>();
  private solid = new Set<string>();
  private nocast = new Set<string>();
  constructor(
    private ctx: GameContext,
    private mats: Mats,
  ) {}

  add(
    id: string,
    x: number,
    z: number,
    rot = 0,
    scale = 1,
    opts: {
      y?: number;
      /** collider radius (0 = none) */
      r?: number;
      /** box collider (half sizes) instead of a round one */
      box?: [number, number];
      /** collider height, for the physics */
      top?: number;
      tilt?: number;
      absY?: boolean;
      solid?: boolean;
      cast?: boolean;
    } = {},
  ): void {
    const gy = opts.absY ? 0 : this.ctx.terrain.heightAt(x, z);
    const y = gy + (opts.y ?? 0);
    const q = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(opts.tilt ?? 0, rot, 0, "YXZ"),
    );
    const m = new THREE.Matrix4().compose(
      V(x, y, z),
      q,
      V(scale, scale, scale),
    );
    let arr = this.map.get(id);
    if (!arr) this.map.set(id, (arr = []));
    if (opts.solid !== false && (opts.r ?? 0) > 0) this.solid.add(id);
    if (opts.cast === false) this.nocast.add(id);
    const holder =
      opts.r && opts.r > 0
        ? opts.box
          ? this.ctx.collision.addBox(x, z, ...opts.box, rot, opts.top ?? 0.8)
          : this.ctx.collision.addCircle(x, z, opts.r, opts.top ?? 0.8)
        : null;
    arr.push({ m, scale, holder });
  }

  async build(group: THREE.Group): Promise<void> {
    for (const [id, arr] of this.map) {
      const model = await getModel(this.ctx, id, this.mats);
      if (!model) continue;
      const loose = id in MOVABLE;
      const meshes: THREE.InstancedMesh[] = [];
      for (const part of model.parts) {
        const im = new THREE.InstancedMesh(
          part.geometry,
          part.material,
          arr.length,
        );
        arr.forEach((p, i) => im.setMatrixAt(i, p.m));
        im.instanceMatrix.needsUpdate = true;
        im.castShadow = model.height > 0.45 && !this.nocast.has(id);
        im.receiveShadow = true;
        im.computeBoundingSphere();
        im.name = "prop_" + id;
        group.add(im);
        meshes.push(im);
        if (this.solid.has(id) && !loose) this.ctx.solidMeshes.push(im);
      }
      if (!loose) continue;
      const box = new THREE.Box3();
      for (const part of model.parts) {
        part.geometry.computeBoundingBox();
        box.union(part.geometry.boundingBox!);
      }
      arr.forEach((p, index) =>
        movables.push({
          id,
          meshes,
          index,
          matrix: p.m,
          box,
          scale: p.scale,
          holder: p.holder,
        }),
      );
    }
  }
}

/** Indexed geometry with free per-vertex normals, UVs and colours. */
class Raw {
  private p: number[] = [];
  private n: number[] = [];
  private t: number[] = [];
  private c: number[] = [];
  private i: number[] = [];

  vert(
    p: THREE.Vector3,
    n: THREE.Vector3,
    u: number,
    v: number,
    c: THREE.Color,
  ): number {
    this.p.push(p.x, p.y, p.z);
    this.n.push(n.x, n.y, n.z);
    this.t.push(u, v);
    this.c.push(c.r, c.g, c.b);
    return this.p.length / 3 - 1;
  }
  tri(a: number, b: number, c: number): void {
    this.i.push(a, b, c);
  }
  /** Triangles between two neighbouring rows of `cols` vertices. */
  strip(a: number, b: number, cols: number): void {
    for (let k = 0; k < cols - 1; k++) {
      this.tri(a + k, a + k + 1, b + k + 1);
      this.tri(a + k, b + k + 1, b + k);
    }
  }
  build(normals = false): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    const f = (a: number[], s: number) =>
      new THREE.Float32BufferAttribute(a, s);
    g.setAttribute("position", f(this.p, 3));
    g.setAttribute("normal", f(this.n, 3));
    g.setAttribute("uv", f(this.t, 2));
    g.setAttribute("color", f(this.c, 3));
    g.setIndex(this.i);
    if (normals) g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
}

const UP = V(0, 1, 0);

/** Eight-sided hewn timber from a to b (half widths w0, w1). */
function hewn(
  b: MeshBuilder,
  p0: THREE.Vector3,
  p1: THREE.Vector3,
  w0: number,
  w1: number,
  chamfer = 0.55,
): void {
  const dir = p1.clone().sub(p0).normalize();
  const side = new THREE.Vector3().crossVectors(
    Math.abs(dir.y) > 0.9 ? V(0, 0, 1) : UP,
    dir,
  );
  side.normalize();
  const up = new THREE.Vector3().crossVectors(dir, side);
  const c = chamfer;
  const oct = [
    [1, -c],
    [1, c],
    [c, 1],
    [-c, 1],
    [-1, c],
    [-1, -c],
    [-c, -1],
    [c, -1],
  ];
  const ring = (p: THREE.Vector3, w: number) =>
    oct.map(([x, y]) =>
      p
        .clone()
        .addScaledVector(side, x * w)
        .addScaledVector(up, y * w),
    );
  const a = ring(p0, w0);
  const z = ring(p1, w1);
  const mid = p0.clone().add(p1).multiplyScalar(0.5);
  for (let i = 0; i < 8; i++) {
    const j = (i + 1) % 8;
    b.quad(a[i], a[j], z[j], z[i], mid);
  }
  for (const [r, p] of [
    [a, p0],
    [z, p1],
  ] as const)
    for (let i = 0; i < 8; i++) b.tri(p, r[i], r[(i + 1) % 8], mid);
}

/** Dressed stone: a four-cornered block with its upper edges knocked off. */
function stoneBlock(
  b: MeshBuilder,
  corners: [number, number][],
  y0: number,
  y1: number,
  ch: number,
): void {
  const cx = corners.reduce((s, c) => s + c[0], 0) / 4;
  const cz = corners.reduce((s, c) => s + c[1], 0) / 4;
  const ring = (y: number, inset: number) =>
    corners.map(([x, z]) => {
      const d = Math.hypot(x - cx, z - cz);
      const k = 1 - inset / d;
      return V(cx + (x - cx) * k, y, cz + (z - cz) * k);
    });
  b.prism(ring(y0, ch * 0.6), ring(y0 + ch * 0.6, 0));
  b.prism(ring(y0 + ch * 0.6, 0), ring(y1 - ch, 0));
  b.prism(ring(y1 - ch, 0), ring(y1, ch * 1.3));
}

function wellMesh(
  ctx: GameContext,
  mats: Mats,
  x: number,
  z: number,
  group: THREE.Group,
): void {
  const y0 = ctx.terrain.heightAt(x, z);
  const M = new THREE.Matrix4().makeTranslation(x, y0, z);
  const stone = new MeshBuilder();
  const timber = new MeshBuilder();
  const roof = new MeshBuilder();
  const plain = new MeshBuilder();
  for (const b of [stone, timber, roof, plain]) b.reset(M);
  timber.tile = 1.4;
  roof.tile = 1.6;
  const r = mulberry32(99);

  // ---- drum: one continuous course of rubble, damp and mossy at the foot
  const drum = new Raw();
  const seg = 36;
  const wall = (
    rows: [number, number, number][], // radius, height, shade
    inside: boolean,
  ) => {
    let prev = -1;
    rows.forEach(([rad, y, shade]) => {
      let first = -1;
      for (let i = 0; i <= seg; i++) {
        const a = ((i % seg) / seg) * Math.PI * 2;
        const wob = inside
          ? 0
          : 0.018 * Math.sin(a * 5 + y * 7) + 0.012 * Math.sin(a * 11 - y * 9);
        const n = V(Math.cos(a), 0, Math.sin(a));
        const moss =
          Math.max(0, 0.75 - y * 1.5) * (0.55 + 0.45 * Math.sin(a * 3 + 1));
        const c = new THREE.Color(
          shade * (0.92 - 0.34 * moss),
          shade * (0.9 - 0.12 * moss),
          shade * (0.86 - 0.44 * moss),
        );
        const id = drum.vert(
          n
            .clone()
            .multiplyScalar(rad + wob)
            .setY(y)
            .applyMatrix4(M),
          inside ? n.clone().negate() : n,
          (i / seg) * (inside ? 4 : 6),
          y / 1.13,
          c,
        );
        if (first < 0) first = id;
      }
      if (prev >= 0) {
        if (inside) drum.strip(prev, first, seg + 1);
        else drum.strip(first, prev, seg + 1);
      }
      prev = first;
    });
  };
  wall(
    [
      [1.13, -0.3, 0.34],
      [1.1, 0.06, 0.46],
      [1.075, 0.35, 0.68],
      [1.06, 0.82, 0.74],
    ],
    false,
  );
  wall(
    [
      [0.67, 0.1, 0.05],
      [0.67, 0.45, 0.16],
      [0.67, 0.82, 0.42],
      // mortar bed under the coping
      [1.05, 0.835, 0.2],
    ],
    true,
  );
  // ---- coping: heavy worn slabs, each a little different
  stone.tile = 4.6;
  const n = 11;
  for (let i = 0; i < n; i++) {
    const gap = 0.004 + r() * 0.005;
    const a0 = ((i + 0.12 * Math.sin(i * 2.3)) / n) * Math.PI * 2 + gap;
    const a1 =
      ((i + 1 + 0.12 * Math.sin(((i + 1) % n) * 2.3)) / n) * Math.PI * 2 - gap;
    const ro = 1.15 + r() * 0.05;
    const ri = 0.62 + r() * 0.03;
    const at = (a: number, rad: number): [number, number] => [
      Math.cos(a) * rad,
      Math.sin(a) * rad,
    ];
    stone.setColor(new THREE.Color(0.58, 0.555, 0.51), 0.22, r);
    stoneBlock(
      stone,
      [at(a0, ri), at(a1, ri), at(a1, ro), at(a0, ro)],
      0.8,
      0.93 + r() * 0.025,
      0.02,
    );
  }

  // ---- frame
  const oak = 0x665a4b;
  timber.setColor(oak);
  for (const sx of [-1, 1]) {
    const s = sx * 0.94;
    timber.setColor(oak, 0.12, r);
    hewn(timber, V(s, 0, 0), V(s, 2.42, 0), 0.088, 0.078, 0.68);
    // cross piece that carries the rafters, with two braces
    timber.beam(V(s, 2.27, -0.92), V(s, 2.27, 0.92), 0.11, 0.12);
    for (const q of [-1, 1]) {
      timber.setColor(oak, 0.16, r);
      timber.beam(V(s, 1.72, q * 0.05), V(s, 2.23, q * 0.55), 0.075, 0.085);
    }
    // king post
    timber.beam(V(s, 2.3, 0), V(s, 2.9, 0), 0.1, 0.1, V(0, 0, 1));
  }
  timber.setColor(oak, 0.12, r);
  timber.box(0, 2.39, 0, 2.3, 0.13, 0.13);
  // rafters under the tiles
  for (const rx of [-1.28, -0.64, 0, 0.64, 1.28])
    for (const s of [-1, 1]) {
      timber.setColor(oak, 0.18, r);
      timber.beam(V(rx, 2.315, s * 1.14), V(rx, 2.87, 0), 0.075, 0.08);
    }

  // ---- windlass with its rope, iron crank and bucket
  timber.setColor(0x776853);
  hewn(timber, V(-0.87, 1.5, 0), V(0.87, 1.5, 0), 0.078, 0.078, 0.62);
  const iron = new THREE.Color(0.035, 0.032, 0.03);
  const rope = new THREE.Color(0.19, 0.13, 0.066);
  plain.setColor(iron);
  for (const s of [-0.8, 0.8])
    plain.cylinder(V(s - 0.02, 1.5, 0), V(s + 0.02, 1.5, 0), 0.087, 0.087, 12);
  plain.cylinder(V(0.9, 1.5, 0), V(1.24, 1.5, 0), 0.016, 0.016, 8);
  plain.beam(V(1.24, 1.52, -0.01), V(1.24, 1.26, 0.19), 0.02, 0.036);
  plain.cylinder(V(1.23, 1.27, 0.18), V(1.45, 1.27, 0.18), 0.011, 0.011, 7);
  timber.setColor(0x9a8262);
  timber.cylinder(V(1.27, 1.27, 0.18), V(1.43, 1.27, 0.18), 0.022, 0.019, 9);
  plain.setColor(rope);
  const turns = 11;
  for (let i = 0; i < turns; i++) {
    plain.setColor(rope.clone().multiplyScalar(0.75 + r() * 0.4));
    const t = new THREE.TorusGeometry(
      0.09 + (i % 3 === 1 ? 0.004 : 0),
      0.0135,
      5,
      16,
    );
    t.rotateY(Math.PI / 2);
    t.rotateX(i);
    t.rotateZ(0.05);
    plain.addGeometry(
      t,
      new THREE.Matrix4().makeTranslation(-0.05 + i * 0.026, 1.5, 0),
    );
  }
  const bx = 0.22;
  const bz = 0.1;
  plain.setColor(rope);
  plain.cylinder(V(bx, 1.5, bz), V(bx, 1.2, bz), 0.0125, 0.0125, 6, false);
  plain.addGeometry(
    new THREE.SphereGeometry(0.024, 7, 5),
    new THREE.Matrix4().makeTranslation(bx, 1.2, bz),
  );
  // staves
  const staves = 14;
  for (let i = 0; i < staves; i++) {
    const a0 = (i / staves) * Math.PI * 2 + 0.012;
    const a1 = ((i + 1) / staves) * Math.PI * 2 - 0.012;
    timber.setColor(0x7f6a50, 0.22, r);
    const at = (a: number, rad: number, y: number) =>
      V(bx + Math.cos(a) * rad, y, bz + Math.sin(a) * rad);
    timber.prism(
      [
        at(a0, 0.112, 0.7),
        at(a1, 0.112, 0.7),
        at(a1, 0.13, 0.7),
        at(a0, 0.13, 0.7),
      ],
      [
        at(a0, 0.138, 0.985),
        at(a1, 0.138, 0.985),
        at(a1, 0.157, 0.985),
        at(a0, 0.157, 0.985),
      ],
    );
  }
  timber.setColor(0x2c241b);
  timber.cylinder(V(bx, 0.71, bz), V(bx, 0.93, bz), 0.112, 0.134, 14);
  plain.setColor(iron);
  for (const [hy, hr] of [
    [0.745, 0.1345],
    [0.925, 0.1545],
  ])
    plain.cylinder(
      V(bx, hy, bz),
      V(bx, hy + 0.024, bz),
      hr,
      hr + 0.0016,
      18,
      false,
    );
  const bail = new THREE.TorusGeometry(0.152, 0.0055, 5, 16, Math.PI);
  bail.scale(1, 1.36, 1);
  plain.addGeometry(bail, new THREE.Matrix4().makeTranslation(bx, 0.965, bz));

  // ---- small gabled roof
  roof.setColor(new THREE.Color(0xffffff).multiplyScalar(0.8));
  for (const s of [-1, 1]) {
    roof.slab(
      V(-1.45, 2.4, s * 1.2),
      V(1.45, 2.4, s * 1.2),
      V(1.45, 3.0, 0),
      V(-1.45, 3.0, 0),
      0.09,
    );
  }
  roof.beam(V(-1.5, 3.04, 0), V(1.5, 3.04, 0), 0.26, 0.14);

  const water = new THREE.Mesh(
    new THREE.CircleGeometry(0.68, 28).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({
      color: 0x070d0c,
      roughness: 0.06,
      metalness: 0,
    }),
  );
  water.position.set(x, y0 + 0.2, z);
  water.name = "well_water";
  const drumMesh = new THREE.Mesh(drum.build(), mats.stone);
  drumMesh.name = "well_drum";
  drumMesh.castShadow = drumMesh.receiveShadow = true;
  for (const m of [water, drumMesh]) {
    group.add(m);
    ctx.solidMeshes.push(m);
  }
  for (const [b, mat, nm] of [
    [stone, mats.stone, "well_stone"],
    [timber, mats.timber, "well_wood"],
    [roof, mats.roofTile, "well_roof"],
    [plain, mats.plain, "well_iron"],
  ] as const) {
    const mesh = toMesh(b, mat);
    if (!mesh) continue;
    mesh.name = nm;
    group.add(mesh);
    ctx.solidMeshes.push(mesh);
  }
  ctx.collision.addCircle(x, z, 1.15, 0.9);
}

let firewood: THREE.MeshStandardMaterial | null = null;
/** Atlas of tools/weapons/build_firewood.py: end grain, bark, split faces. */
function firewoodMat(ctx: GameContext): THREE.MeshStandardMaterial {
  if (firewood) return firewood;
  const m = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.9,
    color: 0xa98a62,
  });
  firewood = m;
  const f = (k: string) => `models/weapons/firewood_${k}.jpg`;
  Promise.all([
    ctx.assets.texture(f("diff"), true),
    ctx.assets.texture(f("nor")),
    ctx.assets.texture(f("orm")),
  ])
    .then(([map, nor, orm]) => {
      m.map = map;
      m.normalMap = nor;
      m.aoMap = m.roughnessMap = orm;
      m.roughness = 1;
      m.color.setRGB(1, 1, 1);
      m.needsUpdate = true;
    })
    .catch((e) => console.warn("[village] firewood textures missing", e));
  return m;
}

/**
 * One billet: a sector of a log, split from the pith out. `sector` is the angle
 * of bark left on it, `fit` the cell (width, height) it has to fill in the stack.
 */
function billet(
  out: Raw,
  m: THREE.Matrix4,
  len: number,
  sector: number,
  turn: number,
  fit: [number, number],
  r: () => number,
): void {
  const pts: { x: number; y: number; bark: boolean }[] = [];
  const round = sector > 6;
  const arc = round ? 12 : Math.max(4, Math.round(sector / 0.38));
  if (!round) {
    // slabs often lose the heart; the two split faces are never quite flat
    const cut = r() < 0.4 ? 0.18 + r() * 0.2 : 0.02;
    pts.push({ x: cut * 0.6, y: -cut, bark: false });
    if (cut > 0.1) pts.push({ x: cut * 0.8, y: cut, bark: false });
  }
  for (let i = 0; i <= (round ? arc - 1 : arc); i++) {
    const a = (i / arc - 0.5) * sector;
    const k = 1 + (r() - 0.5) * 0.09;
    pts.push({
      x: Math.cos(a) * k,
      y: Math.sin(a) * k,
      bark: round || i < arc,
    });
  }
  const cs = Math.cos(turn);
  const sn = Math.sin(turn);
  const at = pts.map((p) => ({
    x: p.x * cs - p.y * sn,
    y: p.x * sn + p.y * cs,
  }));
  const xs = at.map((p) => p.x);
  const ys = at.map((p) => p.y);
  const x0 = Math.min(...xs);
  const y0 = Math.min(...ys);
  const w = Math.max(...xs) - x0;
  const h = Math.max(...ys) - y0;
  let kx = fit[0] / w;
  let ky = fit[1] / h;
  const lim = 1.35;
  if (kx > ky * lim) kx = ky * lim;
  if (ky > kx * lim) ky = kx * lim;
  const q = at.map((p) => ({
    x: (p.x - x0 - w / 2) * kx,
    y: (p.y - y0) * ky,
  }));
  const tone = 0.78 + r() * 0.42;
  const warm = 0.94 + r() * 0.1;
  const wood = new THREE.Color(tone, tone * warm * 0.93, tone * warm * 0.84);
  const barkC = new THREE.Color(1, 0.88, 0.74).multiplyScalar(
    0.42 + r() * 0.36,
  );
  const nm = new THREE.Matrix3().getNormalMatrix(m);
  const place = (p: { x: number; y: number }, z: number) =>
    V(p.x, p.y, z).applyMatrix4(m);
  const N = q.length;
  const bu = r() * 0.3;
  const sv = r();
  // sides
  let run = 0;
  for (let i = 0; i < N; i++) {
    const a = q[i];
    const b = q[(i + 1) % N];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l = Math.hypot(dx, dy);
    if (l < 1e-4) continue;
    const isBark = pts[i].bark;
    const flat = V(dy / l, -dx / l, 0);
    const smooth = (p: { x: number; y: number }, k: number) => {
      const c = pts[k];
      const n = V(c.x * cs - c.y * sn, c.x * sn + c.y * cs, 0).normalize();
      return n.lerp(flat, 0.35).normalize();
    };
    const na = (isBark ? smooth(a, i) : flat).clone().applyMatrix3(nm);
    const nb = (isBark ? smooth(b, (i + 1) % N) : flat)
      .clone()
      .applyMatrix3(nm);
    const col = isBark ? barkC : wood;
    const uv = (s: number, e: number): [number, number] =>
      isBark
        ? [0.51 + Math.min(0.47, bu * 0.5 + s * 0.9), 0.515 + e * 0.47]
        : [0.01 + e * 0.98, 0.02 + ((sv + s * 1.9) % 1) * 0.3];
    // keep one face inside its patch of the atlas
    const s0 = isBark ? run : 0;
    const ua0 = uv(s0, 0);
    const ub0 = isBark ? uv(s0 + l, 0) : [ua0[0], ua0[1] + l * 0.95];
    const e = len / 2;
    const v0 = out.vert(place(a, -e), na.normalize(), ua0[0], ua0[1], col);
    const v1 = out.vert(place(b, -e), nb.normalize(), ub0[0], ub0[1], col);
    const top = (u: number[]): [number, number] =>
      isBark ? [u[0], 0.985] : [0.99, u[1]];
    const v2 = out.vert(place(b, e), nb, ...top(ub0), col);
    const v3 = out.vert(place(a, e), na, ...top(ua0), col);
    out.tri(v0, v1, v2);
    out.tri(v0, v2, v3);
    if (isBark) run += l;
  }
  // sawn ends: the same disc for every log, turned and tinted
  const spin = r() * 6.28;
  const endUv = (p: { x: number; y: number }): [number, number] => {
    const k = 0.23;
    const cx = Math.cos(spin);
    const sx = Math.sin(spin);
    return [
      0.2375 + (p.x * cx - p.y * sx) * k,
      0.7425 + (p.x * sx + p.y * cx) * k,
    ];
  };
  const c0 = pts.reduce((s, p) => ({ x: s.x + p.x / N, y: s.y + p.y / N }), {
    x: 0,
    y: 0,
  });
  const cq = q.reduce((s, p) => ({ x: s.x + p.x / N, y: s.y + p.y / N }), {
    x: 0,
    y: 0,
  });
  for (const s of [-1, 1]) {
    const nn = V(0, 0, s).applyMatrix3(nm).normalize();
    const c = out.vert(place(cq, (s * len) / 2), nn, ...endUv(c0), wood);
    const ring = q.map((p, i) => {
      const dark = pts[i].bark ? 0.62 : 0.92;
      return out.vert(
        place(p, (s * len) / 2),
        nn,
        ...endUv(pts[i]),
        wood.clone().multiplyScalar(dark),
      );
    });
    for (let i = 0; i < N; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % N];
      if (s > 0) out.tri(c, a, b);
      else out.tri(c, b, a);
    }
  }
}

function woodpile(
  ctx: GameContext,
  mats: Mats,
  x: number,
  z: number,
  rot: number,
  group: THREE.Group,
): void {
  const y0 = ctx.terrain.heightAt(x, z);
  const M = new THREE.Matrix4()
    .makeTranslation(x, y0, z)
    .multiply(new THREE.Matrix4().makeRotationY(rot));
  const r = mulberry32(Math.floor(x * 31 + z * 17));
  const out = new Raw();
  const local = (m: THREE.Matrix4) => M.clone().multiply(m);
  const LYING = new THREE.Matrix4();
  const TAU = Math.PI * 2;

  // two poles keep the stack off the wet ground
  for (const s of [-0.3, 0.3])
    billet(
      out,
      local(
        new THREE.Matrix4()
          .makeRotationY(Math.PI / 2 + (r() - 0.5) * 0.04)
          .setPosition(0, -0.01, s),
      ),
      1.42,
      TAU,
      r() * 6,
      [0.075, 0.075],
      r,
    );
  // two ranks of split billets, five to six courses high
  for (const rank of [-1, 1]) {
    let y = 0.055;
    const courses = 5;
    for (let c = 0; c < courses; c++) {
      const h = 0.133 + r() * 0.02;
      const top = c === courses - 1;
      const cnt = 9 + Math.floor(r() * 3);
      const ws = Array.from({ length: cnt }, () => 0.65 + r() * 0.75);
      const sum = ws.reduce((a, b) => a + b, 0);
      let cx = -0.63;
      let up = r() < 0.5;
      for (const wr of ws) {
        const w = (wr / sum) * 1.26;
        const mid = cx + w / 2;
        cx += w;
        if (top && r() < 0.25) continue;
        const kind = r();
        const sector =
          kind < 0.18 ? TAU : kind < 0.32 ? 2.7 + r() * 0.4 : 1.15 + r() * 0.75;
        // wedges lock into each other: bark up, bark down, bark up ...
        up = !up;
        const bark = up ? Math.PI / 2 : -Math.PI / 2;
        const turn = bark + (r() - 0.5) * (kind < 0.32 ? 0.7 : 1.1);
        const wedge = kind >= 0.32 ? 1.28 : 1.06;
        const m = LYING.clone()
          .makeRotationY((r() - 0.5) * 0.05)
          .multiply(new THREE.Matrix4().makeRotationX((r() - 0.5) * 0.03))
          .setPosition(mid, y - 0.004, rank * 0.272 + (r() - 0.5) * 0.045);
        billet(
          out,
          local(m),
          0.49 + r() * 0.05,
          sector,
          turn,
          [w * wedge, h * (top ? 0.75 + r() * 0.4 : 1.1)],
          r,
        );
      }
      y += h;
    }
  }
  // stakes driven in at both ends
  for (const sx of [-1, 1])
    for (const sz of [-0.27, 0.27]) {
      const m = new THREE.Matrix4()
        .makeRotationFromEuler(
          new THREE.Euler(
            -Math.PI / 2 + (r() - 0.5) * 0.05,
            sx * 0.045,
            r() * 6,
          ),
        )
        .setPosition(sx * 0.685, 0.36, sz);
      billet(out, local(m), 0.98 + r() * 0.08, TAU, 0, [0.062, 0.062], r);
    }
  const mesh = new THREE.Mesh(out.build(), firewoodMat(ctx));
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.name = "woodpile";
  group.add(mesh);
  ctx.solidMeshes.push(mesh);
  // darkness between the billets
  const core = new MeshBuilder();
  core.reset(M);
  core.setColor(new THREE.Color(0.012, 0.009, 0.007));
  core.box(0, 0.36, 0, 1.12, 0.56, 0.82);
  const dark = toMesh(core, mats.plain, { cast: false });
  if (dark) {
    dark.name = "woodpile_core";
    group.add(dark);
  }
  ctx.collision.addBox(x, z, 0.72, 0.6, rot + Math.PI / 2, 0.75);
}

function lampPost(
  b: MeshBuilder,
  ctx: GameContext,
  x: number,
  z: number,
  dirX: number,
  dirZ: number,
): LanternSpot {
  const y0 = ctx.terrain.heightAt(x, z);
  const r = mulberry32(Math.floor(x * 53 + z * 97));
  const tone = 0.85 + r() * 0.3;
  const oak = (k = 1) =>
    // kept dark: the lantern hangs an arm's length away and burns it out
    new THREE.Color(0x4a4239).multiplyScalar(tone * k * (0.92 + r() * 0.16));
  const iron = new THREE.Color(0.02, 0.0195, 0.019);
  const at = (out: number, y: number) =>
    V(x + dirX * out, y0 + y, z + dirZ * out);
  // hewn post on a heavier foot, weathered cap
  b.setColor(oak(0.72));
  hewn(b, at(0, -0.25), at(0, 0.34), 0.112, 0.104, 0.72);
  b.setColor(oak(0.8));
  hewn(b, at(0, 0.34), at(0, 0.4), 0.104, 0.072, 0.6);
  b.setColor(oak());
  hewn(b, at(0, 0.38), at(0, 2.42), 0.071, 0.057, 0.58);
  b.setColor(oak(1.15));
  hewn(b, at(0, 2.42), at(0, 2.445), 0.074, 0.074, 0.6);
  hewn(b, at(0, 2.445), at(0, 2.51), 0.074, 0.012, 0.6);
  // arm let through the post, with a sawn end and a curved brace under it
  const end = 0.47;
  const armY = (o: number) => 2.2 + (o / 0.4) * 0.15;
  b.setColor(oak(1.05));
  hewn(b, at(-0.15, armY(-0.15)), at(end, armY(end)), 0.036, 0.03, 0.7);
  const brace = [
    at(0.045, 1.74),
    at(0.085, 1.9),
    at(0.16, 2.06),
    at(0.27, 2.2),
    at(0.33, armY(0.33) - 0.015),
  ];
  for (let i = 0; i < brace.length - 1; i++) {
    b.setColor(oak(0.95));
    const over = brace[i + 1]
      .clone()
      .sub(brace[i])
      .normalize()
      .multiplyScalar(0.008);
    hewn(b, brace[i], brace[i + 1].clone().add(over), 0.026, 0.025, 0.7);
  }
  // iron straps, pegs
  b.setColor(iron);
  for (const [y, w] of [
    [0.45, 0.0745],
    [2.045, 0.0625],
    [2.33, 0.0605],
  ])
    hewn(b, at(0, y), at(0, y + 0.032), w, w, 0.58);
  hewn(
    b,
    at(end - 0.045, armY(end - 0.045)),
    at(end - 0.02, armY(end - 0.02)),
    0.0335,
    0.0335,
    0.7,
  );
  // hook and link down to the lantern's ring
  const hy = armY(0.4) - 0.03;
  b.cylinder(at(0.4, hy + 0.02), at(0.4, hy - 0.025), 0.006, 0.005, 6);
  const link = new THREE.TorusGeometry(0.017, 0.0036, 5, 10);
  link.scale(0.75, 1.25, 1);
  const lm = new THREE.Matrix4();
  for (let i = 0; i < 3; i++)
    b.addGeometry(
      link,
      lm
        .makeRotationY(Math.atan2(dirX, dirZ) + (i % 2) * 1.57)
        .setPosition(at(0.4, hy - 0.036 - i * 0.031)),
    );
  ctx.collision.addCircle(x, z, 0.15);
  return { x: x + dirX * 0.4, y: y0 + 2.12, z: z + dirZ * 0.4 };
}

function pointAlong(
  pts: [number, number][],
  dist: number,
): { x: number; z: number; dx: number; dz: number } | null {
  let d = dist;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[i + 1];
    const l = Math.hypot(bx - ax, bz - az);
    if (d <= l) {
      const t = d / l;
      return {
        x: ax + (bx - ax) * t,
        z: az + (bz - az) * t,
        dx: (bx - ax) / l,
        dz: (bz - az) / l,
      };
    }
    d -= l;
  }
  return null;
}

export async function buildProps(
  ctx: GameContext,
  mats: Mats,
  houseLanterns: LanternSpot[],
): Promise<{ lanterns: LanternSpot[]; group: THREE.Group }> {
  const group = new THREE.Group();
  group.name = "props";
  const props = new StaticProps(ctx, mats);
  const rng = mulberry32(4242);
  const lanterns: LanternSpot[] = [];

  // ---- village square ----
  props.add("stone_fire_pit", SQUARE.x, SQUARE.z - 0.5, 0, 1.3, {
    r: 0.95,
    top: 0.3,
  });
  props.add("wooden_picnic_table", 4.8, 2.4, 0.45, 1, {
    r: 1,
    box: TABLE,
    top: 0.74,
  });
  props.add("wooden_picnic_table", -5.5, 3.6, -0.5, 1, {
    r: 1,
    box: TABLE,
    top: 0.74,
  });
  props.add("wicker_basket_01", 3.2, 3.6, 0.8, 1, { r: 0.25 });
  props.add("wicker_basket_01", -4.0, 2.2, 2, 1.1, { r: 0.25 });
  props.add("wooden_barrel_02", -8.4, -2.6, 0.3, 1, { r: 0.8 });
  props.add("wooden_barrel_01", 8.8, -7.4, 1.2, 1, { r: 0.8 });
  props.add("wooden_crate_01", -9.4, -4.2, 0.2, 1, { r: 0.4 });
  props.add("wooden_crate_01", -9.2, -3.4, 0.9, 0.9, { r: 0.4 });
  props.add("wooden_crate_01", -9.4, -4.2, 0.5, 0.8, { y: 0.6 });
  props.add("wooden_crate_01", 9.6, -8.6, 0.0, 1, { r: 0.4 });
  props.add("wooden_bucket_01", -5.4, -5.6, 0, 1, { r: 0.0 });
  props.add("wooden_bucket_01", 6.4, 3.9, 1, 1, {});
  props.add("wooden_lantern_01", 4.8, 2.1, 0, 1, { y: 0.8, cast: false });
  lanterns.push({ x: 4.8, y: ctx.terrain.heightAt(4.8, 2.1) + 1.0, z: 2.1 });
  wellMesh(ctx, mats, -7.2, -7.4, group);
  woodpile(ctx, mats, 10.8, -4.6, 0.3, group);
  props.add("tree_stump_01", 12.3, -2.6, 0, 1.2, { r: 0.45 });
  props.add("hatchet", 12.3, -2.6, 0.7, 1.1, {
    y: 0.62,
    tilt: 0.35,
    cast: false,
  });
  props.add("tree_stump_01", -11.5, 5.5, 0, 0.9, { r: 0.4 });
  // lamp posts in the square and along the paths
  const pb = new MeshBuilder();
  pb.tile = 1.4;
  const lampSpots: [number, number, number, number][] = [
    [-6.5, 0, 1, 0],
    [6.5, -3, -1, 0],
    [0, 7.5, 0, -1],
    [0, -8, 0, 1],
  ];
  for (const [x, z, dx, dz] of lampSpots) {
    const l = lampPost(pb, ctx, x, z, dx, dz);
    lanterns.push(l);
  }
  PATHS.forEach((p, pi) => {
    let len = 0;
    for (let i = 0; i < p.pts.length - 1; i++)
      len += Math.hypot(
        p.pts[i + 1][0] - p.pts[i][0],
        p.pts[i + 1][1] - p.pts[i][1],
      );
    const step = pi === 0 ? 26 : 30;
    let side = 1;
    for (let d = 18; d < len - 4; d += step) {
      const q = pointAlong(p.pts as [number, number][], d);
      if (!q) continue;
      // keep lamps to the village core
      if (Math.hypot(q.x, q.z) > 75 || Math.hypot(q.x, q.z) < 13) continue;
      const nx = -q.dz * side;
      const nz = q.dx * side;
      const off = p.width / 2 + 0.9;
      const x = q.x + nx * off;
      const z = q.z + nz * off;
      if (!ctx.collision.isFree(x, z, 0.4)) continue;
      lanterns.push(lampPost(pb, ctx, x, z, -nx, -nz));
      side = -side;
    }
  });
  const pm = toMesh(pb, mats.timber, { cast: true });
  if (pm) {
    pm.name = "lamp_posts";
    group.add(pm);
    ctx.solidMeshes.push(pm);
  }
  for (const l of lanterns) {
    props.add("Lantern_01", l.x, l.z, rng() * 6, 1, {
      y: l.y - 0.2 - ctx.terrain.heightAt(l.x, l.z),
      cast: false,
    });
  }
  for (const l of houseLanterns) {
    props.add("wooden_lantern_01", l.x, l.z, rng() * 6, 1, {
      y: l.y - 0.2 - ctx.terrain.heightAt(l.x, l.z),
      cast: false,
    });
  }

  // ---- yard clutter around each house ----
  HOUSES.forEach((h, i) => {
    if (h.style === "barn") {
      const cs = Math.cos(h.rot);
      const sn = Math.sin(h.rot);
      const at = (lx: number, lz: number): [number, number] => [
        h.x + lx * cs + lz * sn,
        h.z - lx * sn + lz * cs,
      ];
      let p = at(h.w / 2 - 1, h.d / 2 + 1.0);
      props.add("wooden_barrel_02", p[0], p[1], h.rot, 1, { r: 0.8 });
      p = at(-3.5, h.d / 2 + 1.0);
      props.add("wooden_crate_01", p[0], p[1], h.rot + 0.3, 1, { r: 0.4 });
      p = at(4.5, h.d / 2 + 0.9);
      props.add("wooden_bucket_01", p[0], p[1], 0, 1, {});
      return;
    }
    const cs = Math.cos(h.rot);
    const sn = Math.sin(h.rot);
    const at = (lx: number, lz: number): [number, number] => [
      h.x + lx * cs + lz * sn,
      h.z - lx * sn + lz * cs,
    ];
    if (h.style !== "shed") {
      let p = at(h.w / 2 + 0.7, h.d / 2 - 0.4);
      props.add("wooden_barrel_01", p[0], p[1], h.rot + rng(), 1, { r: 0.8 });
      p = at(h.w * 0.15 + 1.6, h.d / 2 + 0.7);
      props.add("wooden_bucket_01", p[0], p[1], rng() * 6, 1, {});
      if (i % 2 === 0) {
        p = at(-h.w / 2 + 1.2, h.d / 2 + 0.9);
        props.add("wicker_basket_01", p[0], p[1], rng() * 6, 1, { r: 0.25 });
      }
      p = at(h.w * 0.2, -h.d / 2 - 0.8);
      woodpile(ctx, mats, p[0], p[1], h.rot, group);
      if (i % 3 === 1) {
        p = at(h.w / 2 + 1.6, -1);
        props.add("wooden_crate_01", p[0], p[1], h.rot, 1, { r: 0.4 });
      }
    } else {
      const p = at(-h.w / 2 - 0.8, 0.2);
      props.add("wooden_barrel_02", p[0], p[1], rng() * 6, 1, { r: 0.8 });
      const q = at(h.w / 2 + 0.8, h.d / 2 - 0.4);
      props.add("tree_stump_01", q[0], q[1], 0, 1, { r: 0.4 });
      props.add("hatchet", q[0], q[1], 1.2, 1.1, {
        y: 0.62,
        tilt: 0.35,
        cast: false,
      });
    }
  });

  await props.build(group);

  // ---- vegetable gardens ----
  await buildGardens(ctx, mats, group);

  ctx.scene.add(group);
  return { lanterns, group };
}

interface Leaf {
  /** azimuth, start height, distance of the foot from the stem */
  az: number;
  y: number;
  foot: number;
  len: number;
  width: number;
  /** elevation (radians) at the foot and at the tip */
  e0: number;
  e1: number;
  /** how far the edges rise, and how much they ripple */
  cup: number;
  wave: number;
  /** share of the length that is bare stalk */
  stalk: number;
  blade: THREE.Color;
  rim: THREE.Color;
  rib: THREE.Color;
}

const LEAF_S = [-1, -0.5, -0.09, 0, 0.09, 0.5, 1];

/** A curved leaf with a pale rib and rippled edges, 7 vertices across. */
function leaf(out: Raw, l: Leaf, r: () => number, rows = 4): void {
  const dir = V(Math.cos(l.az), 0, Math.sin(l.az));
  const side = V(-dir.z, 0, dir.x);
  const p = dir.clone().multiplyScalar(l.foot).setY(l.y);
  const ph = r() * 6.28;
  const n0 = V(0, 1, 0);
  let prev = -1;
  for (let i = 0; i <= rows; i++) {
    const t = i / rows;
    const e = l.e0 + (l.e1 - l.e0) * t;
    if (i)
      p.addScaledVector(dir, (Math.cos(e) * l.len) / rows).setY(
        p.y + (Math.sin(e) * l.len) / rows,
      );
    const u = Math.max(0, (t - l.stalk) / (1 - l.stalk));
    const w =
      (l.width / 2) *
      Math.max(
        u > 0 ? 0.1 : 0.09,
        Math.pow(Math.sin(Math.PI * (0.1 + 0.83 * u)), 0.7),
      );
    const lift = V(0, Math.cos(e), 0).addScaledVector(dir, -Math.sin(e));
    let first = -1;
    for (const s of LEAF_S) {
      const rip = Math.sin(t * 8 + ph + s * 2) * l.wave * s * s;
      const q = p
        .clone()
        .addScaledVector(side, s * w)
        .addScaledVector(
          lift,
          (l.cup * s * s * w + rip * l.width) * (u > 0 ? 1 : 0.3),
        );
      const c =
        s === 0
          ? l.rib.clone().lerp(l.blade, t * 0.6)
          : l.blade.clone().lerp(l.rim, s * s * (0.35 + 0.65 * t));
      c.multiplyScalar(0.45 + 0.55 * Math.min(1, t * 1.5) + (r() - 0.5) * 0.1);
      const id = out.vert(q, n0, 0, 0, c);
      if (first < 0) first = id;
    }
    if (prev >= 0) out.strip(prev, first, LEAF_S.length);
    prev = first;
  }
}

function cabbage(r: () => number): THREE.BufferGeometry {
  const out = new Raw();
  const C = (h: number) => new THREE.Color(h);
  const ring = (
    cnt: number,
    o: Omit<Leaf, "az">,
    turn: number,
    vary: number,
  ) => {
    for (let i = 0; i < cnt; i++) {
      const k = 1 + (r() - 0.5) * vary;
      leaf(
        out,
        {
          ...o,
          az: turn + (i / cnt) * Math.PI * 2 + (r() - 0.5) * 0.3,
          len: o.len * k,
          width: o.width * k,
          e1: o.e1 + (r() - 0.5) * 0.5,
        },
        r,
      );
    }
  };
  // loose outer leaves, tighter inner ones, then the head
  ring(
    7,
    {
      y: 0.02,
      foot: 0.02,
      len: 0.235,
      width: 0.2,
      e0: 0.75,
      e1: -0.35,
      cup: 0.32,
      wave: 0.075,
      stalk: 0.08,
      blade: C(0x41591f),
      rim: C(0x5c7434),
      rib: C(0x98a35e),
    },
    0,
    0.3,
  );
  ring(
    6,
    {
      y: 0.04,
      foot: 0.025,
      len: 0.185,
      width: 0.18,
      e0: 1.05,
      e1: 0.75,
      cup: 0.6,
      wave: 0.05,
      stalk: 0.05,
      blade: C(0x4d6a26),
      rim: C(0x6f873c),
      rib: C(0x9fae66),
    },
    0.5,
    0.2,
  );
  const head = new THREE.SphereGeometry(1, 12, 8);
  const hp = head.getAttribute("position");
  const base = new Array<number>();
  const c = new THREE.Color();
  for (let i = 0; i < hp.count; i++) {
    const q = V(hp.getX(i), hp.getY(i), hp.getZ(i));
    const a = Math.atan2(q.z, q.x);
    const fold = Math.sin(a * 3 + q.y * 3.5);
    q.multiplyScalar(1 + 0.05 * fold);
    c.set(0x637f33).lerp(new THREE.Color(0x93a856), 0.35 + 0.35 * fold);
    c.multiplyScalar(0.55 + 0.45 * Math.min(1, Math.max(0, q.y + 0.6)));
    base.push(
      out.vert(V(q.x * 0.088, 0.112 + q.y * 0.08, q.z * 0.088), UP, 0, 0, c),
    );
  }
  const ix = head.index!;
  for (let i = 0; i < ix.count; i += 3)
    out.tri(base[ix.getX(i)], base[ix.getX(i + 1)], base[ix.getX(i + 2)]);
  return out.build(true);
}

function leek(r: () => number): THREE.BufferGeometry {
  const out = new Raw();
  const C = (h: number) => new THREE.Color(h);
  // pale shank
  let prev = -1;
  [
    [0.018, -0.04, 0x9d9a78],
    [0.016, 0.05, 0x8f9565],
    [0.017, 0.13, 0x5f7438],
  ].forEach(([rad, y, col]) => {
    let first = -1;
    for (let i = 0; i <= 7; i++) {
      const a = (i / 7) * Math.PI * 2;
      const id = out.vert(
        V(Math.cos(a) * rad, y, Math.sin(a) * rad),
        UP,
        0,
        0,
        C(col),
      );
      if (first < 0) first = id;
    }
    if (prev >= 0) out.strip(first, prev, 8);
    prev = first;
  });
  // strap leaves in a flat fan that fold over at the tips
  for (let i = 0; i < 9; i++) {
    const s = i % 2 ? 1 : -1;
    const k = i / 8;
    leaf(
      out,
      {
        az: (s > 0 ? 0 : Math.PI) + (r() - 0.5) * 0.7,
        y: 0.07 + k * 0.075,
        foot: 0.004,
        len: 0.4 - 0.12 * Math.abs(k - 0.5) + r() * 0.08,
        width: 0.042 - k * 0.01,
        e0: 0.95 + k * 0.55,
        e1: -0.75 + k * 1.3 + (r() - 0.5) * 0.5,
        cup: 0.75,
        wave: 0.02,
        stalk: 0,
        blade: C(0x3a5530),
        rim: C(0x54703f),
        rib: C(0x677f4c),
      },
      r,
      6,
    );
  }
  return out.build(true);
}

function beet(r: () => number): THREE.BufferGeometry {
  const out = new Raw();
  const C = (h: number) => new THREE.Color(h);
  for (let i = 0; i < 9; i++) {
    const inner = i > 5;
    leaf(
      out,
      {
        az: i * 2.4 + (r() - 0.5) * 0.4,
        y: 0.01,
        foot: 0.012,
        len: (inner ? 0.24 : 0.33) * (0.85 + r() * 0.3),
        width: (inner ? 0.085 : 0.125) * (0.85 + r() * 0.3),
        e0: inner ? 1.45 : 1.2,
        e1: inner ? 0.8 : -0.15 + (r() - 0.5) * 0.7,
        cup: 0.35,
        wave: 0.11,
        stalk: 0.34,
        blade: C(0x2c4418),
        rim: C(0x435c22),
        rib: C(0x7c1c30),
      },
      r,
      6,
    );
  }
  // shoulder of the root
  const root = new THREE.SphereGeometry(0.035, 9, 5, 0, Math.PI * 2, 0, 1.6);
  const p = root.getAttribute("position");
  const ids: number[] = [];
  for (let i = 0; i < p.count; i++)
    ids.push(
      out.vert(
        V(p.getX(i), p.getY(i) - 0.012, p.getZ(i)),
        UP,
        0,
        0,
        C(0x45161f),
      ),
    );
  const ix = root.index!;
  for (let i = 0; i < ix.count; i += 3)
    out.tri(ids[ix.getX(i)], ids[ix.getX(i + 1)], ids[ix.getX(i + 2)]);
  return out.build(true);
}

/** Smooth 2D value noise, 0..1. */
function lumps(x: number, y: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const f = (t: number) => t * t * (3 - 2 * t);
  const u = f(x - xi);
  const v = f(y - yi);
  const a = hash2(xi, yi) * (1 - u) + hash2(xi + 1, yi) * u;
  const b = hash2(xi, yi + 1) * (1 - u) + hash2(xi + 1, yi + 1) * u;
  return a * (1 - v) + b * v;
}

async function buildGardens(
  ctx: GameContext,
  mats: Mats,
  group: THREE.Group,
): Promise<void> {
  const r = mulberry32(2024);
  const soilMat = await ctx.assets
    .pbrMaterial("muddy_tracks", 1, {
      vertexColors: true,
      normalScale: new THREE.Vector2(1.8, 1.8),
    })
    .catch(() => mats.plain);
  const leafMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.62,
    metalness: 0,
    side: THREE.DoubleSide,
  });
  const geos = [cabbage(r), beet(r), leek(r)];
  const spacing = [0.46, 0.34, 0.24];
  const soil = new Raw();
  const clod = new THREE.IcosahedronGeometry(1, 0);

  for (const [gi, g] of GARDENS.entries()) {
    const lists: THREE.Matrix4[][] = [[], [], []];
    const cols: THREE.Color[][] = [[], [], []];
    const rows: number[] = [];
    for (let z = g.z0 + 1.4; z <= g.z1 - 1.2; z += 1.15) rows.push(z);
    rows.forEach((z, ri) => {
      // hoed ridge: rounded, lumpy, sagging at both ends, following the ground
      const xa = g.x0 + 0.8;
      const xb = g.x1 - 0.8;
      const steps = Math.round((xb - xa) / 0.075);
      const seed = r() * 50;
      const height = (x: number, s: number) => {
        const ends = Math.min(1, (x - xa) / 0.35, (xb - x) / 0.35);
        const lump =
          (lumps(x * 7, s * 2.6 + seed) - 0.5) * 0.05 +
          (lumps(x * 17, s * 6 + seed) - 0.5) * 0.028;
        const prof = Math.pow(Math.max(0, 1 - s * s), 0.55);
        return (
          (0.16 * prof + lump * (0.4 + prof)) * Math.sqrt(Math.max(0, ends))
        );
      };
      const wide = (x: number) => 0.4 + 0.03 * Math.sin(x * 2.3 + seed);
      let prev = -1;
      for (let k = 0; k <= steps; k++) {
        const x = xa + ((xb - xa) * k) / steps;
        let first = -1;
        for (let j = 0; j <= 8; j++) {
          const s = j / 4 - 1;
          const pz = z + s * wide(x) + Math.sin(x * 7 + j) * 0.012;
          const y = ctx.terrain.heightAt(x, pz) + height(x, s) - 0.012;
          const damp = 0.75 + 0.5 * lumps(x * 9 + 40, s * 3 + seed);
          const lit = (0.6 + 0.65 * (1 - s * s)) * damp;
          const id = soil.vert(
            V(x, y, pz),
            UP,
            x / 1.7,
            (z + s * 0.52) / 1.7,
            new THREE.Color(lit * 0.78, lit * 0.96, lit * 0.92),
          );
          if (first < 0) first = id;
        }
        if (prev >= 0) soil.strip(prev, first, 9);
        prev = first;
      }
      // clods thrown up by the hoe
      for (let k = 0; k < 90; k++) {
        const x = xa + r() * (xb - xa);
        const s = (r() * 2 - 1) * 1.1;
        const pz = z + s * 0.4;
        const sz = 0.009 + r() * r() * r() * 0.045;
        const y =
          ctx.terrain.heightAt(x, pz) +
          height(x, Math.min(1, Math.abs(s))) +
          sz * 0.1;
        const m = new THREE.Matrix4().compose(
          V(x, y, pz),
          new THREE.Quaternion().setFromEuler(
            new THREE.Euler(r() * 6, r() * 6, r() * 6),
          ),
          V(sz * (1 + r() * 0.6), sz * 0.8, sz),
        );
        const p = clod.getAttribute("position");
        const clodC = new THREE.Color().setScalar(0.65 + r() * 0.6);
        const ids: number[] = [];
        for (let i = 0; i < p.count; i++) {
          const q = V(p.getX(i), p.getY(i), p.getZ(i)).applyMatrix4(m);
          ids.push(soil.vert(q, UP, q.x / 1.1, (q.z + q.y) / 1.1, clodC));
        }
        for (let i = 0; i < ids.length; i += 3)
          soil.tri(ids[i], ids[i + 1], ids[i + 2]);
      }
      const kind = ri % 3;
      for (let x = xa + 0.25; x <= xb - 0.2; x += spacing[kind]) {
        if (r() < 0.05) continue;
        const px = x + (r() - 0.5) * spacing[kind] * 0.25;
        const pz = z + (r() - 0.5) * 0.08;
        const y =
          ctx.terrain.heightAt(px, pz) + height(px, (pz - z) / 0.4) - 0.022;
        const s = 0.78 + r() * 0.42;
        const q = new THREE.Quaternion().setFromEuler(
          new THREE.Euler((r() - 0.5) * 0.16, r() * 6.28, (r() - 0.5) * 0.16),
        );
        lists[kind].push(
          new THREE.Matrix4().compose(
            V(px, y, pz),
            q,
            V(s, s * (0.9 + r() * 0.2), s),
          ),
        );
        const t = 0.6 + r() * 0.32;
        cols[kind].push(
          new THREE.Color(t * (0.94 + r() * 0.16), t, t * (0.86 + r() * 0.2)),
        );
      }
    });
    geos.forEach((geo, k) => {
      if (!lists[k].length) return;
      const im = new THREE.InstancedMesh(geo, leafMat, lists[k].length);
      lists[k].forEach((m, i) => {
        im.setMatrixAt(i, m);
        im.setColorAt(i, cols[k][i]);
      });
      im.castShadow = false;
      im.receiveShadow = true;
      im.computeBoundingSphere();
      im.name = `garden_veg${gi}_${k}`;
      group.add(im);
    });
  }
  const sm = new THREE.Mesh(soil.build(true), soilMat);
  sm.receiveShadow = true;
  sm.name = "garden_beds";
  group.add(sm);
}
