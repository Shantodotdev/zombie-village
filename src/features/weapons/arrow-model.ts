import * as THREE from "three";
import type { GameContext } from "../../core/types";
import { buildArrowProcedural } from "./models";

/** Tip at the origin, flying towards -Z, end of the nock at +Z * ARROW_LEN. */
export const ARROW_LEN = 0.72;

/**
 * models/weapons/arrow.glb (tools/weapons/build_arrow.py). Both meshes carry `aFar`: the plain
 * colour of each part, used instead of the texture from a few metres on, and in w which part it
 * is (0 wood, 0.5 iron, 1 feather).
 */
export interface ArrowModel {
  near: THREE.BufferGeometry;
  far: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
  /** What the head does to wood, plaster and earth: three cells side by side. */
  mark: THREE.Texture | null;
}

export async function loadArrowModel(ctx: GameContext): Promise<ArrowModel> {
  const mark = await ctx.assets
    .texture("models/weapons/arrow_mark.webp", true)
    .catch(() => null);
  if (mark) {
    mark.wrapS = mark.wrapT = THREE.ClampToEdgeWrapping;
    mark.needsUpdate = true;
  }
  try {
    const gltf = await ctx.assets.gltf("models/weapons/arrow.glb");
    const get = (name: string) => {
      const m = gltf.scene.getObjectByName(name) as THREE.Mesh | undefined;
      const far = m?.geometry.getAttribute("_far");
      if (!m || !far) throw new Error("arrow.glb: missing " + name);
      m.geometry.setAttribute("aFar", far);
      return m;
    };
    const near = get("arrow");
    const far = get("arrow_far");
    const material = near.material as THREE.MeshStandardMaterial;
    // seen along its length: keep the grain and the thread sharp
    for (const t of [material.map, material.normalMap, material.roughnessMap])
      if (t) t.anisotropy = 8;
    return { near: near.geometry, far: far.geometry, material, mark };
  } catch (err) {
    console.warn("[arrows] plain model", err);
    const m = buildArrowProcedural(ARROW_LEN) as THREE.Mesh;
    const col = m.geometry.getAttribute("color");
    const far = new Float32Array(col.count * 4);
    for (let i = 0; i < col.count; i++)
      far.set([col.getX(i), col.getY(i), col.getZ(i), 0], i * 4);
    m.geometry.setAttribute("aFar", new THREE.BufferAttribute(far, 4));
    return {
      near: m.geometry,
      far: m.geometry,
      material: m.material as THREE.MeshStandardMaterial,
      mark,
    };
  }
}
