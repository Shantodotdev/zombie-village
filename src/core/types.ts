import type * as THREE from "three";
import type { EventBus } from "./events";
import type { CollisionWorld } from "./collision";
import type { Crowd } from "./crowd";
import type { Assets } from "./assets";
import type { Physics } from "../features/physics/physics";
import type { Doors } from "../features/village/doors";
import type { NavField } from "../features/zombies/navfield";
import type { Gore } from "../features/zombies/limbs";
import type { HerdMember } from "../features/animals/cows";
import type { Villagers } from "../features/villagers/villagers";

/** Anything updated every frame. `dt` is seconds since last frame (clamped), `time` is seconds since start. */
export interface System {
  update(dt: number, time: number): void;
  dispose?(): void;
}

export type DayPhase = "day" | "dusk" | "night" | "dawn";

/** Written by the env module (src/features/sky), read by everyone else. */
export interface TimeOfDay {
  phase: DayPhase;
  /** Seconds elapsed inside the current phase. */
  phaseTime: number;
  /** Length in seconds of the current phase. */
  phaseLength: number;
  /** 0 = full day, 1 = full night. Smoothly animated through dusk and dawn. */
  nightFactor: number;
  /**
   * 0..1: how bad this night has become. Low after nightfall, 1 shortly before dawn, gone at
   * sunrise; later nights start higher. Drives light, sounds and the dead.
   */
  horror: number;
  /** Normalized direction pointing TO the sun (y < 0 when below horizon). */
  sunDir: THREE.Vector3;
  /** Normalized direction pointing TO the moon. */
  moonDir: THREE.Vector3;
  /** 1-based count of nights started so far (0 during the first day). */
  nightNumber: number;
  /** Debug/testing: jump to a phase. */
  skipTo(phase: DayPhase): void;
  /** Debug/testing: multiply time speed. */
  timeScale: number;
}

/** Implemented by src/features/ground/terrain.ts. */
export interface TerrainQuery {
  /**
   * Ground height (world y) at x,z; in water, the height of the bed. On the bridge it is the deck,
   * unless `y` says that the feet are below it.
   */
  heightAt(x: number, z: number, y?: number): number;
  /** World-space ground normal at x,z (writes into `out`). */
  normalAt(x: number, z: number, out: THREE.Vector3): THREE.Vector3;
  /** Water surface height if (x,z) is in the pond or the river, otherwise null. */
  waterAt(x: number, z: number, y?: number): number | null;
  /** The terrain mesh (for arrow raycasts). */
  mesh: THREE.Object3D;
}

export interface PlayerState {
  position: THREE.Vector3;
  /** Camera forward direction. */
  forward: THREE.Vector3;
  health: number;
  maxHealth: number;
  alive: boolean;
  /** Called by zombies when they hit the player. */
  damage(amount: number, from: THREE.Vector3): void;
}

/** Something arrows and knife can hit (zombies). */
export interface Damageable {
  /** Root object; raycasts are done against `hitMeshes`. */
  root: THREE.Object3D;
  hitMeshes: THREE.Object3D[];
  alive: boolean;
  /** `hitPoint` in world space; `isHead` true if the hit is in the head zone. Returns true if killed by this hit. */
  takeHit(
    amount: number,
    hitPoint: THREE.Vector3,
    dir: THREE.Vector3,
    isHead: boolean,
    by?: "arrow" | "blade",
  ): boolean;
  /** World y of the top of the head and head radius, used to detect head shots. */
  headPosition(out: THREE.Vector3): THREE.Vector3;
  headRadius: number;
  /** Set on fire, if it can burn; `at` is where it catches. */
  ignite?(at?: THREE.Vector3): void;
}

export interface Quality {
  shadowMapSize: number;
  grassDensity: number;
  pixelRatio: number;
  maxZombies: number;
}

export interface GameContext {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  events: EventBus;
  assets: Assets;
  collision: CollisionWorld;
  /** Everybody that moves and takes up room. */
  crowd: Crowd;
  /** Rigid bodies (loose props, ragdolls). Missing if the physics engine failed to load. */
  physics?: Physics;
  /** Front doors of the homes. */
  doors?: Doors;
  /** Walking routes, set by the zombies module. */
  nav?: NavField;
  /** The cows, for whoever wants to walk up to one. */
  herd?: HerdMember[];
  /** Blood and remains, set by the zombies module. */
  gore?: Gore;
  /** The people to protect. */
  villagers?: Villagers;
  quality: Quality;
  /** Root DOM element for UI overlays. */
  uiRoot: HTMLElement;
  /** Set by modules during startup in this order: terrain, time, player. */
  terrain: TerrainQuery;
  time: TimeOfDay;
  player: PlayerState;
  /** Everything arrows/knife can damage. Zombies register and unregister themselves. */
  damageables: Set<Damageable>;
  /** Objects arrows should stop on (houses, fences, trees, terrain). Static world modules push into this. */
  solidMeshes: THREE.Object3D[];
  /** Post-processing hook set by env: modules can register a callback to run before render. */
  beforeRender: Array<(dt: number) => void>;
  /** Things not in the scene yet (pooled, spawned later) that the warm-up should draw once. */
  warm: THREE.Object3D[];
  /** True while pointer is locked and game is running. */
  playing: boolean;
}
