import * as THREE from "three";
import type { GameContext } from "../../core/types";

/**
 * A movement of another character for this one. All of them have the same bones in other
 * proportions: only turns are taken over, and the hips rise and sink by the same share.
 */
export async function borrow(
  ctx: GameContext,
  file: string,
  name: string,
): Promise<((body: THREE.Object3D) => THREE.AnimationClip) | null> {
  try {
    const gl = await ctx.assets.gltf(file);
    const clip = gl.animations.find((c) => c.name === name);
    const hips = gl.scene.getObjectByName("pelvis")?.position.length();
    if (!clip || !hips) return null;
    return (body) => {
      const own = body.getObjectByName("pelvis")?.position.length() ?? hips;
      const tracks = clip.tracks
        .filter(
          (t) => t.name.endsWith(".quaternion") || t.name === "pelvis.position",
        )
        .map((t) => {
          if (t.name !== "pelvis.position") return t;
          const c = t.clone();
          c.values = c.values.map((v) => (v * own) / hips);
          return c;
        });
      return new THREE.AnimationClip(name, clip.duration, tracks);
    };
  } catch {
    return null;
  }
}
