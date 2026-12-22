import * as THREE from "three";
import type { GameContext, System } from "../../core/types";
import { createRiverLamps, riverLamps } from "./bridge-lamp";
import { riverMats } from "./bridge-mats";
import { rubble } from "./bridge-stone";
import { decks } from "../ground/decks";
import { getGround } from "../ground/ground";
import { riverAt } from "../ground/river-shape";
import { BRIDGE } from "../ground/layout";
import { HouseMesh, V } from "../village/house-mesh";
import { IRON, pick, rr, smooth, STONES } from "../village/house-parts";
import { mulberry32 } from "../village/util";

/**
 * The humped timber bridge on the lane: planks on four stringers, stone piers with cutwaters in
 * the river, stone abutments and rails braced from outriggers.
 * Local frame: +z along the lane (south), +x east, y = 0 at the water line.
 */
const H = BRIDGE.length / 2;
const PLANK = 0.055;
const BEAM = 0.3;
/** Crown of the deck above the water. */
const CROWN = 2.05;
/** Spans between the abutments; a pier stands under every joint. */
const SPANS = 4;
const HALF = BRIDGE.width / 2;
/** Middle of the posts, from the centre line. */
const RAIL = HALF + 0.11;

const BOARDS = [0x806a50, 0x735e46, 0x8c755a, 0x665340, 0x95805f, 0x7a644b];
const HEWN = [0x5f5142, 0x554839, 0x6a5b4a, 0x4c4033];

export async function createBridge(ctx: GameContext): Promise<System> {
  const ground = getGround();
  const water = ground.waterY;
  const rm = await riverMats(ctx, water);
  const r = mulberry32(6464);
  const cs = Math.cos(BRIDGE.rot);
  const sn = Math.sin(BRIDGE.rot);
  const plan = (x: number, z: number) =>
    [BRIDGE.x + x * cs + z * sn, BRIDGE.z - x * sn + z * cs] as const;
  /** Natural ground in the local frame. */
  const soil = (x: number, z: number) => ground.heightAt(...plan(x, z)) - water;

  // the deck starts on the lane, clear of every bump under its ends
  const landing = (z: number) =>
    Math.max(...[-1.8, -0.9, 0, 0.9, 1.8].map((x) => soil(x, z))) + 0.03;
  const yN = landing(-H);
  const yS = landing(H);
  const mid = (yN + yS) / 2;
  const rise = Math.max(CROWN, mid + 0.55) - mid;
  const floor = (z: number) =>
    mid + ((yS - yN) * z) / (2 * H) + rise * (1 - (z / H) ** 2);
  const slope = (z: number) => (yS - yN) / (2 * H) - (2 * rise * z) / (H * H);

  const APRON = 0.7;
  const at = (z: number) => plan(0, z);
  const SLABS = 14;
  decks.push({
    slabs: Array.from({ length: SLABS }, (_, i) => {
      const l = (2 * H) / SLABS;
      const z = -H + l * (i + 0.5);
      const [x, wz] = at(z);
      return {
        x,
        y: water + floor(z) - 0.2,
        z: wz,
        hx: RAIL + 0.1,
        hy: 0.2,
        hz: l / 2 + 0.02,
        yaw: BRIDGE.rot,
        pitch: -Math.atan(slope(z)),
      };
    }),
    at(wx, wz) {
      const dx = wx - BRIDGE.x;
      const dz = wz - BRIDGE.z;
      const z = dx * sn + dz * cs;
      if (z < -H - APRON || z > H + APRON) return null;
      if (Math.abs(dx * cs - dz * sn) > RAIL + 0.1) return null;
      const a = Math.abs(z);
      if (a <= H) return water + floor(z);
      const g = ground.heightAt(wx, wz);
      const end = water + floor(Math.sign(z) * H);
      return end + (g - end) * smooth(0, 1, (a - H) / APRON);
    },
  });

  const group = new THREE.Group();
  group.name = "bridge";
  const wood = new HouseMesh();
  const rock = new HouseMesh();
  const frame = new THREE.Matrix4()
    .makeRotationY(BRIDGE.rot)
    .setPosition(BRIDGE.x, water, BRIDGE.z);
  wood.reset(frame);
  rock.reset(frame);
  const hew = (jitter = 0.16) => {
    wood.tint(pick(r, HEWN), jitter, r);
    wood.ax = [2, rr(r, 0.3, 0.7), 0];
  };

  // where the river's edge crosses the bridge line decides how far the abutments reach
  const half = riverAt(BRIDGE.x, BRIDGE.z)?.mid.half ?? 4.9;
  const F = Math.min(H - 1.2, half + 0.3);
  const piers = Array.from(
    { length: SPANS - 1 },
    (_, i) => -F + (2 * F * (i + 1)) / SPANS,
  );
  const nearPier = (z: number, r: number) =>
    piers.some((p) => Math.abs(z - p) < r);

  /* -------------------------------------------------- planks */
  for (let z = -H; z < H - 0.06;) {
    const w = Math.min(rr(r, 0.18, 0.29), H - z);
    const c = z + w / 2;
    z += w;
    const from = wood.pos.length / 3;
    const fresh = r() < 0.045;
    wood.tint(fresh ? 0xa58a64 : pick(r, BOARDS), 0.13, r);
    const age = fresh ? 0.1 : rr(r, 0.2, 0.7);
    wood.ax = [2, age, 0];
    const y = floor(c) - PLANK / 2 + rr(r, -0.006, 0.004);
    const tilt = rr(r, -0.006, 0.006);
    const [l, q] = [HALF + rr(r, -0.05, 0.05), HALF + rr(r, -0.05, 0.05)];
    const yaw = rr(r, -0.008, 0.008);
    wood.beam(
      V(-l, y - tilt, c - yaw),
      V(q, y + tilt, c + yaw),
      w - rr(r, 0.01, 0.028),
      PLANK,
      {
        rng: r,
        seg: 3,
        wob: 0.005,
        chamfer: 0.01,
        up: V(0, 1, -slope(c)).normalize(),
      },
    );
    // trodden pale along the middle, damp and mossy towards the rails
    const damp = rr(r, 0.05, 0.5);
    for (let i = from; i < wood.pos.length / 3; i++) {
      const x = Math.abs(
        (wood.pos[i * 3] - BRIDGE.x) * cs -
          (wood.pos[i * 3 + 2] - BRIDGE.z) * sn,
      );
      const worn = Math.exp(-(((x - 0.62) / 0.42) ** 2));
      const edge = smooth(0.95, 1.75, x);
      const k = 1 + 0.2 * worn - 0.22 * edge;
      for (let j = 0; j < 3; j++) wood.col[i * 3 + j] *= k;
      wood.aux[i * 3] = 2 + 1.9 * (1 - edge) + damp * edge;
    }
    // nail heads over the stringers
    wood.tint(0x2b2724);
    wood.ax = [4, 0, 1];
    const N = V(0, 1, -slope(c)).normalize();
    for (const x of [-1.6, -0.55, 0.55, 1.6])
      for (const e of [-0.27, 0.27]) {
        const px = x + rr(r, -0.03, 0.03);
        const pz = c + e * w;
        const s = 0.008;
        const py = (dz: number) => floor(pz + dz) + 0.0025;
        wood.quad(
          [
            V(px - s, py(s), pz + s),
            V(px + s, py(s), pz + s),
            V(px + s, py(-s), pz - s),
            V(px - s, py(-s), pz - s),
          ],
          N,
        );
      }
  }
  const LOGS = 11;
  // kerb logs keep a cart's wheels off the rails
  for (const s of [-1, 1])
    for (let k = 0; k < LOGS; k++) {
      const a = -H + 0.25 + (k * (2 * H - 0.5)) / LOGS;
      const b = a + (2 * H - 0.5) / LOGS - rr(r, 0.05, 0.16);
      const x = s * (HALF - 0.12);
      const m = (a + b) / 2;
      hew();
      wood.ax[0] = 2.25;
      const T = rr(r, 0.1, 0.125);
      const o = { rng: r, chamfer: 0.024, wob: 0.01, seg: 2 };
      const dx = rr(r, -0.015, 0.015);
      wood.beam(
        V(x, floor(a) + T / 2, a),
        V(x + dx, floor(m) + T / 2, m),
        T,
        T,
        o,
      );
      wood.beam(
        V(x + dx, floor(m) + T / 2, m - 0.01),
        V(x, floor(b) + T / 2, b),
        T,
        T,
        o,
      );
    }

  /* -------------------------------------------------- frame underneath */
  const under = (z: number) => floor(z) - PLANK;
  const reach = F + 0.55;
  const N = 20;
  for (const x of [-HALF + 0.15, -0.55, 0.55, HALF - 0.15]) {
    hew();
    wood.color.multiplyScalar(0.82);
    for (let i = 0; i < N; i++) {
      const a = -reach + (2 * reach * i) / N;
      const b = a + (2 * reach) / N + 0.015;
      wood.beam(
        V(x, under(a) - BEAM / 2, a),
        V(x, under(b) - BEAM / 2, b),
        0.22,
        BEAM,
        { chamfer: 0.03, caps: false },
      );
    }
  }
  const pierTop = (z: number) => under(z) - BEAM - 0.24;
  // bolsters on the pier spread the load; raking struts stiffen the stringers
  for (const z of piers.flatMap((p) => [p - 0.34, p + 0.34])) {
    hew();
    const y = under(z) - BEAM - 0.11;
    wood.beam(V(-HALF - 0.22, y, z), V(HALF + 0.2, y - 0.01, z), 0.26, 0.24, {
      rng: r,
      wob: 0.012,
      chamfer: 0.03,
    });
  }
  for (const p of piers)
    for (const s of [-1, 1])
      for (const x of [-HALF + 0.15, HALF - 0.15]) {
        hew();
        wood.beam(
          V(x, pierTop(p) - 0.16, p + s * 0.5),
          V(x, under(p + s * 1.75) - BEAM + 0.05, p + s * 1.75),
          0.15,
          0.16,
          { rng: r, chamfer: 0.02 },
        );
      }

  /* -------------------------------------------------- rails */
  const posts = 17;
  const pz = (i: number) => -H + 0.32 + (i * (2 * H - 0.64)) / (posts - 1);
  for (const s of [-1, 1]) {
    const heads: { foot: THREE.Vector3; top: THREE.Vector3 }[] = [];
    for (let i = 0; i < posts; i++) {
      const z = pz(i) + (i % (posts - 1) ? rr(r, -0.06, 0.06) : 0);
      const end = i === 0 || i === posts - 1;
      const w = end ? 0.17 : rr(r, 0.115, 0.135);
      const h = end ? 1.24 : 1.03;
      const over = Math.abs(z) < F - 0.1;
      const x = s * RAIL;
      const f = floor(z);
      const lean = rr(r, -0.018, 0.018);
      const foot = V(x, f - (over ? 0.52 : 0.4), z);
      const top = V(x + s * rr(r, 0, 0.025), f + h, z + lean);
      hew();
      wood.beam(foot, top, w, w, {
        rng: r,
        seg: 2,
        wob: 0.012,
        chamfer: w * 0.18,
      });
      if (end) {
        hew();
        wood.bar(top.x, top.y + 0.028, top.z, 0.235, 0.05, 0.23, {
          rng: r,
          chamfer: 0.02,
        });
      }
      heads.push({ foot, top: V(top.x, f + 1.03, top.z) });
      if (!over) continue;
      // transom under the stringers; every other one runs out and carries a rail brace
      const yT = under(z) - BEAM - 0.07;
      const out = i % 2 ? HALF + 0.62 : HALF + 0.24;
      if (s < 0 && !nearPier(z, 0.75)) {
        hew();
        wood.beam(
          V(-out, yT, z),
          V(out, yT + rr(r, -0.01, 0.01), z),
          0.13,
          0.15,
          {
            rng: r,
            wob: 0.012,
            chamfer: 0.02,
          },
        );
      }
      if (i % 2) {
        hew();
        wood.beam(
          V(s * (out - 0.07), yT + 0.05, z),
          V(x + s * 0.05, f + 0.66, z),
          0.08,
          0.09,
          {
            rng: r,
            wob: 0.008,
            chamfer: 0.014,
          },
        );
        wood.tint(IRON);
        wood.ax = [2, 0, 1];
        wood.bar(x, f - 0.18, z, w + 0.02, 0.035, w + 0.02, { chamfer: 0.004 });
      }
    }
    for (let i = 0; i + 1 < posts; i++) {
      const [a, b] = [heads[i], heads[i + 1]];
      const m = (q: number) => a.top.clone().lerp(b.top, q);
      // hand rail: a trimmed pole, polished by hands
      hew(0.1);
      wood.color.multiplyScalar(1.18);
      const d = b.top.clone().sub(a.top).setLength(0.09);
      const rail = a.top.clone().sub(d);
      const last = b.top.clone().add(d);
      rail.y += 0.035;
      last.y += 0.035;
      wood.beam(rail, last, rr(r, 0.1, 0.12), rr(r, 0.075, 0.09), {
        rng: r,
        seg: 2,
        wob: 0.022,
        chamfer: 0.026,
        taper: rr(r, 0.88, 1.08),
      });
      const inner = -s * 0.085;
      hew();
      const y = rr(r, 0.48, 0.54);
      wood.beam(
        V(a.top.x + inner, a.top.y - 1.03 + y, a.top.z - 0.12),
        V(
          b.top.x + inner,
          b.top.y - 1.03 + y + rr(r, -0.03, 0.03),
          b.top.z + 0.12,
        ),
        0.045,
        rr(r, 0.1, 0.13),
        { rng: r, seg: 2, wob: 0.014, chamfer: 0.012 },
      );
      // crossed braces in the end panels, single ones between
      const cross = (lo: number, hi: number, dx: number) => {
        hew();
        const p = m(0);
        const q = m(1);
        wood.beam(
          V(p.x + dx, p.y - 1.03 + lo, p.z),
          V(q.x + dx, q.y - 1.03 + hi, q.z),
          0.04,
          0.085,
          { rng: r, wob: 0.01, chamfer: 0.012 },
        );
      };
      const tail = posts - 2;
      if (i === 0 || i === tail || i % 4 === 3 || (i % 4 === 0 && i > 0)) {
        const up = i === 0 || i % 4 === 3;
        cross(up ? 0.95 : 0.1, up ? 0.1 : 0.95, s * 0.02);
      }
    }
  }
  wood.endPart();

  /* -------------------------------------------------- stonework */
  /** Feet lower than this above the water are under the bridge. */
  const BELOW = 0.25;
  const W = HALF + 0.19;
  const bed = (pts: [number, number][]) =>
    Math.min(...pts.map(([x, z]) => soil(x, z))) - 0.2;
  for (const s of [-1, 1]) {
    const seat = under(s * F) - BEAM;
    const y0 = bed([
      [-W, s * F],
      [0, s * F],
      [W, s * F],
      [-W, s * (F - 1)],
      [W, s * (F - 1)],
    ]);
    const E = H + 0.1;
    ctx.collision.addBox(
      ...plan(0, (s * (F + E)) / 2),
      W,
      (E - F) / 2,
      BRIDGE.rot,
      seat - y0,
    ).span = { to: water + BELOW };
    // front below the stringers, then the cheeks up to the planks
    rubble(rock, [s * W, s * F], [-s * W, s * F], {
      y0,
      top: () => seat,
      rng: r,
      course: 0.3,
    });
    for (const e of [-1, 1]) {
      // the east cheek runs north and the west one south, so that both face outwards
      const ends = [s * F, s * E].sort((m, n) => (n - m) * e);
      const [p, q]: [number, number][] = [
        [e * W, ends[0]],
        [e * W, ends[1]],
      ];
      const zc = (p[1] + q[1]) / 2;
      const dir = Math.sign(q[1] - p[1]);
      rubble(rock, p, q, {
        y0,
        top: (x) => under(Math.max(-H, Math.min(H, zc + dir * x))) - 0.015,
        rng: r,
        course: 0.3,
      });
      // front corner stones
      let y = y0;
      let k = 0;
      while (y < under(s * F) - 0.1) {
        const h = Math.min(rr(r, 0.22, 0.31), under(s * F) - 0.02 - y);
        const long = k++ % 2 === 0;
        rock.tint(pick(r, STONES), 0.12, r);
        rock.ax = [1, 0, 0];
        const [sx, sz] = long ? [0.52, 0.34] : [0.32, 0.54];
        rock.block(
          V(e * (W + 0.035 - sx / 2), y + h / 2, s * (F - 0.035 + sz / 2)),
          sx,
          h - 0.012,
          sz,
          0.035,
          r,
        );
        y += h;
      }
      // coping along the cheeks, carrying the rail posts
      for (let z = F + 0.5; z < H;) {
        const l = Math.min(rr(r, 0.4, 0.7), H + 0.12 - z);
        rock.tint(pick(r, STONES), 0.1, r);
        rock.ax = [1, 0, 0];
        rock.block(
          V(
            e * (W - 0.02),
            under(Math.min(H, z + l / 2)) - 0.06,
            s * (z + l / 2),
          ),
          0.34,
          0.17,
          l - 0.015,
          0.03,
          r,
        );
        z += l;
      }
    }
    // the bearing ledge and the earth behind it
    rock.tint(0x4a4236);
    rock.ax = [1, 0, 0];
    rock.quad(
      [
        V(-W, seat, s * F),
        V(W, seat, s * F),
        V(W, seat, s * (F + 0.6)),
        V(-W, seat, s * (F + 0.6)),
      ],
      V(0, 1, 0),
    );
    rock.quad(
      [
        V(-W, seat, s * (F + 0.58)),
        V(W, seat, s * (F + 0.58)),
        V(W, under(s * F), s * (F + 0.58)),
        V(-W, under(s * F), s * (F + 0.58)),
      ],
      V(0, 0, -s),
    );
    // rough stones tipped against the banks
    for (const e of [-1, 1])
      for (let k = 0; k < 9; k++) {
        const x = e * (W + rr(r, 0.1, 1.5));
        const z = s * (F + rr(r, -0.75, 0.75));
        const q = rr(r, 0.24, 0.62);
        rock.tint(pick(r, STONES), 0.16, r);
        rock.ax = [1, 0, 0];
        const m = new THREE.Matrix4()
          .makeRotationFromEuler(
            new THREE.Euler(rr(r, -0.35, 0.35), r() * 6.3, rr(r, -0.35, 0.35)),
          )
          .setPosition(x, soil(x, z) + q * rr(r, 0.02, 0.22), z);
        rock.push(m);
        rock.block(
          V(0, 0, 0),
          q * rr(r, 1, 1.5),
          q * rr(r, 0.6, 0.9),
          q,
          q * 0.2,
          r,
        );
        rock.pop();
      }
  }
  rock.endPart();
  for (const pz of piers) {
    // a pier with cutwaters
    const pierY = pierTop(pz);
    const X = HALF + 0.12;
    const T = 0.62;
    const tip = X + 0.85;
    const y0 = bed([
      [0, pz],
      [-X, pz],
      [X, pz],
      [-tip, pz],
      [tip, pz],
    ]);
    const P: [number, number][] = [
      [-X, pz + T],
      [X, pz + T],
      [tip, pz],
      [X, pz - T],
      [-X, pz - T],
      [-tip, pz],
    ];
    P.forEach((p, i) =>
      rubble(rock, p, P[(i + 1) % 6], {
        y0,
        top: () => pierY - (i === 0 || i === 3 ? 0.13 : 0.2),
        rng: r,
        course: 0.26,
      }),
    );
    for (let k = 0; k < 5; k++) {
      const w = (2 * X + 0.1) / 5;
      rock.tint(pick(r, STONES), 0.1, r);
      rock.ax = [1, 0, 0];
      rock.block(
        V(-X - 0.05 + w * (k + 0.5), pierY - 0.075, pz + rr(r, -0.02, 0.02)),
        w - 0.015,
        0.16,
        2 * T + 0.12,
        0.035,
        r,
      );
    }
    // sloping caps shed the water off the points
    for (const s of [-1, 1]) {
      rock.tint(pick(r, STONES), 0.1, r);
      const a = V(s * (X + 0.02), pierY, pz);
      const t = V(s * (tip + 0.05), pierY - 0.24, pz);
      for (const e of [-1, 1]) {
        const c = V(s * (X + 0.02), pierY - 0.17, pz + e * (T + 0.04));
        const n = t.clone().sub(a).cross(c.clone().sub(a)).normalize();
        if (n.y < 0) n.negate();
        rock.quad([a, t, c], n);
      }
    }
    // in the way of what the river brings, but not of who walks above; round at both ends, so that
    // a swimmer is turned aside
    const tall = pierY - y0;
    const span = { to: water + BELOW };
    ctx.collision.addBox(...plan(0, pz), X - 0.1, T, BRIDGE.rot, tall).span =
      span;
    for (const e of [-1, 1])
      ctx.collision.addCircle(...plan(e * (X + 0.05), pz), T, tall).span = span;
    rock.endPart();
  }

  /* -------------------------------------------------- lantern post */
  {
    const x = HALF + 0.62;
    const z = -H + 0.05;
    const g = soil(x, z);
    const o = { rng: r, wob: 0.014, seg: 3, chamfer: 0.026 };
    wood.tint(0x51453a, 0.08, r);
    wood.ax = [2.2, 0.5, 0];
    wood.beam(V(x, g - 0.5, z), V(x + 0.02, g + 0.5, z), 0.21, 0.21, {
      ...o,
      seg: 1,
      wob: 0,
    });
    wood.beam(V(x, g + 0.4, z), V(x - 0.02, g + 2.62, z), 0.14, 0.14, o);
    wood.bar(x - 0.02, g + 2.65, z, 0.2, 0.05, 0.2, { rng: r, chamfer: 0.02 });
    const arm = g + 2.42;
    wood.beam(
      V(x + 0.16, arm - 0.05, z),
      V(x - 0.68, arm + 0.06, z),
      0.075,
      0.085,
      { rng: r, chamfer: 0.014 },
    );
    wood.beam(V(x - 0.05, arm - 0.46, z), V(x - 0.42, arm, z), 0.055, 0.06, {
      rng: r,
      chamfer: 0.012,
    });
    wood.tint(IRON);
    wood.ax = [2.2, 0, 1];
    for (const y of [g + 0.47, arm - 0.02])
      wood.bar(x, y, z, 0.165, 0.035, 0.165, { chamfer: 0.004 });
    wood.bar(x - 0.6, arm + 0.045, z, 0.03, 0.11, 0.1, { chamfer: 0.004 });
    wood.tube(
      [V(x - 0.6, arm, z), V(x - 0.6, arm - 0.14, z)],
      [0.006, 0.006],
      5,
      false,
    );
    riverLamps.push(V(x - 0.6, arm - 0.27, z).applyMatrix4(frame));
    ctx.collision.addCircle(...plan(x, z), 0.17, 2.6);
    wood.endPart();
  }

  for (const [b, mat, name] of [
    [wood, rm.timber, "bridge_timber"],
    [rock, rm.stone, "bridge_stone"],
  ] as const) {
    const mesh = b.mesh(mat);
    if (!mesh) continue;
    mesh.name = name;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
    ctx.solidMeshes.push(mesh);
  }

  // rails, in pieces short enough to follow the hump
  const pieces = 11;
  for (const s of [-1, 1])
    for (let i = 0; i < pieces; i++) {
      const l = (2 * H) / pieces;
      const [x, z] = plan(s * RAIL, -H + l * (i + 0.5));
      ctx.collision.addBox(x, z, 0.1, l / 2, BRIDGE.rot, 1.12).span = {
        from: water + BELOW,
      };
    }

  console.info(
    `[bridge] ${Math.round((wood.tris + rock.tris) / 100) / 10}k triangles, ends ${yN.toFixed(2)} / ${yS.toFixed(2)} m, crown ${floor(0).toFixed(2)} m above the water`,
  );
  const lamps = await createRiverLamps(ctx, rm.mats, group);
  ctx.scene.add(group);
  return lamps;
}
