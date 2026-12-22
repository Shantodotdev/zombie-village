import * as THREE from "three";
import { HouseMesh, noise3, V } from "./house-mesh";
import { buildLeaf, type BoardLook, type Leaf } from "./door-wood";
import type { Rng } from "./util";

/** Parts shared by all buildings: walls, windows, doors, frames, stonework, ivy. */

export const KEYS = [
  "plaster",
  "stone",
  "timber",
  "roofTile",
  "thatch",
  "ivy",
  "glass0",
  "glass1",
  "glass2",
  "glassDark",
] as const;
export type Key = (typeof KEYS)[number];
export type Builders = Record<Key, HouseMesh>;

export interface HouseCtx {
  B: Builders;
  rng: Rng;
  idx: number;
  all: HouseMesh[];
  /** Receives the leaf of the front door, so that it can swing and break. */
  leaf?: HouseMesh;
  door?: DoorBuild;
}

/** A front door as doors.ts needs it: the leaf in pieces, and the dark that hides the room. */
export interface DoorBuild {
  leaf?: Leaf;
  curtain: HouseMesh;
}

export const face = (rotY: number, off: number): THREE.Matrix4 =>
  new THREE.Matrix4()
    .makeRotationY(rotY)
    .multiply(new THREE.Matrix4().makeTranslation(0, 0, off));

export function within(c: HouseCtx, m: THREE.Matrix4, fn: () => void): void {
  for (const b of c.all) b.push(m);
  fn();
  for (const b of c.all) b.pop();
}

export const rr = (r: Rng, a: number, b: number) => a + (b - a) * r();
export const pick = <T>(r: Rng, a: readonly T[]): T =>
  a[Math.min(a.length - 1, Math.floor(r() * a.length))];
const smooth = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
export { smooth };

export const STONES = [
  0x85796a, 0x91836c, 0x6f675b, 0x998b73, 0x7f6c5a, 0x756e62,
];
export const MORTAR = 0x7d705c;
export const OAK = 0x4b3a2b;
export const IRON = 0x2b2724;

export interface Opening {
  x: number;
  /** bottom */
  y: number;
  w: number;
  h: number;
}

/* ------------------------------------------------------------------ */
/* Plastered walls                                                    */
/* ------------------------------------------------------------------ */

export interface ShellOpts {
  hw: number;
  hd: number;
  yb: number;
  yt: number;
  /** wall top per side: 0 front, 1 right, 2 back, 3 left; x along the face */
  top: (side: number, x: number) => number;
  openings: Opening[][];
  /** wall waviness in metres */
  amp: number;
  /** corner radius */
  round: number;
  reveal: number;
  color: THREE.ColorRepresentation;
}

/** Hand-made wall shell: wavy faces, soft corners, openings with rounded reveals. */
export function wallShell(c: HouseCtx, o: ShellOpts): void {
  const b = c.B.plaster;
  const { hw, hd, yb, yt, round: R } = o;
  const seed = c.idx * 7.7;
  b.tint(o.color);
  const disp = (x: number, y: number, z: number) =>
    o.amp *
    (noise3(x * 0.6 + seed, y * 0.55, z * 0.6) +
      0.35 * noise3(x * 1.9, y * 1.7 + seed, z * 1.9) -
      0.25);
  const TILE = 2.4;
  let run = 0;
  for (let s = 0; s < 4; s++) {
    const L = s % 2 ? hd : hw;
    const off = s % 2 ? hw : hd;
    const a = (s * Math.PI) / 2;
    const n = V(Math.sin(a), 0, Math.cos(a));
    const t = V(Math.cos(a), 0, -Math.sin(a));
    const ops = o.openings[s] ?? [];
    // grid lines, snapped to the openings
    const lines = (lo: number, hi: number, step: number, snap: number[]) => {
      const k = Math.max(1, Math.round((hi - lo) / step));
      const g: number[] = [];
      for (let i = 0; i <= k; i++) g.push(lo + ((hi - lo) * i) / k);
      const keep = g.filter(
        (v, i) =>
          i === 0 || i === k || snap.every((q) => Math.abs(q - v) > step * 0.3),
      );
      return [
        ...keep,
        ...snap.filter((q) => q > lo + 1e-3 && q < hi - 1e-3),
      ].sort((p, q) => p - q);
    };
    const xs = lines(
      -L + R,
      L - R,
      0.4,
      [0, ...ops.flatMap((q) => [q.x - q.w / 2, q.x + q.w / 2])].filter(
        (v, i, arr) => arr.findIndex((w) => Math.abs(w - v) < 0.02) === i,
      ),
    );
    const ys = lines(
      yb,
      yt,
      0.42,
      ops
        .flatMap((q) => [q.y, q.y + q.h])
        .filter(
          (v, i, arr) => arr.findIndex((w) => Math.abs(w - v) < 0.02) === i,
        ),
    );
    // columns: straight part, then the corner to the next face
    type Col = { p: THREE.Vector3; n: THREE.Vector3; x: number; u: number };
    const cols: Col[] = xs.map((x) => ({
      p: t.clone().multiplyScalar(x).addScaledVector(n, off),
      n,
      x,
      u: run + x + L,
    }));
    for (const k of [1, 2, 3]) {
      const an = (k / 3) * (Math.PI / 2);
      const cn = n
        .clone()
        .multiplyScalar(Math.cos(an))
        .addScaledVector(t, Math.sin(an));
      cols.push({
        p: t
          .clone()
          .multiplyScalar(L - R)
          .addScaledVector(n, off - R)
          .addScaledVector(cn, R),
        n: cn,
        x: L,
        u: run + 2 * L - R + an * R,
      });
    }
    const place = (q: Col, y: number, extra = 0) => {
      const d = disp(q.p.x, y, q.p.z);
      return V(q.p.x, y, q.p.z).addScaledVector(q.n, d + extra);
    };
    const nrm = (q: Col, y: number) => {
      const e = 0.06;
      const tx = q.n.z;
      const tz = -q.n.x;
      const dt =
        (disp(q.p.x + tx * e, y, q.p.z + tz * e) -
          disp(q.p.x - tx * e, y, q.p.z - tz * e)) /
        (2 * e);
      const dy =
        (disp(q.p.x, y + e, q.p.z) - disp(q.p.x, y - e, q.p.z)) / (2 * e);
      return V(q.n.x - tx * dt, -dy, q.n.z - tz * dt).normalize();
    };
    const put = (q: Col, y: number, top: number) =>
      b.vert(place(q, y), nrm(q, y), q.u / TILE, y / TILE, b.color, [
        y - yb,
        Math.max(0, top - y),
        c.idx,
      ]);
    const id = cols.map((q) => ys.map((y) => put(q, y, o.top(s, q.x))));
    const inside = (x: number, y: number) =>
      ops.some((q) => Math.abs(x - q.x) < q.w / 2 && y > q.y && y < q.y + q.h);
    for (let i = 0; i + 1 < cols.length; i++)
      for (let j = 0; j + 1 < ys.length; j++) {
        if (
          i + 1 < xs.length &&
          inside((xs[i] + xs[i + 1]) / 2, (ys[j] + ys[j + 1]) / 2)
        )
          continue;
        b.quadI(id[i][j], id[i + 1][j], id[i + 1][j + 1], id[i][j + 1]);
      }
    // whatever rises above the eaves line (gable, or wall under an eyebrow)
    const ROWS = s % 2 ? 6 : 1;
    const up = xs.map((x, i) => {
      const T = o.top(s, x);
      const a: number[] = [];
      for (let k = 0; k <= ROWS; k++)
        a.push(put(cols[i], yt + ((T - yt) * k) / ROWS, T));
      return a;
    });
    for (let i = 0; i + 1 < xs.length; i++)
      for (let k = 0; k < ROWS; k++)
        b.quadI(up[i][k], up[i + 1][k], up[i + 1][k + 1], up[i][k + 1]);
    // reveals
    for (const q of ops) {
      const x0 = q.x - q.w / 2;
      const x1 = q.x + q.w / 2;
      const y0 = q.y;
      const y1 = q.y + q.h;
      const near = (v: number, w: number) => Math.abs(v - w) < 0.02;
      const xi = xs
        .map((x, i) => i)
        .filter((i) => xs[i] > x0 - 0.02 && xs[i] < x1 + 0.02);
      const yi = ys.filter((y) => y > y0 - 0.02 && y < y1 + 0.02);
      const ra = 0.035;
      const strip = (
        P: { col: Col; x: number; y: number }[],
        ix: number,
        iy: number,
      ) => {
        const rows = [0, 1, 2, 3].map((k) =>
          P.map(({ col, x, y }) => {
            const th = Math.min(1, k / 2) * (Math.PI / 2);
            const gx = near(x, x0) ? 1 : near(x, x1) ? -1 : 0;
            const gy = near(y, y0) ? 1 : near(y, y1) ? -1 : 0;
            const pt = place(
              col,
              y,
              k === 3 ? -o.reveal : -ra * (1 - Math.cos(th)),
            );
            pt.addScaledVector(t, gx * ra * Math.sin(th));
            pt.y += gy * ra * Math.sin(th);
            const nn = n
              .clone()
              .multiplyScalar(Math.cos(th))
              .addScaledVector(t, ix * Math.sin(th));
            nn.y += iy * Math.sin(th);
            const w = k === 3 ? o.reveal : k * 0.03;
            return b.vert(
              pt,
              nn.normalize(),
              (col.u + ix * w) / TILE,
              (y + iy * w) / TILE,
              b.color,
              [Math.max(0.5, y - yb), k === 3 ? 0.3 : 1.2, c.idx],
            );
          }),
        );
        for (let k = 0; k < 3; k++)
          for (let i = 0; i + 1 < P.length; i++)
            b.quadI(
              rows[k][i],
              rows[k][i + 1],
              rows[k + 1][i + 1],
              rows[k + 1][i],
            );
      };
      strip(
        xi.map((i) => ({ col: cols[i], x: xs[i], y: y1 })),
        0,
        -1,
      );
      strip(
        xi.map((i) => ({ col: cols[i], x: xs[i], y: y0 })),
        0,
        1,
      );
      strip(
        yi.map((y) => ({ col: cols[xi[0]], x: x0, y })),
        1,
        0,
      );
      strip(
        yi.map((y) => ({ col: cols[xi[xi.length - 1]], x: x1, y })),
        -1,
        0,
      );
    }
    run += 2 * L;
  }
}

/* ------------------------------------------------------------------ */
/* Openings                                                           */
/* ------------------------------------------------------------------ */

/** Casement window seen from outside; current frame: z = 0 on the wall, +z out. */
export function windowUnit(
  c: HouseCtx,
  q: Opening,
  o: {
    lit: boolean;
    depth: number;
    shutters?: THREE.ColorRepresentation;
    frame?: THREE.ColorRepresentation;
    lintel?: boolean;
    casements?: number;
  },
): void {
  const { B, rng: r } = c;
  const t = B.timber;
  const w = q.w - 0.05;
  const h = q.h - 0.05;
  const cy = q.y + q.h / 2;
  const z = -o.depth + 0.05;
  t.ax = [2, 0.15, 0];
  // glass
  const g = o.lit ? B[`glass${Math.floor(r() * 2.999)}` as Key] : B.glassDark;
  const sd = r() * 90;
  const gz = z - 0.022;
  const gi = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([x, y]) =>
    g.vert(
      V(q.x + (x * w) / 2, cy + (y * h) / 2, gz),
      V(0, 0, 1),
      0,
      0,
      g.color,
      [(x + 1) / 2, (y + 1) / 2, sd],
    ),
  );
  g.quadI(gi[0], gi[1], gi[2], gi[3]);
  // fixed frame
  t.tint(o.frame ?? 0x6d6252, 0.1, r);
  const F = 0.065;
  const bar = (
    x: number,
    y: number,
    sx: number,
    sy: number,
    d: number,
    dz = 0,
  ) => t.bar(x, y, z + dz, sx, sy, d, { rng: r, chamfer: 0.007, caps: false });
  bar(q.x, cy + h / 2 - F / 2, w, F, 0.09);
  bar(q.x, cy - h / 2 + F / 2, w, F, 0.09);
  bar(q.x - w / 2 + F / 2, cy, F, h, 0.09);
  bar(q.x + w / 2 - F / 2, cy, F, h, 0.09);
  // casements with glazing bars
  const n = o.casements ?? 2;
  const iw = (w - 2 * F) / n;
  const ih = h - 2 * F;
  for (let k = 0; k < n; k++) {
    const cx = q.x - w / 2 + F + iw * (k + 0.5);
    const S = 0.042;
    const dz = 0.012 + (r() - 0.5) * 0.008;
    bar(cx - iw / 2 + S / 2, cy, S, ih, 0.05, dz);
    bar(cx + iw / 2 - S / 2, cy, S, ih, 0.05, dz);
    bar(cx, cy + ih / 2 - S / 2, iw, S, 0.05, dz);
    bar(cx, cy - ih / 2 + S * 0.7, iw, S * 1.4, 0.05, dz);
    for (const f of [-1 / 6, 1 / 6])
      bar(cx, cy + ih * f, iw - S, 0.02, 0.03, dz);
    bar(cx, cy, 0.02, ih - S, 0.03, dz);
  }
  // sill, worn and tilted a touch
  t.tint(0x6b5a47, 0.1, r);
  t.ax = [2, 0.5, 0];
  t.beam(
    V(q.x - q.w / 2 - 0.11, q.y - 0.02 + rr(r, -0.01, 0.01), -0.02),
    V(q.x + q.w / 2 + 0.11, q.y - 0.02 + rr(r, -0.01, 0.01), -0.02),
    0.27,
    0.07,
    { rng: r, wob: 0.006, seg: 2 },
  );
  if (o.lintel) {
    t.tint(OAK, 0.15, r);
    t.beam(
      V(q.x - q.w / 2 - rr(r, 0.16, 0.3), q.y + q.h + 0.075, -0.05),
      V(q.x + q.w / 2 + rr(r, 0.16, 0.3), q.y + q.h + 0.075, -0.05),
      0.18,
      0.18,
      { rng: r, wob: 0.014, seg: 3, chamfer: 0.02 },
    );
  }
  if (o.shutters === undefined) return;
  for (const s of [-1, 1]) {
    const swing = r() < 0.2 ? rr(r, 0.5, 0.9) : rr(r, 0.05, 0.24);
    const droop = (r() - 0.5) * 0.05;
    const sw = q.w / 2 + 0.01;
    const m = new THREE.Matrix4()
      .makeTranslation(q.x + s * (q.w / 2 + 0.03), cy, 0.065)
      .multiply(new THREE.Matrix4().makeRotationY(-s * swing))
      .multiply(new THREE.Matrix4().makeRotationZ(droop));
    within(c, m, () => {
      const nb = 3;
      const bw = sw / nb;
      for (let k = 0; k < nb; k++) {
        t.tint(o.shutters!, 0.2, r);
        t.ax = [2, 0.25 + r() * 0.35, 0];
        t.bar(
          s * bw * (k + 0.5),
          (r() - 0.5) * 0.015,
          (r() - 0.5) * 0.006,
          bw - 0.006,
          q.h + 0.08,
          0.026,
          { rng: r, chamfer: 0.006 },
        );
      }
      for (const y of [-1, 1]) {
        t.tint(o.shutters!, 0.12, r);
        t.ax = [2, 0.3, 0];
        t.bar(
          s * sw * 0.5,
          y * (q.h / 2 - 0.16),
          0.024,
          sw * 0.93,
          0.085,
          0.024,
          {
            rng: r,
            chamfer: 0.006,
          },
        );
        t.ax = [2, 0, 1];
        t.bar(
          s * sw * 0.36,
          y * (q.h / 2 - 0.16),
          0.04,
          sw * 0.76,
          0.03,
          0.007,
          {
            chamfer: 0.002,
          },
        );
      }
    });
  }
  t.ax = [2, 0, 0];
}

/** Depth of the room behind a front door (m), and half its width. */
export const HALL = { depth: 2.5, half: 0.95, height: 2.25 };

/** The dark room behind a front door, and the black curtain that hides it while the door is whole. */
function hallway(c: HouseCtx, q: Opening, z: number): void {
  const t = c.B.timber;
  const { depth, half, height } = HALL;
  const near = -0.17;
  const far = near - depth;
  const lit = new THREE.Color();
  /** Darker with every step into the house. */
  const shade = (hex: number) => (_i: number, _j: number, p: THREE.Vector3) =>
    lit
      .set(hex)
      .multiplyScalar(Math.max(0.12, 1 - ((near - p.z) / depth) * 0.95));
  const wall = (
    at: (u: number, v: number) => THREE.Vector3,
    out: THREE.Vector3,
    hex: number,
    u: (p: THREE.Vector3) => number,
    v: (p: THREE.Vector3) => number,
  ) =>
    t.surface(5, 3, (i, j) => at(i / 5, j / 3), {
      out,
      uv: (_i, _j, p) => [u(p) * 0.85, v(p) * 0.5],
      color: shade(hex),
      aux: () => [2, 0.1, 0],
    });
  const y0 = q.y + 0.01;
  const y1 = q.y + height;
  const zAt = (k: number) => near + (far - near) * k;
  const xAt = (k: number) => q.x - half + 2 * half * k;
  const yAt = (k: number) => y0 + (y1 - y0) * k;
  const X = (p: THREE.Vector3) => p.x;
  const Y = (p: THREE.Vector3) => p.y;
  const Z = (p: THREE.Vector3) => p.z;
  wall((a, b) => V(xAt(b), y0, zAt(a)), V(0, 1, 0), 0x4a3827, X, Z);
  wall((a, b) => V(xAt(b), y1, zAt(a)), V(0, -1, 0), 0x2a2018, X, Z);
  for (const s of [0, 1])
    wall(
      (a, b) => V(xAt(s), yAt(b), zAt(a)),
      V(s ? -1 : 1, 0, 0),
      0x3a2d21,
      Z,
      Y,
    );
  wall((a, b) => V(xAt(a), yAt(b), far), V(0, 0, 1), 0x3a2d21, X, Y);
  const k = c.door!.curtain;
  k.tint(0x0c0906);
  k.ax = [2, 0, 0];
  k.bar(q.x, q.y + q.h / 2, z - 0.24, q.w + 0.3, q.h + 0.2, 0.04);
}

/** Ledged plank door in a deep frame, with strap hinges, ring handle and worn steps. */
export function doorUnit(
  c: HouseCtx,
  q: Opening,
  o: {
    depth: number;
    color: THREE.ColorRepresentation;
    ground: number;
    steps?: boolean;
    lintel?: boolean;
  },
): void {
  const { B, rng: r } = c;
  const t = B.timber;
  const z = -o.depth;
  const jamb = 0.1;
  t.tint(OAK, 0.1, r);
  t.ax = [1.5, 0.2, 0];
  for (const s of [-1, 1])
    t.bar(
      q.x + s * (q.w / 2 - jamb / 2),
      q.y + q.h / 2,
      z + 0.075,
      jamb,
      q.h,
      0.17,
      {
        rng: r,
        wob: 0.006,
        seg: 3,
        foot: q.y - 0.25,
      },
    );
  t.bar(q.x, q.y + q.h - 0.05, z + 0.075, q.w, 0.1, 0.17, { rng: r });
  if (o.lintel)
    t.beam(
      V(q.x - q.w / 2 - 0.24, q.y + q.h + 0.08, -0.04),
      V(q.x + q.w / 2 + 0.27, q.y + q.h + 0.09, -0.04),
      0.2,
      0.2,
      { rng: r, wob: 0.015, seg: 3, chamfer: 0.022 },
    );
  // boards
  const iw = q.w - 2 * jamb + 0.01;
  const ih = q.h - 0.13;
  const nb = 5;
  let x = q.x - iw / 2;
  const cuts = Array.from({ length: nb }, () => rr(r, 0.8, 1.2));
  const sum = cuts.reduce((a, b) => a + b, 0);
  const boards: BoardLook[] = [];
  const d = t;
  for (const k of cuts) {
    const bw = (k / sum) * iw;
    d.tint(o.color, 0.22, r);
    const age = rr(r, 0.2, 0.6);
    const bz = z + 0.02 + (r() - 0.5) * 0.008;
    if (c.leaf) {
      // the same throws of the dice as `bar`, or every house after this one would change
      r();
      boards.push({
        x0: x + 0.0035,
        x1: x + bw - 0.0035,
        z: bz,
        color: d.color.clone(),
        age,
        plank: [0.004, 0.152, 0.302, 0.448, 0.565, 0.712, 0.852][
          Math.floor(r() * 6.999)
        ],
        v0: r(),
        vf: r() < 0.5 ? -1 : 1,
      });
    } else {
      d.ax = [1.5, age, 0];
      d.bar(x + bw / 2, q.y + 0.02 + ih / 2, bz, bw - 0.007, ih, 0.045, {
        rng: r,
        chamfer: 0.009,
        foot: q.y - 0.12,
      });
    }
    x += bw;
  }
  // ironwork
  const hz = z + 0.05;
  const strap = (d: HouseMesh, upper: number) => {
    d.ax = [2, 0, 1];
    d.tint(IRON);
    const y = upper ? q.y + ih - 0.32 : q.y + 0.38;
    const xL = q.x - iw / 2 - 0.02;
    d.beam(V(xL, y, hz), V(xL + iw * 0.8, y + 0.008, hz), 0.012, 0.055, {
      taper: 0.45,
      chamfer: 0.003,
    });
    d.bar(xL + 0.01, y, hz + 0.01, 0.035, 0.12, 0.03, { chamfer: 0.006 });
    d.bar(xL + iw * 0.82, y + 0.008, hz, 0.05, 0.05, 0.01, { chamfer: 0.012 });
    for (let k = 0; k < 4; k++)
      d.bar(xL + 0.1 + k * iw * 0.19, y, hz + 0.01, 0.02, 0.02, 0.014, {
        chamfer: 0.005,
        caps: true,
      });
  };
  const handle = (d: HouseMesh) => {
    d.ax = [2, 0, 1];
    d.tint(IRON);
    const hx = q.x + iw / 2 - 0.12;
    const hy = q.y + 0.98;
    d.bar(hx, hy, hz, 0.07, 0.19, 0.01, { chamfer: 0.003 });
    const ring: THREE.Vector3[] = [];
    for (let k = 0; k <= 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      ring.push(
        V(hx + Math.sin(a) * 0.05, hy - 0.03 + Math.cos(a) * 0.05, hz + 0.022),
      );
    }
    d.tube(
      ring,
      ring.map(() => 0.008),
      5,
      false,
    );
    d.ax = [2, 0, 0];
  };
  if (c.leaf && c.door) {
    c.door.leaf = buildLeaf(c.leaf, {
      x: q.x,
      y: q.y + 0.02,
      z: z + 0.02,
      width: iw,
      height: ih,
      boards,
      strap,
      ring: handle,
      seed: 900 + c.idx * 17,
    });
    hallway(c, q, z);
  } else {
    strap(d, 0);
    strap(d, 1);
    handle(d);
  }
  d.ax = [2, 0, 0];
  t.ax = [2, 0, 0];
  // threshold and steps
  const st = B.stone;
  const stone = (
    cx: number,
    top: number,
    bot: number,
    zc: number,
    w: number,
    d: number,
  ) => {
    st.tint(pick(r, STONES), 0.08, r);
    st.ax = [0.35, 0, 0];
    st.block(V(cx, (top + bot) / 2, zc), w, top - bot, d, 0.035, r);
  };
  stone(q.x, q.y + 0.03, q.y - 0.3, 0.0, q.w + 0.12, 0.5);
  if (o.steps === false) return;
  const g = o.ground - 0.35;
  stone(q.x - 0.36, q.y - 0.12, g, 0.42, 0.78, 0.5);
  stone(q.x + 0.4, q.y - 0.125, g, 0.41, 0.74, 0.52);
  stone(q.x + 0.05, q.y - 0.28, g, 0.8, 1.5, 0.46);
}

/* ------------------------------------------------------------------ */
/* Timber framing                                                     */
/* ------------------------------------------------------------------ */

export interface FrameOpts {
  L: number;
  yb: number;
  yt: number;
  /** x of upright posts between the corners */
  posts: number[];
  /** x-ranges without a mid rail (doors) */
  skip: [number, number][];
  rail?: number;
  /** curved braces [x0, y0, x1, y1] */
  braces: [number, number, number, number][];
  gable?: number;
}

/** Half-timbering on a face (z = 0 on the wall). */
export function timberFrame(c: HouseCtx, o: FrameOpts): void {
  const { rng: r } = c;
  const t = c.B.timber;
  const z = -0.035;
  const D = 0.17;
  const col = () => {
    t.tint(OAK, 0.22, r);
    t.ax = [2, rr(r, 0.1, 0.5), 0];
  };
  const bm = (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    w: number,
    dz = 0,
  ) => {
    col();
    t.beam(V(x0, y0, z + dz), V(x1, y1, z + dz), D, w, {
      up: V(0, 0, 1)
        .cross(V(x1 - x0, y1 - y0, 0))
        .normalize(),
      rng: r,
      wob: 0.014,
      chamfer: 0.018,
      foot: 0,
    });
  };
  const h = o.L / 2 - 0.09;
  bm(-o.L / 2, o.yb + 0.09, o.L / 2, o.yb + 0.09, 0.19, 0.012);
  bm(-o.L / 2, o.yt - 0.1, o.L / 2, o.yt - 0.1, 0.2, 0.012);
  for (const x of [-h, h, ...o.posts])
    bm(x, o.yb + 0.15, x + rr(r, -0.02, 0.02), o.yt - 0.15, 0.18);
  if (o.rail !== undefined) {
    const X = [-h, ...o.posts, h].sort((a, b) => a - b);
    for (let i = 0; i + 1 < X.length; i++) {
      const m = (X[i] + X[i + 1]) / 2;
      if (o.skip.some(([a, b]) => m > a && m < b)) continue;
      const dy = rr(r, -0.02, 0.02);
      bm(X[i], o.rail + dy, X[i + 1], o.rail + dy * -1, 0.14, -0.012);
    }
  }
  for (const [x0, y0, x1, y1] of o.braces) {
    // naturally curved timber: two joined halves bowed outwards
    const mx = (x0 + x1) / 2 + (y1 - y0) * 0.06;
    const my = (y0 + y1) / 2 - (x1 - x0) * 0.06;
    bm(x0, y0, mx + (mx - x0) * 0.05, my + (my - y0) * 0.05, 0.14, -0.018);
    bm(mx, my, x1, y1, 0.14, -0.019);
  }
  if (o.gable) {
    const G = o.gable;
    const half = o.L / 2;
    const yc = o.yt + G * 0.48;
    const xc = half * 0.52 - 0.12;
    bm(-xc, yc, xc, yc, 0.15);
    bm(0, o.yt, 0, o.yt + G - 0.12, 0.16);
    for (const s of [-1, 1]) {
      bm(s * half * 0.62, o.yt, s * half * 0.62, o.yt + G * 0.3, 0.13, -0.014);
      bm(s * 0.05, yc - 0.1, s * half * 0.5, o.yt + 0.05, 0.12, -0.018);
    }
  }
}

/* ------------------------------------------------------------------ */
/* Stonework                                                          */
/* ------------------------------------------------------------------ */

/** Box used as the mortar core behind facing stones. */
function core(
  b: HouseMesh,
  cx: number,
  cz: number,
  hx: number,
  hz: number,
  y0: number,
  y1: number,
  lid = true,
): void {
  const P = (x: number, y: number, z: number) => V(cx + x * hx, y, cz + z * hz);
  for (let s = 0; s < 4; s++) {
    const a = (s * Math.PI) / 2;
    const n = V(Math.round(Math.sin(a)), 0, Math.round(Math.cos(a)));
    const t = V(n.z, 0, -n.x);
    const q = (e: number, y: number) => P(n.x + t.x * e, y, n.z + t.z * e);
    b.quad([q(-1, y0), q(1, y0), q(1, y1), q(-1, y1)], n, undefined, 1.2);
  }
  if (lid)
    b.quad(
      [P(-1, y1, 1), P(1, y1, 1), P(1, y1, -1), P(-1, y1, -1)],
      V(0, 1, 0),
      undefined,
      1.2,
    );
}

/** Uneven rubble plinth with proper corner stones. */
export function plinth(
  c: HouseCtx,
  hw: number,
  hd: number,
  yb: number,
  bot: number,
  out: number,
  course = 0.2,
): void {
  const { rng: r } = c;
  const b = c.B.stone;
  b.tint(MORTAR);
  b.ax = [0.2, 0, 0];
  core(b, 0, 0, hw + out - 0.045, hd + out - 0.045, bot - 0.4, yb - 0.02);
  const rows: [number, number][] = [];
  let y = yb;
  while (y > bot) {
    const h = course * rr(r, 0.85, 1.2);
    rows.push([y - h, h]);
    y -= h;
  }
  rows.forEach(([y0, h], k) => {
    for (let s = 0; s < 4; s++) {
      const L = (s % 2 ? hd : hw) + out;
      const off = (s % 2 ? hw : hd) + out;
      within(c, face((s * Math.PI) / 2, off), () => {
        const long = (k + s) % 2 === 0;
        const cw = long ? 0.46 : 0.27;
        b.tint(pick(r, STONES), 0.12, r);
        b.ax = [y0 + h / 2 - Math.max(bot, -0.3) * 0.5, 0, 0];
        // the corner stone belongs to the right end of each face
        b.block(
          V(L - cw / 2 + 0.01, y0 + h / 2, -(long ? 0.27 : 0.46) / 2 + 0.012),
          cw,
          h - 0.012,
          long ? 0.27 : 0.46,
          0.03,
          r,
          [-1, -1],
        );
        let x = -L + ((k + s + 3) % 2 === 0 ? 0.27 : 0.46);
        const end = L - cw;
        while (x < end - 0.08) {
          let w = rr(r, 0.24, 0.56);
          if (end - x - w < 0.2) w = end - x;
          b.tint(pick(r, STONES), 0.14, r);
          b.facing(
            x + w / 2,
            y0 + h / 2 + rr(r, -0.012, 0.012),
            rr(r, -0.012, 0.014),
            w - 0.016,
            h - 0.014,
            0.055,
            r,
          );
          x += w;
        }
      });
    }
  });
}

/** Chimney stack: coursed stones, leaning slightly, oversailing cap and clay pots. */
export function chimney(
  c: HouseCtx,
  cx: number,
  cz: number,
  sx: number,
  sz: number,
  bot: number,
  top: number,
  /** below this height the +x side is inside the house */
  hidden: number,
  pots: number,
): void {
  const { rng: r } = c;
  const b = c.B.stone;
  const lx = rr(r, -0.05, 0.02);
  const lz = rr(r, -0.06, 0.06);
  const at = (y: number) => {
    const k = Math.max(0, (y - hidden + 1.5) / 3);
    return V(cx + lx * k * k * 0.5, y, cz + lz * k * k * 0.5);
  };
  b.tint(MORTAR, 0.05, r);
  b.ax = [1, 0, 0];
  const mid = at(top);
  core(b, cx, cz, sx / 2 - 0.05, sz / 2 - 0.05, bot - 0.3, hidden, false);
  core(
    b,
    (cx + mid.x) / 2,
    (cz + mid.z) / 2,
    sx / 2 - 0.055,
    sz / 2 - 0.055,
    hidden - 0.2,
    top,
  );
  let y = bot;
  let k = 0;
  const course = (y0: number, h: number, grow: number) => {
    const o = at(y0 + h / 2);
    const X = sx / 2 + grow;
    const Z = sz / 2 + grow;
    const out = y0 > hidden;
    const jig = rr(r, -0.008, 0.008);
    b.ax = [y0 + h / 2 - bot - 0.2, 0, 0];
    for (const [ex, ez] of [
      [1, 1],
      [-1, 1],
      [-1, -1],
      [1, -1],
    ]) {
      if (ex > 0 && !out) continue;
      const long = (k + (ex * ez > 0 ? 0 : 1)) % 2 === 0;
      const w = long ? 0.36 : 0.22;
      const d = long ? 0.22 : 0.36;
      b.tint(pick(r, STONES), 0.13, r);
      soot(y0);
      b.block(
        V(o.x + ex * (X - w / 2) + jig, y0 + h / 2, o.z + ez * (Z - d / 2)),
        w,
        h - 0.012,
        d,
        0.028,
        r,
        [-ex, -ez],
      );
    }
    for (let s = 0; s < 4; s++) {
      if (s === 1 && !out) continue;
      const L = s % 2 ? Z : X;
      const off = s % 2 ? X : Z;
      // corner stones leave 0.22 or 0.36 on either end
      const long = s % 2 ? k % 2 === 1 : k % 2 === 0;
      const a = -L + (long === (s === 0 || s === 1) ? 0.22 : 0.36);
      const e = L - (long === (s === 0 || s === 1) ? 0.36 : 0.22);
      within(
        c,
        new THREE.Matrix4()
          .makeTranslation(o.x + jig, 0, o.z)
          .multiply(face((s * Math.PI) / 2, off)),
        () => {
          const n = e - a > 0.42 ? 2 : 1;
          const cut = n === 2 ? a + (e - a) * rr(r, 0.35, 0.65) : e;
          for (const [p, q] of n === 2
            ? [
                [a, cut],
                [cut, e],
              ]
            : [[a, e]]) {
            b.tint(pick(r, STONES), 0.14, r);
            soot(y0);
            b.facing(
              (p + q) / 2,
              y0 + h / 2,
              rr(r, -0.012, 0.008),
              q - p - 0.012,
              h - 0.014,
              0.05,
              r,
            );
          }
        },
      );
    }
    k++;
  };
  const soot = (h: number) =>
    b.color.multiplyScalar(1 - 0.45 * smooth(top - 1.1, top + 0.2, h));
  while (y < top - 0.1) {
    const h = rr(r, 0.2, 0.28);
    course(y, h, 0);
    y += h;
  }
  course(y, 0.13, 0.06);
  course(y + 0.13, 0.14, 0.02);
  const o = at(y);
  b.tint(MORTAR, 0.05, r);
  b.block(V(o.x, y + 0.27, o.z), sx - 0.08, 0.16, sz - 0.08, 0.07, r);
  const p = c.B.roofTile;
  for (let i = 0; i < pots; i++) {
    p.tint(pick(r, [0x9a6046, 0x8a5540, 0xa87352]), 0.1, r);
    p.ax = [9, 0, 1];
    const z = o.z + (pots === 1 ? 0 : (i - 0.5) * 0.46);
    const tilt = rr(r, -0.05, 0.05);
    const yy = y + 0.3;
    const H = i ? 0.42 : 0.52;
    const P = (t: number) => V(o.x + tilt * t, yy + H * t, z + tilt * 0.6 * t);
    p.tube(
      [P(0), P(0.12), P(0.78), P(0.82), P(0.94), P(1), P(0.99), P(0.7)],
      [0.155, 0.14, 0.115, 0.145, 0.145, 0.125, 0.09, 0.085],
      10,
      false,
      1.2,
    );
    // sooty mouth
    const dk = p.tint(0x120f0d).color.clone();
    const ci = p.vert(P(0.72), V(0, 1, 0), 0, 0, dk);
    const q: number[] = [];
    for (let n = 0; n <= 10; n++) {
      const a = (n / 10) * Math.PI * 2;
      q.push(
        p.vert(
          P(0.72).add(V(Math.cos(a) * 0.09, 0, Math.sin(a) * 0.09)),
          V(0, 1, 0),
          0,
          0,
          dk,
        ),
      );
    }
    for (let n = 0; n < 10; n++) p.tri(ci, q[n], q[n + 1]);
  }
}

/* ------------------------------------------------------------------ */
/* Boards and ivy                                                     */
/* ------------------------------------------------------------------ */

/** Vertical boarding on a face, each board its own piece of wood. */
export function boardWall(
  c: HouseCtx,
  L: number,
  yb: number,
  top: (x: number) => number,
  ops: Opening[],
  tones: readonly number[],
): void {
  const { rng: r } = c;
  const t = c.B.timber;
  // dark backing, seen through the gaps
  t.ax = [2, 0, 0];
  t.tint(0x17120e);
  const N = 8;
  for (let i = 0; i < N; i++) {
    const a = -L / 2 + (L * i) / N;
    const b = a + L / N;
    t.quad(
      [
        V(a, yb - 0.1, -0.03),
        V(b, yb - 0.1, -0.03),
        V(b, top(b), -0.03),
        V(a, top(a), -0.03),
      ],
      V(0, 0, 1),
    );
  }
  let x = -L / 2;
  while (x < L / 2 - 0.02) {
    let w = rr(r, 0.15, 0.27);
    if (L / 2 - x - w < 0.1) w = L / 2 - x;
    // boards are sawn to end at the openings
    for (const q of ops)
      for (const e of [q.x - q.w / 2, q.x + q.w / 2])
        if (e > x + 0.03 && e < x + w + 0.05) w = e - x;
    const cx = x + w / 2;
    const yT = Math.min(top(x + 0.01), top(x + w - 0.01)) + 0.03;
    const spans: [number, number][] = [];
    let y = yb - 0.06 + (r() < 0.12 ? rr(r, 0.05, 0.3) : rr(r, 0, 0.04));
    for (const q of ops)
      if (Math.abs(cx - q.x) < q.w / 2) {
        if (q.y > y + 0.02) spans.push([y, q.y]);
        y = Math.max(y, q.y + q.h);
      }
    if (yT > y + 0.02) spans.push([y, yT]);
    t.tint(pick(r, tones), 0.13, r);
    const age = rr(r, 0.1, 0.65);
    t.ax = [2, age, 0];
    const dz = rr(r, -0.006, 0.012);
    for (const [a, b] of spans)
      t.beam(
        V(cx + rr(r, -0.004, 0.004), a, dz),
        V(cx + rr(r, -0.004, 0.004), b, dz),
        w - rr(r, 0.006, 0.02),
        0.028,
        {
          rng: r,
          chamfer: 0.006,
          foot: 0.1,
          caps: a > yb + 0.1 || b < yT,
          seg: b - a > 1.5 ? 2 : 1,
          wob: 0.004,
        },
      );
    x += w;
  }
  t.ax = [2, 0, 0];
}

const IVY = [0x36481f, 0x2c3f1c, 0x435623, 0x51612c, 0x27371a];

/** Ivy climbing a face: stems walk upwards, leaves crowd around them. */
export function ivy(
  c: HouseCtx,
  roots: number[],
  yb: number,
  top: (x: number) => number,
  halfL: number,
  avoid: Opening[],
  leaves: number,
  reach = 1,
): void {
  const { rng: r } = c;
  const b = c.B.ivy;
  const blocked = (x: number, y: number, m: number) =>
    avoid.some(
      (q) =>
        Math.abs(x - q.x) < q.w / 2 + m && y > q.y - m && y < q.y + q.h + m,
    );
  const pts: { x: number; y: number; k: number }[] = [];
  for (const x0 of roots)
    for (let n = 0; n < 5; n++) {
      let x = x0 + rr(r, -0.15, 0.15);
      let y = yb - 0.4;
      let a = rr(r, -0.35, 0.35);
      const len = rr(r, 0.45, 1) * reach * (top(x0) - yb + 0.6);
      const P: THREE.Vector3[] = [];
      for (let s = 0; s < len; s += 0.07) {
        a += rr(r, -0.35, 0.35) - a * 0.06;
        if (blocked(x, y + 0.1, 0.08)) a += x > 0 ? 0.5 : -0.5;
        x += Math.sin(a) * 0.07;
        y += Math.cos(a) * 0.07;
        x = Math.max(-halfL, Math.min(halfL, x));
        if (y > top(x) - 0.1) break;
        if (blocked(x, y, 0.03)) continue;
        pts.push({ x, y, k: 1 - s / len });
        if (P.length === 0 || P[P.length - 1].distanceTo(V(x, y, 0.03)) > 0.3)
          P.push(V(x, y, 0.03));
      }
      if (P.length > 2) {
        b.tint(0x4a3b2a, 0.1, r);
        b.tube(
          P,
          P.map((_, i) => 0.016 * (1 - i / P.length) + 0.004),
          4,
          false,
        );
      }
    }
  if (!pts.length) return;
  for (let i = 0; i < leaves; i++) {
    const q = pick(r, pts);
    const sp = 0.1 + 0.2 * q.k;
    const x = q.x + (r() + r() - 1) * sp;
    const y = q.y + (r() + r() - 1) * sp;
    if (Math.abs(x) > halfL + 0.05 || blocked(x, y, 0.0) || y > top(x))
      continue;
    const s = rr(r, 0.035, 0.075);
    const z = rr(r, 0.03, 0.06 + 0.1 * q.k);
    const n = V(rr(r, -0.6, 0.6), rr(r, -0.1, 0.8), 1).normalize();
    const roll = rr(r, -0.8, 0.8);
    const d = V(Math.sin(roll), -Math.cos(roll), 0);
    d.addScaledVector(n, -d.dot(n)).normalize();
    const e = d.clone().cross(n);
    const o = V(x, y, z);
    b.tint(pick(r, IVY), 0.25, r);
    b.color.multiplyScalar(0.55 + 0.45 * Math.min(1, (z - 0.02) / 0.09));
    const P = (a: number, f: number, h: number) =>
      o
        .clone()
        .addScaledVector(e, a * s)
        .addScaledVector(d, f * s)
        .addScaledVector(n, h * s);
    const mk = (p: THREE.Vector3, k: number) =>
      b.vert(
        p,
        n
          .clone()
          .addScaledVector(e, k * 0.45)
          .normalize(),
        0,
        0,
      );
    // three-lobed leaf folded along the midrib
    const base = mk(P(0, -0.55, 0), 0);
    const tip = mk(P(0, 1.1, -0.25), 0);
    const L1 = mk(P(-0.95, -0.1, 0.18), -1);
    const R1 = mk(P(0.95, -0.1, 0.18), 1);
    const L2 = mk(P(-0.38, 0.32, 0.05), -1);
    const R2 = mk(P(0.38, 0.32, 0.05), 1);
    b.tri(base, L1, L2);
    b.tri(base, L2, tip);
    b.tri(base, tip, R2);
    b.tri(base, R2, R1);
  }
}
