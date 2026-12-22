import * as THREE from "three";
import { noise3, V } from "./house-mesh";
import { THATCH_TILE } from "./house-mats";
import { face, OAK, pick, rr, smooth, type HouseCtx } from "./house-parts";

type V3 = THREE.Vector3;

export interface RoofDims {
  hw: number;
  hd: number;
  /** eaves line: the rafters' underside passes through the wall top */
  yt: number;
  pitch: number;
  /** overhang past the side walls / the gables (horizontal metres) */
  ov: number;
  gov: number;
  sag: number;
}

/** Shared roof frame: s = side (+1 front), x along the ridge, t down the slope, off = out of it. */
function frame(d: RoofDims, seed: number) {
  const cp = Math.cos(d.pitch);
  const sp = Math.sin(d.pitch);
  const X = d.hw + d.gov;
  const Ls = (d.hd + d.ov) / cp;
  const apex = d.yt + d.hd * Math.tan(d.pitch);
  const sag = (x: number, t: number) =>
    (-d.sag * Math.cos((Math.min(1, Math.abs(x) / X) * Math.PI) / 2) +
      noise3(x * 0.55, seed, 1) * d.sag * 0.22 * (1 - Math.abs(x) / X)) *
    (1 - (0.8 * t) / Ls);
  const pt = (s: number, x: number, t: number, off: number): V3 =>
    V(x, apex - t * sp + off * cp + sag(x, t), s * (t * cp + off * sp));
  return {
    cp,
    sp,
    X,
    Ls,
    apex,
    pt,
    Tw: d.hd / cp,
    N: (s: number) => V(0, cp, s * sp),
    D: (s: number) => V(0, -sp, s * cp),
  };
}

export interface TileOpts {
  width: number;
  expose: number;
  tones: readonly number[];
  jitter: number;
  missing: number;
}

/** One pan-tiled plane; `pt(x, t, off)` maps roof coordinates to space. */
export function tilePlane(
  c: HouseCtx,
  X0: number,
  X1: number,
  Ls: number,
  t0: number,
  o: TileOpts,
  pt: (x: number, t: number, off: number) => V3,
  N: V3,
  D: V3,
): void {
  const { rng: r } = c;
  const b = c.B.roofTile;
  const cols = Math.round((X1 - X0) / o.width);
  const w = (X1 - X0) / cols;
  const Q = [0, 0.32, 0.68, 1.04];
  const H = [0.0, 0.04, 0.036, -0.006].map((h) => (h * w) / 0.21);
  const dH = [0.2, 0.1, -0.13, -0.2];
  const rows = Math.ceil((Ls - t0) / o.expose);
  for (let i = 0; i < rows; i++)
    for (let k = 0; k < cols; k++) {
      if (i > 0 && r() < o.missing) continue;
      const slip = r() < 0.012 ? rr(r, 0.03, 0.1) : 0;
      const lo =
        Ls + 0.05 - i * o.expose + rr(r, -0.012, 0.012) * o.jitter + slip;
      const hi = Math.max(t0 - 0.02, lo - o.expose - 0.06);
      const x0 = X0 + k * w + rr(r, -0.005, 0.005) * o.jitter;
      const tw = rr(r, -0.012, 0.012) * o.jitter;
      const lift = rr(r, 0, 0.012) * o.jitter;
      b.tint(pick(r, o.tones), 0.16, r);
      b.ax = [Ls - lo, 0, 0];
      const u0 = r() * 5;
      const v0 = r() * 5;
      const top: number[][] = [[], []];
      const lip: number[][] = [[], []];
      Q.forEach((q, a) => {
        const n = N.clone()
          .addScaledVector(V(1, 0, 0), -dH[a] * 2.6)
          .normalize();
        const x = x0 + q * w;
        const pU = pt(x, hi, 0.065 + H[a]);
        const pL = pt(x + tw, lo, 0.065 + H[a] + 0.03 + lift);
        const pB = pt(x + tw, lo - 0.004, 0.065 + H[a] + 0.03 + lift - 0.02);
        top[0].push(b.vert(pU, n, u0 + q * w, v0));
        top[1].push(b.vert(pL, n, u0 + q * w, v0 + (lo - hi)));
        lip[0].push(b.vert(pL, D, u0 + q * w, v0 + 0.02));
        lip[1].push(b.vert(pB, D, u0 + q * w, v0));
      });
      for (let a = 0; a < 3; a++) {
        b.quadI(top[0][a], top[0][a + 1], top[1][a + 1], top[1][a]);
        b.quadI(lip[0][a], lip[0][a + 1], lip[1][a + 1], lip[1][a]);
      }
    }
}

/** Tiled gable roof on visible rafters, with bargeboards, purlin ends and ridge tiles. */
export function tiledRoof(c: HouseCtx, d: RoofDims, o: TileOpts): number {
  const { rng: r } = c;
  const f = frame(d, c.idx * 3.3);
  const t = c.B.timber;
  const { X, Ls, pt, Tw } = f;
  for (const s of [1, -1]) {
    const N = f.N(s);
    const D = f.D(s);
    // boarding under the tiles
    for (const [off, n, col] of [
      [0, N.clone().negate(), 0x4a3b2d],
      [0.05, N, 0x1d1712],
    ] as const) {
      t.tint(col);
      t.ax = [2, 0.1, 0];
      t.surface(
        12,
        2,
        (i, j) => pt(s, -X + (2 * X * i) / 12, (Ls * j) / 2, off),
        {
          out: n,
          uv: (i, j) => [j * 0.05, i * 0.4],
        },
      );
    }
    tilePlane(c, -X, X, Ls, 0.02, o, (x, q, off) => pt(s, x, q, off), N, D);
    // mortar fillet closing the tiles at the verge
    const hv = 0.1 + (0.02 * o.width) / 0.21;
    for (const e of [-1, 1]) {
      const m = c.B.roofTile;
      m.tint(0x7d705c, 0.06, r);
      m.ax = [2, 0, 0.6];
      m.surface(
        14,
        1,
        (i, j) =>
          pt(s, e * (X - 0.012 + (i % 2) * 0.006), (Ls * i) / 14, j * hv),
        {
          out: V(e, 0, 0),
          uv: (i, j) => [i * 0.3, j * 0.1],
        },
      );
    }
    // rafter tails
    const n = Math.round((2 * d.hw) / 0.58);
    for (let i = 0; i <= n; i++) {
      const x = -d.hw + 0.06 + ((2 * d.hw - 0.12) * i) / n + rr(r, -0.03, 0.03);
      t.tint(OAK, 0.2, r);
      t.ax = [2, rr(r, 0.1, 0.5), 0];
      t.beam(
        pt(s, x, Tw - 0.3, -0.055),
        pt(s, x, Ls - rr(r, 0.03, 0.07), -0.05),
        0.075,
        0.11,
        {
          rng: r,
          up: N,
          chamfer: 0.01,
        },
      );
    }
    // eaves batten
    t.tint(OAK, 0.1, r);
    for (let i = 0; i < 4; i++)
      t.beam(
        pt(s, -X + (X * i) / 2, Ls - 0.02, 0.03),
        pt(s, -X + (X * (i + 1)) / 2, Ls - 0.02, 0.03),
        0.03,
        0.06,
        { rng: r, up: N },
      );
    // bargeboards
    for (const e of [-1, 1]) {
      t.tint(OAK, 0.15, r);
      t.ax = [2, 0.35, 0];
      t.beam(
        pt(s, e * (X - 0.02), -0.02, -0.02),
        pt(s, e * (X - 0.02), Ls + 0.02, -0.02),
        0.032,
        0.2,
        {
          rng: r,
          up: N,
          wob: 0.006,
          chamfer: 0.008,
        },
      );
      // purlin end
      t.beam(
        pt(s, e * (d.hw - 0.2), Tw * 0.52, -0.1),
        pt(s, e * (X - 0.06), Tw * 0.52, -0.1),
        0.13,
        0.15,
        {
          rng: r,
          up: N,
          chamfer: 0.016,
        },
      );
    }
  }
  // ridge tiles bedded over the joint
  const b = c.B.roofTile;
  const n = Math.round((2 * X + 0.06) / 0.37);
  const L = (2 * X + 0.06) / n;
  for (let i = 0; i < n; i++) {
    b.tint(pick(r, o.tones), 0.14, r);
    b.ax = [Ls, 0, 0];
    const x0 = -X - 0.03 + i * L;
    const y = rr(r, -0.006, 0.008);
    const R0 = 0.135;
    const at = (k: number, a: number, R: number) => {
      const p = pt(1, Math.max(-X, Math.min(X, x0 + k * (L + 0.04))), 0, 0);
      return V(
        x0 + k * (L + 0.04),
        p.y + 0.035 + y + Math.cos(a) * R,
        Math.sin(a) * R * 1.12,
      );
    };
    const u0 = r() * 5;
    const A = (j: number) => (-1 + (2 * j) / 7) * 1.75;
    b.surface(2, 7, (k, j) => at(k / 2, A(j), R0 + (k === 2 ? 0.014 : 0)), {
      out: V(0, 1, 0),
      uv: (k, j) => [u0 + k * 0.2, j * 0.06],
    });
    for (const k of [0, 1])
      b.surface(1, 7, (q, j) => at(k, A(j), R0 + k * 0.014 - q * 0.02), {
        out: V(k ? 1 : -1, 0, 0),
        uv: (q, j) => [u0 + q * 0.02, j * 0.06],
      });
  }
  // mortar plugs in the open ends of the ridge
  for (const e of [-1, 1]) {
    b.tint(0x75685a, 0.05, r);
    const c0 = pt(1, e * X, 0, 0).y + 0.03;
    b.surface(
      1,
      8,
      (i, j) => {
        const a = (-1 + j / 4) * 1.75;
        return V(
          e * (X + 0.012),
          c0 + Math.cos(a) * (0.02 + 0.108 * i),
          Math.sin(a) * (0.022 + 0.121 * i),
        );
      },
      { out: V(e, 0, 0), refI: 1, uv: (i, j) => [i * 0.1, j * 0.05] },
    );
  }
  // ridge beam end
  t.tint(OAK, 0.1, r);
  for (const e of [-1, 1])
    t.beam(
      V(e * (d.hw - 0.2), f.apex - 0.17, 0),
      V(e * (X - 0.05), f.apex - 0.17, 0),
      0.13,
      0.17,
      { rng: r, chamfer: 0.016 },
    );
  return f.apex + 0.1;
}

/* ------------------------------------------------------------------ */
/* Thatch                                                             */
/* ------------------------------------------------------------------ */

const STRAW = [0x988058, 0x89704a, 0xa58d62, 0x78623f, 0x74634b];

/** Thick, rounded thatch with a scalloped ridge, hazel liggers and shaggy eaves. */
export function thatchedRoof(
  c: HouseCtx,
  d: RoofDims,
  T: number,
  /** extra height of the eaves (eyebrow over a door): metres at (side, x) */
  lift: (s: number, x: number) => number,
): number {
  const { rng: r } = c;
  const b = c.B.thatch;
  const f = frame(d, c.idx * 3.3 + 1);
  const { X, Ls, Tw, cp, sp } = f;
  const seed = c.idx * 5.1;
  const RV = 0.19;
  const thin = (x: number) => {
    const e = Math.max(0, Math.abs(x) - (X - RV)) / RV;
    return 1 - (RV / T) * (1 - Math.sqrt(Math.max(0, 1 - e * e)));
  };
  /** t down the slope (0 = ridge); off 0 = underside, T = surface */
  const P = (s: number, x: number, t: number, off: number, extra = 0): V3 => {
    const w = smooth(0, 0.5, t);
    const o = off * thin(x) + extra;
    const p = f.pt(s, x, t, 0);
    p.y += o * (cp + (1 / cp - cp) * (1 - w)) - (off / T) * 0.1 * (1 - w);
    p.z += s * o * sp * w;
    const k = off / T;
    const lump =
      k *
      (0.035 * noise3(x * 0.7, t * 0.6 + s * 9, seed) +
        0.012 * noise3(x * 2.4, t * 1.1 + s * 9, seed));
    p.y += lump * cp;
    p.z += s * lump * sp * w;
    p.y += lift(s, x) * smooth(Ls * 0.35, Ls * 0.95, t);
    // the eaves line wanders
    p.y += 0.03 * noise3(x * 0.9, seed, s * 4) * smooth(Ls * 0.6, Ls, t);
    return p;
  };
  const xs: number[] = [];
  const inner = X - RV;
  const nx = Math.round((2 * inner) / 0.26);
  for (let i = 0; i <= nx; i++) xs.push(-inner + (2 * inner * i) / nx);
  for (const e of [0.35, 0.62, 0.82, 0.94, 1]) {
    xs.push(inner + RV * e);
    xs.unshift(-inner - RV * e);
  }
  // half profile from the ridge down, round the lip and back to the wall
  const prof: [number, number, number][] = [];
  const nT = 13;
  for (let k = 0; k <= nT; k++) prof.push([((Ls - 0.1) * k) / nT, T, 0]);
  prof.push([Ls - 0.02, T - 0.02, 0]);
  prof.push([Ls + 0.035, T - 0.09, 0.05]);
  prof.push([Ls + 0.03, T * 0.45, 0.2]);
  prof.push([Ls - 0.02, 0.04, 0.4]);
  prof.push([Ls - 0.09, 0, 0.6]);
  prof.push([Tw - 0.12, 0, 0.7]);
  const M = prof.length - 1;
  const base = new THREE.Color(0x877150);
  const warm = new THREE.Color(0x9a8055);
  const tmp = new THREE.Color();
  const topN = nT + 1;
  b.surface(
    xs.length - 1,
    2 * M,
    (i, j) => {
      const s = j < M ? -1 : 1;
      const [t, off] = prof[Math.abs(j - M)];
      return P(s, xs[i], t, off);
    },
    {
      out: V(0, 1, 0),
      uv: (i, j) => [
        xs[i] / THATCH_TILE,
        prof[Math.abs(j - M)][0] / THATCH_TILE,
      ],
      color: (i, j) => {
        const k = 0.5 + 0.5 * noise3(xs[i] * 0.5, j * 0.2, seed + 3);
        return tmp.copy(base).lerp(warm, k);
      },
      aux: (i, j) => {
        const q = prof[Math.abs(j - M)];
        return [Ls - q[0], q[2], 0];
      },
    },
  );
  // gable ends: cut straw face and the soffit under the overhang
  for (const e of [-1, 1])
    for (const s of [-1, 1]) {
      b.tint(0x776347);
      b.surface(
        topN,
        3,
        (i, j) => {
          // the last column follows the rounded lip
          const [t, off] =
            i <= nT ? [prof[i][0], (T * (3 - j)) / 3] : prof[nT + 1 + j];
          const p = P(s, e * X, t, off);
          p.x += e * 0.03 * Math.sin((j / 3) * Math.PI);
          return p;
        },
        {
          out: V(e, 0, 0),
          uv: (i, j, p) => [
            (p.y * 0.9) / THATCH_TILE,
            (p.z + j * 0.05) / THATCH_TILE,
          ],
          aux: (i, j) => [1, 0.1 + j * 0.12, 0],
        },
      );
      b.surface(
        3,
        6,
        (i, j) =>
          P(
            s,
            e * (d.hw - 0.08 + ((d.gov + 0.08) * i) / 3),
            ((Ls - 0.05) * j) / 6,
            0,
          ),
        {
          out: f.N(s).negate(),
          uv: (i, j, p) => [p.x / THATCH_TILE, (j * 0.7) / THATCH_TILE],
          aux: () => [1, 0.6, 0],
        },
      );
    }
  // ridge cap: a second layer with a scalloped edge
  const CW = 0.09;
  const Xc = X + 0.02;
  const cx: number[] = [];
  const nc = Math.round((2 * Xc) / 0.095);
  for (let i = 0; i <= nc; i++) cx.push(-Xc + (2 * Xc * i) / nc);
  const edge = (x: number) =>
    0.6 +
    0.15 * Math.abs(Math.cos((Math.PI * x) / 0.62)) +
    0.02 * noise3(x * 3, seed, 0);
  const cp2: [number, number][] = [
    [0, CW],
    [0.2, CW],
    [0.45, CW],
    [0.75, CW],
    [0.95, CW],
    [1, CW * 0.75],
    [1.008, 0.02],
    [1.0, -0.05],
  ];
  const capT = new THREE.Color(0x9a8156);
  const MC = cp2.length - 1;
  b.surface(
    nc,
    2 * MC,
    (i, j) => {
      const [k, h] = cp2[Math.abs(j - MC)];
      const x = Math.max(-X, Math.min(X, cx[i]));
      const p = P(j < MC ? -1 : 1, x, k * edge(cx[i]), T, h);
      p.x = cx[i];
      return p;
    },
    {
      out: V(0, 1, 0),
      uv: (i, j) => [
        cx[i] / THATCH_TILE + 0.4,
        cp2[Math.abs(j - MC)][0] / THATCH_TILE,
      ],
      color: () => capT,
      aux: (i, j) => [
        0.28 - cp2[Math.abs(j - MC)][0] * 0.1,
        Math.abs(j - MC) >= MC - 1 ? 0.45 : 0,
        0.25,
      ],
    },
  );
  for (const e of [-1, 1])
    for (const s of [-1, 1])
      b.surface(
        6,
        1,
        (i, j) => {
          const p = P(s, e * X, (i / 6) * edge(Xc), T, CW - j * 0.3);
          p.x = e * Xc;
          return p;
        },
        {
          out: V(e, 0, 0),
          uv: (i, j) => [j * 0.2, i * 0.1],
          aux: () => [0.3, 0.15, 0.2],
        },
      );
  // hazel rods pinning the cap
  b.ax = [0.3, 0, 1];
  const rod = (s: number, x0: number, t0: number, x1: number, t1: number) => {
    b.tint(0x6e5638, 0.2, r);
    const Q = [0, 0.5, 1].map((k) =>
      P(s, x0 + (x1 - x0) * k, t0 + (t1 - t0) * k, T, CW + 0.012),
    );
    b.tube(Q, [0.011, 0.012, 0.011], 4, false);
  };
  const xr = X - 0.12;
  const nr = Math.round((2 * xr) / 0.34);
  for (const s of [-1, 1])
    for (let i = 0; i < nr; i++) {
      const a = -xr + (2 * xr * i) / nr;
      const q = a + (2 * xr) / nr;
      rod(s, a, 0.17, q, 0.17);
      rod(s, a, 0.5, q, 0.5);
      if (i % 2) rod(s, a, 0.17, q, 0.5);
      else rod(s, a, 0.5, q, 0.17);
    }
  // shaggy straw: eaves, verges and strays on the surface
  const straw = (
    s: number,
    x: number,
    t: number,
    off: number,
    dir: V3,
    len: number,
    w: number,
    sh: number,
    out: V3,
  ) => {
    b.tint(pick(r, STRAW), 0.25, r);
    b.color.multiplyScalar(1 - sh);
    const p = P(s, x, t, off);
    const q = dir.clone().normalize();
    const side = q.clone().cross(out).normalize();
    b.blade(p, q.multiplyScalar(len), side, w, out);
  };
  b.ax = [0, 0, 1];
  for (const s of [-1, 1]) {
    const D = f.D(s);
    const N = f.N(s);
    const ne = Math.round((2 * X) / 0.006);
    for (let i = 0; i < ne; i++) {
      const x = rr(r, -X, X);
      const k = r();
      const dir = D.clone()
        .addScaledVector(V(1, 0, 0), rr(r, -0.22, 0.22))
        .addScaledVector(N, rr(r, -0.35, 0.12));
      straw(
        s,
        x,
        Ls - 0.02 + rr(r, -0.02, 0.03),
        k * T,
        dir,
        rr(r, 0.05, 0.15) * (r() < 0.06 ? 2 : 1),
        rr(r, 0.006, 0.013),
        0.4 * (1 - k),
        D.clone().multiplyScalar(0.7).add(N).normalize(),
      );
    }
    for (const e of [-1, 1]) {
      const nv = Math.round(Ls / 0.007);
      for (let i = 0; i < nv; i++) {
        const k = r();
        const dir = D.clone()
          .multiplyScalar(rr(r, 0.6, 1.2))
          .addScaledVector(V(e, 0, 0), rr(r, 0.15, 0.8))
          .addScaledVector(N, rr(r, -0.2, 0.15));
        straw(
          s,
          e * (X - 0.01),
          rr(r, 0.05, Ls),
          k * T,
          dir,
          rr(r, 0.05, 0.13),
          rr(r, 0.006, 0.012),
          0.35 * (1 - k),
          V(e, 0.4, 0).add(N).normalize(),
        );
      }
    }
    for (let i = 0; i < 900; i++) {
      const dir = D.clone()
        .addScaledVector(V(1, 0, 0), rr(r, -0.3, 0.3))
        .addScaledVector(N, rr(r, 0.02, 0.16));
      straw(
        s,
        rr(r, -X + 0.2, X - 0.2),
        rr(r, 0.75, Ls - 0.2),
        T - 0.004,
        dir,
        rr(r, 0.08, 0.22),
        rr(r, 0.005, 0.009),
        rr(r, 0, 0.25),
        N,
      );
    }
    // straw hanging from the cap edge
    for (let i = 0; i < 700; i++) {
      const x = rr(r, -X, X);
      const dir = D.clone()
        .addScaledVector(V(1, 0, 0), rr(r, -0.25, 0.25))
        .addScaledVector(N, rr(r, -0.1, 0.1));
      straw(
        s,
        x,
        edge(x) - 0.01,
        T + CW * rr(r, 0.3, 0.95),
        dir,
        rr(r, 0.03, 0.09),
        rr(r, 0.006, 0.01),
        0.1,
        N,
      );
    }
  }
  return f.apex + T / cp;
}

/** Rough boarded roof for the shed: overlapping planks down the slope. */
export function boardedRoof(
  c: HouseCtx,
  d: RoofDims,
  tones: readonly number[],
): number {
  const { rng: r } = c;
  const f = frame(d, c.idx);
  const { X, Ls, pt, Tw } = f;
  const t = c.B.timber;
  for (const s of [1, -1]) {
    const N = f.N(s);
    t.tint(0x241c15);
    t.ax = [2, 0, 0];
    for (const [off, n] of [
      [0.0, N.clone().negate()],
      [0.02, N],
    ] as const)
      t.surface(
        8,
        1,
        (i, j) =>
          pt(s, -X + 0.03 + ((2 * X - 0.06) * i) / 8, (Ls - 0.05) * j, off),
        {
          out: n,
          uv: (i, j) => [j * 0.1, i * 0.3],
        },
      );
    let x = -X;
    let k = 0;
    while (x < X - 0.03) {
      let w = rr(r, 0.17, 0.27);
      if (X - x - w < 0.1) w = X - x;
      const up = k++ % 2;
      t.tint(pick(r, tones), 0.22, r);
      t.ax = [r() < 0.3 ? 0.5 : 2, rr(r, 0.4, 1), 0];
      const m = x + w / 2;
      t.beam(
        pt(s, m, s > 0 ? -0.03 : 0, 0.035 + up * 0.022),
        pt(
          s,
          m + rr(r, -0.015, 0.015),
          Ls + rr(r, -0.04, 0.07),
          0.035 + up * 0.022,
        ),
        w + (up ? 0.03 : 0),
        0.024,
        { rng: r, up: N, chamfer: 0.006, wob: 0.006, seg: 3 },
      );
      x += w;
    }
    const n = Math.round((2 * d.hw) / 0.8);
    for (let i = 0; i <= n; i++) {
      const xx = -d.hw + 0.05 + ((2 * d.hw - 0.1) * i) / n;
      t.tint(OAK, 0.2, r);
      t.ax = [2, 0.4, 0];
      t.beam(
        pt(s, xx, Tw - 0.3, -0.05),
        pt(s, xx, Ls - 0.06, -0.05),
        0.07,
        0.1,
        { rng: r, up: N },
      );
    }
    for (const e of [-1, 1])
      t.beam(
        pt(s, e * (X - 0.015), 0, -0.03),
        pt(s, e * (X - 0.015), Ls, -0.03),
        0.028,
        0.14,
        { rng: r, up: N },
      );
  }
  t.tint(0x5b4d3e);
  for (const s of [1, -1])
    t.beam(
      pt(s, -X - 0.02, 0.07, 0.09),
      pt(s, X + 0.02, 0.07, 0.09),
      0.2,
      0.025,
      { rng: r, up: f.N(s), wob: 0.004 },
    );
  return f.apex;
}

/** Lean-to tiled porch roof on posts; current frame: z = 0 on the wall. */
export function porch(
  c: HouseCtx,
  x: number,
  half: number,
  depth: number,
  y: number,
  o: TileOpts,
  ground: number,
): void {
  const { rng: r } = c;
  const t = c.B.timber;
  const rise = 0.4;
  const z1 = depth + 0.2;
  const Ls = Math.hypot(rise + 0.05, z1);
  const D = V(0, -(rise + 0.05) / Ls, z1 / Ls);
  const N = V(0, D.z, -D.y);
  const pt = (px: number, q: number, off: number) =>
    V(x + px, y + rise, 0)
      .addScaledVector(D, q)
      .addScaledVector(N, off)
      .add(V(0, -0.03 * Math.cos((px / half) * 1.5) * (q / Ls), 0));
  for (const [off, n, col] of [
    [0, N.clone().negate(), 0x4a3b2d],
    [0.05, N, 0x1d1712],
  ] as const) {
    t.tint(col);
    t.ax = [2, 0.1, 0];
    t.surface(4, 1, (i, j) => pt(-half + (half * i) / 2, Ls * j, off), {
      out: n,
      uv: (i, j) => [j * 0.05, i * 0.3],
    });
  }
  tilePlane(c, -half, half, Ls, 0.02, o, pt, N, D);
  const col = () => {
    t.tint(OAK, 0.2, r);
    t.ax = [2, rr(r, 0.2, 0.5), 0];
  };
  for (let i = 0; i <= 5; i++) {
    col();
    const px = -half + 0.08 + ((2 * half - 0.16) * i) / 5;
    t.beam(pt(px, 0, -0.05), pt(px, Ls - 0.05, -0.05), 0.07, 0.1, {
      rng: r,
      up: N,
    });
  }
  const pz = depth - 0.1;
  const px = half - 0.25;
  const yb = y + rise + (D.y / D.z) * pz - 0.12;
  col();
  t.beam(
    V(x - half + 0.03, yb - 0.08, pz),
    V(x + half - 0.03, yb - 0.08, pz),
    0.14,
    0.16,
    { rng: r, wob: 0.012, chamfer: 0.018 },
  );
  for (const s of [-1, 1]) {
    col();
    t.beam(
      V(x + s * px, ground - 0.3, pz),
      V(x + s * px + rr(r, -0.02, 0.02), yb - 0.14, pz),
      0.14,
      0.14,
      {
        rng: r,
        wob: 0.014,
        chamfer: 0.02,
        foot: ground,
      },
    );
    col();
    t.beam(
      V(x + s * (px - 0.03), yb - 0.62, pz),
      V(x + s * (px - 0.48), yb - 0.13, pz),
      0.08,
      0.1,
      { rng: r, up: V(0, 0, 1) },
    );
    t.beam(
      V(x + s * px, yb - 0.1, pz),
      V(x + s * px, yb - 0.08, 0),
      0.1,
      0.12,
      { rng: r },
    );
    c.B.stone.tint(0x8d867a, 0.1, r);
    c.B.stone.ax = [0.25, 0, 0];
    c.B.stone.block(
      V(x + s * px, ground - 0.08, pz),
      0.32,
      0.36,
      0.32,
      0.04,
      r,
    );
  }
}

export { face };
