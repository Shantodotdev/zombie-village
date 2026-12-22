import * as THREE from "three";
import type { GameContext } from "../../core/types";
import { HOUSES, type HouseSpot } from "../layout";
import { doorSpecs } from "./doors";
import { houseMats } from "./houseMats";
import { HouseMesh, noise3, V } from "./houseMesh";
import {
  boardWall,
  chimney,
  doorUnit,
  type DoorBuild,
  face,
  IRON,
  ivy,
  KEYS,
  OAK,
  pick,
  plinth,
  rr,
  smooth,
  timberFrame,
  wallShell,
  windowUnit,
  within,
  type Builders,
  type HouseCtx,
  type Opening,
} from "./houseParts";
import {
  boardedRoof,
  porch,
  thatchedRoof,
  tiledRoof,
  type TileOpts,
} from "./houseRoofs";
import { mulberry32, type Mats, type Rng } from "./util";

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

interface Ctx extends HouseCtx {
  lanterns: LanternSpot[];
  toWorld: THREE.Matrix4;
}

function addLantern(c: Ctx, x: number, y: number, z: number): void {
  const p = V(x, y, z).applyMatrix4(c.toWorld);
  c.lanterns.push({ x: p.x, y: p.y, z: p.z });
}

/** Wrought iron arm the lantern hangs from; current frame: z = 0 on the wall. */
function bracket(c: Ctx, x: number, y: number): void {
  const t = c.B.timber;
  t.ax = [2, 0, 1];
  t.tint(IRON);
  t.bar(x, y - 0.06, 0.012, 0.045, 0.3, 0.014, { chamfer: 0.003 });
  t.bar(x, y, 0.15, 0.02, 0.022, 0.3, { chamfer: 0.004 });
  t.tube(
    [
      V(x, y - 0.17, 0.02),
      V(x, y - 0.14, 0.1),
      V(x, y - 0.06, 0.17),
      V(x, y, 0.2),
    ],
    [0.007, 0.007, 0.007, 0.007],
    5,
    false,
  );
  t.ax = [2, 0, 0];
}

/** How each cottage was built and how it aged. Index = position in HOUSES. */
interface Look {
  wall: number;
  door: number;
  shutters: number;
  timbered: boolean;
  tiles: readonly number[];
  pots: number;
  ivy?: "gable" | "front";
}
const RED = [0x9c5a3c, 0x8a4a32, 0xa9684a, 0x7a4534, 0xb0755a, 0x94553c];
const BROWN = [0x7f4b36, 0x6f4433, 0x8c5a42, 0x684539, 0x9a674c, 0x5d4238];
const LOOKS: Record<number, Look> = {
  0: {
    wall: 0xc6baa0,
    door: 0x575c4a,
    shutters: 0x6d6f5e,
    timbered: true,
    tiles: RED,
    pots: 2,
    ivy: "gable",
  },
  1: {
    wall: 0xc9bea6,
    door: 0x5f4a35,
    shutters: 0x6b7073,
    timbered: false,
    tiles: RED,
    pots: 1,
  },
  2: {
    wall: 0xb99c6e,
    door: 0x5c3a2a,
    shutters: 0x6a4030,
    timbered: true,
    tiles: BROWN,
    pots: 2,
  },
  3: {
    wall: 0xc2b69c,
    door: 0x5a6060,
    shutters: 0x74493c,
    timbered: false,
    tiles: RED,
    pots: 1,
    ivy: "front",
  },
  4: {
    wall: 0xc4baa2,
    door: 0x6a5238,
    shutters: 0x5a6350,
    timbered: false,
    tiles: RED,
    pots: 2,
  },
};

function buildCottage(c: Ctx, h: HouseSpot, minGround: number): void {
  const { rng, idx } = c;
  const look = LOOKS[idx] ?? LOOKS[4];
  const thatched = h.style === "thatched";
  const hw = h.w / 2;
  const hd = h.d / 2;
  const yb = 0.45;
  const yt = yb + (thatched ? 2.45 : 2.7);
  const bot = Math.min(-0.2, minGround - 0.15);
  const pitch = thatched ? 0.88 : 0.68;
  const gh = hd * Math.tan(pitch);
  const T = 0.36;
  const dx = h.w * 0.15;
  const lift = (s: number, x: number) =>
    thatched && s > 0 ? 0.34 * (1 - smooth(0.35, 1.5, Math.abs(x - dx))) : 0;

  const ww = thatched ? 0.84 : 0.95;
  const win = (x: number, w = ww, hh = 1.1): Opening => ({
    x,
    y: yb + 1.25 - hh / 2,
    w,
    h: hh,
  });
  const door: Opening = { x: dx, y: yb, w: 1.12, h: 2.1 };
  const fw = [win(-h.w * 0.28), win(h.w * 0.38)];
  const bw = [win(-h.w * 0.25), win(h.w * 0.25)];
  const gw = [win(0)];
  const gable = (x: number) => yt + gh * (1 - Math.abs(x) / hd);

  plinth(c, hw, hd, yb, bot, 0.12);
  wallShell(c, {
    hw,
    hd,
    yb,
    yt,
    top: (s, x) => (s % 2 ? gable(x) : yt + lift(s === 0 ? 1 : -1, x)),
    openings: [[door, ...fw], gw, bw, []],
    amp: look.timbered ? 0.012 : 0.04,
    round: thatched ? 0.13 : 0.07,
    reveal: 0.19,
    color: look.wall,
  });

  const roof = {
    hw,
    hd,
    yt,
    pitch,
    ov: thatched ? 0.42 : 0.45,
    gov: thatched ? 0.45 : 0.38,
    sag: thatched ? 0.16 : 0.13,
  };
  const tiles: TileOpts = {
    width: 0.235,
    expose: 0.31,
    tones: look.tiles,
    jitter: 1,
    missing: 0.002,
  };
  const yR = thatched
    ? thatchedRoof(c, roof, T, lift)
    : tiledRoof(c, roof, tiles);
  const yApex = yt + gh;
  chimney(
    c,
    -hw - 0.12,
    0.1,
    0.85,
    1.05,
    bot,
    yApex + (thatched ? 1.2 : 1.0),
    yApex - 1.0,
    look.pots,
  );

  const sides = [
    face(0, hd),
    face(Math.PI / 2, hw),
    face(Math.PI, hd),
    face(-Math.PI / 2, hw),
  ];
  if (look.timbered) {
    const sill = yb + 0.62;
    const X = hw - 0.1;
    within(c, sides[0], () => {
      const p = [-h.w * 0.13, dx - 0.65, dx + 0.65];
      timberFrame(c, {
        L: h.w,
        yb,
        yt,
        posts: p,
        skip: [[dx - 0.6, dx + 0.6]],
        rail: sill,
        braces: [
          [p[0] + 0.06, sill, p[1] - 0.06, yt - 0.18],
          [-X + 0.05, sill - 0.02, -X + 0.62, yb + 0.16],
          [p[0] - 0.05, sill - 0.02, p[0] - 0.62, yb + 0.16],
          [X - 0.05, sill - 0.02, X - 0.6, yb + 0.16],
        ],
      });
    });
    within(c, sides[2], () => {
      timberFrame(c, {
        L: h.w,
        yb,
        yt,
        posts: [-0.42, 0.42],
        skip: [],
        rail: sill,
        braces: [
          [-0.38, sill, 0.38, yt - 0.18],
          [-X + 0.05, sill - 0.02, -X + 0.7, yb + 0.16],
          [X - 0.05, sill - 0.02, X - 0.7, yb + 0.16],
        ],
      });
    });
    for (const s of [1, 3])
      within(c, sides[s], () => {
        const p = 1.32;
        const Z = hd - 0.1;
        timberFrame(c, {
          L: h.d,
          yb,
          yt,
          posts: [-p, p],
          skip: [],
          rail: sill,
          gable: gh,
          braces: [
            [-Z + 0.05, sill, -p - 0.05, yt - 0.18],
            [Z - 0.05, sill, p + 0.05, yt - 0.18],
          ],
        });
      });
  }

  within(c, sides[0], () => {
    doorUnit(c, door, {
      depth: 0.14,
      color: look.door,
      ground: Math.min(0, minGround),
      lintel: !look.timbered,
    });
    bracket(c, dx + 0.95, yb + 2.0);
  });
  addLantern(c, dx + 0.95, yb + 1.78, 0.28 + hd);

  const wins: [number, Opening[], number][] = [
    [0, fw, 0.9],
    [1, gw, 0.85],
    [2, bw, 0.75],
  ];
  for (const [s, list, p] of wins)
    within(c, sides[s], () => {
      for (const q of list)
        windowUnit(c, q, {
          lit: rng() < p,
          depth: 0.15,
          shutters: look.shutters,
          lintel: !look.timbered,
        });
    });
  // boarded loft hatch in the free gable
  within(c, sides[1], () => {
    const t = c.B.timber;
    const y = yt + gh * (look.timbered ? 0.16 : 0.24);
    const H = 0.62;
    const x0 = look.timbered ? 0.42 : 0;
    for (let k = 0; k < 3; k++) {
      t.tint(look.shutters, 0.2, rng);
      t.ax = [2, 0.6, 0];
      t.bar(x0 + (k - 1) * 0.17, y + H / 2, 0.035, 0.164, H, 0.03, { rng });
    }
    t.tint(OAK, 0.2, rng);
    t.bar(x0, y + H + 0.04, 0.03, 0.72, 0.1, 0.1, { rng });
    t.bar(x0, y - 0.03, 0.04, 0.68, 0.06, 0.13, { rng });
    for (const s of [-1, 1])
      t.bar(x0 + s * 0.3, y + H / 2, 0.03, 0.08, H, 0.08, { rng });
    t.ax = [2, 0, 1];
    for (const q of [0.12, H - 0.12])
      t.bar(x0 - 0.06, y + q, 0.055, 0.4, 0.03, 0.008, { chamfer: 0.002 });
    t.ax = [2, 0, 0];
  });

  if (look.ivy === "gable")
    within(c, sides[1], () =>
      ivy(
        c,
        [hd - 0.5, hd - 1.2, -hd + 0.4],
        yb,
        (x) => gable(x) - 0.1,
        hd,
        [{ ...gw[0], w: 1.95 }],
        1750,
      ),
    );
  else if (look.ivy === "front")
    within(c, sides[0], () =>
      ivy(
        c,
        [-hw + 0.3, -0.35, -0.05],
        yb,
        () => yt - 0.12,
        hw,
        [door, { ...fw[0], w: 1.75 }],
        1600,
        1.1,
      ),
    );

  // porch on some cottages
  if (!thatched && idx % 2 === 0)
    within(c, sides[0], () => {
      porch(c, dx, 1.62, 1.6, yb + 1.99, tiles, Math.min(0, minGround * 0.6));
      // bench
      const t = c.B.timber;
      const x = -h.w * 0.28;
      for (const z of [0.36, 0.53]) {
        t.tint(0x75634d, 0.15, rng);
        t.ax = [0.5, 0.7, 0];
        t.bar(x, yb + 0.03, z, 1.6, 0.045, 0.16, { rng, wob: 0.006 });
      }
      for (const s of [-1, 1]) {
        t.tint(0x65543f, 0.15, rng);
        t.beam(
          V(x + s * 0.62, minGround - 0.2, 0.44),
          V(x + s * 0.6, yb + 0.01, 0.44),
          0.07,
          0.3,
          { rng, foot: 0 },
        );
      }
    });
}

const SHED_WOOD = [0x6b5a48, 0x5d4d3d, 0x7a6a57, 0x544639, 0x847563];
const BARN_WOOD = [0x6d5a45, 0x5f4a38, 0x7c6a54, 0x6a5140, 0x867560, 0x574536];

/** Squared corner posts, sills and wall plates around a boarded building. */
function cornerPosts(
  c: Ctx,
  hw: number,
  hd: number,
  yb: number,
  yt: number,
  w: number,
): void {
  const t = c.B.timber;
  const r = c.rng;
  for (const x of [-1, 1])
    for (const z of [-1, 1]) {
      t.tint(OAK, 0.2, r);
      t.ax = [2, 0.5, 0];
      t.beam(
        V(x * (hw - 0.03), yb - 0.05, z * (hd - 0.03)),
        V(x * (hw - 0.03), yt + 0.02, z * (hd - 0.03)),
        w,
        w,
        {
          rng: r,
          wob: 0.012,
          chamfer: 0.02,
          foot: 0.1,
        },
      );
    }
  for (const s of [0, 1, 2, 3]) {
    const L = s % 2 ? hd : hw;
    within(c, face((s * Math.PI) / 2, s % 2 ? hw : hd), () => {
      t.tint(OAK, 0.15, r);
      t.beam(V(-L, yb + 0.03, 0), V(L, yb + 0.03, 0), 0.17, 0.15, {
        rng: r,
        wob: 0.012,
        chamfer: 0.018,
        foot: 0.1,
      });
    });
  }
}

function buildShed(c: Ctx, h: HouseSpot, minGround: number): void {
  const { rng } = c;
  const hw = h.w / 2;
  const hd = h.d / 2;
  const yb = 0.3;
  const yt = yb + 2.3;
  const bot = Math.min(-0.2, minGround - 0.15);
  const pitch = 0.42;
  const gh = hd * Math.tan(pitch);
  plinth(c, hw, hd, yb, bot, 0.09, 0.18);
  const door: Opening = { x: 0.7, y: yb, w: 1.2, h: 2.08 };
  const w0: Opening = { x: -1.6, y: yb + 0.9, w: 0.74, h: 0.8 };
  const w1: Opening = { x: 0, y: yb + 0.9, w: 0.74, h: 0.8 };
  for (let s = 0; s < 4; s++)
    within(c, face((s * Math.PI) / 2, s % 2 ? hw : hd), () =>
      boardWall(
        c,
        s % 2 ? h.d : h.w,
        yb,
        s % 2 ? (x) => yt + gh * (1 - Math.abs(x) / hd) : () => yt,
        s === 0 ? [door, w0] : s === 1 ? [w1] : [],
        SHED_WOOD,
      ),
    );
  cornerPosts(c, hw, hd, yb, yt, 0.15);
  boardedRoof(
    c,
    { hw, hd, yt, pitch, ov: 0.35, gov: 0.3, sag: 0.12 },
    SHED_WOOD,
  );
  within(c, face(0, hd), () => {
    doorUnit(c, door, {
      depth: 0.0,
      color: 0x6a563f,
      ground: Math.min(0, minGround),
    });
    windowUnit(c, w0, { lit: false, depth: 0.03, casements: 1 });
    bracket(c, 1.75, yb + 2.0);
  });
  addLantern(c, 1.75, yb + 1.78, hd + 0.28);
  within(c, face(Math.PI / 2, hw), () =>
    windowUnit(c, w1, { lit: false, depth: 0.03, casements: 1 }),
  );
}

function buildBarn(c: Ctx, h: HouseSpot, minGround: number): void {
  const { rng: r, B } = c;
  const t = B.timber;
  const hw = h.w / 2;
  const hd = h.d / 2;
  const yb = 0.4;
  const yt = yb + 4.3;
  const bot = Math.min(-0.2, minGround - 0.15);
  const pitch = 0.5;
  const gh = hd * Math.tan(pitch);
  const gable = (x: number) => yt + gh * (1 - Math.abs(x) / hd);
  plinth(c, hw, hd, yb, bot, 0.12, 0.29);

  const dw = 2.0;
  const dh = 3.6;
  const big: Opening = { x: 0, y: yb - 0.1, w: 2 * dw + 0.3, h: dh + 0.3 };
  const loft: Opening = { x: 0, y: yt + 0.45, w: 1.3, h: 1.5 };
  for (let s = 0; s < 4; s++)
    within(c, face((s * Math.PI) / 2, s % 2 ? hw : hd), () =>
      boardWall(
        c,
        s % 2 ? h.d : h.w,
        yb,
        s % 2 ? gable : () => yt,
        s === 0 ? [big] : s % 2 ? [loft] : [],
        BARN_WOOD,
      ),
    );
  cornerPosts(c, hw, hd, yb, yt, 0.24);
  tiledRoof(
    c,
    { hw, hd, yt, pitch, ov: 0.7, gov: 0.55, sag: 0.2 },
    {
      width: 0.3,
      expose: 0.4,
      tones: [0x6f5145, 0x5f463c, 0x7d5e4e, 0x54423b, 0x886652, 0x664a3f],
      jitter: 1.4,
      missing: 0.006,
    },
  );

  // great doors: ledged, cross-braced leaves on long strap hinges
  within(c, face(0, hd), () => {
    for (const s of [-1, 1]) {
      const m = new THREE.Matrix4()
        .makeTranslation(s * (dw + 0.02), yb, 0.05)
        .multiply(new THREE.Matrix4().makeRotationZ(s * 0.004))
        .multiply(
          new THREE.Matrix4().makeRotationY(-s * (s > 0 ? 0.035 : 0.01)),
        );
      within(c, m, () => {
        const nb = 9;
        const w = dw / nb;
        for (let k = 0; k < nb; k++) {
          t.tint(pick(r, BARN_WOOD), 0.2, r).color.multiplyScalar(0.92);
          t.ax = [2, rr(r, 0.3, 0.9), 0];
          t.beam(
            V(-s * w * (k + 0.5), 0.04 + rr(r, 0, 0.05), rr(r, -0.005, 0.005)),
            V(-s * w * (k + 0.5), dh - rr(r, 0, 0.02), rr(r, -0.005, 0.005)),
            w - 0.008,
            0.035,
            { rng: r, chamfer: 0.007, foot: 0.05, seg: 2, wob: 0.003 },
          );
        }
        const zz = 0.035;
        const br = (
          x0: number,
          y0: number,
          x1: number,
          y1: number,
          wd: number,
          dz = 0,
        ) => {
          t.tint(0x5f4d3b, 0.15, r);
          t.ax = [2, 0.6, 0];
          t.beam(V(-s * x0, y0, zz + dz), V(-s * x1, y1, zz + dz), 0.036, wd, {
            rng: r,
            up: V(0, 0, 1)
              .cross(V(-s * (x1 - x0), y1 - y0, 0))
              .normalize(),
            chamfer: 0.008,
            foot: 0.05,
          });
        };
        for (const y of [0.28, dh / 2, dh - 0.28])
          br(0.02, y, dw - 0.02, y, 0.17);
        br(0.1, 0.36, dw - 0.1, dh / 2 - 0.08, 0.13, -0.004);
        br(0.1, dh / 2 + 0.08, dw - 0.1, dh - 0.36, 0.13, -0.004);
        t.ax = [2, 0, 1];
        t.tint(IRON);
        for (const y of [0.28, dh - 0.28]) {
          t.beam(
            V(s * 0.05, y, zz + 0.024),
            V(-s * dw * 0.72, y, zz + 0.024),
            0.012,
            0.075,
            { taper: 0.5, chamfer: 0.003 },
          );
          t.bar(s * 0.02, y, zz + 0.01, 0.06, 0.17, 0.06, { chamfer: 0.012 });
          for (let k = 0; k < 5; k++)
            t.bar(-s * (0.15 + k * 0.28), y, zz + 0.034, 0.026, 0.026, 0.016, {
              chamfer: 0.006,
            });
        }
        t.ax = [2, 0, 0];
      });
    }
    // frame, lintel and a drop bar in iron staples
    t.ax = [2, 0.35, 0];
    t.tint(OAK, 0.1, r);
    for (const s of [-1, 1])
      t.beam(
        V(s * (dw + 0.17), yb - 0.05, 0.03),
        V(s * (dw + 0.17), yb + dh + 0.1, 0.03),
        0.26,
        0.2,
        { rng: r, wob: 0.012, chamfer: 0.02, foot: 0.1 },
      );
    t.beam(
      V(-dw - 0.55, yb + dh + 0.17, 0.05),
      V(dw + 0.55, yb + dh + 0.19, 0.05),
      0.24,
      0.27,
      { rng: r, wob: 0.015, chamfer: 0.025 },
    );
    t.tint(0x67543f, 0.1, r);
    t.beam(V(-0.75, yb + 1.45, 0.16), V(0.8, yb + 1.43, 0.16), 0.07, 0.11, {
      rng: r,
      chamfer: 0.014,
    });
    t.ax = [2, 0, 1];
    for (const s of [-1, 1])
      t.bar(s * 0.5, yb + 1.44, 0.15, 0.05, 0.17, 0.12, { chamfer: 0.008 });
    t.ax = [2, 0, 0];
    // worn threshold stones and a cobbled ramp edge
    for (let k = 0; k < 6; k++) {
      B.stone.tint(pick(r, [0x85796a, 0x756e62, 0x8d8069]), 0.12, r);
      B.stone.ax = [0.3, 0, 0];
      B.stone.block(
        V(
          -1.9 + k * 0.76,
          yb - 0.28 - rr(r, 0, 0.03),
          0.2 + rr(r, -0.02, 0.02),
        ),
        0.74,
        0.5,
        0.46,
        0.04,
        r,
      );
    }
    for (const s of [-1, 1]) bracket(c, s * (2 * dw + 0.85), yb + 2.5);
  });
  for (const s of [-1, 1])
    addLantern(c, s * (2 * dw + 0.85), yb + 2.28, hd + 0.28);

  // loft doors under the gables; the one facing the pasture stands open on the hay
  for (const s of [1, 3])
    within(c, face((s * Math.PI) / 2, hw), () => {
      const open = s === 1;
      const y0 = loft.y;
      const lw = loft.w - 0.16;
      t.ax = [2, 0.4, 0];
      t.tint(OAK, 0.15, r);
      for (const e of [-1, 1])
        t.bar(
          e * (loft.w / 2 - 0.02),
          y0 + loft.h / 2,
          0.03,
          0.12,
          loft.h + 0.05,
          0.15,
          { rng: r },
        );
      t.bar(0, y0 + loft.h + 0.05, 0.035, loft.w + 0.3, 0.15, 0.17, { rng: r });
      t.bar(0, y0 - 0.03, 0.06, loft.w + 0.2, 0.09, 0.24, { rng: r });
      const leaf = (sgn: number, w: number, ang: number) => {
        const m = new THREE.Matrix4()
          .makeTranslation(sgn * (lw / 2 - 0.02), y0 + 0.03, 0.05)
          .multiply(new THREE.Matrix4().makeRotationY(sgn * ang));
        within(c, m, () => {
          const n = 3;
          for (let k = 0; k < n; k++) {
            t.tint(pick(r, BARN_WOOD), 0.2, r);
            t.ax = [2, rr(r, 0.3, 0.9), 0];
            t.bar(
              (-sgn * w * (k + 0.5)) / n,
              loft.h / 2 - 0.03,
              0,
              w / n - 0.008,
              loft.h - 0.1,
              0.03,
              { rng: r },
            );
          }
          t.tint(0x5f4d3b, 0.1, r);
          for (const y of [0.22, loft.h - 0.3])
            t.bar((-sgn * w) / 2, y, 0.03, w * 0.94, 0.11, 0.028, { rng: r });
          t.ax = [2, 0, 1];
          for (const y of [0.22, loft.h - 0.3])
            t.bar(-sgn * w * 0.38, y, 0.048, w * 0.8, 0.04, 0.008, {
              chamfer: 0.002,
            });
          t.ax = [2, 0, 0];
        });
      };
      leaf(-1, lw / 2, open ? 2.6 : 0);
      leaf(1, lw / 2, open ? 2.2 : 0);
      if (open) {
        // hay pushed up against the opening
        const b = B.thatch;
        const at = (i: number, j: number) => {
          const u = i / 10 - 0.5;
          const v = j / 8;
          return V(
            u * lw,
            y0 + 0.02 + v * loft.h * 0.72,
            0.1 -
              0.5 * v * v -
              Math.abs(u) * 0.12 +
              0.05 * noise3(u * 7, v * 5, 3),
          );
        };
        b.tint(0xa88f58);
        b.surface(10, 8, at, {
          out: V(0, 0, 1),
          uv: (i, j) => [i * 0.07, j * 0.07],
          aux: (_i, j) => [0.3, (j / 8) * 0.45, 0.6],
        });
        fuzz(
          b,
          r,
          700,
          (o) => o.copy(at(rr(r, 0, 10), rr(r, 0, 8))),
          V(0, 0, 1),
          0.16,
        );
      }
      // hoist beam, iron eye and rope
      const yh = y0 + loft.h + 0.42;
      t.ax = [2, 0.4, 0];
      t.tint(OAK, 0.1, r);
      t.beam(V(0, yh, -0.1), V(0, yh + 0.02, 1.05), 0.14, 0.17, {
        rng: r,
        wob: 0.01,
        chamfer: 0.018,
      });
      t.beam(V(0, yh - 0.5, 0.0), V(0, yh - 0.08, 0.5), 0.09, 0.1, { rng: r });
      t.ax = [2, 0, 1];
      t.bar(0, yh - 0.12, 0.92, 0.05, 0.12, 0.05, { chamfer: 0.012 });
      t.ax = [2, 0.2, 0];
      t.tint(0x8a7855);
      t.tube(
        [
          V(0, yh - 0.15, 0.92),
          V(0.015, yh - 0.9, 0.93),
          V(-0.01, yh - 1.75, 0.92),
        ],
        [0.014, 0.014, 0.014],
        5,
        true,
      );
      t.ax = [2, 0, 1];
      t.tint(IRON);
      const hook = [0, 1, 2, 3, 4, 5, 6].map((k) => {
        const a = (k / 6) * 4.2;
        return V(
          -0.01 + Math.sin(a) * 0.05,
          yh - 1.83 + Math.cos(a) * 0.05,
          0.92,
        );
      });
      t.tube(
        hook,
        hook.map((_, k) => 0.011 - k * 0.001),
        5,
        false,
      );
      t.ax = [2, 0, 0];
    });
}

/** Loose straws sticking out of hay. */
function fuzz(
  b: HouseMesh,
  r: Rng,
  n: number,
  at: (o: THREE.Vector3) => THREE.Vector3,
  out: THREE.Vector3 | null,
  len: number,
): void {
  const p = V(0, 0, 0);
  const keep = b.ax;
  b.ax = [0, 0, 1];
  for (let i = 0; i < n; i++) {
    at(p);
    const n0 = out ? out.clone() : V(0, p.y, p.z).normalize();
    const d = V(rr(r, -1, 1), rr(r, -1, 1), rr(r, -1, 1))
      .addScaledVector(n0, 0.55)
      .normalize();
    const side = d.clone().cross(n0).normalize();
    b.tint(pick(r, [0xc2a866, 0xa98f52, 0xd0b878, 0x93804f]), 0.2, r);
    b.blade(
      p,
      d.multiplyScalar(rr(r, 0.4, 1) * len),
      side,
      rr(r, 0.004, 0.008),
      n0,
    );
  }
  b.ax = keep;
}

/** Round bale lying along x: rolled ends, sagging, tied twice, shaggy. */
function baleGeometry(): THREE.BufferGeometry {
  const b = new HouseMesh();
  const r = mulberry32(912);
  const R = 0.43;
  const H = 0.6;
  // along the axis: outer end centre -> rim -> barrel -> rim -> centre
  const prof: [number, number][] = [
    [-H + 0.03, 0.01],
    [-H + 0.005, 0.12],
    [-H + 0.015, 0.22],
    [-H, 0.32],
    [-H + 0.03, 0.395],
    [-H + 0.09, 0.425],
    [-0.36, R],
    [-0.31, R - 0.022],
    [-0.26, R],
    [-0.1, R + 0.012],
    [0.1, R + 0.012],
    [0.26, R],
    [0.31, R - 0.022],
    [0.36, R],
    [H - 0.09, 0.425],
    [H - 0.03, 0.395],
    [H, 0.32],
    [H - 0.015, 0.22],
    [H - 0.005, 0.12],
    [H - 0.03, 0.01],
  ];
  const seg = 20;
  const at = (i: number, j: number) => {
    const [x, q] = prof[i];
    const a = (j / seg) * Math.PI * 2;
    const cy = Math.cos(a);
    const cz = Math.sin(a);
    const rad =
      q *
      (1 +
        0.035 * noise3(cy * 2 + 5, cz * 2, x * 3) +
        0.015 * noise3(cy * 6, cz * 6, x * 9));
    return V(
      x + 0.012 * noise3(cy * q * 14, cz * q * 14, 2),
      Math.max(-0.4, cy * rad * (cy < 0 ? 0.97 : 1)),
      cz * rad,
    );
  };
  b.tint(0xa78a54);
  b.surface(prof.length - 1, seg, at, {
    out: V(0, 1, 0),
    refI: 9,
    refJ: 0,
    uv: (i, j) =>
      i < 5 || i > 14
        ? [j * 0.045, prof[i][1] * 1.3]
        : [prof[i][0] * 0.7, (j / seg) * 1.8],
    aux: (i) => [0.3, i === 7 || i === 12 ? 0.35 : 0, 0.55],
  });
  for (const x of [-0.31, 0.31]) {
    b.tint(0x7c6a48);
    b.ax = [0.3, 0, 1];
    const P: THREE.Vector3[] = [];
    for (let k = 0; k <= 18; k++) {
      const a = (k / 18) * Math.PI * 2;
      P.push(
        V(
          x,
          Math.max(-0.39, Math.cos(a) * (R - 0.012)),
          Math.sin(a) * (R - 0.008),
        ),
      );
    }
    b.tube(
      P,
      P.map(() => 0.008),
      4,
      false,
    );
  }
  fuzz(
    b,
    r,
    340,
    (o) => o.copy(at(Math.floor(rr(r, 5, 14.99)), rr(r, 0, seg))),
    null,
    0.12,
  );
  for (const e of [-1, 1])
    fuzz(
      b,
      r,
      100,
      (o) => {
        const a = r() * 6.28;
        const q = Math.sqrt(r()) * 0.4;
        return o.set(e * (H - 0.02), Math.cos(a) * q, Math.sin(a) * q);
      },
      V(e, 0, 0),
      0.09,
    );
  return b.build();
}

export async function buildHouses(
  ctx: GameContext,
  mats: Mats,
): Promise<HouseOut> {
  const group = new THREE.Group();
  group.name = "houses";
  const lanterns: LanternSpot[] = [];
  const B = {} as Builders;
  for (const k of KEYS) B[k] = new HouseMesh();
  const all = KEYS.map((k) => B[k]);
  const leaves: { idx: number; door: DoorBuild; toWorld: THREE.Matrix4 }[] = [];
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
    const hc: Ctx = { B, rng, idx, lanterns, toWorld, all };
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
        if (ly === 0) ctx.collision.addCircle(gx, gz, 0.75, 0.86);
      }
    } else {
      const leaf = new HouseMesh();
      leaf.reset(toWorld);
      const door: DoorBuild = { curtain: new HouseMesh() };
      door.curtain.reset(toWorld);
      buildCottage(
        { ...hc, all: [...all, leaf, door.curtain], leaf, door },
        h,
        minG,
      );
      leaves.push({ idx, door, toWorld });
    }
    for (const b of all) b.endPart();
    ctx.collision.addBox(h.x, h.z, h.w / 2 + 0.15, h.d / 2 + 0.15, h.rot);
  });

  const hm = houseMats(mats);
  let tris = 0;
  for (const k of KEYS) {
    const isGlass = k.startsWith("glass");
    const mat = isGlass
      ? k === "glassDark"
        ? mats.glassDark
        : mats.glass[Number(k.slice(5))]
      : hm[k as keyof typeof hm];
    const mesh = B[k].mesh(mat);
    if (!mesh) continue;
    tris += B[k].tris;
    mesh.castShadow = mesh.receiveShadow = !isGlass;
    mesh.name = "house_" + k;
    group.add(mesh);
    // arrows pass through leaves into the wall behind
    if (k !== "ivy") ctx.solidMeshes.push(mesh);
  }
  console.info(
    `[village] houses: ${Math.round(tris / 1000)}k triangles`,
    KEYS.map((k) => `${k} ${Math.round(B[k].tris / 100) / 10}k`).join(", "),
  );

  // front doors: separate meshes that share the timber
  for (const { idx, door, toWorld } of leaves) {
    const h = HOUSES[idx];
    const curtain = door.curtain.mesh(hm.timber);
    if (!door.leaf || !curtain) continue;
    const mesh = new THREE.Mesh(door.leaf.geometry, hm.timber);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.name = "house_door";
    curtain.name = "house_dark";
    group.add(mesh, curtain);
    ctx.solidMeshes.push(mesh);
    const dx = h.w * 0.15;
    const at = (x: number, z: number) => V(x, 0.45, z).applyMatrix4(toWorld);
    doorSpecs.push({
      house: idx,
      mesh,
      leaf: door.leaf,
      curtain,
      hinge: at(dx - 0.47, h.d / 2 - 0.12),
      sill: at(dx, h.d / 2),
      out: V(0, 0, 1).transformDirection(toWorld),
      width: 0.92,
      height: 1.97,
    });
  }

  if (hayBales.length) {
    const im = new THREE.InstancedMesh(baleGeometry(), hm.hay, hayBales.length);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const rnd = mulberry32(77);
    hayBales.forEach((b, i) => {
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), b.rot + (i % 2) * Math.PI);
      const s = 0.95 + rnd() * 0.1;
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
