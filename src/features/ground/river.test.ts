import { expect, test } from "vitest";
import { PLAYER } from "../../core/config";
import { currentAt } from "./current";
import { HOUSES, PLAY_HALF, POND, RIVER, SQUARE } from "./layout";
import { RIVER_LINE, riverAt } from "./river-shape";

const inside = RIVER_LINE.filter((s) => Math.abs(s.x) < PLAY_HALF);

test("the course runs downstream with x always growing, as riverAt relies on", () => {
  for (let i = 1; i < RIVER_LINE.length; i++)
    expect(RIVER_LINE[i]!.x).toBeGreaterThan(RIVER_LINE[i - 1]!.x);
});

test("riverAt tells the bank, the shore and dry land", () => {
  for (const s of inside.filter((_, i) => i % 25 === 0)) {
    // `far` metres to the right of the stream
    const at = (far: number) => riverAt(s.x - s.dz * far, s.z + s.dx * far);
    expect(at(0)!.q).toBeCloseTo(0, 1);
    expect(at(s.half)!.q).toBeCloseTo(1, 1);
    expect(at(s.half)!.off).toBeGreaterThan(0);
    expect(at(-s.half)!.off).toBeLessThan(0);
    expect(at(60)).toBeNull();
  }
});

test("it is a real river: nobody can stand in it, and it carries a swimmer off", () => {
  expect(RIVER.depth).toBeGreaterThan(PLAYER.height * 1.5);
  const out = { x: 0, z: 0 };
  for (const s of inside) {
    expect(s.half * 2).toBeGreaterThan(14);
    currentAt(s.x, s.z, out);
    expect(Math.hypot(out.x, out.z)).toBeGreaterThan(1.5);
    expect(out.x * s.dx + out.z * s.dz).toBeGreaterThan(0);
  }
});

test("the pond is still", () => {
  expect(currentAt(POND.x, POND.z, { x: 9, z: 9 })).toEqual({ x: 0, z: 0 });
});

test("no house and no part of the square stands in the river", () => {
  for (const h of [...HOUSES, { ...SQUARE, w: SQUARE.r * 2, d: 0 }]) {
    const spot = riverAt(h.x, h.z);
    if (!spot) continue;
    const reach = Math.hypot(h.w, h.d) / 2;
    expect(Math.abs(spot.off)).toBeGreaterThan(spot.mid.half + reach);
  }
});
