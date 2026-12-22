import type { GameContext, System } from "../core/types";

export async function createBridge(_ctx: GameContext): Promise<System> {
  return { update() {} };
}
