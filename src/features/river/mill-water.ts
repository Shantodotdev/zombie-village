import * as THREE from "three";
import { rr } from "../village/house-parts";
import { mulberry32 } from "../village/util";
import { WHEEL } from "./mill-wheel";

/**
 * Water the wheel throws about, one draw call: drips off the rising paddles, spray where they
 * leave the river and a patch of foam that drifts downstream.
 * aux = (kind: 0 foam, 1 drop; phase; seconds in the air), vel = start velocity,
 * side = corner of the drop's little card.
 */
const G = "9.81";

export interface MillWater {
  mesh: THREE.Mesh;
  time: { value: number };
}

export function buildMillWater(
  frame: THREE.Matrix4,
  axle: THREE.Vector3,
): MillWater {
  const r = mulberry32(99);
  const pos: number[] = [];
  const aux: number[] = [];
  const vel: number[] = [];
  const side: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const p = new THREE.Vector3();
  const put = (
    q: THREE.Vector3,
    a: [number, number, number],
    v: THREE.Vector3,
    s: [number, number],
    t: [number, number],
  ) => {
    p.copy(q).applyMatrix4(frame);
    pos.push(p.x, p.y, p.z);
    p.copy(v).transformDirection(frame).multiplyScalar(v.length());
    vel.push(p.x, p.y, p.z);
    aux.push(...a);
    side.push(...s);
    uv.push(...t);
  };
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const still = V(0, 0, 0);

  // foam: x from a little upstream of the wheel to well below it
  const [x0, x1, hz] = [-1.5, 5.2, 1.25];
  const [ni, nj] = [14, 4];
  for (let i = 0; i <= ni; i++)
    for (let j = 0; j <= nj; j++) {
      const x = x0 + ((x1 - x0) * i) / ni;
      const s = -1 + (2 * j) / nj;
      const spread = 1 + 0.22 * Math.max(0, x);
      put(
        V(axle.x + x, 0.035, axle.z + s * hz * Math.min(1.7, spread) * 0.8),
        [0, 0, 1],
        still,
        [0, 0],
        [x, s],
      );
    }
  for (let i = 0; i < ni; i++)
    for (let j = 0; j < nj; j++) {
      const k = i * (nj + 1) + j;
      idx.push(k, k + 1, k + nj + 2, k, k + nj + 2, k + nj + 1);
    }

  const drop = (at: THREE.Vector3, v: THREE.Vector3, w: number, l: number) => {
    // time until it is back at the water line
    const air =
      (v.y + Math.sqrt(v.y * v.y + 2 * 9.81 * Math.max(0.02, at.y))) / 9.81;
    const a: [number, number, number] = [1, r(), air];
    const k = pos.length / 3;
    for (const [sx, sy] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ] as const)
      put(at, a, v, [sx * w, sy * l], [sx, sy]);
    idx.push(k, k + 1, k + 2, k, k + 2, k + 3);
  };
  const R = WHEEL.radius;
  const hw = WHEEL.width / 2;
  // drips from the rising side, thinning out towards the top
  for (let i = 0; i < 130; i++) {
    const a = -1.05 + 1.9 * r() ** 1.7;
    const q = rr(r, R - 0.55, R);
    drop(
      V(
        axle.x + Math.cos(a) * q,
        axle.y + Math.sin(a) * q,
        axle.z + rr(r, -hw - 0.05, hw + 0.05),
      ),
      V(rr(r, -0.05, 0.25), rr(r, 0, 0.35), rr(r, -0.06, 0.06)),
      rr(r, 0.004, 0.008),
      rr(r, 0.03, 0.09),
    );
  }
  // spray where the paddles enter and leave
  for (let i = 0; i < 90; i++) {
    const out = r() < 0.7;
    const x = out ? rr(r, 0.75, 1.35) : rr(r, -1.3, -0.8);
    drop(
      V(axle.x + x, 0.03, axle.z + rr(r, -hw, hw)),
      V(
        rr(r, 0.1, 0.9) * (out ? 1 : -0.4),
        rr(r, 0.7, 1.9),
        rr(r, -0.35, 0.35),
      ),
      rr(r, 0.006, 0.013),
      rr(r, 0.008, 0.022),
    );
  }

  const g = new THREE.BufferGeometry();
  const f = (a: number[], n: number) => new THREE.Float32BufferAttribute(a, n);
  g.setAttribute("position", f(pos, 3));
  g.setAttribute(
    "normal",
    f(
      pos.map((_, i) => (i % 3 === 1 ? 1 : 0)),
      3,
    ),
  );
  g.setAttribute("aux", f(aux, 3));
  g.setAttribute("vel", f(vel, 3));
  g.setAttribute("side", f(side, 2));
  g.setAttribute("foam", f(uv, 2));
  g.setIndex(idx);
  g.computeBoundingSphere();

  const time = { value: 0 };
  const mat = new THREE.MeshStandardMaterial({
    color: 0xc9d2d0,
    roughness: 0.45,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uT = time;
    sh.vertexShader =
      /* glsl */ `attribute vec3 aux; attribute vec3 vel; attribute vec2 side; attribute vec2 foam;
      varying vec3 vKind; varying vec2 vFoam; uniform float uT;\n` +
      sh.vertexShader.replace(
        "#include <begin_vertex>",
        /* glsl */ `#include <begin_vertex>
        vFoam = foam;
        vKind = vec3(aux.x, 0.0, 0.0);
        if (aux.x > 0.5) {
          // each drop falls, then waits for the next paddle
          float cyc = aux.z + 0.25 + aux.y * 0.5;
          float t = mod(uT + aux.y * 37.0, cyc);
          float a = min(t, aux.z);
          transformed += vel * a;
          transformed.y -= 0.5 * ${G} * a * a;
          vec3 right = normalize(vec3(viewMatrix[0][0], 0.0, viewMatrix[2][0]));
          transformed += right * side.x + vec3(0.0, side.y * (0.45 + a * 1.2), 0.0);
          vKind.y = t < aux.z ? 1.0 : 0.0;
        }`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace(
        "#include <common>",
        /* glsl */ `#include <common>
        varying vec3 vKind; varying vec2 vFoam; uniform float uT;
        float mH(vec2 p){ p = fract(p * vec2(123.34, 345.45)); p += dot(p, p + 34.345); return fract(p.x * p.y); }
        float mN(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mH(i), mH(i + vec2(1,0)), f.x), mix(mH(i + vec2(0,1)), mH(i + vec2(1,1)), f.x), f.y); }`,
      )
      .replace(
        "#include <color_fragment>",
        /* glsl */ `#include <color_fragment>
        if (vKind.x > 0.5) {
          diffuseColor.a = vKind.y * 0.62 * (1.0 - smoothstep(0.55, 1.0, abs(vFoam.x))) * (1.0 - smoothstep(0.5, 1.0, abs(vFoam.y)));
        } else {
          float x = vFoam.x;
          vec2 q = vec2(x - uT * 0.62, vFoam.y * 1.5);
          vec2 warp = vec2(mN(q * 1.7 + uT * 0.12), mN(q * 1.7 + 9.0 - uT * 0.1)) * 1.1;
          float n = mN(q * 2.3 + warp) * 0.6 + mN(q * 6.1 - uT * 0.2) * 0.4;
          // threads of foam between the eddies, and bubbles where it is freshly churned
          float lace = smoothstep(0.8, 0.97, 1.0 - abs(mN(q * 2.9 + warp * 1.6) * 2.0 - 1.0));
          lace = max(lace, 0.7 * smoothstep(0.86, 0.98, 1.0 - abs(mN(q * 6.7 + warp) * 2.0 - 1.0)));
          float fizz = smoothstep(0.42, 0.78, mN(q * 21.0) * 0.55 + mN(q * 47.0) * 0.45);
          float churn = exp(-pow((x - 0.95) / 0.62, 2.0)) + 0.55 * exp(-pow((x + 0.95) / 0.32, 2.0));
          float wake = smoothstep(0.7, 1.4, x) * (1.0 - smoothstep(1.2, 5.0, x));
          float edge = 1.0 - smoothstep(0.45, 1.0, abs(vFoam.y) + (n - 0.5) * 0.4);
          float body = churn * smoothstep(0.4, 0.72, n) * (0.25 + 0.75 * fizz);
          float net = (wake * 0.8 + churn * 0.5) * lace * (0.45 + 0.55 * fizz) * smoothstep(0.25, 0.6, n);
          diffuseColor.a = min(0.72, body * 0.62 + net * 0.62) * edge;
        }
        if (diffuseColor.a < 0.01) discard;`,
      );
  };
  mat.customProgramCacheKey = () => "mill_water";
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = "mill_pond_foam"; // "pond": left out of the mirror
  mesh.renderOrder = 3;
  mesh.receiveShadow = true;
  mesh.matrixAutoUpdate = false;
  return { mesh, time };
}
