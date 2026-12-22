import type * as THREE from "three";

/** What a zombie can go after besides the player: a villager in the open, or the door of a home. */
export interface Prey {
  /** Where to stand to reach it. */
  readonly position: THREE.Vector3;
  /** Still worth going for. */
  readonly valid: boolean;
  readonly isDoor: boolean;
  /** Horizontal direction out of the wall a door is in. */
  readonly out?: THREE.Vector3;
  /** Paths leading there, or null to walk straight at it. */
  readonly field: Int32Array | null;
  hurt(amount: number, from: THREE.Vector3): void;
}
