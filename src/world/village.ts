import * as THREE from "three";
import type { GameContext, System } from "../core/types";
import { buildFences } from "./village/fences";
import { buildHouses, type LanternSpot } from "./village/houses";
import { createBonfire } from "./village/bonfire";
import { createNightLights } from "./village/lights";
import { buildProps } from "./village/props";
import { buildScatter, type ScatterOut } from "./village/scatter";
import { loadMats } from "./village/util";

/**
 * Village: houses, barn, fences, props, vegetation scatter (trees/shrubs/rocks/ground cover)
 * and night lights. Every section is isolated so a failure never takes the game down.
 * Tuning knobs: SCATTER (village/scatter.ts), NIGHT (village/lights.ts).
 */
export async function createVillage(ctx: GameContext): Promise<System> {
  const root = new THREE.Group();
  root.name = "village";
  ctx.scene.add(root);
  const systems: System[] = [];
  const lanterns: LanternSpot[] = [];

  const mats = await loadMats(ctx);

  const attempt = async <T>(
    name: string,
    fn: () => Promise<T>,
  ): Promise<T | null> => {
    try {
      return await fn();
    } catch (e) {
      console.error(`[village] ${name} failed`, e);
      return null;
    }
  };

  const houses = await attempt("houses", () => buildHouses(ctx, mats));
  if (houses) {
    root.add(houses.group);
    lanterns.push(...houses.lanterns);
  }
  const fences = await attempt("fences", () => buildFences(ctx, mats));
  if (fences) root.add(fences);

  const props = await attempt("props", () =>
    buildProps(ctx, mats, houses ? houses.lanterns : []),
  );
  if (props) {
    root.add(props.group);
    lanterns.push(...props.lanterns);
  }

  const scatterGroup = new THREE.Group();
  scatterGroup.name = "scatter";
  root.add(scatterGroup);
  const scatter: ScatterOut | null = await attempt("scatter", () =>
    buildScatter(ctx, mats, scatterGroup),
  );
  if (scatter) {
    console.info("[village] models:", scatter.report);
    systems.push(scatter);
  }

  const lightsGroup = new THREE.Group();
  lightsGroup.name = "night_lights";
  root.add(lightsGroup);
  const lights = await attempt("lights", async () =>
    createNightLights(ctx, mats, lanterns, lightsGroup),
  );
  if (lights) systems.push(lights);
  const fire = await attempt("bonfire", async () => createBonfire(ctx, mats));
  if (fire) systems.push(fire);

  return {
    update(dt, time) {
      for (const s of systems) {
        try {
          s.update(dt, time);
        } catch (e) {
          console.error("[village] update failed", e);
          systems.splice(systems.indexOf(s), 1);
        }
      }
    },
    dispose() {
      for (const s of systems) s.dispose?.();
      ctx.scene.remove(root);
    },
  };
}
