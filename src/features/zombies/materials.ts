import * as THREE from "three";

/**
 * Grimy material variants. A noise based dirt / dried-blood pass is injected into
 * MeshStandardMaterial (works with skinned meshes: noise is evaluated in bind-pose object space),
 * the albedo is desaturated and tinted sickly, roughness raised. All variants share one shader program.
 */
export interface Tint {
  color: THREE.ColorRepresentation;
  blood: number;
  dirt: number;
}

export const TINTS: Tint[] = [
  { color: 0xb5bba8, blood: 0.35, dirt: 0.8 }, // grey-green
  { color: 0xc2b4a0, blood: 0.7, dirt: 0.9 }, // brown
  { color: 0x9fa9b0, blood: 0.5, dirt: 0.7 }, // cold grey
  { color: 0xa9a58c, blood: 0.95, dirt: 1.0 }, // jaundiced, bloody
];

export function grimeMaterial(
  src: THREE.Material,
  tint: Tint,
  unit = 1,
): THREE.MeshStandardMaterial {
  const m = (src as THREE.MeshStandardMaterial).clone();
  const std = m as THREE.MeshStandardMaterial;
  if (!(std instanceof THREE.MeshStandardMaterial)) {
    return new THREE.MeshStandardMaterial({ color: 0x777777 });
  }
  std.color.multiply(new THREE.Color(tint.color));
  std.roughness = 0.92;
  std.metalness = 0;
  std.envMapIntensity = 0.5;
  if (std.emissive) std.emissive.setScalar(0);
  std.onBeforeCompile = (shader) => {
    shader.uniforms.uBlood = { value: tint.blood };
    shader.uniforms.uDirt = { value: tint.dirt };
    shader.uniforms.uK = { value: 1.4 / Math.max(1e-4, unit) };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vZPos;")
      .replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvZPos = position;",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
varying vec3 vZPos;
uniform float uBlood;
uniform float uDirt;
uniform float uK;
float zh(vec3 p){ p = fract(p*0.3183099+vec3(.1,.2,.3)); p*=17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
float zn(vec3 x){ vec3 i=floor(x); vec3 f=fract(x); f=f*f*(3.0-2.0*f);
  return mix(mix(mix(zh(i),zh(i+vec3(1,0,0)),f.x),mix(zh(i+vec3(0,1,0)),zh(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(zh(i+vec3(0,0,1)),zh(i+vec3(1,0,1)),f.x),mix(zh(i+vec3(0,1,1)),zh(i+vec3(1,1,1)),f.x),f.y),f.z); }`,
      )
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
{
  float luma = dot(diffuseColor.rgb, vec3(0.299,0.587,0.114));
  diffuseColor.rgb = mix(vec3(luma), diffuseColor.rgb, 0.62) * vec3(0.78,0.8,0.74);
  vec3 q = vZPos * uK;
  float n1 = zn(q*6.0) * 0.6 + zn(q*17.0) * 0.4;
  float dirt = smoothstep(0.32, 0.78, n1) * uDirt;
  diffuseColor.rgb *= mix(vec3(1.0), vec3(0.42,0.38,0.33), dirt * 0.75);
  float b = smoothstep(0.58, 0.7, zn(q*3.3 + vec3(7.1,1.3,4.2)) * 0.7 + zn(q*11.0) * 0.3);
  float drip = smoothstep(0.1, 0.9, 1.0 - clamp(q.y*0.5, 0.0, 1.0));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.13,0.012,0.008), b * uBlood * (0.5 + 0.5 * drip));
}`,
      );
  };
  std.customProgramCacheKey = () => "zgrime";
  return std;
}
