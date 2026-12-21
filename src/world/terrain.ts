import * as THREE from "three";
import type { GameContext, System } from "../core/types";
import { MAP_HALF } from "./layout";
import { chunksPresent } from "./ground/glsl";
import {
  buildGround,
  CELLS,
  FURROW_AMP,
  FURROW_PERIOD,
  GRID,
} from "./ground/ground";
import { pondQ } from "./ground/ground";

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
  const sets = await Promise.all(LAYERS.map((n) => ctx.assets.pbr(n)));
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = TEX_RES;
  const c2d = canvas.getContext("2d", { willReadFrequently: true })!;
  c2d.imageSmoothingEnabled = true;
  c2d.imageSmoothingQuality = "high";
  const layerBytes = TEX_RES * TEX_RES * 4;
  const mk = (key: "map" | "normalMap" | "arm", srgb: boolean) => {
    const data = new Uint8Array(layerBytes * LAYERS.length);
    sets.forEach((s, i) => {
      const img = s[key].image as CanvasImageSource;
      c2d.clearRect(0, 0, TEX_RES, TEX_RES);
      c2d.drawImage(img, 0, 0, TEX_RES, TEX_RES);
      data.set(c2d.getImageData(0, 0, TEX_RES, TEX_RES).data, i * layerBytes);
    });
    const t = new THREE.DataArrayTexture(data, TEX_RES, TEX_RES, LAYERS.length);
    t.format = THREE.RGBAFormat;
    t.type = THREE.UnsignedByteType;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = Math.min(8, ctx.renderer.capabilities.getMaxAnisotropy());
    t.needsUpdate = true;
    return t;
  };
  return {
    diff: mk("map", true),
    nor: mk("normalMap", false),
    arm: mk("arm", false),
  };
}

const FRAG_COMMON = /* glsl */ `
uniform sampler2DArray uDiff;
uniform sampler2DArray uNor;
uniform sampler2DArray uArm;
uniform sampler2D uSplatA;
uniform sampler2D uSplatB;
uniform sampler2D uNoise;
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
  vec3 sward = mix(vec3(0.068, 0.118, 0.030), vec3(0.135, 0.145, 0.048), smoothstep(0.4, 0.75, nLo + (nHi - 0.5) * 0.5));
  acc.alb = mix(acc.alb, sward * gl, 0.72);
}
// large-scale tint variation: lush / dry patches
vec3 tint = mix(vec3(0.80, 0.90, 0.66), vec3(1.15, 1.08, 0.86), smoothstep(0.2, 0.8, nLo * 0.6 + nMd * 0.4));
acc.alb *= tint;
// pasture is worn and a touch drier
acc.alb = mix(acc.alb, acc.alb * vec3(1.12, 1.0, 0.8), sB.r * 0.6);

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
  t.alb = mix(vec3(dot(t.alb, vec3(0.2126, 0.7152, 0.0722))), t.alb, 0.1) * vec3(2.4, 1.72, 1.02);
  t.arm.g = max(t.arm.g, 0.92);
  acc.alb = mix(acc.alb, t.alb, wCrp); acc.nor = mix(acc.nor, t.nor, wCrp); acc.arm = mix(acc.arm, t.arm, wCrp);
}
if (wMud > 0.003) {
  TxL t = fetchLayer(3.0, 3.0, wp, wdx, wdy);
  t.alb = mix(vec3(dot(t.alb, vec3(0.2126, 0.7152, 0.0722))), t.alb, 0.55) * vec3(0.78, 0.74, 0.60); // wet, brown rather than red
  acc.alb = mix(acc.alb, t.alb, wMud); acc.nor = mix(acc.nor, t.nor, wMud); acc.arm = mix(acc.arm, t.arm, wMud);
}
if (wDirt > 0.003) {
  TxL t = fetchLayer(2.0, 2.6, wp, wdx, wdy);
  // warm, earthy village dirt: tint the grey gravel and blend in packed mud
  TxL m2 = fetchLayer(3.0, 3.4, wp + 17.0, wdx, wdy);
  float earth = 0.35 + 0.4 * smoothstep(0.3, 0.7, nMd + (nHi - 0.5) * 0.5);
  t.alb = mix(t.alb * vec3(1.1, 0.93, 0.74), m2.alb * vec3(0.95, 1.12, 0.92), earth);
  t.alb = mix(vec3(dot(t.alb, vec3(0.2126, 0.7152, 0.0722))), t.alb, 0.75) * vec3(1.42, 1.14, 0.80);
  t.nor = mix(t.nor, m2.nor, earth * 0.6);
  t.alb = mix(t.alb, vec3(dot(t.alb, vec3(0.2126, 0.7152, 0.0722))) * vec3(1.42, 0.98, 0.62), 0.55);
  t.arm.g = max(t.arm.g, 0.9);
  acc.alb = mix(acc.alb, t.alb, wDirt); acc.nor = mix(acc.nor, t.nor, wDirt); acc.arm = mix(acc.arm, t.arm, wDirt);
}
// furrow shading (rows along x; matches FURROW_* in ground.ts)
float furW = sB.b;
float furPh = wp.y * ${((Math.PI * 2) / FURROW_PERIOD).toFixed(5)};
float furDz = ${(FURROW_AMP * ((Math.PI * 2) / FURROW_PERIOD)).toFixed(5)} * cos(furPh) * furW;
float tAO = mix(1.0, acc.arm.r, 0.85) * (1.0 - furW * 0.22 * (0.5 - 0.5 * sin(furPh)) );
float tRough = clamp(acc.arm.g, 0.35, 1.0);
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

  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 1,
    metalness: 0,
  });
  material.customProgramCacheKey = () => "village-terrain-splat";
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

  const heightAt = ground.heightAt;
  const E = 0.6;
  ctx.terrain = {
    mesh: root,
    heightAt,
    normalAt(x, z, out) {
      const dx = heightAt(x + E, z) - heightAt(x - E, z);
      const dz = heightAt(x, z + E) - heightAt(x, z - E);
      return out.set(-dx, 2 * E, -dz).normalize();
    },
    waterAt(x, z) {
      if (pondQ(x, z) > 1.6) return null;
      return heightAt(x, z) < ground.waterY ? ground.waterY : null;
    },
  };

  return {
    update() {},
    dispose() {
      root.removeFromParent();
      material.dispose();
    },
  };
}
