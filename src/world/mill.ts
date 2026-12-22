import type { GameContext, System } from "../core/types";

export async function createMill(_ctx: GameContext): Promise<System> {
  return { update() {} };
}
