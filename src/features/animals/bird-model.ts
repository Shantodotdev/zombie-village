import * as THREE from "three";
import type { Assets } from "../../core/assets";

/**
 * The bird models and how they are drawn. Every bird of one plumage is an instance of one mesh;
 * its joints are rows of a small float texture that birdRig.ts fills in, so a whole flock costs
 * a draw call. The assets come from tools/animals/ (birds_shape, birds_build, birds_paint).
 */

/** Moving parts, in the order the model file uses. */
export const PART = {
  body: 0,
  neck1: 1,
  neck2: 2,
  neck3: 3,
  head: 4,
  jaw: 5,
  wattle: 6,
  tail: 7,
  wingL: 8,
  wingR: 9,
  drumL: 10,
  shankL: 11,
  footL: 12,
  toesL: 13,
  drumR: 14,
  shankR: 15,
  footR: 16,
  toesR: 17,
} as const;
const PARTS = 18;
/** Three texels per part and one for the state (wings spread, lids, -, -). */
const TEXELS = PARTS * 3 + 1;
/** Numbers per bird in the pose buffer. */
export const POSE_STRIDE = TEXELS * 4;
export const POSE_STATE = PARTS * 12;

export type Shape = "hen" | "rooster" | "duck";
export type Plumage =
  "brown" | "white" | "speckled" | "rooster" | "drake" | "duck";

export interface BirdShape {
  /** Where each part turns, at rest. */
  joints: THREE.Vector3[];
  neckBase: THREE.Vector3;
  /** Tip of the beak. */
  beak: THREE.Vector3;
  lods: [THREE.BufferGeometry, THREE.BufferGeometry];
}

const LOOKS: Record<
  Plumage,
  { shape: Shape; map: string; nor: string; lid: number }
> = {
  brown: { shape: "hen", map: "hen/brown", nor: "hen/nor", lid: 0x9c5a48 },
  white: { shape: "hen", map: "hen/white", nor: "hen/nor", lid: 0xb07a68 },
  speckled: {
    shape: "hen",
    map: "hen/speckled",
    nor: "hen/nor",
    lid: 0x8a5a4c,
  },
  rooster: {
    shape: "rooster",
    map: "hen/rooster",
    nor: "hen/nor_rooster",
    lid: 0xa04a38,
  },
  drake: { shape: "duck", map: "duck/drake", nor: "duck/nor", lid: 0x4a5c4c },
  duck: { shape: "duck", map: "duck/hen", nor: "duck/nor", lid: 0x9a8566 },
};

const VERT_PARS = /* glsl */ `
attribute vec3 aSkin;
attribute vec3 aOpen;
attribute vec3 aOpenNor;
attribute float aBird;
uniform highp sampler2D uPose;
varying float vBlink;
vec4 birdRow(float part, int k) {
  return texelFetch(uPose, ivec2(int(part + 0.5) * 3 + k, int(aBird + 0.5)), 0);
}
`;

const VERT_NORMAL = /* glsl */ `
vec4 birdState = birdRow(${PARTS}.0, 0);
vBlink = birdState.y;
vec4 bm0 = mix(birdRow(aSkin.x, 0), birdRow(aSkin.y, 0), aSkin.z);
vec4 bm1 = mix(birdRow(aSkin.x, 1), birdRow(aSkin.y, 1), aSkin.z);
vec4 bm2 = mix(birdRow(aSkin.x, 2), birdRow(aSkin.y, 2), aSkin.z);
vec3 birdN = mix(normal, aOpenNor, birdState.x);
vec3 objectNormal = normalize(vec3(dot(bm0.xyz, birdN), dot(bm1.xyz, birdN), dot(bm2.xyz, birdN)));
`;

const VERT_POINT = (own: boolean) => /* glsl */ `
${
  own
    ? `vec4 birdState = birdRow(${PARTS}.0, 0);
vBlink = 0.0;
vec4 bm0 = mix(birdRow(aSkin.x, 0), birdRow(aSkin.y, 0), aSkin.z);
vec4 bm1 = mix(birdRow(aSkin.x, 1), birdRow(aSkin.y, 1), aSkin.z);
vec4 bm2 = mix(birdRow(aSkin.x, 2), birdRow(aSkin.y, 2), aSkin.z);`
    : ""
}
vec4 birdP = vec4(mix(position, aOpen, birdState.x), 1.0);
vec3 transformed = vec3(dot(bm0, birdP), dot(bm1, birdP), dot(bm2, birdP));
`;

const FRAG_PARS = /* glsl */ `
uniform vec3 uLid;
uniform float uMatt;
uniform float uGlint;
varying float vBlink;
`;

const FRAG_COLOR = /* glsl */ `
#include <map_fragment>
// the eye has its own corner of the texture
vec2 eyeAt = (vMapUv * 1024.0 - vec2(707.0, 880.0)) / 70.0 - 1.0;
float birdEye = step(max(abs(eyeAt.x), abs(eyeAt.y)), 1.0);
float lid = birdEye * smoothstep(-0.06, 0.06, eyeAt.y + mix(-1.12, 1.12, vBlink));
diffuseColor.rgb = mix(diffuseColor.rgb, uLid * (0.8 + 0.2 * sin(eyeAt.y * 24.0)), lid);
birdEye *= 1.0 - lid;
float birdRough = texture2D(normalMap, vMapUv).b;
// plumages share one map; only some of them have glossy bodies
birdRough = mix(birdRough, max(birdRough, 0.62), uMatt * step(vMapUv.y, 0.547));
// smooth feathers shine green, and blue where they turn away
float shine = smoothstep(0.42, 0.28, birdRough) * (1.0 - step(0.5, birdEye + lid)) * step(vMapUv.y, 0.86);
{
  float rim = 1.0 - abs(dot(normalize(vNormal), normalize(vViewPosition)));
  vec3 far = vec3(diffuseColor.r * 1.6, diffuseColor.g * 0.62, diffuseColor.g * 1.25 + diffuseColor.b);
  diffuseColor.rgb = mix(diffuseColor.rgb, far, shine * smoothstep(0.35, 0.95, rim) * 0.6);
  diffuseColor.rgb *= 1.0 + shine * 1.1;
}
`;

const FRAG_ROUGH = /* glsl */ `
float roughnessFactor = mix(birdRough, 0.55, lid);
`;
const FRAG_METAL = /* glsl */ `
float metalnessFactor = shine * 0.62;
`;
const FRAG_NORMAL = /* glsl */ `
{
  vec2 t = texture2D(normalMap, vNormalMapUv).xy * 2.0 - 1.0;
  t *= normalScale * (1.0 - birdEye) * (1.0 - lid);
  normal = normalize(tbn * vec3(t, sqrt(max(0.05, 1.0 - dot(t, t)))));
}
`;
const FRAG_GLINT = /* glsl */ `
if (birdEye > 0.5) {
  // a wet eye always catches the sky, whatever the light does
  vec3 toEye = normalize(vViewPosition);
  vec3 sky = normalize((viewMatrix * vec4(0.25, 1.0, 0.15, 0.0)).xyz + toEye * 0.75);
  float g = smoothstep(0.93, 0.98, dot(reflect(-toEye, normal), sky));
  outgoingLight += vec3(0.85, 0.93, 1.0) * g * uGlint;
}
#include <opaque_fragment>
`;

export async function loadShape(
  assets: Assets,
  name: Shape,
): Promise<BirdShape> {
  const gltf = await assets.gltf(`models/${name}.glb`);
  const lods: THREE.BufferGeometry[] = [];
  let extras: Record<string, string> = {};
  for (const lod of [0, 1]) {
    let mesh: THREE.Mesh | undefined;
    gltf.scene.traverse((o) => {
      if (o.name === `${name}_lod${lod}`) mesh = o as THREE.Mesh;
    });
    if (!mesh) throw new Error(`${name}.glb has no lod${lod}`);
    extras = mesh.userData;
    const g = mesh.geometry.clone();
    for (const [from, to] of [
      ["_skin", "aSkin"],
      ["_open", "aOpen"],
      ["_opennor", "aOpenNor"],
    ] as const) {
      g.setAttribute(to, g.getAttribute(from));
      g.deleteAttribute(from);
    }
    lods.push(g);
  }
  const vec = (s: string) =>
    new THREE.Vector3().fromArray(JSON.parse(s) as number[]);
  return {
    joints: (JSON.parse(extras.joints!) as number[][]).map((a) =>
      new THREE.Vector3().fromArray(a),
    ),
    neckBase: vec(extras.neckBase!),
    beak: vec(extras.beak!),
    lods: lods as BirdShape["lods"],
  };
}

interface Batch {
  mesh: THREE.Mesh;
  ids: THREE.InstancedBufferAttribute;
  geo: THREE.InstancedBufferGeometry;
  n: number;
  near: number;
}

/** Draws all birds. `pose` holds POSE_STRIDE numbers for each. */
export class Flock {
  readonly pose: Float32Array;
  readonly glint = { value: 1 };
  private tex: THREE.DataTexture;
  private batches = new Map<Plumage, [Batch, Batch]>();
  private all: Batch[] = [];
  private garbage: { dispose(): void }[] = [];

  constructor(
    private scene: THREE.Scene,
    readonly plumages: Plumage[],
    private shadow: number,
  ) {
    const n = plumages.length;
    this.pose = new Float32Array(POSE_STRIDE * n);
    this.tex = new THREE.DataTexture(
      this.pose,
      TEXELS,
      n,
      THREE.RGBAFormat,
      THREE.FloatType,
    );
    this.tex.needsUpdate = true;
    this.garbage.push(this.tex);
  }

  async build(assets: Assets, shapes: Record<Shape, BirdShape>): Promise<void> {
    const pose = { value: this.tex };
    const depth = new THREE.MeshDepthMaterial({
      side: THREE.DoubleSide,
    });
    depth.onBeforeCompile = (sh) => {
      sh.uniforms.uPose = pose;
      sh.vertexShader = sh.vertexShader
        .replace("#include <common>", "#include <common>" + VERT_PARS)
        .replace("#include <begin_vertex>", VERT_POINT(true));
    };
    depth.customProgramCacheKey = () => "bird-depth";
    this.garbage.push(depth);

    const load = async (path: string, srgb: boolean) => {
      const t = await assets.texture(`textures/${path}.jpg`, srgb);
      if (t.flipY) {
        t.flipY = false; // glTF UV convention
        t.needsUpdate = true;
      }
      return t;
    };
    await Promise.all(
      [...new Set(this.plumages)].map(async (plumage) => {
        const look = LOOKS[plumage];
        const [map, nor] = await Promise.all([
          load(look.map, true),
          load(look.nor, false),
        ]);
        const mat = new THREE.MeshStandardMaterial({
          map,
          normalMap: nor,
          normalScale: new THREE.Vector2(0.9, 0.9),
          side: THREE.DoubleSide,
        });
        mat.name = "bird_" + plumage;
        const lid = { value: new THREE.Color(look.lid) };
        mat.onBeforeCompile = (sh) => {
          Object.assign(sh.uniforms, {
            uPose: pose,
            uLid: lid,
            uMatt: { value: plumage === "duck" ? 1 : 0 },
            uGlint: this.glint,
          });
          sh.vertexShader = sh.vertexShader
            .replace("#include <common>", "#include <common>" + VERT_PARS)
            .replace("#include <beginnormal_vertex>", VERT_NORMAL)
            .replace("#include <begin_vertex>", VERT_POINT(false));
          sh.fragmentShader = sh.fragmentShader
            .replace("#include <common>", "#include <common>" + FRAG_PARS)
            .replace("#include <map_fragment>", FRAG_COLOR)
            .replace("#include <roughnessmap_fragment>", FRAG_ROUGH)
            .replace("#include <metalnessmap_fragment>", FRAG_METAL)
            .replace(
              "#include <lights_physical_fragment>",
              // loose feathers scatter light, they hardly mirror the sky
              "#include <lights_physical_fragment>\nmaterial.specularColor *= mix(0.4, 1.0, max(shine, birdEye));\nmaterial.specularColorBlended = mix(material.specularColor, diffuseColor.rgb, metalnessFactor);",
            )
            .replace("#include <normal_fragment_maps>", FRAG_NORMAL)
            .replace("#include <opaque_fragment>", FRAG_GLINT);
        };
        mat.customProgramCacheKey = () => "bird";
        this.garbage.push(mat);
        const room = this.plumages.filter((p) => p === plumage).length;
        const make = (lod: 0 | 1): Batch => {
          const geo = new THREE.InstancedBufferGeometry();
          const src = shapes[look.shape].lods[lod];
          for (const [k, a] of Object.entries(src.attributes))
            geo.setAttribute(k, a);
          geo.setIndex(src.index);
          const ids = new THREE.InstancedBufferAttribute(
            new Float32Array(room),
            1,
          ).setUsage(THREE.DynamicDrawUsage);
          geo.setAttribute("aBird", ids);
          geo.instanceCount = 0;
          const mesh = new THREE.Mesh(geo, mat);
          mesh.name = `birds_${plumage}_lod${lod}`;
          mesh.customDepthMaterial = depth;
          mesh.frustumCulled = false; // birds are culled one by one
          mesh.receiveShadow = true;
          mesh.visible = false;
          mesh.matrixAutoUpdate = false;
          mesh.raycast = () => {};
          this.scene.add(mesh);
          const b = { mesh, ids, geo, n: 0, near: Infinity };
          this.all.push(b);
          this.garbage.push(geo);
          return b;
        };
        this.batches.set(plumage, [make(0), make(1)]);
      }),
    );
  }

  begin(): void {
    for (const b of this.all) {
      b.n = 0;
      b.near = Infinity;
    }
  }

  /** Draw bird `i` this frame, `d` metres from the camera. */
  show(i: number, d: number, fine: boolean): void {
    const b = this.batches.get(this.plumages[i]!)![fine ? 0 : 1];
    if (b.ids.array[b.n] !== i) {
      b.ids.array[b.n] = i;
      b.ids.needsUpdate = true;
    }
    b.n++;
    if (d < b.near) b.near = d;
  }

  end(posed: boolean): void {
    if (posed) this.tex.needsUpdate = true;
    for (const b of this.all) {
      b.mesh.visible = b.n > 0;
      b.geo.instanceCount = b.n;
      b.mesh.castShadow = b.near < this.shadow;
    }
  }

  dispose(): void {
    for (const b of this.all) this.scene.remove(b.mesh);
    for (const g of this.garbage) g.dispose();
  }
}
