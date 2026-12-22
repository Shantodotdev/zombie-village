import type { GameContext, System } from "../core/types";

/** Sheep, pigs and the village dog. */
export async function createLivestock(_ctx: GameContext): Promise<System> {
  return { update() {} };
}
