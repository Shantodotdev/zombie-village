import * as THREE from "three";
import type { GameContext, System } from "../core/types";
import { MAP_HALF } from "./layout";
import { getGround } from "./ground/ground";
import { GROUND_GLSL, WIND_GLSL, chunksPresent } from "./ground/glsl";

/**
 * GPU-driven grass. No CPU placement: every blade is an instance whose position, size, colour and
 * wind sway are derived in the vertex shader from a hash of its world-snapped grid cell, so the
 * field is stable while the camera moves and there are no chunk rebuild hitches.
 * Ground height comes from the terrain height texture, masks (paths, pond, field, forest) from the splat maps.
 *
 * Three blade LODs (near/mid/far) fade into each other by shrinking blades (no hard ring),
 * plus sparse wildflowers. Tuning knobs: LODS (densities / radii) and the colour constants in BLADE_VS.
 */

interface Lod {
  cell: number; // metres per cell
  n: number; // cells per side
  per: number; // blades per cell at grassDensity 1
  ring: [number, number, number, number]; // fade-in start/end, fade-out start/end (metres)
  width: number; // width multiplier
  segs: number; // blade segments
}
const LODS: Lod[] = [
  { cell: 1.0, n: 44, per: 120, ring: [-10, -5, 15, 21], width: 1, segs: 4 },
  { cell: 1.5, n: 76, per: 70, ring: [13, 21, 44, 54], width: 1.6, segs: 2 },
  { cell: 2.2, n: 94, per: 40, ring: [46, 56, 76, 102], width: 3.2, segs: 1 },
];
/** Camera turn (rad) / step (m) tolerated before the visible grass cells are repacked. */
const REPACK_ANGLE = 0.06;
const REPACK_MOVE = 0.4;
const FLOWER = { cell: 1.6, n: 46, per: 5 };

const COMMON_VS = /* glsl */ `
uniform vec3 uCam;
uniform vec2 uFwdH;
uniform float uCullCos;
uniform sampler2D uSplatA;
uniform sampler2D uSplatB;
uniform sampler2D uCells; // rg = visible cell coordinates, packed by the CPU each frame
uniform float uCell;
uniform int uGridN;
uniform int uPer;
uniform vec4 uRing;
uniform float uWidthMul;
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
uint cellSeed(out vec2 wxz, out float dist, out vec2 delta) {
  int id = gl_InstanceID;
  int cell = id / uPer;
  int bi = id - cell * uPer;
  ivec2 c = ivec2(texelFetch(uCells, ivec2(cell % uGridN, cell / uGridN), 0).rg);
  uint seed = pcg(uint(c.x + 100000) * 73856093u ^ uint(c.y + 100000) * 19349663u ^ uint(bi) * 83492791u);
  wxz = (vec2(c) + vec2(R(seed, 1u), R(seed, 2u))) * uCell;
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

const BLADE_VS = /* glsl */ `
void grassBlade(out vec3 P, out vec3 N) {
  P = vec3(0.0, -9999.0, 0.0);
  N = vec3(0.0, 1.0, 0.0);
  vGCol = vec3(0.0);
  vT = 0.0;
  vFl = vec3(0.0);
  vec2 wxz; float dist; vec2 delta;
  uint seed = cellSeed(wxz, dist, delta);
  if (dist > 4.0 && dot(delta / dist, uFwdH) < uCullCos) return;
  float wRing = smoothstep(uRing.x, uRing.y, dist) * (1.0 - smoothstep(uRing.z, uRing.w, dist));
  float scale = clamp((wRing - R(seed, 3u) * 0.6) / 0.4, 0.0, 1.0);
  if (scale < 0.002) return;
  vec4 sA; vec4 sB;
  float dens = groundMask(wxz, sA, sB);
  scale *= smoothstep(R(seed, 4u), R(seed, 4u) + 0.12, dens * 1.12);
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
  float width = mix(0.015, 0.03, R(seed, 9u)) * uWidthMul * scale;
  float wt = width * (1.0 - 0.7 * t);

  float la = R(seed, 10u) * 6.2831853;
  vec2 off = vec2(cos(la), sin(la)) * (0.12 + 0.35 * R(seed, 11u)) * h * t * t;
  off += windOffset(wxz, R(seed, 12u) * 6.2831853) * (h / 0.45) * t * t;
  float y = h * t - 0.5 * dot(off, off) / max(h, 0.05);

  P = vec3(wxz.x + Tv.x * side * wt * 0.5 + off.x, gh - 0.02 + y, wxz.y + Tv.y * side * wt * 0.5 + off.y);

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
  vGCol = mix(bC * 1.35, tC, pow(t, 0.8)) * (0.85 + 0.3 * R(seed, 14u));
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
  uint seed = cellSeed(wxz, dist, delta);
  if (dist > 3.0 && dot(delta / dist, uFwdH) < uCullCos) return;
  float scale = 1.0 - smoothstep(26.0, 38.0, dist);
  if (scale < 0.01) return;
  float flPatch = texture2D(uNoise, wxz * 0.021 + 7.3).g * 0.6 + texture2D(uNoise, wxz * 0.07).b * 0.4;
  float keep = smoothstep(0.56, 0.72, flPatch);
  vec4 sA; vec4 sB;
  float dens = groundMask(wxz, sA, sB);
  keep *= dens * (1.0 - 0.8 * sB.r);
  if (R(seed, 3u) > keep) return;

  float gh = groundH(wxz);
  float h = (0.13 + 0.2 * R(seed, 5u)) * scale;
  float t = position.y;
  float part = position.z;
  vec2 vh = delta / max(dist, 0.001);
  vec2 perp = vec2(-vh.y, vh.x);
  vec2 off = windOffset(wxz, R(seed, 12u) * 6.2831853) * (h / 0.45) * 0.9;
  vec3 base = vec3(wxz.x + off.x * (part > 0.5 ? 1.0 : t * t), gh - 0.01, wxz.y + off.y * (part > 0.5 ? 1.0 : t * t));
  if (part < 0.5) {
    P = base + vec3(perp.x * position.x * 0.007, h * t, perp.y * position.x * 0.007);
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

function bladeGeometry(segs: number) {
  const pos: number[] = [];
  for (let i = 0; i < segs; i++) {
    const t = i / segs;
    pos.push(-1, t, 0, 1, t, 0);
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

export async function createGrass(ctx: GameContext): Promise<System> {
  const ground = getGround();
  const density = Math.max(0.1, ctx.quality.grassDensity);

  const shared = {
    uTime: { value: 0 },
    uCam: { value: new THREE.Vector3() },
    uFwdH: { value: new THREE.Vector2(0, -1) },
    uCullCos: { value: -2 },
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
    cell: number;
    n: number;
    per: number;
    r0: number;
    r1: number;
    geo: THREE.InstancedBufferGeometry;
    mesh: THREE.Mesh;
    data: Float32Array;
    tex: THREE.DataTexture;
  }[] = [];

  const addLayer = (
    geo: THREE.BufferGeometry,
    cell: number,
    n: number,
    per: number,
    ring: [number, number, number, number],
    width: number,
    vs: string,
    flower: boolean,
    range: number,
  ) => {
    const data = new Float32Array(n * n * 2);
    const tex = new THREE.DataTexture(
      data,
      n,
      n,
      THREE.RGFormat,
      THREE.FloatType,
    );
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
    ig.instanceCount = n * n * per;
    const mat = makeMaterial(
      vs,
      {
        uCells: { value: tex },
        uCell: { value: cell },
        uGridN: { value: n },
        uPer: { value: per },
        uRing: { value: new THREE.Vector4(...ring) },
        uWidthMul: { value: width },
      },
      flower,
    );
    const mesh = new THREE.Mesh(ig, mat);
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
    meshes.push(mesh);
    layers.push({
      cell,
      n,
      per,
      r0: ring[0],
      r1: range,
      geo: ig,
      mesh,
      data,
      tex,
    });
  };

  for (const lod of LODS) {
    const geo = bladeGeometry(lod.segs);
    bases.push(geo);
    const per = Math.max(1, Math.round(lod.per * density));
    addLayer(
      geo,
      lod.cell,
      lod.n,
      per,
      lod.ring,
      lod.width,
      BLADE_VS,
      false,
      lod.ring[3],
    );
  }
  const fGeo = flowerGeometry();
  bases.push(fGeo);
  addLayer(
    fGeo,
    FLOWER.cell,
    FLOWER.n,
    Math.max(1, Math.round(FLOWER.per * Math.min(1.5, density))),
    [-10, -5, 1e4, 1e5],
    1,
    FLOWER_VS,
    true,
    38,
  );
  ctx.scene.add(group);

  const fwd = new THREE.Vector3();
  const sunV = new THREE.Vector3();
  const smooth = (a: number, b: number, x: number) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };

  const packed = { x: 1e9, z: 1e9, fx: 0, fz: 0, a: 0 };
  /** Write the visible cells of one layer into its lookup texture. */
  const packLayer = (
    l: (typeof layers)[number],
    camX: number,
    camZ: number,
    fx: number,
    fz: number,
    cullA: number,
  ) => {
    const { cell, n, data } = l;
    const bx = Math.floor(camX / cell) - (n >> 1);
    const bz = Math.floor(camZ / cell) - (n >> 1);
    const rad = cell * 0.71 + 0.5 + REPACK_MOVE;
    const near = Math.max(0, l.r0 - rad) ** 2;
    const far = (l.r1 + rad) ** 2;
    let k = 0;
    for (let j = 0; j < n; j++) {
      const dz = (bz + j + 0.5) * cell - camZ;
      for (let i = 0; i < n; i++) {
        const dx = (bx + i + 0.5) * cell - camX;
        const d2 = dx * dx + dz * dz;
        if (d2 < near || d2 > far) continue;
        if (d2 > (4 + rad) ** 2) {
          const d = Math.sqrt(d2);
          const lim = cullA + rad / d;
          if (lim < Math.PI && (dx * fx + dz * fz) / d < Math.cos(lim))
            continue;
        }
        data[k++] = bx + i;
        data[k++] = bz + j;
      }
    }
    l.geo.instanceCount = (k / 2) * l.per;
    l.mesh.visible = k > 0;
    l.tex.needsUpdate = true;
  };

  return {
    update(_dt, time) {
      const cam = ctx.camera;
      shared.uTime.value = time;
      shared.uCam.value.copy(cam.position);
      cam.getWorldDirection(fwd);
      const hl = Math.hypot(fwd.x, fwd.z);
      if (hl > 1e-3) shared.uFwdH.value.set(fwd.x / hl, fwd.z / hl);
      const pitch = Math.asin(THREE.MathUtils.clamp(fwd.y, -1, 1));
      if (Math.abs(pitch) > 0.85) shared.uCullCos.value = -2;
      else {
        const halfH = Math.atan(
          Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2) * cam.aspect,
        );
        shared.uCullCos.value = Math.cos(
          Math.min(halfH + 0.5 + Math.abs(pitch) * 0.5, 3.1),
        );
      }
      // pack the cells that are inside the ring and in front of the camera
      const cullA =
        shared.uCullCos.value <= -1
          ? 9
          : Math.acos(shared.uCullCos.value) + REPACK_ANGLE;
      const fx = shared.uFwdH.value.x;
      const fz = shared.uFwdH.value.y;
      const cx = cam.position.x;
      const cz = cam.position.z;
      // the cone and rings carry a margin, so only repack after a real turn or step
      if (
        Math.hypot(cx - packed.x, cz - packed.z) > REPACK_MOVE ||
        fx * packed.fx + fz * packed.fz < Math.cos(REPACK_ANGLE) ||
        Math.abs(cullA - packed.a) > 0.02
      ) {
        Object.assign(packed, { x: cx, z: cz, fx, fz, a: cullA });
        for (const l of layers) packLayer(l, cx, cz, fx, fz, cullA);
      }
      const t = ctx.time;
      if (t) {
        const amt = smooth(-0.03, 0.3, t.sunDir.y) * (1 - t.nightFactor);
        shared.uSunCol.value.set(1.0, 0.82, 0.55).multiplyScalar(amt);
        sunV.copy(t.sunDir).transformDirection(cam.matrixWorldInverse);
        shared.uSunView.value.copy(sunV);
      }
    },
    dispose() {
      group.removeFromParent();
      for (const m of meshes) {
        m.geometry.dispose();
        (m.material as THREE.Material).dispose();
      }
      for (const g of bases) g.dispose();
    },
  };
}
