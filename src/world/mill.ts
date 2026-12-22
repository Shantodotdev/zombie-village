import * as THREE from "three";
import type { GameContext, System } from "../core/types";
import { riverLamps } from "./bridgeLamp";
import { riverMats } from "./bridgeMats";
import { rubble } from "./bridgeStone";
import { getGround } from "./ground/ground";
import { MILL } from "./layout";
import { barrel, cartWheel, millstone, placed, sack } from "./millProps";
import { buildMillWater } from "./millWater";
import { buildWheel, WHEEL } from "./millWheel";
import { HouseMesh, V } from "./village/houseMesh";
import {
  doorUnit,
  face,
  IRON,
  KEYS,
  OAK,
  pick,
  rr,
  STONES,
  timberFrame,
  wallShell,
  windowUnit,
  within,
  type Builders,
  type HouseCtx,
  type Opening,
} from "./village/houseParts";
import { tiledRoof } from "./village/houseRoofs";
import { mulberry32 } from "./village/util";

/**
 * The watermill: stone ground floor standing in the river's edge, half-timbered upper floor under
 * a steep tiled roof, sack hoist over the door on the land side and the undershot wheel under the
 * river gable.
 *
 * Mill frame: +z to the river, +x downstream, y = 0 at the water line. House frame: +x to the
 * river (the ridge runs that way), +z upstream, towards the bridge.
 */
const HALF_WIDTH = 3.1;
/** Land wall, in the mill frame. */
const LAND = -2.5;
const WALL = 0xc3b698;
const ROOF = { ov: 0.42, gov: 0.42, sag: 0.17, width: 0.355 };
const TILES = [0x7f4b36, 0x6f4433, 0x8c5a42, 0x684539, 0x9a674c, 0x5d4238];

export async function createMill(ctx: GameContext): Promise<System> {
  const ground = getGround();
  const water = ground.waterY;
  const rm = await riverMats(ctx, water);
  const r = mulberry32(3060);
  const cs = Math.cos(MILL.rot);
  const sn = Math.sin(MILL.rot);
  const plan = (x: number, z: number) =>
    [MILL.x + x * cs + z * sn, MILL.z - x * sn + z * cs] as const;
  const soil = (x: number, z: number) => ground.heightAt(...plan(x, z)) - water;

  // the wheel goes where the paddles clear the bed, the river wall just behind it
  const wx = 0.35;
  let wz = 4.6;
  for (; wz < 7.2; wz += 0.1) {
    const deep = [-1, 0, 1].map((k) => soil(wx + k * 0.9, wz));
    if (Math.max(...deep) < -WHEEL.dip - 0.03) break;
  }
  const river = Math.min(wz - WHEEL.width / 2 - 0.42, 6.2);
  const hw = (river - LAND) / 2;
  const hd = HALF_WIDTH;
  const zc = (river + LAND) / 2;

  const mill = new THREE.Matrix4()
    .makeRotationY(MILL.rot)
    .setPosition(MILL.x, water, MILL.z);
  const house = mill
    .clone()
    .multiply(
      new THREE.Matrix4().makeRotationY(-Math.PI / 2).setPosition(0, 0, zc),
    );

  const B = {} as Builders;
  const panes = new HouseMesh();
  for (const k of KEYS) B[k] = k.startsWith("glass") ? panes : new HouseMesh();
  const all = [...new Set(Object.values(B))];
  for (const b of all) b.reset(house);
  const c: HouseCtx = { B, rng: r, idx: 11, all };
  const t = B.timber;

  /* -------------------------------------------------- heights */
  let gLand = 0;
  for (const x of [-2.8, -1, 1, 2.8])
    gLand = Math.max(gLand, soil(x, LAND - 0.3));
  const yb = Math.max(0.85, gLand + 0.28);
  const yU = yb + 2.35;
  const yt = yU + 2.05;
  const pitch = 0.87;
  const gh = hd * Math.tan(pitch);
  const J = 0.07; // the upper floor oversails a little
  const uw = hw + J;
  const ud = hd + J;
  const ugh = ud * Math.tan(pitch);

  /* -------------------------------------------------- openings; x along each face */
  const low = (x: number, w = 0.72, h = 0.8): Opening => ({
    x,
    y: yb + 0.95,
    w,
    h,
  });
  const up = (x: number, w = 0.86, h = 0.98): Opening => ({
    x,
    y: yU + 0.66,
    w,
    h,
  });
  // sides: 0 upstream (bridge), 1 river, 2 downstream, 3 land
  const door: Opening = { x: 0.75, y: yb, w: 1.16, h: 2.0 };
  const loft: Opening = { x: 0, y: yU + 0.5, w: 1.1, h: 1.5 };
  const lows = [
    [low(-hw * 0.55), low(hw * 0.12)],
    [],
    [low(-hw * 0.2)],
    [low(-1.55)],
  ];
  const ups = [
    [up(-hw * 0.62), up(0), up(hw * 0.62)],
    [up(-1.45), up(1.45)],
    [up(hw * 0.12)],
    [],
  ];

  /* -------------------------------------------------- stone ground floor */
  const corners: [number, number][] = [
    [-hw, hd],
    [hw, hd],
    [hw, -hd],
    [-hw, -hd],
  ];
  const st = B.stone;
  const foot = (x: number, z: number) => soil(-z, zc + x); // house frame -> ground
  for (let s = 0; s < 4; s++) {
    const a = corners[s];
    const b = corners[(s + 1) % 4];
    let y0 = Infinity;
    for (const k of [0, 0.25, 0.5, 0.75, 1])
      y0 = Math.min(
        y0,
        foot(a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k),
      );
    const holes = s === 3 ? [door, ...lows[s]] : lows[s];
    rubble(st, a, b, {
      y0: y0 - 0.2,
      top: () => yU,
      course: 0.39,
      tone: 0.84,
      vary: 0.34,
      rng: r,
      holes,
      snap: holes.flatMap((h) => [h.y, h.y + h.h]),
    });
    within(c, face((s * Math.PI) / 2, s % 2 ? hw : hd), () => {
      // reveals
      st.ax = [1, 0, 0];
      for (const h of holes) {
        const [x0, x1, y1, y2] = [h.x - h.w / 2, h.x + h.w / 2, h.y, h.y + h.h];
        const q = (p: THREE.Vector3, e: THREE.Vector3, n: THREE.Vector3) => {
          st.tint(0x6d6455, 0.08, r);
          const d = V(0, 0, -0.27);
          st.quad(
            [p, e, e.clone().add(d), p.clone().add(d)],
            n,
            undefined,
            1.2,
          );
        };
        const z = 0.005;
        q(V(x0, y1, z), V(x0, y2, z), V(1, 0, 0));
        q(V(x1, y1, z), V(x1, y2, z), V(-1, 0, 0));
        q(V(x0, y1, z), V(x1, y1, z), V(0, 1, 0));
        q(V(x0, y2, z), V(x1, y2, z), V(0, -1, 0));
      }
      for (const h of lows[s])
        windowUnit(c, h, {
          lit: true,
          depth: 0.16,
          lintel: true,
          casements: 1,
        });
      if (s === 3)
        doorUnit(c, door, {
          depth: 0.13,
          color: 0x5c4a38,
          ground: foot(-hw - 0.5, door.x),
          lintel: true,
        });
    });
    // dressed corner stones, long and short work
    const [ex, ez] = [Math.sign(b[0]), Math.sign(b[1])];
    let y = foot(b[0], b[1]) - 0.3;
    let k = s;
    while (y < yU - 0.08) {
      const h = Math.min(rr(r, 0.26, 0.36), yU - y);
      const [sx, sz] = k++ % 2 ? [0.58, 0.34] : [0.34, 0.6];
      st.tint(pick(r, STONES), 0.1, r).color.multiplyScalar(0.86);
      st.ax = [1.2, 0, 0];
      st.block(
        V(ex * (hw + 0.035 - sx / 2), y + h / 2, ez * (hd + 0.035 - sz / 2)),
        sx,
        h - 0.012,
        sz,
        0.035,
        r,
      );
      y += h;
    }
  }

  /* -------------------------------------------------- half-timbered upper floor */
  const gable = (x: number) => yt + ugh * (1 - Math.abs(x) / ud);
  wallShell(c, {
    hw: uw,
    hd: ud,
    yb: yU,
    yt,
    top: (s, x) => (s % 2 ? gable(x) : yt),
    openings: [ups[0], ups[1], ups[2], [loft]],
    amp: 0.012,
    round: 0.07,
    reveal: 0.19,
    color: WALL,
  });
  // underside of the overhang on its bressummer
  t.tint(0x2c231a);
  t.ax = [2, 0.2, 0];
  t.quad(
    [V(-uw, yU, -ud), V(uw, yU, -ud), V(uw, yU, ud), V(-uw, yU, ud)],
    V(0, -1, 0),
  );
  const rail = yU + 0.6;
  for (let s = 0; s < 4; s++) {
    const end = s % 2 === 1;
    const L = 2 * (end ? ud : uw);
    within(c, face((s * Math.PI) / 2, end ? uw : ud), () => {
      const X = L / 2 - 0.1;
      const hoist = s === 3;
      const posts = end
        ? hoist
          ? [-0.64, 0.64]
          : [-0.72, 0.72]
        : s === 0
          ? [-uw * 0.31, uw * 0.31]
          : [-0.7, 0.7];
      timberFrame(c, {
        L,
        yb: yU,
        yt,
        posts,
        skip: hoist ? [[-0.6, 0.6]] : [],
        rail,
        gable: end ? ugh : undefined,
        braces: [
          [-X + 0.05, rail, -X + 0.62, yU + 0.14],
          [X - 0.05, rail, X - 0.62, yU + 0.14],
          ...(end
            ? ([
                [-X + 0.06, yt - 0.7, -X + 0.6, yt - 0.18],
                [X - 0.06, yt - 0.7, X - 0.6, yt - 0.18],
              ] as [number, number, number, number][])
            : []),
        ],
      });
      for (const h of ups[s])
        windowUnit(c, h, {
          lit: true,
          depth: 0.15,
          shutters: s === 0 ? 0x5d6350 : undefined,
        });
      // joist ends carrying the overhang
      const n = Math.round(L / 0.85);
      for (let i = 0; i < n; i++) {
        t.tint(OAK, 0.2, r);
        t.ax = [2, 0.4, 0];
        t.bar(-L / 2 + (L * (i + 0.5)) / n, yU - 0.07, 0.0, 0.12, 0.13, 0.26, {
          rng: r,
          chamfer: 0.014,
        });
      }
    });
  }

  // no slipped or missing tiles: the lowest course has to sit on its closing strip
  tiledRoof(
    { ...c, rng: () => Math.max(0.0125, r()) },
    { hw: uw, hd: ud, yt, pitch, ov: ROOF.ov, gov: ROOF.gov, sag: ROOF.sag },
    {
      width: ROOF.width,
      expose: 0.46,
      tones: TILES,
      jitter: 1.25,
      missing: 0.004,
    },
  );

  {
    // hollow side of the lowest tiles: from the yard one looks up under them
    const [cp, sp] = [Math.cos(pitch), Math.sin(pitch)];
    const X = uw + ROOF.gov;
    const Ls = (ud + ROOF.ov) / cp;
    const cols = Math.round((2 * X) / ROOF.width);
    const w = (2 * X) / cols;
    const wave = [0, 0.04, 0.036];
    const b = B.roofTile;
    b.tint(0x4c342a);
    b.ax = [3, 0, 1];
    for (const s of [-1, 1])
      b.surface(
        cols * 3,
        1,
        (i, j) => {
          const x = -X + (Math.floor(i / 3) + [0, 0.32, 0.68][i % 3]) * w;
          const q = j ? Ls + 0.046 : Ls - 0.3;
          const off = 0.055 + (wave[i % 3] * w) / 0.21 + j * 0.03;
          const sag =
            ROOF.sag * Math.cos((Math.min(1, Math.abs(x) / X) * Math.PI) / 2);
          return V(
            x,
            yt + ugh - q * sp + off * cp - sag * (1 - (0.8 * q) / Ls),
            s * (q * cp + off * sp),
          );
        },
        { out: V(0, -cp, -s * sp), uv: (i, j) => [i * 0.1, j * 0.3] },
      );
  }

  /* -------------------------------------------------- loft door and sack hoist */
  within(c, face(-Math.PI / 2, uw), () => {
    for (let k = 0; k < 6; k++) {
      t.tint(0x66573f, 0.2, r);
      t.ax = [2, 0.6, 0];
      t.bar(
        (k - 2.5) * 0.172,
        loft.y + loft.h / 2,
        -0.04,
        0.165,
        loft.h - 0.06,
        0.035,
        { rng: r },
      );
    }
    t.tint(0x57472f, 0.1, r);
    for (const y of [0.26, loft.h - 0.26])
      t.bar(0, loft.y + y, -0.012, 1.0, 0.1, 0.03, { rng: r });
    t.ax = [2, 0, 1];
    for (const y of [0.26, loft.h - 0.26])
      for (const s of [-1, 1])
        t.bar(s * 0.28, loft.y + y, 0.008, 0.44, 0.03, 0.008, {
          chamfer: 0.002,
        });
    t.ax = [2, 0.4, 0];
    t.tint(OAK, 0.1, r);
    t.bar(0, loft.y - 0.03, 0.08, 1.35, 0.08, 0.26, { rng: r });
    // cat's head: hoist beam under a little roof of its own
    const y = yt + 0.95;
    t.beam(V(0, y, -0.2), V(0, y + 0.03, 1.3), 0.17, 0.2, {
      rng: r,
      wob: 0.012,
      chamfer: 0.02,
    });
    for (const s of [-1, 1])
      t.beam(
        V(s * 0.3, y - 0.72, -0.02),
        V(s * 0.05, y - 0.08, 0.8),
        0.09,
        0.1,
        { rng: r },
      );
    for (const s of [-1, 1])
      for (let k = 0; k < 4; k++) {
        t.tint(0x5b4d3e, 0.2, r);
        t.ax = [2, 0.7, 0];
        const [a, b] = [k * 0.15, k * 0.15 + 0.19];
        t.beam(
          V(s * (0.02 + a * 0.8 + 0.07), y + 0.5 - (a + b) * 0.35, -0.1),
          V(
            s * (0.02 + a * 0.8 + 0.07),
            y + 0.49 - (a + b) * 0.35,
            1.45 + rr(r, -0.03, 0.03),
          ),
          0.2,
          0.025,
          { rng: r, up: V(s * 0.66, 0.75, 0), chamfer: 0.005 },
        );
      }
    t.ax = [2, 0, 1];
    t.tint(IRON);
    t.tube(
      [V(-0.035, y - 0.2, 1.08), V(0.035, y - 0.2, 1.08)],
      [0.11, 0.11],
      10,
    );
    t.bar(0, y - 0.12, 1.08, 0.1, 0.16, 0.05, { chamfer: 0.006 });
    const ySack = yb + 1.75;
    t.ax = [2, 0.2, 0];
    t.tint(0x8a7855);
    for (const s of [0, 1]) {
      const x = s ? -0.11 : 0.11;
      const low = s ? yb + 0.5 : ySack + 0.74;
      t.tube(
        [
          V(0, y - 0.2, 1.08 + x),
          V(0.01, (y + low) / 2, 1.08 + x * 1.02),
          V(0, low, 1.08 + x),
        ],
        [0.013, 0.013, 0.013],
        5,
        false,
      );
    }
    B.roofTile.push(placed(0, ySack, 1.19, 0.03, 0.5, 0.05));
    sack(B.roofTile, r, true);
    B.roofTile.pop();
    // lantern arm by the door
    const [lx, ly] = [door.x + 0.86, yb + 2.02];
    t.ax = [2, 0, 1];
    t.tint(IRON);
    t.bar(lx, ly, 0.13, 0.022, 0.024, 0.42, { chamfer: 0.004 });
    t.bar(lx, ly - 0.07, -0.05, 0.05, 0.26, 0.02, { chamfer: 0.004 });
    t.tube([V(lx, ly, 0.29), V(lx, ly - 0.12, 0.29)], [0.006, 0.006], 5, false);
    riverLamps.push(V(lx, ly - 0.25, 0.29).applyMatrix4(t.m));
  });

  /* -------------------------------------------------- wheel */
  for (const b of all) b.reset(mill);
  const axle = V(wx, WHEEL.radius - WHEEL.dip, wz);
  const inner = wz - river + 0.1;
  const outer = WHEEL.width / 2 + 0.55;
  {
    // timber bearing in the wall, trestle in the river
    t.ax = [2, 0.3, 0];
    t.tint(0x44372a, 0.1, r);
    const zw = river + 0.05;
    t.bar(axle.x, axle.y - 0.31, zw, 1.0, 0.24, 0.22, {
      rng: r,
      chamfer: 0.02,
    });
    for (const s of [-1, 1])
      t.bar(axle.x + s * 0.36, axle.y + 0.02, zw, 0.2, 0.56, 0.2, {
        rng: r,
        chamfer: 0.02,
      });
    t.bar(axle.x, axle.y + 0.36, zw, 1.0, 0.2, 0.22, { rng: r, chamfer: 0.02 });
    const zo = wz + outer - 0.1;
    const leg = (x0: number, x1: number, y1: number, z1: number, w: number) => {
      t.tint(OAK, 0.15, r);
      t.ax = [2, 0.4, 0];
      t.beam(V(x0, soil(x0, zo) - 0.4, zo), V(x1, y1, z1), w, w, {
        rng: r,
        wob: 0.012,
        chamfer: 0.025,
      });
    };
    leg(axle.x - 0.95, axle.x - 0.2, axle.y - 0.24, zo, 0.19);
    leg(axle.x + 0.95, axle.x + 0.2, axle.y - 0.24, zo, 0.19);
    t.tint(OAK, 0.15, r);
    t.bar(axle.x, 0.5, zo + 0.02, 1.75, 0.15, 0.13, { rng: r, wob: 0.01 });
    t.beam(
      V(axle.x, soil(axle.x, zo + 0.9) - 0.4, zo + 1.0),
      V(axle.x, axle.y - 0.55, zo + 0.06),
      0.15,
      0.15,
      { rng: r, chamfer: 0.02 },
    );
    t.bar(axle.x, axle.y - 0.3, zo, 0.95, 0.2, 0.28, {
      rng: r,
      chamfer: 0.025,
    });
    for (const s of [-1, 1])
      t.bar(axle.x + s * 0.28, axle.y - 0.12, zo, 0.16, 0.2, 0.24, {
        rng: r,
        chamfer: 0.02,
      });

    // sluice upstream: two posts, a head beam and the raised gate
    const xs = axle.x - WHEEL.radius - 0.75;
    const w = WHEEL.width / 2 + 0.2;
    for (const s of [-1, 1]) {
      t.tint(OAK, 0.15, r);
      const z = wz + s * w;
      t.beam(V(xs, soil(xs, z) - 0.4, z), V(xs + 0.02, 1.62, z), 0.17, 0.17, {
        rng: r,
        wob: 0.012,
        chamfer: 0.022,
      });
      // guide boards lead the current to the paddles
      for (const y of [-0.22, 0.03]) {
        t.tint(pick(r, [0x574839, 0x4c3f33]), 0.15, r);
        t.beam(
          V(xs - 0.05, y, z - s * 0.06),
          V(xs + 1.55, y + 0.01, z - s * 0.06),
          0.045,
          0.24,
          { rng: r, wob: 0.008, chamfer: 0.008 },
        );
      }
      t.tint(OAK, 0.15, r);
      t.beam(
        V(xs + 1.35, soil(xs + 1.35, z) - 0.3, z + s * 0.03),
        V(xs + 1.35, 0.3, z + s * 0.03),
        0.1,
        0.1,
        { rng: r, chamfer: 0.014 },
      );
    }
    t.tint(OAK, 0.15, r);
    t.beam(V(xs, 1.55, wz - w - 0.3), V(xs, 1.57, wz + w + 0.32), 0.16, 0.18, {
      rng: r,
      wob: 0.01,
      chamfer: 0.022,
    });
    for (let k = 0; k < 3; k++) {
      t.tint(pick(r, [0x574839, 0x4c3f33, 0x625243]), 0.15, r);
      t.beam(
        V(xs + 0.07, 0.42 + k * 0.23, wz - w + 0.06),
        V(xs + 0.07, 0.42 + k * 0.23, wz + w - 0.06),
        0.045,
        0.222,
        { rng: r, chamfer: 0.008 },
      );
    }
    t.beam(V(xs + 0.12, 0.35, wz), V(xs + 0.12, 2.15, wz), 0.07, 0.09, {
      rng: r,
      chamfer: 0.012,
    });
    t.beam(
      V(xs + 0.12, 2.1, wz - 0.3),
      V(xs + 0.12, 2.1, wz + 0.3),
      0.05,
      0.05,
      { rng: r, chamfer: 0.01 },
    );
  }

  /* -------------------------------------------------- the miller's yard */
  const put = (b: HouseMesh, m: THREE.Matrix4, fn: () => void) => {
    b.push(m);
    fn();
    b.pop();
  };
  const block = (x: number, z: number, q: number, top: number) =>
    ctx.collision.addCircle(...plan(x, z), q, top);
  // sacks under the window
  for (const [x, y, z, a, lie] of [
    [1.15, 0, -0.38, 0.3, 0],
    [1.72, 0, -0.42, 1.4, 0],
    [2.3, 0, -0.36, 2.2, 0],
    [1.5, 0, -0.92, 2.9, 1],
    [1.95, 0.42, -0.42, 0.8, 1],
  ]) {
    const Z = LAND + z;
    const g = soil(x, Z) + y;
    put(
      B.roofTile,
      lie
        ? placed(x, g + 0.2, Z, Math.PI / 2 - 0.1, a, 0)
        : placed(x, g - 0.02, Z, rr(r, -0.08, 0.08), a, rr(r, -0.08, 0.08)),
      () => sack(B.roofTile, r),
    );
  }
  block(1.7, LAND - 0.45, 0.72, 0.6);
  // worn-out stones: one against the wall, one lying in the grass
  put(
    st,
    placed(
      -2.35,
      soil(-2.35, LAND - 0.4) + 0.56,
      LAND - 0.33,
      -Math.PI / 2 + 0.24,
      0.05,
      0,
    ),
    () => millstone(st, r),
  );
  put(
    st,
    placed(-3.0, soil(-3.0, LAND - 1.5) - 0.03, LAND - 1.5, 0.05, 1, -0.06),
    () => millstone(st, r, 0.66),
  );
  block(-2.35, LAND - 0.3, 0.5, 1.1);
  block(-3.0, LAND - 1.5, 0.6, 0.2);
  // barrels and a cart wheel along the wall that looks at the bridge
  const W = -HALF_WIDTH;
  for (const [x, z, open] of [
    [W - 0.42, LAND + 0.55, 1],
    [W - 0.45, LAND + 1.25, 0],
    [W - 1.0, LAND + 0.8, 0],
  ]) {
    put(
      t,
      placed(
        x,
        soil(x, z) - 0.02,
        z,
        rr(r, -0.02, 0.02),
        r() * 6,
        rr(r, -0.02, 0.02),
      ),
      () => barrel(t, r, !!open),
    );
    block(x, z, 0.33, 0.86);
  }
  put(
    t,
    placed(
      W - 0.24,
      soil(W - 0.24, LAND + 3.7) + 0.57,
      LAND + 3.7,
      -0.22,
      -Math.PI / 2,
      0.3,
    ),
    () => cartWheel(t, r),
  );
  for (const b of all) b.endPart();

  /* -------------------------------------------------- meshes */
  const group = new THREE.Group();
  group.name = "mill";
  const shared = ctx.scene.getObjectByName("house_glass1") as
    THREE.Mesh | undefined;
  const glass = (shared?.material as THREE.Material) ?? rm.mats.glass[1];
  let tris = 0;
  for (const [b, mat, name] of [
    [B.plaster, rm.house.plaster, "mill_plaster"],
    [B.stone, rm.stone, "mill_stone"],
    [B.timber, rm.timber, "mill_timber"],
    [B.roofTile, rm.house.roofTile, "mill_tiles"],
    [panes, glass, "mill_panes"],
  ] as const) {
    const mesh = b.mesh(mat);
    if (!mesh) continue;
    tris += b.tris;
    mesh.name = name;
    mesh.castShadow = mesh.receiveShadow = b !== panes;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
    ctx.solidMeshes.push(mesh);
  }
  const wheelMesh = buildWheel(inner, outer);
  tris += wheelMesh.tris;
  const wheel = new THREE.Mesh(wheelMesh.build(), rm.wheel);
  wheel.name = "mill_wheel";
  wheel.castShadow = wheel.receiveShadow = true;
  const mount = new THREE.Group();
  mount.matrixAutoUpdate = false;
  mount.matrix.copy(mill).multiply(new THREE.Matrix4().makeTranslation(axle));
  mount.add(wheel);
  group.add(mount);
  const spray = buildMillWater(mill, axle);
  group.add(spray.mesh);
  ctx.scene.add(group);

  /* -------------------------------------------------- colliders */
  ctx.collision.addBox(...plan(0, zc), hd + 0.12, hw + 0.12, MILL.rot, 5);
  ctx.collision.addBox(
    ...plan(wx, wz + 0.15),
    WHEEL.radius - 0.1,
    WHEEL.width / 2 + 0.45,
    MILL.rot,
    4.5,
  );
  ctx.collision.addBox(
    ...plan(wx - WHEEL.radius - 0.4, wz),
    0.5,
    WHEEL.width / 2 + 0.3,
    MILL.rot,
    1.7,
  );

  console.info(
    `[mill] ${Math.round(tris / 100) / 10}k triangles (${KEYS.map((k) => `${k} ${B[k].tris}`).join(", ")}, wheel ${wheelMesh.tris}), wheel ${wz.toFixed(1)} m out, bed ${soil(wx, wz).toFixed(2)}, river wall ${river.toFixed(1)}, floor ${yb.toFixed(2)}`,
  );
  return {
    update(dt, time) {
      // the stream is never quite even
      wheel.rotation.z +=
        dt *
        WHEEL.speed *
        (1 + 0.08 * Math.sin(time * 0.9) + 0.05 * Math.sin(time * 2.3));
      spray.time.value = time;
    },
  };
}
