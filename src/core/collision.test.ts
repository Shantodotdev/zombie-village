import { describe, expect, test } from "vitest";
import { CollisionWorld } from "./collision";

describe("resolve", () => {
  test("pushes a walker out of a turned box, square to its wall", () => {
    const world = new CollisionWorld(100);
    world.addBox(10, 0, 3, 1, Math.PI / 2); // now 3 m along z, 1 m along x
    const pos = { x: 8.8, z: 0.5 };

    expect(world.resolve(pos, 0.4)).toBe(true);
    expect(pos.x).toBeCloseTo(8.6);
    expect(pos.z).toBeCloseTo(0.5);
  });

  test("gets someone out who stands in the middle of a box", () => {
    const world = new CollisionWorld(100);
    world.addBox(0, 0, 3, 1, 0);
    const pos = { x: 0.2, z: 0 };

    world.resolve(pos, 0.4);
    expect(Math.abs(pos.z)).toBeCloseTo(1.4);
  });

  test("keeps everyone inside the play area", () => {
    const pos = { x: 200, z: -200 };
    new CollisionWorld(145).resolve(pos, 0.5);
    expect(pos).toEqual({ x: 144.5, z: -144.5 });
  });

  test("forgets an obstacle that was removed", () => {
    const world = new CollisionWorld(100);
    const door = world.addBox(0, 0, 1, 0.1, 0);
    expect(world.isFree(0, 0, 0.3)).toBe(false);
    world.remove(door);
    expect(world.isFree(0, 0, 0.3)).toBe(true);
  });
});

describe("obstacles over and under the bridge", () => {
  const world = new CollisionWorld(100);
  const railing = world.addCircle(0, 0, 1);
  railing.span = { from: 1 };
  const pier = world.addCircle(20, 0, 1);
  pier.span = { to: 1 };

  test("a railing stops only who walks on the deck", () => {
    expect(world.resolve({ x: 0.5, z: 0 }, 0.3, 2)).toBe(true);
    expect(world.resolve({ x: 0.5, z: 0 }, 0.3, 0)).toBe(false);
  });

  test("a pier stops only who swims below, and nobody who gives no height", () => {
    expect(world.resolve({ x: 20.5, z: 0 }, 0.3, 0)).toBe(true);
    expect(world.resolve({ x: 20.5, z: 0 }, 0.3, 2)).toBe(false);
    expect(world.resolve({ x: 20.5, z: 0 }, 0.3)).toBe(false);
  });
});
