import * as THREE from "three";
import type { Rng } from "./util";

/** Geometry helpers for hand-built looking architecture: chamfered beams, blocks, smooth surfaces. */

export const V = (x: number, y: number, z: number) =>
  new THREE.Vector3(x, y, z);
type V3 = THREE.Vector3;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function h3(x: number, y: number, z: number): number {
  let h =
    Math.imul(x | 0, 374761393) ^
    Math.imul(y | 0, 668265263) ^
    Math.imul(z | 0, 1440662683);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth value noise in [-1, 1]. */
export function noise3(x: number, y: number, z: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const s = (t: number) => t * t * (3 - 2 * t);
  const u = s(x - ix);
  const v = s(y - iy);
  const w = s(z - iz);
  const at = (a: number, b: number, c: number) => h3(ix + a, iy + b, iz + c);
  return (
    lerp(
      lerp(
        lerp(at(0, 0, 0), at(1, 0, 0), u),
        lerp(at(0, 1, 0), at(1, 1, 0), u),
        v,
      ),
      lerp(
        lerp(at(0, 0, 1), at(1, 0, 1), u),
        lerp(at(0, 1, 1), at(1, 1, 1), u),
        v,
      ),
      w,
    ) *
      2 -
    1
  );
}

export interface SurfaceOpts {
  /** direction the surface faces near grid point (refI, refJ), local space */
  out: V3;
  refI?: number;
  refJ?: number;
  uv: (i: number, j: number, p: V3) => [number, number];
  color?: (i: number, j: number, p: V3) => THREE.Color;
  aux?: (i: number, j: number, p: V3) => [number, number, number];
}

export interface BeamOpts {
  /** segments along the length */
  seg?: number;
  /** sideways wobble in metres */
  wob?: number;
  /** end width as a factor of the start width */
  taper?: number;
  up?: V3;
  rng?: Rng;
  /** chamfer size in metres */
  chamfer?: number;
  /** height of the local origin above the ground line (drives foot rot in the shader) */
  foot?: number;
  caps?: boolean;
}

/**
 * Accumulates merged geometry. Vertices carry a colour (the real albedo) and `aux`,
 * three numbers whose meaning depends on the material (see houseMats.ts).
 * Triangle winding is always taken from the vertex normals.
 */
export class HouseMesh {
  pos: number[] = [];
  nor: number[] = [];
  uv: number[] = [];
  col: number[] = [];
  aux: number[] = [];
  idx: number[] = [];
  m = new THREE.Matrix4();
  color = new THREE.Color(1, 1, 1);
  /** aux written for new vertices when a helper does not override it */
  ax: [number, number, number] = [0, 0, 0];
  private stack: THREE.Matrix4[] = [];
  private parts: number[] = [0];

  get empty(): boolean {
    return this.idx.length === 0;
  }
  get tris(): number {
    return this.idx.length / 3;
  }
  reset(m: THREE.Matrix4): void {
    this.stack.length = 0;
    this.m.copy(m);
  }
  push(m: THREE.Matrix4): void {
    this.stack.push(this.m.clone());
    this.m.multiply(m);
  }
  pop(): void {
    const p = this.stack.pop();
    if (p) this.m = p;
  }
  /** Close the index range of one building, so raycasts can skip the others. */
  endPart(): void {
    if (this.idx.length > this.parts[this.parts.length - 1])
      this.parts.push(this.idx.length);
  }
  tint(c: THREE.ColorRepresentation, jitter = 0, r?: Rng): this {
    this.color.set(c);
    if (jitter && r) this.color.multiplyScalar(1 + (r() - 0.5) * 2 * jitter);
    return this;
  }

  vert(
    p: V3,
    n: V3,
    u: number,
    v: number,
    c = this.color,
    a = this.ax,
  ): number {
    const i = this.pos.length / 3;
    const q = p.clone().applyMatrix4(this.m);
    const k = n.clone().transformDirection(this.m);
    this.pos.push(q.x, q.y, q.z);
    this.nor.push(k.x, k.y, k.z);
    this.uv.push(u, v);
    this.col.push(c.r, c.g, c.b);
    this.aux.push(a[0], a[1], a[2]);
    return i;
  }

  tri(a: number, b: number, c: number): void {
    const P = this.pos;
    const N = this.nor;
    const [i, j, k] = [a * 3, b * 3, c * 3];
    const ux = P[j] - P[i];
    const uy = P[j + 1] - P[i + 1];
    const uz = P[j + 2] - P[i + 2];
    const vx = P[k] - P[i];
    const vy = P[k + 1] - P[i + 1];
    const vz = P[k + 2] - P[i + 2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    if (nx * nx + ny * ny + nz * nz < 1e-14) return;
    const d =
      nx * (N[i] + N[j] + N[k]) +
      ny * (N[i + 1] + N[j + 1] + N[k + 1]) +
      nz * (N[i + 2] + N[j + 2] + N[k + 2]);
    if (d >= 0) this.idx.push(a, b, c);
    else this.idx.push(a, c, b);
  }
  quadI(a: number, b: number, c: number, d: number): void {
    this.tri(a, b, c);
    this.tri(a, c, d);
  }

  /** Flat quad with an explicit normal. */
  quad(P: V3[], n: V3, uvs?: [number, number][], tile = 2): void {
    const e = P[1].clone().sub(P[0]).normalize();
    const f = n.clone().cross(e);
    const id = P.map((p, i) => {
      const d = p.clone().sub(P[0]);
      const t = uvs ? uvs[i] : [d.dot(e) / tile, d.dot(f) / tile];
      return this.vert(p, n, t[0], t[1]);
    });
    this.tri(id[0], id[1], id[2]);
    if (P.length > 3) this.tri(id[0], id[2], id[3]);
  }

  /** Smooth (ni+1) x (nj+1) surface from a position function; normals from the grid itself. */
  surface(
    ni: number,
    nj: number,
    at: (i: number, j: number) => V3,
    o: SurfaceOpts,
  ): void {
    const P: V3[][] = [];
    for (let i = 0; i <= ni; i++) {
      P.push([]);
      for (let j = 0; j <= nj; j++) P[i].push(at(i, j));
    }
    const nrm = (i: number, j: number): V3 => {
      const a = P[Math.min(ni, i + 1)][j].clone().sub(P[Math.max(0, i - 1)][j]);
      const b = P[i][Math.min(nj, j + 1)].clone().sub(P[i][Math.max(0, j - 1)]);
      const n = a.cross(b);
      // a zero normal would turn into NaN pixels (and a bloom flash)
      return n.lengthSq() > 1e-16 ? n.normalize() : o.out.clone().normalize();
    };
    const ri = o.refI ?? ni >> 1;
    const rj = o.refJ ?? nj >> 1;
    const s = nrm(ri, rj).dot(o.out) < 0 ? -1 : 1;
    const base = this.pos.length / 3;
    for (let i = 0; i <= ni; i++)
      for (let j = 0; j <= nj; j++) {
        const p = P[i][j];
        const [u, v] = o.uv(i, j, p);
        this.vert(
          p,
          nrm(i, j).multiplyScalar(s),
          u,
          v,
          o.color ? o.color(i, j, p) : this.color,
          o.aux ? o.aux(i, j, p) : this.ax,
        );
      }
    const w = nj + 1;
    for (let i = 0; i < ni; i++)
      for (let j = 0; j < nj; j++) {
        const k = base + i * w + j;
        this.quadI(k, k + w, k + w + 1, k + 1);
      }
  }

  /**
   * Wooden member from a to b: chamfered, slightly crooked. Every member samples the grain
   * of one plank of the wood texture (planks are ~0.145 wide in u).
   */
  beam(a: V3, b: V3, w: number, h: number, o: BeamOpts = {}): void {
    const r = o.rng;
    const len = a.distanceTo(b);
    if (len < 1e-4) return;
    const dir = b.clone().sub(a).divideScalar(len);
    const up = o.up ?? (Math.abs(dir.y) > 0.95 ? V(0, 0, 1) : V(0, 1, 0));
    const side = up.clone().cross(dir).normalize();
    const up2 = dir.clone().cross(side).normalize();
    const seg = o.seg ?? (o.wob ? Math.max(1, Math.round(len / 1.1)) : 1);
    const ch = Math.min(o.chamfer ?? 0.014, w * 0.3, h * 0.3);
    const s1 = r ? r() * 50 : 0;
    const plank = [0.004, 0.152, 0.302, 0.448, 0.565, 0.712, 0.852][
      r ? Math.floor(r() * 6.999) : 1
    ];
    const kU = Math.min(0.42, 0.115 / (w + h + 3 * ch));
    const kV = Math.min(0.5, kU * 1.2);
    const v0 = r ? r() : 0;
    const vf = r && r() < 0.5 ? -1 : 1;
    const wob = o.wob ?? 0;
    const taper = o.taper ?? 1;
    const base = this.pos.length / 3;
    const foot = o.foot;
    for (let i = 0; i <= seg; i++) {
      const t = i / seg;
      const k = lerp(1, taper, t);
      const hw = (w / 2) * k;
      const hh = (h / 2) * k;
      const c = a.clone().lerp(b, t);
      if (wob) {
        const f = len * t * 0.9 + s1;
        c.addScaledVector(side, noise3(f, s1, 3) * wob);
        c.addScaledVector(up2, noise3(f, s1, 9) * wob);
      }
      const j = wob ? noise3(t * len * 2.3 + s1, 5, s1) * ch * 0.7 : 0;
      const X = hw + j;
      const Y = hh - j;
      // two vertices per edge, each keeping the normal of its own face
      const ring: [number, number, number, number][] = [
        [-X + ch, -Y, 0, -1],
        [X - ch, -Y, 0, -1],
        [X, -Y + ch, 1, 0],
        [X, Y - ch, 1, 0],
        [X - ch, Y, 0, 1],
        [-X + ch, Y, 0, 1],
        [-X, Y - ch, -1, 0],
        [-X, -Y + ch, -1, 0],
      ];
      const e = ch * 1.4;
      const S = [0, w, w + e, w + h + e, w + h + 2 * e, h + 2 * e, h + e, e];
      ring.forEach(([x, y, nx, ny], q) => {
        const p = c.clone().addScaledVector(side, x).addScaledVector(up2, y);
        const n = V(0, 0, 0).addScaledVector(side, nx).addScaledVector(up2, ny);
        this.vert(
          p,
          n,
          plank + S[q] * kU,
          v0 + vf * t * len * kV,
          this.color,
          foot === undefined ? this.ax : [p.y - foot, this.ax[1], this.ax[2]],
        );
      });
    }
    for (let i = 0; i < seg; i++)
      for (let q = 0; q < 8; q++) {
        const k = base + i * 8;
        const q1 = (q + 1) % 8;
        this.quadI(k + q, k + q1, k + 8 + q1, k + 8 + q);
      }
    if (o.caps === false) return;
    const dark = this.color.clone().multiplyScalar(0.8);
    for (const e of [0, 1]) {
      const from = base + e * seg * 8;
      const n = dir.clone().multiplyScalar(e ? 1 : -1);
      const kN = n.clone().transformDirection(this.m);
      const id: number[] = [];
      for (let q = 0; q < 8; q++) {
        const k = from + q;
        id.push(this.pos.length / 3);
        this.pos.push(...this.pos.slice(k * 3, k * 3 + 3));
        this.nor.push(kN.x, kN.y, kN.z);
        this.uv.push(plank + 0.05 + q * 0.004, v0 + (q % 4) * 0.01);
        this.col.push(dark.r, dark.g, dark.b);
        this.aux.push(...this.aux.slice(k * 3, k * 3 + 3));
      }
      for (let q = 1; q < 7; q++) this.tri(id[0], id[q], id[q + 1]);
    }
  }

  /** Axis-aligned member; the grain runs along the longest side. */
  bar(
    cx: number,
    cy: number,
    cz: number,
    sx: number,
    sy: number,
    sz: number,
    o: BeamOpts = {},
  ): void {
    if (sx >= sy && sx >= sz)
      this.beam(V(cx - sx / 2, cy, cz), V(cx + sx / 2, cy, cz), sz, sy, o);
    else if (sy >= sz)
      this.beam(V(cx, cy - sy / 2, cz), V(cx, cy + sy / 2, cz), sx, sz, o);
    else this.beam(V(cx, cy, cz - sz / 2), V(cx, cy, cz + sz / 2), sx, sy, o);
  }

  /**
   * Rounded stone block, 44 triangles. `hide` = signs of the x and z faces that are
   * buried in the wall and left out.
   */
  block(
    c: V3,
    sx: number,
    sy: number,
    sz: number,
    ch: number,
    r: Rng,
    hide?: [number, number],
  ): void {
    const u0 = r() * 7;
    const v0 = r() * 7;
    const ids: number[][] = [];
    const sg = [-1, 1];
    for (const x of sg)
      for (const y of sg)
        for (const z of sg) {
          const j = () => 1 + (r() - 0.5) * 0.17;
          const X = (sx / 2) * j();
          const Y = (sy / 2) * j();
          const Z = (sz / 2) * j();
          const mk = (px: number, py: number, pz: number, n: V3) => {
            n.addScaledVector(V(x, y, z), 0.28).normalize();
            const p = V(c.x + px, c.y + py, c.z + pz);
            const uv =
              Math.abs(n.y) > 0.7
                ? [p.x, p.z]
                : Math.abs(n.x) > 0.7
                  ? [p.z, p.y]
                  : [p.x, p.y];
            return this.vert(p, n, (uv[0] + u0) * 0.8, (uv[1] + v0) * 0.8);
          };
          ids.push([
            mk(x * X, y * (Y - ch), z * (Z - ch), V(x, 0, 0)),
            mk(x * (X - ch), y * Y, z * (Z - ch), V(0, y, 0)),
            mk(x * (X - ch), y * (Y - ch), z * Z, V(0, 0, z)),
          ]);
        }
    const I = (x: number, y: number, z: number) => x * 4 + y * 2 + z;
    for (const s of [0, 1]) {
      const f = (ax: number, g: (a: number, b: number) => number) =>
        this.quadI(
          ids[g(0, 0)][ax],
          ids[g(1, 0)][ax],
          ids[g(1, 1)][ax],
          ids[g(0, 1)][ax],
        );
      if (hide?.[0] !== s * 2 - 1) f(0, (a, b) => I(s, a, b));
      f(1, (a, b) => I(a, s, b));
      if (hide?.[1] !== s * 2 - 1) f(2, (a, b) => I(a, b, s));
    }
    for (const a of [0, 1])
      for (const b of [0, 1]) {
        const e = (p: number, q: number, A: number, B: number) =>
          this.quadI(ids[p][A], ids[q][A], ids[q][B], ids[p][B]);
        const hx = (q: number) => hide?.[0] === q * 2 - 1;
        const hz = (q: number) => hide?.[1] === q * 2 - 1;
        if (!hz(b)) e(I(0, a, b), I(1, a, b), 1, 2);
        if (!hx(a) && !hz(b)) e(I(a, 0, b), I(a, 1, b), 0, 2);
        if (!hx(a)) e(I(a, b, 0), I(a, b, 1), 0, 1);
      }
    ids.forEach((q, i) => {
      if (hide && (hide[0] === (i >> 2) * 2 - 1 || hide[1] === (i & 1) * 2 - 1))
        return;
      this.tri(q[0], q[1], q[2]);
    });
  }

  /**
   * Stone facing on a wall: front plus chamfers only (14 triangles).
   * Centre (cx, cy), outer face at z, facing +z of the current frame.
   */
  facing(
    cx: number,
    cy: number,
    z: number,
    w: number,
    h: number,
    depth: number,
    r: Rng,
  ): void {
    const u0 = r() * 7;
    const v0 = r() * 7;
    const o: V3[] = [];
    for (const [x, y] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ])
      o.push(
        V(
          cx + (x * w * (0.88 + r() * 0.17)) / 2,
          cy + (y * h * (0.82 + r() * 0.26)) / 2,
          0,
        ),
      );
    const bev = Math.min(w, h) * (0.17 + r() * 0.12);
    const mk = (p: V3, n: V3) =>
      this.vert(p, n, (p.x + u0) * 0.8, (p.y + v0) * 0.8);
    const F: number[] = [];
    const E: number[][] = [];
    o.forEach((p, i) => {
      const sx = i === 1 || i === 2 ? 1 : -1;
      const sy = i >= 2 ? 1 : -1;
      const zf = z + (r() - 0.5) * 0.03;
      F.push(
        mk(
          V(p.x - sx * bev, p.y - sy * bev, zf),
          V(sx * 0.2, sy * 0.2, 1).normalize(),
        ),
      );
      E.push([
        mk(
          V(p.x - sx * bev * 0.7, p.y, z - depth),
          V(sx * 0.2, sy, 0.45).normalize(),
        ),
        mk(
          V(p.x, p.y - sy * bev * 0.7, z - depth),
          V(sx, sy * 0.2, 0.45).normalize(),
        ),
      ]);
    });
    this.quadI(F[0], F[1], F[2], F[3]);
    this.quadI(F[0], F[1], E[1][0], E[0][0]);
    this.quadI(F[1], F[2], E[2][1], E[1][1]);
    this.quadI(F[2], F[3], E[3][0], E[2][0]);
    this.quadI(F[3], F[0], E[0][1], E[3][1]);
    for (let i = 0; i < 4; i++) this.tri(F[i], E[i][0], E[i][1]);
  }

  /** Tube through points with per-point radius. */
  tube(P: V3[], R: number[], seg = 7, capEnds = true, tile = 1): void {
    const base = this.pos.length / 3;
    let along = 0;
    P.forEach((p, i) => {
      const d = P[Math.min(P.length - 1, i + 1)]
        .clone()
        .sub(P[Math.max(0, i - 1)])
        .normalize();
      const t = Math.abs(d.y) < 0.9 ? V(0, 1, 0) : V(1, 0, 0);
      const u = d.clone().cross(t).normalize();
      const w = d.clone().cross(u).normalize();
      if (i) along += p.distanceTo(P[i - 1]);
      for (let k = 0; k <= seg; k++) {
        const an = (k / seg) * Math.PI * 2;
        const n = u
          .clone()
          .multiplyScalar(Math.cos(an))
          .addScaledVector(w, Math.sin(an));
        this.vert(
          p.clone().addScaledVector(n, R[i]),
          n,
          (an * R[i]) / tile,
          along / tile,
        );
      }
    });
    const w = seg + 1;
    for (let i = 0; i < P.length - 1; i++)
      for (let k = 0; k < seg; k++) {
        const q = base + i * w + k;
        this.quadI(q, q + 1, q + w + 1, q + w);
      }
    if (!capEnds) return;
    for (const e of [0, P.length - 1]) {
      const n = P[e]
        .clone()
        .sub(P[e ? e - 1 : 1])
        .normalize();
      const c = this.vert(P[e], n, 0, 0);
      const ring: number[] = [];
      const b = base + e * w;
      const kN = n.clone().transformDirection(this.m);
      for (let k = 0; k <= seg; k++) {
        const s = (b + k) * 3;
        ring.push(this.pos.length / 3);
        this.pos.push(this.pos[s], this.pos[s + 1], this.pos[s + 2]);
        this.nor.push(kN.x, kN.y, kN.z);
        this.uv.push(k * 0.02, 0.05);
        this.col.push(this.color.r, this.color.g, this.color.b);
        this.aux.push(...this.ax);
      }
      for (let k = 0; k < seg; k++) this.tri(c, ring[k], ring[k + 1]);
    }
  }

  /** Thin tapered blade (one triangle, seen from both sides). */
  blade(p: V3, d: V3, side: V3, w: number, n: V3, v = 0): void {
    const u = p.x * 0.6 + p.z * 0.6;
    const a = this.vert(p.clone().addScaledVector(side, w / 2), n, u, v);
    const b = this.vert(
      p.clone().addScaledVector(side, -w / 2),
      n,
      u + 0.01,
      v,
    );
    const c = this.vert(p.clone().add(d), n, u, v + d.length() * 0.6);
    this.tri(a, b, c);
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    const f = (a: number[], n: number) =>
      new THREE.Float32BufferAttribute(a, n);
    g.setAttribute("position", f(this.pos, 3));
    g.setAttribute("normal", f(this.nor, 3));
    g.setAttribute("uv", f(this.uv, 2));
    g.setAttribute("color", f(this.col, 3));
    g.setAttribute("aux", f(this.aux, 3));
    g.setIndex(new THREE.Uint32BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }

  /**
   * Mesh with a cheap raycast: triangles are sorted into ~1.2 m cells per building and
   * only the cells the ray crosses are tested (arrows raycast every frame).
   */
  mesh(mat: THREE.Material): THREE.Mesh | null {
    if (this.empty) return null;
    this.endPart();
    interface Range {
      start: number;
      count: number;
      box: THREE.Box3;
    }
    const parts: { box: THREE.Box3; cells: Range[] }[] = [];
    const sorted: number[] = [];
    const p = V(0, 0, 0);
    const P = this.pos;
    for (let k = 0; k + 1 < this.parts.length; k++) {
      const cells = new Map<string, number[]>();
      for (let i = this.parts[k]; i < this.parts[k + 1]; i += 3) {
        const [a, b, c] = [this.idx[i], this.idx[i + 1], this.idx[i + 2]];
        const at = (o: number) =>
          Math.floor((P[a * 3 + o] + P[b * 3 + o] + P[c * 3 + o]) / 3.6);
        const key = `${at(0)},${at(1)},${at(2)}`;
        let l = cells.get(key);
        if (!l) cells.set(key, (l = []));
        l.push(a, b, c);
      }
      const part = { box: new THREE.Box3(), cells: [] as Range[] };
      for (const l of cells.values()) {
        const box = new THREE.Box3();
        for (const v of l)
          box.expandByPoint(p.set(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]));
        part.cells.push({ start: sorted.length, count: l.length, box });
        part.box.union(box);
        for (const v of l) sorted.push(v);
      }
      parts.push(part);
    }
    this.idx = sorted;
    const geo = this.build();
    const mesh = new THREE.Mesh(geo, mat);
    const hit = V(0, 0, 0);
    // vertices are already in world space and the village never moves
    const meets = (rc: THREE.Raycaster, box: THREE.Box3) =>
      box.containsPoint(rc.ray.origin) ||
      (rc.ray.intersectBox(box, hit) !== null &&
        hit.distanceTo(rc.ray.origin) <= rc.far);
    mesh.raycast = function (rc, out) {
      for (const part of parts) {
        if (!meets(rc, part.box)) continue;
        for (const q of part.cells) {
          if (!meets(rc, q.box)) continue;
          geo.setDrawRange(q.start, q.count);
          THREE.Mesh.prototype.raycast.call(mesh, rc, out);
        }
      }
      geo.setDrawRange(0, Infinity);
    };
    return mesh;
  }
}
