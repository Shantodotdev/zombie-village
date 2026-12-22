import * as THREE from "three";

/**
 * Where a body comes apart. For every template this works out, once per cut, the body without
 * the part, the part by itself, and the raw flesh that closes both ends.
 */
export const CUT_NAMES = [
  "head",
  "arm_l",
  "arm_r",
  "fore_l",
  "fore_r",
  "shin_l",
  "shin_r",
] as const;
export type Cut = (typeof CUT_NAMES)[number];

export interface CutSpec {
  /** The joint it comes off at; everything below goes with it. */
  bone: string;
  /** Far end of the part. */
  tip: string;
  /** Bone that stays, and the bodies of the ragdoll that are lost. */
  stump: string;
  parts: string[];
  /** Flesh further than this from the joint is not part of the wound (m). */
  reach: number;
  /** Bare bone in the wound. */
  boneR: number;
  mass: number;
}

export const CUTS: Record<Cut, CutSpec> = {
  head: {
    bone: "head",
    tip: "head",
    stump: "neck_01",
    parts: ["neck_01"],
    reach: 0.105,
    boneR: 0.017,
    mass: 4.5,
  },
  ...limb("l"),
  ...limb("r"),
} as Record<Cut, CutSpec>;

function limb(s: "l" | "r"): Partial<Record<Cut, CutSpec>> {
  return {
    [`arm_${s}`]: {
      bone: "upperarm_" + s,
      tip: "hand_" + s,
      stump: "clavicle_" + s,
      parts: ["upperarm_" + s, "lowerarm_" + s],
      reach: 0.21,
      boneR: 0.015,
      mass: 3.5,
    },
    [`fore_${s}`]: {
      bone: "lowerarm_" + s,
      tip: "hand_" + s,
      stump: "upperarm_" + s,
      parts: ["lowerarm_" + s],
      reach: 0.1,
      boneR: 0.012,
      mass: 1.8,
    },
    [`shin_${s}`]: {
      bone: "calf_" + s,
      tip: "foot_" + s,
      stump: "thigh_" + s,
      parts: ["calf_" + s],
      reach: 0.14,
      boneR: 0.018,
      mass: 4.5,
    },
  };
}

interface Source {
  name: string;
  cloth: boolean;
  /** Hair in a mesh of its own: goes with the head, all of it, and leaves no wound. */
  hair: boolean;
  geo: THREE.BufferGeometry;
  pos: ArrayLike<number>;
  nor: ArrayLike<number>;
  uv: ArrayLike<number>;
  si: ArrayLike<number>;
  sw: ArrayLike<number>;
  idx: ArrayLike<number>;
  /** Same number for vertices in the same place (seams double them). */
  spot: Int32Array;
}

export interface Shell {
  /** By mesh name. */
  meshes: Map<string, THREE.BufferGeometry>;
  wound: THREE.BufferGeometry;
}

/** Repeatable noise 0..1 from a place, so that neighbours agree. */
function hash(x: number, y: number, z: number): number {
  const s = Math.sin(x * 913.7 + y * 717.3 + z * 547.9) * 43758.5453;
  return s - Math.floor(s);
}

class Builder {
  pos: number[] = [];
  nor: number[] = [];
  uv: number[] = [];
  si: number[] = [];
  sw: number[] = [];
  idx: number[] = [];

  vert(
    p: THREE.Vector3,
    n: THREE.Vector3,
    u: number,
    v: number,
    w: readonly number[],
  ): number {
    this.pos.push(p.x, p.y, p.z);
    this.nor.push(n.x, n.y, n.z);
    this.uv.push(u, v);
    for (let k = 0; k < 4; k++) this.si.push(w[k]!);
    for (let k = 4; k < 8; k++) this.sw.push(w[k]!);
    return this.pos.length / 3 - 1;
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(this.si, 4));
    g.setAttribute("skinWeight", new THREE.Float32BufferAttribute(this.sw, 4));
    g.setIndex(this.idx);
    return g;
  }
}

/** How far blood has run down the skin from a wound (m). */
const RUN = 0.13;

export class Anatomy {
  private sources: Source[] = [];
  private bones: THREE.Bone[] = [];
  private at = new Map<string, THREE.Vector3>();
  private inside = new Map<Cut, Uint8Array>();
  private skull = 0;
  private bodies = new Map<number, Shell>();
  private parts = new Map<Cut, Shell>();
  /** Middle of the raw surface of the last wound made. */
  private core = new THREE.Vector3();
  readonly ok: boolean;

  /** `root` in its bind pose, unturned and unscaled at the origin. */
  constructor(root: THREE.Object3D) {
    root.updateMatrixWorld(true);
    root.traverse((o) => {
      const m = o as THREE.SkinnedMesh;
      if (!m.isSkinnedMesh) return;
      if (!this.bones.length) this.bones = m.skeleton.bones;
      const g = m.geometry;
      const a = g.attributes;
      if (!g.index || !a.uv || !a.normal || !a.skinWeight) return;
      const pos = a.position!.array;
      const spots = new Map<string, number>();
      const spot = new Int32Array(pos.length / 3);
      for (let i = 0; i < spot.length; i++) {
        const key = [0, 1, 2]
          .map((k) => Math.round(pos[i * 3 + k]! * 20000))
          .join();
        let n = spots.get(key);
        if (n === undefined) spots.set(key, (n = spots.size));
        spot[i] = n;
      }
      this.sources.push({
        name: m.name,
        cloth: m.name.includes("cloth"),
        hair: m.name.includes("hair"),
        geo: g,
        pos,
        nor: a.normal.array,
        uv: a.uv.array,
        si: a.skinIndex!.array,
        sw: a.skinWeight.array,
        idx: g.index.array,
        spot,
      });
    });
    // in the space the vertices are in, not that of the scene
    let mesh: THREE.Object3D = root;
    root.traverse((o) => {
      if ((o as THREE.SkinnedMesh).isSkinnedMesh) mesh = o;
    });
    for (const b of this.bones)
      this.at.set(
        b.name,
        mesh.worldToLocal(b.getWorldPosition(new THREE.Vector3())),
      );
    this.ok =
      this.sources.length > 0 &&
      Object.values(CUTS).every((c) => this.at.has(c.bone));
    if (!this.ok) return;
    this.skull = this.bones.findIndex((b) => b.name === "head");
    for (const c of CUT_NAMES) {
      const flags = new Uint8Array(this.bones.length);
      const top = this.bones.find((b) => b.name === CUTS[c].bone)!;
      top.traverse((o) => {
        const i = this.bones.indexOf(o as THREE.Bone);
        if (i >= 0) flags[i] = 1;
      });
      this.inside.set(c, flags);
    }
  }

  /** 1 for every vertex that hangs on the given bones more than on the rest. */
  private side(s: Source, flags: Uint8Array): Uint8Array {
    const out = new Uint8Array(s.pos.length / 3);
    if (s.hair) return out.fill(flags[this.skull]!);
    for (let i = 0; i < out.length; i++) {
      let w = 0;
      for (let k = 0; k < 4; k++)
        if (flags[s.si[i * 4 + k]!]) w += s.sw[i * 4 + k]!;
      out[i] = w > 0.5 ? 1 : 0;
    }
    return out;
  }

  /** The body without the parts in `cuts`. */
  body(cuts: readonly Cut[]): Shell {
    let mask = 0;
    for (const c of cuts) mask |= 1 << CUT_NAMES.indexOf(c);
    let shell = this.bodies.get(mask);
    if (shell) return shell;
    const gone = new Uint8Array(this.bones.length);
    for (const c of cuts)
      this.inside.get(c)!.forEach((f, i) => {
        if (f) gone[i] = 1;
      });
    const meshes = new Map<string, THREE.BufferGeometry>();
    const wound = new Builder();
    // a forearm that went before the whole arm leaves no wound of its own
    const open = cuts.filter(
      (c) =>
        !(c.startsWith("fore") && cuts.includes(("arm" + c.slice(4)) as Cut)),
    );
    const kept: Float32Array[] = [];
    for (const s of this.sources) {
      const lost = this.side(s, gone);
      const idx: number[] = [];
      for (let t = 0; t < s.idx.length; t += 3) {
        const a = s.idx[t]!;
        const b = s.idx[t + 1]!;
        const c = s.idx[t + 2]!;
        if (!lost[a] && !lost[b] && !lost[c]) idx.push(a, b, c);
      }
      // what is left must not be dragged along by bones that are elsewhere now
      const sw = new Float32Array(s.sw.length);
      for (let i = 0; i < lost.length; i++) {
        let sum = 0;
        for (let k = i * 4; k < i * 4 + 4; k++)
          if (!gone[s.si[k]!]) sum += s.sw[k]!;
        for (let k = i * 4; k < i * 4 + 4; k++)
          sw[k] = gone[s.si[k]!] || !sum ? 0 : s.sw[k]! / sum;
      }
      const g = new THREE.BufferGeometry();
      for (const n of ["position", "normal", "uv", "skinIndex"])
        g.setAttribute(n, s.geo.attributes[n]!);
      g.setAttribute("skinWeight", new THREE.BufferAttribute(sw, 4));
      // the same shader as before the cut
      g.morphAttributes = s.geo.morphAttributes;
      g.morphTargetsRelative = s.geo.morphTargetsRelative;
      g.setIndex(idx);
      meshes.set(s.name, g);
      kept.push(sw);
    }
    for (const c of open) {
      this.core.copy(this.at.get(CUTS[c].bone)!);
      this.sources.forEach((s, i) =>
        this.flesh(wound, c, s, this.side(s, this.inside.get(c)!), 0, kept[i]!),
      );
      this.bareBone(wound, c, 0);
    }
    shell = { meshes, wound: wound.build() };
    this.bodies.set(mask, shell);
    return shell;
  }

  /** The part that comes off, vertices of its own, in the bind pose. */
  part(c: Cut): Shell {
    let shell = this.parts.get(c);
    if (shell) return shell;
    const meshes = new Map<string, THREE.BufferGeometry>();
    const wound = new Builder();
    this.core.copy(this.at.get(CUTS[c].bone)!);
    for (const s of this.sources) {
      const mine = this.side(s, this.inside.get(c)!);
      const map = new Map<number, number>();
      const idx: number[] = [];
      for (let t = 0; t < s.idx.length; t += 3) {
        const tri = [s.idx[t]!, s.idx[t + 1]!, s.idx[t + 2]!];
        if (!tri.every((i) => mine[i])) continue;
        for (const i of tri) {
          let n = map.get(i);
          if (n === undefined) map.set(i, (n = map.size));
          idx.push(n);
        }
      }
      if (idx.length) {
        const g = new THREE.BufferGeometry();
        const from = [...map.keys()];
        const pick = (src: ArrayLike<number>, k: number) => {
          const out = new Float32Array(from.length * k);
          from.forEach((i, n) => {
            for (let j = 0; j < k; j++) out[n * k + j] = src[i * k + j]!;
          });
          return new THREE.BufferAttribute(out, k);
        };
        g.setAttribute("position", pick(s.pos, 3));
        g.setAttribute("normal", pick(s.nor, 3));
        g.setAttribute("uv", pick(s.uv, 2));
        g.setAttribute("skinIndex", pick(s.si, 4));
        g.setAttribute("skinWeight", pick(s.sw, 4));
        g.setIndex(idx);
        meshes.set(s.name, g);
      }
      this.flesh(wound, c, s, mine, 1, s.sw);
    }
    this.bareBone(wound, c, 1);
    shell = { meshes, wound: wound.build() };
    this.parts.set(c, shell);
    return shell;
  }

  /** Direction from the body out into the part, and a frame across it. */
  private frame(c: Cut) {
    const spec = CUTS[c];
    const joint = this.at.get(spec.bone)!;
    const axis =
      c === "head"
        ? joint.clone().sub(this.at.get(spec.stump)!)
        : this.at.get(spec.tip)!.clone().sub(joint);
    axis.normalize();
    const u = new THREE.Vector3(1, 0, 0);
    if (Math.abs(axis.x) > 0.8) u.set(0, 0, 1);
    u.addScaledVector(axis, -u.dot(axis)).normalize();
    return { spec, joint, axis, u, w: axis.clone().cross(u) };
  }

  /**
   * The torn surface over one side of a cut, and the blood that has run from it. `keep` is the
   * side in the flags that this end belongs to.
   */
  private flesh(
    out: Builder,
    c: Cut,
    s: Source,
    flags: Uint8Array,
    keep: 0 | 1,
    weights: ArrayLike<number>,
  ): void {
    if (s.hair) return;
    const { spec, joint, axis, u, w } = this.frame(c);
    const away = keep ? -1 : 1; // the way the wound looks, along the axis
    const P = (i: number) =>
      new THREE.Vector3(s.pos[i * 3], s.pos[i * 3 + 1], s.pos[i * 3 + 2]);
    const weightOf = (i: number): number[] => {
      const r: number[] = [];
      for (let k = 0; k < 4; k++) r.push(s.si[i * 4 + k]!);
      for (let k = 0; k < 4; k++) r.push(weights[i * 4 + k]!);
      return r;
    };
    const near = (p: THREE.Vector3) => {
      const d = p.clone().sub(joint);
      const h = d.dot(axis);
      return (
        Math.abs(h) < (c === "head" ? 0.12 : 0.17) &&
        d.addScaledVector(axis, -h).length() < spec.reach
      );
    };
    // the rim: edges of torn triangles that lie wholly on this side
    const rim = new Map<string, [number, number] | null>();
    for (let t = 0; t < s.idx.length; t += 3) {
      const tri = [s.idx[t]!, s.idx[t + 1]!, s.idx[t + 2]!];
      const mine = tri.filter((i) => flags[i] === keep).length;
      if (mine !== 2) continue;
      for (let e = 0; e < 3; e++) {
        const a = tri[e]!;
        const b = tri[(e + 1) % 3]!;
        if (flags[a] !== keep || flags[b] !== keep) continue;
        if (!near(P(a)) || !near(P(b))) continue;
        const sa = s.spot[a]!;
        const sb = s.spot[b]!;
        const key = sa < sb ? `${sa}/${sb}` : `${sb}/${sa}`;
        rim.set(key, rim.has(key) ? null : [a, b]);
      }
    }
    const edges = [...rim.values()].filter((e) => !!e);
    // hair cards and the odd stray edge do not make a wound
    const spots = new Set(edges.flatMap(([a, b]) => [s.spot[a]!, s.spot[b]!]));
    if (edges.length >= 6) {
      const mid = new THREE.Vector3();
      const seen = new Set<number>();
      const deep = weightOf(edges[0]![0]);
      for (const e of edges)
        for (const i of e)
          if (!seen.has(s.spot[i]!)) {
            seen.add(s.spot[i]!);
            mid.add(P(i));
          }
      mid.divideScalar(spots.size);
      let size = 0;
      for (const [a] of edges) size = Math.max(size, P(a).distanceTo(mid));
      const n = new THREE.Vector3();
      const put = (p: THREE.Vector3, wt: number[], lean: number) => {
        const d = p.clone().sub(mid);
        const x = d.dot(u);
        const y = d.dot(w);
        const r = Math.hypot(x, y) || 1;
        n.copy(axis)
          .multiplyScalar(away)
          .addScaledVector(u, (x / r) * lean)
          .addScaledVector(w, (y / r) * lean)
          .normalize();
        // the picture of a cross-section, in the lower left quarter
        return out.vert(
          p,
          n,
          0.25 + (x / size) * 0.235,
          0.25 + (y / size) * 0.235,
          wt,
        );
      };
      const inner = (i: number, k: number, h: number) => {
        const p = P(i);
        const j = hash(p.x + k, p.y, p.z);
        return p
          .lerp(mid, k)
          .addScaledVector(axis, away * (h + (j - 0.5) * 0.022));
      };
      this.core.copy(mid);
      const core = mid.clone().addScaledVector(axis, away * 0.004);
      for (const [a, b] of edges) {
        const wa = weightOf(a);
        const wb = weightOf(b);
        const rows = [
          [put(P(a), wa, 0.8), put(P(b), wb, 0.8)],
          [
            put(inner(a, 0.16, 0.012), wa, 0.5),
            put(inner(b, 0.16, 0.012), wb, 0.5),
          ],
          [
            put(inner(a, 0.52, 0.004), wa, -0.4),
            put(inner(b, 0.52, 0.004), wb, -0.4),
          ],
        ] as const;
        const tip = put(core, deep, 0);
        for (let r = 0; r < 2; r++) {
          const [p, q] = rows[r]!;
          const [x, y] = rows[r + 1]!;
          out.idx.push(p!, q!, y!, p!, y!, x!);
        }
        out.idx.push(rows[2][0]!, rows[2][1]!, tip);
      }
    }
    // ---- blood on the skin around it: a second skin a hair's breadth above, eaten away in runs
    // a face stays a face
    const run = c === "head" && keep ? RUN * 0.45 : RUN;
    const lay = (i: number) => {
      const d = P(i).sub(joint);
      const h = d.dot(axis);
      d.addScaledVector(axis, -h);
      return { h: -away * h, r: d.length(), a: Math.atan2(d.dot(w), d.dot(u)) };
    };
    for (let t = 0; t < s.idx.length; t += 3) {
      const tri = [s.idx[t]!, s.idx[t + 1]!, s.idx[t + 2]!];
      if (!tri.every((i) => flags[i] === keep)) continue;
      const l = tri.map(lay);
      if (l.some((q) => q.h > run || q.h < -0.12 || q.r > spec.reach + 0.06))
        continue;
      // a wide skirt does not cling to the leg
      if (s.cloth && c !== "head" && l.some((q) => q.r > 0.13)) continue;
      // hair would be coated card by card
      if (s.cloth && c === "head" && (keep || l.some((q) => q.h < 0.05)))
        continue;
      const a0 = l[0]!.a;
      tri.forEach((i, k) => {
        let a = l[k]!.a;
        if (a - a0 > Math.PI) a -= Math.PI * 2;
        if (a - a0 < -Math.PI) a += Math.PI * 2;
        const nn = new THREE.Vector3(
          s.nor[i * 3],
          s.nor[i * 3 + 1],
          s.nor[i * 3 + 2],
        );
        const v = Math.max(0, Math.min(1, (l[k]!.h + 0.02) / (run + 0.02)));
        out.idx.push(
          out.vert(
            P(i).addScaledVector(nn, s.cloth ? 0.004 : 0.0018),
            nn,
            a / Math.PI,
            0.52 + v * 0.47,
            weightOf(i),
          ),
        );
      });
    }
  }

  /** A broken end of bone, splintered. */
  private bareBone(out: Builder, c: Cut, keep: 0 | 1): void {
    const { spec, axis, u, w } = this.frame(c);
    const away = keep ? -1 : 1;
    const boneName = keep ? spec.bone : spec.stump;
    const wt = [
      this.bones.findIndex((b) => b.name === boneName),
      0,
      0,
      0,
      1,
      0,
      0,
      0,
    ];
    const N = 7;
    const n = new THREE.Vector3();
    const p = new THREE.Vector3();
    const ring = (h: number, r: number, jag: number) => {
      const ids: number[] = [];
      for (let k = 0; k <= N; k++) {
        const a = ((k % N) / N) * Math.PI * 2;
        n.set(0, 0, 0)
          .addScaledVector(u, Math.cos(a))
          .addScaledVector(w, Math.sin(a));
        const j = hash(k % N, keep + 2, spec.boneR * 100) * jag;
        p.copy(this.core)
          .addScaledVector(n, r)
          .addScaledVector(axis, away * (h + j));
        ids.push(out.vert(p, n, 0.6 + (k / N) * 0.3, 0.1 + h * 3, wt));
      }
      return ids;
    };
    const len = keep ? 0.008 : 0.016;
    const rows = [
      ring(-0.05, spec.boneR, 0),
      ring(len * 0.4, spec.boneR, 0.006),
      ring(len, spec.boneR * 0.82, 0.014),
      ring(len * 0.6, spec.boneR * 0.4, 0),
    ];
    for (let r = 0; r < 3; r++)
      for (let k = 0; k < N; k++) {
        const a = rows[r]![k]!;
        const b = rows[r]![k + 1]!;
        const d = rows[r + 1]![k]!;
        const e = rows[r + 1]![k + 1]!;
        out.idx.push(a, b, e, a, e, d);
      }
  }
}

const _m = new THREE.Matrix4();
let pal = new Float32Array(0);

/**
 * A skinned shape as it stands right now, turned into a plain one; positions relative to `origin`.
 * The bones' world matrices must be current.
 */
export function petrify(
  g: THREE.BufferGeometry,
  mesh: THREE.SkinnedMesh,
  origin: THREE.Vector3,
): THREE.BufferGeometry {
  const { bones, boneInverses } = mesh.skeleton;
  if (pal.length < bones.length * 12) pal = new Float32Array(bones.length * 12);
  bones.forEach((b, i) => {
    const e = _m
      .multiplyMatrices(b.matrixWorld, boneInverses[i]!)
      .multiply(mesh.bindMatrix).elements;
    for (let c = 0; c < 4; c++)
      for (let r = 0; r < 3; r++) pal[i * 12 + c * 3 + r] = e[c * 4 + r]!;
  });
  const pos = g.attributes.position!.array;
  const nor = g.attributes.normal!.array;
  const si = g.attributes.skinIndex!.array;
  const sw = g.attributes.skinWeight!.array;
  const n = pos.length / 3;
  const op = new Float32Array(n * 3);
  const on = new Float32Array(n * 3);
  const m = new Float32Array(12);
  for (let i = 0; i < n; i++) {
    m.fill(0);
    for (let k = i * 4; k < i * 4 + 4; k++) {
      const w = sw[k]!;
      if (!w) continue;
      const o = si[k]! * 12;
      for (let j = 0; j < 12; j++) m[j]! += pal[o + j]! * w;
    }
    const j = i * 3;
    const x = pos[j]!;
    const y = pos[j + 1]!;
    const z = pos[j + 2]!;
    op[j] = m[0]! * x + m[3]! * y + m[6]! * z + m[9]! - origin.x;
    op[j + 1] = m[1]! * x + m[4]! * y + m[7]! * z + m[10]! - origin.y;
    op[j + 2] = m[2]! * x + m[5]! * y + m[8]! * z + m[11]! - origin.z;
    const a = nor[j]!;
    const b = nor[j + 1]!;
    const c = nor[j + 2]!;
    const nx = m[0]! * a + m[3]! * b + m[6]! * c;
    const ny = m[1]! * a + m[4]! * b + m[7]! * c;
    const nz = m[2]! * a + m[5]! * b + m[8]! * c;
    const l = Math.hypot(nx, ny, nz) || 1;
    on[j] = nx / l;
    on[j + 1] = ny / l;
    on[j + 2] = nz / l;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.BufferAttribute(op, 3));
  out.setAttribute("normal", new THREE.BufferAttribute(on, 3));
  out.setAttribute("uv", g.attributes.uv!);
  out.setIndex(g.index);
  return out;
}
