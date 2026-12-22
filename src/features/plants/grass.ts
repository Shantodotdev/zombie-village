import * as THREE from "three";
import type { GameContext, System } from "../../core/types";
import { MAP_HALF } from "../ground/layout";
import { getGround, type GroundData } from "../ground/ground";
import { GROUND_GLSL, WIND_GLSL, chunksPresent } from "../ground/glsl";

/**
 * GPU-driven grass. No CPU placement: every blade is an instance whose position, size, colour and
 * wind sway are derived in the vertex shader from a hash of its world-snapped grid cell, so the
 * field is stable while the camera moves and there are no chunk rebuild hitches.
 * Ground height comes from the terrain height texture, masks (paths, pond, field, forest) from the splat maps.
 *
 * There is one field of blades, not one per level. The blades of a cell are ranked, and the higher
 * the rank the nearer the blade has to be to show: the field thins out smoothly with distance while
 * the blades that stay get wider, so the ground is covered alike everywhere. Blades come and go by
 * width at full height, a few at a time at every distance, so there is no ring where the grass
 * changes. BANDS only sort the cells by how many blades and segments they still need; a blade keeps
 * its place, colour and wind when its cell changes band, and its shape has already morphed into
 * the coarser one. Beyond REACH the terrain shader carries the same colour on.
 */

/** Side of a grid cell in metres; every band shares the grid. */
const CELL = 2;
/** Blades per square metre at the feet, at grassDensity 1. */
const FULL = 145;
/** Half of them stand at this distance (m), a third at twice as far, and so on. */
const HALF_AT = 14;
/** Blades of plain width per square metre that would cover the ground as densely as intended. */
const COVER = 120;
/** The last blades thin out between these distances (m). */
const REACH: [number, number] = [78, 112];
/** A blade is at its full width once this much nearer than where it first shows. */
const RAMP = 1.35;
/** Cells are drawn in these distance bands (outer edge in metres, blade segments). */
const BANDS: { to: number; segs: number }[] = [
  { to: 7, segs: 4 },
  { to: 14, segs: 4 },
  { to: 24, segs: 2 },
  { to: 46, segs: 2 },
  { to: 64, segs: 1 },
  { to: 86, segs: 1 },
  { to: REACH[1], segs: 1 },
];
/** Share of the leaf area still drawn at 100 m, where the view along the ground hides the rest. */
const FAR_COVER = 0.55;
/** Area of a blade drawn with this many segments, relative to its base width and height. */
const BLADE_AREA: Record<number, number> = { 4: 0.6125, 2: 0.575, 1: 0.5 };
/** Camera turn (rad) / step (m) tolerated before the visible grass cells are repacked. */
const REPACK_ANGLE = 0.03;
const REPACK_MOVE = 0.25;
/** Radius of a cell including the lean of its blades. */
const CELL_R = CELL * 0.71 + 0.45;
const FLOWER = { per: 8, to: 46 };

/** Blades per square metre standing at a distance, before the last ones thin out at REACH. */
const standing = (d: number) => FULL / (1 + Math.max(d, 0) / HALF_AT);

const COMMON_VS = /* glsl */ `
uniform vec3 uCam;
uniform sampler2D uSplatA;
uniform sampler2D uSplatB;
uniform int uPer;
uniform float uDensity;
uniform vec2 uMorph; // distances between which the shape turns into that of the next band
uniform vec2 uWidthMul; // keeps the blade area the same before and after
attribute vec2 aCell; // visible cell, advances once per uPer blades
varying vec3 vGCol;
varying float vT;
varying vec3 vFl;
${GROUND_GLSL}
${WIND_GLSL}
uint pcg(uint v) {
  uint s = v * 747796405u + 2891336453u;
  uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}
float R(uint s, uint k) { return float(pcg(s ^ (k * 2654435769u))) * 2.3283064e-10; }
uint cellSeed(out vec2 wxz, out float dist, out vec2 delta, out int bi) {
  bi = gl_InstanceID % uPer;
  ivec2 c = ivec2(aCell);
  uint seed = pcg(uint(c.x + 100000) * 73856093u ^ uint(c.y + 100000) * 19349663u ^ uint(bi) * 83492791u);
  wxz = (vec2(c) + vec2(R(seed, 1u), R(seed, 2u))) * ${CELL.toFixed(1)};
  delta = wxz - uCam.xz;
  dist = length(delta);
  return seed;
}
float groundMask(vec2 wxz, out vec4 sA, out vec4 sB) {
  vec2 suv = (wxz + ${MAP_HALF}.0) / ${MAP_HALF * 2}.0;
  sA = texture2D(uSplatA, suv);
  sB = texture2D(uSplatB, suv);
  return (1.0 - smoothstep(0.12, 0.55, sA.r)) * (1.0 - smoothstep(0.2, 0.65, sA.g))
       * (1.0 - 0.97 * smoothstep(0.08, 0.5, sA.a)) * (1.0 - 0.75 * sA.b) * (1.0 - 0.15 * sB.r);
}
`;

const f = (v: number) => v.toFixed(4);

const BLADE_VS = /* glsl */ `
// blades per square metre at a distance, and how much ground they cover while some are still thin
float standing(float d) { return ${f(FULL)} / (1.0 + d / ${f(HALF_AT)}); }
float covering(float n) {
  float a = n / ${f(RAMP)};
  if (a >= ${f(FULL)}) return ${f(FULL)};
  float b = min(${f(FULL)}, n);
  return a + (n * log(b / a) - (b - a)) / ${f(RAMP - 1)};
}
vec2 gLean; vec2 gSide; float gH; float gW;
vec3 bladeAt(float t, float side) {
  vec2 o = gLean * t * t;
  return vec3(0.0, gH * t - 0.5 * dot(o, o) / max(gH, 0.05), 0.0)
       + vec3(o.x, 0.0, o.y) + vec3(gSide.x, 0.0, gSide.y) * side * gW * (1.0 - 0.7 * t) * 0.5;
}
void grassBlade(out vec3 P, out vec3 N) {
  P = vec3(0.0, -9999.0, 0.0);
  N = vec3(0.0, 1.0, 0.0);
  vGCol = vec3(0.0);
  vT = 0.0;
  vFl = vec3(0.0);
  vec2 wxz; float dist; vec2 delta;
  int bi;
  uint seed = cellSeed(wxz, dist, delta, bi);
  float rank = (float(bi) + 0.5) / (uDensity * ${f(CELL * CELL)});
  float stand = standing(dist);
  float last = 1.0 - smoothstep(${f(REACH[0])}, ${f(REACH[1])}, dist);
  float grown = clamp((stand * last / rank - 1.0) / ${f(RAMP - 1)}, 0.0, 1.0);
  if (grown < 0.002) return;
  vec4 sA; vec4 sB;
  float dens = groundMask(wxz, sA, sB);
  float scale = smoothstep(R(seed, 4u), R(seed, 4u) + 0.12, dens * 1.12);
  if (scale < 0.002) return;

  // pull blades into tufts; each tuft gets its own height and hue
  // warp the lookup so the tuft lattice never reads as rows
  vec2 warp = (texture2D(uNoise, wxz * 0.13).rg - 0.5) * 1.6;
  vec2 tc = floor((wxz + warp) / 0.55);
  uint tSeed = pcg(uint(int(tc.x) + 100000) * 2246822519u ^ uint(int(tc.y) + 100000) * 3266489917u);
  wxz = mix(wxz, (tc + vec2(R(tSeed, 1u), R(tSeed, 2u))) * 0.55 - warp, 0.14);
  float tuft = R(tSeed, 3u);

  float gh = groundH(wxz);
  float nLo = texture2D(uNoise, wxz * 0.0035).r;
  float nMd = texture2D(uNoise, wxz * 0.011 + 0.37).g;
  float nPa = texture2D(uNoise, wxz * 0.038 + 0.71).b;
  float meadow = smoothstep(0.35, 0.75, nMd);
  float r5 = R(seed, 5u);
  // straw patches: dry stalks stand a little taller and thinner
  float straw = smoothstep(0.55, 0.78, nPa * 0.7 + (1.0 - nLo) * 0.3 + sB.r * 0.12);
  float h = mix(0.11, 0.46, 0.6 * r5 * r5 + 0.4 * R(seed, 6u));
  h *= (0.75 + 0.7 * meadow) * (0.65 + 0.7 * tuft) * mix(1.0, 0.7, sB.r) * scale;
  float dry = clamp(straw * (0.35 + 0.75 * R(seed, 7u)) + step(0.9, R(seed, 15u)) * 0.8, 0.0, 1.0);

  float side = position.x;
  float t = position.y;
  float yaw = R(seed, 8u) * 6.2831853;
  vec2 Tv = vec2(cos(yaw), sin(yaw));
  vec2 vh = delta / max(dist, 0.001);
  vec2 perp = vec2(-vh.y, vh.x);
  Tv = normalize(mix(Tv, perp * (dot(Tv, perp) >= 0.0 ? 1.0 : -1.0), 0.35));
  // the fewer blades stand, the wider they are; far off the view is so flat that less will do
  float morph = smoothstep(uMorph.x, uMorph.y, dist);
  float cover = mix(1.0, ${f(FAR_COVER)}, smoothstep(12.0, 100.0, dist));
  gW = mix(0.015, 0.03, R(seed, 9u)) * scale * grown * mix(uWidthMul.x, uWidthMul.y, morph)
     * cover * ${f(COVER)} / covering(stand);

  float la = R(seed, 10u) * 6.2831853;
  gLean = vec2(cos(la), sin(la)) * (0.12 + 0.35 * R(seed, 11u)) * h
        + windOffset(wxz, R(seed, 12u) * 6.2831853) * (h / 0.45);
  gSide = Tv;
  gH = h;
  P = bladeAt(t, side);
  float shade = pow(t, 0.8);
  // points the next band does not have slide onto the line between their neighbours
  float gap = position.z;
  if (gap > 0.0 && morph > 0.0) {
    float up = t + gap;
    P = mix(P, 0.5 * (bladeAt(t - gap, side) + bladeAt(up, up > 0.99 ? 0.0 : side)), morph);
    shade = mix(shade, 0.5 * (pow(t - gap, 0.8) + pow(up, 0.8)), morph);
  }
  P += vec3(wxz.x, gh - 0.02, wxz.y);

  vec3 bn = vec3(-Tv.y, 0.0, Tv.x);
  if (dot(bn, vec3(vh.x, 0.0, vh.y)) > 0.0) bn = -bn;
  N = normalize(vec3(0.0, 1.0, 0.0) + bn * 0.35 + vec3(Tv.x, 0.0, Tv.y) * side * 0.25);

  float r12 = R(seed, 13u);
  vec3 baseF = mix(vec3(0.045, 0.072, 0.014), vec3(0.070, 0.100, 0.018), r12);
  vec3 tipF = mix(vec3(0.135, 0.215, 0.040), vec3(0.255, 0.300, 0.062), r12);
  tipF = mix(tipF, vec3(0.29, 0.25, 0.060), smoothstep(0.62, 1.0, tuft) * 0.6);
  tipF = mix(tipF, vec3(0.085, 0.170, 0.038), smoothstep(0.38, 0.0, tuft) * 0.8);
  vec3 baseD = vec3(0.085, 0.058, 0.016);
  vec3 tipD = vec3(0.44, 0.31, 0.100);
  vec3 bC = mix(baseF, baseD, dry);
  vec3 tC = mix(tipF, tipD, dry);
  vGCol = mix(bC * 1.35, tC, shade) * (0.85 + 0.3 * R(seed, 14u));
  vT = t;
}
`;

const FLOWER_VS = /* glsl */ `
void grassBlade(out vec3 P, out vec3 N) {
  P = vec3(0.0, -9999.0, 0.0);
  N = vec3(0.0, 1.0, 0.0);
  vGCol = vec3(0.0);
  vT = 0.0;
  vFl = vec3(0.0);
  vec2 wxz; float dist; vec2 delta;
  int bi;
  uint seed = cellSeed(wxz, dist, delta, bi);
  // each flower has its own distance to go thin at, and stands at full height until then
  float gone = mix(24.0, ${f(FLOWER.to)}, R(seed, 9u));
  float scale = 1.0 - smoothstep(gone * 0.7, gone, dist);
  if (scale < 0.01) return;
  float flPatch = texture2D(uNoise, wxz * 0.021 + 7.3).g * 0.6 + texture2D(uNoise, wxz * 0.07).b * 0.4;
  float keep = smoothstep(0.56, 0.72, flPatch);
  vec4 sA; vec4 sB;
  float dens = groundMask(wxz, sA, sB);
  keep *= dens * (1.0 - 0.8 * sB.r);
  if (R(seed, 3u) > keep) return;

  float gh = groundH(wxz);
  float h = 0.13 + 0.2 * R(seed, 5u);
  float t = position.y;
  float part = position.z;
  vec2 vh = delta / max(dist, 0.001);
  vec2 perp = vec2(-vh.y, vh.x);
  vec2 off = windOffset(wxz, R(seed, 12u) * 6.2831853) * (h / 0.45) * 0.9;
  vec3 base = vec3(wxz.x + off.x * (part > 0.5 ? 1.0 : t * t), gh - 0.01, wxz.y + off.y * (part > 0.5 ? 1.0 : t * t));
  if (part < 0.5) {
    P = base + vec3(perp.x * position.x * 0.007 * scale, h * t, perp.y * position.x * 0.007 * scale);
    vGCol = mix(vec3(0.03, 0.09, 0.015), vec3(0.08, 0.19, 0.03), t);
  } else {
    float size = mix(0.012, 0.024, R(seed, 6u)) * scale;
    P = base + vec3(0.0, h, 0.0) + vec3(perp.x, 0.0, perp.y) * position.x * size + vec3(0.0, position.y * size, 0.0);
    float pick = R(seed, 7u);
    vec3 c = pick < 0.40 ? vec3(0.52, 0.50, 0.42)
           : pick < 0.68 ? vec3(0.55, 0.38, 0.04)
           : pick < 0.86 ? vec3(0.30, 0.08, 0.17)
           : vec3(0.12, 0.12, 0.34);
    vGCol = c * (0.85 + 0.3 * R(seed, 8u));
  }
  vFl = position;
}
`;

const FRAG_COMMON = /* glsl */ `
varying vec3 vGCol;
varying float vT;
varying vec3 vFl;
uniform vec3 uSunView;
uniform vec3 uSunCol;
`;

/** x = side, y = height along the blade, z = step to the neighbours the point can melt into. */
function bladeGeometry(segs: number) {
  const pos: number[] = [];
  for (let i = 0; i < segs; i++) {
    const t = i / segs;
    const gap = i % 2 ? 1 / segs : 0;
    pos.push(-1, t, gap, 1, t, gap);
  }
  pos.push(0, 1, 0);
  const idx: number[] = [];
  for (let i = 0; i < segs - 1; i++) {
    const a = i * 2;
    idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
  }
  const l = (segs - 1) * 2;
  idx.push(l, l + 1, segs * 2);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

function flowerGeometry() {
  const g = new THREE.BufferGeometry();
  g.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(
      [
        -1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0, -1, -1, 1, 1, -1, 1, -1, 1, 1, 1,
        1, 1,
      ],
      3,
    ),
  );
  g.setIndex([0, 1, 2, 2, 1, 3, 4, 5, 6, 6, 5, 7]);
  return g;
}

/** Which cells can carry grass at all, and the height of the ground there. */
function surveyCells(ground: GroundData) {
  const n = (MAP_HALF * 2) / CELL;
  const grows = new Uint8Array(n * n);
  const height = new Float32Array(n * n);
  const S = ground.splatA.image.width;
  const A = ground.splatA.image.data as Uint8Array;
  const B = ground.splatB.image.data as Uint8Array;
  const smooth = (a: number, b: number, v: number) => {
    const t = Math.min(1, Math.max(0, (v / 255 - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  // same mask as groundMask() in the shader
  const mask = (o: number) =>
    (1 - smooth(0.12, 0.55, A[o])) *
    (1 - smooth(0.2, 0.65, A[o + 1])) *
    (1 - 0.97 * smooth(0.08, 0.5, A[o + 3])) *
    (1 - (0.75 * A[o + 2]) / 255) *
    (1 - (0.15 * B[o]) / 255);
  const texels = S / n;
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const x0 = Math.max(0, Math.floor(i * texels) - 1);
      const x1 = Math.min(S - 1, Math.ceil((i + 1) * texels) + 1);
      const y0 = Math.max(0, Math.floor(j * texels) - 1);
      const y1 = Math.min(S - 1, Math.ceil((j + 1) * texels) + 1);
      let best = 0;
      for (let y = y0; y <= y1 && best < 0.02; y++)
        for (let x = x0; x <= x1 && best < 0.02; x++)
          best = Math.max(best, mask((y * S + x) * 4));
      const k = j * n + i;
      grows[k] = best >= 0.02 ? 1 : 0;
      height[k] = ground.heightAt(
        (i + 0.5) * CELL - MAP_HALF,
        (j + 0.5) * CELL - MAP_HALF,
      );
    }
  return { n, grows, height };
}

export async function createGrass(ctx: GameContext): Promise<System> {
  const ground = getGround();
  const density = Math.max(0.1, ctx.quality.grassDensity);

  const shared = {
    uTime: { value: 0 },
    uCam: { value: new THREE.Vector3() },
    uHeight: { value: ground.heightTex },
    uSplatA: { value: ground.splatA },
    uSplatB: { value: ground.splatB },
    uNoise: { value: ground.noiseTex },
    uSunView: { value: new THREE.Vector3(0, 1, 0) },
    uSunCol: { value: new THREE.Vector3(0, 0, 0) },
  };

  const makeMaterial = (
    vs: string,
    own: Record<string, THREE.IUniform>,
    flower: boolean,
  ) => {
    const m = new THREE.MeshPhysicalMaterial({
      specularIntensity: 0.15,
      color: 0xffffff,
      roughness: 0.95,
      metalness: 0,
      side: THREE.DoubleSide,
    });
    m.customProgramCacheKey = () =>
      flower ? "village-flowers" : "village-grass";
    m.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, shared, own);
      if (
        !chunksPresent(
          shader,
          [
            "#include <common>",
            "#include <beginnormal_vertex>",
            "#include <begin_vertex>",
          ],
          [
            "#include <common>",
            "#include <color_fragment>",
            "#include <normal_fragment_begin>",
            "#include <opaque_fragment>",
          ],
        )
      )
        return;
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\n" + COMMON_VS + vs)
        .replace(
          "#include <beginnormal_vertex>",
          "vec3 gPos; vec3 gNrm; grassBlade(gPos, gNrm);\nvec3 objectNormal = gNrm;",
        )
        .replace("#include <begin_vertex>", "vec3 transformed = gPos;");
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", "#include <common>\n" + FRAG_COMMON)
        .replace(
          "#include <color_fragment>",
          flower
            ? `float rr = length(vFl.xy);
               if (vFl.z > 0.5 && rr > 1.0) discard;
               vec3 fc = vGCol;
               if (vFl.z > 0.5 && rr < 0.28) fc = vec3(0.4, 0.28, 0.02);
               diffuseColor.rgb *= fc;`
            : "diffuseColor.rgb *= vGCol;",
        )
        .replace(
          "#include <normal_fragment_begin>",
          "float faceDirection = 1.0;\nvec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;",
        )
        .replace(
          "#include <opaque_fragment>",
          `{
            vec3 Vv = normalize(vViewPosition);
            float back = pow(clamp(dot(normalize(uSunView), -Vv), 0.0, 1.0), 4.0);
            outgoingLight += vGCol * uSunCol * back * (0.2 + 0.8 * vT) * 0.9;
          }
          #include <opaque_fragment>`,
        );
    };
    return m;
  };

  const group = new THREE.Group();
  group.name = "grass";
  const meshes: THREE.Mesh[] = [];
  const bases: THREE.BufferGeometry[] = [];
  const layers: {
    from: number;
    to: number;
    per: number;
    geo: THREE.InstancedBufferGeometry;
    mesh: THREE.Mesh;
    cells: THREE.InstancedBufferAttribute;
    count: number;
  }[] = [];

  const addLayer = (
    geo: THREE.BufferGeometry,
    from: number,
    to: number,
    per: number,
    own: Record<string, THREE.IUniform>,
    flower: boolean,
  ) => {
    bases.push(geo);
    const room = Math.ceil(
      (Math.PI * ((to + CELL * 2) ** 2 - Math.max(0, from - CELL * 2) ** 2)) /
        (CELL * CELL),
    );
    const cells = new THREE.InstancedBufferAttribute(
      new Float32Array(room * 2),
      2,
      false,
      per,
    );
    cells.setUsage(THREE.DynamicDrawUsage);
    const ig = new THREE.InstancedBufferGeometry();
    ig.index = geo.index;
    ig.setAttribute("position", geo.getAttribute("position"));
    // a (dummy) normal attribute keeps three from defining FLAT_SHADED, which drops vNormal
    ig.setAttribute(
      "normal",
      new THREE.Float32BufferAttribute(
        new Float32Array(geo.getAttribute("position").count * 3),
        3,
      ),
    );
    ig.setAttribute("aCell", cells);
    ig.instanceCount = 0;
    const mat = makeMaterial(
      flower ? FLOWER_VS : BLADE_VS,
      { uPer: { value: per }, ...own },
      flower,
    );
    const mesh = new THREE.Mesh(ig, mat);
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    mesh.matrixAutoUpdate = false;
    // nearest first and before the ground, whose costlier shading it hides
    mesh.renderOrder = -0.9 + 0.1 * layers.length;
    group.add(mesh);
    meshes.push(mesh);
    layers.push({ from, to, per, geo: ig, mesh, cells, count: 0 });
  };

  const slack = CELL_R + REPACK_MOVE;
  BANDS.forEach(({ to, segs }, i) => {
    const from = i ? BANDS[i - 1].to : 0;
    const next = BANDS[i + 1]?.segs ?? segs;
    const most = standing(from - slack);
    addLayer(
      bladeGeometry(segs),
      from,
      to,
      Math.max(1, Math.ceil(most * density * CELL * CELL)),
      {
        uDensity: { value: density },
        uMorph: {
          value:
            next < segs
              ? new THREE.Vector2(Math.max(to * 0.65, from + slack), to - slack)
              : new THREE.Vector2(1e5, 2e5),
        },
        uWidthMul: {
          value: new THREE.Vector2(
            BLADE_AREA[4] / BLADE_AREA[segs],
            BLADE_AREA[4] / BLADE_AREA[next],
          ),
        },
      },
      false,
    );
  });
  addLayer(
    flowerGeometry(),
    0,
    FLOWER.to,
    Math.max(1, Math.round(FLOWER.per * Math.min(1.5, density))),
    {},
    true,
  );
  ctx.scene.add(group);

  const sunV = new THREE.Vector3();
  const smooth = (a: number, b: number, x: number) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };

  const { n: side, grows, height } = surveyCells(ground);
  const planes = new Float32Array(16);
  const frustum = new THREE.Frustum();
  const viewProj = new THREE.Matrix4();
  const at = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const packed = {
    at: new THREE.Vector3(1e9, 0, 0),
    dir: dir.clone(),
    zoom: 0,
  };

  /** Sort the cells in view into the bands. Runs whenever the camera has moved or turned a little. */
  const pack = (cam: THREE.PerspectiveCamera) => {
    viewProj.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    frustum.setFromProjectionMatrix(viewProj);
    for (let i = 0; i < 4; i++) {
      const p = frustum.planes[i];
      planes.set([p.normal.x, p.normal.y, p.normal.z, p.constant], i * 4);
    }
    for (const l of layers) l.count = 0;
    const far = REACH[1];
    const half = side / 2;
    const i0 = Math.max(0, Math.floor((at.x - far) / CELL) + half);
    const i1 = Math.min(side - 1, Math.floor((at.x + far) / CELL) + half);
    const j0 = Math.max(0, Math.floor((at.z - far) / CELL) + half);
    const j1 = Math.min(side - 1, Math.floor((at.z + far) / CELL) + half);
    const flowers = layers[BANDS.length];
    for (let j = j0; j <= j1; j++) {
      const z = (j - half + 0.5) * CELL;
      cell: for (let i = i0; i <= i1; i++) {
        const k = j * side + i;
        if (!grows[k]) continue;
        const x = (i - half + 0.5) * CELL;
        const d = Math.hypot(x - at.x, z - at.z);
        if (d >= far) continue;
        const y = height[k] + 0.2;
        const r = -(slack + d * REPACK_ANGLE);
        for (let p = 0; p < 16; p += 4)
          if (
            planes[p] * x +
              planes[p + 1] * y +
              planes[p + 2] * z +
              planes[p + 3] <
            r
          )
            continue cell;
        let b = 0;
        while (d >= BANDS[b].to) b++;
        const l = layers[b];
        const a = l.cells.array;
        a[l.count * 2] = i - half;
        a[l.count * 2 + 1] = j - half;
        l.count++;
        if (d < FLOWER.to) {
          const fa = flowers.cells.array;
          fa[flowers.count * 2] = i - half;
          fa[flowers.count * 2 + 1] = j - half;
          flowers.count++;
        }
      }
    }
    for (const l of layers) {
      l.geo.instanceCount = l.count * l.per;
      l.mesh.visible = l.count > 0;
      l.cells.clearUpdateRanges();
      l.cells.addUpdateRange(0, l.count * 2);
      l.cells.needsUpdate = l.count > 0;
    }
  };

  // After every system has moved and before anything is drawn: the camera is final here, so the
  // first picture after a quick turn already has its grass.
  const beforeRender = () => {
    const cam = ctx.camera;
    cam.updateWorldMatrix(true, false);
    at.setFromMatrixPosition(cam.matrixWorld);
    cam.getWorldDirection(dir);
    shared.uCam.value.copy(at);
    const zoom = cam.projectionMatrix.elements[0];
    if (
      at.distanceTo(packed.at) > REPACK_MOVE ||
      dir.dot(packed.dir) < Math.cos(REPACK_ANGLE) ||
      zoom !== packed.zoom
    ) {
      packed.at.copy(at);
      packed.dir.copy(dir);
      packed.zoom = zoom;
      pack(cam);
    }
    if (ctx.time) {
      sunV.copy(ctx.time.sunDir).transformDirection(cam.matrixWorldInverse);
      shared.uSunView.value.copy(sunV);
    }
  };
  ctx.beforeRender.unshift(beforeRender);

  return {
    update(_dt, time) {
      shared.uTime.value = time;
      const t = ctx.time;
      if (t) {
        const amt = smooth(-0.03, 0.3, t.sunDir.y) * (1 - t.nightFactor);
        shared.uSunCol.value.set(1.0, 0.82, 0.55).multiplyScalar(amt);
      }
    },
    dispose() {
      group.removeFromParent();
      const i = ctx.beforeRender.indexOf(beforeRender);
      if (i >= 0) ctx.beforeRender.splice(i, 1);
      for (const m of meshes) {
        m.geometry.dispose();
        (m.material as THREE.Material).dispose();
      }
      for (const g of bases) g.dispose();
    },
  };
}
