import * as THREE from "three";
import type { GameContext } from "../../core/types";

/** A flock of crows that bursts out of the grass and is gone. One draw call, moved by its shader. */

const COUNT = 28;
const LIFE = 7;

/** Body, tail and two wings of two panels each; `aWing` is how far out on the wing a corner is. */
function crowShape(): { position: Float32Array; wing: Float32Array } {
  const p: number[] = [];
  const w: number[] = [];
  const tri = (...v: [number, number, number, number][]) => {
    for (const [x, y, z, k] of v) {
      p.push(x, y, z);
      w.push(k);
    }
  };
  const nose: [number, number, number, number] = [0, 0.02, 0.27, 0];
  const back: [number, number, number, number] = [0, 0, -0.17, 0];
  const ring: [number, number, number, number][] = [
    [0, 0.075, 0.03, 0],
    [0.055, 0, 0.03, 0],
    [0, -0.06, 0.03, 0],
    [-0.055, 0, 0.03, 0],
  ];
  for (let i = 0; i < 4; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % 4]!;
    tri(nose, a, b);
    tri(back, b, a);
  }
  tri(back, [0.07, 0, -0.36, 0], [-0.07, 0, -0.36, 0]);
  for (const s of [1, -1]) {
    const a: [number, number, number, number] = [0.03 * s, 0.02, 0.12, 0];
    const b: [number, number, number, number] = [0.03 * s, 0.02, -0.09, 0];
    const c: [number, number, number, number] = [0.25 * s, 0.02, 0.14, 0.5];
    const d: [number, number, number, number] = [0.25 * s, 0.02, -0.12, 0.5];
    const e: [number, number, number, number] = [0.52 * s, 0.02, -0.06, 1];
    tri(a, b, c);
    tri(c, b, d);
    tri(c, d, e);
  }
  return { position: new Float32Array(p), wing: new Float32Array(w) };
}

export function createCrows(ctx: GameContext) {
  const shape = crowShape();
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(shape.position, 3));
  geo.setAttribute("aWing", new THREE.BufferAttribute(shape.wing, 1));
  geo.instanceCount = COUNT;
  const seed = new Float32Array(COUNT * 4);
  for (let i = 0; i < seed.length; i++) seed[i] = Math.random();
  geo.setAttribute("aSeed", new THREE.InstancedBufferAttribute(seed, 4));
  const uniforms = {
    uAge: { value: 0 },
    uAt: { value: new THREE.Vector3() },
    uAway: { value: new THREE.Vector2(0, 1) },
    uFog: { value: (ctx.scene.fog as THREE.FogExp2 | null)?.color },
  };
  const mesh = new THREE.Mesh(
    geo,
    new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms,
      vertexShader: /* glsl */ `
        attribute float aWing;
        attribute vec4 aSeed;
        uniform float uAge;
        uniform vec3 uAt;
        uniform vec2 uAway;
        varying float vFar;
        varying float vUp;
        void main() {
          float t = max(0.0, uAge - aSeed.x * 0.7);
          // up first, then away, each on a line of its own
          vec2 side = vec2(-uAway.y, uAway.x);
          vec2 way = normalize(uAway + side * (aSeed.y * 2.6 - 1.3));
          float run = t * t / (t + 0.7) * (4.5 + 3.0 * aSeed.z);
          vec3 c = uAt + vec3(aSeed.y - 0.5, 0.0, aSeed.w - 0.5) * vec3(7.0, 0.0, 7.0);
          c.xz += way * run;
          c.y += 0.12 + 3.4 * t * (0.75 + 0.5 * aSeed.w) + 0.4 * sin(t * 3.0 + aSeed.z * 20.0);
          vec3 f = normalize(vec3(way.x, 0.35, way.y));
          vec3 r = normalize(cross(vec3(0.0, 1.0, 0.0), f));
          vec3 u = cross(f, r);
          float beat = sin(t * (21.0 + 5.0 * aSeed.z) + aSeed.w * 6.28);
          vec3 p = position;
          p.y += aWing * (0.3 * beat + 0.08);
          p.x *= 1.0 - 0.18 * aWing * abs(beat);
          p *= t > 0.0 ? 1.5 : 0.0;
          vec4 mv = viewMatrix * vec4(c + r * p.x + u * p.y + f * p.z, 1.0);
          vFar = -mv.z;
          vUp = u.y * 0.5 + 0.5 + 0.9 * p.y + 0.3 * aWing * beat;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uFog;
        varying float vFar;
        varying float vUp;
        void main() {
          // black, with the sheen of the sky on whatever faces up
          vec3 c = mix(vec3(0.004, 0.004, 0.005), uFog * 0.4 + 0.004, smoothstep(0.75, 1.25, vUp));
          gl_FragColor = vec4(mix(c, uFog, 1.0 - exp(-max(vFar - 20.0, 0.0) * 0.012)), 1.0);
        }`,
    }),
  );
  mesh.name = "crows";
  mesh.frustumCulled = false;
  mesh.visible = false;
  ctx.scene.add(mesh);

  return {
    /** Up from `at`, away from the player. */
    burst(at: THREE.Vector3): void {
      uniforms.uAt.value.copy(at);
      const p = ctx.player.position;
      uniforms.uAway.value.set(at.x - p.x, at.z - p.z).normalize();
      uniforms.uAge.value = 0;
      mesh.visible = true;
    },
    update(dt: number): void {
      if (!mesh.visible) return;
      uniforms.uAge.value += dt;
      if (uniforms.uAge.value > LIFE) mesh.visible = false;
    },
    clear(): void {
      mesh.visible = false;
    },
    get up(): boolean {
      return mesh.visible;
    },
    dispose(): void {
      mesh.removeFromParent();
      geo.dispose();
      mesh.material.dispose();
    },
  };
}
