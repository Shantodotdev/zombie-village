import type { GameContext, System } from "../core/types";

export async function createRiverLife(_ctx: GameContext): Promise<System> {
  return { update() {} };
}
