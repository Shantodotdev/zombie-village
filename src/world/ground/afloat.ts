import type { TerrainQuery } from "../../core/types";

/**
 * What carries a body at (x, z): the ground, or, where the water is deeper than `sink`, the water,
 * with the feet that far below its surface. `y` is where the feet are now (above or under a deck).
 */
export function footing(
  terrain: TerrainQuery,
  x: number,
  z: number,
  y: number,
  sink: number,
): number {
  const g = terrain.heightAt(x, z, y);
  const w = terrain.waterAt(x, z, y);
  return w === null ? g : Math.max(g, w - sink);
}
