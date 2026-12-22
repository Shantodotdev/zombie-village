import * as THREE from "three";
import type { GameContext } from "../../core/types";
import { ARROW_LEN, type ArrowModel } from "./arrow-model";

/**
 * Draws every arrow in the world: one instanced mesh for the near ones, one for the rest, the marks
 * they leave with their shadow, the streaks of those in flight and the puffs where they strike.
 *
 * A shaft is a centimetre thick, less than a pixel from ten metres on. So that an arrow is still
 * seen where it struck, the vertex shader never lets it get thinner than about two pixels,
 * spreads the feathers a little with distance and swaps the texture for plain colours.
 */
export const MAX_ARROWS = 80;
const CAP = MAX_ARROWS + 4;
const LOD_NEAR = 6.5;
const TRAILS = 8;
const PUFFS = 72;

export type MarkKind = "wood" | "plaster" | "earth";
const CELL: Record<MarkKind, number> = { wood: 0, plaster: 1, earth: 2 };

/** What the drawing needs to know about one arrow. */
export interface ArrowLook {
  /** Not in the scene unless it hangs from a bone; carries the pose. */
  node: THREE.Object3D;
  /** Bend of the shaft at the nock across its own x and y, and the bow of a flying shaft (m). */
  bendX: number;
  bendY: number;
  flex: number;
  /** 0..1: near enough to be picked up. */
  glint: number;
  mark: ArrowMark | null;
}

export interface ArrowMark {
  /** Pose relative to the arrow: x, y in the surface, z out of it. */
  local: THREE.Matrix4;
  /** End of the arrow in the frame of the mark. */
  tail: THREE.Vector3;
  cell: number;
  size: number;
  /** How far the shadow may run over this surface (m); 0 = none. */
  reach: number;
}

export interface Trail {
  from: THREE.Vector3;
  to: THREE.Vector3;
  strength: number;
  fire: boolean;
}

export interface ArrowView {
  /** Mark for an arrow that has just stuck; `normal` points out of the surface. */
  makeMark(
    node: THREE.Object3D,
    kind: MarkKind,
    point: THREE.Vector3,
    normal: THREE.Vector3,
    size: number,
    reach: number,
    /** The grain runs across, as in a rail. */
    across: boolean,
  ): ArrowMark;
  puff(
    at: THREE.Vector3,
    normal: THREE.Vector3,
    color: number,
    count: number,
    size: number,
  ): void;
  readonly trails: Trail[];
  update(dt: number, time: number): void;
  /** Called right before the frame is drawn, when every bone is where it will be seen. */
  draw(list: readonly ArrowLook[]): void;
  dispose(): void;
}

const VERT_PARS = /* glsl */ `
attribute vec4 aFar;
attribute vec4 aFx;
uniform vec2 uPix;
varying vec4 vFar;
varying float vDist;
varying vec2 vRun;
`;

const VERT = /* glsl */ `
#include <begin_vertex>
{
  vFar = aFar;
  vec4 mid = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, ${(ARROW_LEN * 0.6).toFixed(3)}, 1.0);
  vDist = length(mid.xyz);
  float s = transformed.z / ${ARROW_LEN.toFixed(3)};
  vRun = vec2(s, aFx.w);
  float far = smoothstep(3.0, 22.0, vDist);
  float r = length(transformed.xy);
  vec2 dir = transformed.xy / max(r, 1e-5);
  float R = 0.0047;
  // half the least width: never under two pixels on screen
  float least = max(R, 0.5 * uPix.y * uPix.x * vDist);
  float wood = min(r, R) * least / R;
  float over = max(r - R, 0.0);
  float feather = step(0.75, aFar.w);
  r = wood + over * mix(1.0 + 0.8 * far, 1.0 + 2.0 * far, feather);
  transformed.xy = dir * r;
  transformed.z *= 1.0 + 0.4 * far;
  // the head is held fast and the tail swings; in flight the middle bows against both ends
  float t = clamp((s - 0.08) / 0.92, 0.0, 1.0);
  transformed.xy += aFx.xy * t * t;
  float c = s - 0.5;
  transformed.x += aFx.z * (1.0 - 8.0 * c * c);
}`;

const FRAG_PARS = /* glsl */ `
varying vec4 vFar;
varying float vDist;
varying vec2 vRun;
uniform vec3 uSheen;
uniform float uClock;
`;

const FRAG_MAP = /* glsl */ `
#include <map_fragment>
float farK = smoothstep(2.6, 6.2, vDist);
diffuseColor.rgb = mix(diffuseColor.rgb, vFar.rgb, farK);
// mips thin the feathers out: from afar they are whole
diffuseColor.a = mix(diffuseColor.a, 1.0, smoothstep(1.4, 3.0, vDist));
float isFeather = step(0.75, vFar.a);
float isIron = step(0.25, vFar.a) - isFeather;
`;

const FRAG_EMIT = /* glsl */ `
#include <emissivemap_fragment>
{
  vec3 v = normalize(vViewPosition);
  float rim = 1.0 - abs(dot(normal, v));
  // light through the vanes by day, the moon caught on their edges by night
  float lit = isFeather * (uSheen.x + uSheen.y * rim * rim) + (1.0 - isFeather) * uSheen.z;
  totalEmissiveRadiance += diffuseColor.rgb * lit;
  // a glint runs up an arrow that can be picked up
  float run = fract(uClock * 0.45) * 2.6 - 0.4;
  float band = (vRun.x - run) / 0.09;
  totalEmissiveRadiance += (0.25 + diffuseColor.rgb) * exp(-band * band) * vRun.y;
}`;

export function createArrowView(
  ctx: GameContext,
  model: ArrowModel,
): ArrowView {
  const scene = ctx.scene;
  const uPix = { value: new THREE.Vector2(0.002, 1.9) };
  const uSheen = { value: new THREE.Vector3() };
  const uClock = { value: 0 };

  // ------------------------------------------------------------- arrows
  const mat = model.material.clone();
  mat.alphaTest = 0.45;
  mat.transparent = false;
  mat.side = THREE.DoubleSide;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uPix, uSheen, uClock });
    sh.vertexShader =
      VERT_PARS + sh.vertexShader.replace("#include <begin_vertex>", VERT);
    sh.fragmentShader =
      FRAG_PARS +
      sh.fragmentShader
        .replace("#include <map_fragment>", FRAG_MAP)
        .replace(
          "#include <roughnessmap_fragment>",
          "#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, mix(0.6, 0.38, isIron), farK);",
        )
        .replace(
          "#include <metalnessmap_fragment>",
          "#include <metalnessmap_fragment>\nmetalnessFactor = mix(metalnessFactor, isIron * 0.8, farK);",
        )
        .replace("#include <emissivemap_fragment>", FRAG_EMIT);
  };
  mat.customProgramCacheKey = () => "world-arrow";

  const make = (src: THREE.BufferGeometry, name: string) => {
    // the vertices are shared with the arrow on the string; only the instances are ours
    const geo = new THREE.BufferGeometry();
    geo.setIndex(src.index);
    for (const [k, a] of Object.entries(src.attributes)) geo.setAttribute(k, a);
    const fx = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 4), 4);
    fx.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute("aFx", fx);
    const im = new THREE.InstancedMesh(geo, mat, CAP);
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // "litter": left out of the water mirror
    im.name = "litter_" + name;
    im.frustumCulled = false;
    im.castShadow = false; // a shadow texel is 7 cm; the marks draw a finer one
    im.receiveShadow = true;
    im.count = 0;
    im.visible = false;
    scene.add(im);
    return { im, fx, n: 0 };
  };
  const near = make(model.near, "arrows");
  const far = make(model.far, "arrows_far");

  // -------------------------------------------------- marks and shadows
  const markGeo = new THREE.BufferGeometry();
  {
    const p: number[] = [];
    const part: number[] = [];
    for (let k = 0; k < 3; k++)
      for (const [x, y] of [
        [-1, k ? 0 : -1],
        [1, k ? 0 : -1],
        [1, 1],
        [-1, 1],
      ]) {
        p.push(x!, y!, 0);
        part.push(k);
      }
    markGeo.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
    markGeo.setAttribute(
      "normal",
      new THREE.Float32BufferAttribute(
        p.map((_, i) => (i % 3 === 2 ? 1 : 0)),
        3,
      ),
    );
    markGeo.setAttribute("aPart", new THREE.Float32BufferAttribute(part, 1));
    markGeo.setIndex(
      [2, 1, 0].flatMap((k) => [0, 1, 2, 0, 2, 3].map((i) => i + k * 4)),
    );
  }
  const markTail = new THREE.InstancedBufferAttribute(
    new Float32Array(CAP * 4),
    4,
  ).setUsage(THREE.DynamicDrawUsage);
  const markSpec = new THREE.InstancedBufferAttribute(
    new Float32Array(CAP * 2),
    2,
  ).setUsage(THREE.DynamicDrawUsage);
  markGeo.setAttribute("aTail", markTail);
  markGeo.setAttribute("aSpec", markSpec);
  const uLight = { value: new THREE.Vector3(0, 1, 0) };
  const uMark = { value: model.mark };
  const markMat = new THREE.MeshLambertMaterial({
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -4,
  });
  markMat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uLight, uMark, uPix });
    sh.vertexShader =
      /* glsl */ `
      attribute float aPart;
      attribute vec4 aTail;
      attribute vec2 aSpec;
      uniform vec3 uLight;
      uniform vec2 uPix;
      varying vec4 vMark;
      varying float vPart;
      varying vec2 vShade;
      ` +
      sh.vertexShader.replace(
        "#include <begin_vertex>",
        /* glsl */ `
        vec3 transformed;
        vPart = aPart;
        if (aPart < 0.5) {
          transformed = vec3(position.xy * aSpec.y, 0.0015);
          vMark = vec4((position.xy * 0.5 + 0.5) * vec2(1.0 / 3.0, 1.0) + vec2(aSpec.x / 3.0, 0.0), 0.0, 0.0);
          vShade = vec2(0.0);
        } else {
          // the shadow of a straight shaft on a plane is a straight line from where it went in
          // (part 2: the soft one under the open sky, there in shade and at night too)
          vec3 up = aPart > 1.5 ? instanceMatrix[2].xyz * 0.9 + vec3(0.0, 0.8, 0.0) : uLight;
          vec3 l = transpose(mat3(instanceMatrix)) * normalize(up);
          float nl = max(l.z, 0.04);
          vec2 run = aTail.xy - l.xy * aTail.z / nl;
          float full = max(length(run), 0.02);
          vec2 d = run / full;
          float len = min(full, aTail.w);
          float hw = 0.055;
          transformed = vec3(d * (len + 0.01) * position.y + vec2(d.y, -d.x) * position.x * hw, 0.001);
          vMark = vec4(position.x * hw, position.y * (len + 0.01), full, len);
          float dist = length((viewMatrix * instanceMatrix[3]).xyz);
          vShade = vec2(smoothstep(0.03, 0.2, l.z) * step(0.05, aTail.w), uPix.x * dist);
        }`,
      );
    sh.fragmentShader =
      /* glsl */ `
      uniform sampler2D uMark;
      varying vec4 vMark;
      varying float vPart;
      varying vec2 vShade;
      ` +
      sh.fragmentShader
        .replace(
          "#include <map_fragment>",
          /* glsl */ `
          if (vPart < 0.5) diffuseColor *= texture2D(uMark, vMark.xy);
          else {
            float s = vMark.y / vMark.z;
            float sky = step(1.5, vPart);
            float blur = 0.0025 + (0.010 + 0.022 * sky) * s + 0.6 * vShade.y;
            float shaft = 0.0052;
            float x = abs(vMark.x);
            // feathers: a long rise and a short cut
            float f = smoothstep(0.76, 0.93, s) * (1.0 - smoothstep(0.945, 0.975, s));
            float w = shaft + 0.021 * f;
            float a = 1.0 - smoothstep(w - blur, w + blur, x);
            a *= mix(1.0, 0.75, f);
            a *= smoothstep(0.0, 0.01, vMark.y) * (1.0 - smoothstep(0.985, 1.01, s));
            // cut short on a round trunk: let it run out softly
            a *= 1.0 - smoothstep(vMark.w * 0.8, vMark.w, vMark.y) * step(vMark.w + 0.002, vMark.z);
            diffuseColor.a = a * vShade.x;
          }`,
        )
        .replace(
          "#include <opaque_fragment>",
          /* glsl */ `
          if (vPart > 0.5) {
            // darkens by the share of the light that comes from the sun or the moon
            float direct = dot(reflectedLight.directDiffuse, vec3(1.0));
            float all = direct + dot(reflectedLight.indirectDiffuse, vec3(1.0));
            diffuseColor.a *= vPart > 1.5 ? 0.5 : 0.92 * direct / max(all, 1e-4);
            outgoingLight = vec3(0.0);
          }
          #include <opaque_fragment>`,
        );
  };
  markMat.customProgramCacheKey = () => "arrow-mark";
  const marks = new THREE.InstancedMesh(markGeo, markMat, CAP);
  marks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  marks.name = "litter_arrow_marks";
  marks.frustumCulled = false;
  marks.receiveShadow = true;
  marks.renderOrder = 2;
  marks.count = 0;
  marks.visible = false;
  if (model.mark) scene.add(marks);

  // ------------------------------------------------------------- trails
  const tFrom = new THREE.InstancedBufferAttribute(
    new Float32Array(TRAILS * 4),
    4,
  ).setUsage(THREE.DynamicDrawUsage);
  const tTo = new THREE.InstancedBufferAttribute(
    new Float32Array(TRAILS * 4),
    4,
  ).setUsage(THREE.DynamicDrawUsage);
  const trailInst = new THREE.InstancedBufferGeometry();
  trailInst.setAttribute(
    "position",
    new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3),
  );
  trailInst.setIndex([0, 1, 2, 0, 2, 3]);
  trailInst.setAttribute("aFrom", tFrom);
  trailInst.setAttribute("aTo", tTo);
  trailInst.instanceCount = 0;
  const uAir = { value: 1 };
  const trailMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: { uPix, uAir },
    vertexShader: /* glsl */ `
      attribute vec4 aFrom; // xyz, strength
      attribute vec4 aTo;   // xyz, 1 = burning
      uniform vec2 uPix;
      varying vec3 vT;
      varying float vA;
      void main() {
        vec3 w = mix(aFrom.xyz, aTo.xyz, position.y);
        vec4 mv = viewMatrix * vec4(w, 1.0);
        vec3 d = (viewMatrix * vec4(aTo.xyz - aFrom.xyz, 0.0)).xyz;
        vec2 side = normalize(vec2(-d.y, d.x) + 1e-6);
        float dist = max(0.3, -mv.z);
        float hw = max(0.007 * (0.3 + 0.7 * position.y), 0.9 * uPix.x * dist);
        mv.xy += side * position.x * hw;
        vT = vec3(position.x, position.y, aTo.w);
        // nothing right in front of the eye
        vA = aFrom.w * smoothstep(1.2, 4.0, dist);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uAir;
      varying vec3 vT;
      varying float vA;
      void main() {
        float a = vA * vT.y * vT.y * (1.0 - vT.x * vT.x);
        vec3 c = mix(vec3(0.95, 0.93, 0.86) * uAir, vec3(1.6, 0.62, 0.16), vT.z);
        gl_FragColor = vec4(c, a);
      }`,
  });
  const trailMesh = new THREE.Mesh(trailInst, trailMat);
  trailMesh.name = "litter_arrow_trails";
  trailMesh.frustumCulled = false;
  trailMesh.renderOrder = 7;
  trailMesh.visible = false;
  scene.add(trailMesh);
  const trails: Trail[] = [];

  // -------------------------------------------------------------- puffs
  const pPos = new Float32Array(PUFFS * 3).fill(-1000);
  const pVel = new Float32Array(PUFFS * 3);
  const pCol = new Float32Array(PUFFS * 4);
  const pSiz = new Float32Array(PUFFS);
  const pGrow = new Float32Array(PUFFS);
  const pLife = new Float32Array(PUFFS);
  const pSpan = new Float32Array(PUFFS).fill(1);
  const puffGeo = new THREE.BufferGeometry();
  const dyn = (n: string, a: Float32Array, k: number) => {
    const b = new THREE.BufferAttribute(a, k).setUsage(THREE.DynamicDrawUsage);
    puffGeo.setAttribute(n, b);
    return b;
  };
  const aPos = dyn("position", pPos, 3);
  const aCol = dyn("aCol", pCol, 4);
  const aSiz = dyn("aSize", pSiz, 1);
  const puffMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uPix, uAir },
    vertexShader: /* glsl */ `
      attribute vec4 aCol;
      attribute float aSize;
      uniform vec2 uPix;
      varying vec4 vCol;
      varying float vSeed;
      void main() {
        vCol = aCol;
        vSeed = fract(float(gl_VertexID) * 0.618);
        vec4 mv = viewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp(aSize / (uPix.x * max(0.2, -mv.z)), 1.0, 400.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uAir;
      varying vec4 vCol;
      varying float vSeed;
      float h(vec2 p) { p = fract(p * vec2(123.34, 345.45)); p += dot(p, p + 34.345); return fract(p.x * p.y); }
      float n2(vec2 p) {
        vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y);
      }
      void main() {
        vec2 p = gl_PointCoord - 0.5;
        float q = n2(p * 5.0 + vSeed * 40.0) * 0.6 + n2(p * 11.0 + vSeed * 90.0) * 0.4;
        float d = length(p) * 2.0 + (q - 0.5) * 0.9;
        float a = vCol.a * smoothstep(0.95, 0.15, d);
        gl_FragColor = vec4(vCol.rgb * uAir * (0.85 + 0.3 * q - 0.35 * p.y), a);
      }`,
  });
  const puffs = new THREE.Points(puffGeo, puffMat);
  puffs.name = "litter_arrow_puffs";
  puffs.frustumCulled = false;
  puffs.renderOrder = 8;
  puffs.visible = false;
  scene.add(puffs);
  let puffHead = 0;
  let puffLive = 0;

  const cA = new THREE.Color();
  function puff(
    at: THREE.Vector3,
    n: THREE.Vector3,
    color: number,
    count: number,
    size: number,
  ) {
    const r = Math.random;
    cA.setHex(color);
    for (let k = 0; k < count; k++) {
      const i = puffHead;
      puffHead = (puffHead + 1) % PUFFS;
      const j = i * 3;
      const v = 0.5 + 1.5 * r();
      pPos[j] = at.x + n.x * 0.03;
      pPos[j + 1] = at.y + n.y * 0.03;
      pPos[j + 2] = at.z + n.z * 0.03;
      pVel[j] = (n.x * 0.75 + (r() - 0.5) * 1.1) * v;
      pVel[j + 1] = (n.y * 0.75 + (r() - 0.4) * 1.1) * v;
      pVel[j + 2] = (n.z * 0.75 + (r() - 0.5) * 1.1) * v;
      pSiz[i] = size * (0.25 + 0.25 * r());
      pGrow[i] = size * (1.0 + 0.9 * r());
      pLife[i] = pSpan[i] = 0.45 + 0.5 * r();
      const s = 0.85 + 0.3 * r();
      pCol[i * 4] = cA.r * s;
      pCol[i * 4 + 1] = cA.g * s;
      pCol[i * 4 + 2] = cA.b * s;
      pCol[i * 4 + 3] = 0;
    }
    puffLive = 1;
    puffs.visible = true;
  }

  // -------------------------------------------------------------- frame
  const M = new THREE.Matrix4();
  const M2 = new THREE.Matrix4();
  const X = new THREE.Vector3();
  const N = new THREE.Vector3();
  const U = new THREE.Vector3();
  const v = new THREE.Vector3();
  const size = new THREE.Vector2();
  const camAt = new THREE.Vector3();

  const upload = (a: THREE.BufferAttribute, count: number) => {
    a.clearUpdateRanges();
    a.addUpdateRange(0, count * a.itemSize);
    a.needsUpdate = true;
  };

  return {
    puff,
    trails,
    makeMark(node, kind, point, normal, sizeM, reach, across) {
      node.updateWorldMatrix(true, false);
      N.copy(normal).normalize();
      // cell upright: along the grain of posts and boards, or away from the shooter on the ground
      U.set(0, 1, 0);
      if (Math.abs(N.y) > 0.8)
        U.set(0, 0, -1).transformDirection(node.matrixWorld);
      X.crossVectors(U, N).normalize();
      U.crossVectors(N, X);
      if (across) {
        v.copy(X);
        X.copy(U).negate();
        U.copy(v);
      }
      M.makeBasis(X, U, N).setPosition(point);
      const tail = new THREE.Vector3(0, 0, ARROW_LEN)
        .applyMatrix4(node.matrixWorld)
        .applyMatrix4(M2.copy(M).invert());
      return {
        local: M2.copy(node.matrixWorld).invert().multiply(M).clone(),
        tail,
        cell: CELL[kind],
        size: sizeM,
        reach,
      };
    },
    update(dt, time) {
      uClock.value = time;
      const night = ctx.time?.nightFactor ?? 0;
      uSheen.value.set(
        0.1 + (SHEEN.feather - 0.1) * night,
        0.05 + (SHEEN.rim - 0.05) * night,
        SHEEN.wood * night,
      );
      uAir.value = 0.95 - (0.95 - SHEEN.air) * night;
      if (!puffLive || dt <= 0) return;
      let n = 0;
      const drag = Math.exp(-4.2 * dt);
      for (let i = 0; i < PUFFS; i++) {
        if (pLife[i]! <= 0) continue;
        pLife[i]! -= dt;
        const j = i * 3;
        if (pLife[i]! <= 0) {
          pPos[j + 1] = -1000;
          pCol[i * 4 + 3] = 0;
          continue;
        }
        n++;
        pVel[j]! *= drag;
        pVel[j + 1] = pVel[j + 1]! * drag - 0.35 * dt;
        pVel[j + 2]! *= drag;
        pPos[j]! += pVel[j]! * dt;
        pPos[j + 1]! += pVel[j + 1]! * dt;
        pPos[j + 2]! += pVel[j + 2]! * dt;
        const k = pLife[i]! / pSpan[i]!;
        pSiz[i]! += pGrow[i]! * dt * k * k * 2;
        pCol[i * 4 + 3] = 0.6 * k * Math.min(1, (1 - k) * 12);
      }
      puffLive = n;
      puffs.visible = n > 0;
      aPos.needsUpdate = aCol.needsUpdate = aSiz.needsUpdate = true;
    },
    draw(list) {
      const cam = ctx.camera;
      ctx.renderer.getDrawingBufferSize(size);
      uPix.value.x =
        (2 * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2))) /
        Math.max(1, size.y);
      const t = ctx.time;
      if (t) uLight.value.copy(t.sunDir.y > 0.02 ? t.sunDir : t.moonDir);
      camAt.setFromMatrixPosition(cam.matrixWorld);
      near.n = far.n = 0;
      let m = 0;
      for (let i = 0; i < list.length && i < CAP; i++) {
        const a = list[i]!;
        if (a.node.parent) a.node.updateWorldMatrix(true, false);
        else {
          a.node.updateMatrix();
          a.node.matrixWorld.copy(a.node.matrix);
        }
        const e = a.node.matrixWorld.elements;
        const d2 =
          (e[12]! - camAt.x) ** 2 +
          (e[13]! - camAt.y) ** 2 +
          (e[14]! - camAt.z) ** 2;
        const to = d2 < LOD_NEAR * LOD_NEAR ? near : far;
        const k = to.n++;
        a.node.matrixWorld.toArray(to.im.instanceMatrix.array, k * 16);
        to.fx.setXYZW(k, a.bendX, a.bendY, a.flex, a.glint);
        if (a.mark && d2 < 60 * 60) {
          M.multiplyMatrices(a.node.matrixWorld, a.mark.local);
          M.toArray(marks.instanceMatrix.array, m * 16);
          const q = a.mark.tail;
          markTail.setXYZW(m, q.x, q.y, q.z, a.mark.reach);
          markSpec.setXY(m, a.mark.cell, a.mark.size);
          m++;
        }
      }
      for (const w of [near, far]) {
        w.im.count = w.n;
        w.im.visible = w.n > 0;
        if (!w.n) continue;
        upload(w.im.instanceMatrix, w.n);
        upload(w.fx, w.n);
      }
      marks.count = m;
      marks.visible = m > 0;
      if (m) {
        upload(marks.instanceMatrix, m);
        upload(markTail, m);
        upload(markSpec, m);
      }
      let n = 0;
      for (let i = trails.length - 1; i >= 0 && n < TRAILS; i--) {
        const s = trails[i]!;
        if (s.strength <= 0.01) continue;
        tFrom.setXYZW(n, s.from.x, s.from.y, s.from.z, s.strength);
        tTo.setXYZW(n, s.to.x, s.to.y, s.to.z, s.fire ? 1 : 0);
        n++;
      }
      trailInst.instanceCount = n;
      trailMesh.visible = n > 0;
      if (n) {
        upload(tFrom, n);
        upload(tTo, n);
      }
    },
    dispose() {
      scene.remove(near.im, far.im, marks, trailMesh, puffs);
      near.im.dispose();
      far.im.dispose();
      marks.dispose();
      for (const g of [near.im.geometry, far.im.geometry, markGeo, trailInst])
        g.dispose();
      puffGeo.dispose();
      for (const x of [mat, markMat, trailMat, puffMat]) x.dispose();
    },
  };
}

/** Light of their own at full night, so that feathers and shaft stay readable under the moon. */
export const SHEEN = { feather: 0.16, rim: 0.34, wood: 0.06, air: 0.2 };
