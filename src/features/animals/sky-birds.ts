import * as THREE from "three";
import type { GameContext } from "../../core/types";

/**
 * The birds over the village by day: a flock of crows, a flock of wood pigeons and two buzzards
 * that circle high up. They steer as flocks do (keep apart, keep together, go the same way), lean
 * into their turns and beat their wings when they need to and glide when they do not. The wings
 * bend at the shoulder and the wrist in the vertex shader; one draw call for all.
 */

const enum Kind {
  Crow,
  Pigeon,
  Buzzard,
}

interface Breed {
  kind: Kind;
  n: number;
  /** Wingspan (m), cruising speed (m/s), beats a second. */
  span: number;
  speed: number;
  beat: number;
  /** Share of the time spent gliding. */
  glide: number;
  low: number;
  high: number;
  /** How far from the square its round takes it (m), and seconds for one round. */
  reach: number;
  round: number;
  apart: number;
}

const BREEDS: Breed[] = [
  // prettier-ignore
  { kind: Kind.Crow, n: 14, span: 1.25, speed: 8.6, beat: 3.6, glide: 0.35, low: 17, high: 30, reach: 62, round: 70, apart: 3.4 },
  // prettier-ignore
  { kind: Kind.Pigeon, n: 12, span: 0.98, speed: 11.5, beat: 5.4, glide: 0.2, low: 15, high: 25, reach: 78, round: 52, apart: 2.3 },
  // prettier-ignore
  { kind: Kind.Buzzard, n: 2, span: 1.85, speed: 7.2, beat: 2.4, glide: 0.93, low: 34, high: 48, reach: 45, round: 46, apart: 16 },
];

/* ------------------------------------------------------------------ shape */

/** Where the wing is hung and where it bends, as shares of the wingspan. */
const SHOULDER = 0.03;
const WRIST = 0.2;

/** One bird with a wingspan of 1, nose towards +z. `aPart`: 0 body, 1 wing, 2 tail, 3 beak. */
function birdShape(): THREE.BufferGeometry {
  const pos: number[] = [];
  const part: number[] = [];
  const at: number[] = []; // across and along the part, 0..1
  type P = [number, number, number, number, number];
  const tri = (k: number, ...v: P[]) => {
    for (const [x, y, z, u, w] of v) {
      pos.push(x, y, z);
      part.push(k);
      at.push(u, w);
    }
  };
  const quad = (k: number, a: P, b: P, c: P, d: P) => {
    tri(k, a, b, c);
    tri(k, c, b, d);
  };

  // body: rings from the tip of the beak to the root of the tail (z, radius, height)
  const rings = [
    [0.222, 0.001, -0.004],
    [0.205, 0.006, -0.001],
    [0.19, 0.01, 0.001],
    [0.184, 0.019, 0.004],
    [0.168, 0.027, 0.007],
    [0.148, 0.029, 0.007],
    [0.125, 0.027, 0.003],
    [0.09, 0.037, -0.001],
    [0.045, 0.047, -0.006],
    [0, 0.049, -0.008],
    [-0.045, 0.041, -0.006],
    [-0.085, 0.028, -0.002],
    [-0.12, 0.016, 0],
    [-0.15, 0.006, 0.001],
  ] as const;
  const SIDES = 9;
  for (let i = 0; i + 1 < rings.length; i++)
    for (let j = 0; j < SIDES; j++) {
      const v = (r: number, s: number): P => {
        const [z, q, y] = rings[r]!;
        const a = (s / SIDES) * Math.PI * 2;
        return [
          Math.cos(a) * q,
          y + Math.sin(a) * q * 0.92,
          z,
          0.5 + 0.5 * Math.sin(a),
          r / (rings.length - 1),
        ];
      };
      quad(i < 2 ? 3 : 0, v(i, j), v(i, j + 1), v(i + 1, j), v(i + 1, j + 1));
    }

  // tail: a fan of feathers with rounded ends
  const TAIL = 7;
  for (let i = 0; i < TAIL; i++) {
    const e = (k: number, w: number, z: number): P => [
      (k / TAIL - 0.5) * w,
      0.002,
      z,
      k / TAIL,
      (-0.1 - z) / 0.16,
    ];
    const mid = 1 - Math.abs((i + 0.5) / TAIL - 0.5) * 0.35;
    quad(2, e(i, 0.03, -0.1), e(i + 1, 0.03, -0.1), e(i, 0.082, -0.225 * mid), e(i + 1, 0.082, -0.225 * mid)); // prettier-ignore
    tri(
      2,
      e(i, 0.082, -0.225 * mid),
      e(i + 1, 0.082, -0.225 * mid),
      e(i + 0.5, 0.086, -0.258 * mid),
    );
  }

  for (const s of [1, -1]) {
    // arm and palm of the wing: leading and trailing edge at some stations along it
    const stations = [
      [0.02, 0.085, -0.07],
      [0.07, 0.093, -0.082],
      [0.12, 0.106, -0.086],
      [0.165, 0.116, -0.083],
      [WRIST, 0.119, -0.077],
      [0.245, 0.112, -0.07],
      [0.29, 0.1, -0.06],
      [0.335, 0.086, -0.045],
    ] as const;
    const CH = [0, 0.18, 0.5, 1];
    const wing = (i: number, c: number, jag = 0): P => {
      const [x, a, b] = stations[i]!;
      const z = a + (b - a) * c;
      // thick and arched in front, thin behind
      const y = 0.012 * Math.sin(Math.min(1, c * 1.6 + 0.15) * 2.6) * (1 - x);
      return [s * x, y, z - jag, x * 2, c];
    };
    for (let i = 0; i + 1 < stations.length; i++) {
      for (let c = 0; c + 1 < CH.length; c++)
        quad(1, wing(i, CH[c]!), wing(i + 1, CH[c]!), wing(i, CH[c + 1]!), wing(i + 1, CH[c + 1]!)); // prettier-ignore
      // the ends of the arm feathers
      const m = stations[i]!;
      const n = stations[i + 1]!;
      for (const k of [0, 0.5]) {
        const e = (t: number, back: number): P => [
          s * (m[0] + (n[0] - m[0]) * t),
          0.002,
          m[2] + (n[2] - m[2]) * t - back,
          2 * (m[0] + (n[0] - m[0]) * t),
          1 + back * 8,
        ];
        tri(1, e(k, 0), e(k + 0.5, 0), e(k + 0.28, 0.011));
      }
    }
    // the hand: long feathers, spread like fingers at the tip
    const fingers = [
      [0.442, 0.073, 0.0125],
      [0.483, 0.05, 0.0135],
      [0.5, 0.02, 0.0145],
      [0.496, -0.012, 0.015],
      [0.474, -0.042, 0.0155],
      [0.44, -0.067, 0.016],
      [0.4, -0.082, 0.016],
      [0.362, -0.088, 0.016],
    ] as const;
    fingers.forEach(([tx, tz, w], i) => {
      const q = (i + 0.4) / fingers.length;
      const rx = 0.32 - 0.05 * q;
      const rz = 0.082 - 0.12 * q;
      const l = Math.hypot(tx - rx, tz - rz);
      const nx = -(tz - rz) / l;
      const nz = (tx - rx) / l;
      const f = (t: number, side: number, wide: number): P => [
        s * (rx + (tx - rx) * t + nx * side * wide * w),
        0.001 + 0.0012 * i,
        rz + (tz - rz) * t + nz * side * wide * w,
        2 * (rx + (tx - rx) * t),
        q,
      ];
      const W = [
        [0, 1.05],
        [0.45, 1],
        [0.8, 0.72],
        [0.94, 0.42],
      ] as const;
      for (let k = 0; k + 1 < W.length; k++)
        quad(1, f(W[k]![0], -1, W[k]![1]), f(W[k]![0], 1, W[k]![1]), f(W[k + 1]![0], -1, W[k + 1]![1]), f(W[k + 1]![0], 1, W[k + 1]![1])); // prettier-ignore
      tri(1, f(0.94, -1, 0.42), f(0.94, 1, 0.42), f(1, 0, 0));
    });
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("aPart", new THREE.Float32BufferAttribute(part, 1));
  g.setAttribute("aAt", new THREE.Float32BufferAttribute(at, 2));
  return g;
}

/* ---------------------------------------------------------------- shaders */

const VERTEX = /* glsl */ `
attribute float aPart;
attribute vec2 aAt;
attribute vec4 iPos;  // place, phase of the wing beat
attribute vec4 iDir;  // where it is heading, lean
attribute vec4 iFly;  // strength of the beat, spread of the tail, wingspan, kind
varying vec3 vW;
varying vec3 vUp;
varying vec2 vAt;
varying float vPart;
varying float vKind;

void main() {
  vec3 p = position;
  float amp = iFly.x;
  float ph = iPos.w;
  float side = sign(p.x);
  float kind = iFly.w;
  if (aPart > 0.5 && aPart < 1.5) {
    vec3 q = vec3(abs(p.x), p.yz);
    // the bird's own wing: long and pointed, or broad
    q.z *= kind > 1.5 ? 1.16 : kind > 0.5 ? 0.92 : 1.05;
    // down hard and flat, up loose: the hand trails the arm, and folds in on its way up
    float lift = sin(ph);
    float rising = max(cos(ph), 0.0) * amp;
    float arm = lift * amp * 0.72 + (kind > 1.5 ? 0.2 : 0.07) * (1.0 - amp) + 0.05;
    float hand = sin(ph - 1.0) * amp * 0.6 - rising * 0.45 + (1.0 - amp) * (kind > 1.5 ? 0.06 : -0.1);
    float fold = rising * 0.75 + (1.0 - amp) * (kind > 1.5 ? 0.0 : 0.22);
    float twist = cos(ph) * amp * 0.5;
    q.y += (q.z - 0.08) * twist * q.x * 2.0;
    vec3 h = q - vec3(${WRIST.toFixed(3)}, 0.0, 0.06);
    float over = smoothstep(-0.02, 0.02, h.x);
    // the hand turns back at the wrist...
    float c = cos(fold), s = sin(fold);
    vec3 b = vec3(h.x * c + h.z * s, h.y, h.z * c - h.x * s);
    // ...and hinges up and down there
    b.xy = vec2(b.x * cos(hand) - b.y * sin(hand), b.x * sin(hand) + b.y * cos(hand));
    // the tips give under the load
    b.y += b.x * b.x * (0.5 * (1.0 - amp) - 1.3 * cos(ph) * amp) * 0.6;
    q = mix(q, b + vec3(${WRIST.toFixed(3)}, 0.0, 0.06), over);
    vec2 o = vec2(max(q.x - ${SHOULDER.toFixed(3)}, 0.0), q.y);
    q.x = min(q.x, ${SHOULDER.toFixed(3)}) + o.x * cos(arm) - o.y * sin(arm);
    q.y = o.x * sin(arm) + o.y * cos(arm);
    p = vec3(q.x * side, q.y + 0.014, q.z);
  } else if (aPart > 1.5 && aPart < 2.5) {
    p.x *= 1.0 + iFly.y * (kind > 1.5 ? 1.9 : 1.1) * aAt.y;
    p.z *= kind > 0.5 && kind < 1.5 ? 1.12 : 1.0;
  } else {
    // stout pigeon, small-headed; heavy-billed crow
    float head = smoothstep(0.1, 0.16, p.z);
    p.xy *= kind > 0.5 && kind < 1.5 ? mix(1.22, 0.8, head) : 1.0;
    p.z += aPart > 2.5 ? (kind < 0.5 ? 0.012 : -0.016) * smoothstep(0.19, 0.222, p.z) : 0.0;
  }
  // the body gives way against the beat
  p.y -= sin(ph) * amp * 0.035;
  p *= iFly.z;

  vec3 f = normalize(iDir.xyz);
  vec3 r = normalize(cross(vec3(0.0, 1.0, 0.0), f));
  vec3 u = cross(f, r);
  float cl = cos(iDir.w), sl = sin(iDir.w);
  vec3 rr = r * cl + u * sl;
  vec3 uu = u * cl - r * sl;
  vec3 w = iPos.xyz + rr * p.x + uu * p.y + f * p.z;
  vW = w;
  vUp = uu;
  vAt = aAt;
  vPart = aPart;
  vKind = kind;
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}`;

const FRAGMENT = /* glsl */ `
uniform vec3 uSunDir, uSun, uSky, uGround, uFog;
uniform float uFogD, uOn;
varying vec3 vW;
varying vec3 vUp;
varying vec2 vAt;
varying float vPart;
varying float vKind;

void main() {
  vec3 v = cameraPosition - vW;
  float dist = length(v);
  v /= dist;
  vec3 n = normalize(cross(dFdx(vW), dFdy(vW)));
  if (dot(n, v) < 0.0) n = -n;
  bool below = vPart < 0.5 ? vAt.x < 0.45 : dot(n, vUp) < 0.0;
  bool wing = vPart > 0.5 && vPart < 1.5;
  bool tail = vPart > 1.5 && vPart < 2.5;
  float out_ = vAt.x;            // along the wing, 0 at the body
  float back = vAt.y;            // from the front edge to the rear one
  vec3 a;
  float gloss = 0.0;
  // the shafts and edges of the single feathers
  float vane = 0.86 + 0.14 * smoothstep(0.1, 0.5, abs(fract(out_ * 15.0) - 0.5) * 2.0);
  if (vKind < 0.5) {
    a = vec3(0.021, 0.021, 0.026);
    if (wing || tail) a = below ? vec3(0.05, 0.05, 0.054) * vane : a * vane;
    if (wing && below && back < 0.45 && out_ < 0.6) a = vec3(0.024);
    if (vPart > 2.5) a = vec3(0.03);
    gloss = below ? 0.1 : 0.5;
  } else if (vKind < 1.5) {
    a = below ? vec3(0.20, 0.16, 0.17) : vec3(0.13, 0.15, 0.18);
    if (wing) {
      a = below ? vec3(0.17, 0.19, 0.22) : vec3(0.13, 0.145, 0.17);
      // dark flight feathers and the white bar across the wing
      a = mix(a, vec3(0.06, 0.065, 0.075), smoothstep(0.56, 0.72, out_) * (below ? 0.55 : 1.0));
      if (!below) a = mix(a, vec3(0.5), smoothstep(0.42, 0.46, out_) * smoothstep(0.56, 0.52, out_) * step(back, 0.75));
      a *= vane;
    }
    if (tail) a = mix(vec3(0.16, 0.18, 0.21), vec3(0.035), smoothstep(0.55, 0.7, back));
    // the white mark on the neck
    if (vPart < 0.5 && back > 0.42 && back < 0.52 && vAt.x > 0.35 && vAt.x < 0.85) a = vec3(0.6);
    if (vPart > 2.5) a = vec3(0.45, 0.26, 0.12);
  } else {
    a = below ? vec3(0.26, 0.18, 0.11) : vec3(0.10, 0.066, 0.040);
    if (wing) {
      if (below) {
        // pale flight feathers, barred, with dark tips and a dark patch at the wrist
        float bars = 0.5 + 0.5 * sin(back * 34.0 + out_ * 9.0);
        a = mix(vec3(0.15, 0.095, 0.055), vec3(0.50, 0.44, 0.36) * (0.86 + 0.14 * bars), smoothstep(0.22, 0.52, back + 0.5 * smoothstep(0.6, 0.75, out_)));
        a = mix(a, vec3(0.05, 0.036, 0.028), smoothstep(0.86, 0.95, out_));
        a = mix(a, vec3(0.05, 0.036, 0.028), smoothstep(0.88, 0.98, back) * step(out_, 0.68));
        a = mix(a, vec3(0.07, 0.05, 0.035), smoothstep(0.12, 0.02, abs(out_ - 0.44)) * smoothstep(0.55, 0.3, back));
      }
      a *= 0.5 + 0.5 * vane;
    }
    if (tail) a = (below ? vec3(0.42, 0.33, 0.24) : vec3(0.16, 0.10, 0.06)) * (0.75 + 0.25 * sin(back * 32.0)) * mix(1.0, 0.4, smoothstep(0.84, 0.92, back));
    if (vPart > 2.5) a = vec3(0.12, 0.10, 0.06);
  }
  float nl = dot(n, uSunDir);
  vec3 light = uSun * max(nl, 0.0) + mix(uGround, uSky, 0.5 + 0.5 * n.y);
  // sun shining through the feathers
  if (wing || tail) light += uSun * max(-nl, 0.0) * 0.34 * vec3(1.0, 0.86, 0.68) * smoothstep(0.15, 0.6, wing ? max(back, out_ - 0.2) : back);
  vec3 col = a * light;
  vec3 h = normalize(uSunDir + v);
  col += gloss * (uSun * pow(max(dot(n, h), 0.0), 24.0) * 0.05 + uSky * pow(1.0 - max(dot(n, v), 0.0), 4.0) * 0.1);
  float d = max(dist - 28.0, 0.0) * uFogD;
  col = mix(col, uFog, 1.0 - exp(-d * d));
  gl_FragColor = vec4(col, uOn);
}`;

/* ----------------------------------------------------------------- flight */

interface Bird {
  b: Breed;
  p: THREE.Vector3;
  v: THREE.Vector3;
  lean: number;
  phase: number;
  amp: number;
  /** Seconds until it changes from beating to gliding or back. */
  turn: number;
  gliding: boolean;
  tail: number;
  /** A will of its own. */
  seed: number;
}

const between = (a: number, b: number) => a + Math.random() * (b - a);

export function createSkyBirds(ctx: GameContext) {
  const birds: Bird[] = [];
  for (const b of BREEDS) {
    const a = Math.random() * 6.28;
    for (let i = 0; i < b.n; i++)
      birds.push({
        b,
        p: new THREE.Vector3(
          Math.cos(a) * b.reach + between(-9, 9),
          between(b.low, b.high),
          Math.sin(a) * b.reach + between(-9, 9),
        ),
        v: new THREE.Vector3(-Math.sin(a), 0, Math.cos(a)).multiplyScalar(
          b.speed,
        ),
        lean: 0,
        phase: Math.random() * 6.28,
        amp: 1,
        turn: Math.random() * 3,
        gliding: false,
        tail: 0,
        seed: Math.random() * 100,
      });
  }
  const n = birds.length;
  const shape = birdShape();
  const geo = new THREE.InstancedBufferGeometry();
  for (const k of ["position", "aPart", "aAt"])
    geo.setAttribute(k, shape.getAttribute(k));
  geo.instanceCount = n;
  const attr = (name: string) => {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4);
    a.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute(name, a);
    return a;
  };
  const iPos = attr("iPos");
  const iDir = attr("iDir");
  const iFly = attr("iFly");
  const uniforms = {
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uSun: { value: new THREE.Color() },
    uSky: { value: new THREE.Color() },
    uGround: { value: new THREE.Color() },
    uFog: { value: new THREE.Color() },
    uFogD: { value: 0 },
    uOn: { value: 1 },
  };
  const mat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    transparent: true,
    uniforms,
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "sky_birds";
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;

  const steer = new THREE.Vector3();
  const goal = new THREE.Vector3();
  const mid = new THREE.Vector3();
  const way = new THREE.Vector3();
  const d = new THREE.Vector3();

  function fly(k: Bird, dt: number, time: number): void {
    const { b, p, v } = k;
    // the flock's round over the village: never quite the same circle
    const t = (time / b.round) * Math.PI * 2 + b.kind * 2.1;
    const own = b.kind === Kind.Buzzard ? k.seed : 0;
    const r = b.reach * (0.72 + 0.28 * Math.sin(t * 0.37 + b.kind + own));
    goal.set(
      Math.cos(t + own) * r + 16 * Math.sin(t * 0.23 + 1),
      b.low +
        (b.high - b.low) *
          (0.5 + 0.5 * Math.sin(time * 0.071 + b.kind * 2 + own)),
      Math.sin(t + own) * r + 12 * Math.sin(t * 0.31),
    );
    steer.subVectors(goal, p);
    const far = steer.length() || 1;
    steer.multiplyScalar(Math.min(3.2, far * 0.09) / far);

    mid.set(0, 0, 0);
    way.set(0, 0, 0);
    let near = 0;
    for (const o of birds) {
      if (o === k || o.b !== b) continue;
      d.subVectors(p, o.p);
      const l = d.length() || 0.01;
      if (l > b.apart * 6) continue;
      near++;
      mid.add(o.p);
      way.add(o.v);
      if (l < b.apart) steer.addScaledVector(d, (4.5 * (1 - l / b.apart)) / l);
    }
    if (near && b.kind !== Kind.Buzzard) {
      steer.addScaledVector(mid.divideScalar(near).sub(p), 0.11);
      steer.addScaledVector(way.divideScalar(near).sub(v), 0.55);
    }
    // small whims of the air and of the bird
    steer.x += 0.9 * Math.sin(time * 0.7 + k.seed);
    steer.y += 0.6 * Math.sin(time * 0.9 + k.seed * 1.7);
    steer.z += 0.9 * Math.cos(time * 0.6 + k.seed * 2.3);
    const most = b.kind === Kind.Buzzard ? 2.6 : 6;
    if (steer.length() > most) steer.setLength(most);
    steer.y *= 0.6;
    v.addScaledVector(steer, dt);
    v.y *= Math.exp(-0.5 * dt);
    const speed = v.length() || 1;
    const want = b.speed * (1 + 0.08 * Math.sin(k.seed * 7));
    v.multiplyScalar(1 + ((want - speed) / speed) * Math.min(1, dt * 0.9));
    p.addScaledVector(v, dt);
    const flat = Math.hypot(v.x, v.z) || 1;
    // leans into the turn as far as the turn needs; + is towards its own left (+x of its frame)
    const pull = (steer.x * v.z - steer.z * v.x) / flat;
    const lean = -Math.atan(pull / 7);
    k.lean += (lean - k.lean) * Math.min(1, dt * 3);

    // beats for a while, glides for a while; climbing takes work
    k.turn -= dt;
    if (k.turn <= 0) {
      k.gliding = !k.gliding && v.y < 0.7;
      k.turn = k.gliding
        ? between(1.6, 3.6) * b.glide * (b.kind === Kind.Buzzard ? 6 : 1.6)
        : between(1.6, 4) * (1 - b.glide) * 1.4 + 0.5;
    }
    const amp = k.gliding ? 0 : Math.min(1, 0.72 + 0.2 * Math.max(0, v.y));
    k.amp += (amp - k.amp) * Math.min(1, dt * (k.gliding ? 5 : 7));
    k.phase += dt * Math.PI * 2 * b.beat * (0.92 + 0.16 * ((k.seed * 3.7) % 1));
    const spread =
      (b.kind === Kind.Buzzard ? 0.75 : 0.15) + Math.abs(k.lean) * 0.9;
    k.tail += (spread - k.tail) * Math.min(1, dt * 2);
  }

  // they are on the wing already when the game begins
  for (let i = 0; i < 240; i++)
    for (const k of birds) fly(k, 0.05, i * 0.05 - 12);

  return {
    mesh,
    birds,
    /** `on` 0..1: they are gone after dusk. */
    update(dt: number, time: number, on: number): void {
      mesh.visible = on > 0.03;
      if (!mesh.visible) return;
      const h = Math.min(dt, 0.05);
      if (h > 0) for (const k of birds) fly(k, h, time);
      birds.forEach((k, i) => {
        iPos.setXYZW(i, k.p.x, k.p.y, k.p.z, k.phase % (Math.PI * 2));
        iDir.setXYZW(i, k.v.x, k.v.y * 0.7, k.v.z, k.lean);
        iFly.setXYZW(i, k.amp, k.tail, k.b.span, k.b.kind);
      });
      iPos.needsUpdate = iDir.needsUpdate = iFly.needsUpdate = true;
      const u = uniforms;
      u.uOn.value = on;
      const sun = ctx.time?.sunDir;
      if (sun) u.uSunDir.value.copy(sun);
      const high = Math.max(0, Math.min(1, u.uSunDir.value.y / 0.4));
      u.uSun.value.setRGB(1, 0.62 + 0.28 * high, 0.34 + 0.4 * high);
      u.uSun.value.multiplyScalar(1.7 * Math.min(1, 0.25 + high));
      const up = 0.3 + 0.7 * high;
      u.uSky.value.setRGB(0.62 * up, 0.72 * up, 0.95 * up);
      // sunlit grass throws its light back up at their bellies
      u.uGround.value.setRGB(0.36 * up, 0.37 * up, 0.22 * up);
      const fog = ctx.scene.fog as THREE.FogExp2 | null;
      if (fog) {
        u.uFog.value.copy(fog.color);
        u.uFogD.value = fog.density;
      }
    },
    dispose(): void {
      mesh.removeFromParent();
      geo.dispose();
      shape.dispose();
      mat.dispose();
    },
  };
}
