import { Vector3 } from "three";
import type { BeastCoat, BeastLook } from "./beast-model";
import type { BeastShape } from "./beast-rig";

/** Looks and proportions of the sheep, pigs and dog; the models come from tools/animals/. */

export type BeastName = "sheep" | "pig" | "dog";

export const LOOKS: Record<BeastName, BeastLook> = {
  sheep: {
    tile: 6.2,
    mudLine: 0.32,
    belly: [new Vector3(0, 0.52, -0.1), new Vector3(0.32, 0.3, 0.4)],
    sheen: 0.05,
    hair: 0.8,
  },
  pig: {
    tile: 5,
    mudLine: 0.42,
    belly: [new Vector3(0, 0.42, -0.1), new Vector3(0.36, 0.34, 0.45)],
    sheen: 0.03,
    hair: 0.25,
  },
  dog: {
    tile: 6,
    mudLine: 0.16,
    belly: [new Vector3(0, 0.38, 0.03), new Vector3(0.2, 0.2, 0.26)],
    sheen: 0.035,
    hair: 1,
  },
};

export const SHAPES: Record<BeastName, BeastShape> = {
  sheep: {
    graze: [1.35, 0.45, -1.0],
    alert: [-0.28, -0.16, 0.34],
    face: [-0.67, 0.74],
    eye: [0.92, 0.1, 0.36],
    belly: [0.27, 0.27],
    toe: 0.035,
    dip: 0.025,
    stretchNeck: 0.22,
    tail: "hang",
    stretch: false,
    droop: 0.1,
    root: false,
    breath: 0.5,
    swell: 0.008,
  },
  pig: {
    graze: [0.62, 0.28, 0.05],
    alert: [-0.14, -0.08, 0.04],
    face: [-0.49, 0.87],
    eye: [0.8, 0.14, 0.58],
    belly: [0.17, 0.17],
    toe: 0.035,
    dip: 0.02,
    stretchNeck: 0.05,
    tail: "curl",
    stretch: false,
    droop: 0,
    root: true,
    breath: 0.45,
    swell: 0.009,
  },
  dog: {
    graze: [1.2, 0.5, -0.75],
    alert: [-0.3, -0.18, 0.42],
    face: [-0.26, 0.965],
    eye: [0.6, 0.06, 0.79],
    belly: [0.235, 0.255],
    toe: 0.032,
    dip: 0.02,
    stretchNeck: 0.15,
    tail: "plume",
    stretch: true,
    droop: 0,
    root: false,
    breath: 0.55,
    swell: 0.006,
  },
};

const wool = { base: 0xcebfa2, second: [0x8f7a5c, 0.45], nose: 0.3 } as const;

/** Two breeds of sheep: dark faced and pale faced; lambs are cleaner. */
export const SHEEP: Record<
  "dark" | "pale" | "lambDark" | "lambPale",
  BeastCoat
> = {
  dark: {
    ...wool,
    second: [0x8f7a5c, 0.5],
    first: [0x231d18, 1],
    nose: 0.8,
    mud: 0.95,
  },
  pale: {
    ...wool,
    second: [0x9a8360, 0.4],
    first: [0xbfae92, 1],
    mud: 0.9,
  },
  lambDark: {
    base: 0xddd3bf,
    second: [0xa08c6c, 0.2],
    first: [0x2b231d, 1],
    nose: 0.7,
    mud: 0.6,
  },
  lambPale: {
    base: 0xe0d7c4,
    second: [0xa08c6c, 0.2],
    first: [0xcfc0a6, 1],
    nose: 0,
    mud: 0.6,
  },
};

export const PIGS: BeastCoat[] = [
  {
    base: 0xcf9784,
    first: [0x2b2220, 0],
    second: [0x2b2220, 0],
    nose: 0,
    mud: 1.05,
  },
  {
    base: 0xc99181,
    first: [0x2b2220, 0.95],
    second: [0x2b2220, 0],
    nose: 0.35,
    mud: 0.95,
  },
  {
    base: 0xd3a08c,
    first: [0x3a2b26, 0],
    second: [0x3a2b26, 0.9],
    nose: 0.1,
    mud: 1.1,
  },
  {
    base: 0xc48f7a,
    first: [0x33281f, 0.9],
    second: [0x33281f, 0.85],
    nose: 0.5,
    mud: 1,
  },
];

export const DOG: BeastCoat = {
  base: 0x241c17,
  first: [0xd8cfbf, 1],
  second: [0x86501f, 0.95],
  nose: 0,
  mud: 0.6,
};
