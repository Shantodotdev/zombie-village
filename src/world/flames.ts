import * as THREE from "three";
import type { GameContext, System } from "../core/types";

/** Torn tongues of fire on camera-facing cards; shared by the bonfire and everything that burns. */
export function flameMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: { uTime: { value: 0 }, uHeat: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv; varying float vSeed;
      void main() {
        vUv = uv;
        vec4 c = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        vSeed = fract(float(gl_InstanceID) * 0.377);
        vec2 size = vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz));
        vec3 to = normalize(vec3(cameraPosition.x - c.x, 0.0, cameraPosition.z - c.z) + 1e-5);
        vec3 side = vec3(to.z, 0.0, -to.x);
        vec3 w = c.xyz + side * position.x * size.x + vec3(0.0, position.y * size.y, 0.0);
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv; varying float vSeed;
      uniform float uTime; uniform float uHeat;
      float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float vn(vec2 p) {
        vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
      }
      float fbm(vec2 p) { return vn(p) * 0.55 + vn(p * 2.1 + 7.3) * 0.3 + vn(p * 4.3 + 1.7) * 0.15; }
      void main() {
        float t = uTime * 1.35 + vSeed * 20.0;
        vec2 p = vec2((vUv.x - 0.5) * 2.0, vUv.y);
        p.x += (fbm(vec2(p.y * 1.6 - t * 1.1, vSeed * 9.0)) - 0.5) * 0.75 * p.y;
        float n = fbm(vec2(p.x * 2.4 + vSeed * 5.0, p.y * 2.2 - t * 1.7));
        // a tongue: wide at the foot, torn towards the tip
        float body = 1.0 - abs(p.x) * (1.25 + p.y * 1.9);
        float f = body - p.y * 0.85 + (n - 0.5) * (0.55 + p.y * 1.5);
        f *= smoothstep(0.0, 0.1, vUv.y) * smoothstep(1.0, 0.8, vUv.y);
        float a = smoothstep(0.08, 0.5, f) * uHeat;
        vec3 col = mix(vec3(1.0, 0.1, 0.008), vec3(1.0, 0.3, 0.035), smoothstep(0.1, 0.45, f));
        col = mix(col, vec3(1.0, 0.6, 0.19), smoothstep(0.42, 0.95, f));
        gl_FragColor = vec4(col * a * 0.42, a);
        #include <colorspace_fragment>
      }`,
  });
}

export function flameGeometry(): THREE.BufferGeometry {
  return new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
}

/** One burning thing. Move `at` every frame; set `left` to 0 to put it out. */
export interface Flame {
  at: THREE.Vector3;
  size: number;
  /** Seconds left. */
  left: number;
  age: number;
}

const MAX = 48;
const list: Flame[] = [];

export const flames = {
  light(at: THREE.Vector3, size: number, seconds: number): Flame {
    const f = { at: at.clone(), size, left: seconds, age: 0 };
    if (list.length >= MAX) list.shift()!.left = 0;
    list.push(f);
    return f;
  },
};

/** Draws every flame in one call, with a light at the ones nearest to the camera. */
export function createFlames(ctx: GameContext): System {
  const mat = flameMaterial();
  mat.uniforms.uHeat!.value = 1.2;
  const im = new THREE.InstancedMesh(flameGeometry(), mat, MAX);
  im.frustumCulled = false;
  im.renderOrder = 6;
  im.count = 0;
  ctx.scene.add(im);
  const glow = new THREE.PointLight(0xff8a3a, 0, 9, 1.8);
  glow.position.set(0, -50, 0);
  ctx.scene.add(glow);
  const m = new THREE.Matrix4();
  return {
    update(dt, time) {
      let near: Flame | null = null;
      let nd = 40 * 40;
      let n = 0;
      for (let i = list.length - 1; i >= 0; i--) {
        const f = list[i]!;
        f.left -= dt;
        f.age += dt;
        if (f.left <= 0) {
          list.splice(i, 1);
          continue;
        }
        const k = f.size * Math.min(1, f.age * 5) * Math.min(1, f.left * 1.5);
        m.makeScale(k * 0.62, k, 1).setPosition(
          f.at.x,
          f.at.y - k * 0.12,
          f.at.z,
        );
        im.setMatrixAt(n++, m);
        const d = f.at.distanceToSquared(ctx.camera.position) / (k + 0.05);
        if (d < nd) {
          nd = d;
          near = f;
        }
      }
      im.count = n;
      if (n) {
        im.instanceMatrix.needsUpdate = true;
        mat.uniforms.uTime!.value = time;
      }
      if (near) {
        glow.position.copy(near.at);
        glow.position.y += 0.2;
        const fl = 0.85 + 0.15 * Math.sin(time * 17) * Math.sin(time * 7.3);
        glow.intensity = Math.min(1, near.size * 1.1) * 14 * fl;
      } else glow.intensity = 0;
    },
    dispose() {
      ctx.scene.remove(im, glow);
      list.length = 0;
    },
  };
}
