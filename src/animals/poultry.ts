import type { GameContext, System } from "../core/types";

/** Chickens in the yards and ducks on the pond. */
export async function createPoultry(_ctx: GameContext): Promise<System> {
  return { update() {} };
}
