import * as THREE from "three";
import type { GameContext, System } from "../../core/types";
import { sfx } from "../player/audio";

/**
 * What the world does when something strikes it: rings and drops on the pond, dust from
 * the ground, chips from wood, sparks from stone. One pool of points, one draw call.
 */

export const RING_COUNT = 12;
/** x, z, start time, strength; read by the water shader. */
export const rings: THREE.Vector4[] = Array.from(
  { length: RING_COUNT },
  () => new THREE.Vector4(0, 0, -100, 0),
);

type Look = "water" | "dust" | "cloud" | "chips" | "sparks";

interface LookSpec {
  colors: number[];
  size: [number, number];
  life: [number, number];
  speed: number;
  /** How much the spray keeps to the surface normal (1 = a jet). */
  focus: number;
  gravity: number;
  drag: number;
  alpha: number;
  glow: boolean;
}

const LOOK: Record<Look, LookSpec> = {
  water: {
    colors: [0xb9c6cc, 0x8fa1a8],
    size: [0.018, 0.045],
    life: [0.35, 0.8],
    speed: 2.6,
    focus: 0.75,
    gravity: 9.8,
    drag: 0.4,
    alpha: 0.75,
    glow: false,
  },
  dust: {
    colors: [0x6b543a, 0x57432e, 0x7a6448],
    size: [0.05, 0.2],
    life: [0.4, 1.1],
    speed: 1.5,
    focus: 0.55,
    gravity: 1.4,
    drag: 3.2,
    alpha: 0.4,
    glow: false,
  },
  /** Old plaster and wood dust that hangs in the air for a while. */
  cloud: {
    colors: [0xa39b90, 0x8f887e, 0xb3aca2],
    size: [0.14, 0.45],
    life: [0.8, 2.4],
    speed: 2.4,
    focus: 0.5,
    gravity: 0.25,
    drag: 2.6,
    alpha: 0.11,
    glow: false,
  },
  chips: {
    colors: [0x8d6a43, 0x6a4c2e, 0xa9895c],
    size: [0.012, 0.03],
    life: [0.35, 0.8],
    speed: 2.6,
    focus: 0.45,
    gravity: 9.8,
    drag: 0.8,
    alpha: 1,
    glow: false,
  },
  sparks: {
    colors: [0xffc06a, 0xff9440],
    size: [0.008, 0.018],
    life: [0.12, 0.35],
    speed: 5.5,
    focus: 0.5,
    gravity: 9.8,
    drag: 1,
    alpha: 1,
    glow: true,
  },
};

const N = 420;

let live: {
  burst(look: Look, at: THREE.Vector3, n: THREE.Vector3, count: number): void;
  ring(x: number, z: number, strength: number): void;
} | null = null;

const UP = new THREE.Vector3(0, 1, 0);

export const impact = {
  /** Loose bits thrown off a surface along its normal. */
  burst(look: Look, at: THREE.Vector3, normal: THREE.Vector3, count: number) {
    live?.burst(look, at, normal, count);
  },
  /** A ring spreading over the pond; strength about 0.2 (a toe) to 1.5 (a body). */
  ring(x: number, z: number, strength: number) {
    live?.ring(x, z, strength);
  },
  /** Something hits the water: ring, drops and sound. */
  splash(at: THREE.Vector3, strength: number, volume: number) {
    live?.ring(at.x, at.z, strength);
    live?.burst("water", at, UP, Math.round(8 + 18 * Math.min(1.5, strength)));
    sfx.splash(volume, at);
  },
};

export async function createImpact(ctx: GameContext): Promise<System> {
  const pos = new Float32Array(N * 3).fill(-1000);
  const vel = new Float32Array(N * 3);
  const col = new Float32Array(N * 4);
  const siz = new Float32Array(N);
  const life = new Float32Array(N);
  const span = new Float32Array(N);
  const spec: LookSpec[] = new Array<LookSpec>(N).fill(LOOK.dust);
  let head = 0;
  let active = 0;
  let now = 0;
  let nextRing = 0;

  const geo = new THREE.BufferGeometry();
  const attr = (n: string, a: Float32Array, k: number) => {
    const b = new THREE.BufferAttribute(a, k).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute(n, b);
    return b;
  };
  const aPos = attr("position", pos, 3);
  const aCol = attr("aCol", col, 4);
  const aSiz = attr("aSize", siz, 1);
  const uniforms = { uPx: { value: 600 }, uLight: { value: 1 } };
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms,
    vertexShader: /* glsl */ `
      attribute vec4 aCol;
      attribute float aSize;
      uniform float uPx;
      varying vec4 vCol;
      varying float vTurn;
      void main() {
        vCol = aCol;
        vec4 mv = viewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        vTurn = aSize < 0.0 ? fract(aSize * -7919.0) * 6.28 : -1.0;
        gl_PointSize = max(1.0, uPx * abs(aSize) / max(0.1, -mv.z));
      }`,
    fragmentShader: /* glsl */ `
      uniform float uLight;
      varying vec4 vCol;
      varying float vTurn;
      void main() {
        vec2 p = gl_PointCoord - 0.5;
        // a sliver lies at some angle
        if (vTurn >= 0.0)
          p = vec2(dot(p, vec2(cos(vTurn), sin(vTurn))), dot(p, vec2(-sin(vTurn), cos(vTurn))) * 5.0);
        float d = length(p) * 2.0;
        // alpha above 1 marks something that glows by itself
        float glow = step(1.0, vCol.a);
        float a = min(vCol.a, 1.0) * smoothstep(1.0, 0.35, d);
        gl_FragColor = vec4(vCol.rgb * mix(uLight, 2.2, glow), a);
      }`,
  });
  const pts = new THREE.Points(geo, mat);
  pts.name = "impact_bits";
  pts.frustumCulled = false;
  pts.renderOrder = 7;
  pts.visible = false;
  ctx.scene.add(pts);

  const c = new THREE.Color();
  live = {
    burst(look, at, n, count) {
      const s = LOOK[look];
      const r = Math.random;
      for (let k = 0; k < count; k++) {
        const i = head;
        head = (head + 1) % N;
        const v = s.speed * (0.35 + 0.65 * r());
        const f = s.focus;
        const j = i * 3;
        pos[j] = at.x + (r() - 0.5) * 0.06;
        pos[j + 1] = at.y + (r() - 0.5) * 0.03;
        pos[j + 2] = at.z + (r() - 0.5) * 0.06;
        vel[j] = (n.x * f + (r() * 2 - 1) * (1 - f)) * v;
        vel[j + 1] = (n.y * f + (r() * 2 - 1) * (1 - f)) * v;
        vel[j + 2] = (n.z * f + (r() * 2 - 1) * (1 - f)) * v;
        siz[i] = s.size[0] + (s.size[1] - s.size[0]) * r();
        // less than nothing marks a sliver, see the shader
        if (look === "chips") siz[i]! *= -2;
        life[i] = span[i] = s.life[0] + (s.life[1] - s.life[0]) * r();
        c.setHex(s.colors[Math.floor(r() * s.colors.length)]!);
        col.set([c.r, c.g, c.b, 0], i * 4);
        spec[i] = s;
      }
      active = 1;
      pts.visible = true;
    },
    ring(x, z, strength) {
      rings[nextRing]!.set(x, z, now, strength);
      nextRing = (nextRing + 1) % RING_COUNT;
    },
  };

  const size = new THREE.Vector2();
  return {
    update(dt, time) {
      now = time;
      if (!active || dt <= 0) return;
      ctx.renderer.getDrawingBufferSize(size);
      uniforms.uPx.value =
        size.y / Math.tan(THREE.MathUtils.degToRad(ctx.camera.fov / 2)) / 2;
      uniforms.uLight.value = 1 - 0.86 * (ctx.time?.nightFactor ?? 0);
      let n = 0;
      for (let i = 0; i < N; i++) {
        if (life[i]! <= 0) continue;
        life[i]! -= dt;
        const j = i * 3;
        if (life[i]! <= 0) {
          pos[j + 1] = -1000;
          col[i * 4 + 3] = 0;
          continue;
        }
        n++;
        const s = spec[i]!;
        const d = Math.exp(-s.drag * dt);
        vel[j]! *= d;
        vel[j + 1] = vel[j + 1]! * d - s.gravity * dt;
        vel[j + 2]! *= d;
        pos[j]! += vel[j]! * dt;
        pos[j + 1]! += vel[j + 1]! * dt;
        pos[j + 2]! += vel[j + 2]! * dt;
        const k = life[i]! / span[i]!;
        col[i * 4 + 3] = s.glow ? 1 + k : s.alpha * Math.min(1, k * 2);
        // dust swells as it thins
        if (s.drag > 2) siz[i]! += dt * 0.25;
      }
      active = n;
      pts.visible = n > 0;
      aPos.needsUpdate = aCol.needsUpdate = aSiz.needsUpdate = true;
    },
    dispose() {
      live = null;
      ctx.scene.remove(pts);
      geo.dispose();
      mat.dispose();
    },
  };
}
