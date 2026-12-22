import * as THREE from "three";
import type { GameContext } from "../core/types";
import { getGround } from "./ground/ground";
import { RIVER_LINE } from "./ground/riverShape";
import { nearest, placeAt, random, type Near } from "./riverlife-course";
import { riverStones } from "./river-stones";

/** What the river carries (leaves, a few twigs) and the dragonflies that hunt along its banks. */

const REACH = 34;

/** A stone in the stream, in the river's own measures. */
interface Rock {
  along: number;
  off: number;
  r: number;
}

interface Bit {
  along: number;
  /** -1..1 across the water. */
  lane: number;
  i: number;
  yaw: number;
  size: number;
  seed: number;
}

/** A dry leaf, cupped along its middle rib. */
function leafGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  const w = [0, 0.2, 0.31, 0.28, 0.13, 0];
  w.forEach((h, i) => {
    const z = i / (w.length - 1) - 0.5;
    const lift = 0.35 * z * z;
    pos.push(-h, lift + h * 0.34, z, 0, lift, z, h, lift + h * 0.3, z);
    if (!i) return;
    const b = i * 3;
    for (const k of [0, 1])
      idx.push(b + k - 3, b + k, b + k - 2, b + k - 2, b + k, b + k + 1);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** A forked stick, length 1. */
function twigGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  const stick = (
    a: THREE.Vector3,
    b: THREE.Vector3,
    ra: number,
    rb: number,
  ) => {
    const d = b.clone().sub(a).normalize();
    const s = new THREE.Vector3(-d.z, 0, d.x);
    const u = new THREE.Vector3().crossVectors(s, d);
    const o = pos.length / 3;
    for (const [p, r] of [
      [a, ra],
      [b, rb],
    ] as const)
      for (let k = 0; k < 5; k++) {
        const t = (k / 5) * Math.PI * 2;
        const q = p
          .clone()
          .addScaledVector(s, Math.cos(t) * r)
          .addScaledVector(u, Math.sin(t) * r);
        pos.push(q.x, q.y, q.z);
      }
    for (let k = 0; k < 5; k++) {
      const n = (k + 1) % 5;
      idx.push(o + k, o + n, o + k + 5, o + n, o + n + 5, o + k + 5);
    }
  };
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  stick(v(0, 0, -0.5), v(0.03, 0.01, -0.1), 0.016, 0.013);
  stick(v(0.03, 0.01, -0.1), v(-0.02, 0, 0.5), 0.013, 0.005);
  stick(v(0.03, 0.01, -0.1), v(0.2, 0.05, 0.16), 0.008, 0.003);
  stick(v(0, 0, 0.2), v(-0.13, 0.03, 0.4), 0.006, 0.003);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export function createDrift(ctx: GameContext) {
  const { waterY } = getGround();
  const r = random(915);
  const make = (
    geo: THREE.BufferGeometry,
    n: number,
    size: [number, number],
    colors: number[],
  ) => {
    const mat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
    const mesh = new THREE.InstancedMesh(geo, mat, n);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.name = "litter_drift";
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    const c = new THREE.Color();
    const bits: Bit[] = [];
    for (let i = 0; i < n; i++) {
      bits.push({
        along: (r() * 2 - 1) * REACH,
        lane: r() * 1.8 - 0.9,
        i: 0,
        yaw: r() * 7,
        size: size[0] + (size[1] - size[0]) * r(),
        seed: r() * 100,
      });
      c.setHex(colors[i % colors.length]);
      mesh.setColorAt(i, c.multiplyScalar(0.75 + r() * 0.5));
    }
    ctx.scene.add(mesh);
    return { mesh, bits };
  };
  const sets = [
    make(
      leafGeometry(),
      42,
      [0.05, 0.1],
      [0x8a5a22, 0xa67c2a, 0x6b4420, 0x7d7a2c, 0x7a4c2a],
    ),
    make(twigGeometry(), 5, [0.35, 0.8], [0x4a3b2a, 0x5a4632]),
  ];

  const at0: Near = { i: 0, shore: 0 };
  const rocks: Rock[] = riverStones().map((s) => {
    const q = RIVER_LINE[nearest(s.x, s.z, at0).i];
    const ox = s.x - q.x;
    const oz = s.z - q.z;
    return {
      along: q.along + ox * q.dx + oz * q.dz,
      off: oz * q.dx - ox * q.dz,
      r: s.r,
    };
  });
  /** Those near the player; `n` of them count. */
  const close = new Array<Rock>(24);
  let n = 0;
  let timer = 0;

  const m = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const e = new THREE.Euler(0, 0, 0, "YXZ");
  const at = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const p = { x: 0, z: 0 };

  return (dt: number, time: number, near: Near): void => {
    const on = near.shore < 32;
    const here = RIVER_LINE[near.i].along;
    timer -= dt;
    if (on && timer <= 0) {
      timer = 0.5;
      n = 0;
      for (const k of rocks)
        if (n < close.length && Math.abs(k.along - here) < REACH)
          close[n++] = k;
    }
    for (const { mesh, bits } of sets) {
      mesh.visible = on;
      if (!on) continue;
      for (let k = 0; k < bits.length; k++) {
        const b = bits[k];
        // fast in the middle, idling and turning in the slack water by the banks
        const slack = b.lane * b.lane;
        const eddy =
          Math.sin(time * 0.31 + b.seed) + Math.sin(time * 0.17 + b.seed * 1.7);
        let v = 0.62 * (1 - 0.84 * slack) + 0.05 * eddy;
        let spin = 0.12 + 0.55 * slack;
        const half = RIVER_LINE[b.i].half;
        for (let j = 0; j < n; j++) {
          const k = close[j];
          const da = b.along - k.along;
          if (da < -k.r - 0.7 || da > k.r + 1.6) continue;
          const o = b.lane * half - k.off;
          const wide = k.r + 0.16;
          if (Math.abs(o) > wide) continue;
          if (da < k.r * 0.6) {
            // parted by the stone
            b.lane += ((o < 0 ? -1 : 1) * dt * 0.55) / half;
          } else {
            // held in the still water behind it, turning
            v *= 0.12 + (0.5 * Math.max(0, da - k.r)) / 1.6;
            spin = 1.5;
          }
        }
        b.along += dt * v;
        b.lane +=
          dt * 0.022 * Math.sin(time * 0.23 + b.seed * 2.3 + b.along * 0.2);
        if (b.lane > 0.93) b.lane = 0.93;
        else if (b.lane < -0.93) b.lane = -0.93;
        b.yaw += dt * spin * Math.sin(b.seed + time * 0.11);
        if (b.along > here + REACH || b.along < here - REACH) {
          const t = (b.along - here + REACH) / (2 * REACH);
          b.along -= Math.floor(t) * 2 * REACH;
        }
        if (Math.abs(b.i - near.i) > 45) b.i = near.i;
        b.i = placeAt(b.along, b.lane * RIVER_LINE[b.i].half, b.i, p);
        const rock = Math.sin(time * 1.7 + b.seed * 9);
        e.set(0.05 * rock, b.yaw, 0.05 * Math.sin(time * 1.3 + b.seed * 5));
        m.compose(
          at.set(p.x, waterY + 0.004 + 0.003 * rock, p.z),
          quat.setFromEuler(e),
          scale.setScalar(b.size),
        );
        mesh.setMatrixAt(k, m);
      }
      mesh.instanceMatrix.needsUpdate = true;
    }
  };
}

/** Dragonflies: they dash, stand in the air, turn and dash again, always along the same reeds. */
export function createDragonflies(ctx: GameContext) {
  const { waterY } = getGround();
  const r = random(63);
  const pos: number[] = [];
  const part: number[] = [];
  const tri = (k: number, ...v: number[]) => {
    pos.push(...v);
    part.push(k, k, k);
  };
  // body: a thin rod with a thicker chest; metres
  const ring = (z: number, w: number) => [
    [-w, 0, z],
    [0, w, z],
    [w, 0, z],
    [0, -w, z],
  ];
  const rods = [
    ring(-0.017, 0.0014),
    ring(-0.013, 0.0042),
    ring(-0.002, 0.0036),
    ring(0.004, 0.0013),
    ring(0.042, 0.0012),
    ring(0.047, 0.0004),
  ];
  for (let j = 1; j < rods.length; j++)
    for (let k = 0; k < 4; k++) {
      const n = (k + 1) % 4;
      const a = rods[j - 1];
      const b = rods[j];
      tri(0, ...a[k], ...a[n], ...b[k]);
      tri(0, ...a[n], ...b[n], ...b[k]);
    }
  for (const s of [-1, 1])
    for (const [z, sweep, k] of [
      [-0.008, -0.006, 1],
      [-0.001, 0.008, 2],
    ]) {
      const a = [0, 0.003, z];
      const b = [s * 0.03, 0.003, z + sweep - 0.004];
      const c = [s * 0.036, 0.003, z + sweep + 0.002];
      const d = [s * 0.028, 0.003, z + sweep + 0.007];
      tri(k, ...a, ...b, ...c);
      tri(k, ...a, ...c, ...d);
    }

  const n = 110;
  const home = new Float32Array(n * 4);
  const p = { x: 0, z: 0 };
  for (let i = 0; i < n; i++) {
    const s = RIVER_LINE[Math.floor(RIVER_LINE.length * (0.2 + 0.6 * r()))];
    const side = r() < 0.5 ? -1 : 1;
    placeAt(s.along, side * (s.half * (0.75 + r() * 0.4)), 0, p);
    const y = Math.max(waterY, ctx.terrain.heightAt(p.x, p.z));
    home.set([p.x, y + 0.45 + r() * 0.5, p.z, r() * 100], i * 4);
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("aPart", new THREE.Float32BufferAttribute(part, 1));
  g.setAttribute("aHome", new THREE.InstancedBufferAttribute(home, 4));
  g.instanceCount = n;
  const uniforms = { uT: { value: 0 }, uLight: { value: 1 } };
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms,
    vertexShader: /* glsl */ `
      attribute float aPart;
      attribute vec4 aHome;
      uniform float uT;
      varying vec4 vC;
      varying float vUp;
      vec3 h3(float n) { return fract(sin(vec3(n, n + 17.3, n + 41.7) * vec3(91.3, 47.9, 63.1)) * 4753.545) * 2.0 - 1.0; }
      void main() {
        float id = aHome.w;
        float T = uT * (0.55 + 0.3 * fract(id * 7.7)) + id;
        float k = floor(T);
        float f = T - k;
        vec3 reach = vec3(1.7, 0.32, 1.7);
        vec3 a = h3(k + id) * reach;
        vec3 b = h3(k + 1.0 + id) * reach;
        float go = smoothstep(0.0, 0.34, f);
        vec3 c = aHome.xyz + mix(a, b, go);
        c += vec3(sin(uT * 3.1 + id), sin(uT * 4.3 + id * 2.0), cos(uT * 2.7 + id)) * 0.012;
        vec3 before = a - h3(k - 1.0 + id) * reach;
        vec3 d = mix(before, b - a, smoothstep(0.0, 0.1, f));
        vec2 dir = normalize(d.xz + 1e-4);
        vec3 p = position;
        // the hind wings beat against the fore wings
        if (aPart > 0.5) p.y += abs(p.x) * sin(uT * 190.0 + aPart * 3.14159 + id) * 0.8;
        p *= 1.15;
        vec3 w = c + vec3(-dir.y, 0.0, dir.x) * p.x + vec3(0.0, p.y, 0.0) - vec3(dir.x, 0.0, dir.y) * p.z;
        vec4 mv = viewMatrix * vec4(w, 1.0);
        vUp = position.y;
        vec3 body = fract(id * 3.3) < 0.6 ? vec3(0.02, 0.16, 0.42) : vec3(0.04, 0.24, 0.1);
        vC = aPart > 0.5 ? vec4(0.5, 0.56, 0.6, 0.3) : vec4(body, 1.0);
        vC.a *= smoothstep(26.0, 14.0, -mv.z);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uLight;
      varying vec4 vC;
      varying float vUp;
      void main() {
        if (vC.a < 0.02) discard;
        gl_FragColor = vec4(vC.rgb * uLight * (1.0 + vUp * 160.0), vC.a);
      }`,
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = "pond_dragonflies";
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  ctx.scene.add(mesh);

  return (_dt: number, time: number, near: Near): void => {
    const day = Math.max(0, 1 - (ctx.time?.nightFactor ?? 0) * 2.2);
    mesh.visible = day > 0.05 && near.shore < 26;
    uniforms.uT.value = time;
    uniforms.uLight.value = day;
  };
}
