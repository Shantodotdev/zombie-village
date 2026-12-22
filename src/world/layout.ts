/**
 * The village map, shared by every world module so they agree on where things are.
 * World units are metres. Origin is the village square. +x = east, -z = north, y = up.
 * The walkable area is a 300 x 300 m square (|x|,|z| <= PLAY_HALF); a forest ring fills the edge.
 */

export const MAP_HALF = 200; // terrain extends to here (beyond the play area, for the horizon)
export const PLAY_HALF = 145; // invisible wall
export const FOREST_INNER = 115; // dense tree ring starts here (distance from origin, square-ish)

export interface HouseSpot {
  x: number;
  z: number;
  /** rotation.y in radians; the front door faces local +z */
  rot: number;
  /** footprint width (x) and depth (z) in metres */
  w: number;
  d: number;
  style: "cottage" | "thatched" | "barn" | "shed";
}

export const HOUSES: HouseSpot[] = [
  { x: -24, z: -16, rot: 0.35, w: 9, d: 7, style: "cottage" },
  { x: 20, z: -22, rot: -0.4, w: 8, d: 6, style: "thatched" },
  { x: 30, z: 10, rot: -1.6, w: 10, d: 7, style: "cottage" },
  { x: -30, z: 16, rot: 1.9, w: 8, d: 6, style: "thatched" },
  { x: 6, z: 32, rot: 3.1, w: 9, d: 7, style: "cottage" },
  { x: -6, z: -44, rot: 0.05, w: 7, d: 5, style: "shed" },
  { x: 58, z: -18, rot: -1.57, w: 16, d: 11, style: "barn" },
];

/** Fenced cow pasture, axis-aligned rectangle. Gate on the west side at z = gateZ. */
export const PASTURE = {
  x0: 40,
  x1: 100,
  z0: -85,
  z1: -32,
  gateZ: -55,
  gateWidth: 4,
};

/** Small fenced vegetable gardens next to some houses (axis-aligned). */
export const GARDENS = [
  { x0: -40, x1: -30, z0: -26, z1: -18 },
  { x0: 36, x1: 46, z0: 16, z1: 26 },
];

/** Ploughed crop field (farm furrows), axis-aligned. */
export const CROP_FIELD = { x0: -105, x1: -55, z0: -95, z1: -45 };

/** The pond: irregular ellipse. Water surface y = POND.waterY relative to terrain base. */
export const POND = { x: -62, z: 42, rx: 20, rz: 14, depth: 2.2, rot: 0.4 };

/**
 * The river: flows from the west edge to the east edge south of the village, and the lane crosses
 * it on the bridge. Points run downstream and x always grows (riverShape.ts relies on that).
 */
export const RIVER = {
  pts: [
    [-215, 107.5],
    [-180, 95.9],
    [-148, 86.9],
    [-112, 97.3],
    [-78, 91.1],
    [-50, 73.6],
    [-26, 66.7],
    [-1, 70.7],
    [26, 74.8],
    [54, 72.6],
    [80, 58.4],
    [108, 46.5],
    [142, 55.7],
    [180, 52.9],
    [215, 59.8],
  ] as [number, number][],
  /** Mean width at the water line, in metres; riverShape.ts varies it along the way. */
  width: 21,
  /** Mid-stream depth. Nowhere but along its banks can a person stand in it. */
  depth: 3.4,
};

/** Timber bridge where the lane crosses the river. Local +z runs along the lane (south). */
export const BRIDGE = { x: -2.1, z: 70.5, rot: -0.197, length: 28, width: 3.6 };

/** Watermill on the north bank; its wheel side (local +z) faces the river. */
export const MILL = { x: 30, z: 60.2, rot: 0.05, w: 7, d: 6 };

/** Dirt paths as polylines (x,z pairs). Width in metres. */
export const PATHS: { pts: [number, number][]; width: number }[] = [
  // main north-south lane through the village
  {
    pts: [
      [4, -150],
      [0, -90],
      [-4, -50],
      [0, 0],
      [4, 40],
      [-6, 90],
      [0, 150],
    ],
    width: 4,
  },
  // to the barn and pasture gate
  {
    pts: [
      [0, -6],
      [22, -10],
      [40, -16],
      [48, -18],
    ],
    width: 3,
  },
  {
    pts: [
      [40, -16],
      [38, -40],
      [40, -55],
    ],
    width: 2.5,
  },
  // to the pond
  {
    pts: [
      [0, 6],
      [-20, 20],
      [-40, 34],
      [-48, 40],
    ],
    width: 2.5,
  },
  // to the crop field
  {
    pts: [
      [-4, -30],
      [-30, -40],
      [-55, -60],
    ],
    width: 2.5,
  },
];

/** Village square: round dirt area at the origin. */
export const SQUARE = { x: 0, z: 0, r: 11 };

/** Where the player starts. */
export const PLAYER_SPAWN = { x: 2, z: 8 };

/** Zombies spawn on this ring (inside the forest edge) and walk in. */
export const ZOMBIE_SPAWN_RING = { r: 125, count: 16 };

/** Keep scattered trees/rocks out of these circles (x, z, radius). */
export const CLEARINGS: [number, number, number][] = [
  [0, 0, 55], // village core
  [POND.x, POND.z, 26],
  [(PASTURE.x0 + PASTURE.x1) / 2, (PASTURE.z0 + PASTURE.z1) / 2, 42],
  [
    (CROP_FIELD.x0 + CROP_FIELD.x1) / 2,
    (CROP_FIELD.z0 + CROP_FIELD.z1) / 2,
    38,
  ],
];
