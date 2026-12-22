import { BRIDGE, MILL, PLAY_HALF } from "../ground/layout";
import { getGround } from "../ground/ground";
import { bankAt } from "../ground/river-bed";
import { hash2, smoothstep, valueNoise } from "../ground/noise";
import { RIVER_LINE } from "../ground/river-shape";

/** Stones that break the river's surface: the scatter puts them there, the water flows round them. */
export interface RiverStone {
  x: number;
  z: number;
  /** Radius at the water line, in metres. */
  r: number;
  /** How far the top stands out of the water. */
  top: number;
  /** Depth of the water around it. */
  deep: number;
}

let stones: RiverStone[] | null = null;

export function riverStones(): readonly RiverStone[] {
  if (stones) return stones;
  const out: RiverStone[] = [];
  const { waterY, heightAt } = getGround();
  RIVER_LINE.forEach((m, i) => {
    if (Math.abs(m.x) > PLAY_HALF + 25) return;
    // free water under the bridge and at the mill wheel
    const nearBridge = Math.hypot(m.x - BRIDGE.x, m.z - BRIDGE.z);
    if (nearBridge < BRIDGE.length / 2 || Math.abs(m.x - MILL.x) < 11) return;
    // they gather at the riffles, where the bed lies high
    const riffle =
      1 - smoothstep(0.25, 0.6, valueNoise(m.along * 0.05, 5.5, 23));
    const n = hash2(i, 1, 91) < 0.13 + 0.55 * riffle ? 1 : 0;
    const more = n && hash2(i, 2, 91) < 0.45 ? 2 : n;
    for (let k = 0; k < more; k++) {
      const r = (q: number) => hash2(i * 7 + k, q, 92);
      const side = r(1) * 2 - 1;
      const off = side * (0.35 + 0.65 * Math.abs(side)) * m.half * 1.02;
      const x = m.x - m.dz * off + (r(2) - 0.5);
      const z = m.z + m.dx * off;
      const b = bankAt(x, z);
      if (!b || b.d > 0.3) continue;
      // only a boulder is tall enough to stand in the deep
      const deep = Math.max(0, waterY - heightAt(x, z));
      const size =
        deep < 0.75
          ? 0.15 + 0.5 * Math.pow(r(3), 2)
          : 0.75 + 0.95 * Math.pow(r(3), 1.5);
      if (deep > 2.7 || (deep >= 0.75 && r(5) > 0.12 + 0.4 * riffle)) continue;
      if (out.some((o) => Math.hypot(o.x - x, o.z - z) < o.r + size + 0.25))
        continue;
      out.push({ x, z, r: size, top: size * (0.35 + 0.4 * r(4)), deep });
    }
  });
  return (stones = out);
}
