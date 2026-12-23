import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import type { GameContext, System } from "../../core/types";
import { loadBeast, type BeastCoat } from "./beast-model";
import { BeastRig } from "./beast-rig";
import { DOG, LOOKS, PIGS, SHAPES, SHEEP, type BeastName } from "./beasts";
import { Dog } from "./dog";
import { Flock, Grazer, type FlockRules } from "./flock";
import { Pasture, rand, type Gait, type Roamer } from "./roam";

/**
 * Sheep, pigs and the village dog. They roam freely, run from zombies, make room for the
 * player and cannot be hurt. roam.ts moves them, flock.ts and dog.ts decide, beastRig.ts poses.
 */

const LAMB = 0.55;

const GAIT: Record<BeastName | "lamb", Gait> = {
  sheep: {
    walk: 0.75,
    run: 3.4,
    arc: 0.6,
    accel: 2.2,
    half: 0.3,
    radius: 0.27,
  },
  lamb: {
    walk: 0.8,
    run: 3.1,
    arc: 0.35,
    accel: 3,
    half: 0.16,
    radius: 0.15,
  },
  pig: { walk: 0.7, run: 3, arc: 0.6, accel: 2, half: 0.32, radius: 0.26 },
  // faster than the player runs, or it could not stay with them
  dog: { walk: 1.7, run: 6.8, arc: 0.45, accel: 7, half: 0.24, radius: 0.17 },
};

const FLOCK: FlockRules = {
  kind: "sheep",
  spread: 4.5,
  hop: [8, 20],
  stay: [28, 70],
  fear: 14,
  home: [-10, -10, 60],
  village: false,
};

const DRIFT: FlockRules = {
  kind: "pig",
  spread: 3.2,
  hop: [6, 16],
  stay: [35, 80],
  fear: 12,
  home: [0, 0, 42],
  village: true,
};

export interface Livestock extends System {
  /** Every sheep, pig and the dog, with live positions. */
  animals: readonly Roamer[];
}

export async function createLivestock(ctx: GameContext): Promise<Livestock> {
  const field = new Pasture(ctx, 96);
  const groups: { update(dt: number): void }[] = [];
  let seed = 1;

  async function herd(
    name: BeastName,
    build: (
      make: (coat: BeastCoat, size: number, young?: boolean) => BeastRig,
    ) => void,
  ): Promise<void> {
    try {
      const kit = await loadBeast(ctx.assets, name, LOOKS[name]);
      build(
        (coat, size, young = false) =>
          new BeastRig(
            kit,
            SHAPES[name],
            coat,
            seed++,
            size,
            ctx.terrain,
            cloneSkinned,
            young,
          ),
      );
    } catch (err) {
      console.warn(`[livestock] no ${name}`, err);
    }
  }

  await Promise.all([
    herd("sheep", (make) => {
      const flock = (
        x: number,
        z: number,
        ewes: BeastCoat[],
        lambs: BeastCoat[],
      ) => {
        const f = new Flock(field, { ...FLOCK, home: [x, z, 45] }, x, z);
        const mothers = ewes.map((coat) => {
          const e = new Grazer(make(coat, rand(0.94, 1.06)), GAIT.sheep, null);
          f.add(e);
          return e;
        });
        lambs.forEach((coat, i) =>
          f.add(
            new Grazer(
              make(coat, LAMB * rand(0.95, 1.08), true),
              GAIT.lamb,
              mothers[i % mothers.length]!,
            ),
          ),
        );
        groups.push(f);
      };
      flock(-16, 22, [SHEEP.dark, SHEEP.pale, SHEEP.dark], [SHEEP.lambDark]);
      flock(
        14,
        -34,
        [SHEEP.pale, SHEEP.dark],
        [SHEEP.lambPale, SHEEP.lambDark],
      );
    }),
    herd("pig", (make) => {
      [
        [-30, -8],
        [21, 20],
      ].forEach(([x, z], i) => {
        const f = new Flock(field, DRIFT, x!, z!);
        for (let k = 0; k < 2; k++)
          f.add(
            new Grazer(
              make(PIGS[i * 2 + k]!, rand(0.95, 1.08)),
              GAIT.pig,
              null,
            ),
          );
        groups.push(f);
      });
    }),
    herd("dog", (make) => {
      const dog = new Dog(make(DOG, 1), GAIT.dog, field);
      field.add(dog, 5, 11, rand(-3, 3));
      groups.push(dog);
    }),
  ]);

  return {
    animals: field.all,
    update(dt) {
      if (dt <= 0) return;
      field.watchPlayer(dt);
      for (const g of groups) g.update(dt);
      field.pose(dt);
    },
  };
}
