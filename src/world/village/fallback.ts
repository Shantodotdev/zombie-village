import * as THREE from "three";
import { MeshBuilder, mulberry32, type Mats, type Model } from "./util";

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

function blob(
  b: MeshBuilder,
  x: number,
  y: number,
  z: number,
  rx: number,
  ry: number,
  rz: number,
  detail: number,
  seed: number,
): void {
  const g = new THREE.IcosahedronGeometry(1, detail);
  const r = mulberry32(seed);
  const p = g.getAttribute("position");
  // jitter vertices consistently per position
  const cache = new Map<string, number>();
  for (let i = 0; i < p.count; i++) {
    const k = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
    let f = cache.get(k);
    if (f === undefined) {
      f = 0.85 + r() * 0.3;
      cache.set(k, f);
    }
    p.setXYZ(i, p.getX(i) * f, p.getY(i) * f, p.getZ(i) * f);
  }
  g.computeVertexNormals();
  const m = new THREE.Matrix4().compose(
    V(x, y, z),
    new THREE.Quaternion(),
    V(rx, ry, rz),
  );
  b.addGeometry(g, m);
  g.dispose();
}

/** Procedural tree: two parts (bark, leaves). */
export function fallbackTree(mats: Mats, variant: number, lod: 0 | 1): Model {
  const r = mulberry32(1000 + variant * 77);
  const tall = variant === 3 ? 0.65 : 1;
  const trunkH = (3.4 + variant * 0.4) * tall;
  const bark = new MeshBuilder();
  bark.tile = 2;
  bark.setColor(0x5a4636);
  bark.cylinder(
    V(0, 0, 0),
    V(0.05, trunkH + 1.5, 0),
    0.32 * tall,
    0.1,
    lod ? 5 : 9,
  );
  const leaves = new MeshBuilder();
  const n = lod ? 3 : 7;
  const det = lod ? 0 : 1;
  for (let i = 0; i < n; i++) {
    const a = r() * Math.PI * 2;
    const rad = i === 0 ? 0 : 1.2 + r() * 1.2;
    const y = trunkH + 0.4 + (i / n) * 3.2 * tall + r() * 0.6;
    const s = (2.2 + r() * 1.0) * tall;
    leaves.setColor(
      new THREE.Color().setHSL(0.26 + r() * 0.05, 0.45, 0.2 + r() * 0.07),
    );
    blob(
      leaves,
      Math.cos(a) * rad * tall,
      y,
      Math.sin(a) * rad * tall,
      s,
      s * 0.85,
      s,
      det,
      40 + i + variant * 9,
    );
  }
  return {
    parts: [
      { geometry: bark.build(), material: mats.bark },
      { geometry: leaves.build(), material: mats.plain },
    ],
    height: trunkH + 4.5,
    width: 5,
    fallback: true,
  };
}

function fin(b: MeshBuilder, mat: THREE.Material, h: number, w = 1): Model {
  return {
    parts: [{ geometry: b.build(), material: mat }],
    height: h,
    width: w,
    fallback: true,
  };
}

/** Procedural stand-ins for every prop model id. Returns null for unknown ids. */
export function fallbackModel(id: string, mats: Mats): Model | null {
  const r = mulberry32(id.length * 131 + id.charCodeAt(0));
  const b = new MeshBuilder();
  b.tile = 1;
  if (id === "wooden_barrels_01") {
    b.setColor(0x7a5a3c);
    for (const [x, z] of [
      [0, 0],
      [0.75, 0.1],
      [0.35, 0.7],
    ]) {
      b.cylinder(V(x, 0, z), V(x, 0.95, z), 0.36, 0.36, 10);
      for (const y of [0.2, 0.75]) {
        b.setColor(0x2b2b2b);
        b.cylinder(V(x, y, z), V(x, y + 0.04, z), 0.375, 0.375, 10, false);
        b.setColor(0x7a5a3c);
      }
    }
    return fin(b, mats.planks, 0.95, 1.4);
  }
  if (id === "wooden_crate_01") {
    b.setColor(0x8a6c4a);
    b.box(0, 0.3, 0, 0.7, 0.6, 0.7);
    b.setColor(0x5a4630);
    for (const [x, z] of [
      [-0.33, -0.33],
      [0.33, -0.33],
      [0.33, 0.33],
      [-0.33, 0.33],
    ])
      b.box(x, 0.3, z, 0.08, 0.62, 0.08);
    return fin(b, mats.planks, 0.6, 0.75);
  }
  if (id === "wooden_bucket_01") {
    b.setColor(0x7a5a3c);
    b.cylinder(V(0, 0, 0), V(0, 0.34, 0), 0.17, 0.22, 10);
    return fin(b, mats.planks, 0.34, 0.45);
  }
  if (id === "wicker_basket_01") {
    b.setColor(0x9a7a42);
    b.cylinder(V(0, 0, 0), V(0, 0.36, 0), 0.22, 0.3, 10);
    return fin(b, mats.plain, 0.36, 0.6);
  }
  if (id === "wooden_picnic_table") {
    b.setColor(0x7b6248);
    b.box(0, 0.76, 0, 1.9, 0.06, 0.8);
    b.box(0, 0.44, -0.7, 1.9, 0.05, 0.28);
    b.box(0, 0.44, 0.7, 1.9, 0.05, 0.28);
    for (const x of [-0.7, 0.7]) {
      b.beam(V(x, 0, -0.6), V(x * 0.8, 0.76, -0.12), 0.07, 0.07);
      b.beam(V(x, 0, 0.6), V(x * 0.8, 0.76, 0.12), 0.07, 0.07);
    }
    return fin(b, mats.planks, 0.82, 2);
  }
  if (id === "stone_fire_pit") {
    b.setColor(0x7d7a72);
    const n = 12;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      b.setColor(new THREE.Color(0x7d7a72).multiplyScalar(0.8 + r() * 0.4));
      b.box(Math.cos(a) * 0.62, 0.14, Math.sin(a) * 0.62, 0.34, 0.28, 0.3, -a);
    }
    b.setColor(0x1e1a17);
    b.cylinder(V(0, 0, 0), V(0, 0.08, 0), 0.55, 0.55, 10);
    b.setColor(0x4a3524);
    b.beam(V(-0.3, 0.14, -0.2), V(0.3, 0.2, 0.25), 0.1, 0.1);
    b.beam(V(0.3, 0.14, -0.2), V(-0.25, 0.2, 0.3), 0.1, 0.1);
    return fin(b, mats.stone, 0.3, 1.4);
  }
  if (id === "tree_stump_01") {
    b.setColor(0x6a5545);
    b.cylinder(V(0, 0, 0), V(0, 0.5, 0), 0.34, 0.27, 9);
    b.setColor(0xb09a74);
    return fin(b, mats.bark, 0.5, 0.7);
  }
  if (id === "dead_tree_trunk") {
    b.setColor(0x6d6355);
    b.cylinder(V(0, 0, 0), V(0.1, 3.8, 0), 0.28, 0.12, 8);
    b.beam(V(0.05, 2.5, 0), V(1.0, 3.4, 0.2), 0.08, 0.08);
    b.beam(V(0.08, 3.0, 0), V(-0.7, 3.7, -0.2), 0.07, 0.07);
    return fin(b, mats.bark, 3.9, 1.5);
  }
  if (id === "wooden_lantern_01" || id === "Lantern_01") {
    b.setColor(0x2f2a26);
    b.box(0, 0.02, 0, 0.16, 0.04, 0.16);
    b.box(0, 0.4, 0, 0.18, 0.04, 0.18);
    for (const [x, z] of [
      [-0.07, -0.07],
      [0.07, -0.07],
      [0.07, 0.07],
      [-0.07, 0.07],
    ])
      b.box(x, 0.21, z, 0.02, 0.38, 0.02);
    b.setColor(0xffd9a0);
    b.box(0, 0.2, 0, 0.1, 0.2, 0.1);
    return fin(b, mats.plain, 0.42, 0.2);
  }
  if (id === "hatchet") {
    b.setColor(0x6a4a2c);
    b.beam(V(0, 0, 0), V(0, 0.38, 0), 0.035, 0.035);
    b.setColor(0x8a8d90);
    b.box(0.06, 0.34, 0, 0.14, 0.1, 0.02);
    return fin(b, mats.plain, 0.4, 0.2);
  }
  if (id === "boulder_01" || id === "rock_moss_set_01" || id === "stone_01") {
    const sets: Array<[number, number, number, number]> =
      id === "boulder_01"
        ? [[0, 0.55, 0, 1.0]]
        : id === "stone_01"
          ? [[0, 0.22, 0, 0.35]]
          : [
              [0, 0.3, 0, 0.5],
              [0.7, 0.2, 0.3, 0.32],
              [-0.5, 0.18, 0.5, 0.28],
            ];
    for (const [x, y, z, s] of sets) {
      b.setColor(new THREE.Color(0x8a867c).multiplyScalar(0.8 + r() * 0.3));
      blob(b, x, y, z, s * 1.2, s * 0.85, s, 1, 7 + Math.floor(s * 10));
    }
    return fin(
      b,
      mats.stone,
      id === "boulder_01" ? 1.3 : 0.6,
      id === "boulder_01" ? 2 : 1.5,
    );
  }
  if (id.startsWith("shrub_")) {
    const k = parseInt(id.slice(-2), 10);
    for (let i = 0; i < 4; i++) {
      b.setColor(
        new THREE.Color().setHSL(0.25 + r() * 0.06, 0.5, 0.18 + r() * 0.08),
      );
      const s = 0.45 + r() * 0.3;
      blob(
        b,
        (r() - 0.5) * 0.8,
        s * 0.8,
        (r() - 0.5) * 0.8,
        s,
        s * 0.9,
        s,
        1,
        90 + i + k * 5,
      );
    }
    return fin(b, mats.plain, 1.1, 1.4);
  }
  return null;
}
