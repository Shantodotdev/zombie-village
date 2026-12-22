import * as THREE from "three";
import type { GameContext } from "../../core/types";
import { POND } from "../ground/layout";

/** What a villager's body can do. Missing clips fall back to a similar one. */
export type Act =
  | "idle"
  | "idle2"
  | "walk"
  | "run"
  | "chop"
  | "hoe"
  | "draw"
  | "sit"
  | "work"
  | "cower"
  | "wave"
  | "hit"
  | "pet"
  | "pick"
  | "bind"
  | "lay"
  | "light"
  | "crawl";

export type Tool =
  "axe" | "hoe" | "bucket" | "basket" | "wreath" | "posy" | "lantern";

export interface Spot {
  x: number;
  z: number;
  /** Which way to face while busy. */
  yaw: number;
  act: Act;
  tool?: Tool;
  /** Seconds spent there, more or less. */
  stay: number;
  /** Seat of a bench: the body is moved onto it. */
  seat?: { x: number; z: number };
  /** Said in "Elsa is still out ...". */
  where?: string;
}

export type Job =
  | "Fletcher"
  | "Healer"
  | "Farmer"
  | "Cowherd"
  | "Woodcutter"
  | "Water carrier"
  | "Lamplighter";

export interface Person {
  id: string;
  name: string;
  job: Job;
  /** Index in HOUSES. */
  home: number;
  /** Pitch of the voice, 1 = low. */
  voice: number;
  walk: number;
  run: number;
  day: Spot[];
  /** Where this person may lose track of time. */
  far: Spot;
  /** Done between the evening bell and nightfall, in this order, before going home. */
  evening?: Spot[];
  /** Said once a day to the player who comes near. */
  lines?: string[];
}

const face = (x: number, z: number, tx: number, tz: number) =>
  Math.atan2(tx - x, tz - z);

/** Seat on the bench of a picnic table; side -1 or 1, along -0.5..0.5 of its length. */
function bench(
  tx: number,
  tz: number,
  rot: number,
  side: number,
  along: number,
): Spot {
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  const at = (lx: number, lz: number) => ({
    x: tx + lx * c + lz * s,
    z: tz - lx * s + lz * c,
  });
  const seat = at(side * 0.72, along * 1.6);
  const by = at(side * 1.55, along * 1.6);
  return {
    ...by,
    yaw: face(seat.x, seat.z, at(0, along * 1.6).x, at(0, along * 1.6).z),
    act: "sit",
    stay: 26,
    seat,
  };
}

/** The same seat with the back to the table. */
const outward = (s: Spot, act: Act, more: Partial<Spot> = {}): Spot => ({
  ...s,
  yaw: s.yaw + Math.PI,
  act,
  ...more,
});

const T1 = [4.8, 2.4, 0.45] as const;
const T2 = [-5.5, 3.6, -0.5] as const;
const WELL = [-7.2, -7.4] as const;
const STUMP = [12.3, -2.6] as const;

const at = (
  x: number,
  z: number,
  look: readonly [number, number, ...number[]],
  act: Act,
  stay: number,
  more: Partial<Spot> = {},
): Spot => ({ x, z, yaw: face(x, z, look[0], look[1]), act, stay, ...more });

export const PEOPLE: Person[] = [
  {
    id: "tomas",
    name: "Tomas",
    job: "Fletcher",
    home: 4,
    voice: 1,
    walk: 1.25,
    run: 3.4,
    day: [
      at(5.65, 4.17, T1, "work", 40),
      bench(...T1, 1, -0.25),
      at(9.3, -3.4, [10.8, -4.6], "idle2", 12),
    ],
    far: at(-4.6, 70, [-40, 60], "idle2", 60, {
      where: "on the south lane",
    }),
  },
  {
    id: "marta",
    name: "Marta",
    job: "Healer",
    home: 1,
    voice: 1.55,
    walk: 1.2,
    run: 3.2,
    day: [
      at(-6.44, 5.32, T2, "work", 34),
      at(17.5, -12.5, [20, -22], "idle2", 14),
      bench(...T2, 1, 0.25),
    ],
    far: at(POND.x + 23, POND.z - 6, [POND.x, POND.z], "idle2", 60, {
      where: "gathering herbs by the pond",
    }),
  },
  {
    id: "osric",
    name: "Osric",
    job: "Farmer",
    home: 0,
    voice: 0.9,
    walk: 1.1,
    run: 2.9,
    day: [
      at(-29, -25, [-36, -25], "hoe", 40, { tool: "hoe" }),
      bench(...T2, -1, -0.2),
      at(-29, -19.5, [-36, -20], "hoe", 30, { tool: "hoe" }),
    ],
    far: at(-57.5, -60, [-80, -66], "hoe", 60, {
      tool: "hoe",
      where: "out in the field",
    }),
  },
  {
    id: "elsa",
    name: "Elsa",
    job: "Cowherd",
    home: 2,
    voice: 1.75,
    walk: 1.35,
    run: 3.8,
    day: [
      at(44.5, -53, [60, -56], "pet", 40),
      at(37.4, 0.5, [40, -8], "idle", 14, { tool: "bucket" }),
      at(48.6, -13.5, [58, -18], "work", 20),
    ],
    far: at(58, -58, [80, -64], "pet", 60, { where: "with the cows" }),
  },
  {
    id: "bram",
    name: "Bram",
    job: "Woodcutter",
    home: 3,
    voice: 0.85,
    walk: 1.3,
    run: 3.3,
    day: [
      at(12.3, -1.7, STUMP, "chop", 40, { tool: "axe" }),
      at(-1.6, 1.6, [0, -0.5], "idle2", 12),
      bench(...T1, -1, 0.2),
    ],
    far: at(3.6, -78, [30, -90], "chop", 60, {
      tool: "axe",
      where: "cutting wood on the north lane",
    }),
  },
  {
    id: "wren",
    name: "Wren",
    job: "Water carrier",
    home: 4,
    voice: 1.35,
    walk: 1.45,
    run: 4,
    day: [
      at(-6.2, -5.7, WELL, "draw", 22),
      at(3.4, 24.5, [6, 32], "idle", 9, { tool: "bucket" }),
      at(-14.5, -10, [-24, -16], "idle2", 9, { tool: "bucket" }),
      at(18, 10.5, [30, 10], "idle", 8, { tool: "bucket" }),
    ],
    far: at(POND.x + 20, POND.z + 10, [POND.x, POND.z], "idle", 60, {
      tool: "bucket",
      where: "at the pond",
    }),
  },
];

/** Facing the lamp that hangs at (x, z), an arm's length away from it. */
const lamp = (x: number, z: number, ox: number, oz: number): Spot =>
  at(x + ox, z + oz, [x, z], "light", 2.4, { tool: "lantern" });

PEOPLE.push({
  id: "iris",
  name: "Owalis",
  job: "Lamplighter",
  home: 1,
  voice: 1.7,
  walk: 1.4,
  run: 3.7,
  day: [
    outward(bench(...T2, 1, -0.28), "bind", { tool: "wreath", stay: 30 }),
    at(8, 57.8, [6.5, 65.7], "pick", 26, { tool: "basket" }),
    at(-8.3, -5.4, WELL, "lay", 13, { tool: "basket" }),
    at(17.4, 25.4, [20, 30], "pick", 20, { tool: "basket" }),
  ],
  far: at(41, 63.4, [41.6, 69], "pick", 60, {
    tool: "basket",
    where: "picking flowers by the mill",
  }),
  evening: [
    lamp(0, 7.1, 0.35, -0.95),
    lamp(-6.1, 0, 0.95, 0.35),
    lamp(0, -7.6, -0.35, 0.95),
    lamp(6.1, -3, -0.95, -0.35),
    // her own lantern stays beside the lane that leads to her door
    at(11.4, -8.8, [11.7, -9.6], "lay", 1.7, { tool: "lantern" }),
  ],
  lines: [
    "Good day! The bank is full of cornflowers this morning.",
    "Oh, it's you. I was hoping you'd come by.",
    "Mind the daisies, they're only just open.",
    "You look tired. Sit with me a while, won't you?",
    "One flower for every lamp, that's what my mother said.",
    "I'll see the lamps are lit tonight. You see to the rest.",
  ],
});

/** Move a spot off anything it landed on. */
export function settle(ctx: GameContext, s: Spot): void {
  for (let r = 0; r <= 3; r += 0.25)
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      const x = s.x + Math.cos(a) * r;
      const z = s.z + Math.sin(a) * r;
      if (!ctx.collision.isFree(x, z, 0.42)) continue;
      s.x = x;
      s.z = z;
      return;
    }
}

export const UP = new THREE.Vector3(0, 1, 0);
