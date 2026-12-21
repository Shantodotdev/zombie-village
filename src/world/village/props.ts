import * as THREE from "three";
import type { GameContext } from "../../core/types";
import type { Collider } from "../../core/collision";
import { MOVABLE, movables } from "../../physics/movables";
import { GARDENS, HOUSES, PATHS, SQUARE } from "../layout";
import { getModel, MeshBuilder, mulberry32, toMesh, type Mats } from "./util";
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
  stone.tile = 1.2;
  timber.tile = 1.4;
  roof.tile = 1.6;
  const r = mulberry32(99);
  const n = 12;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    stone.setColor(0x948f84, 0.15, r);
    stone.box(
      Math.cos(a) * 0.88,
      0.45,
      Math.sin(a) * 0.88,
      0.62,
      0.9,
      0.42,
      -a + Math.PI / 2,
    );
  }
  stone.setColor(0x7c776c);
  stone.cylinder(V(0, -0.3, 0), V(0, 0.2, 0), 1.0, 1.05, 12, false);
  plain.setColor(0x0f1a1c);
  plain.cylinder(V(0, 0.15, 0), V(0, 0.2, 0), 0.62, 0.62, 12, true);
  // frame
  timber.setColor(0x4a3a2c);
  for (const s of [-1, 1]) {
    timber.box(s * 1.0, 1.3, 0, 0.16, 2.6, 0.16);
    timber.beam(V(s * 1.0, 1.9, -0.2), V(s * 0.75, 2.45, 0), 0.08, 0.08);
  }
  timber.box(0, 2.3, 0, 2.3, 0.14, 0.14);
  timber.setColor(0x5a4a38);
  timber.cylinder(V(-0.9, 1.5, 0), V(0.9, 1.5, 0), 0.07, 0.07, 8);
  timber.setColor(0x6a5238);
  timber.cylinder(V(0.3, 1.45, 0), V(0.3, 0.7, 0), 0.01, 0.01, 4, false);
  timber.cylinder(V(0.3, 0.7, 0), V(0.3, 0.45, 0), 0.19, 0.17, 8);
  // small gabled roof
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
  for (const [b, mat, nm] of [
    [stone, mats.stone, "well_stone"],
    [timber, mats.timber, "well_wood"],
    [roof, mats.roofTile, "well_roof"],
    [plain, mats.plain, "well_water"],
  ] as const) {
    const mesh = toMesh(b, mat);
    if (!mesh) continue;
    mesh.name = nm;
    group.add(mesh);
    ctx.solidMeshes.push(mesh);
  }
  ctx.collision.addCircle(x, z, 1.15, 0.9);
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
  const b = new MeshBuilder();
  b.tile = 0.6;
  b.reset(
    new THREE.Matrix4()
      .makeTranslation(x, y0, z)
      .multiply(new THREE.Matrix4().makeRotationY(rot)),
  );
  const r = mulberry32(Math.floor(x * 31 + z * 17));
  const rows = [6, 5, 4, 3];
  rows.forEach((cnt, row) => {
    for (let i = 0; i < cnt; i++) {
      const lx = (i - (cnt - 1) / 2) * 0.2;
      const ly = 0.1 + row * 0.18;
      b.setColor(0x6f5a46, 0.25, r);
      b.cylinder(
        V(lx, ly, -0.55 + r() * 0.05),
        V(lx, ly, 0.55 - r() * 0.05),
        0.09,
        0.09,
        7,
      );
      b.setColor(0xc9ab7a);
    }
  });
  // two stake posts
  b.setColor(0x5a4a3a);
  for (const s of [-1, 1]) b.box(s * 0.7, 0.4, 0, 0.08, 0.8, 0.08);
  const mesh = toMesh(b, mats.bark);
  if (mesh) {
    mesh.name = "woodpile";
    group.add(mesh);
    ctx.solidMeshes.push(mesh);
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
  b.setColor(0x4a3b2c, 0.1);
  b.box(x, y0 + 1.15, z, 0.13, 2.5, 0.13);
  const ax = x + dirX * 0.4;
  const az = z + dirZ * 0.4;
  b.beam(V(x, y0 + 2.2, z), V(ax, y0 + 2.35, az), 0.07, 0.07);
  b.beam(
    V(x + dirX * 0.18, y0 + 1.85, z + dirZ * 0.18),
    V(x, y0 + 2.2, z),
    0.05,
    0.05,
  );
  ctx.collision.addCircle(x, z, 0.15);
  return { x: ax, y: y0 + 2.12, z: az };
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

async function buildGardens(
  ctx: GameContext,
  mats: Mats,
  group: THREE.Group,
): Promise<void> {
  const soil = new MeshBuilder();
  soil.tile = 1.5;
  const r = mulberry32(2024);
  // vegetable geometries
  const mk = (tall: boolean): THREE.BufferGeometry => {
    const b = new MeshBuilder();
    if (!tall) {
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2;
        b.setColor(
          new THREE.Color().setHSL(
            0.28 + (i % 2) * 0.02,
            0.45,
            0.28 + (i % 3) * 0.04,
          ),
        );
        const g = new THREE.IcosahedronGeometry(1, 0);
        b.addGeometry(
          g,
          new THREE.Matrix4().compose(
            V(Math.cos(a) * 0.1, 0.1, Math.sin(a) * 0.1),
            new THREE.Quaternion().setFromEuler(
              new THREE.Euler(0.5 * Math.cos(a), a, 0.5 * Math.sin(a)),
            ),
            V(0.12, 0.05, 0.1),
          ),
        );
      }
      b.setColor(0x7f9f4a);
      b.addGeometry(
        new THREE.IcosahedronGeometry(1, 1),
        new THREE.Matrix4().compose(
          V(0, 0.13, 0),
          new THREE.Quaternion(),
          V(0.11, 0.1, 0.11),
        ),
      );
    } else {
      b.setColor(0x5f7f3a);
      b.cylinder(V(0, 0, 0), V(0, 0.55, 0), 0.015, 0.01, 5);
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2 + 0.3;
        b.setColor(new THREE.Color().setHSL(0.27, 0.5, 0.26 + (i % 2) * 0.05));
        b.beam(
          V(0, 0.18 + i * 0.07, 0),
          V(Math.cos(a) * 0.22, 0.4 + i * 0.07, Math.sin(a) * 0.22),
          0.07,
          0.01,
        );
      }
    }
    return b.build();
  };
  const geos = [mk(false), mk(true)];
  const lists: THREE.Matrix4[][] = [[], []];
  const cols: THREE.Color[][] = [[], []];
  for (const g of GARDENS) {
    const rows: number[] = [];
    for (let z = g.z0 + 1.4; z <= g.z1 - 1.2; z += 1.15) rows.push(z);
    rows.forEach((z, ri) => {
      // raised bed (follows terrain at ends)
      const xa = g.x0 + 0.8;
      const xb = g.x1 - 0.8;
      const steps = 8;
      for (let s = 0; s < steps; s++) {
        const x0 = xa + ((xb - xa) * s) / steps;
        const x1 = xa + ((xb - xa) * (s + 1)) / steps;
        const ya = ctx.terrain.heightAt(x0, z);
        const yb = ctx.terrain.heightAt(x1, z);
        soil.setColor(0x4a3626, 0.2, r);
        soil.beam(V(x0, ya + 0.07, z), V(x1, yb + 0.07, z), 0.7, 0.2);
      }
      const kind = ri % 3 === 2 ? 1 : 0;
      for (let x = xa + 0.2; x <= xb - 0.1; x += 0.46) {
        const px = x + (r() - 0.5) * 0.08;
        const pz = z + (r() - 0.5) * 0.1;
        const y = ctx.terrain.heightAt(px, pz) + 0.15;
        const s = 0.85 + r() * 0.5;
        const q = new THREE.Quaternion().setFromAxisAngle(
          V(0, 1, 0),
          r() * 6.28,
        );
        lists[kind].push(
          new THREE.Matrix4().compose(V(px, y, pz), q, V(s, s, s)),
        );
        cols[kind].push(
          new THREE.Color().setHSL(
            0.22 + r() * 0.1,
            0.3 + r() * 0.2,
            0.7 + r() * 0.4,
          ),
        );
      }
    });
  }
  const sm = toMesh(soil, mats.plain, { cast: false });
  if (sm) {
    sm.name = "garden_beds";
    group.add(sm);
  }
  geos.forEach((geo, k) => {
    if (!lists[k].length) return;
    const im = new THREE.InstancedMesh(geo, mats.plain, lists[k].length);
    lists[k].forEach((m, i) => {
      im.setMatrixAt(i, m);
      im.setColorAt(i, cols[k][i]);
    });
    im.castShadow = false;
    im.receiveShadow = true;
    im.computeBoundingSphere();
    im.name = "garden_veg" + k;
    group.add(im);
  });
}
