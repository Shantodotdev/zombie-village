import * as THREE from "three";
import type { GameContext } from "../../core/types";
import { HOUSES, type HouseSpot } from "../layout";
import { MeshBuilder, mulberry32, toMesh, type Mats, type Rng } from "./util";

export interface LanternSpot {
  x: number;
  y: number;
  z: number;
}

export interface HouseOut {
  lanterns: LanternSpot[];
  /** Mesh group containing all merged house meshes. */
  group: THREE.Group;
}

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

const KEYS = [
  "plaster",
  "plasterStone",
  "stone",
  "timber",
  "roofTile",
  "thatch",
  "planks",
  "plankDirt",
  "door",
  "shutter",
  "glass0",
  "glass1",
  "glass2",
  "glassDark",
] as const;
type Key = (typeof KEYS)[number];

const TILE: Record<Key, number> = {
  plaster: 2.4,
  plasterStone: 2.4,
  stone: 1.8,
  timber: 1.6,
  roofTile: 2.0,
  thatch: 2.6,
  planks: 2.2,
  plankDirt: 2.2,
  door: 1.4,
  shutter: 1.2,
  glass0: 1,
  glass1: 1,
  glass2: 1,
  glassDark: 1,
};

const PLASTER_TINTS = [0xece4d4, 0xe3d9c3, 0xdccfb5, 0xefe6d6, 0xd8d2c6];

type Builders = Record<Key, MeshBuilder>;

function faceMat(rotY: number, off: number): THREE.Matrix4 {
  return new THREE.Matrix4()
    .makeRotationY(rotY)
    .multiply(new THREE.Matrix4().makeTranslation(0, 0, off));
}

interface HouseCtx {
  B: Builders;
  rng: Rng;
  idx: number;
  lanterns: LanternSpot[];
  toWorld: THREE.Matrix4;
  all: MeshBuilder[];
}

function pushAll(c: HouseCtx, m: THREE.Matrix4): void {
  for (const b of c.all) b.push(m);
}
function popAll(c: HouseCtx): void {
  for (const b of c.all) b.pop();
}

function addLantern(c: HouseCtx, x: number, y: number, z: number): void {
  const p = V(x, y, z).applyMatrix4(c.toWorld);
  c.lanterns.push({ x: p.x, y: p.y, z: p.z });
}

/** Shuttered window with glass, in face-local coordinates (z=0 on wall, +z out). */
function windowAt(
  c: HouseCtx,
  face: THREE.Matrix4,
  cx: number,
  cy: number,
  lit: boolean,
  w = 0.9,
  h = 1.1,
): void {
  const { B } = c;
  pushAll(c, face);
  const glassKey: Key = lit
    ? (`glass${(c.idx + Math.floor(cx * 3) + 30) % 3}` as Key)
    : "glassDark";
  B.timber.setColor(0x3e2e20);
  const t = B.timber;
  t.box(cx, cy + h / 2 + 0.05, 0.05, w + 0.24, 0.1, 0.12);
  t.box(cx, cy - h / 2 - 0.05, 0.08, w + 0.34, 0.09, 0.2);
  t.box(cx - w / 2 - 0.05, cy, 0.05, 0.1, h, 0.12);
  t.box(cx + w / 2 + 0.05, cy, 0.05, 0.1, h, 0.12);
  t.box(cx, cy, 0.03, 0.04, h, 0.04);
  t.box(cx, cy + h * 0.1, 0.03, w, 0.04, 0.04);
  const g = B[glassKey];
  g.quad(
    V(cx - w / 2, cy - h / 2, 0.02),
    V(cx + w / 2, cy - h / 2, 0.02),
    V(cx + w / 2, cy + h / 2, 0.02),
    V(cx - w / 2, cy + h / 2, 0.02),
  );
  // shutters (open, flat against the wall)
  const sh = B.shutter;
  const swing = 0.15 + c.rng() * 0.25;
  for (const s of [-1, 1]) {
    sh.setColor(
      new THREE.Color().setHSL(
        0.3 + c.rng() * 0.08,
        0.25,
        0.22 + c.rng() * 0.08,
      ),
    );
    sh.push(
      new THREE.Matrix4()
        .makeTranslation(cx + s * (w / 2 + 0.06), cy, 0.06)
        .multiply(new THREE.Matrix4().makeRotationY(s * swing)),
    );
    sh.box(s * 0.24, 0, 0.0, 0.46, h + 0.14, 0.045);
    sh.pop();
  }
  popAll(c);
}

function addTimberFrame(
  c: HouseCtx,
  face: THREE.Matrix4,
  L: number,
  yb: number,
  yt: number,
  gaps: number[],
): void {
  const t = c.B.timber;
  t.setColor(0x3b2c1f);
  t.push(face);
  const xs = [-L / 2 + 0.06, L / 2 - 0.06, ...gaps];
  for (const x of xs) t.box(x, (yb + yt) / 2, 0.035, 0.16, yt - yb, 0.09);
  t.box(0, yb + 0.1, 0.035, L, 0.18, 0.09);
  t.box(0, yt - 0.1, 0.035, L, 0.2, 0.09);
  // diagonal braces between posts at the ends
  const s = [-L / 2 + 0.06, ...gaps.slice(0, 1)];
  if (s.length === 2) {
    t.beam(V(s[0], yb + 0.1, 0.04), V(s[1], yt - 0.1, 0.04), 0.1, 0.07);
  }
  t.pop();
}

function gableRoof(
  c: HouseCtx,
  key: "roofTile" | "thatch" | "plankDirt",
  hw: number,
  hd: number,
  yt: number,
  pitch: number,
  ov: number,
  gov: number,
  thick: number,
  round: boolean,
): number {
  const b = c.B[key];
  const tn = Math.tan(pitch);
  const gh = hd * tn;
  const yR = yt + gh;
  const X = hw + gov;
  const Z = hd + ov;
  const yE = yt - ov * tn;
  for (const s of [1, -1]) {
    const p0 = V(-X, yE, s * Z);
    const p1 = V(X, yE, s * Z);
    const p2 = V(X, yR, 0);
    const p3 = V(-X, yR, 0);
    const n = b.slab(p0, p1, p2, p3, thick);
    if (round) {
      const off = n.clone().multiplyScalar(-thick * 0.5);
      const r = thick * 0.62;
      b.cylinder(p0.clone().add(off), p1.clone().add(off), r, r, 8, true);
      for (const sx of [-1, 1]) {
        b.cylinder(
          V(sx * X, yE, s * Z).add(off),
          V(sx * X, yR, 0).add(off),
          r * 0.9,
          r * 0.9,
          8,
          true,
        );
      }
    }
  }
  // ridge
  if (round) {
    b.cylinder(
      V(-X - 0.05, yR + 0.04, 0),
      V(X + 0.05, yR + 0.04, 0),
      0.34,
      0.34,
      9,
      true,
    );
  } else {
    b.beam(V(-X - 0.03, yR + 0.04, 0), V(X + 0.03, yR + 0.04, 0), 0.34, 0.16);
  }
  return yR;
}

function wallBox(
  b: MeshBuilder,
  hw: number,
  hd: number,
  yb: number,
  yt: number,
  gh: number,
): void {
  const ref = V(0, (yb + yt) / 2, 0);
  b.quad(V(-hw, yb, hd), V(hw, yb, hd), V(hw, yt, hd), V(-hw, yt, hd), ref);
  b.quad(V(-hw, yb, -hd), V(hw, yb, -hd), V(hw, yt, -hd), V(-hw, yt, -hd), ref);
  b.quad(V(hw, yb, -hd), V(hw, yb, hd), V(hw, yt, hd), V(hw, yt, -hd), ref);
  b.quad(V(-hw, yb, -hd), V(-hw, yb, hd), V(-hw, yt, hd), V(-hw, yt, -hd), ref);
  for (const s of [-1, 1])
    b.tri(V(s * hw, yt, hd), V(s * hw, yt, -hd), V(s * hw, yt + gh, 0), ref);
}

function buildCottage(
  c: HouseCtx,
  h: HouseSpot,
  minGround: number,
): { tall: number } {
  const { B, rng, idx } = c;
  const thatched = h.style === "thatched";
  const hw = h.w / 2;
  const hd = h.d / 2;
  const yb = 0.45;
  const H = thatched ? 2.45 : 2.7;
  const yt = yb + H;
  const wallKey: Key = thatched || idx % 2 === 0 ? "plaster" : "plasterStone";
  const wall = B[wallKey];

  // stone plinth reaching below the lowest ground corner
  const bot = Math.min(-0.2, minGround - 0.5);
  B.stone.setColor(0x9a968a, 0.12, rng);
  B.stone.box(0, (yb + bot) / 2, 0, h.w + 0.28, yb - bot, h.d + 0.28);

  wall.setColor(PLASTER_TINTS[(idx * 3 + 1) % PLASTER_TINTS.length]);
  const pitch = thatched ? 0.88 : 0.68;
  const gh = hd * Math.tan(pitch);
  wallBox(wall, hw, hd, yb, yt, gh);

  const roofKey = thatched ? "thatch" : "roofTile";
  B[roofKey].setColor(
    thatched
      ? 0xe0cf9c
      : new THREE.Color(0xffffff).multiplyScalar(0.8 + rng() * 0.25),
  );
  const yR = gableRoof(
    c,
    roofKey,
    hw,
    hd,
    yt,
    pitch,
    thatched ? 0.55 : 0.45,
    thatched ? 0.55 : 0.4,
    thatched ? 0.42 : 0.1,
    thatched,
  );

  // chimney on the left gable
  B.stone.setColor(0x8c8579, 0.1, rng);
  B.stone.box(
    -hw - 0.12,
    (yR + 1.0 + bot) / 2,
    0.1,
    0.85,
    yR + 1.0 - bot,
    1.05,
  );
  B.stone.setColor(0x6a655c);
  B.stone.box(-hw - 0.12, yR + 1.0, 0.1, 1.0, 0.14, 1.2);
  B.stone.cylinder(
    V(-hw - 0.12, yR + 1.05, 0.1),
    V(-hw - 0.12, yR + 1.45, 0.1),
    0.22,
    0.2,
    8,
  );

  const fronts = faceMat(0, hd);
  const backs = faceMat(Math.PI, hd);
  const rights = faceMat(Math.PI / 2, hw);
  const lefts = faceMat(-Math.PI / 2, hw);

  const dx = h.w * 0.15;
  const timbered = !thatched && rng() < 0.65;
  if (timbered) {
    addTimberFrame(c, fronts, h.w, yb, yt, [-h.w * 0.065, h.w * 0.265]);
    addTimberFrame(c, backs, h.w, yb, yt, [0]);
  }

  // door (front)
  pushAll(c, fronts);
  B.door.setColor(0x8a6a48, 0.15, rng);
  B.door.box(dx, yb + 1.0, 0.045, 1.0, 2.0, 0.07);
  B.timber.setColor(0x33261a);
  B.timber.box(dx - 0.58, yb + 1.1, 0.06, 0.14, 2.2, 0.12);
  B.timber.box(dx + 0.58, yb + 1.1, 0.06, 0.14, 2.2, 0.12);
  B.timber.box(dx, yb + 2.15, 0.06, 1.3, 0.16, 0.12);
  B.timber.box(dx + 0.34, yb + 1.0, 0.1, 0.05, 0.05, 0.05);
  B.stone.setColor(0x8f8b80, 0.1, rng);
  B.stone.box(dx, 0.18, 0.55, 1.5, 0.36, 0.9);
  // lantern bracket by the door
  B.timber.setColor(0x2c2824);
  B.timber.box(dx + 0.95, yb + 2.0, 0.14, 0.05, 0.05, 0.28);
  popAll(c);
  addLantern(c, dx + 0.95, yb + 1.78, 0.28 + hd);

  // windows
  windowAt(c, fronts, -h.w * 0.28, yb + 1.25, rng() < 0.85);
  windowAt(c, fronts, h.w * 0.38, yb + 1.25, rng() < 0.85);
  windowAt(c, backs, -h.w * 0.25, yb + 1.25, rng() < 0.7);
  windowAt(c, backs, h.w * 0.25, yb + 1.25, rng() < 0.7);
  windowAt(c, rights, 0, yb + 1.25, rng() < 0.8);

  // porch on some cottages
  if (!thatched && idx % 2 === 0) {
    pushAll(c, fronts);
    const T = B.timber;
    T.setColor(0x3e2e20);
    const pd = 1.6;
    const y1 = yb + 2.65;
    for (const s of [-1, 1])
      T.box(
        dx + s * 1.35,
        (y1 - 0.1) / 2 + 0.05,
        pd - 0.1,
        0.13,
        y1 - 0.3,
        0.13,
      );
    T.box(dx, y1 - 0.05, pd - 0.1, 2.9, 0.14, 0.14);
    B.roofTile.setColor(new THREE.Color(0xffffff).multiplyScalar(0.75));
    B.roofTile.slab(
      V(dx - 1.6, y1 + 0.5, 0),
      V(dx + 1.6, y1 + 0.5, 0),
      V(dx + 1.65, y1 - 0.1, pd + 0.2),
      V(dx - 1.65, y1 - 0.1, pd + 0.2),
      0.1,
    );
    // bench
    B.plankDirt.setColor(0x80684c);
    B.plankDirt.box(-h.w * 0.28, yb + 0.5, 0.42, 1.6, 0.06, 0.38);
    B.plankDirt.box(-h.w * 0.28 - 0.65, yb + 0.25, 0.42, 0.07, 0.5, 0.34);
    B.plankDirt.box(-h.w * 0.28 + 0.65, yb + 0.25, 0.42, 0.07, 0.5, 0.34);
    popAll(c);
  }
  return { tall: yR };
}

function buildShed(c: HouseCtx, h: HouseSpot, minGround: number): void {
  const { B, rng } = c;
  const hw = h.w / 2;
  const hd = h.d / 2;
  const yb = 0.3;
  const yt = yb + 2.3;
  const bot = Math.min(-0.2, minGround - 0.4);
  B.stone.setColor(0x857f73, 0.1, rng);
  B.stone.box(0, (yb + bot) / 2, 0, h.w + 0.1, yb - bot, h.d + 0.1);
  B.plankDirt.setColor(0xa89880, 0.08, rng);
  const pitch = 0.42;
  const gh = hd * Math.tan(pitch);
  wallBox(B.plankDirt, hw, hd, yb, yt, gh);
  B.plankDirt.setColor(0x6a5a4a);
  gableRoof(c, "plankDirt", hw, hd, yt, pitch, 0.35, 0.3, 0.1, false);
  const fronts = faceMat(0, hd);
  pushAll(c, fronts);
  B.door.setColor(0x7a5d40);
  B.door.box(0.7, yb + 1.0, 0.05, 1.1, 2.0, 0.07);
  B.timber.setColor(0x33261a);
  B.timber.box(0.7, yb + 2.06, 0.06, 1.3, 0.14, 0.1);
  B.timber.box(0.1, yb + 1.1, 0.06, 0.12, 2.2, 0.1);
  B.timber.box(1.3, yb + 1.1, 0.06, 0.12, 2.2, 0.1);
  B.timber.setColor(0x2c2824);
  B.timber.box(1.75, yb + 2.0, 0.14, 0.05, 0.05, 0.28);
  popAll(c);
  addLantern(c, 1.75, yb + 1.78, hd + 0.28);
  windowAt(c, fronts, -1.6, yb + 1.3, false, 0.7, 0.8);
  windowAt(c, faceMat(Math.PI / 2, hw), 0, yb + 1.3, false, 0.7, 0.8);
}

function buildBarn(c: HouseCtx, h: HouseSpot, minGround: number): void {
  const { B, rng } = c;
  const hw = h.w / 2;
  const hd = h.d / 2;
  const yb = 0.4;
  const H = 4.3;
  const yt = yb + H;
  const bot = Math.min(-0.2, minGround - 0.6);
  B.stone.setColor(0x7f796d, 0.1, rng);
  B.stone.box(0, (yb + bot) / 2, 0, h.w + 0.2, yb - bot, h.d + 0.2);
  const pitch = 0.5;
  const gh = hd * Math.tan(pitch);
  B.plankDirt.setColor(0xb09c84, 0.06, rng);
  wallBox(B.plankDirt, hw, hd, yb, yt, gh);
  B.roofTile.setColor(new THREE.Color(0x6a5a52));
  gableRoof(c, "roofTile", hw, hd, yt, pitch, 0.7, 0.55, 0.14, false);

  const fronts = faceMat(0, hd);
  const backs = faceMat(Math.PI, hd);
  const rights = faceMat(Math.PI / 2, hw);
  const lefts = faceMat(-Math.PI / 2, hw);
  // battens + corner posts
  for (const [f, L] of [
    [fronts, h.w],
    [backs, h.w],
  ] as const) {
    pushAll(c, f);
    B.timber.setColor(0x4a3a2c);
    for (let x = -hw + 0.05; x <= hw; x += 1.6)
      B.timber.box(x, (yb + yt) / 2, 0.03, 0.14, H, 0.06);
    B.timber.box(0, yb + 0.12, 0.04, L, 0.22, 0.09);
    B.timber.box(0, yt - 0.12, 0.04, L, 0.24, 0.09);
    popAll(c);
  }
  for (const f of [rights, lefts]) {
    pushAll(c, f);
    B.timber.setColor(0x4a3a2c);
    B.timber.box(0, yb + 0.12, 0.04, h.d, 0.22, 0.09);
    B.timber.box(0, yt - 0.12, 0.04, h.d, 0.24, 0.09);
    popAll(c);
  }
  // big double doors on the front
  pushAll(c, fronts);
  const dw = 2.0;
  const dh = 3.6;
  B.door.setColor(0x8a7054, 0.1, rng);
  for (const s of [-1, 1]) {
    B.door.box(s * (dw / 2 + 0.02), yb + dh / 2, 0.07, dw, dh, 0.1);
    B.timber.setColor(0x3a2b1e);
    B.timber.beam(
      V(s * (dw + 0.02), yb + 0.2, 0.15),
      V(s * 0.04, yb + dh - 0.2, 0.15),
      0.13,
      0.07,
    );
    B.timber.beam(
      V(s * 0.04, yb + 0.2, 0.15),
      V(s * (dw + 0.02), yb + dh - 0.2, 0.15),
      0.13,
      0.07,
    );
    B.timber.box(s * (dw / 2), yb + 0.25, 0.14, dw, 0.14, 0.06);
    B.timber.box(s * (dw / 2), yb + dh - 0.25, 0.14, dw, 0.14, 0.06);
  }
  B.timber.setColor(0x33261a);
  B.timber.box(0, yb + dh + 0.12, 0.1, 2 * dw + 0.5, 0.25, 0.16);
  B.timber.box(-dw - 0.13, yb + dh / 2, 0.1, 0.26, dh, 0.16);
  B.timber.box(dw + 0.13, yb + dh / 2, 0.1, 0.26, dh, 0.16);
  // hay loft hatch
  B.glassDark.quad(
    V(-0.7, yb + 4.0, 0.03),
    V(0.7, yb + 4.0, 0.03),
    V(0.7, yb + 3.1 + 0.2, 0.03),
    V(-0.7, yb + 3.3, 0.03),
  );
  popAll(c);
  for (const f of [rights, lefts]) {
    pushAll(c, f);
    B.glassDark.quad(
      V(-0.5, yt + 0.9, 0.03),
      V(0.5, yt + 0.9, 0.03),
      V(0.5, yt + 2.0, 0.03),
      V(-0.5, yt + 2.0, 0.03),
    );
    popAll(c);
  }
  for (const s of [-1, 1]) {
    B.timber.setColor(0x2c2824);
    pushAll(c, fronts);
    B.timber.box(s * (2 * dw + 0.85), yb + 2.5, 0.14, 0.05, 0.05, 0.28);
    popAll(c);
    addLantern(c, s * (2 * dw + 0.85), yb + 2.28, hd + 0.28);
  }
}

export async function buildHouses(
  ctx: GameContext,
  mats: Mats,
): Promise<HouseOut> {
  const group = new THREE.Group();
  group.name = "houses";
  const lanterns: LanternSpot[] = [];
  const B = {} as Builders;
  for (const k of KEYS) {
    B[k] = new MeshBuilder();
    B[k].tile = TILE[k];
  }
  const all = KEYS.map((k) => B[k]);
  const hayBales: Array<{ x: number; y: number; z: number; rot: number }> = [];

  HOUSES.forEach((h, idx) => {
    const rng = mulberry32(5000 + idx * 31);
    const y0 = ctx.terrain.heightAt(h.x, h.z);
    const toWorld = new THREE.Matrix4()
      .makeTranslation(h.x, y0, h.z)
      .multiply(new THREE.Matrix4().makeRotationY(h.rot));
    for (const b of all) b.reset(toWorld);
    // lowest ground under the footprint (local frame, relative to y0)
    let minG = 0;
    const cs = Math.cos(h.rot);
    const sn = Math.sin(h.rot);
    for (const [lx, lz] of [
      [-h.w / 2, -h.d / 2],
      [h.w / 2, -h.d / 2],
      [h.w / 2, h.d / 2],
      [-h.w / 2, h.d / 2],
    ]) {
      const gx = h.x + lx * cs + lz * sn;
      const gz = h.z - lx * sn + lz * cs;
      minG = Math.min(minG, ctx.terrain.heightAt(gx, gz) - y0);
    }
    const hc: HouseCtx = { B, rng, idx, lanterns, toWorld, all };
    if (h.style === "shed") buildShed(hc, h, minG);
    else if (h.style === "barn") {
      buildBarn(hc, h, minG);
      // hay bales stacked beside the barn and a few loose ones
      const loc: Array<[number, number, number, number]> = [
        [-h.w / 2 + 1.4, 0, h.d / 2 + 1.3, 0],
        [-h.w / 2 + 2.6, 0, h.d / 2 + 1.3, 0.1],
        [-h.w / 2 + 3.8, 0, h.d / 2 + 1.3, -0.05],
        [-h.w / 2 + 2.0, 0.85, h.d / 2 + 1.3, 0.05],
        [-h.w / 2 + 3.2, 0.85, h.d / 2 + 1.3, 0.0],
        [-h.w / 2 + 2.6, 1.7, h.d / 2 + 1.3, 0.08],
        [h.w / 2 - 1.5, 0, h.d / 2 + 1.5, 1.2],
        [h.w / 2 - 3.0, 0, h.d / 2 + 2.6, 0.4],
        [-h.w / 2 - 1.4, 0, 0.5, 1.6],
        [-h.w / 2 - 1.3, 0, -1.0, 1.5],
        [-h.w / 2 - 1.4, 0.85, -0.2, 1.55],
      ];
      for (const [lx, ly, lz, lr] of loc) {
        const gx = h.x + lx * cs + lz * sn;
        const gz = h.z - lx * sn + lz * cs;
        const gy = ctx.terrain.heightAt(gx, gz);
        hayBales.push({ x: gx, y: gy + ly + 0.43, z: gz, rot: h.rot + lr });
        if (ly === 0) ctx.collision.addCircle(gx, gz, 0.75);
      }
    } else buildCottage(hc, h, minG);
    ctx.collision.addBox(h.x, h.z, h.w / 2 + 0.15, h.d / 2 + 0.15, h.rot);
  });

  for (const k of KEYS) {
    const mat: THREE.Material = k.startsWith("glass")
      ? k === "glassDark"
        ? mats.glassDark
        : mats.glass[Number(k.slice(5))]
      : (mats[k as keyof Mats] as THREE.Material);
    const isGlass = k.startsWith("glass");
    const mesh = toMesh(B[k], mat, { cast: !isGlass, receive: !isGlass });
    if (!mesh) continue;
    mesh.name = "house_" + k;
    group.add(mesh);
    if (!isGlass) ctx.solidMeshes.push(mesh);
  }

  if (hayBales.length) {
    const strawMat = mats.thatch.clone();
    strawMat.vertexColors = false;
    strawMat.color.setRGB(2.9, 2.3, 1.05);
    const geo = new THREE.CylinderGeometry(0.43, 0.43, 1.2, 14, 1);
    geo.rotateZ(Math.PI / 2);
    const im = new THREE.InstancedMesh(geo, strawMat, hayBales.length);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const rr = mulberry32(77);
    hayBales.forEach((b, i) => {
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), b.rot);
      const s = 0.95 + rr() * 0.1;
      m.compose(V(b.x, b.y, b.z), q, V(s, s, s));
      im.setMatrixAt(i, m);
    });
    im.castShadow = true;
    im.receiveShadow = true;
    im.name = "hay_bales";
    im.computeBoundingSphere();
    group.add(im);
    ctx.solidMeshes.push(im);
  }

  ctx.scene.add(group);
  return { lanterns, group };
}
