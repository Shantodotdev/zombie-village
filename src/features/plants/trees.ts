/**
 * Procedural trees: branch skeletons grown towards crown targets, photo twig sprays
 * (tools/trees/build_foliage.py) as foliage, photo bark, and camera-facing cards baked
 * at load time from the very same meshes.
 *
 * Nothing about a tree may jump as the player walks. The leaves thin out spray by spray in the
 * vertex shader (see DETAIL), branches and cards dissolve into each other pixel by pixel, and
 * TreeField only decides which meshes a tree needs at its distance.
 */
import * as THREE from "three";
import type { GameContext } from "../../core/types";
import { applySway, mulberry32, windTime, type Rng } from "../village/util";

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = new THREE.Vector3(0, 1, 0);
const clamp = THREE.MathUtils.clamp;
const smooth = THREE.MathUtils.smoothstep;

const randDir = (r: Rng) => {
  const y = r() * 2 - 1;
  const a = r() * 6.2832;
  const s = Math.sqrt(1 - y * y);
  return V(Math.cos(a) * s, y, Math.sin(a) * s);
};

/* ---------------- geometry ---------------- */

type Rgb = [number, number, number];
/** u0, v0 (stem end), u1, v1 */
type Cell = [number, number, number, number];

/** Cell `i` of an atlas whose first cell is top left (textures load flipped). */
const cell = (i: number, cols: number, rows: number): Cell => {
  const x = i % cols;
  const y = Math.floor(i / cols);
  return [x / cols, 1 - (y + 1) / rows, (x + 1) / cols, 1 - y / rows];
};

class Geo {
  pos: number[] = [];
  nor: number[] = [];
  uv: number[] = [];
  col: number[] = [];
  idx: number[] = [];

  vert(p: THREE.Vector3, n: THREE.Vector3, u: number, v: number, c: Rgb) {
    this.pos.push(p.x, p.y, p.z);
    this.nor.push(n.x, n.y, n.z);
    this.uv.push(u, v);
    this.col.push(...c);
    return this.pos.length / 3 - 1;
  }

  /** Tapered bark tube; `flare` > 0 spreads buttress roots at its foot. */
  tube(
    pts: THREE.Vector3[],
    radii: number[],
    sides: number,
    shade: (p: THREE.Vector3) => Rgb,
    flare = 0,
    seed = 0,
  ) {
    const base = this.pos.length / 3;
    const p = V();
    const n = V();
    const dir = V();
    const u = V();
    const w = V();
    const circ = Math.PI * 2 * Math.max(...radii.slice(1, 3), 0.02);
    const wraps = Math.max(1, Math.round(circ));
    const vScale = wraps / Math.max(circ, 0.55);
    let len = 0;
    for (let i = 0; i < pts.length; i++) {
      dir
        .subVectors(
          pts[Math.min(pts.length - 1, i + 1)],
          pts[Math.max(0, i - 1)],
        )
        .normalize();
      // parallel transport keeps the bark from twisting round a bend
      if (!i) u.crossVectors(dir, Math.abs(dir.y) > 0.9 ? V(1, 0, 0) : UP);
      else u.addScaledVector(dir, -u.dot(dir));
      u.normalize();
      w.crossVectors(dir, u);
      if (i) len += pts[i].distanceTo(pts[i - 1]);
      for (let s = 0; s <= sides; s++) {
        const a = ((s % sides) / sides) * Math.PI * 2;
        n.copy(u).multiplyScalar(Math.cos(a)).addScaledVector(w, Math.sin(a));
        let rad = radii[i];
        if (flare) {
          const y = Math.max(0, pts[i].y);
          const root =
            0.5 +
            0.5 * Math.cos(a * 4 + seed + 0.8 * Math.sin(a * 2 + seed * 2));
          rad *=
            1 +
            flare * Math.exp(-y / 0.32) * (0.35 + 0.95 * root) +
            // fluted, slightly lumpy bole
            0.07 * Math.sin(a * 3 + seed + y * 0.5) +
            0.05 * Math.sin(a * 5 - y * 0.9 + seed * 3);
        }
        p.copy(pts[i]).addScaledVector(n, rad);
        if (flare) n.y += 0.55 * flare * Math.exp(-Math.max(0, p.y) / 0.32);
        this.vert(
          p,
          n.normalize(),
          // a slight spiral, so knots do not line up tile after tile
          (s / sides) * wraps + len * vScale * 0.19,
          len * vScale,
          shade(p),
        );
      }
    }
    for (let i = 0; i < pts.length - 1; i++)
      for (let s = 0; s < sides; s++) {
        const a = base + i * (sides + 1) + s;
        const b = a + sides + 1;
        this.idx.push(a, a + 1, b, a + 1, b + 1, b);
      }
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

/** One twig spray growing from `at` along `dir`, bent by gravity and cupped across. */
interface Spray {
  /** 0..1: sprays of a high rank go first as the tree gets smaller; <0 = always there */
  rank: number;
  at: THREE.Vector3;
  dir: THREE.Vector3;
  face: THREE.Vector3;
  size: number;
  width?: number;
  sag: number;
  /** droop of the two edges (0 = flat, adds a middle column) */
  cup?: number;
  cell: Cell;
  flip: boolean;
  /** lighting comes from the crown volume, not from the flat card */
  nrm: (p: THREE.Vector3, face: THREE.Vector3) => THREE.Vector3;
  shade: (p: THREE.Vector3) => Rgb;
}

/** Where along its stem a spray grows and shrinks from. */
const SPRAY_CENTRE = 0.45;

/**
 * The leaves of one tree, sorted by rank. Every level draws from the same vertices, so what two
 * levels share looks the same in both: the first level has all sprays, bent, the others only
 * the lowest ranks as plain quads.
 */
function leafGeometries(sprays: Spray[]): THREE.BufferGeometry[] {
  sprays.sort((a, b) => a.rank - b.rank);
  const g = new Geo();
  const spray: number[] = [];
  const flat: number[] = [];
  const quads: number[] = [];
  const p = V();
  const c = V();
  const d = V();
  for (const o of sprays) {
    const side = V().crossVectors(o.dir, o.face);
    if (side.lengthSq() < 1e-4) side.crossVectors(o.dir, V(1, 0.1, 0));
    side.normalize();
    const face = V().crossVectors(side, o.dir).normalize();
    const half = (o.width ?? o.size) / 2;
    const cols = o.cup ? [-1, 0, 1] : [-1, 1];
    const [u0, v0, u1, v1] = o.cell;
    c.copy(o.at).addScaledVector(o.dir, SPRAY_CENTRE * o.size);
    const rows = [0, 0.5, 1].map((t) =>
      cols.map((s) => {
        p.copy(o.at)
          .addScaledVector(o.dir, t * o.size)
          .addScaledVector(side, s * half);
        p.y -= o.sag * o.size * t * t;
        if (o.cup) p.addScaledVector(face, -Math.abs(s) * o.cup * half);
        spray.push(c.x, c.y, c.z, o.rank);
        // the way to the plain quad through the four corners
        d.set(0, t === 0.5 ? -0.25 * o.sag * o.size : 0, 0);
        if (!s && o.cup) d.addScaledVector(face, -o.cup * half);
        flat.push(d.x, d.y, d.z);
        const u = (o.flip ? -s : s) * 0.5 + 0.5;
        return g.vert(
          p,
          o.nrm(p, face),
          u0 + (u1 - u0) * u,
          v0 + (v1 - v0) * t,
          o.shade(p),
        );
      }),
    );
    const n = cols.length - 1;
    for (let j = 0; j < 2; j++)
      for (let i = 0; i < n; i++) {
        const [a, b] = [rows[j], rows[j + 1]];
        g.idx.push(a[i], a[i + 1], b[i], a[i + 1], b[i + 1], b[i]);
      }
    const [a, b] = [rows[0], rows[2]];
    quads.push(a[0], a[n], b[0], a[n], b[n], b[0]);
  }
  const full = g.build();
  full.setAttribute("aSpray", new THREE.Float32BufferAttribute(spray, 4));
  full.setAttribute("aFlat", new THREE.Float32BufferAttribute(flat, 3));
  const casting = sprays.filter((o) => o.rank < DETAIL.shadow * ALL).length;
  full.userData.casting = (casting * g.idx.length) / sprays.length;
  return DETAIL.leafLevels.map((share, l) => {
    if (!l) return full;
    const n = sprays.filter((o) => o.rank < share).length;
    const part = new THREE.BufferGeometry();
    for (const [name, a] of Object.entries(full.attributes))
      part.setAttribute(name, a);
    part.setIndex(quads.slice(0, n * 6));
    part.userData.casting = Math.min(n, casting) * 6;
    part.boundingBox = full.boundingBox;
    part.boundingSphere = full.boundingSphere;
    return part;
  });
}

/* ---------------- detail by distance ---------------- */

/**
 * Distances here are "seen" metres: the real ones times `treeEye.w` (more in thick forest, less
 * when aiming) and times the reach of the species.
 */
export const DETAIL = {
  /** within this every spray has its own size */
  near: 14,
  /** beyond, the share that is left falls with this power of the distance, down to `least` */
  power: 1.1,
  least: 0.16,
  /** how gradually a single spray shrinks to nothing (share of the ranks in between) */
  soft: 0.4,
  /** the ones that stay grow to cover for the others: share ^ -grow */
  grow: 0.37,
  /** bent sprays flatten to plain quads */
  flat: [14, 23],
  /** share of the sprays each leaf mesh holds */
  leafLevels: [1, 0.66, 0.42, 0.2],
  /** no more than this share casts shadows: they stay as they are while a tree comes nearer */
  shadow: 0.35,
  /** where one branch mesh dissolves into the next */
  wood: [
    [19, 26],
    [40, 50],
  ],
  /** shadows on the crowns give way to a plain shade, before the cards that have none */
  shade: [58, 80],
  /** where the meshes dissolve into the cards */
  card: [84, 104],
  /** how far the player gets, in metres, before the meshes are handed out again */
  step: 1,
};

/** Where the trees are seen from: x, y, z of the player, w scales all distances. */
export const treeEye = { value: new THREE.Vector4(0, 2, 0, 1) };

const f1 = (v: number) => v.toFixed(4);

/** Ranks shrink over a band round the share, so every spray is whole at a share of ALL. */
const ALL = 1 + DETAIL.soft / 2;

/** Seen distance of a tree (its foot, so that a whole tree agrees). */
const DISTANCE_VS = /* glsl */ `
uniform vec4 uTreeEye;
uniform float uReach;
varying float vSeen;
float seenFrom(vec2 foot) { return distance(foot, uTreeEye.xz) * uTreeEye.w * uReach; }
`;

const SPRAY_VS = /* glsl */ `
attribute vec4 aSpray;
attribute vec3 aFlat;
uniform float uPull;
/** Where a leaf vertex goes at a seen distance, with no more than the share \`most\` in place. */
vec3 sprayMove(vec3 p, float seen, float most, float fade) {
  float share = clamp(pow(max(seen, 1.0) / ${f1(DETAIL.near)}, -${f1(DETAIL.power)}), ${f1(DETAIL.least)}, most);
  float grow = pow(min(share, 1.0), -${f1(DETAIL.grow)});
  float size = aSpray.w < 0.0 ? 1.0 :
    grow * (1.0 - smoothstep(share * ${f1(1 - DETAIL.soft / 2)}, share * ${f1(1 + DETAIL.soft / 2)}, aSpray.w));
  // larger sprays sit further in, so that the outline of the crown stays where it is
  vec3 at = aSpray.xyz;
  at.xz *= 1.0 - (grow - 1.0) * uPull;
  p += aFlat * smoothstep(${f1(DETAIL.flat[0])}, ${f1(DETAIL.flat[1])}, seen);
  return at + (p - aSpray.xyz) * size * fade;
}
`;

/** Even spread of thresholds over neighbouring pixels; both sides of a change use the same. */
const DISSOLVE_FS = /* glsl */ `
varying float vSeen;
uniform vec4 uBand;
void dissolve() {
  float n = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));
  if (n >= smoothstep(uBand.x, uBand.y, vSeen) || n < smoothstep(uBand.z, uBand.w, vSeen)) discard;
}
`;

/** Visible from band.xy on and gone after band.zw. */
const band = (from: number[] | null, to: number[] | null) => ({
  value: new THREE.Vector4(...(from ?? [-2, -1]), ...(to ?? [1e6, 1e6 + 1])),
});

/* ---------------- materials ---------------- */

/** Keeps thin leaves from vanishing in the small mipmaps. */
const mipAlpha = (gain: number, bias = 0) => /* glsl */ `
#ifdef USE_MAP
{
  diffuseColor *= texture2D(map, vMapUv, ${bias.toFixed(1)});
  vec2 px = vMapUv * vec2(textureSize(map, 0));
  float lod = 0.5 * log2(max(dot(dFdx(px), dFdx(px)), dot(dFdy(px), dFdy(px))));
  diffuseColor.a *= 1.0 + clamp(lod, 0.0, 6.0) * ${gain.toFixed(3)};
}
#endif
`;

/** Cards seen edge-on would show as flat streaks: let them dissolve. */
const EDGE_FADE = /* glsl */ `
{
  vec3 gn = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
  diffuseColor.a *= smoothstep(0.1, 0.45, abs(dot(gn, normalize(vViewPosition))));
}
`;

/** Diffuse only: light wraps round the crown and glows through leaves held against it. */
const LEAF_LIGHT = /* glsl */ `
#include <lights_physical_pars_fragment>
void RE_Direct_Leaf( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
  float nl = dot( geometryNormal, directLight.direction );
  float lit = saturate( ( nl + 0.3 ) / 1.3 );
  float through = saturate( - dot( directLight.direction, geometryViewDir ) );
  through *= through;
  vec3 trans = material.diffuseColor * vec3( 1.1, 1.15, 0.55 ) * ( 0.08 + 0.85 * through * through );
  reflectedLight.directDiffuse += RECIPROCAL_PI * directLight.color *
    ( material.diffuseColor * lit + trans );
}
#undef RE_Direct
#define RE_Direct RE_Direct_Leaf
// light bounced from leaf to leaf: crowns never go black inside
void RE_IndirectDiffuse_Leaf( const in vec3 irradiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
  reflectedLight.indirectDiffuse += 1.7 * irradiance * BRDF_Lambert( material.diffuseColor );
}
#undef RE_IndirectDiffuse
#define RE_IndirectDiffuse RE_IndirectDiffuse_Leaf
`;

/**
 * Far away the shadow map gives way to a shade of the crown's own: leaves turned from the sun are
 * in the shadow of the others. The cards only have this one.
 */
const CROWN_SHADE = /* glsl */ `
float crownShade(float mapped, float nl) {
  float own = 0.09 + 0.56 * smoothstep(-0.35, 0.75, nl);
  return mix(mapped, own, smoothstep(${f1(DETAIL.shade[0])}, ${f1(DETAIL.shade[1])}, vSeen));
}
`;
/** Read when a shader is built: the chunk is changed elsewhere, too. */
const crownLights = () =>
  THREE.ShaderChunk.lights_fragment_begin.replace(
    /directLight\.color \*= (\( directLight\.visible && receiveShadow \) \? getShadow\( directional[^;]+);/,
    "directLight.color *= crownShade( $1, dot( geometryNormal, directLight.direction ) );",
  );

const SOFT_NORMAL =
  "float faceDirection = 1.0;\nvec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;";

/** Alpha-tested foliage that lights like a soft volume (no back-face flipping). */
export function foliageMaterial(
  map: THREE.Texture,
  color: THREE.Color,
  vertexColors = true,
): THREE.MeshPhysicalMaterial {
  // no specular: leaf cards seen at grazing angles would turn white
  const m = new THREE.MeshPhysicalMaterial({
    map,
    color,
    alphaTest: 0.45,
    alphaToCoverage: true,
    side: THREE.DoubleSide,
    vertexColors,
    roughness: 1,
    metalness: 0,
    specularIntensity: 0,
    envMapIntensity: 0.35,
  });
  m.name = "soft_leaves";
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <lights_physical_pars_fragment>", LEAF_LIGHT)
      .replace("#include <map_fragment>", mipAlpha(0.22))
      .replace("#include <normal_fragment_begin>", SOFT_NORMAL);
  };
  return m;
}

/** Lets instanced plants and stones shrink away on the way to the distance (m) they end at. */
export function shrinkAway(m: THREE.Material, from: number, to: number): void {
  if (m.userData.shrinks) return;
  m.userData.shrinks = true;
  const prev = m.onBeforeCompile;
  const key = m.customProgramCacheKey();
  m.onBeforeCompile = (sh, renderer) => {
    prev.call(m, sh, renderer);
    sh.uniforms.uTreeEye = treeEye;
    sh.vertexShader =
      "uniform vec4 uTreeEye;\n" +
      sh.vertexShader.replace(
        "#include <project_vertex>",
        `#ifdef USE_INSTANCING
          transformed *= 1.0 - smoothstep(${f1(from)}, ${f1(to)}, distance(instanceMatrix[3].xz, uTreeEye.xz));
        #endif
        #include <project_vertex>`,
      );
  };
  m.customProgramCacheKey = () => `${key}-shrink${from}-${to}`;
}

type Uniforms = Record<string, THREE.IUniform>;

/** The leaves of a tree and their shadow. `height` and `reach` as in Species. */
function sprayMaterials(
  map: THREE.Texture,
  color: THREE.Color,
  height: number,
  own: Uniforms,
): { material: THREE.MeshPhysicalMaterial; shadow: THREE.Material } {
  const material = foliageMaterial(map, color);
  material.name = "card_leaves";
  material.alphaTest = 0.4;
  const uBand = band(null, DETAIL.card);
  material.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, own, {
      uFlutterT: windTime,
      uTreeEye: treeEye,
      uBand,
    });
    sh.vertexShader = sh.vertexShader
      .replace(
        "#include <common>",
        `#include <common>\nuniform float uFlutterT;\n${DISTANCE_VS}${SPRAY_VS}`,
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        {
          vSeen = seenFrom(instanceMatrix[3].xz);
          float fp = dot(position, vec3(3.1, 4.7, 2.3)) + instanceMatrix[3].x;
          transformed += sprayMove(position, vSeen, ${f1(ALL)}, 1.0) - position +
            normal * (sin(uFlutterT * 3.7 + fp) + sin(uFlutterT * 5.9 + fp * 1.7)) * 0.012;
        }`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", `#include <common>\n${DISSOLVE_FS}`)
      .replace(
        "#include <lights_physical_pars_fragment>",
        LEAF_LIGHT + CROWN_SHADE,
      )
      .replace("#include <lights_fragment_begin>", crownLights())
      .replace(
        "#include <map_fragment>",
        `dissolve();\n${mipAlpha(0.03, -0.8)}${EDGE_FADE}`,
      )
      .replace("#include <normal_fragment_begin>", SOFT_NORMAL);
  };
  applySway(material, 0.8, height);
  material.customProgramCacheKey = () => `tree-leaves${height}`;

  // the plain shadow pass drops nearly every leaf at shadow-map scale
  const shadow = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide });
  shadow.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, own, { uTreeEye: treeEye });
    sh.vertexShader = sh.vertexShader
      .replace(
        "#include <common>",
        `#include <common>\n${DISTANCE_VS}${SPRAY_VS}`,
      )
      .replace(
        "#include <begin_vertex>",
        `vSeen = seenFrom(instanceMatrix[3].xz);
        vec3 transformed = sprayMove(position, vSeen, ${f1(DETAIL.shadow)}, 1.0 - smoothstep(${f1(DETAIL.card[0])}, ${f1(DETAIL.card[1])}, vSeen));`,
      );
    sh.fragmentShader = sh.fragmentShader.replace(
      "#include <map_fragment>",
      mipAlpha(0.12),
    );
  };
  shadow.customProgramCacheKey = () => "tree-leaves-shadow";
  return { material, shadow };
}

/** Bark for one level of branches: dissolves into the next one, shadow included. */
function woodMaterials(
  bark: THREE.MeshStandardMaterial,
  level: number,
  height: number,
  own: Uniforms,
): { material: THREE.Material; shadow: THREE.Material } {
  const uBand = band(
    level ? DETAIL.wood[level - 1] : null,
    DETAIL.wood[level] ?? DETAIL.card,
  );
  const material = bark.clone();
  material.name = bark.name;
  const patch = (sh: THREE.WebGLProgramParametersWithUniforms) => {
    Object.assign(sh.uniforms, own, { uTreeEye: treeEye, uBand });
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", `#include <common>\n${DISTANCE_VS}`)
      .replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvSeen = seenFrom(instanceMatrix[3].xz);",
      );
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", `#include <common>\n${DISSOLVE_FS}`)
      .replace(
        "#include <map_fragment>",
        "dissolve();\n#include <map_fragment>",
      )
      .replace(
        "#include <lights_physical_pars_fragment>",
        `#include <lights_physical_pars_fragment>\n${CROWN_SHADE}`,
      )
      .replace("#include <lights_fragment_begin>", crownLights());
  };
  material.onBeforeCompile = patch;
  applySway(material, 0.8, height);
  material.customProgramCacheKey = () => `tree-wood${height}`;
  const shadow = new THREE.MeshDepthMaterial();
  shadow.onBeforeCompile = patch;
  shadow.customProgramCacheKey = () => "tree-wood-shadow";
  return { material, shadow };
}

/* ---------------- species ---------------- */

/** The shape of a kind of tree: leaves by DETAIL.leafLevels, branches by DETAIL.wood. */
interface Shape {
  sprays: Spray[];
  wood: THREE.BufferGeometry[];
}

/** One mesh of a tree and the seen distances it is needed at. */
interface Level {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  shadow: THREE.Material;
  from: number;
  to: number;
  leafy: boolean;
}

export interface Species {
  /** how much smaller than a tree it is: its distances count this much more */
  reach: number;
  levels: Level[];
  card: { geometry: THREE.BufferGeometry; material: THREE.Material };
}

interface Node {
  p: THREE.Vector3;
  parent: number;
  r: number;
  trunk: boolean;
}

interface Tip {
  p: THREE.Vector3;
  out: THREE.Vector3;
  /** points of the branch that ends here, stem first */
  path: THREE.Vector3[];
}

interface Broad {
  seed: number;
  trunkR: number;
  /** height of the lowest limb */
  bare: number;
  /** where the leader ends */
  top: number;
  centre: number;
  rx: number;
  ry: number;
  /** crown targets, each fed by its own branch */
  tips: number;
  /** sprays per target */
  sprays: number;
  size: number;
  /** <0 hanging twigs, >0 ascending */
  lift: number;
  sag: number;
  lean: number;
  cells: number[];
  tint: Rgb;
}

/** Crown targets and the branches that reach them. */
function growSkeleton(o: Broad, r: Rng) {
  const nodes: Node[] = [];
  const forks: number[] = [];
  const ph = r() * 6;
  const la = r() * 6.28;
  const trunkAt = (y: number) => {
    const t = y / o.top;
    const k = o.lean * t * t;
    return V(
      Math.cos(la) * k + Math.sin(t * 5 + ph) * 0.16 * t * o.lean,
      y,
      Math.sin(la) * k + Math.cos(t * 4.2 + ph) * 0.16 * t * o.lean,
    );
  };
  const ys = [-0.6, 0, 0.16, 0.36, 0.7];
  for (let y = 1.25; y < o.top; y += 0.6) ys.push(y);
  ys.push(o.top);
  ys.forEach((y, i) =>
    nodes.push({ p: trunkAt(y), parent: i - 1, r: 0, trunk: true }),
  );
  const centre = trunkAt(Math.min(o.centre, o.top)).setY(o.centre);
  const tips: Tip[] = [];
  for (let i = 0; i < o.tips; i++) {
    const y = 1 - (2 * (i + 0.5)) / o.tips;
    const a = i * 2.39996 + r() * 0.9;
    const s = Math.sqrt(1 - y * y);
    // a few big lobes and dents keep the outline from being an egg
    const lobe =
      1 +
      0.16 * Math.sin(a * 2 + ph + y * 2) +
      0.12 * Math.sin(a * 3 - ph * 2 + y * 5);
    const d = i % 5 === 4 ? 0.42 : (0.72 + r() * 0.26) * lobe;
    const p = V(
      centre.x + Math.cos(a) * s * o.rx * d,
      centre.y + y * o.ry * d * (y < 0 ? 0.8 : 1),
      centre.z + Math.sin(a) * s * o.rx * d,
    );
    tips.push({ p, out: V().subVectors(p, centre).normalize(), path: [] });
  }
  // inner targets first, so outer ones fork off existing limbs
  const root = V(centre.x, o.bare, centre.z);
  const order = [...tips].sort(
    (a, b) => a.p.distanceTo(root) - b.p.distanceTo(root),
  );
  for (const tip of order) {
    let best = 0;
    let cost = 1e9;
    nodes.forEach((n, i) => {
      if (n.trunk && n.p.y < o.bare) return;
      const h = Math.hypot(n.p.x - tip.p.x, n.p.z - tip.p.z);
      const d = n.p.distanceTo(tip.p);
      // forks point forwards: no hairpin limbs
      let turn = 0;
      if (!n.trunk)
        turn =
          1 -
          V()
            .subVectors(tip.p, n.p)
            .normalize()
            .dot(V().subVectors(n.p, nodes[n.parent].p).normalize());
      const c =
        d * (1 + 0.55 * turn) +
        1.6 * Math.max(0, n.p.y - tip.p.y + h * 0.45) +
        0.7 * (forks[i] ?? 0);
      if (c < cost) {
        cost = c;
        best = i;
      }
    });
    const a = nodes[best];
    forks[best] = (forks[best] ?? 0) + 1;
    const from = a.p;
    const len = from.distanceTo(tip.p);
    if (len < 0.25) continue;
    const to = V().subVectors(tip.p, from).normalize();
    const along = V();
    if (a.parent >= 0) along.subVectors(from, nodes[a.parent].p).normalize();
    const t0 = V()
      .copy(to)
      .addScaledVector(along, a.trunk ? 0.35 : 0.7)
      .normalize()
      .multiplyScalar(len);
    const t1 = V()
      .copy(to)
      .add(V(0, o.lift, 0))
      .addScaledVector(randDir(r), 0.35)
      .normalize()
      .multiplyScalar(len);
    const n = Math.max(2, Math.round(len / 0.6));
    let parent = best;
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      const t2 = t * t;
      const t3 = t2 * t;
      const p = V()
        .addScaledVector(from, 2 * t3 - 3 * t2 + 1)
        .addScaledVector(t0, t3 - 2 * t2 + t)
        .addScaledVector(tip.p, -2 * t3 + 3 * t2)
        .addScaledVector(t1, t3 - t2);
      if (k < n) p.addScaledVector(randDir(r), 0.05 * Math.min(1, len / 2));
      nodes.push({ p, parent, r: 0, trunk: false });
      tip.path.push(p);
      parent = nodes.length - 1;
    }
  }
  // pipe model: a limb is as thick as the twigs it carries
  const E = 1.75;
  const load = nodes.map(() => 0);
  for (let i = nodes.length - 1; i >= 0; i--) {
    load[i] += 0.35;
    const p = nodes[i].parent;
    if (p >= 0) load[p] += load[i];
  }
  nodes.forEach((n, i) => {
    n.r = Math.max(0.011, o.trunkR * (load[i] / load[0]) ** (1 / E));
    if (n.trunk) n.r *= 1 - 0.16 * Math.min(1, n.p.y / o.bare);
  });
  return { nodes, tips, centre };
}

function woodGeometry(
  nodes: Node[],
  lod: number,
  o: { seed: number; flare: number; crownFrom: number },
): THREE.BufferGeometry {
  const g = new Geo();
  const kids: number[][] = nodes.map(() => []);
  nodes.forEach((n, i) => n.parent >= 0 && kids[n.parent].push(i));
  const minR = [0, 0.032, 0.085][lod];
  const shade = (p: THREE.Vector3): Rgb => {
    // contact shadow and moss at the foot, shade inside the crown
    const foot = smooth(p.y, -0.1, 1.1);
    const s =
      (0.42 + 0.58 * foot) *
      (1 - 0.42 * smooth(p.y, o.crownFrom, o.crownFrom + 2.5));
    return [s * (0.9 + 0.1 * foot), s, s * (0.76 + 0.24 * foot)];
  };
  const emit = (start: number, from: number) => {
    const chain = from >= 0 ? [from, start] : [start];
    for (;;) {
      const at = chain[chain.length - 1];
      const ks = kids[at];
      if (!ks.length) break;
      let main = ks[0];
      for (const k of ks)
        if (
          nodes[k].trunk > nodes[main].trunk ||
          (nodes[k].trunk === nodes[main].trunk && nodes[k].r > nodes[main].r)
        )
          main = k;
      for (const k of ks) if (k !== main) emit(k, at);
      chain.push(main);
    }
    const isTrunk = nodes[start].trunk;
    if (!isTrunk && nodes[start].r < minR) return;
    let keep = chain;
    if (lod) {
      const step = isTrunk ? lod + 1 : lod + 1;
      keep = chain.filter(
        (_, i) =>
          i === 0 ||
          i === chain.length - 1 ||
          (isTrunk && lod === 1 && i < 4) ||
          i % step === 0,
      );
    }
    const pts = keep.map((i) => nodes[i].p);
    const radii = keep.map((i) => nodes[i].r);
    // a limb swells into its parent instead of butting against it
    if (from >= 0)
      radii[0] = Math.min(nodes[from].r * 0.92, nodes[start].r * 1.7);
    // no sudden steps where a side limb leaves
    for (let k = 0; k < 2; k++)
      for (let i = 1; i < radii.length - 1; i++)
        radii[i] = (radii[i - 1] + 2 * radii[i] + radii[i + 1]) / 4;
    radii[radii.length - 1] = 0.006;
    const r0 = nodes[start].r;
    const sides = isTrunk
      ? [18, 9, 5][lod]
      : lod === 0
        ? Math.round(clamp(3 + r0 * 34, 3, 9))
        : lod === 1
          ? r0 > 0.08
            ? 5
            : 3
          : 3;
    g.tube(pts, radii, sides, shade, isTrunk ? o.flare : 0, o.seed);
  };
  emit(0, -1);
  return g.build();
}

function broadleaf(o: Broad): Shape {
  const r = mulberry32(o.seed);
  const { nodes, tips, centre } = growSkeleton(o, r);
  const sprays: Spray[] = [];
  const rr = mulberry32(o.seed * 7 + 1);
  // golden-ratio sequence: whatever share of the ranks is left is spread evenly
  let n = 0;
  for (const tip of tips) {
    for (let k = 0; k < o.sprays; k++) {
      // half at the tip, half strung back along the branch
      const back = rr();
      const q = tip.path.length - 1;
      const origin =
        k % 2 && q > 0 ? tip.path[Math.floor(q * (0.35 + 0.65 * back))] : tip.p;
      const jitter = randDir(rr).multiplyScalar(o.size * (0.15 + 0.65 * rr()));
      const dir = randDir(rr)
        .multiplyScalar(0.8)
        .addScaledVector(tip.out, 0.75)
        .add(V(0, o.lift * 0.6, 0))
        .normalize();
      const face = randDir(rr)
        .addScaledVector(tip.out, 0.5)
        .add(V(0, 0.35, 0));
      const size = o.size * (0.75 + rr() * 0.5);
      const c = o.cells[Math.floor(rr() * o.cells.length)];
      const flip = rr() < 0.5;
      const tone = 0.86 + rr() * 0.28;
      const warm = (rr() - 0.5) * 0.16;
      const at = V()
        .copy(origin)
        .add(jitter)
        .addScaledVector(dir, -size * SPRAY_CENTRE);
      const rel = V();
      sprays.push({
        rank: (n++ * 0.6180339) % 1,
        at,
        dir,
        face,
        size,
        sag: o.sag * 0.6,
        cell: cell(c, 4, 2),
        flip,
        nrm: (p, f) => {
          const out = V().subVectors(p, centre);
          out.set(out.x / o.rx, out.y / o.ry, out.z / o.rx).normalize();
          const lump = V().subVectors(p, origin).normalize();
          return out
            .multiplyScalar(0.75)
            .addScaledVector(lump, 0.45)
            .addScaledVector(f, f.dot(tip.out) < 0 ? -0.22 : 0.22)
            .add(V(0, 0.22, 0))
            .normalize();
        },
        shade: (p) => {
          rel.subVectors(p, centre);
          const e = Math.hypot(rel.x / o.rx, rel.y / o.ry, rel.z / o.rx);
          const hn = rel.y / o.ry;
          // dark inside and underneath, and in the hollows between the boughs
          const lump = V().subVectors(p, origin).dot(tip.out) / o.size;
          const ao =
            (0.3 + 0.7 * smooth(e, 0.3, 1.0)) *
            (0.78 + 0.22 * clamp(hn + 0.4, 0, 1)) *
            (0.86 + 0.2 * clamp(lump, -1, 0.7)) *
            tone;
          return [
            ao * o.tint[0] * (1 + warm),
            ao * o.tint[1],
            ao * o.tint[2] * (1 - warm),
          ];
        },
      });
    }
  }
  const wood = [0, 1, 2].map((l) =>
    woodGeometry(nodes, l, { seed: o.seed, flare: 0.75, crownFrom: o.bare }),
  );
  return { sprays, wood };
}

function spruce(): Shape {
  const r = mulberry32(512);
  const sprays: Spray[] = [];
  const H = 14;
  const nodes: Node[] = [];
  const ys = [-0.6, 0, 0.16, 0.36, 0.7];
  for (let y = 1.4; y < H - 0.4; y += 0.9) ys.push(y);
  ys.push(H - 0.3);
  ys.forEach((y, i) =>
    nodes.push({
      p: V(Math.sin(y * 0.5) * 0.05, y, Math.cos(y * 0.4) * 0.05),
      parent: i - 1,
      r: 0.29 * (1 - Math.max(0, y) / H) ** 0.8 + 0.01,
      trunk: true,
    }),
  );
  const trunkNodes = nodes.length;
  const whorls = 30;
  let n = 0;
  for (let i = 0; i < whorls; i++) {
    const t = i / (whorls - 1);
    const y0 = 1.0 + t ** 0.94 * (H - 1.7);
    // long lower boughs, a slim spire, uneven whorls
    const reach =
      (3.05 * (1 - t) ** 0.82 + 0.32) * (0.86 + 0.24 * Math.sin(i * 2.3));
    const per = t > 0.85 ? 5 : 7;
    for (let k = 0; k < per; k++) {
      const a = ((k + r() * 0.7) / per) * Math.PI * 2 + i * 2.1;
      const L = reach * (0.72 + r() * 0.42);
      const out = V(Math.cos(a), 0, Math.sin(a));
      const side = V(-out.z, 0, out.x);
      const y = y0 + (r() - 0.5) * 0.3;
      // boughs leave level, sag under their own weight and lift at the tip
      const sag = L * (0.38 - 0.42 * t);
      const curve = (u: number) =>
        V(out.x * L * u, y - sag * (u * 1.5 - 0.62 * u * u * u), out.z * L * u);
      const tone = 0.86 + r() * 0.26;
      const nrm = (p: THREE.Vector3, f: THREE.Vector3) =>
        V(p.x, 0, p.z)
          .normalize()
          .multiplyScalar(0.62)
          .add(V(0, 0.55, 0))
          .addScaledVector(f, f.y < 0 ? -0.3 : 0.3)
          .normalize();
      const edge = L * 0.95;
      const shade = (p: THREE.Vector3): Rgb => {
        const e = Math.hypot(p.x, p.z) / edge;
        const s = (0.38 + 0.62 * smooth(e, 0.1, 0.9)) * (0.82 + 0.2 * t) * tone;
        return [s, s, s];
      };
      // sprays shingled along the bough, alternately to each side and hanging
      const count = Math.max(1, Math.round(L / 0.34));
      const base = clamp(L * 0.55, 0.5, 1.15);
      for (let j = 0; j < count; j++) {
        const u = clamp(0.0 + (0.84 * (j + 0.4)) / count, 0, 0.9);
        const at = curve(u);
        const ahead = curve(u + 0.08)
          .sub(at)
          .normalize();
        const s = j === count - 1 ? 0 : j % 2 ? 1 : -1;
        const dir = V()
          .copy(ahead)
          .addScaledVector(side, s * (0.65 + r() * 0.4))
          .add(V(0, -0.12 - r() * 0.3 * (1 - t), 0));
        // every other twig hangs like a curtain, which also hides the stem
        const hang = j % 2 === 0;
        if (hang) dir.multiplyScalar(0.55).add(V(0, -0.75, 0));
        dir.normalize();
        sprays.push({
          rank: (n++ * 0.6180339) % 1,
          at: at.addScaledVector(dir, -0.08),
          dir,
          face: V(0, hang ? 0.35 : 1, 0)
            .addScaledVector(side, s * 0.45 + (r() - 0.5) * 0.5)
            .addScaledVector(out, hang ? 1 : 0.15),
          size: base * (0.8 + r() * 0.4),
          sag: 0.14 + 0.16 * (1 - t),
          cup: 0.3,
          cell: cell(Math.floor(r() * 2), 2, 1),
          flip: r() < 0.5,
          nrm,
          shade,
        });
      }
      let parent = 0;
      for (let q = 0; q < trunkNodes; q++) if (nodes[q].p.y < y) parent = q;
      nodes.push({ p: curve(0.06), parent, r: 0.016, trunk: false });
      nodes.push({
        p: curve(0.45),
        parent: nodes.length - 1,
        r: 0.012,
        trunk: false,
      });
      nodes.push({
        p: curve(0.85),
        parent: nodes.length - 1,
        r: 0.008,
        trunk: false,
      });
    }
  }
  // leader
  for (let k = 0; k < 3; k++) {
    const a = k * 1.05;
    sprays.push({
      rank: -1,
      at: V(0, H - 1.0, 0),
      dir: UP,
      face: V(Math.cos(a), 0, Math.sin(a)),
      size: 1.15,
      width: 0.6,
      sag: 0,
      cell: cell(k % 2, 2, 1),
      flip: false,
      nrm: () => V(0, 1, 0),
      shade: () => [1, 1, 1],
    });
  }
  const wood = [0, 1, 2].map((l) =>
    woodGeometry(nodes, l, { seed: 3, flare: 0.7, crownFrom: 1 }),
  );
  return { sprays, wood };
}

export interface Foliage {
  oakA: Species;
  oakB: Species;
  beech: Species;
  birch: Species;
  spruce: Species;
  bush: Species;
}

export async function buildFoliage(ctx: GameContext): Promise<Foliage> {
  const barkMat = async (kind: string, color: THREE.Color, bump: number) => {
    const m = new THREE.MeshStandardMaterial({
      color,
      vertexColors: true,
      roughness: 1,
      metalness: 0,
      envMapIntensity: 0.3,
      normalScale: new THREE.Vector2(bump, bump),
    });
    m.name = "bark_" + kind;
    try {
      const s = await ctx.assets.pbr("bark_" + kind);
      m.map = s.map;
      m.normalMap = s.normalMap;
      m.roughnessMap = s.arm;
    } catch {
      m.color.setRGB(0.12, 0.09, 0.07);
    }
    return m;
  };
  const atlas = async (name: string) => {
    const t = await ctx.assets.texture(`textures/foliage/${name}.webp`, true);
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    t.anisotropy = 4;
    return t;
  };
  const C = (r: number, g: number, b: number) => new THREE.Color(r, g, b);
  const [leaves, boughs, oakB, beechB, birchB, spruceB] = await Promise.all([
    atlas("leaves"),
    atlas("spruce"),
    barkMat("oak", C(0.56, 0.5, 0.42), 2),
    barkMat("beech", C(0.58, 0.55, 0.48), 2),
    barkMat("birch", C(0.62, 0.58, 0.52), 1.4),
    barkMat("spruce", C(0.72, 0.6, 0.5), 2),
  ]);
  const species = (
    shape: Shape,
    look: { map: THREE.Texture; color: THREE.Color },
    bark: THREE.MeshStandardMaterial | null,
    pull: number,
    reach = 1,
  ): Species => {
    const leaf = leafGeometries(shape.sprays);
    const height = Math.round(leaf[0].boundingBox!.max.y);
    const own = { uReach: { value: reach }, uPull: { value: pull } };
    // the next leaf mesh lacks the sprays above its share: it may take over once these are gone
    const gone = DETAIL.leafLevels.map(
      (share) => DETAIL.near * (share / ALL) ** (-1 / DETAIL.power),
    );
    const mats = sprayMaterials(look.map, look.color, height, own);
    const levels: Level[] = leaf.map((geometry, l) => ({
      geometry,
      ...mats,
      from: l ? gone[l] : 0,
      to: gone[l + 1] ?? DETAIL.card[1],
      leafy: true,
    }));
    if (bark)
      shape.wood.forEach((geometry, l) =>
        levels.push({
          geometry,
          ...woodMaterials(bark, l, height, own),
          from: l ? DETAIL.wood[l - 1][0] : 0,
          to: (DETAIL.wood[l] ?? DETAIL.card)[1],
          leafy: false,
        }),
      );
    const card = bakeCard(
      ctx.renderer,
      leaf[leaf.length - 1],
      look,
      bark ? { geometry: shape.wood[2], material: bark } : null,
      own,
    );
    return { reach, levels, card };
  };
  const broad = (
    o: Broad,
    bark: THREE.MeshStandardMaterial | null,
    reach = 1,
  ) =>
    species(
      broadleaf(o),
      { map: leaves, color: C(0.95, 0.77, 1.02) },
      bark,
      (0.3 * o.size) / o.rx,
      reach,
    );
  const oak: Broad = {
    seed: 17,
    trunkR: 0.54,
    bare: 2.3,
    top: 7.2,
    centre: 6.3,
    rx: 5.2,
    ry: 3.9,
    tips: 92,
    sprays: 15,
    size: 1.15,
    lift: 0.25,
    sag: 0.12,
    lean: 0.7,
    cells: [2, 3],
    tint: [1.0, 0.98, 0.9],
  };
  return {
    oakA: broad(oak, oakB),
    oakB: broad(
      {
        ...oak,
        seed: 29,
        trunkR: 0.47,
        bare: 2.0,
        top: 6.8,
        centre: 5.8,
        rx: 4.3,
        ry: 3.8,
        tips: 80,
        lean: 1.3,
        tint: [1.06, 0.97, 0.82],
      },
      oakB,
    ),
    beech: broad(
      {
        seed: 11,
        trunkR: 0.36,
        bare: 2.9,
        top: 9.4,
        centre: 7.0,
        rx: 3.9,
        ry: 4.4,
        tips: 88,
        sprays: 15,
        size: 1.0,
        lift: 0.35,
        sag: 0.1,
        lean: 0.5,
        cells: [0, 1],
        tint: [0.98, 1.0, 0.95],
      },
      beechB,
    ),
    birch: broad(
      {
        seed: 23,
        trunkR: 0.21,
        bare: 3.4,
        top: 12.0,
        centre: 8.2,
        rx: 2.3,
        ry: 4.9,
        tips: 58,
        sprays: 13,
        size: 1.05,
        lift: -0.55,
        sag: 0.35,
        lean: 0.7,
        cells: [4, 5],
        tint: [1.0, 1.0, 0.9],
      },
      birchB,
    ),
    spruce: species(
      spruce(),
      { map: boughs, color: C(1.35, 1.3, 1.15) },
      spruceB,
      0.1,
    ),
    bush: broad(
      {
        seed: 37,
        trunkR: 0.08,
        bare: 0.2,
        top: 0.9,
        centre: 0.8,
        rx: 1.65,
        ry: 1.0,
        tips: 30,
        sprays: 12,
        size: 0.72,
        lift: 0.12,
        sag: 0.12,
        lean: 0.1,
        cells: [6, 7],
        tint: [0.95, 1.0, 0.92],
      },
      null,
      1.35,
    ),
  };
}

/* ---------------- cards ---------------- */

/** Views round the tree in a card's picture: columns, rows. */
const VIEWS = [4, 2];
const VIEW_PX = 256;

/**
 * Pictures of a tree from all sides, as its last mesh level shows it: albedo with the baked
 * shading, and the normals to light it with. The card turns to the camera and shows the view
 * that fits, so a mesh dissolves into a picture of itself.
 */
function bakeCard(
  renderer: THREE.WebGLRenderer,
  leaves: THREE.BufferGeometry,
  look: { map: THREE.Texture; color: THREE.Color },
  wood: {
    geometry: THREE.BufferGeometry;
    material: THREE.MeshStandardMaterial;
  } | null,
  own: Uniforms,
): Species["card"] {
  const box = leaves.boundingBox!;
  const reach = Math.max(-box.min.x, box.max.x, -box.min.z, box.max.z);
  // room for the grown sprays and a clear border
  const W = 2 * (reach + 0.4);
  const H = box.max.y + 0.7;
  const seen = (DETAIL.card[0] + DETAIL.card[1]) / 2;
  const [cols, rows] = VIEWS;
  const count = cols * rows;
  const tw = Math.min(VIEW_PX, Math.ceil((VIEW_PX * W) / H / 16) * 16);
  const size: [number, number] = [tw * cols, VIEW_PX * rows];

  const scene = new THREE.Scene();
  const temp: THREE.Material[] = [];
  const normals = { value: 0 };
  const add = (
    geometry: THREE.BufferGeometry,
    src: { map: THREE.Texture | null; color: THREE.Color },
    leafy: boolean,
  ) => {
    const m = new THREE.MeshBasicMaterial({
      map: src.map,
      color: src.color,
      alphaTest: leafy ? 0.4 : 0,
      side: THREE.DoubleSide,
      vertexColors: true,
    });
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, own, { uNormals: normals });
      sh.vertexShader = sh.vertexShader
        .replace(
          "#include <common>",
          `#include <common>\nvarying vec3 vN;\nvarying vec3 vP;\n${leafy ? SPRAY_VS : ""}`,
        )
        .replace(
          "#include <begin_vertex>",
          `vec3 transformed = ${leafy ? `sprayMove(position, ${f1(seen)}, ${f1(ALL)}, 1.0)` : "position"};\nvN = normal;\nvP = transformed;`,
        );
      sh.fragmentShader = sh.fragmentShader
        .replace(
          "#include <common>",
          "#include <common>\nvarying vec3 vN;\nvarying vec3 vP;\nuniform float uNormals;",
        )
        .replace(
          "#include <map_fragment>",
          leafy
            ? `#include <map_fragment>
              vec3 gn = normalize(cross(dFdx(vP), dFdy(vP)));
              diffuseColor.a *= smoothstep(0.1, 0.45, abs(dot(gn, vec3(viewMatrix[0].z, viewMatrix[1].z, viewMatrix[2].z))));`
            : "#include <map_fragment>",
        )
        .replace(
          "#include <opaque_fragment>",
          `#include <opaque_fragment>
          if (uNormals > 0.5) gl_FragColor = vec4(normalize(vN) * 0.5 + 0.5, 1.0);
          else gl_FragColor = vec4(outgoingLight${leafy ? "" : " * 0.75"}, 1.0);`,
        );
    };
    m.customProgramCacheKey = () => `card-bake${leafy}`;
    temp.push(m);
    const mesh = new THREE.Mesh(geometry, m);
    mesh.frustumCulled = false;
    scene.add(mesh);
  };
  add(leaves, look, true);
  if (wood) add(wood.geometry, wood.material, false);

  const cam = new THREE.OrthographicCamera(-W / 2, W / 2, H, 0, 0.1, 100);
  const flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quadMat = new THREE.MeshBasicMaterial({ blending: THREE.NoBlending });
  quadMat.toneMapped = false;
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), quadMat);
  const prevTarget = renderer.getRenderTarget();
  const prevColor = renderer.getClearColor(new THREE.Color());
  const prevAlpha = renderer.getClearAlpha();
  const take = (space: THREE.ColorSpace, clear: THREE.Color) => {
    // smoothed in a target of its own, which is freed right away: only the picture stays
    const smooth = new THREE.WebGLRenderTarget(...size, { samples: 4 });
    smooth.texture.colorSpace = space;
    smooth.scissorTest = true;
    renderer.setClearColor(clear, 0);
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      const at = [(i % cols) * tw, Math.floor(i / cols) * VIEW_PX] as const;
      smooth.viewport.set(...at, tw, VIEW_PX);
      smooth.scissor.set(...at, tw, VIEW_PX);
      cam.position.set(Math.sin(a) * 50, 0, Math.cos(a) * 50);
      cam.rotation.set(0, a, 0);
      renderer.setRenderTarget(smooth);
      renderer.clear();
      renderer.render(scene, cam);
    }
    const rt = new THREE.WebGLRenderTarget(...size, {
      depthBuffer: false,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
    });
    rt.texture.colorSpace = space;
    quadMat.map = smooth.texture;
    renderer.setRenderTarget(rt);
    renderer.render(quad, flat);
    smooth.dispose();
    return rt.texture;
  };
  // transparent texels carry a leaf-green so mipmaps do not fringe black
  const albedo = take(
    THREE.SRGBColorSpace,
    new THREE.Color(0.035, 0.055, 0.018),
  );
  normals.value = 1;
  const normal = take(THREE.NoColorSpace, new THREE.Color(0.5, 0.85, 0.5));
  renderer.setRenderTarget(prevTarget);
  renderer.setClearColor(prevColor, prevAlpha);
  for (const m of [...temp, quadMat]) m.dispose();
  quad.geometry.dispose();

  const geometry = new THREE.PlaneGeometry(W, H);
  geometry.translate(0, H / 2, 0);
  const material = new THREE.MeshPhysicalMaterial({
    specularIntensity: 0,
    map: albedo,
    alphaTest: 0.4,
    alphaToCoverage: true,
    roughness: 1,
    metalness: 0,
    envMapIntensity: 0.35,
    // the card turns with the camera, which mirrors its winding in the water
    side: THREE.DoubleSide,
  });
  material.name = "tree_card";
  const uBand = band(DETAIL.card, null);
  material.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, own, {
      uTreeEye: treeEye,
      uBand,
      uNormalMap: { value: normal },
    });
    const grid = `vec2(${cols}.0, ${rows}.0)`;
    sh.vertexShader = sh.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        ${DISTANCE_VS}
        varying vec4 vViews;
        varying float vNext;
        varying vec2 vTurn;
        vec2 viewUv(float i) {
          i = mod(i, ${count}.0);
          return (vec2(mod(i, ${cols}.0), floor(i / ${cols}.0)) + uv) / ${grid};
        }`,
      )
      .replace(
        "#include <begin_vertex>",
        `vSeen = seenFrom(instanceMatrix[3].xz);
        // towards the camera, as the tree sees it
        vec3 toCam = cameraPosition - instanceMatrix[3].xyz;
        toCam.y = 0.0;
        vec2 to = normalize((toCam * mat3(instanceMatrix)).xz + vec2(0.0, 1e-5));
        vec3 transformed = vec3(to.y, 0.0, -to.x) * position.x + vec3(0.0, position.y, 0.0);
        // still a mesh: no card
        if (vSeen < ${f1(DETAIL.card[0])}) transformed = vec3(0.0);
        float turn = atan(to.x, to.y) * ${f1(count / (Math.PI * 2))} + ${count}.0;
        vNext = smoothstep(0.3, 0.7, fract(turn));
        vViews = vec4(viewUv(floor(turn)), viewUv(floor(turn) + 1.0));
        vTurn = normalize(vec2(instanceMatrix[0].x, -instanceMatrix[0].z));`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        ${DISSOLVE_FS}
        varying vec4 vViews;
        varying float vNext;
        varying vec2 vTurn;
        uniform sampler2D uNormalMap;`,
      )
      .replace(
        "#include <lights_physical_pars_fragment>",
        LEAF_LIGHT + CROWN_SHADE,
      )
      .replace("#include <lights_fragment_begin>", crownLights())
      .replace(
        "#include <map_fragment>",
        `dissolve();
        diffuseColor *= mix(texture2D(map, vViews.xy, -1.0), texture2D(map, vViews.zw, -1.0), vNext);
        vec2 px = vViews.xy * vec2(textureSize(map, 0));
        float lod = 0.5 * log2(max(dot(dFdx(px), dFdx(px)), dot(dFdy(px), dFdy(px))));
        diffuseColor.a *= 1.0 + clamp(lod, 0.0, 6.0) * 0.06;`,
      )
      .replace(
        "#include <normal_fragment_begin>",
        `vec3 nT = texture2D(uNormalMap, vNext > 0.5 ? vViews.zw : vViews.xy).xyz * 2.0 - 1.0;
        nT.xz = vec2(vTurn.x * nT.x + vTurn.y * nT.z, vTurn.x * nT.z - vTurn.y * nT.x);
        float faceDirection = 1.0;
        vec3 normal = normalize(mat3(viewMatrix) * nT);
        vec3 nonPerturbedNormal = normal;`,
      );
  };
  material.customProgramCacheKey = () => "tree-card";
  return { geometry, material };
}

/* ---------------- trees in the world ---------------- */

/** All trees of one kind. Each stands in the meshes its distance calls for, nearest first. */
export class TreeField {
  readonly n: number;
  private xs: Float32Array;
  private zs: Float32Array;
  private seen: Float32Array;
  private mats: Float32Array;
  private tints: Float32Array;
  private near: number[] = [];
  private slots: { level: Level; mesh: THREE.InstancedMesh }[] = [];
  private far: number;

  constructor(
    private sp: Species,
    list: THREE.Matrix4[],
    colors: THREE.Color[],
    o: {
      group: THREE.Group;
      name: string;
      cast: boolean;
      /** arrows and rays pass between leaves, only wood stops them */
      solid?: THREE.Object3D[];
    },
  ) {
    const n = (this.n = list.length);
    this.xs = new Float32Array(n);
    this.zs = new Float32Array(n);
    this.seen = new Float32Array(n);
    this.mats = new Float32Array(n * 16);
    this.tints = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      list[i].toArray(this.mats, i * 16);
      colors[i].toArray(this.tints, i * 3);
      this.xs[i] = list[i].elements[12];
      this.zs[i] = list[i].elements[14];
    }
    const bound = new THREE.Sphere(V(0, 40, 0), 1e3);
    const mesh = (
      geometry: THREE.BufferGeometry,
      material: THREE.Material,
      name: string,
    ) => {
      const im = new THREE.InstancedMesh(geometry, material, n);
      im.instanceColor = new THREE.InstancedBufferAttribute(
        new Float32Array(n * 3),
        3,
      );
      im.frustumCulled = false;
      im.boundingSphere = bound;
      im.receiveShadow = true;
      im.name = `${o.name}_${name}`;
      o.group.add(im);
      return im;
    };
    sp.levels.forEach((level, l) => {
      const im = mesh(level.geometry, level.material, `L${l}`);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.instanceColor!.setUsage(THREE.DynamicDrawUsage);
      im.count = 0;
      im.castShadow = o.cast;
      im.customDepthMaterial = level.shadow;
      const { casting } = level.geometry.userData;
      if (casting) {
        im.onBeforeShadow = () => level.geometry.setDrawRange(0, casting);
        im.onAfterShadow = () => level.geometry.setDrawRange(0, Infinity);
      }
      // near trees first, they hide much of what is behind them
      im.renderOrder = level.from < 20 ? -3 : level.from < 40 ? -2 : -1;
      if (!level.leafy) o.solid?.push(im);
      this.slots.push({ level, mesh: im });
    });
    // every tree has its card all the time, folded up while the meshes stand in
    const cards = mesh(sp.card.geometry, sp.card.material, "far");
    cards.receiveShadow = false;
    cards.instanceMatrix.array.set(this.mats);
    cards.instanceColor!.array.set(this.tints);
    this.far = DETAIL.card[1];
  }

  /** How crowded it is round a place: trees within 45 m, the near ones counting more. */
  crowd(x: number, z: number): number {
    let sum = 0;
    for (let i = 0; i < this.n; i++) {
      const dx = this.xs[i] - x;
      const dz = this.zs[i] - z;
      const k = 1 - (dx * dx + dz * dz) / 2025;
      if (k > 0) sum += k * k;
    }
    return sum;
  }

  /** Hand out the meshes for the current `treeEye`. */
  assign(): void {
    const eye = treeEye.value;
    const scale = eye.w * this.sp.reach;
    // the levels must fit until the next call, wherever the player goes
    const spare = 2.5 * DETAIL.step * scale;
    const { n, xs, zs, seen, near } = this;
    near.length = 0;
    for (let i = 0; i < n; i++) {
      seen[i] = Math.hypot(xs[i] - eye.x, zs[i] - eye.z) * scale;
      if (seen[i] < this.far + spare) near.push(i);
    }
    // the depth test then skips the leaves behind the first ones
    near.sort((a, b) => seen[a] - seen[b]);
    for (const { level, mesh } of this.slots) {
      const m = mesh.instanceMatrix;
      const c = mesh.instanceColor!;
      // one leaf mesh does at any distance, the nearer of two as it holds more; branches overlap
      // while one dissolves into the next
      const from = level.from && level.from + (level.leafy ? spare : -spare);
      const to = level.to + spare;
      let k = 0;
      for (const i of near) {
        if (seen[i] < from) continue;
        if (seen[i] >= to) break;
        (m.array as Float32Array).set(
          this.mats.subarray(i * 16, i * 16 + 16),
          k * 16,
        );
        (c.array as Float32Array).set(
          this.tints.subarray(i * 3, i * 3 + 3),
          k * 3,
        );
        k++;
      }
      mesh.count = k;
      if (!k) continue;
      m.clearUpdateRanges();
      m.addUpdateRange(0, k * 16);
      m.needsUpdate = true;
      c.clearUpdateRanges();
      c.addUpdateRange(0, k * 3);
      c.needsUpdate = true;
    }
  }
}

/** Trees in thick forest thin out earlier: this many round the player still cost nothing extra. */
const CROWD = 14;

/** Keeps the detail of all trees in step with the player, one field per frame. */
export class TreeDetail {
  private fields: TreeField[];
  private turn = 0;
  private at = new THREE.Vector4(1e9);

  constructor(
    private camera: THREE.PerspectiveCamera,
    /** full-grown trees, and bushes and the like */
    private trees: TreeField[],
    bushes: TreeField[],
  ) {
    this.fields = [...trees, ...bushes];
  }

  update(): void {
    const { x, y, z } = this.camera.position;
    let crowd = 0;
    for (const f of this.trees) crowd += f.crowd(x, z);
    const zoom = Math.tan((this.camera.fov * Math.PI) / 360) / 0.7;
    const w =
      THREE.MathUtils.clamp((crowd / CROWD) ** 0.4, 1, 1.7) *
      clamp(zoom, 0.55, 1);
    const eye = treeEye.value.set(x, y, z, w);
    const { at, fields } = this;
    const moved = Math.hypot(x - at.x, z - at.z);
    if (moved > 8 || Math.abs(w / at.w - 1) > 0.06) {
      for (const f of fields) f.assign();
      this.turn = 0;
      at.copy(eye);
    } else if (this.turn) fields[--this.turn].assign();
    else if (moved > DETAIL.step) {
      this.turn = fields.length;
      at.copy(eye);
    }
  }
}
