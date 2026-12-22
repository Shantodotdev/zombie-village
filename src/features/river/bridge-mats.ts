import * as THREE from "three";
import type { GameContext } from "../../core/types";
import { houseMats, type HouseMats } from "../village/house-mats";
import { loadMats, type Mats } from "../village/util";

/**
 * The village's timber and stone for things that stand in the river: dark and slick at the water
 * line, algae just above it, moss higher up. Shared by the bridge and the mill.
 *
 * Static meshes take their height above the river from their own (world space) vertices; `aux.x`
 * above 2 keeps a part drier than that. The turning wheel passes the height in `aux.x`.
 */
const DAMP = (height: string, green: string) => /* glsl */ `
  {
    float hw = ${height};
    vec2 rp = vec2(vHPos.x + vHPos.z * 0.71, vHPos.y + vHPos.z * 0.6 - vHPos.x * 0.23);
    float r1 = hF(rp * 1.9 + 3.0), r2 = hF(rp * 8.0 + 1.0);
    float wob = (r1 - 0.5) * 0.8;
    float damp = 1.0 - smoothstep(0.1, 1.05, hw + wob);
    diffuseColor.rgb *= mix(vec3(1.0), vec3(0.5, 0.51, 0.45), damp * 0.85);
    gWet = 1.0 - smoothstep(0.02, 0.36, hw + wob * 0.35);
    float moss = smoothstep(0.47, 0.63, r1 * 0.5 + r2 * 0.5)
      * (1.0 - smoothstep(0.45, 1.6, hw + wob * 0.6))
      * (0.45 + 0.55 * clamp(vUp + 0.3, 0.0, 1.0)) * (1.0 - gWet * 0.7) * (1.0 - gIron);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.07, 0.092, 0.026) * mix(0.65, 1.5, r2), moss * ${green});
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.034, 0.041, 0.021) * mix(0.7, 1.4, r2), gWet * 0.5);
  }
  #include <roughnessmap_fragment>`;

function dampen(
  base: THREE.MeshStandardMaterial,
  name: string,
  waterY: number,
  moving = false,
): THREE.MeshStandardMaterial {
  const mat = base.clone();
  mat.name = "river_" + name;
  const level = { value: waterY };
  mat.onBeforeCompile = (sh, renderer) => {
    base.onBeforeCompile(sh, renderer);
    sh.uniforms.uRiverY = level;
    sh.vertexShader = sh.vertexShader
      .replace("varying vec3 vHPos;", "varying vec3 vHPos;\nvarying float vUp;")
      .replace("vAux = aux;", "vAux = aux;\nvUp = normal.y;");
    if (moving)
      // the pattern is glued to the wood, not to the world it turns through
      sh.vertexShader = sh.vertexShader.replace(
        "vHPos = (modelMatrix * vec4(position, 1.0)).xyz;",
        "vHPos = position;",
      );
    sh.fragmentShader = sh.fragmentShader
      .replace(
        "varying vec3 vHPos;",
        "varying vec3 vHPos;\nvarying float vUp;\nuniform float uRiverY;\nfloat gWet = 0.0;",
      )
      .replace(
        "#include <roughnessmap_fragment>",
        moving
          ? DAMP("vAux.x", "0.3")
          : DAMP("max(vHPos.y - uRiverY, vAux.x - 2.0)", "0.82"),
      )
      .replace(
        "#include <normal_fragment_begin>",
        `roughnessFactor = mix(roughnessFactor, ${name === "stone" ? "0.5" : "0.34"}, gWet * 0.85);\n#include <normal_fragment_begin>`,
      );
  };
  mat.customProgramCacheKey = () => "river_" + name;
  return mat;
}

export interface RiverMats {
  mats: Mats;
  house: HouseMats;
  timber: THREE.MeshStandardMaterial;
  stone: THREE.MeshStandardMaterial;
  /** Timber of the turning wheel. */
  wheel: THREE.MeshStandardMaterial;
}

let pending: Promise<RiverMats> | null = null;

export function riverMats(
  ctx: GameContext,
  waterY: number,
): Promise<RiverMats> {
  pending ??= loadMats(ctx).then((mats) => {
    const house = houseMats(mats);
    return {
      mats,
      house,
      timber: dampen(house.timber, "timber", waterY),
      stone: dampen(house.stone, "stone", waterY),
      wheel: dampen(house.timber, "wheel", waterY, true),
    };
  });
  return pending;
}
