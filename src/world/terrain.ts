import * as THREE from "three";
import { fetchFile } from "../core/fetchFile";
import { texturePress } from "../core/texturePress";
import type { GameContext, System } from "../core/types";
import { MAP_HALF, PATHS } from "./layout";
import { chunksPresent } from "./ground/glsl";
import {
  buildGround,
  CELLS,
  FURROW_AMP,
  FURROW_PERIOD,
  GRID,
  WATER_Y,
} from "./ground/ground";
import { pondQ } from "./ground/ground";
import { deckAt } from "./ground/decks";
import { pebbleTexture } from "./ground/pebbles";
import { riverAt } from "./ground/riverShape";

/**
 * Terrain: 1 m height grid (64 frustum-culled chunks) with a splat-blended PBR material.
 * Layers (texture array indices): 0 leafy grass, 1 sparse grass, 2 stony dirt path,
 * 3 pond mud, 4 forest ground, 5 muddy furrows.
 */
const LAYERS = [
  "leafy_grass",
  "sparse_grass",
  "stony_dirt_path",
  "brown_mud_leaves_01",
  "forest_ground_04",
  "muddy_tracks",
];
const TEX_RES = 1024;
const CHUNK = 50; // cells per chunk side

async function buildArrays(ctx: GameContext) {
  const { renderer } = ctx;
  const press = await texturePress(renderer);
  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const make = async (file: string, srgb: boolean) => {
    // decoded and scaled on other threads
    const load = async (n: string) => {
      // made at TEX_RES already by tools/shrink/shrink.mjs
      const url = `/assets/textures/${n}/ground_${file}.avif`;
      const res = await fetchFile(url);
      if (!res.ok) throw new Error(`${url}: ${res.status}`);
      return createImageBitmap(await res.blob(), {
        resizeWidth: TEX_RES,
        resizeHeight: TEX_RES,
        resizeQuality: "high",
        premultiplyAlpha: "none",
        colorSpaceConversion: "none",
      });
    };
    const pictures = await Promise.all(LAYERS.map(load));
    let t =
      press?.pressLayers(pictures, srgb, anisotropy, (i) => load(LAYERS[i])) ??
      null;
    if (!t) {
      const canvas = new OffscreenCanvas(TEX_RES, TEX_RES);
      const c2d = canvas.getContext("2d", { willReadFrequently: true })!;
      const bytes = TEX_RES * TEX_RES * 4;
      const data = new Uint8Array(bytes * LAYERS.length);
      pictures.forEach((img, i) => {
        c2d.drawImage(img, 0, 0);
        data.set(c2d.getImageData(0, 0, TEX_RES, TEX_RES).data, i * bytes);
      });
      t = new THREE.DataArrayTexture(data, TEX_RES, TEX_RES, LAYERS.length);
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      t.magFilter = THREE.LinearFilter;
      t.generateMipmaps = true;
      t.anisotropy = anisotropy;
      t.needsUpdate = true;
    }
    for (const p of pictures) p.close();
    return t;
  };
  const [diff, nor, arm] = await Promise.all([
    make("diff", true),
    make("nor", false),
    make("arm", false),
  ]);
  return { diff, nor, arm };
}

/** Path segments wide enough to carry cart ruts, as (ax, az, bx, bz). */
const RUTS = PATHS.filter((p) => p.width >= 2.5).flatMap((p) =>
  p.pts
    .slice(1)
    .map((b, i) => new THREE.Vector4(p.pts[i][0], p.pts[i][1], b[0], b[1])),
);

const FRAG_COMMON = /* glsl */ `
uniform vec4 uRuts[${RUTS.length}];
uniform sampler2DArray uDiff;
uniform sampler2DArray uNor;
uniform sampler2DArray uArm;
uniform sampler2D uSplatA;
uniform sampler2D uSplatB;
uniform sampler2D uNoise;
uniform sampler2D uPebble;
varying vec3 vWPos;

struct TxL { vec3 alb; vec3 nor; vec3 arm; };

TxL fetchLayer(float layer, float scale, vec2 wp, vec2 dx, vec2 dy) {
  vec2 uv = wp / scale;
  vec2 ddx = dx / scale;
  vec2 ddy = dy / scale;
  TxL t;
  t.alb = textureGrad(uDiff, vec3(uv, layer), ddx, ddy).rgb;
  t.nor = textureGrad(uNor, vec3(uv, layer), ddx, ddy).rgb * 2.0 - 1.0;
  t.arm = textureGrad(uArm, vec3(uv, layer), ddx, ddy).rgb;
  return t;
}

// Grass layers get a second, rotated + rescaled albedo sample to break up tiling.
TxL fetchGrass(float layer, float scale, vec2 wp, vec2 dx, vec2 dy, float m) {
  TxL t = fetchLayer(layer, scale, wp, dx, dy);
  const mat2 R = mat2(0.8, 0.6, -0.6, 0.8);
  vec2 wp2 = R * wp * 0.27 + vec2(17.3, 5.1);
  vec2 dx2 = R * dx * 0.27;
  vec2 dy2 = R * dy * 0.27;
  vec3 a2 = textureGrad(uDiff, vec3(wp2 / scale, layer), dx2 / scale, dy2 / scale).rgb;
  t.alb = mix(t.alb, a2, 0.5 * m);
  return t;
}

float sharpW(float s, float e) {
  return smoothstep(0.3, 0.62, s + e * min(1.0, s * 5.0));
}
`;

/** Brightness of the distant ground against a blade in full light: blades shade each other. */
const GRASS_FAR_GAIN = "0.62";

const FRAG_MAP = /* glsl */ `
vec2 wp = vWPos.xz;
vec2 wdx = dFdx(wp);
vec2 wdy = dFdy(wp);
vec2 suv = (wp + ${MAP_HALF}.0) / ${MAP_HALF * 2}.0;
vec4 sA = texture2D(uSplatA, suv);
vec4 sB = texture2D(uSplatB, suv);
float nLo = texture2D(uNoise, wp * 0.0035).r;
float nMd = texture2D(uNoise, wp * 0.011 + 0.37).g;
float nHi = texture2D(uNoise, wp * 0.09).b;
float nDt = texture2D(uNoise, wp * 0.9).a;
float edgeN = (nHi - 0.5) * 0.55 + (nDt - 0.5) * 0.25;

float wDirt = sharpW(sA.r, edgeN);
float wMud = sharpW(sA.g, edgeN);
float wFor = smoothstep(0.35, 0.65, sA.b + (nMd - 0.5) * 0.4 + edgeN * 0.4 * min(1.0, sA.b * 5.0));
float wCrp = sharpW(sA.a, edgeN * 0.6);

// grass base: leafy <-> sparse by macro noise, sparse in the pasture
float sparseMix = clamp(smoothstep(0.35, 0.68, nMd * 0.45 + nLo * 0.55 + (nHi - 0.5) * 0.25) + sB.r * 0.3, 0.0, 1.0);
float tileBreak = smoothstep(0.3, 0.7, nMd);
TxL acc;
if (sparseMix < 0.98) {
  acc = fetchGrass(0.0, 3.2, wp, wdx, wdy, tileBreak);
  if (sparseMix > 0.02) {
    TxL gs = fetchGrass(1.0, 3.6, wp, wdx, wdy, 1.0 - tileBreak);
    acc.alb = mix(acc.alb, gs.alb, sparseMix);
    acc.nor = mix(acc.nor, gs.nor, sparseMix);
    acc.arm = mix(acc.arm, gs.arm, sparseMix);
  }
} else {
  acc = fetchGrass(1.0, 3.6, wp, wdx, wdy, 1.0 - tileBreak);
}
// pull the sward colour towards the blades so the soil does not show as brown between them
{
  float gl = clamp(dot(acc.alb, vec3(0.2126, 0.7152, 0.0722)) / 0.09, 0.55, 1.5);
  vec3 sward = mix(vec3(0.052, 0.082, 0.014), vec3(0.125, 0.115, 0.030), smoothstep(0.4, 0.75, nLo + (nHi - 0.5) * 0.5));
  acc.alb = mix(acc.alb, sward * gl, 0.72);
}
// large-scale tint variation: lush / dry patches
vec3 tint = mix(vec3(0.82, 0.90, 0.66), vec3(1.18, 1.06, 0.80), smoothstep(0.2, 0.8, nLo * 0.6 + nMd * 0.4));
acc.alb *= tint;
// straw patches (same noise as the dry blades in grass.ts)
float nPa = texture2D(uNoise, wp * 0.038 + 0.71).b;
float straw = smoothstep(0.55, 0.78, nPa * 0.7 + (1.0 - nLo) * 0.3 + sB.r * 0.12);
acc.alb = mix(acc.alb, vec3(0.17, 0.122, 0.042) * clamp(dot(acc.alb, vec3(3.0, 7.0, 1.0)), 0.6, 1.4), straw * 0.6);
// pasture is worn and a touch drier
acc.alb = mix(acc.alb, acc.alb * vec3(1.12, 1.0, 0.8), sB.r * 0.6);
// further out the ground takes the mean colour of the blades (grass.ts): it carries the meadow on
// where they thin out, and no dark soil shows between them
float gFar = smoothstep(7.0, 48.0, distance(cameraPosition, vWPos));
if (gFar > 0.0) {
  vec3 blade = mix(vec3(0.157, 0.207, 0.042), vec3(0.346, 0.243, 0.077), min(1.0, straw * 0.72 + 0.08));
  acc.alb = mix(acc.alb, blade * (${GRASS_FAR_GAIN} * (0.75 + 0.5 * nDt)), gFar);
  acc.nor = mix(acc.nor, vec3(0.0, 0.0, 1.0), gFar * 0.7);
  acc.arm = mix(acc.arm, vec3(1.0, 1.0, 0.0), gFar);
}

if (wFor > 0.003) {
  TxL t = fetchLayer(4.0, 4.0, wp, wdx, wdy);
  // leaf litter with grass and moss creeping in, not bare gravel
  t.alb *= vec3(0.98, 0.96, 0.70);
  t.alb = mix(t.alb, acc.alb * vec3(0.82, 0.95, 0.7), 0.35 + 0.45 * smoothstep(0.35, 0.65, nMd + (nHi - 0.5) * 0.6));
  acc.alb = mix(acc.alb, t.alb, wFor); acc.nor = mix(acc.nor, t.nor, wFor); acc.arm = mix(acc.arm, t.arm, wFor);
}
if (wCrp > 0.003) {
  TxL t = fetchLayer(5.0, 3.0, wp, wdx, wdy);
  // neutral earthy brown, matte
  t.alb = mix(vec3(dot(t.alb, vec3(0.2126, 0.7152, 0.0722))), t.alb, 0.1) * vec3(2.6, 1.62, 0.82);
  t.arm.g = max(t.arm.g, 0.92);
  acc.alb = mix(acc.alb, t.alb, wCrp); acc.nor = mix(acc.nor, t.nor, wCrp); acc.arm = mix(acc.arm, t.arm, wCrp);
}
// earth layers: only the textures' detail is used, over a warm brown ramp (no purple, little repeat)
float wet = 0.0;
if (wMud > 0.003 || wDirt > 0.003) {
  const vec3 LUM = vec3(0.2126, 0.7152, 0.0722);
  TxL st = fetchLayer(2.0, 2.3, wp, wdx, wdy);
  const mat2 Rm = mat2(0.6, 0.8, -0.8, 0.6);
  TxL md = fetchLayer(3.0, 3.7, Rm * wp + 17.0, Rm * wdx, Rm * wdy);
  float stA = dot(textureLod(uDiff, vec3(0.5, 0.5, 2.0), 12.0).rgb, LUM);
  float mdA = dot(textureLod(uDiff, vec3(0.5, 0.5, 3.0), 12.0).rgb, LUM);
  float grit = clamp(dot(st.alb, LUM) / stA, 0.35, 2.0);
  float clod = clamp(dot(md.alb, LUM) / mdA, 0.35, 2.0);
  float patchy = smoothstep(0.35, 0.65, nMd * 0.5 + nHi * 0.5);
  float detail = mix(mix(1.0, clod, 0.6), mix(1.0, grit, 0.75), patchy);
  vec3 enor = normalize(mix(md.nor, st.nor, patchy));
  float blot = texture2D(uNoise, wp * 0.047 + 0.2).r;

  if (wMud > 0.003) {
    // wet and dark at the waterline, drying to packed earth further out
    wet = 1.0 - smoothstep(${(WATER_Y + 0.02).toFixed(3)}, ${(WATER_Y + 0.17).toFixed(3)}, vWPos.y + (nHi - 0.5) * 0.14);
    vec3 shore = mix(vec3(0.175, 0.122, 0.062), vec3(0.120, 0.098, 0.046), blot) * detail;
    // mossy green-brown creeping in from the meadow side
    shore = mix(shore, acc.alb * 0.75, smoothstep(0.55, 0.8, nHi * 0.6 + nDt * 0.4) * (1.0 - wet) * 0.7);
    shore *= mix(1.0, 0.68, wet);
    acc.alb = mix(acc.alb, shore, wMud);
    acc.nor = mix(acc.nor, normalize(mix(enor, vec3(0.0, 0.0, 1.0), wet * 0.75)), wMud);
    acc.arm = mix(acc.arm, vec3(1.0, mix(0.92, 0.62, wet), 0.0), wMud);
    // river gravel: pebbles in the silt, larger stones here and there among them
    float gravel = sB.g;
    if (gravel > 0.01) {
      vec2 p1 = wp / 2.3;
      vec2 p2 = Rm * wp / 5.3 + 0.31;
      vec4 s1 = texture2D(uPebble, p1);
      vec4 s2 = texture2D(uPebble, p2);
      float big = smoothstep(0.30, 0.42, s2.a - 0.55 * (1.0 - smoothstep(0.45, 0.75, nMd * 0.4 + nHi * 0.6)));
      const float E1 = 1.0 / 512.0;
      vec2 g1 = s1.a - vec2(texture2D(uPebble, p1 + vec2(E1, 0.0)).a, texture2D(uPebble, p1 + vec2(0.0, E1)).a);
      vec2 g2 = s2.a - vec2(texture2D(uPebble, p2 + vec2(E1, 0.0)).a, texture2D(uPebble, p2 + vec2(0.0, E1)).a);
      vec4 st = mix(s1, s2, big);
      vec3 pn = normalize(vec3(mix(g1, g2 * Rm, big) * 2.4, 1.0));
      // silt fills the gaps and buries the pebbles where there is less gravel
      float cover = wMud * smoothstep(0.03, 0.2, min(st.a, st.a + gravel * 1.35 - 1.12 + (nDt - 0.5) * 0.5));
      acc.alb *= 1.0 - 0.35 * wMud * gravel;
      vec3 stone = st.rgb * mix(vec3(1.0), vec3(0.52, 0.51, 0.46), wet) * (0.8 + 0.45 * blot);
      // a brown film of algae on what lies under water
      stone = mix(stone, stone * vec3(0.92, 0.98, 0.62) + vec3(0.006, 0.008, 0.0), 1.0 - smoothstep(${(WATER_Y - 0.35).toFixed(3)}, ${(WATER_Y - 0.02).toFixed(3)}, vWPos.y));
      acc.alb = mix(acc.alb, stone, cover);
      acc.nor = mix(acc.nor, pn, cover);
      acc.arm = mix(acc.arm, vec3(0.55 + 0.45 * smoothstep(0.0, 0.35, st.a), mix(0.92, 0.6, wet), 0.0), cover);
    }
  }
  if (wDirt > 0.003) {
    vec3 earth = mix(vec3(0.165, 0.098, 0.042), vec3(0.295, 0.182, 0.080), smoothstep(0.25, 0.75, blot + (nHi - 0.5) * 0.4));
    earth *= detail;
    // cart ruts and the worn crown between them
    float rut = 0.0;
    float crown = 0.0;
    for (int i = 0; i < ${RUTS.length}; i++) {
      vec4 s = uRuts[i];
      vec2 pa = wp - s.xy;
      vec2 ba = s.zw - s.xy;
      float t = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
      float d = length(pa - ba * t) + (nHi - 0.5) * 0.3;
      float q = (d - 0.72) / 0.2;
      rut = max(rut, exp(-q * q));
      crown = max(crown, 1.0 - smoothstep(0.1, 0.5, d));
    }
    rut *= 0.6 + 0.4 * smoothstep(0.3, 0.7, nMd);
    earth *= 1.0 - 0.34 * rut;
    // grass stubble holding on between the ruts, outside the village square
    float stub = crown * smoothstep(10.0, 14.0, length(wp)) * smoothstep(0.45, 0.7, nDt * 0.5 + nHi * 0.5);
    earth = mix(earth, vec3(0.085, 0.090, 0.022) * detail, stub * 0.8);
    // scattered small stones
    vec2 pc = floor(wp * 9.0);
    float ph = fract(sin(dot(pc, vec2(127.1, 311.7))) * 43758.5453);
    vec2 pf = fract(wp * 9.0) - 0.5 - (vec2(ph, fract(ph * 37.0)) - 0.5) * 0.5;
    float stone = step(0.9, ph) * (1.0 - smoothstep(0.12, 0.26, length(pf))) * (1.0 - smoothstep(0.012, 0.05, length(wdx)));
    earth = mix(earth, vec3(0.20, 0.17, 0.125) * (0.6 + fract(ph * 91.0)), stone);
    acc.alb = mix(acc.alb, earth, wDirt);
    vec3 dn = normalize(mix(enor, vec3(0.0, 0.0, 1.0), rut * 0.6));
    acc.nor = mix(acc.nor, dn, wDirt);
    acc.arm = mix(acc.arm, vec3(st.arm.r, 0.95 - 0.1 * rut, 0.0), wDirt);
  }
}
// furrow shading (rows along x; matches FURROW_* in ground.ts)
float furW = sB.b;
float furPh = wp.y * ${((Math.PI * 2) / FURROW_PERIOD).toFixed(5)};
float furDz = ${(FURROW_AMP * ((Math.PI * 2) / FURROW_PERIOD)).toFixed(5)} * cos(furPh) * furW;
float tAO = mix(1.0, acc.arm.r, 0.85) * (1.0 - furW * 0.22 * (0.5 - 0.5 * sin(furPh)) );
float tRough = clamp(acc.arm.g, 0.3, 1.0);
diffuseColor.rgb *= acc.alb * mix(1.0, acc.arm.r, 0.5) * (1.0 - furW * 0.15 * (0.5 - 0.5 * sin(furPh)));
`;

const FRAG_NORMAL = /* glsl */ `
{
  vec3 Nw = inverseTransformDirection(normal, viewMatrix);
  vec3 Tw = normalize(vec3(1.0, 0.0, 0.0) - Nw * Nw.x);
  vec3 Bw = cross(Tw, Nw);
  vec3 nts = normalize(acc.nor);
  vec3 nW = normalize(nts.x * Tw + nts.y * Bw + nts.z * Nw);
  nW = normalize(nW + vec3(0.0, 0.0, -furDz));
  normal = normalize((viewMatrix * vec4(nW, 0.0)).xyz);
}
`;

export async function createTerrain(ctx: GameContext): Promise<System> {
  const ground = buildGround();
  const arrays = await buildArrays(ctx);
  const pebbles = pebbleTexture();

  const material = new THREE.MeshPhysicalMaterial({
    // damp soil and grass: little sheen, so nothing frosts over at grazing angles
    specularIntensity: 0.3,
    color: 0xffffff,
    roughness: 1,
    metalness: 0,
  });
  material.customProgramCacheKey = () => "village-terrain-splat-2";
  material.onBeforeCompile = (shader) => {
    if (
      !chunksPresent(
        shader,
        ["#include <common>", "#include <begin_vertex>"],
        [
          "#include <common>",
          "#include <map_fragment>",
          "#include <roughnessmap_fragment>",
          "#include <normal_fragment_maps>",
          "#include <aomap_fragment>",
        ],
      )
    )
      return;
    Object.assign(shader.uniforms, {
      uDiff: { value: arrays.diff },
      uNor: { value: arrays.nor },
      uArm: { value: arrays.arm },
      uSplatA: { value: ground.splatA },
      uSplatB: { value: ground.splatB },
      uNoise: { value: ground.noiseTex },
      uRuts: { value: RUTS },
      uPebble: { value: pebbles },
    });
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWPos;")
      .replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\n" + FRAG_COMMON)
      .replace("#include <map_fragment>", FRAG_MAP)
      .replace(
        "#include <roughnessmap_fragment>",
        "float roughnessFactor = tRough;",
      )
      .replace("#include <normal_fragment_maps>", FRAG_NORMAL)
      .replace(
        "#include <aomap_fragment>",
        "reflectedLight.indirectDiffuse *= tAO;\nreflectedLight.indirectSpecular *= mix(1.0, tAO, 0.6);",
      );
  };

  // ---- mesh chunks ----
  const root = new THREE.Group();
  root.name = "terrain";
  const per = CHUNK + 1;
  const idx = new Uint16Array(CHUNK * CHUNK * 6);
  {
    let k = 0;
    for (let j = 0; j < CHUNK; j++)
      for (let i = 0; i < CHUNK; i++) {
        const a = j * per + i;
        const b = a + 1;
        const c = a + per;
        const d = c + 1;
        // alternate the diagonal to avoid directional artefacts
        if ((i + j) & 1) idx.set([a, c, b, b, c, d], k);
        else idx.set([a, c, d, a, d, b], k);
        k += 6;
      }
  }
  const idxAttr = new THREE.BufferAttribute(idx, 1);
  const nChunks = CELLS / CHUNK;
  for (let cz = 0; cz < nChunks; cz++)
    for (let cx = 0; cx < nChunks; cx++) {
      const pos = new Float32Array(per * per * 3);
      const nor = new Float32Array(per * per * 3);
      for (let j = 0; j < per; j++)
        for (let i = 0; i < per; i++) {
          const gi = cx * CHUNK + i;
          const gj = cz * CHUNK + j;
          const o = (j * per + i) * 3;
          const go = gj * GRID + gi;
          pos[o] = gi - MAP_HALF;
          pos[o + 1] = ground.heights[go];
          pos[o + 2] = gj - MAP_HALF;
          nor[o] = ground.normals[go * 3];
          nor[o + 1] = ground.normals[go * 3 + 1];
          nor[o + 2] = ground.normals[go * 3 + 2];
        }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      g.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
      g.setIndex(idxAttr);
      g.computeBoundingSphere();
      g.computeBoundingBox();
      const m = new THREE.Mesh(g, material);
      m.receiveShadow = true;
      m.matrixAutoUpdate = false;
      root.add(m);
    }
  ctx.scene.add(root);
  ctx.solidMeshes.push(root);

  const heightAt = (x: number, z: number, y?: number) =>
    deckAt(x, z, y) ?? ground.heightAt(x, z);
  const E = 0.6;
  ctx.terrain = {
    mesh: root,
    heightAt,
    normalAt(x, z, out) {
      const dx = heightAt(x + E, z) - heightAt(x - E, z);
      const dz = heightAt(x, z + E) - heightAt(x, z - E);
      return out.set(-dx, 2 * E, -dz).normalize();
    },
    waterAt(x, z, y) {
      if (pondQ(x, z) > 1.6) {
        const r = riverAt(x, z);
        if (!r || Math.abs(r.off) > r.mid.half + 1) return null;
      }
      return heightAt(x, z, y) < ground.waterY ? ground.waterY : null;
    },
  };

  return {
    update() {},
    dispose() {
      root.removeFromParent();
      material.dispose();
      pebbles.dispose();
    },
  };
}
