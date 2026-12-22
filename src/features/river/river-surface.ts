import * as THREE from "three";
import { chunksPresent } from "../ground/glsl";
import { MAP_HALF } from "../ground/layout";
import { RIVER_LINE } from "../ground/river-shape";
import { RING_COUNT } from "../effects/impact";
import { riverStones } from "./river-stones";
import { COMMON, LIGHTS, type WaterUniforms } from "./water-surface";

/**
 * The river's surface. It shares the pond's light model and mirror; what differs is the water's
 * own motion. Every pixel knows how far downstream and how far off the middle it lies, so the
 * ripples can be carried along, faster in the deep middle than by the banks. Two copies half a
 * cycle apart hide the moment a stretched copy starts again.
 */

/** Stones close enough to shape the water in view. */
const STONES = 20;
const STONE_FAR = 60;
/** Cross-sections per culled piece. */
const PIECE = 56;

const PARS = /* glsl */ `
uniform vec3 uStones[${STONES}];
varying vec3 vCourse; // metres downstream, metres right of the middle, half width
varying vec2 vFlow;

vec2 slopeAt(vec2 p, float tile, float stretch, vec2 cs, float bias) {
  vec2 q = vec2(p.x * stretch, p.y);
  q = vec2(q.x * cs.x + q.y * cs.y, q.y * cs.x - q.x * cs.y);
  vec2 s = (texture2D(uRipple, q / tile, bias).rg - 0.5) * 6.0;
  return vec2((s.x * cs.x - s.y * cs.y) * stretch, s.x * cs.y + s.y * cs.x);
}
`;

const SURFACE = /* glsl */ `
vec2 wp = vWPos.xz;
float wDepth = uWaterY - groundH(wp);
if (wDepth <= 0.0) discard;
wV = cameraPosition - vWPos;
float wDist = length(wV);
wV /= wDist;

vec2 fd = normalize(vFlow);
vec2 fc = vec2(-fd.y, fd.x);
float u = clamp(abs(vCourse.y) / vCourse.z, 0.0, 1.2);
float deep = smoothstep(0.0, 0.8, wDepth);
float riffle = (1.0 - smoothstep(0.16, 0.46, wDepth)) * smoothstep(0.015, 0.1, wDepth) * (1.0 - smoothstep(0.75, 1.0, u));
// metres per second; as in ground/current.ts
float speed = mix(0.3, 2.9, deep) * (1.0 - 0.68 * u * u) + riffle * 0.5;
// where the bed rises under a full stream, the water stands in waves and breaks white
float rapid = smoothstep(2.5, 1.5, wDepth) * smoothstep(0.7, 1.25, wDepth) * smoothstep(0.85, 0.45, u);

// stones: a cushion in front, a V of ripples, broken water and foam in the lee
vec2 wake = vec2(0.0);
float lee = 0.0;
float cushion = 0.0;
for (int i = 0; i < ${STONES}; i++) {
  float r = uStones[i].z;
  if (r <= 0.0) break;
  vec2 q = wp - uStones[i].xy;
  float s = dot(q, fd) / r;
  float c = dot(q, fc) / r;
  if (s < -3.5 || s > 15.0 || abs(c) > 7.0) continue;
  float k = min(1.0, r * 3.2) * smoothstep(0.05, 0.25, wDepth);
  float a = length(vec2(s, c));
  float bow = exp(-(a - 1.5) * (a - 1.5) * 5.0) * smoothstep(0.7, -0.7, s);
  wake -= (fd * s + fc * c) / a * bow * 0.16 * k * cos((a - 1.35) * 7.0);
  cushion = max(cushion, bow * k * smoothstep(1.45, 1.1, a));
  float arm = abs(c) - 0.9 - 0.36 * max(s + 0.4, 0.0);
  float fade = exp(-max(s, 0.0) * 0.17) * smoothstep(-0.8, 0.6, s) * k;
  wake += (fc * sign(c) * 0.93 - fd * 0.36) * cos(arm * 5.5 - uTime * 0.8) * exp(-arm * arm * 1.7) * 0.10 * fade;
  float w = (1.0 - smoothstep(0.35, 1.05 + 0.07 * s, abs(c))) * smoothstep(0.1, 1.0, s) * exp(-max(s - 0.8, 0.0) * 0.36) * k;
  lee = max(lee, w);
}
speed *= 1.0 - 0.6 * lee;

// two copies of the moving surface; the start is scattered so that they never all jump at once
const float SPAN = 2.0;
float cyc = uTime / SPAN + texture2D(uNoise, vCourse.xy * vec2(0.013, 0.04)).r * 1.7;
float t0 = fract(cyc);
float t1 = fract(cyc + 0.5);
float w1 = abs(t0 * 2.0 - 1.0);
vec2 p0 = vec2(vCourse.x - speed * SPAN * (t0 - 0.5) + floor(cyc) * 3.71, vCourse.y);
vec2 p1 = vec2(vCourse.x - speed * SPAN * (t1 - 0.5) + floor(cyc + 0.5) * 3.71 + 1.9, vCourse.y);

// smooth tongues and rough lanes drift down between each other
float drift = vCourse.x - uTime * 2.2;
float n0 = texture2D(uNoise, vec2(drift * 0.017, vCourse.y * 0.075)).g;
float n1 = texture2D(uNoise, vec2(drift * 0.05, vCourse.y * 0.21 + 0.4)).b;
float lane = smoothstep(0.30, 0.72, n0 * 0.6 + n1 * 0.4);
float amp = mix(0.4, 1.2, lane) * mix(0.35, 1.0, deep) + riffle * 0.9 + rapid * 0.55 + lee * 0.9;

vec2 a = mix(slopeAt(p0, 7.3, 0.62, vec2(0.96, 0.28), 0.0), slopeAt(p1, 7.3, 0.62, vec2(0.96, 0.28), 0.0), w1);
vec2 b = mix(slopeAt(p0, 2.7, 0.7, vec2(0.93, -0.37), 0.0), slopeAt(p1, 2.7, 0.7, vec2(0.93, -0.37), 0.0), w1);
vec2 c = mix(slopeAt(p0, 0.97, 0.8, vec2(0.80, 0.60), -0.6), slopeAt(p1, 0.97, 0.8, vec2(0.80, 0.60), -0.6), w1);
// still waves that stand over the shallows while the water runs through them
vec2 st = slopeAt(vCourse.xy + vec2(sin(uTime * 0.7) * 0.05, 0.0), 1.9, 1.25, vec2(0.99, 0.12), 0.0);
// the big water: long swells on their way down, and boils that well up and turn
vec2 g = mix(slopeAt(p0, 19.0, 0.55, vec2(0.98, 0.2), 0.0), slopeAt(p1, 19.0, 0.55, vec2(0.98, 0.2), 0.0), w1);
vec2 sw = slopeAt(vCourse.xy + vec2(sin(uTime * 0.9) * 0.12, 0.0), 6.1, 1.5, vec2(0.995, 0.1), 0.0);
vec2 fs = g * 0.02 * deep * mix(0.6, 1.2, lane) + sw * 0.05 * rapid + a * 0.019 * mix(0.6, 1.0, amp) + b * 0.024 * amp + c * 0.028 * amp * amp + st * 0.035 * riffle;
wSlope = fd * fs.x + fc * fs.y + wake;
wNet = length(b * 1.1 + a * 0.7 + c * 0.5);

float px = wDist * 0.0011 / max(wV.y, 0.03);
wVar = min(amp * amp, 1.6) * (0.0016 * (1.0 - exp(-px * 1.6)) + 0.0018 * (1.0 - exp(-px * 7.0)));

// rings are carried off by the current
for (int i = 0; i < ${RING_COUNT}; i++) {
  float age = uTime - uRings[i].z;
  if (age < 0.0 || age > 4.5) continue;
  vec2 q = wp - uRings[i].xy - fd * speed * age * 0.8;
  float d = length(q) + 1e-4;
  float r = d - age * 1.15;
  float env = exp(-r * r * 9.0 - age) * uRings[i].w * smoothstep(0.0, 0.12, age);
  wSlope += (q / d) * cos(r * 15.0) * env * 0.22;
}
wSpark = wSlope + (fd * c.y + fc * c.x) * (0.022 + 0.03 * amp);

// foam: torn into threads, carried along, born behind stones and on the shallows
float bank = smoothstep(0.86, 0.98, u) * smoothstep(0.02, 0.08, wDepth) * 0.25;
float foamK = clamp(lee * 0.78 + cushion * 0.75 + riffle * smoothstep(0.45, 0.8, n1 + riffle * 0.15) * 0.36 + rapid * smoothstep(0.4, 0.75, n1 * 0.7 + n0 * 0.3 + sw.x * 0.12) * 0.6 + deep * smoothstep(0.6, 0.85, lane * 0.6 + n1 * 0.5) * 0.2 + bank * lane, 0.0, 1.0);
float foam = 0.0;
if (foamK > 0.03) {
  float f0 = texture2D(uNoise, p0 * vec2(0.21, 0.55) + fs * 0.6).a;
  float f1 = texture2D(uNoise, p1 * vec2(0.21, 0.55) + fs * 0.6 + 0.37).a;
  float g0 = texture2D(uNoise, p0 * vec2(0.8, 1.5)).a;
  float g1 = texture2D(uNoise, p1 * vec2(0.8, 1.5) + 0.2).a;
  float lace = mix(1.0 - abs(f0 * 2.0 - 1.0) * 1.6, 1.0 - abs(f1 * 2.0 - 1.0) * 1.6, w1);
  float grain = mix(g0, g1, w1);
  foam = smoothstep(1.08 - foamK, 1.95 - foamK * 0.8, lace + (grain - 0.5) * 0.9 + 0.12);
  // far off the threads are finer than a pixel: a thin veil of them, not a crust
  foam = mix(foam, foamK * foamK * (0.25 + 0.5 * f0), smoothstep(0.05, 0.3, px));
}
`;

const COMPOSE = /* glsl */ `
{
  float lap = 0.010 * sin(uTime * 1.3 + vCourse.x * 1.4 + vCourse.y) + 0.02 * (n1 - 0.5);
  float d = max(wDepth + lap * smoothstep(0.0, 0.03, wDepth), 0.0);
  float edge = smoothstep(0.0, 0.07, d);

  float nv = clamp(dot(wV, normalize(vec3(-wSlope.x, 1.0, -wSlope.y))), 0.0, 1.0);
  float sig = sqrt(wVar);
  float F = 0.02 + 0.98 * pow(1.0 - nv, 5.0 * exp(-2.69 * sig)) / (1.0 + 22.7 * pow(sig, 1.5));

  vec2 along = normalize(wV.xz + 1e-5) * (sig * 1.5 + 0.004);
  float lod = clamp(sig * 45.0, 0.0, 2.2);
  vec3 refl = mirrorAt(wSlope, lod) * 0.4 + mirrorAt(wSlope + along, lod) * 0.3 + mirrorAt(wSlope - along, lod) * 0.3;
  #ifdef USE_FOG
  refl = mix(fogColor * 0.45, refl, uReflK);
  #endif
  refl *= 1.0 + 2.4 * uNight;
  #ifdef USE_FOG
  refl += fogColor * 0.62 * uNight;
  #endif

  // clearer than the pond: the bed shows through half a metre of it
  float path = d + d / sqrt(1.0 - (1.0 - wV.y * wV.y) * 0.5625);
  float T = exp(-path * 0.8);
  vec3 sun = reflectedLight.directDiffuse;
  vec3 all_ = (sun + reflectedLight.indirectDiffuse) * RECIPROCAL_PI;
  vec3 murk = mix(vec3(0.0150, 0.0270, 0.0165), vec3(0.062, 0.062, 0.030), exp(-d * 2.0));
  vec3 body = murk * all_ * (1.0 - T) * (1.0 + 1.8 * uNight);
  float net = pow(max(1.0 - wNet * 0.55, 0.0), 3.0);
  body += sun * net * T * vec3(0.036, 0.034, 0.018) * smoothstep(0.03, 0.2, d);

  // the moon's path on the water keeps the moon's gold instead of burning out to white
  wGlint /= 1.0 + max(wGlint.r, max(wGlint.g, wGlint.b)) * 3.0 * uNight;
  vec3 col = refl * F + wGlint + (1.0 - F) * body;
  float al = 1.0 - (1.0 - F) * T * 0.74;
  // air in the water scatters the daylight back
  float froth = foam * (0.30 + 0.3 * lee) * (1.0 - 0.5 * uNight);
  col = mix(col, vec3(0.74, 0.78, 0.77) * all_ * (1.0 + 0.4 * uNight), froth);
  al = mix(al, 1.0, froth);
  diffuseColor.a = clamp(al * edge, 0.0, 1.0);
  outgoingLight = col / max(al, 0.02);
}
#include <opaque_fragment>
`;

function riverMaterial(uniforms: WaterUniforms, stones: THREE.Vector3[]) {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.1,
    metalness: 0,
    transparent: true,
    premultipliedAlpha: true,
  });
  mat.customProgramCacheKey = () => "village-river-water-2";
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
    Object.assign(shader.uniforms, uniforms, { uStones: { value: stones } });
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
attribute vec3 course;
attribute vec2 flow;
varying vec3 vWPos;
varying vec3 vCourse;
varying vec2 vFlow;`,
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
vCourse = course;
vFlow = flow;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\n" + COMMON + PARS)
      .replace(
        "#include <lights_physical_pars_fragment>",
        "#include <lights_physical_pars_fragment>\n" + LIGHTS,
      )
      .replace("#include <map_fragment>", SURFACE)
      .replace("#include <lights_fragment_maps>", "")
      .replace("#include <opaque_fragment>", COMPOSE);
  };
  return mat;
}

/** Room beside the mean width for the shore line's wandering; the shader finds the exact edge. */
const ROOM = 1.2;
const COLS = [-1, -0.75, -0.4, 0, 0.4, 0.75, 1];

function pieceGeometry(from: number, to: number, y: number) {
  const pos: number[] = [];
  const nor: number[] = [];
  const course: number[] = [];
  const flow: number[] = [];
  const idx: number[] = [];
  const n = COLS.length;
  for (let i = from; i <= to; i++) {
    const s = RIVER_LINE[i];
    for (const c of COLS) {
      const off = c * (s.half + ROOM);
      pos.push(s.x - s.dz * off, y, s.z + s.dx * off);
      nor.push(0, 1, 0);
      course.push(s.along, off, s.half);
      flow.push(s.dx, s.dz);
    }
    if (i === from) continue;
    const b = (i - from) * n;
    const a = b - n;
    for (let k = 0; k < n - 1; k++)
      idx.push(a + k, a + k + 1, b + k, b + k, a + k + 1, b + k + 1);
  }
  const g = new THREE.BufferGeometry();
  const set = (name: string, v: number[], size: number) =>
    g.setAttribute(name, new THREE.Float32BufferAttribute(v, size));
  set("position", pos, 3);
  set("normal", nor, 3);
  set("course", course, 3);
  set("flow", flow, 2);
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

export interface RiverSurface {
  group: THREE.Group;
  /** Picks the stones near the eye. */
  update(eye: THREE.Vector3): void;
  dispose(): void;
}

export function createRiverSurface(
  uniforms: WaterUniforms,
  waterY: number,
): RiverSurface {
  const near = Array.from({ length: STONES }, () => new THREE.Vector3());
  const mat = riverMaterial(uniforms, near);
  const group = new THREE.Group();
  group.name = "river";
  // the terrain ends at the edge of the map, and so does the water
  const L = RIVER_LINE;
  const first = L.findIndex((s) => s.x > 1 - MAP_HALF);
  const last = L.findIndex((s) => s.x > MAP_HALF - 1) - 1;
  for (let i = first; i < last; i += PIECE) {
    const m = new THREE.Mesh(
      pieceGeometry(i, Math.min(last, i + PIECE), waterY),
      mat,
    );
    m.name = "pond_river";
    m.renderOrder = 2;
    m.receiveShadow = true;
    m.matrixAutoUpdate = false;
    group.add(m);
  }

  const all = riverStones();
  const at = new THREE.Vector3(1e9, 0, 0);
  return {
    group,
    update(eye) {
      if ((eye.x - at.x) ** 2 + (eye.z - at.z) ** 2 < 1) return;
      at.copy(eye);
      const list = all
        .map((s) => ({ s, d: Math.hypot(s.x - eye.x, s.z - eye.z) }))
        .filter((e) => e.d < STONE_FAR)
        // a large stone matters further off than a small one
        .sort((a, b) => a.d / (0.3 + a.s.r) - b.d / (0.3 + b.s.r));
      near.forEach((v, i) => {
        const e = list[i];
        if (e) v.set(e.s.x, e.s.z, e.s.r);
        else v.set(0, 0, 0);
      });
    },
    dispose() {
      for (const m of group.children) (m as THREE.Mesh).geometry.dispose();
      mat.dispose();
    },
  };
}
