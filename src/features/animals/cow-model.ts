import * as THREE from "three";
import type { Assets } from "../../core/assets";

/**
 * The cow model and its coat material. All cows share one mesh and one set of textures; a coat
 * is a patch pattern (one channel of coat_a/coat_b) plus colours, mixed in the shader, so every
 * animal in the herd is marked differently. The assets come from tools/cows/.
 */

export interface Coat {
  /** Texture and channel holding the patches. */
  pattern: [file: 0 | 1, channel: 0 | 1 | 2];
  /** Colour outside and inside the patches. */
  light: number;
  dark: number;
  /** Dark face, neck and legs of the brown breeds: colour and strength. */
  points: number;
  pointAmount: number;
  /** Pale ring round the nose and pale belly, 0..1. */
  pale: number;
  /** 0 = pink nose, 1 = black nose. */
  nose: number;
  horns: boolean;
}

const HOLSTEIN = {
  light: 0xccc3b2,
  dark: 0x17130f,
  points: 0,
  pointAmount: 0,
  pale: 0,
};

export const COATS: Coat[] = [
  { ...HOLSTEIN, pattern: [0, 0], nose: 0.25, horns: false },
  {
    pattern: [0, 1],
    light: 0xa07650,
    dark: 0x9a7049,
    points: 0x3a2416,
    pointAmount: 0.85,
    pale: 0.85,
    nose: 1,
    horns: true,
  },
  { ...HOLSTEIN, pattern: [0, 2], nose: 0.7, horns: false },
  {
    ...HOLSTEIN,
    pattern: [1, 1],
    light: 0xd0c2ab,
    dark: 0x55301d,
    nose: 0,
    horns: true,
  },
  { ...HOLSTEIN, pattern: [1, 0], nose: 0.1, horns: false },
  {
    pattern: [1, 2],
    light: 0x84694e,
    dark: 0x7c6248,
    points: 0x2c2018,
    pointAmount: 0.95,
    pale: 0.75,
    nose: 1,
    horns: true,
  },
  { ...HOLSTEIN, pattern: [0, 1], nose: 0.45, horns: false },
];

export interface CowUniforms {
  uRest: { value: THREE.Matrix4 };
  uArm: { value: THREE.Texture };
  uMasks: { value: THREE.Texture };
  uCoat: { value: THREE.Texture };
  uFur: { value: THREE.Texture };
  uPick: { value: THREE.Vector3 };
  uLight: { value: THREE.Color };
  uDark: { value: THREE.Color };
  uPoints: { value: THREE.Color };
  /** points, pale, dark nose, mud */
  uAmount: { value: THREE.Vector4 };
  uSeed: { value: number };
  /** Metres the flanks swell with the breath. */
  uBreath: { value: number };
  /** Strength of the highlight in the eye. */
  uGlint: { value: number };
}

const VERT_PARS = /* glsl */ `
uniform mat4 uRest;
uniform float uBreath;
varying vec3 vRest;
varying vec3 vRestN;
`;

const VERT = /* glsl */ `
vRest = (uRest * vec4(position, 1.0)).xyz;
vRestN = normalize(mat3(uRest) * normal);
{
  // ribs and belly rise with the breath
  vec3 q = (vRest - vec3(0.0, 0.98, -0.38)) / vec3(0.6, 0.5, 0.62);
  float k = max(0.0, 1.0 - dot(q, q));
  transformed += normal * (k * uBreath / length(uRest[0].xyz));
}
`;

const FRAG_PARS = /* glsl */ `
uniform sampler2D uArm;
uniform sampler2D uMasks;
uniform sampler2D uCoat;
uniform sampler2D uFur;
uniform vec3 uPick;
uniform vec3 uLight;
uniform vec3 uDark;
uniform vec3 uPoints;
uniform vec4 uAmount;
uniform float uSeed;
uniform float uGlint;
varying vec3 vRest;
varying vec3 vRestN;
float cowHash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float cowNoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(cowHash(i), cowHash(i + vec3(1, 0, 0)), f.x),
        mix(cowHash(i + vec3(0, 1, 0)), cowHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(cowHash(i + vec3(0, 0, 1)), cowHash(i + vec3(1, 0, 1)), f.x),
        mix(cowHash(i + vec3(0, 1, 1)), cowHash(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}
`;

const FRAG_COLOR = /* glsl */ `
vec3 cowArm = texture2D(uArm, vMapUv).rgb;
float hide = cowArm.b;
vec3 cowMask = texture2D(uMasks, vMapUv).rgb;
// fur laid over the resting body from three sides, strands running down and back
vec2 furUvX = vec2(dot(vRest.zy, vec2(0.83, -0.56)), dot(vRest.zy, vec2(-0.56, -0.83))) * 7.0;
vec2 furUvY = vec2(vRest.x, -vRest.z) * 7.0;
vec2 furUvZ = vec2(vRest.x, -vRest.y) * 7.0;
vec3 furW = abs(normalize(vRestN));
vec2 furUv = furW.y > max(furW.x, furW.z) ? furUvY : furW.x > furW.z ? furUvX : furUvZ;
furW = pow(furW, vec3(5.0));
furW /= furW.x + furW.y + furW.z;
vec3 fur = texture2D(uFur, furUvX).rgb * furW.x + texture2D(uFur, furUvY).rgb * furW.y
  + texture2D(uFur, furUvZ).rgb * furW.z;
float strand = (fur.b - 0.5) * hide;

vec4 skinTex = texture2D(map, vMapUv);
float patchEdge = dot(texture2D(uCoat, vMapUv).rgb, uPick) + strand * 0.30;
float patchW = 0.05 + fwidth(patchEdge) * 0.7;
float inPatch = smoothstep(0.5 - patchW, 0.5 + patchW, patchEdge);
vec3 coat = mix(uLight, uDark, inPatch);
float darkPoint = clamp(cowMask.g * uAmount.x + strand * 0.25 * uAmount.x, 0.0, 1.0);
coat = mix(coat, uPoints, darkPoint);
coat = mix(coat, vec3(0.62, 0.53, 0.40), clamp(cowMask.b * uAmount.y + strand * 0.3 * cowMask.b, 0.0, 1.0));
coat *= skinTex.rgb * 2.1 * (1.0 + strand * 1.15);
vec3 bare = mix(skinTex.rgb, vec3(dot(skinTex.rgb, vec3(0.33))) * vec3(0.30, 0.27, 0.27), cowMask.r * uAmount.z);
vec3 cowCol = mix(bare, coat, hide);

// mud: caked on the hooves and lower legs, splashed up the belly and thighs
float mudA = cowNoise(vRest * 9.0 + uSeed * 7.0);
float mudB = cowNoise(vRest * 31.0 + uSeed * 3.0);
float mudN = mudA * 0.62 + mudB * 0.38;
float mudH = smoothstep(0.60, 0.0, vRest.y) * 0.62 + smoothstep(0.95, 0.60, vRest.y) * 0.16
  + smoothstep(-0.75, -1.2, vRest.z) * smoothstep(1.25, 0.8, vRest.y) * 0.20;
float mud = smoothstep(0.60, 0.92, mudH * uAmount.w + mudN * 0.95 - 0.10 + strand * 0.18) * (1.0 - cowMask.r);
float mudTone = 0.7 + 0.6 * mudB;
cowCol = mix(cowCol, vec3(0.110, 0.086, 0.058) * mudTone, mud * 0.80);
float cowEye = 1.0 - smoothstep(0.08, 0.16, cowArm.g);
diffuseColor.rgb *= cowCol;
`;

const FRAG_ROUGH = /* glsl */ `
roughnessFactor = mix(roughnessFactor, 0.92, mud * 0.8);
roughnessFactor = clamp(roughnessFactor - strand * 0.22, 0.04, 1.0);
`;

const FRAG_NORMAL = /* glsl */ `
{
  mat3 furTbn = getTangentFrame(-vViewPosition, normal, furUv);
  vec2 furN = (fur.rg * 2.0 - 1.0) * 0.55 * hide * (1.0 - mud * 0.6);
  furN += (mudB - 0.5) * mud * 0.25;
  normal = normalize(normal + furTbn[0] * furN.x + furTbn[1] * furN.y);
}
`;

const FRAG_GLINT = /* glsl */ `
if (cowEye > 0.01) {
  // a wet eye always catches the sky, whatever the light does
  vec3 toEye = normalize(vViewPosition);
  vec3 r = reflect(-toEye, normal);
  vec3 sky = normalize((viewMatrix * vec4(0.25, 1.0, 0.15, 0.0)).xyz + toEye * 0.75);
  float g = smoothstep(0.955, 0.985, dot(r, sky)) + 0.03 * smoothstep(0.2, 0.9, dot(r, sky));
  outgoingLight += vec3(0.85, 0.93, 1.0) * g * uGlint * cowEye;
}
#include <opaque_fragment>
`;

function patchShader(
  mat: THREE.MeshPhysicalMaterial,
  uniforms: CowUniforms,
): void {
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
  mat.customProgramCacheKey = () => "cow-hide";
}

export interface CowKit {
  /** The loaded model: metres, feet on y = 0, head towards +z. */
  scene: THREE.Object3D;
  /** Rest pose of the model space, from geometry units to metres. */
  rest: THREE.Matrix4;
  material(coat: Coat, seed: number): [THREE.Material, CowUniforms];
}

export async function loadCowKit(assets: Assets): Promise<CowKit> {
  const tex = (name: string, srgb: boolean) =>
    assets.texture(`textures/cow/${name}.jpg`, srgb).then((t) => {
      if (name !== "fur" && t.flipY) {
        t.flipY = false; // glTF UV convention
        t.needsUpdate = true;
      }
      return t;
    });
  const [gltf, skin, nor, arm, masks, coatA, coatB, fur] = await Promise.all([
    assets.gltf("models/cow.glb"),
    tex("skin", true),
    tex("nor", false),
    tex("arm", false),
    tex("masks", false),
    tex("coat_a", false),
    tex("coat_b", false),
    tex("fur", false),
  ]);
  const scene = gltf.scene;
  scene.updateMatrixWorld(true);
  const rest = new THREE.Matrix4();
  scene.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (m.isSkinnedMesh)
      rest.multiplyMatrices(
        m.skeleton.bones[0].matrixWorld,
        m.skeleton.boneInverses[0],
      );
  });

  return {
    scene,
    rest,
    material(coat, seed) {
      const pick = new THREE.Vector3().setComponent(coat.pattern[1], 1);
      const uniforms: CowUniforms = {
        uRest: { value: rest },
        uArm: { value: arm },
        uMasks: { value: masks },
        uCoat: { value: coat.pattern[0] ? coatB : coatA },
        uFur: { value: fur },
        uPick: { value: pick },
        uLight: { value: new THREE.Color(coat.light) },
        uDark: { value: new THREE.Color(coat.dark) },
        uPoints: { value: new THREE.Color(coat.points) },
        uAmount: {
          value: new THREE.Vector4(
            coat.pointAmount,
            coat.pale,
            coat.nose,
            0.75 + 0.35 * ((seed * 0.618) % 1),
          ),
        },
        uSeed: { value: seed },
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
        side: THREE.DoubleSide,
        shadowSide: THREE.FrontSide,
        sheen: 1,
        sheenRoughness: 0.45,
        sheenColor: new THREE.Color(0.055, 0.05, 0.043),
        specularIntensity: 0.7,
      });
      mat.name = "cow_hide";
      patchShader(mat, uniforms);
      return [mat, uniforms];
    },
  };
}
