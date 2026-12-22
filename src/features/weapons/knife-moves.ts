import * as THREE from "three";

/**
 * The knife's movements as key poses in camera space (x right, y up, -z ahead, metres).
 * A pose says where the fist is, where the blade and its cutting edge point, and where the
 * elbow is; the wrist follows from those, so every key can be read as a drawing.
 */
export type V3 = [number, number, number];

export interface Key {
  t: number;
  /** Centre of the grip. */
  p: V3;
  /** Direction of the blade (guard -> tip). */
  b: V3;
  /** Direction the cutting edge faces; made square to the blade. */
  e: V3;
  /** Where the elbow wants to be; the wrist's limits have the last word. */
  el: V3;
}

export interface Move {
  keys: Key[];
  /** The blade crosses the middle of the view: whatever is there gets hit now. */
  contact: number;
  /** When the swish starts. */
  swish: number;
  /** Camera impulses (rad/s): [time, pitch, yaw, roll]. */
  kicks: [number, number, number, number][];
}

export const IDLE: Omit<Key, "t"> = {
  p: [0.195, -0.2, -0.42],
  b: [-0.4, 0.85, -0.34],
  e: [-0.2, -0.4, -0.89],
  el: [0.33, -0.36, -0.2],
};

/** At a run the fist pumps at the hip, blade up and out of the way. */
export const SPRINT: Omit<Key, "t"> = {
  p: [0.235, -0.225, -0.38],
  b: [-0.62, 0.74, 0.05],
  e: [0, -0.1, -0.95],
  el: [0.34, -0.42, -0.17],
};

/** Right to left, palm turned up. */
const SLASH: Move = {
  contact: 0.13,
  swish: 0.06,
  kicks: [
    [0, 0.05, -0.12, -0.16],
    [0.1, -0.12, 0.42, 0.5],
  ],
  keys: [
    { t: 0, ...IDLE },
    {
      t: 0.085,
      p: [0.33, -0.09, -0.37],
      b: [0.6, 0.78, 0.08],
      e: [-0.5, 0.35, -0.7],
      el: [0.42, -0.35, -0.2],
    },
    {
      t: 0.13,
      p: [0.08, -0.1, -0.47],
      b: [0.14, 0.58, -0.8],
      e: [-0.96, 0.05, -0.1],
      el: [0.32, -0.32, -0.3],
    },
    {
      t: 0.175,
      p: [-0.17, -0.145, -0.42],
      b: [-0.66, 0.3, -0.69],
      e: [-0.65, 0.2, 0.6],
      el: [0.1, -0.33, -0.29],
    },
    {
      t: 0.24,
      p: [-0.25, -0.205, -0.38],
      b: [-0.94, 0.02, -0.33],
      e: [-0.3, 0.5, 0.7],
      el: [0.03, -0.38, -0.25],
    },
    {
      t: 0.41,
      p: [0.08, -0.27, -0.39],
      b: [-0.52, 0.85, -0.08],
      e: [-0.3, -0.1, -0.95],
      el: [0.28, -0.43, -0.2],
    },
    { t: 0.6, ...IDLE },
  ],
};

/** Left to right, the back of the hand leading. */
const BACKHAND: Move = {
  contact: 0.13,
  swish: 0.06,
  kicks: [
    [0, 0.03, 0.12, 0.14],
    [0.1, -0.08, -0.44, -0.52],
  ],
  keys: [
    { t: 0, ...IDLE },
    {
      t: 0.085,
      p: [-0.19, -0.125, -0.38],
      b: [-0.84, 0.5, 0.2],
      e: [-0.35, 0.1, -0.9],
      el: [0.06, -0.31, -0.26],
    },
    {
      t: 0.13,
      p: [0.02, -0.1, -0.47],
      b: [-0.36, 0.56, -0.75],
      e: [0.5, 0.55, -0.1],
      el: [0.2, -0.34, -0.29],
    },
    {
      t: 0.18,
      p: [0.27, -0.11, -0.42],
      b: [0.5, 0.42, -0.75],
      e: [0.15, 0.8, 0.35],
      el: [0.33, -0.36, -0.26],
    },
    {
      t: 0.25,
      p: [0.35, -0.14, -0.38],
      b: [0.78, 0.6, -0.1],
      e: [-0.2, 0.3, -0.5],
      el: [0.42, -0.38, -0.21],
    },
    {
      t: 0.42,
      p: [0.27, -0.23, -0.4],
      b: [0.0, 0.98, -0.18],
      e: [-0.1, -0.2, -0.95],
      el: [0.38, -0.4, -0.2],
    },
    { t: 0.6, ...IDLE },
  ],
};

/** A short, quick cut from above the right shoulder down to the left hip. */
const CHOP: Move = {
  contact: 0.12,
  swish: 0.05,
  kicks: [
    [0, 0.16, -0.05, -0.08],
    [0.09, -0.42, 0.16, 0.22],
  ],
  keys: [
    { t: 0, ...IDLE },
    {
      t: 0.078,
      p: [0.24, -0.04, -0.39],
      b: [0.3, 0.92, 0.25],
      e: [-0.35, 0.2, -0.9],
      el: [0.38, -0.32, -0.24],
    },
    {
      t: 0.12,
      p: [0.09, -0.105, -0.47],
      b: [-0.12, 0.6, -0.79],
      e: [-0.72, -0.35, -0.12],
      el: [0.29, -0.31, -0.31],
    },
    {
      t: 0.16,
      p: [-0.06, -0.21, -0.43],
      b: [-0.52, -0.02, -0.85],
      e: [-0.7, -0.1, 0.42],
      el: [0.17, -0.35, -0.29],
    },
    {
      t: 0.215,
      p: [-0.11, -0.27, -0.39],
      b: [-0.8, -0.32, -0.5],
      e: [-0.35, 0.3, 0.45],
      el: [0.13, -0.4, -0.24],
    },
    {
      t: 0.37,
      p: [0.11, -0.27, -0.4],
      b: [-0.48, 0.87, -0.08],
      e: [-0.3, -0.15, -0.94],
      el: [0.29, -0.43, -0.2],
    },
    { t: 0.55, ...IDLE },
  ],
};

export const COMBO: Move[] = [SLASH, BACKHAND, CHOP];

/** Heavy attack: the arm is drawn back past the ribs, then the whole shoulder goes in. */
export const THRUST: Move = {
  contact: 0.265,
  swish: 0.18,
  kicks: [
    [0.02, 0.1, -0.1, -0.12],
    [0.22, -0.3, 0.12, 0.16],
  ],
  keys: [
    { t: 0, ...IDLE },
    {
      t: 0.11,
      p: [0.265, -0.16, -0.34],
      b: [-0.3, 0.7, -0.64],
      e: [-0.72, 0.1, -0.35],
      el: [0.37, -0.36, -0.12],
    },
    {
      t: 0.2,
      p: [0.275, -0.145, -0.28],
      b: [-0.24, 0.2, -0.95],
      e: [-0.85, 0.42, 0.1],
      el: [0.38, -0.34, -0.06],
    },
    {
      t: 0.265,
      p: [0.1, -0.13, -0.46],
      b: [-0.26, 0.42, -0.87],
      e: [-0.88, 0.42, 0.2],
      el: [0.27, -0.33, -0.28],
    },
    {
      t: 0.31,
      p: [0.065, -0.115, -0.53],
      b: [-0.22, 0.36, -0.9],
      e: [-0.88, 0.42, 0.2],
      el: [0.24, -0.32, -0.34],
    },
    {
      t: 0.37,
      p: [0.065, -0.12, -0.52],
      b: [-0.23, 0.38, -0.89],
      e: [-0.88, 0.42, 0.2],
      el: [0.24, -0.33, -0.33],
    },
    {
      t: 0.58,
      p: [0.2, -0.235, -0.39],
      b: [-0.42, 0.86, -0.26],
      e: [-0.35, -0.1, -0.9],
      el: [0.33, -0.4, -0.18],
    },
    { t: 0.76, ...IDLE },
  ],
};

/** Out of the sheath on the right hip; the wrist flips the blade up. */
export const DRAW: Key[] = [
  {
    t: 0,
    p: [0.31, -0.47, -0.27],
    b: [0.35, 0.3, -0.88],
    e: [-0.63, 0.27, -0.14],
    el: [0.42, -0.64, -0.05],
  },
  {
    t: 0.13,
    p: [0.27, -0.25, -0.38],
    b: [0.42, 0.55, -0.7],
    e: [-0.5, 0.15, -0.35],
    el: [0.39, -0.43, -0.17],
  },
  {
    t: 0.25,
    p: [0.185, -0.19, -0.445],
    b: [-0.5, 0.82, -0.28],
    e: [-0.4, -0.5, -0.76],
    el: [0.32, -0.35, -0.21],
  },
  { t: 0.42, ...IDLE },
];

// ------------------------------------------------------------ curves

/** p, orientation (blade = +Y, edge = -Z), elbow. */
export class Pose {
  p = new THREE.Vector3();
  q = new THREE.Quaternion();
  el = new THREE.Vector3();
  copy(o: Pose): this {
    this.p.copy(o.p);
    this.q.copy(o.q);
    this.el.copy(o.el);
    return this;
  }
  lerp(o: Pose, k: number): this {
    this.p.lerp(o.p, k);
    this.q.slerp(o.q, k);
    this.el.lerp(o.el, k);
    return this;
  }
}

const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
const _m = new THREE.Matrix4();
export function aimBlade(
  b: THREE.Vector3,
  e: THREE.Vector3,
  out: THREE.Quaternion,
): THREE.Quaternion {
  _y.copy(b).normalize();
  _z.copy(e).addScaledVector(_y, -e.dot(_y)).normalize().negate();
  _x.crossVectors(_y, _z);
  return out.setFromRotationMatrix(_m.makeBasis(_x, _y, _z));
}

export function toPose(k: Omit<Key, "t">, out = new Pose()): Pose {
  out.p.fromArray(k.p);
  out.el.fromArray(k.el);
  aimBlade(
    new THREE.Vector3().fromArray(k.b),
    new THREE.Vector3().fromArray(k.e),
    out.q,
  );
  return out;
}

const CH = 10;
/**
 * A smooth curve through timed poses. Slopes are zero where a channel turns round and never
 * overshoot a key, so the timing is exactly what the keys say; `v0` carries the speed of
 * whatever was going on before into the first key.
 */
export class Track {
  readonly end: number;
  private t: number[] = [];
  private v: Float64Array[] = [];
  private s: Float64Array[] = [];

  constructor(poses: { t: number; pose: Pose }[], v0?: Float64Array) {
    const n = poses.length;
    this.end = poses[n - 1].t;
    let prev: THREE.Quaternion | null = null;
    for (const { t, pose } of poses) {
      const q: THREE.Quaternion = pose.q.clone();
      if (prev && prev.dot(q) < 0) q.set(-q.x, -q.y, -q.z, -q.w);
      prev = q;
      this.t.push(t);
      this.v.push(
        Float64Array.of(
          ...pose.p.toArray(),
          ...q.toArray(),
          ...pose.el.toArray(),
        ),
      );
    }
    for (let i = 0; i < n; i++) {
      const s = new Float64Array(CH);
      if (i === 0) {
        if (v0) s.set(v0);
      } else if (i < n - 1) {
        const h0 = this.t[i] - this.t[i - 1];
        const h1 = this.t[i + 1] - this.t[i];
        for (let c = 0; c < CH; c++) {
          const d0 = (this.v[i][c] - this.v[i - 1][c]) / h0;
          const d1 = (this.v[i + 1][c] - this.v[i][c]) / h1;
          if (d0 * d1 > 0) {
            const w0 = 2 * h1 + h0;
            const w1 = h1 + 2 * h0;
            s[c] = (w0 + w1) / (w0 / d0 + w1 / d1);
          }
        }
      }
      this.s.push(s);
    }
  }

  static of(keys: Key[], from?: Pose, v0?: Float64Array): Track {
    return new Track(
      keys.map((k, i) => ({
        t: k.t,
        pose: i === 0 && from ? new Pose().copy(from) : toPose(k),
      })),
      v0,
    );
  }

  private raw = new Float64Array(CH);
  sample(t: number, out: Pose): Pose {
    const T = this.t;
    let i = 0;
    while (i < T.length - 2 && t > T[i + 1]) i++;
    const h = T[i + 1] - T[i];
    const u = Math.max(0, Math.min(1, (t - T[i]) / h));
    const u2 = u * u;
    const u3 = u2 * u;
    const a = 2 * u3 - 3 * u2 + 1;
    const b = (u3 - 2 * u2 + u) * h;
    const c = 3 * u2 - 2 * u3;
    const d = (u3 - u2) * h;
    const r = this.raw;
    for (let k = 0; k < CH; k++)
      r[k] =
        a * this.v[i][k] +
        b * this.s[i][k] +
        c * this.v[i + 1][k] +
        d * this.s[i + 1][k];
    out.p.set(r[0], r[1], r[2]);
    out.q.set(r[3], r[4], r[5], r[6]).normalize();
    out.el.set(r[7], r[8], r[9]);
    return out;
  }

  /** Channel speeds at `t`, to hand over to the next track. `ref` fixes the sign of q. */
  speed(t: number, ref: THREE.Quaternion): Float64Array {
    const h = 0.004;
    const p = new Pose();
    const out = new Float64Array(CH);
    if (t >= this.end) return out;
    this.sample(Math.max(0, t - h), p);
    const a = Float64Array.from(this.raw);
    this.sample(t, p);
    const sign = p.q.dot(ref) < 0 ? -1 : 1;
    for (let k = 0; k < CH; k++) {
      const s = k > 2 && k < 7 ? sign : 1;
      out[k] = (s * (this.raw[k] - a[k])) / h;
    }
    return out;
  }
}
