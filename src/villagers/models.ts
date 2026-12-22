import * as THREE from "three";
import { clone } from "three/examples/jsm/utils/SkeletonUtils.js";
import type { GameContext } from "../core/types";
import { buildRagdollRig, type RagdollRig } from "../physics/ragdoll";
import type { Act, Tool } from "./roster";

export interface Body {
  source: THREE.Object3D;
  clips: Map<Act, THREE.AnimationClip>;
  /** Ground speed (m/s) at which the feet of the walk and run clips do not slide. */
  pace: { walk: number; run: number };
  rig: RagdollRig | null;
}

/** Stand-ins when a clip is missing. */
const FALLBACK: Partial<Record<Act, Act>> = {
  idle2: "idle",
  chop: "idle",
  hoe: "idle",
  draw: "idle",
  work: "idle",
  sit: "idle",
  cower: "idle",
  wave: "idle",
  pet: "idle",
  hit: "idle",
  run: "walk",
};

export const PACE = { walk: 1.3, run: 4 };

export async function loadBody(ctx: GameContext, id: string): Promise<Body> {
  const dir = "villagers/";
  const [gl, sd, sn, sa, cd, cn, ca] = await Promise.all([
    ctx.assets.gltf(`${dir}${id}.glb`),
    ctx.assets.texture(`${dir}${id}_skin_diff.jpg`, true),
    ctx.assets.texture(`${dir}${id}_skin_nor.jpg`, false),
    ctx.assets.texture(`${dir}${id}_skin_arm.jpg`, false),
    ctx.assets.texture(`${dir}${id}_cloth_diff.webp`, true),
    ctx.assets.texture(`${dir}${id}_cloth_nor.jpg`, false),
    ctx.assets.texture(`${dir}${id}_cloth_arm.jpg`, false),
  ]);
  for (const t of [sd, sn, sa, cd, cn, ca]) {
    t.flipY = false; // glTF uv convention
    t.anisotropy = 4;
    t.needsUpdate = true;
  }
  const skin = new THREE.MeshPhysicalMaterial({
    map: sd,
    normalMap: sn,
    aoMap: sa,
    aoMapIntensity: 0.4,
    roughnessMap: sa,
    roughness: 1,
    metalness: 0,
    envMapIntensity: 0.7,
    // light bleeding through living skin: a soft warm rim
    sheen: 0.25,
    sheenRoughness: 0.5,
    sheenColor: new THREE.Color(0.55, 0.18, 0.1),
  });
  const cloth = new THREE.MeshStandardMaterial({
    map: cd,
    normalMap: cn,
    roughnessMap: ca,
    metalnessMap: ca,
    roughness: 1,
    metalness: 1,
    alphaTest: 0.5,
    side: THREE.DoubleSide,
    envMapIntensity: 0.6,
  });
  const source = clone(gl.scene);
  source.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) m.material = m.name.includes("cloth") ? cloth : skin;
  });
  return finish(source, gl.animations);
}

/** Any other humanoid with the same skeleton, while the real people are missing. */
export async function loadStandIn(ctx: GameContext): Promise<Body> {
  const gl = await ctx.assets.gltf("zombies/human/human_farmer.glb");
  const source = clone(gl.scene);
  const skin = new THREE.MeshStandardMaterial({ color: 0xb98a6c });
  const cloth = new THREE.MeshStandardMaterial({
    color: 0x6a5a48,
    side: THREE.DoubleSide,
  });
  source.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) m.material = m.name.includes("cloth") ? cloth : skin;
  });
  return finish(source, gl.animations);
}

function finish(source: THREE.Object3D, anims: THREE.AnimationClip[]): Body {
  source.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(source, true);
  source.position.y -= box.min.y;
  source.updateMatrixWorld(true);
  const clips = new Map<Act, THREE.AnimationClip>();
  for (const c of anims) clips.set(c.name as Act, c);
  for (const [k, v] of Object.entries(FALLBACK) as [Act, Act][])
    if (!clips.has(k) && clips.has(v)) clips.set(k, clips.get(v)!);
  return { source, clips, pace: PACE, rig: buildRagdollRig(source) };
}

export interface ToolFit {
  mesh: THREE.Object3D;
  bone: string;
  position: [number, number, number];
  rotation: [number, number, number];
}

export async function loadTools(
  ctx: GameContext,
): Promise<Partial<Record<Tool, THREE.Object3D>>> {
  const out: Partial<Record<Tool, THREE.Object3D>> = {};
  try {
    const gl = await ctx.assets.gltf("villagers/tools.glb");
    for (const n of ["axe", "hoe", "bucket"] as Tool[]) {
      const o = gl.scene.getObjectByName(n);
      if (o) out[n] = o;
    }
  } catch (err) {
    console.warn("[villagers] no tools", err);
  }
  return out;
}
