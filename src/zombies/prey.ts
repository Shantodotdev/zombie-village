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
  /** Seized: it cannot get away any more, and those who hold it keep at it. */
  readonly held?: boolean;
  /** Dead, and worth staying for. */
  readonly carcass?: boolean;
  /** One who feeds on it at `from` takes another mouthful. */
  gnaw?(from: THREE.Vector3): void;
  /** Whom to go for instead, seen from there: those who ran out, or the door it shut behind it. */
  next?(x: number, z: number): Prey | null;
}
