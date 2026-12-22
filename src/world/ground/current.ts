import { RIVER } from "../layout";
import { riverAt } from "./riverShape";

/** Mean speed of the water in mid-stream, in metres a second. */
const MEAN = 1.5;

/**
 * How the water moves at (x, z), in metres a second: fastest in mid-stream and where the banks
 * come close, slow along the shore, still in the pond. The caller knows whether there is water.
 */
export function currentAt(
  x: number,
  z: number,
  out: { x: number; z: number },
): { x: number; z: number } {
  out.x = out.z = 0;
  const r = riverAt(x, z);
  if (!r || r.q >= 1.1) return out;
  const narrow = RIVER.width / 2 / r.mid.half;
  const v = MEAN * narrow * Math.max(0.12, 1 - Math.pow(r.q, 2.4));
  out.x = r.mid.dx * v;
  out.z = r.mid.dz * v;
  return out;
}
