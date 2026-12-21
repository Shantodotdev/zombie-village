import type * as THREE from "three";
import type { DayPhase } from "./types";

/** All game events and their payloads. Add new ones here. */
export interface GameEvents {
  "phase-changed": { phase: DayPhase; nightNumber: number };
  "zombie-killed": { position: THREE.Vector3; headshot: boolean; kind: string };
  /** An arrow or the knife struck a zombie that is still standing. */
  "zombie-hit": { headshot: boolean; kind: string };
  "player-damaged": {
    amount: number;
    health: number;
    /** Where the blow came from. */
    from: THREE.Vector3;
  };
  "player-died": Record<string, never>;
  "night-survived": { nightNumber: number };
  "arrows-changed": { inQuiver: number };
  "weapon-changed": { weapon: "bow" | "knife" };
  "wave-started": { wave: number; count: number };
  "game-start": Record<string, never>;
  "game-restart": Record<string, never>;
}

type Handler<T> = (payload: T) => void;

export class EventBus {
  private handlers = new Map<keyof GameEvents, Set<Handler<never>>>();

  on<K extends keyof GameEvents>(
    name: K,
    fn: Handler<GameEvents[K]>,
  ): () => void {
    let set = this.handlers.get(name);
    if (!set) this.handlers.set(name, (set = new Set()));
    set.add(fn as Handler<never>);
    return () => set!.delete(fn as Handler<never>);
  }

  emit<K extends keyof GameEvents>(name: K, payload: GameEvents[K]): void {
    this.handlers.get(name)?.forEach((fn) => {
      // one faulty listener must not stop the others or the emitter
      try {
        (fn as Handler<GameEvents[K]>)(payload);
      } catch (err) {
        console.error(`[event] ${name} handler failed`, err);
      }
    });
  }
}
