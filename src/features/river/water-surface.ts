import * as THREE from "three";
import { GROUND_GLSL, chunksPresent } from "../ground/glsl";
import { RING_COUNT } from "../effects/impact";

/**
 * The pond surface. Light is split at the water line the way real water does it: the mirror and
 * the glints by Fresnel, the rest goes in, is soaked up with depth and shows the bed at the edge.
 */

const TWO_PI = Math.PI * 2;

/** Slopes of a field of wind waves, tileable: rg = d/dx, d/dy in units of their rms (0.5 = flat). */
export function rippleTexture(): THREE.DataTexture {
  const S = 256;
  const gx = new Float32Array(S * S);
  const gy = new Float32Array(S * S);
  let seed = 11;
  const r = () => {
    const s = Math.sin(seed++ * 127.1) * 43758.5453;
    return s - Math.floor(s);
  };
  const cosT = new Float32Array(S);
  for (let i = 0; i < S; i++) cosT[i] = Math.cos((i / S) * TWO_PI);
  for (let k = 0; k < 44; k++) {
    // wave length from a third of the tile down to a thirtieth, spread around the wind (+x)
    const len = 3 * Math.pow(10, r());
    const a = (r() + r() + r() - 1.5) * 1.5;
    const kx = Math.round(Math.cos(a) * len);
    const ky = Math.round(Math.sin(a) * len);
    const l = Math.hypot(kx, ky);
    if (l < 1) continue;
    const amp = Math.pow(l, -0.25) / l;
    const ph = Math.floor(r() * S);
    for (let y = 0; y < S; y++)
      for (let x = 0; x < S; x++) {
        const c = cosT[(kx * x + ky * y + ph + 64 * S) & (S - 1)] * amp;
        gx[y * S + x] += c * kx;
        gy[y * S + x] += c * ky;
      }
  }
  let sum = 0;
  for (let i = 0; i < S * S; i++) sum += gx[i] * gx[i] + gy[i] * gy[i];
  const k = 1 / Math.sqrt(sum / (S * S)) / 6;
  const data = new Uint8Array(S * S * 4);
  const u8 = (v: number) =>
    Math.max(0, Math.min(255, Math.round((v * k + 0.5) * 255)));
  for (let i = 0; i < S * S; i++) {
    data[i * 4] = u8(gx[i]);
    data[i * 4 + 1] = u8(gy[i]);
    data[i * 4 + 3] = 255;
  }
  const t = new THREE.DataTexture(data, S, S);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

export const COMMON = /* glsl */ `
${GROUND_GLSL}
uniform float uTime;
uniform float uWaterY;
uniform float uNight;
uniform sampler2D uRipple;
uniform sampler2D uRefl;
uniform mat4 uReflM;
uniform vec2 uReflMax;
uniform float uReflK;
uniform vec4 uRings[${RING_COUNT}];
varying vec3 vWPos;

vec3 wV;        // to the eye, world space
vec2 wSlope;    // slope of the surface seen in this pixel
vec2 wSpark;    // the same with the finest facets left in, for the glints
float wVar;     // slope variance too fine to see
float wNet;     // light gathered into a net on the bed
vec3 wGlint = vec3(0.0);

// slopes in units of rms, turned by the angle whose cos and sin are given
vec2 ripple(vec2 p, vec2 cs, float tile, float speed, float bias) {
  vec2 q = vec2(p.x * cs.x + p.y * cs.y, p.y * cs.x - p.x * cs.y);
  q.x -= uTime * speed;
  vec2 s = (texture2D(uRipple, q / tile, bias).rg - 0.5) * 6.0;
  return vec2(s.x * cs.x - s.y * cs.y, s.x * cs.y + s.y * cs.x);
}
vec3 mirrorAt(vec2 slope, float lod) {
  vec3 n = normalize(vec3(-slope.x, 1.0, -slope.y));
  vec3 r = reflect(-wV, n);
  r.y = abs(r.y) + 0.004;
  vec4 q = uReflM * vec4(vWPos + r * 24.0, 1.0);
  return textureLod(uRefl, clamp(q.xy / q.w, vec2(0.002), uReflMax), lod).rgb;
}
`;

/** Replaces the standard BRDF: Gaussian slopes for the glints, plain Lambert for the murk. */
export const LIGHTS = /* glsl */ `
void RE_Direct_Water(const in IncidentLight l, const in vec3 gp, const in vec3 gn, const in vec3 gv, const in vec3 gc, const in PhysicalMaterial m, inout ReflectedLight o) {
  vec3 L = (vec4(l.direction, 0.0) * viewMatrix).xyz;
  o.directDiffuse += max(L.y, 0.0) * l.color;
  vec3 H = normalize(L + wV);
  vec2 d = -H.xz / max(H.y, 0.05) - wSpark;
  float s2 = wVar * 0.5 + 0.00022;
  float P = exp(-dot(d, d) / (2.0 * s2)) / (6.2832 * s2);
  float F = 0.02 + 0.98 * pow(1.0 - clamp(dot(wV, H), 0.0, 1.0), 5.0);
  wGlint += min(F * P / (4.0 * max(wV.y, 0.06)), 9.0) * step(0.0, L.y) * l.color;
}
void RE_Ambient_Water(const in vec3 e, const in vec3 gp, const in vec3 gn, const in vec3 gv, const in vec3 gc, const in PhysicalMaterial m, inout ReflectedLight o) {
  o.indirectDiffuse += e;
}
#undef RE_Direct
#undef RE_IndirectDiffuse
#undef RE_IndirectSpecular
#define RE_Direct RE_Direct_Water
#define RE_IndirectDiffuse RE_Ambient_Water
`;

const SURFACE = /* glsl */ `
vec2 wp = vWPos.xz;
float wDepth = uWaterY - groundH(wp);
if (wDepth <= 0.0) discard;
wV = cameraPosition - vWPos;
float wDist = length(wV);
wV /= wDist;

// gusts wander over the pond and leave calm water between them; the banks give shelter
vec2 wind = vec2(0.85, 0.53);
float g0 = texture2D(uNoise, wp * 0.013 - wind * uTime * 0.010).r;
float g1 = texture2D(uNoise, wp * 0.034 - wind * uTime * 0.022).b;
float gust = smoothstep(0.36, 0.68, g0 * 0.62 + g1 * 0.38);
float open_ = smoothstep(0.0, 0.9, wDepth);
float amp = mix(0.27, 1.0, gust) * mix(0.5, 1.0, open_);

vec2 a1 = ripple(wp, vec2(0.85, 0.53), 13.0, 0.55, 0.0);
vec2 a2 = ripple(wp, vec2(0.36, 0.93), 8.3, 0.42, 0.0);
vec2 b1 = ripple(wp, vec2(0.98, 0.17), 3.7, 0.30, 0.0);
vec2 b2 = ripple(wp, vec2(0.55, 0.84), 2.3, 0.23, 0.0);
vec2 c1 = ripple(wp, vec2(0.80, 0.60), 0.83, 0.12, -0.7);
wSlope = (a1 + a2) * 0.0105 * mix(0.5, 1.0, amp) + (b1 + b2) * 0.025 * amp + c1 * 0.034 * amp * amp;
wNet = length(b1 + b2 * 0.9 + a2 * 0.4);

// what is smaller than a pixel only widens the reflection
float px = wDist * 0.0011 / max(wV.y, 0.03);
wVar = amp * amp * (0.0014 * (1.0 - exp(-px * 1.6)) + 0.0016 * (1.0 - exp(-px * 7.0)));

// rings from feet, arrows and floating things
for (int i = 0; i < ${RING_COUNT}; i++) {
  float age = uTime - uRings[i].z;
  if (age < 0.0 || age > 4.5) continue;
  vec2 q = wp - uRings[i].xy;
  float d = length(q) + 1e-4;
  float r = d - age * 1.15;
  float env = exp(-r * r * 9.0 - age) * uRings[i].w * smoothstep(0.0, 0.12, age);
  wSlope += (q / d) * cos(r * 15.0) * env * 0.22;
}
wSpark = wSlope + ripple(wp, vec2(0.7, -0.71), 0.61, 0.17, -2.5) * (0.026 + 0.034 * amp);
`;

const COMPOSE = /* glsl */ `
{
  float lap = 0.012 * sin(uTime * 0.9 + wp.x * 0.7 + wp.y * 1.1) + 0.03 * (g1 - 0.5);
  float d = max(wDepth + lap * smoothstep(0.0, 0.03, wDepth), 0.0);
  float edge = smoothstep(0.0, 0.09, d);

  // Fresnel, flattened by the ripples too small to see
  float nv = clamp(dot(wV, normalize(vec3(-wSlope.x, 1.0, -wSlope.y))), 0.0, 1.0);
  float sig = sqrt(wVar);
  float F = 0.02 + 0.98 * pow(1.0 - nv, 5.0 * exp(-2.69 * sig)) / (1.0 + 22.7 * pow(sig, 1.5));

  // the mirror, smeared along the line of sight
  vec2 along = normalize(wV.xz + 1e-5) * (sig * 1.5 + 0.003);
  float lod = clamp(sig * 45.0, 0.0, 2.2);
  vec3 refl = mirrorAt(wSlope, lod) * 0.4 + mirrorAt(wSlope + along, lod) * 0.3 + mirrorAt(wSlope - along, lod) * 0.3;
  #ifdef USE_FOG
  refl = mix(fogColor * 0.4, refl, uReflK);
  #endif
  // starlight: keep the pond readable at night
  refl *= 1.0 + 2.4 * uNight;
  #ifdef USE_FOG
  refl += fogColor * 0.62 * uNight;
  #endif

  // light on its way in and out again
  float path = d + d / sqrt(1.0 - (1.0 - wV.y * wV.y) * 0.5625);
  float T = exp(-path * 0.9);
  vec3 sun = reflectedLight.directDiffuse;
  vec3 all_ = (sun + reflectedLight.indirectDiffuse) * RECIPROCAL_PI;
  vec3 murk = mix(vec3(0.0075, 0.0135, 0.0065), vec3(0.048, 0.042, 0.015), exp(-d * 1.7));
  vec3 body = murk * all_ * (1.0 - T) * (1.0 + 1.8 * uNight);
  // sunlight drawn into a net on the shallow bed
  float net = pow(max(1.0 - wNet * 0.55, 0.0), 3.0);
  body += sun * net * T * vec3(0.026, 0.024, 0.012) * smoothstep(0.03, 0.2, d) * (0.35 + 0.65 * amp);

  // a thin skin of pollen and dust that collects in the still water by the bank
  float n0 = texture2D(uNoise, wp * 0.09 + wSlope * 0.4 + uTime * 0.0012).a;
  float n1 = texture2D(uNoise, wp * 0.83 + uTime * 0.002).a;
  float film = smoothstep(0.52, 0.8, n0 * 0.6 + g1 * 0.45) * smoothstep(0.35, 0.75, n1) * (1.0 - gust) * (1.0 - smoothstep(0.3, 1.1, d)) * smoothstep(0.06, 0.3, wV.y) * 0.22;

  // the moon's path on the water keeps the moon's gold instead of burning out to white
  wGlint /= 1.0 + max(wGlint.r, max(wGlint.g, wGlint.b)) * 3.0 * uNight;
  vec3 col = refl * F + wGlint + (1.0 - F) * body;
  // soaked ground is darker than dry ground
  float a = 1.0 - (1.0 - F) * T * 0.66;
  col = mix(col, vec3(0.11, 0.105, 0.05) * all_, film);
  a = mix(a, 1.0, film);
  diffuseColor.a = clamp(a * edge, 0.0, 1.0);
  outgoingLight = col / max(a, 0.02);
}
#include <opaque_fragment>
`;

export type WaterUniforms = Record<
  | "uTime"
  | "uWaterY"
  | "uNight"
  | "uHeight"
  | "uNoise"
  | "uRipple"
  | "uRefl"
  | "uReflM"
  | "uReflMax"
  | "uReflK"
  | "uRings",
  THREE.IUniform
>;

export function waterMaterial(uniforms: WaterUniforms) {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.1,
    metalness: 0,
    transparent: true,
    premultipliedAlpha: true,
  });
  mat.customProgramCacheKey = () => "village-pond-water-2";
  mat.onBeforeCompile = (shader) => {
    if (
      !chunksPresent(
        shader,
        ["#include <common>", "#include <begin_vertex>"],
        [
          "#include <common>",
          "#include <lights_physical_pars_fragment>",
          "#include <map_fragment>",
          "#include <lights_fragment_maps>",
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
      .replace("#include <common>", "#include <common>\n" + COMMON)
      .replace(
        "#include <lights_physical_pars_fragment>",
        "#include <lights_physical_pars_fragment>\n" + LIGHTS,
      )
      .replace("#include <map_fragment>", SURFACE)
      // the sky comes from the mirror; the blurred sky map on top of it is what made it milky
      .replace("#include <lights_fragment_maps>", "")
      .replace("#include <opaque_fragment>", COMPOSE);
  };
  return mat;
}
