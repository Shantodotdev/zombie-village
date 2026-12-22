import type { GameContext } from "../../core/types";
import { CROP_FIELD, GARDENS, HOUSES, SQUARE } from "../ground/layout";

/** Where free-roaming animals may go; shared by all of them. */
export interface Ground {
  /** Room to walk: nothing solid, no water, inside the range. */
  free(x: number, z: number, r: number): boolean;
  /** A place to stop at: not in the crops, nor in front of a door or on the fire. */
  stopping(x: number, z: number, r?: number): boolean;
  /** Nothing in the way of a straight walk, bar what one can step round. */
  open(ax: number, az: number, bx: number, bz: number, r?: number): boolean;
}

/** `R` = half-size (m) of the square around the village they keep to. */
export function createGround(ctx: GameContext, R: number): Ground {
  const probe = { x: 0, z: 0 };

  /** Room to walk: nothing solid, no water, inside the range. */
  function free(x: number, z: number, r: number): boolean {
    if (Math.abs(x) > R - r || Math.abs(z) > R - r) return false;
    if (ctx.terrain.waterAt(x, z) !== null) return false;
    probe.x = x;
    probe.z = z;
    return !ctx.collision.resolve(probe, r);
  }

  /** A place to stop at: not in the crops, nor in front of a door or on the fire. */
  function stopping(x: number, z: number, r = 1.1): boolean {
    for (const f of [CROP_FIELD, ...GARDENS])
      if (x > f.x0 - 1.5 && x < f.x1 + 1.5 && z > f.z0 - 1.5 && z < f.z1 + 1.5)
        return false;
    if (Math.hypot(x - SQUARE.x, z - SQUARE.z) < 6) return false;
    for (const h of HOUSES) {
      const dx = x - h.x;
      const dz = z - h.z;
      const out = dx * Math.sin(h.rot) + dz * Math.cos(h.rot);
      const side = dx * Math.cos(h.rot) - dz * Math.sin(h.rot);
      if (out > 0 && out < h.d / 2 + 6 && Math.abs(side) < h.w / 2 + 1)
        return false;
    }
    return free(x, z, r);
  }

  /** Nothing in the way of a straight walk, bar what one can step round. */
  function open(
    ax: number,
    az: number,
    bx: number,
    bz: number,
    r = 0.5,
  ): boolean {
    const n = Math.ceil(Math.hypot(bx - ax, bz - az) / 1.5);
    let blocked = 0;
    for (let i = 1; i < n; i++) {
      const k = i / n;
      if (free(ax + (bx - ax) * k, az + (bz - az) * k, r)) blocked = 0;
      else if (++blocked > 1) return false;
    }
    return true;
  }

  return { free, stopping, open };
}
