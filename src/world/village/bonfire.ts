import * as THREE from "three";
import type { GameContext, System } from "../../core/types";
import { SQUARE } from "../layout";
import { MeshBuilder, toMesh, type Mats } from "./util";

/** The fire in the square: lit at dusk, burning down to embers after dawn. */

export const FIRE = {
  x: SQUARE.x,
  z: SQUARE.z - 0.5,
  height: 1.55,
  width: 1.15,
  light: 34,
  reach: 24,
  sparks: 26,
};

const NOISE = /* glsl */ `
float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vn(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) { return vn(p) * 0.55 + vn(p * 2.1 + 7.3) * 0.3 + vn(p * 4.3 + 1.7) * 0.15; }
`;

function flames(): THREE.InstancedMesh {
  const geo = new THREE.PlaneGeometry(1, 1);
  geo.translate(0, 0.5, 0);
  const mat = new THREE.ShaderMaterial({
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
        vSeed = fract(c.x * 7.3 + c.z * 3.1);
        vec3 size = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), 1.0);
        vec3 to = normalize(vec3(cameraPosition.x - c.x, 0.0, cameraPosition.z - c.z));
        vec3 side = vec3(to.z, 0.0, -to.x);
        vec3 w = c.xyz + side * position.x * size.x + vec3(0.0, position.y * size.y, 0.0);
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv; varying float vSeed;
      uniform float uTime; uniform float uHeat;
      ${NOISE}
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
        vec3 col = mix(vec3(1.0, 0.16, 0.02), vec3(1.0, 0.46, 0.09), smoothstep(0.1, 0.45, f));
        col = mix(col, vec3(1.0, 0.8, 0.42), smoothstep(0.42, 0.95, f));
        gl_FragColor = vec4(col * a * 0.6, a);
        #include <colorspace_fragment>
      }`,
  });
  const im = new THREE.InstancedMesh(geo, mat, 5);
  im.frustumCulled = false;
  im.renderOrder = 5;
  return im;
}

export function createBonfire(ctx: GameContext, mats: Mats): System {
  const group = new THREE.Group();
  group.name = "bonfire";
  const y = ctx.terrain.heightAt(FIRE.x, FIRE.z);
  group.position.set(FIRE.x, y, FIRE.z);
  ctx.scene.add(group);

  // charred logs leaning together
  const b = new MeshBuilder();
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.3;
    const r = 0.44;
    b.cylinder(
      new THREE.Vector3(Math.cos(a) * r, 0.06, Math.sin(a) * r),
      new THREE.Vector3(
        -Math.cos(a) * 0.06,
        0.5 + (i % 3) * 0.05,
        -Math.sin(a) * 0.06,
      ),
      0.075,
      0.055,
      9,
    );
  }
  const logs = toMesh(b, mats.bark, { cast: true });
  if (logs) group.add(logs);

  // embers under them
  const coal = new THREE.Mesh(
    new THREE.CircleGeometry(0.5, 20).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({
      color: 0x000000,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  coal.position.y = 0.1;
  group.add(coal);

  const fl = flames();
  const m = new THREE.Matrix4();
  [
    [0, 0, 1, 1],
    [0.2, 0.1, 0.72, 0.72],
    [-0.21, 0.07, 0.7, 0.66],
    [0.06, -0.2, 0.75, 0.8],
    [-0.08, 0.2, 0.6, 0.55],
  ].forEach(([x, z, w, h], i) => {
    m.makeScale(FIRE.width * w, FIRE.height * h, 1).setPosition(x, 0.08, z);
    fl.setMatrixAt(i, m);
  });
  group.add(fl);

  // sparks
  const n = FIRE.sparks;
  const pos = new Float32Array(n * 3);
  const vel = new Float32Array(n * 3);
  const age = new Float32Array(n).fill(9);
  const spark = new THREE.BufferGeometry();
  spark.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  const sparks = new THREE.Points(
    spark,
    new THREE.PointsMaterial({
      color: new THREE.Color(1.6, 0.62, 0.16),
      size: 0.028,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  sparks.frustumCulled = false;
  group.add(sparks);

  const light = new THREE.PointLight(0xff9040, 0, FIRE.reach, 1.7);
  light.position.set(0, 1.0, 0);
  group.add(light);

  const mat = fl.material as THREE.ShaderMaterial;
  let heat = 0;
  return {
    update(dt, time) {
      if (dt <= 0) return;
      const ph = ctx.time?.phase;
      const want =
        ph === "night" || ph === "dusk" ? 1 : ph === "dawn" ? 0.45 : 0;
      heat += (want - heat) * Math.min(1, dt * (want > heat ? 0.5 : 0.12));
      const on = heat > 0.02;
      fl.visible = sparks.visible = coal.visible = on;
      const flick =
        0.86 +
        0.08 * Math.sin(time * 11.3) * Math.sin(time * 4.7) +
        0.06 * Math.sin(time * 23.1 + 1.3);
      // stays in the scene at zero: changing the number of lights recompiles every shader
      light.intensity = on ? FIRE.light * heat * flick : 0;
      if (!on) return;
      light.position.x = Math.sin(time * 6.1) * 0.05;
      light.position.z = Math.cos(time * 7.3) * 0.05;
      mat.uniforms.uTime!.value = time;
      mat.uniforms.uHeat!.value = Math.min(1, heat * 1.15);
      (coal.material as THREE.MeshBasicMaterial).color.setRGB(
        1.1 * heat * flick,
        0.26 * heat * flick,
        0.04 * heat,
      );
      for (let i = 0; i < n; i++) {
        const j = i * 3;
        age[i]! += dt;
        if (age[i]! > 1.4 + (i % 7) * 0.25) {
          if (Math.random() > heat * dt * 4) {
            pos[j + 1] = -5;
            continue;
          }
          age[i] = 0;
          pos[j] = (Math.random() - 0.5) * 0.4;
          pos[j + 1] = 0.4 + Math.random() * 0.4;
          pos[j + 2] = (Math.random() - 0.5) * 0.4;
          vel[j] = (Math.random() - 0.5) * 0.5;
          vel[j + 1] = 1.1 + Math.random() * 1.3;
          vel[j + 2] = (Math.random() - 0.5) * 0.5;
        }
        vel[j]! += Math.sin(time * 5 + i * 2.1) * dt * 1.6;
        vel[j + 2]! += Math.cos(time * 4.3 + i) * dt * 1.6;
        pos[j]! += vel[j]! * dt;
        pos[j + 1]! += vel[j + 1]! * dt;
        pos[j + 2]! += vel[j + 2]! * dt;
      }
      spark.getAttribute("position").needsUpdate = true;
    },
    dispose() {
      ctx.scene.remove(group);
    },
  };
}
