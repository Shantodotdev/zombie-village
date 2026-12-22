import * as THREE from "three";
import { HouseMesh, V } from "./house-mesh";
import { mulberry32, type Rng } from "./util";

/**
 * The leaf of a front door in pieces. Every board is made of segments that meet in a torn
 * surface, so that whole it looks sawn from one plank, and broken it shows splinters and raw
 * wood on both sides. All pieces live in one geometry; doors.ts says which of them are there.
 */

export type PartKind =
  | "low" // foot of a board, held by the lower ledge
  | "mid" // the free stretch between the ledges, first to go
  | "top" // head of a board, held by the upper ledge
  | "back" // ledges and the bar behind the boards, in halves
  | "bar"
  | "iron"
  | "ring"
  | "stub" // what stays on the frame when the rest is gone
  | "shard" // loose splinters
  | "rough"; // boards nailed across by the player

export interface Part {
  kind: PartKind;
  /** Which board it belongs to; for `back` and `bar` 0 = hinge half, 1 = latch half. */
  board: number;
  /** Ranges of vertices and indices. */
  v0: number;
  v1: number;
  i0: number;
  i1: number;
  /** Middle and half extents (across, up, out), door shut, world space. */
  at: THREE.Vector3;
  half: THREE.Vector3;
  /** Lower break, where a cracked stretch folds inwards. */
  fold: THREE.Vector3;
}

export interface Leaf {
  parts: Part[];
  geometry: THREE.BufferGeometry;
  /** Colours and `aux` with the torn wood showing; the geometry starts out painted. */
  rawColor: Float32Array;
  rawAux: Float32Array;
  boards: number;
}

export interface BoardLook {
  x0: number;
  x1: number;
  z: number;
  color: THREE.Color;
  age: number;
  plank: number;
  v0: number;
  vf: number;
}

export interface LeafSpec {
  /** Middle of the door, foot of the boards, face of the boards' middle. */
  x: number;
  y: number;
  z: number;
  width: number;
  height: number;
  boards: BoardLook[];
  /** Straps, one call each: upper = 1, lower = 0; and the handle. */
  strap: (m: HouseMesh, upper: number) => void;
  ring: (m: HouseMesh) => void;
  seed: number;
}

const THICK = 0.045;
/** Fresh wood under the weathered skin. */
const PALE = new THREE.Color(0xa87c4a);

/** `aux` of torn wood: dry, not weathered. */
const RAW: [number, number, number] = [2, 0.1, 0];

/** A torn end: heights across the board, at the front, in the core and at the back. */
interface Break {
  y: number;
  u: number[];
  rows: [number[], number[], number[]];
  /** How far the skin has come off beyond the edge. */
  bare: number[];
}

/** Uneven columns across a board; both breaks of one stretch must share them. */
function columns(r: Rng, n: number): number[] {
  const u = [0];
  for (let k = 0; k < n; k++) u.push(u[k]! + 0.35 + r() * r() * 1.9);
  return u.map((v) => v / u[n]!);
}

function tear(
  r: Rng,
  y: number,
  u: number[],
  amp: number,
  spike: number,
): Break {
  const n = u.length - 1;
  // it breaks across in steps, and splits along the grain between them
  let step = 0;
  const h = u.map(() => {
    if (r() < 0.35) step = (r() - 0.5) * 2.4 * amp;
    return step + (r() - 0.5) * (r() < 0.3 ? 3.4 : 1.1) * amp;
  });
  // one or two long splinters
  for (let i = spike > 0 ? 1 + Math.floor(r() * 2) : 0; i > 0; i--) {
    const k = 1 + Math.floor(r() * (n - 1));
    h[k] = (r() < 0.5 ? -1 : 1) * spike * (0.55 + r() * 0.45);
  }
  const lean = (r() - 0.5) * amp * 3;
  const base = (k: number) => y + h[k]! + lean * (u[k]! - 0.5);
  return {
    y,
    u,
    rows: [
      u.map((_, k) => base(k) + (r() - 0.5) * 0.01),
      u.map((_, k) => base(k) + h[k]! * 0.3 + (r() - 0.5) * 0.035),
      u.map((_, k) => base(k) + (r() - 0.5) * 0.03),
    ],
    bare: u.map(() => 0.006 + r() * r() * 0.05),
  };
}

const straight = (like: Break | null, y: number): Break => {
  const u = like?.u ?? [0, 1];
  const row = u.map(() => y);
  return { y, u, rows: [row, row, row], bare: u.map(() => 0) };
};

class Maker {
  readonly parts: Part[] = [];
  /** Colour and age of vertices that are torn wood only once the board has broken. */
  private skins: { v: number; c: THREE.Color; a: [number, number, number] }[] =
    [];

  constructor(readonly m: HouseMesh) {}

  part(kind: PartKind, board: number, make: () => void): Part {
    const { m } = this;
    const v0 = m.pos.length / 3;
    const i0 = m.idx.length;
    make();
    const inv = m.m.clone().invert();
    const box = new THREE.Box3();
    const p = new THREE.Vector3();
    for (let i = v0; i < m.pos.length / 3; i++)
      box.expandByPoint(
        p
          .set(m.pos[i * 3]!, m.pos[i * 3 + 1]!, m.pos[i * 3 + 2]!)
          .applyMatrix4(inv),
      );
    const at = box.getCenter(new THREE.Vector3());
    const half = box.getSize(new THREE.Vector3()).multiplyScalar(0.5);
    const fold = V(at.x, box.min.y, at.z).applyMatrix4(m.m);
    const o: Part = {
      kind,
      board,
      v0,
      v1: m.pos.length / 3,
      i0,
      i1: m.idx.length,
      at: at.applyMatrix4(m.m),
      half,
      fold,
    };
    this.parts.push(o);
    return o;
  }

  /** The stretch of a board between two ends; either may be torn. */
  stretch(
    l: BoardLook,
    r: Rng,
    lo: Break | number,
    hi: Break | number,
    thick = THICK,
    foot?: number,
  ): void {
    const { m } = this;
    const tornLo = typeof lo !== "number";
    const tornHi = typeof hi !== "number";
    const A = tornLo ? lo : straight(tornHi ? hi : null, lo);
    const B = tornHi ? hi : straight(A, hi as number);
    // both ends need the same columns; the finer one leads
    const u = tornLo ? A.u : B.u;
    const at = (row: number[], from: number[], x: number) => {
      let k = 0;
      while (k < from.length - 2 && from[k + 1]! < x) k++;
      const t = (x - from[k]!) / (from[k + 1]! - from[k]! || 1);
      return row[k]! + (row[k + 1]! - row[k]!) * Math.min(1, Math.max(0, t));
    };
    const w = l.x1 - l.x0;
    const ch = Math.min(0.009, w * 0.2, thick * 0.25);
    const kU = Math.min(0.42, 0.115 / (w + thick + 3 * ch));
    const kV = Math.min(0.5, kU * 1.2);
    const hz = thick / 2;
    interface Pt {
      x: number;
      z: number;
      n: THREE.Vector3;
      s: number;
      lo: number;
      hi: number;
      bl: number;
      bh: number;
    }
    const ring: Pt[] = [];
    const side = (row: 0 | 2, back: boolean) => {
      const cols = back ? [...u].reverse() : u;
      for (const t of cols)
        ring.push({
          x: l.x0 + ch + (w - 2 * ch) * t,
          z: back ? -hz : hz,
          n: V(0, 0, back ? -1 : 1),
          s: 0,
          lo: at(A.rows[row], A.u, t),
          hi: at(B.rows[row], B.u, t),
          bl: at(A.bare, A.u, t),
          bh: at(B.bare, B.u, t),
        });
    };
    const flank = (x: number, t: number, first: 0 | 2) => {
      for (const row of [first, 2 - first] as (0 | 2)[])
        ring.push({
          x,
          z: row === 0 ? hz - ch : -hz + ch,
          n: V(t ? 1 : -1, 0, 0),
          s: 0,
          lo: at(A.rows[row], A.u, t),
          hi: at(B.rows[row], B.u, t),
          bl: at(A.bare, A.u, t),
          bh: at(B.bare, B.u, t),
        });
    };
    const n = u.length;
    side(0, false);
    flank(l.x1, 1, 0);
    side(2, true);
    flank(l.x0, 0, 2);
    ring.forEach((p, i) => {
      const q = ring[i - 1];
      if (q) p.s = q.s + Math.hypot(p.x - q.x, p.z - q.z);
    });
    const paint = l.color;
    const uv = (p: Pt, y: number): [number, number] => [
      l.plank + p.s * kU,
      l.v0 + l.vf * y * kV,
    ];
    const old = (y: number): [number, number, number] => [
      foot === undefined ? 2 : y - foot,
      l.age,
      0,
    ];
    const pale = PALE.clone().multiplyScalar(0.8 + r() * 0.35);
    // rows of vertices up the board: torn edge, end of the bare strip (twice), and so on
    const rows: { y: (p: Pt) => number; bare: boolean }[] = [];
    if (tornLo)
      rows.push(
        { y: (p) => p.lo, bare: true },
        { y: (p) => p.lo + p.bl, bare: true },
        { y: (p) => p.lo + p.bl, bare: false },
      );
    else rows.push({ y: (p) => p.lo, bare: false });
    if (tornHi)
      rows.push(
        { y: (p) => p.hi - p.bh, bare: false },
        { y: (p) => p.hi - p.bh, bare: true },
        { y: (p) => p.hi, bare: true },
      );
    else rows.push({ y: (p) => p.hi, bare: false });
    const ids = rows.map((row) =>
      ring.map((p) => {
        const y = row.y(p);
        const t = uv(p, y);
        const id = m.vert(V(p.x, y, l.z + p.z), p.n, t[0], t[1], paint, old(y));
        if (row.bare)
          this.skins.push({
            v: id,
            c: pale.clone().multiplyScalar(0.8 + r() * 0.35),
            a: RAW,
          });
        return id;
      }),
    );
    for (let j = 0; j + 1 < rows.length; j++) {
      if (rows[j]!.bare !== rows[j + 1]!.bare) continue; // the same height twice
      for (let i = 0; i < ring.length; i++) {
        const k = (i + 1) % ring.length;
        m.quadI(ids[j]![i]!, ids[j]![k]!, ids[j + 1]![k]!, ids[j + 1]![i]!);
      }
    }
    // the ends
    const shut = paint.clone().multiplyScalar(0.6);
    const cap = (e: Break, torn: boolean, up: 1 | -1, y: (p: Pt) => number) => {
      const P = ring.map((p) => V(p.x, y(p), l.z + p.z));
      const face = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
        const q = b.clone().sub(a).cross(c.clone().sub(a));
        if (q.lengthSq() < 1e-14) return;
        q.normalize();
        if (q.y * up < 0) q.negate();
        const col = pale.clone().multiplyScalar(0.62 + r() * 0.55);
        const id = [a, b, c].map((v) =>
          m.vert(
            v,
            q,
            l.plank + (v.x - l.x0 + (v.z - l.z)) * kU * 1.6,
            l.v0 + v.y * kV,
            shut,
            old(v.y),
          ),
        );
        if (torn) for (const v of id) this.skins.push({ v, c: col, a: RAW });
        m.tri(id[0]!, id[1]!, id[2]!);
      };
      if (!torn) {
        for (let i = 1; i + 1 < P.length; i++) face(P[0]!, P[i]!, P[i + 1]!);
        return;
      }
      const core = u.map((t, k) =>
        V(
          l.x0 + ch + (w - 2 * ch) * t,
          at(e.rows[1], e.u, t),
          l.z + (((k * 7) % 5) / 5 - 0.4) * thick * 0.4,
        ),
      );
      const back = (k: number) => P[n + 2 + (n - 1 - k)]!;
      for (let k = 0; k + 1 < n; k++) {
        face(P[k]!, P[k + 1]!, core[k + 1]!);
        face(P[k]!, core[k + 1]!, core[k]!);
        face(core[k]!, core[k + 1]!, back(k + 1));
        face(core[k]!, back(k + 1), back(k));
      }
      const R = [P[n - 1]!, P[n]!, P[n + 1]!, back(n - 1)];
      const L = [back(0), P[2 * n + 2]!, P[2 * n + 3]!, P[0]!];
      for (let i = 0; i < 3; i++) {
        face(R[i]!, R[i + 1]!, core[n - 1]!);
        face(L[i]!, L[i + 1]!, core[0]!);
      }
    };
    cap(A, tornLo, -1, (p) => p.lo);
    cap(B, tornHi, 1, (p) => p.hi);
  }

  finish(boards: number): Leaf {
    const geometry = this.m.build();
    const color = geometry.getAttribute("color").array as Float32Array;
    const aux = geometry.getAttribute("aux").array as Float32Array;
    const rawColor = color.slice();
    const rawAux = aux.slice();
    for (const s of this.skins) {
      rawColor.set([s.c.r, s.c.g, s.c.b], s.v * 3);
      rawAux.set(s.a, s.v * 3);
    }
    for (const n of ["position", "normal", "color", "aux"])
      (geometry.getAttribute(n) as THREE.BufferAttribute).setUsage(
        THREE.DynamicDrawUsage,
      );
    return { parts: this.parts, geometry, rawColor, rawAux, boards };
  }
}

/** Quarter turn: what runs up the board now runs across the door. */
const LYING = new THREE.Matrix4().makeRotationZ(-Math.PI / 2);

/** `m` stands in the frame of the wall: x along it, y up, z out. */
export function buildLeaf(m: HouseMesh, s: LeafSpec): Leaf {
  const r = mulberry32(s.seed);
  const mk = new Maker(m);
  const rr = (a: number, b: number) => a + (b - a) * r();
  const top = s.y + s.height;
  const last = s.boards.length - 1;
  s.boards.forEach((b, i) => {
    // clear of the ledges, and on the latch side of the handle
    const a = s.y + (i === last ? rr(0.58, 0.68) : rr(0.55, 0.82));
    const c =
      i === last
        ? s.y + rr(1.24, 1.36)
        : Math.min(a + rr(0.4, 0.66), s.y + 1.42);
    const u = columns(r, 11);
    const A = tear(r, a, u, 0.022, 0.11);
    const C = tear(r, c, u, 0.022, 0.11);
    const foot = s.y - 0.14;
    mk.part("low", i, () => mk.stretch(b, r, s.y, A, THICK, foot));
    mk.part("mid", i, () => mk.stretch(b, r, A, C, THICK, foot));
    mk.part("top", i, () => mk.stretch(b, r, C, top, THICK, foot));
  });

  const dull = s.boards[0]!.color.clone().lerp(new THREE.Color(0x3c2d20), 0.6);
  const plank = [0.004, 0.152, 0.302, 0.448, 0.565, 0.712, 0.852];
  const look = (
    x0: number,
    x1: number,
    z: number,
    color: THREE.Color,
    age = 0.2,
  ): BoardLook => ({
    x0,
    x1,
    z,
    color: color.clone().multiplyScalar(rr(0.85, 1.15)),
    age,
    plank: plank[Math.floor(r() * 6.99)]!,
    v0: r(),
    vf: r() < 0.5 ? -1 : 1,
  });

  // ledges and the bar, lying: "up the board" is across the door from the hinge side
  const split = s.boards[3]!.x0;
  const w = s.width;
  for (const [y, h, t, z, kind] of [
    [0.38, 0.13, 0.035, -0.041, "back"],
    [s.height - 0.32, 0.13, 0.035, -0.041, "back"],
    [1.12, 0.11, 0.075, -0.115, "bar"],
  ] as const) {
    m.push(new THREE.Matrix4().makeTranslation(s.x - w / 2, s.y + y, s.z + z));
    m.push(LYING);
    const l = look(-h / 2, h / 2, 0, dull);
    const cut =
      kind === "bar"
        ? w * rr(0.4, 0.6)
        : split - (s.x - w / 2) + rr(-0.03, 0.03);
    const T = tear(r, cut, columns(r, 8), 0.03, 0.13);
    const parts = [
      mk.part(kind, 0, () => mk.stretch(l, r, 0, T, t)),
      mk.part(kind, 1, () => mk.stretch(l, r, T, w, t)),
    ];
    m.pop();
    m.pop();
    // extents in the frame of the door
    for (const p of parts) p.half.set(p.half.y, p.half.x, p.half.z);
  }

  mk.part("iron", 0, () => s.strap(m, 0));
  mk.part("iron", 1, () => s.strap(m, 1));
  mk.part("ring", last, () => s.ring(m));

  // left on the frame: slivers under the hinges and by the latch
  const b0 = s.boards[0]!;
  const b4 = s.boards[last]!;
  const stub = (b: BoardLook, x0: number, x1: number, a: number, c: number) => {
    const u = columns(r, 5);
    mk.part("stub", 0, () =>
      mk.stretch(
        { ...b, x0, x1 },
        r,
        tear(r, s.y + a, u, 0.03, 0.12),
        tear(r, s.y + c, u, 0.03, 0.16),
      ),
    );
  };
  stub(b0, b0.x0, b0.x0 + 0.1, 0.24, 0.62);
  stub(b0, b0.x0, b0.x0 + 0.075, 1.42, 1.74);
  stub(b4, b4.x1 - 0.045, b4.x1, 1.0, 1.24);

  for (let i = 0; i < 12; i++) {
    const b = s.boards[i % s.boards.length]!;
    const l = rr(0.05, 0.15);
    const m0 = rr(0.25, 0.75);
    const wide = rr(0.018, 0.05);
    const x = s.x + rr(-0.1, 0.1);
    const y = s.y + 1.1;
    const lo = tear(r, y - l, [0, m0, 1], 0.01, 0);
    const hi = tear(r, y + l, [0, m0, 1], 0.01, 0);
    for (const row of lo.rows) row[1] = row[1]! - l * rr(0.3, 0.9);
    for (const row of hi.rows) row[1] = row[1]! + l * rr(0.3, 0.9);
    lo.bare.fill(l * rr(0.1, 0.9));
    hi.bare.fill(l * rr(0.1, 0.9));
    mk.part("shard", 0, () =>
      mk.stretch({ ...b, x0: x, x1: x + wide }, r, lo, hi, rr(0.012, 0.03)),
    );
  }

  // whatever was at hand, sawn to length
  const mid = s.y + 1;
  for (let i = 0; i < 6; i++) {
    const h = rr(0.12, 0.17);
    const color = new THREE.Color([0x7d6547, 0x6a5a47, 0x8a7250][i % 3]);
    mk.part("rough", i, () => {
      const l = rr(0.84, 0.9);
      m.push(
        new THREE.Matrix4().makeTranslation(s.x - l / 2, mid, s.z + 0.068),
      );
      m.push(LYING);
      mk.stretch(look(-h / 2, h / 2, 0, color, 0.4), r, 0, l, 0.026);
      m.pop();
      m.pop();
      m.tint(0x2b2724);
      m.ax = [2, 0, 1];
      for (const e of [-1, 1])
        for (const k of [-1, 1])
          m.bar(
            s.x + e * (l / 2 - rr(0.05, 0.09)),
            mid + k * h * rr(0.15, 0.3),
            s.z + 0.083,
            0.014,
            0.014,
            0.008,
            { chamfer: 0.003 },
          );
      m.ax = [2, 0, 0];
    });
  }
  return mk.finish(s.boards.length);
}
