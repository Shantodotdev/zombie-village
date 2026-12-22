import * as THREE from "three";
import { clone } from "three/examples/jsm/utils/SkeletonUtils.js";
import type { GameContext } from "../../core/types";
import { buildRagdollRig, type RagdollRig } from "../physics/ragdoll";
import { Anatomy } from "../zombies/anatomy";
import { borrow } from "../zombies/borrow";
import { irisLook, irisTools } from "./iris";
import type { Act, Tool } from "./roster";

export interface Body {
  source: THREE.Object3D;
  clips: Map<Act, THREE.AnimationClip>;
  /** Ground speed (m/s) at which the feet of the walk and run clips do not slide. */
  pace: { walk: number; run: number };
  rig: RagdollRig | null;
  /** How it comes apart; null when the skeleton is not the expected one. */
  anatomy: Anatomy | null;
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
  pick: "work",
  bind: "sit",
  lay: "cower",
  light: "wave",
  crawl: "cower",
};

/** Measured per person: ground speed of the walk and run clips, and how a tool sits in hand_r. */
const FIT: Record<
  string,
  {
    walk: number;
    run: number;
    grip: [number, number, number];
    turn: [number, number, number, number];
  }
> = {
  bram: {
    walk: 1.34,
    run: 4.06,
    grip: [-0.0257, 0.1124, 0.0155],
    turn: [0.1971, -0.2556, -0.6421, 0.6953],
  },
  elsa: {
    walk: 1.3,
    run: 4.05,
    grip: [-0.0262, 0.0806, 0.0185],
    turn: [0.2192, -0.2674, -0.6341, 0.6916],
  },
  iris: {
    walk: 1.29,
    run: 3.94,
    grip: [-0.0255, 0.0762, 0.0191],
    turn: [0.2135, -0.2636, -0.6362, 0.693],
  },
  marta: {
    walk: 1.23,
    run: 3.66,
    grip: [-0.0257, 0.0834, 0.0172],
    turn: [0.2143, -0.2729, -0.6351, 0.6901],
  },
  osric: {
    walk: 1.21,
    run: 3.61,
    grip: [-0.0243, 0.0989, 0.0153],
    turn: [0.1957, -0.2657, -0.6423, 0.6918],
  },
  tomas: {
    walk: 1.3,
    run: 3.98,
    grip: [-0.025, 0.1056, 0.0157],
    turn: [0.1948, -0.2575, -0.6426, 0.6949],
  },
  wren: {
    walk: 1.33,
    run: 4.19,
    grip: [-0.0256, 0.0983, 0.0162],
    turn: [0.2051, -0.2645, -0.6389, 0.6926],
  },
};

/** Lay a tool into the right hand. */
export function fitTool(id: string, tool: THREE.Object3D): void {
  const f = FIT[id] ?? FIT.tomas!;
  tool.position.fromArray(f.grip);
  tool.quaternion.fromArray(f.turn);
  tool.scale.setScalar(1);
}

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
  const hair = id === "iris" ? await irisLook(ctx, skin, cloth) : cloth;
  const source = clone(gl.scene);
  source.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh)
      m.material = m.name.includes("cloth")
        ? cloth
        : m.name.includes("hair")
          ? hair
          : skin;
  });
  const body = finish(source, gl.animations, FIT[id]);
  // the way the legless come on over the ground is also how one gets up from a fall
  const crawl = await borrow(ctx, "zombies/human/human_farmer.glb", "crawl");
  if (crawl) body.clips.set("crawl", crawl(gl.scene));
  return body;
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

function finish(
  source: THREE.Object3D,
  anims: THREE.AnimationClip[],
  pace = { walk: 1.3, run: 4 },
): Body {
  source.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(source, true);
  source.position.y -= box.min.y;
  source.updateMatrixWorld(true);
  const clips = new Map<Act, THREE.AnimationClip>();
  for (const c of anims) clips.set(c.name as Act, c);
  for (const [k, v] of Object.entries(FALLBACK) as [Act, Act][])
    if (!clips.has(k) && clips.has(v)) clips.set(k, clips.get(v)!);
  const rig = buildRagdollRig(source);
  const anatomy = rig && new Anatomy(source);
  return { source, clips, pace, rig, anatomy: anatomy?.ok ? anatomy : null };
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
  try {
    Object.assign(out, await irisTools(ctx));
  } catch (err) {
    console.warn("[villagers] Owalis has nothing to carry", err);
  }
  return out;
}
