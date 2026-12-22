import * as THREE from "three";
import type { GameContext } from "../../core/types";

/**
 * Smoke of whatever burns: soft lumps that rise, swell, turn and are torn apart by the wind. Each is
 * lit by the sky from above and, near the fire, by the flames from below; without that light black
 * smoke cannot be seen against a black sky. One draw call, back to front.
 */

const MAX = 760;
/** What the wind does to it higher up (m/s). */
const WIND = { x: 0.62, z: 0.3 };

/** Four lumps in a 2 x 2 sheet: r, g = which way the surface looks, b = its folds, a = thickness. */
function lumps(): THREE.DataTexture {
  const S = 128;
  const W = S * 2;
  const data = new Uint8Array(W * W * 4);
  const hash = (x: number, y: number, s: number) => {
    const q = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453;
    return q - Math.floor(q);
  };
  const vn = (x: number, y: number, s: number) => {
    const i = Math.floor(x);
    const j = Math.floor(y);
    let f = x - i;
    let g = y - j;
    f = f * f * (3 - 2 * f);
    g = g * g * (3 - 2 * g);
    const a = hash(i, j, s) * (1 - f) + hash(i + 1, j, s) * f;
    const b = hash(i, j + 1, s) * (1 - f) + hash(i + 1, j + 1, s) * f;
    return a * (1 - g) + b * g;
  };
  // billows: rounded humps with sharp folds between them
  const billow = (x: number, y: number, s: number) => {
    let v = 0;
    let k = 0.5;
    let f = 1;
    for (let o = 0; o < 5; o++) {
      v += (1 - Math.abs(vn(x * f, y * f, s + o) * 2 - 1)) * k;
      f *= 2.1;
      k *= 0.52;
    }
    return v;
  };
  const h = new Float32Array(S * S);
  for (let c = 0; c < 4; c++) {
    for (let y = 0; y < S; y++)
      for (let x = 0; x < S; x++) {
        const u = (x / S) * 2 - 1;
        const v = (y / S) * 2 - 1;
        const wx = u + (vn(u * 2 + 5, v * 2, c * 9 + 1) - 0.5) * 0.5;
        const wy = v + (vn(u * 2, v * 2 + 5, c * 9 + 2) - 0.5) * 0.5;
        const n = billow(wx * 1.9 + 7, wy * 1.9 + 3, c * 13);
        const round = Math.max(0, 1 - (wx * wx + wy * wy) * 1.25);
        const rim = Math.max(0, 1 - (u * u + v * v)) ** 0.6;
        h[y * S + x] = Math.max(0, round * 0.75 + (n - 0.55) * 0.95) * rim;
      }
    const at = (x: number, y: number) =>
      h[Math.min(S - 1, Math.max(0, y)) * S + Math.min(S - 1, Math.max(0, x))]!;
    for (let y = 0; y < S; y++)
      for (let x = 0; x < S; x++) {
        const nx = (at(x - 2, y) - at(x + 2, y)) * 5;
        const ny = (at(x, y - 2) - at(x, y + 2)) * 5;
        const l = Math.hypot(nx, ny, 1);
        const i = ((y + (c >> 1) * S) * W + x + (c & 1) * S) * 4;
        const a = at(x, y);
        data[i] = (nx / l) * 127 + 128;
        data[i + 1] = (ny / l) * 127 + 128;
        data[i + 2] = Math.min(255, a * 200);
        data[i + 3] = Math.min(255, a * 300);
      }
  }
  const t = new THREE.DataTexture(data, W, W);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

export interface Puff {
  /** Radius at first (m); it grows to about four times that. */
  size: number;
  /** 0..1 */
  thick: number;
  /** 0..1: how much of the fire it still catches. */
  heat: number;
  life?: number;
}

const pos = new Float32Array(MAX * 3);
const vel = new Float32Array(MAX * 3);
/** age, life, first radius, thickness */
const run = new Float32Array(MAX * 4);
/** heat, angle, turning, number */
const look = new Float32Array(MAX * 4);
let head = 0;
let busy = 0;

export const smoke = {
  get busy(): number {
    return busy;
  },
  puff(x: number, y: number, z: number, o: Puff): void {
    const i = head;
    head = (head + 1) % MAX;
    const r = Math.random;
    pos.set([x, y, z], i * 3);
    vel.set(
      [(r() - 0.5) * 0.5, 1 + r() * 0.7 + o.heat * 0.7, (r() - 0.5) * 0.5],
      i * 3,
    );
    run.set([0, (o.life ?? 3.6) * (0.75 + r() * 0.5), o.size, o.thick], i * 4);
    look.set([o.heat, r() * 6.28, (r() - 0.5) * 1.1, r()], i * 4);
    busy = Math.max(busy, 1);
  },
  clear(): void {
    run.fill(0);
    busy = 0;
  },
};

export function createSmoke(ctx: GameContext) {
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(
      [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0],
      3,
    ),
  );
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  const aPos = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
  const aLook = new THREE.InstancedBufferAttribute(
    new Float32Array(MAX * 4),
    4,
  );
  aPos.setUsage(THREE.DynamicDrawUsage);
  aLook.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute("aPos", aPos);
  geo.setAttribute("aLook", aLook);
  geo.instanceCount = 1;
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uMap: { value: lumps() },
      uSky: { value: new THREE.Color() },
      uGround: { value: new THREE.Color() },
      uFire: { value: 1 },
    },
    vertexShader: /* glsl */ `
      attribute vec4 aPos;  // place, radius
      attribute vec4 aLook; // opacity, age 0..1, heat, angle + number
      varying vec2 vUv; varying vec2 vTurn; varying vec3 vLook;
      void main() {
        float a = fract(aLook.w) * 6.2831853;
        vTurn = vec2(cos(a), sin(a));
        float cell = floor(aLook.w);
        vUv = (position.xy * 0.485 + 0.5 + vec2(mod(cell, 2.0), floor(cell / 2.0))) * 0.5;
        vec4 mv = viewMatrix * vec4(aPos.xyz, 1.0);
        vec2 p = position.xy;
        mv.xy += vec2(p.x * vTurn.x - p.y * vTurn.y, p.x * vTurn.y + p.y * vTurn.x) * aPos.w;
        // nothing in the eyes, and the night air swallows it far off
        float d = -mv.z;
        vLook = vec3(aLook.x * smoothstep(0.35, 1.6, d) * exp(-d * d * 0.00006), aLook.yz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap; uniform vec3 uSky; uniform vec3 uGround; uniform float uFire;
      varying vec2 vUv; varying vec2 vTurn; varying vec3 vLook;
      void main() {
        vec4 t = texture2D(uMap, vUv);
        // eaten from the edges as it thins out
        float gone = vLook.y * vLook.y * 0.55;
        float a = smoothstep(gone, gone + 0.5, t.a) * vLook.x;
        if (a < 0.004) discard;
        vec2 n = t.rg * 2.0 - 1.0;
        float up = (n.x * vTurn.y + n.y * vTurn.x) * 0.5 + 0.5;
        float fold = 0.55 + 0.45 * t.b;
        vec3 c = mix(uGround, uSky, smoothstep(0.15, 0.95, up)) * fold;
        c += vec3(1.0, 0.3, 0.06) * uFire * vLook.z * (0.2 + 0.8 * smoothstep(0.75, 0.1, up)) * fold;
        gl_FragColor = vec4(c, a);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "smoke";
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  ctx.scene.add(mesh);

  const order: number[] = [];
  const far = new Float32Array(MAX);
  return {
    update(dt: number, time: number): void {
      if (!busy) {
        geo.instanceCount = 0;
        return;
      }
      const eye = ctx.camera.position;
      order.length = 0;
      for (let i = 0; i < MAX; i++) {
        const k = i * 4;
        const j = i * 3;
        if (run[k + 1]! <= 0) continue;
        run[k]! += dt;
        if (run[k]! >= run[k + 1]!) {
          run[k + 1] = 0;
          continue;
        }
        const drag = Math.min(1, dt * 0.9);
        const age = run[k]!;
        const no = look[k + 3]!;
        // it slows down as it cools, and rolls about on the way
        vel[j]! +=
          (WIND.x +
            Math.sin(time * 0.9 + no * 40 + age * 1.7) * 0.45 -
            vel[j]!) *
          drag;
        vel[j + 1]! += (0.75 - vel[j + 1]!) * drag * 0.8;
        vel[j + 2]! +=
          (WIND.z +
            Math.cos(time * 0.8 + no * 53 + age * 1.9) * 0.45 -
            vel[j + 2]!) *
          drag;
        pos[j]! += vel[j]! * dt;
        pos[j + 1]! += vel[j + 1]! * dt;
        pos[j + 2]! += vel[j + 2]! * dt;
        look[k + 1]! += look[k + 2]! * dt * (1 - 0.6 * (age / run[k + 1]!));
        far[i] =
          (pos[j]! - eye.x) ** 2 +
          (pos[j + 1]! - eye.y) ** 2 +
          (pos[j + 2]! - eye.z) ** 2;
        order.push(i);
      }
      busy = order.length;
      order.sort((a, b) => far[b]! - far[a]!);
      const A = aPos.array as Float32Array;
      const B = aLook.array as Float32Array;
      order.forEach((i, n) => {
        const k = i * 4;
        const j = i * 3;
        const age = run[k]!;
        const q = age / run[k + 1]!;
        A[n * 4] = pos[j]!;
        A[n * 4 + 1] = pos[j + 1]!;
        A[n * 4 + 2] = pos[j + 2]!;
        A[n * 4 + 3] = run[k + 2]! * (1 + 3.4 * (1 - (1 - q) ** 1.7));
        B[n * 4] = run[k + 3]! * Math.min(1, age * 5) * (1 - q) ** 0.9;
        B[n * 4 + 1] = q;
        B[n * 4 + 2] = look[k]! * Math.exp(-age * 2.9);
        const turn = (((look[k + 1]! / 6.2831853) % 1) + 1) % 1;
        B[n * 4 + 3] = Math.floor(look[k + 3]! * 4) + turn * 0.999;
      });
      for (const a of [aPos, aLook]) {
        a.clearUpdateRanges();
        a.addUpdateRange(0, busy * 4);
        a.needsUpdate = true;
      }
      geo.instanceCount = busy;
      // the night exposure is five times that of the day
      const night = ctx.time?.nightFactor ?? 0;
      const u = mat.uniforms;
      (u.uSky!.value as THREE.Color).setRGB(
        THREE.MathUtils.lerp(0.2, 0.03, night),
        THREE.MathUtils.lerp(0.195, 0.032, night),
        THREE.MathUtils.lerp(0.19, 0.038, night),
      );
      (u.uGround!.value as THREE.Color)
        .copy(u.uSky!.value as THREE.Color)
        .multiplyScalar(0.28);
      u.uFire!.value = THREE.MathUtils.lerp(0.6, 0.55, night);
    },
    dispose(): void {
      ctx.scene.remove(mesh);
      geo.dispose();
      mat.dispose();
      smoke.clear();
    },
  };
}
