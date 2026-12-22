import type * as THREE from "three";
import type { Collider } from "../../core/collision";

/** A loose object of the village (barrel, crate, ...) drawn as one slot of its instanced meshes. */
export interface Movable {
  id: string;
  meshes: THREE.InstancedMesh[];
  index: number;
  /** Placement at load; the physics writes later poses into the instanced meshes. */
  matrix: THREE.Matrix4;
  /** Unscaled model bounds. */
  box: THREE.Box3;
  scale: number;
  /** Placeholder that kept the scenery scatter away; dropped once physics takes over. */
  holder: Collider | null;
}

export interface MovableSpec {
  /** kg */
  mass: number;
  shape: "cylinder" | "box";
  friction: number;
  restitution: number;
  /** Fraction of the volume that must be under water to float (relative density). */
  density: number;
}

/** Models that are simulated instead of being fixed scenery. */
export const MOVABLE: Record<string, MovableSpec> = {
  wooden_barrel_01: {
    mass: 34,
    shape: "cylinder",
    friction: 0.6,
    restitution: 0.15,
    density: 0.35,
  },
  wooden_barrel_02: {
    mass: 34,
    shape: "cylinder",
    friction: 0.6,
    restitution: 0.15,
    density: 0.35,
  },
  wooden_crate_01: {
    mass: 11,
    shape: "box",
    friction: 0.7,
    restitution: 0.12,
    density: 0.4,
  },
  wooden_bucket_01: {
    mass: 3,
    shape: "cylinder",
    friction: 0.55,
    restitution: 0.2,
    density: 0.5,
  },
  wicker_basket_01: {
    mass: 1.6,
    shape: "box",
    friction: 0.8,
    restitution: 0.1,
    density: 0.3,
  },
};

/** Filled by the village props, consumed by createPhysics. */
export const movables: Movable[] = [];
