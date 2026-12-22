import * as THREE from "three";
import type { Assets } from "../../core/assets";

/**
 * Model and coat material of the sheep, pigs and dog (made by tools/animals/). Wool and fur are
 * shells: copies of the skin at growing heights in the same mesh, cut into locks or strands in
 * the shader, so an animal is one draw call. Colours are mixed from two patterns per animal.
 */

export interface BeastCoat {
  base: number;
  /** Colour and strength (0..1) of the first and second pattern. */
  first: [color: number, amount: number];
  second: [color: number, amount: number];
  /** 0 = nose as painted, 1 = black. */
  nose: number;
  mud: number;
}

export interface BeastLook {
  /** Repeats of the fur tile per metre. */
  tile: number;
  /** Height up to which mud sticks to the legs (m). */
  mudLine: number;
  /** Middle and half size of the part that swells with the breath. */
  belly: [THREE.Vector3, THREE.Vector3];
  sheen: number;
  /** Strength of the single hairs on the skin. */
  hair: number;
}

export interface BeastUniforms {
  uFur: { value: THREE.Texture };
  uCoat: { value: THREE.Texture };
  uArm: { value: THREE.Texture };
  uBase: { value: THREE.Color };
  uFirst: { value: THREE.Color };
  uSecond: { value: THREE.Color };
  /** first, second, nose, mud */
  uAmount: { value: THREE.Vector4 };
  /** tile, mud line, hair, seed */
  uLook: { value: THREE.Vector4 };
  uBelly: { value: THREE.Vector3 };
  uBellyR: { value: THREE.Vector3 };
  uBreath: { value: number };
  uGlint: { value: number };
}

const VERT_PARS = /* glsl */ `
attribute vec2 shell;
uniform vec3 uBelly;
uniform vec3 uBellyR;
uniform float uBreath;
varying vec3 vRest;
varying vec3 vRestN;
varying vec2 vShell;
`;

const VERT = /* glsl */ `
vRest = position;
vRestN = normal;
vShell = vec2(shell.x, shell.y * 0.1);
{
  vec3 q = (position - uBelly) / uBellyR;
  transformed += normal * (max(0.0, 1.0 - dot(q, q)) * uBreath);
}
`;

const FRAG_PARS = /* glsl */ `
uniform sampler2D uFur;
uniform sampler2D uCoat;
uniform sampler2D uArm;
uniform vec3 uBase;
uniform vec3 uFirst;
uniform vec3 uSecond;
uniform vec4 uAmount;
uniform vec4 uLook;
uniform float uGlint;
varying vec3 vRest;
varying vec3 vRestN;
varying vec2 vShell;
float beastHash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float beastNoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(beastHash(i), beastHash(i + vec3(1, 0, 0)), f.x),
        mix(beastHash(i + vec3(0, 1, 0)), beastHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(beastHash(i + vec3(0, 0, 1)), beastHash(i + vec3(1, 0, 1)), f.x),
        mix(beastHash(i + vec3(0, 1, 1)), beastHash(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}
`;

const FRAG_COLOR = /* glsl */ `
vec2 furX = vec2(dot(vRest.zy, vec2(0.80, -0.60)), dot(vRest.zy, vec2(-0.60, -0.80))) * uLook.x;
vec2 furY = vec2(vRest.x, -vRest.z) * uLook.x;
vec2 furZ = vec2(vRest.x, -vRest.y) * uLook.x;
vec3 furW = abs(normalize(vRestN));
vec2 furUv = furW.y > max(furW.x, furW.z) ? furY : furW.x > furW.z ? furX : furZ;
furW = pow(furW, vec3(6.0));
furW /= furW.x + furW.y + furW.z;
vec3 fur = texture2D(uFur, furX).rgb * furW.x + texture2D(uFur, furY).rgb * furW.y
  + texture2D(uFur, furZ).rgb * furW.z;
float layer = vShell.x;
float coatLen = smoothstep(0.004, 0.014, vShell.y);
// frayed tips, so that the layers do not show as steps
float fray = (beastHash(floor(vRest * 1100.0)) - 0.5) * 0.24 * layer;
if (layer > 0.01 && (vShell.y < 0.005 || fur.r < 0.06 + 0.60 * layer + fray)) discard;

vec3 beastArm = texture2D(uArm, vMapUv).rgb;
float hide = beastArm.b;
vec3 pat = texture2D(uCoat, vMapUv).rgb;
vec4 skinTex = texture2D(map, vMapUv);
float strand = (fur.r - 0.4) * hide * uLook.z;
float w1 = 0.10 + fwidth(pat.r);
float w2 = 0.16 + fwidth(pat.g);
vec3 coat = mix(uBase, uSecond, smoothstep(0.5 - w2, 0.5 + w2, pat.g + strand * 0.25) * uAmount.y);
coat = mix(coat, uFirst, smoothstep(0.5 - w1, 0.5 + w1, pat.r + strand * 0.25) * uAmount.x);
coat *= skinTex.rgb * 2.1 * (1.0 + strand * 0.9);
// deep in the coat it is dark, the tips catch the light
float depth = layer > 0.01 ? layer : fur.r * 0.35;
coat *= mix(1.0, 0.40 + 0.68 * smoothstep(0.0, 1.0, depth), coatLen);
vec3 bare = mix(skinTex.rgb, vec3(dot(skinTex.rgb, vec3(0.33))) * 0.28, pat.b * uAmount.z);
vec3 beastCol = mix(bare, coat, hide);

float mudA = beastNoise(vRest * 14.0 + uLook.w * 7.0);
float mudB = beastNoise(vRest * 47.0 + uLook.w * 3.0);
float mudN = mudA * 0.6 + mudB * 0.4;
float mudH = smoothstep(uLook.y, 0.0, vRest.y) * 0.62 + smoothstep(uLook.y * 2.4, uLook.y, vRest.y) * 0.12;
float mud = smoothstep(0.60, 0.92, mudH * uAmount.w + mudN * 0.95 - 0.10 + strand * 0.15) * (1.0 - pat.b * 0.6);
beastCol = mix(beastCol, vec3(0.110, 0.086, 0.058) * (0.7 + 0.6 * mudB), mud * 0.80);
float beastEye = 1.0 - smoothstep(0.08, 0.16, beastArm.g);
diffuseColor.rgb *= beastCol;
`;

const FRAG_ROUGH = /* glsl */ `
roughnessFactor = mix(roughnessFactor, 0.92, max(mud * 0.8, coatLen));
roughnessFactor = clamp(roughnessFactor - strand * 0.15, 0.04, 1.0);
`;

const FRAG_NORMAL = /* glsl */ `
{
  mat3 furTbn = getTangentFrame(-vViewPosition, normal, furUv);
  vec2 furN = (fur.gb * 2.0 - 1.0) * (0.35 + 0.65 * coatLen) * uLook.z * hide;
  furN += (mudB - 0.5) * mud * 0.25;
  normal = normalize(normal + furTbn[0] * furN.x + furTbn[1] * furN.y);
}
`;

const FRAG_GLINT = /* glsl */ `
if (beastEye > 0.01) {
  // a wet eye always catches the sky, whatever the light does
  vec3 toEye = normalize(vViewPosition);
  vec3 r = reflect(-toEye, normal);
  vec3 sky = normalize((viewMatrix * vec4(0.25, 1.0, 0.15, 0.0)).xyz + toEye * 0.75);
  float g = smoothstep(0.945, 0.98, dot(r, sky)) + 0.03 * smoothstep(0.2, 0.9, dot(r, sky));
  outgoingLight += vec3(0.85, 0.93, 1.0) * g * uGlint * beastEye;
}
#include <opaque_fragment>
`;

function patchShader(mat: THREE.Material, uniforms: BeastUniforms): void {
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>" + VERT_PARS)
      .replace("#include <begin_vertex>", "#include <begin_vertex>" + VERT);
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>" + FRAG_PARS)
      .replace("#include <map_fragment>", FRAG_COLOR)
      .replace(
        "#include <roughnessmap_fragment>",
        "#include <roughnessmap_fragment>" + FRAG_ROUGH,
      )
      .replace(
        "#include <normal_fragment_maps>",
        "#include <normal_fragment_maps>" + FRAG_NORMAL,
      )
      .replace(
        "#include <lights_physical_fragment>",
        "#include <lights_physical_fragment>\nmaterial.sheenColor *= hide * (1.0 - mud * 0.7);",
      )
      .replace("#include <opaque_fragment>", FRAG_GLINT);
  };
  mat.customProgramCacheKey = () => "beast-hide";
}

export interface BeastKit {
  /** Metres, feet on y = 0, head towards +z. */
  scene: THREE.Object3D;
  material(coat: BeastCoat, seed: number): [THREE.Material, BeastUniforms];
}

export async function loadBeast(
  assets: Assets,
  name: string,
  look: BeastLook,
): Promise<BeastKit> {
  const tex = (file: string, srgb = false) =>
    assets.texture(`textures/${name}/${file}.jpg`, srgb).then((t) => {
      if (file !== "fur" && t.flipY) {
        t.flipY = false; // glTF UV convention
        t.needsUpdate = true;
      }
      return t;
    });
  const [gltf, skin, nor, arm, coatMap, fur] = await Promise.all([
    assets.gltf(`models/${name}.glb`),
    tex("skin", true),
    tex("nor"),
    tex("arm"),
    tex("coat"),
    tex("fur"),
  ]);
  const scene = gltf.scene;
  scene.updateMatrixWorld(true);
  scene.traverse((o) => {
    const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
    if (!g || g.attributes.shell) return;
    const n = g.attributes.position!.count;
    g.setAttribute(
      "shell",
      g.attributes.uv1 ?? new THREE.BufferAttribute(new Float32Array(n * 2), 2),
    );
  });

  return {
    scene,
    material(coat, seed) {
      const uniforms: BeastUniforms = {
        uFur: { value: fur },
        uCoat: { value: coatMap },
        uArm: { value: arm },
        uBase: { value: new THREE.Color(coat.base) },
        uFirst: { value: new THREE.Color(coat.first[0]) },
        uSecond: { value: new THREE.Color(coat.second[0]) },
        uAmount: {
          value: new THREE.Vector4(
            coat.first[1],
            coat.second[1],
            coat.nose,
            coat.mud,
          ),
        },
        uLook: {
          value: new THREE.Vector4(look.tile, look.mudLine, look.hair, seed),
        },
        uBelly: { value: look.belly[0] },
        uBellyR: { value: look.belly[1] },
        uBreath: { value: 0 },
        uGlint: { value: 1 },
      };
      const mat = new THREE.MeshPhysicalMaterial({
        map: skin,
        normalMap: nor,
        roughnessMap: arm,
        aoMap: arm,
        roughness: 1,
        metalness: 0,
        sheen: 1,
        sheenRoughness: 0.5,
        sheenColor: new THREE.Color(1, 0.94, 0.84).multiplyScalar(look.sheen),
        specularIntensity: 0.6,
      });
      mat.name = `${name}_hide`;
      patchShader(mat, uniforms);
      return [mat, uniforms];
    },
  };
}
