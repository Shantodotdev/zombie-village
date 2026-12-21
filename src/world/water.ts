import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { GameContext, System } from "../core/types";
import { POND } from "./layout";
import { getGround, pondPoint, pondQ } from "./ground/ground";
import { GROUND_GLSL, chunksPresent } from "./ground/glsl";
import { valueNoise } from "./ground/noise";
import { createPondReflection } from "./reflection";
import { RING_COUNT, rings } from "./impact";

/**
 * Pond: a single transparent plane whose shader derives depth from the terrain height texture
 * (murky shallows -> dark centre, soft shore fade, Fresnel boost), animated procedural ripple normals,
 * PBR spec/env reflection from the scene lights + scene.environment (works day and night).
 * Plus wind-animated reeds, cattails and lily pads placed from the terrain.
 */

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WATER_FRAG_COMMON = /* glsl */ `
${GROUND_GLSL}
uniform float uTime;
uniform float uWaterY;
uniform sampler2D uRefl;
uniform mat4 uReflM;
uniform float uReflK;
uniform vec4 uRings[${RING_COUNT}];
varying vec3 vWPos;
vec3 wWaveN;
vec2 waveGrad(vec2 p, vec2 d, float k, float w, float amp) {
  return d * (k * amp * cos(dot(p, d) * k + uTime * w));
}
`;

const WATER_MAP = /* glsl */ `
float wDepth = uWaterY - groundH(vWPos.xz);
if (wDepth < 0.004) discard;
float dT = smoothstep(0.0, 1.7, wDepth);
diffuseColor.rgb = mix(vec3(0.075, 0.085, 0.040), vec3(0.010, 0.020, 0.018), dT);
float wShore = smoothstep(0.004, 0.22, wDepth);
diffuseColor.a = clamp(0.32 + wDepth * 0.75, 0.0, 0.93) * wShore;
`;

const WATER_NORMAL = /* glsl */ `
{
  vec2 p = vWPos.xz;
  vec2 g = vec2(0.0);
  g += waveGrad(p, vec2(0.80, 0.60), 0.85, 0.9, 0.012);
  g += waveGrad(p, vec2(-0.55, 0.84), 1.6, 1.25, 0.007);
  g += waveGrad(p, vec2(0.30, -0.95), 2.9, 1.7, 0.0045);
  g += waveGrad(p, vec2(-0.9, -0.4), 5.3, 2.4, 0.0025);
  const float e = 0.01;
  vec2 u1 = p * 0.21 + vec2(uTime * 0.011, uTime * 0.007);
  float a0 = texture2D(uNoise, u1).b;
  g += vec2(texture2D(uNoise, u1 + vec2(e, 0.0)).b - a0, texture2D(uNoise, u1 + vec2(0.0, e)).b - a0) / e * 0.21 * 0.012;
  vec2 u2 = p * 0.55 + vec2(-uTime * 0.017, uTime * 0.013);
  float b0 = texture2D(uNoise, u2).a;
  g += vec2(texture2D(uNoise, u2 + vec2(e, 0.0)).a - b0, texture2D(uNoise, u2 + vec2(0.0, e)).a - b0) / e * 0.55 * 0.004;
  // rings from feet, arrows and floating things
  for (int i = 0; i < ${RING_COUNT}; i++) {
    float age = uTime - uRings[i].z;
    if (age < 0.0 || age > 4.5) continue;
    vec2 q = p - uRings[i].xy;
    float d = length(q) + 1e-4;
    float r = d - age * 1.15;
    float env = exp(-r * r * 9.0) * exp(-age * 1.0) * uRings[i].w * smoothstep(0.0, 0.12, age);
    g += (q / d) * cos(r * 15.0) * env * 0.3;
  }
  vec3 nW = normalize(vec3(-g.x, 1.0, -g.y));
  wWaveN = nW;
  normal = normalize((viewMatrix * vec4(nW, 0.0)).xyz);
}
`;

const WATER_OPAQUE = /* glsl */ `
{
  float nv = clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0);
  float fr = pow(1.0 - nv, 4.0);
  diffuseColor.a = mix(diffuseColor.a, 1.0, fr * 0.85 * wShore);
  // planar mirror, bent by the ripples; Schlick Fresnel for water (F0 = 0.02)
  if (uReflK > 0.0) {
    vec4 rp = uReflM * vec4(vWPos, 1.0);
    vec2 ruv = rp.xy / rp.w + wWaveN.xz * vec2(1.6, 3.4) / (4.0 + rp.w);
    vec3 refl = texture2D(uRefl, clamp(ruv, 0.002, 0.998)).rgb;
    float F = 0.03 + 0.97 * pow(1.0 - nv, 4.0);
    F = min(F, 0.85) * uReflK;
    outgoingLight = outgoingLight * (1.0 - F) + refl * F * 0.92;
    diffuseColor.a = max(diffuseColor.a, F * wShore);
  }
}
#include <opaque_fragment>
`;

/** Wind sway for instanced plants (reeds, cattails). Bends with (y/top)^2. */
const PLANT_VS_COMMON = /* glsl */ `
uniform float uTime;
uniform float uTop;
uniform sampler2D uNoise;
vec2 plantWind(vec2 wp, float phase) {
  float a = 0.55 + 0.2 * sin(uTime * 0.05);
  vec2 dir = vec2(cos(a), sin(a));
  float gust = smoothstep(0.25, 0.8, texture2D(uNoise, wp * 0.016 - dir * uTime * 0.035).g);
  float sw = 0.5 + 0.5 * sin(uTime * 1.6 + dot(wp, dir) * 0.8 + phase) + 0.25 * sin(uTime * 3.7 + wp.x * 1.3 + phase * 2.0);
  return dir * (0.04 + 0.16 * gust) * (0.45 + 0.55 * sw);
}
`;
const PLANT_VS_BEGIN = /* glsl */ `
vec3 transformed = vec3(position);
{
  mat3 im = mat3(instanceMatrix);
  vec3 ip = instanceMatrix[3].xyz;
  vec2 w = plantWind(ip.xz, ip.x * 0.7 + ip.z * 1.3);
  float Hs = length(im[1]) * uTop;
  vec3 W = vec3(w.x, 0.0, w.y) * (Hs / 0.45) * 0.55;
  vec3 wo = vec3(dot(W, im[0]) / dot(im[0], im[0]), 0.0, dot(W, im[2]) / dot(im[2], im[2]));
  float b = clamp(position.y / uTop, 0.0, 1.0);
  transformed += wo * b * b;
}
`;

function plantMaterial(
  shared: { uTime: THREE.IUniform; uNoise: THREE.IUniform },
  top: number,
  roughness = 0.85,
) {
  const m = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness,
    metalness: 0,
    side: THREE.DoubleSide,
    vertexColors: true,
  });
  m.customProgramCacheKey = () => "village-plant-" + top;
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared, { uTop: { value: top } });
    if (
      !chunksPresent(
        shader,
        ["#include <common>", "#include <begin_vertex>"],
        [],
      )
    )
      return;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\n" + PLANT_VS_COMMON)
      .replace("#include <begin_vertex>", PLANT_VS_BEGIN);
  };
  return m;
}

function leafGeometry() {
  const segs = 5;
  const pos: number[] = [];
  const col: number[] = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const w = 0.013 * (1 - Math.pow(t, 1.4) * 0.97);
    const z = 0.14 * t * t;
    pos.push(-w, t, z, w, t, z);
    const c = [0.05 + 0.08 * t, 0.07 + 0.09 * t, 0.022 + 0.025 * t];
    col.push(...c, ...c);
  }
  const idx: number[] = [];
  for (let i = 0; i < segs; i++) {
    const a = i * 2;
    idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function cattailGeometry() {
  // thin stalk 1.55 m + brown spike head
  const segs = 4;
  const pos: number[] = [];
  const col: number[] = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const y = 1.55 * t;
    const w = 0.011 * (1 - t * 0.4);
    const z = 0.05 * t * t;
    pos.push(-w, y, z, w, y, z);
    const c = [0.06 + 0.06 * t, 0.1 + 0.08 * t, 0.03];
    col.push(...c, ...c);
  }
  const idx: number[] = [];
  for (let i = 0; i < segs; i++) {
    const a = i * 2;
    idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
  }
  const stalk = new THREE.BufferGeometry();
  stalk.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  stalk.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  stalk.setIndex(idx);
  stalk.computeVertexNormals();

  // velvety rounded seed head with the thin male spike above it
  const head = new THREE.CapsuleGeometry(0.019, 0.17, 3, 8);
  head.deleteAttribute("uv");
  head.translate(0, 1.33, 0.04);
  const n = head.getAttribute("position").count;
  const hc: number[] = [];
  for (let i = 0; i < n; i++) {
    const v = 0.85 + 0.3 * Math.abs(Math.sin(i * 12.9898));
    hc.push(0.12 * v, 0.058 * v, 0.022 * v);
  }
  head.setAttribute("color", new THREE.Float32BufferAttribute(hc, 3));
  const spike = new THREE.CylinderGeometry(0.002, 0.006, 0.12, 5, 1);
  spike.deleteAttribute("uv");
  spike.translate(0, 1.49, 0.045);
  const sc: number[] = [];
  for (let i = 0; i < spike.getAttribute("position").count; i++)
    sc.push(0.22, 0.17, 0.07);
  spike.setAttribute("color", new THREE.Float32BufferAttribute(sc, 3));
  const merged = mergeGeometries([stalk, head, spike], false)!;
  spike.dispose();
  stalk.dispose();
  head.dispose();
  return merged;
}

/** A water-lily leaf seen from above: forked veins, darker rim, nibbles and brown spots. */
function lilyTexture(): THREE.CanvasTexture {
  const n = 256;
  const cv = document.createElement("canvas");
  cv.width = cv.height = n;
  const g = cv.getContext("2d")!;
  const r = mulberry32(5);
  const c = n / 2;
  const base = g.createRadialGradient(c, c, 4, c, c, c);
  base.addColorStop(0, "#8fa05a");
  base.addColorStop(0.18, "#5c7a3a");
  base.addColorStop(0.8, "#48672f");
  base.addColorStop(0.94, "#5a5a2c");
  base.addColorStop(1, "#5e4426");
  g.fillStyle = base;
  g.fillRect(0, 0, n, n);
  // mottling
  for (let i = 0; i < 260; i++) {
    const a = r() * Math.PI * 2;
    const d = Math.sqrt(r()) * c;
    g.fillStyle = r() < 0.5 ? "rgba(30,50,18,0.10)" : "rgba(150,165,90,0.08)";
    g.beginPath();
    g.arc(c + Math.cos(a) * d, c + Math.sin(a) * d, 4 + r() * 16, 0, 7);
    g.fill();
  }
  // veins fork towards the rim
  g.lineCap = "round";
  const vein = (a: number, d: number, len: number, w: number, k: number) => {
    const x0 = c + Math.cos(a) * d;
    const y0 = c + Math.sin(a) * d;
    const a2 = a + (r() - 0.5) * 0.08;
    const d2 = d + len;
    g.strokeStyle = `rgba(172,184,112,${0.25 + w * 0.12})`;
    g.lineWidth = w;
    g.beginPath();
    g.moveTo(x0, y0);
    g.lineTo(c + Math.cos(a2) * d2, c + Math.sin(a2) * d2);
    g.stroke();
    if (k <= 0) return;
    vein(a2 + 0.09, d2, len * 0.75, w * 0.6, k - 1);
    vein(a2 - 0.09, d2, len * 0.75, w * 0.6, k - 1);
  };
  for (let i = 0; i < 15; i++) vein((i / 15) * Math.PI * 2, 2, 52, 2.6, 2);
  for (let i = 0; i < 9; i++) {
    const a = r() * Math.PI * 2;
    const d = (0.4 + 0.6 * r()) * c;
    g.fillStyle = `rgba(74,48,22,${0.25 + r() * 0.4})`;
    g.beginPath();
    g.arc(c + Math.cos(a) * d, c + Math.sin(a) * d, 1.5 + r() * 6, 0, 7);
    g.fill();
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export async function createWater(ctx: GameContext): Promise<System> {
  const ground = getGround();
  const disposables: { dispose(): void }[] = [];
  const objs: THREE.Object3D[] = [];

  /* ---------- surface ---------- */
  const mirror = createPondReflection(
    ctx,
    ground.waterY,
    POND,
    Math.max(POND.rx, POND.rz) + 2,
  );
  const uniforms = {
    uTime: { value: 0 },
    uWaterY: { value: ground.waterY },
    uHeight: { value: ground.heightTex },
    uNoise: { value: ground.noiseTex },
    uRefl: { value: mirror.texture },
    uReflM: { value: mirror.matrix },
    uReflK: mirror.strength,
    uRings: { value: rings },
  };
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.1,
    metalness: 0,
    transparent: true,
    depthWrite: false,
    // the sky PMREM is bright; keep the pond dark and murky rather than icy
    envMapIntensity: 0.4,
    emissive: new THREE.Color(0.01, 0.016, 0.018),
  });
  mat.customProgramCacheKey = () => "village-pond-water";
  mat.onBeforeCompile = (shader) => {
    if (
      !chunksPresent(
        shader,
        ["#include <common>", "#include <begin_vertex>"],
        [
          "#include <common>",
          "#include <map_fragment>",
          "#include <normal_fragment_maps>",
          "#include <opaque_fragment>",
        ],
      )
    )
      return;
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWPos;")
      .replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\n" + WATER_FRAG_COMMON)
      .replace("#include <map_fragment>", WATER_MAP)
      .replace("#include <normal_fragment_maps>", WATER_NORMAL)
      .replace("#include <opaque_fragment>", WATER_OPAQUE);
  };
  const size = Math.max(POND.rx, POND.rz) * 2.5;
  const geo = new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2);
  const water = new THREE.Mesh(geo, mat);
  water.position.set(POND.x, ground.waterY, POND.z);
  water.name = "pond";
  water.renderOrder = 2;
  water.frustumCulled = false;
  ctx.scene.add(water);
  objs.push(water);
  disposables.push(geo, mat);

  /* ---------- plants ---------- */
  const rnd = mulberry32(77);
  const shared = { uTime: uniforms.uTime, uNoise: uniforms.uNoise };
  const heightOK = (x: number, z: number, lo: number, hi: number) => {
    const d = ground.heightAt(x, z) - ground.waterY;
    return d >= lo && d <= hi;
  };

  const reedMats: THREE.Matrix4[] = [];
  const reedCols: THREE.Color[] = [];
  const catMats: THREE.Matrix4[] = [];
  const catCols: THREE.Color[] = [];
  const tmp = new THREE.Object3D();
  const pt = { x: 0, z: 0 };
  const placeObj = (
    list: THREE.Matrix4[],
    x: number,
    z: number,
    y: number,
    sx: number,
    sy: number,
    tilt: number,
  ) => {
    tmp.position.set(x, y, z);
    tmp.rotation.set(
      (rnd() - 0.5) * tilt,
      rnd() * Math.PI * 2,
      (rnd() - 0.5) * tilt,
      "YXZ",
    );
    tmp.scale.set(sx, sy, sx);
    tmp.updateMatrix();
    list.push(tmp.matrix.clone());
  };

  for (let c = 0; c < 140 && reedMats.length < 1500; c++) {
    const a = rnd() * Math.PI * 2;
    // bare gaps along the shore, and keep the path landing clear
    if (valueNoise(a * 1.7, 3.1, 5) < 0.38) continue;
    pondPoint(a, 0.97 + rnd() * 0.22, pt);
    if (Math.hypot(pt.x + 48, pt.z - 40) < 5.5) continue;
    if (!heightOK(pt.x, pt.z, -0.6, 0.35)) continue;
    const cx = pt.x;
    const cz = pt.z;
    const stalks = 14 + Math.floor(rnd() * 22);
    for (let s = 0; s < stalks; s++) {
      const r = Math.pow(rnd(), 0.7) * 1.1;
      const th = rnd() * Math.PI * 2;
      const x = cx + Math.cos(th) * r;
      const z = cz + Math.sin(th) * r;
      if (!heightOK(x, z, -0.7, 0.4)) continue;
      placeObj(
        reedMats,
        x,
        z,
        ground.heightAt(x, z) - 0.05,
        0.8 + rnd() * 0.7,
        0.8 + rnd() * 1.1,
        0.35,
      );
      const dry = rnd() * rnd();
      reedCols.push(
        new THREE.Color(1, 1, 1)
          .lerp(new THREE.Color(2.2, 1.7, 0.7), dry * 0.9)
          .lerp(new THREE.Color(0.65, 0.85, 1.1), (s % 3 === 0 ? 1 : 0) * rnd())
          .multiplyScalar(0.8 + rnd() * 0.4),
      );
    }
    if (rnd() < 0.4) {
      const k = 2 + Math.floor(rnd() * 5);
      for (let s = 0; s < k; s++) {
        const x = cx + (rnd() - 0.5) * 1.6;
        const z = cz + (rnd() - 0.5) * 1.6;
        if (!heightOK(x, z, -0.7, 0.3)) continue;
        const sc = 0.8 + rnd() * 0.45;
        placeObj(catMats, x, z, ground.heightAt(x, z) - 0.05, sc, sc, 0.2);
        catCols.push(
          new THREE.Color(0.85 + rnd() * 0.3, 0.9 + rnd() * 0.2, 0.85),
        );
      }
    }
  }

  const makeInstanced = (
    g: THREE.BufferGeometry,
    m: THREE.Material,
    mats: THREE.Matrix4[],
    cols: THREE.Color[],
  ) => {
    if (!mats.length) return;
    const im = new THREE.InstancedMesh(g, m, mats.length);
    mats.forEach((mx, i) => {
      im.setMatrixAt(i, mx);
      im.setColorAt(i, cols[i]);
    });
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.name = "reeds";
    im.receiveShadow = true;
    im.frustumCulled = false;
    ctx.scene.add(im);
    objs.push(im);
  };
  const leaf = leafGeometry();
  const cat = cattailGeometry();
  const leafMat = plantMaterial(shared, 1.0);
  const catMat = plantMaterial(shared, 1.55);
  disposables.push(leaf, cat, leafMat, catMat);
  makeInstanced(leaf, leafMat, reedMats, reedCols);
  makeInstanced(cat, catMat, catMats, catCols);

  // lily pads
  const padGeo = new THREE.CircleGeometry(
    1,
    18,
    0.35,
    Math.PI * 2 - 0.7,
  ).rotateX(-Math.PI / 2);
  const padTex = lilyTexture();
  const padMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: padTex,
    bumpMap: padTex,
    bumpScale: 1.5,
    roughness: 0.42,
    side: THREE.DoubleSide,
  });
  disposables.push(padGeo, padMat, padTex);
  const padMats: THREE.Matrix4[] = [];
  const padCols: THREE.Color[] = [];
  for (let cl = 0; cl < 6; cl++) {
    const a = rnd() * Math.PI * 2;
    pondPoint(a, 0.35 + rnd() * 0.45, pt);
    const cx = pt.x;
    const cz = pt.z;
    const k = 3 + Math.floor(rnd() * 4);
    for (let s = 0; s < k; s++) {
      const x = cx + (rnd() - 0.5) * 3.2;
      const z = cz + (rnd() - 0.5) * 3.2;
      if (pondQ(x, z) > 0.88 || ground.waterY - ground.heightAt(x, z) < 0.4)
        continue;
      const sc = 0.18 + rnd() * 0.18;
      tmp.position.set(x, ground.waterY + 0.015, z);
      tmp.rotation.set(0, rnd() * Math.PI * 2, 0);
      tmp.scale.set(sc, 1, sc);
      tmp.updateMatrix();
      padMats.push(tmp.matrix.clone());
      padCols.push(
        new THREE.Color(0xffffff).multiplyScalar(0.65 + rnd() * 0.5),
      );
    }
  }
  makeInstanced(padGeo, padMat, padMats, padCols);

  const dayEm = new THREE.Color(0.012, 0.018, 0.014);
  const nightEm = new THREE.Color(0.002, 0.003, 0.007);
  return {
    update(_dt, time) {
      uniforms.uTime.value = time;
      const nf = ctx.time ? ctx.time.nightFactor : 0;
      // the sky env map is only the fallback when the mirror is off
      mat.envMapIntensity = 0.4 * (1 - mirror.strength.value);
      mat.emissive.copy(dayEm).lerp(nightEm, nf);
    },
    dispose() {
      for (const o of objs) o.removeFromParent();
      for (const d of disposables) d.dispose();
    },
  };
}
