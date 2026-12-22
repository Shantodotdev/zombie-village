import type { GameContext, System } from "../../core/types";
import { getGround } from "../ground/ground";
import { nearest, Threats, type Near } from "./riverlife-course";
import { createDragonflies, createDrift } from "./riverlife-drift";
import { createFish } from "./riverlife-fish";
import { createHeron } from "./riverlife-heron";
import { createMist } from "./riverlife-mist";
import { createRiverSound } from "./riverlife-sound";

/**
 * What lives on the river and what it sounds like: the murmur of the water, mist from dusk to
 * dawn, trout, dragonflies, a heron and drifting leaves. Everything rests while the player is far
 * from the water.
 */
export async function createRiverLife(ctx: GameContext): Promise<System> {
  const near: Near = { i: 0, shore: 1e3 };
  const threats = new Threats(ctx, getGround().waterY);
  type Part = (dt: number, time: number, near: Near) => void;
  const parts: Part[] = [];
  const add = (name: string, make: () => Part) => {
    try {
      parts.push(make());
    } catch (err) {
      console.error(`[river life] ${name} left out`, err);
    }
  };
  add("mist", () => createMist(ctx));
  add("fish", () => createFish(ctx, threats));
  add("heron", () => createHeron(ctx, threats));
  add("drift", () => createDrift(ctx));
  add("dragonflies", () => createDragonflies(ctx));
  const sound = createRiverSound(ctx, getGround().waterY);

  let timer = 0;
  return {
    update(dt, time) {
      timer -= dt;
      if (timer <= 0) {
        timer = 0.1;
        nearest(ctx.camera.position.x, ctx.camera.position.z, near);
      }
      if (near.shore < 90) threats.update(dt);
      for (const f of parts) f(dt, time, near);
      sound(dt, near);
    },
  };
}
