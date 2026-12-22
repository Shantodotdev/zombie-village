import type { Collider } from "../core/collision";
import { pondPoint, pondQ } from "../world/ground/ground";
import { fbm, hash2 } from "../world/ground/noise";
import { RIVER_LINE, riverAt } from "../world/ground/riverShape";
import {
  BRIDGE,
  CROP_FIELD,
  FOREST_INNER,
  GARDENS,
  HOUSES,
  MILL,
  PASTURE,
  PATHS,
  PLAY_HALF,
  POND,
  SQUARE,
} from "../world/layout";

/** Ink and washes on old paper: the ground of both maps, and the marks set on it. */

export const INK = "#24180e";
export const BONE = "#f3e7c8";
const PAPER = "#c9b082";
const WATER = "#54808c";
const WATER_INK = "#16343f";
const LANE = "#ecdcb0";
const ROOF = "#7a3524";
const PLUM = "#a92c8c";
const RED = "#d8230f";
const GLOW = "#ffc65c";

/** Where the dead of the village are laid (the plot in villagers/graves.ts). */
export const GRAVES = { x: 13, z: 43 };

type C2 = CanvasRenderingContext2D;
type Rect = { x0: number; x1: number; z0: number; z1: number };

export function sheet(w: number, h = w): [HTMLCanvasElement, C2] {
  const el = document.createElement("canvas");
  el.width = Math.max(1, Math.round(w));
  el.height = Math.max(1, Math.round(h));
  return [el, el.getContext("2d")!];
}

/** Stains and fibres, multiplied over everything painted. */
function grain(): HTMLCanvasElement {
  const n = 640;
  const [el, c] = sheet(n);
  const im = c.createImageData(n, n);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const stain = fbm(x / 120, y / 120, 4, 3);
      const spot = Math.max(0, fbm(x / 34, y / 34, 2, 9) - 0.5) * 0.4;
      const v = 0.93 + stain * 0.13 - spot + (hash2(x, y, 5) - 0.5) * 0.075;
      const i = (y * n + x) * 4;
      im.data[i] = Math.min(255, 255 * v);
      im.data[i + 1] = Math.min(255, 250 * v);
      im.data[i + 2] = Math.min(255, 238 * v);
      im.data[i + 3] = 255;
    }
  c.putImageData(im, 0, 0);
  return el;
}

/** A line as a hand draws it: off by some centimetres, never sharp. */
function hand(
  p: Path2D,
  pts: [number, number][],
  shake: number,
  close = false,
) {
  let first = true;
  const n = pts.length - (close ? 0 : 1);
  for (let i = 0; i < n; i++) {
    const [ax, az] = pts[i]!;
    const [bx, bz] = pts[(i + 1) % pts.length]!;
    const k = Math.max(1, Math.round(Math.hypot(bx - ax, bz - az) / 3));
    for (let s = 0; s < k; s++) {
      const x = ax + ((bx - ax) * s) / k;
      const z = az + ((bz - az) * s) / k;
      const dx = fbm(x * 0.3, z * 0.3, 2, 21) * shake;
      const dz = fbm(x * 0.3, z * 0.3, 2, 22) * shake;
      if (first) p.moveTo(x + dx, z + dz);
      else p.lineTo(x + dx, z + dz);
      first = false;
    }
  }
  if (close) p.closePath();
  else p.lineTo(...pts[pts.length - 1]!);
}
const corners = (r: Rect): [number, number][] => [
  [r.x0, r.z0],
  [r.x1, r.z0],
  [r.x1, r.z1],
  [r.x0, r.z1],
];

export function riverPath(): Path2D {
  const p = new Path2D();
  const L = RIVER_LINE;
  for (let i = 0; i < L.length; i++) {
    const s = L[i]!;
    p.lineTo(s.x + s.dz * s.half, s.z - s.dx * s.half);
  }
  for (let i = L.length - 1; i >= 0; i--) {
    const s = L[i]!;
    p.lineTo(s.x - s.dz * s.half, s.z + s.dx * s.half);
  }
  p.closePath();
  return p;
}

function pondPath(q: number): Path2D {
  const p = new Path2D();
  const o = { x: 0, z: 0 };
  for (let i = 0; i < 72; i++) {
    pondPoint((i / 72) * Math.PI * 2, q, o);
    p.lineTo(o.x, o.z);
  }
  p.closePath();
  return p;
}

const wet = (x: number, z: number, by: number) =>
  pondQ(x, z) < 1 + by / POND.rz || (riverAt(x, z)?.q ?? 9) < 1 + by / 4.5;

/**
 * Paints the ground, `half` metres each way from the square, `ppm` pixels to the metre.
 * `bold` is for the small map: thick lines, signs instead of drawings.
 */
export function paintGround(
  half: number,
  ppm: number,
  bold: boolean,
  colliders: readonly Collider[],
): HTMLCanvasElement {
  const [el, c] = sheet(half * 2 * ppm);
  c.scale(ppm, ppm);
  c.translate(half, half);
  c.lineJoin = c.lineCap = "round";
  const w = bold ? 0.62 : 0.3;
  const line = (p: Path2D, width = w, colour = INK) => {
    c.strokeStyle = colour;
    c.lineWidth = width;
    c.stroke(p);
  };
  const wash = (p: Path2D, colour: string, alpha = 1) => {
    c.globalAlpha = alpha;
    c.fillStyle = colour;
    c.fill(p);
    c.globalAlpha = 1;
  };
  c.fillStyle = PAPER;
  c.fillRect(-half, -half, half * 2, half * 2);

  // ---- the forest: a dark wash round the open land
  const wood = new Path2D();
  wood.rect(-half, -half, half * 2, half * 2);
  const inner: [number, number][] = [];
  for (let i = 0; i < 160; i++) {
    const a = (i / 160) * Math.PI * 2;
    const s = Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)));
    const r =
      (FOREST_INNER / s ** 0.82) *
      (1 + 0.07 * fbm(Math.cos(a) * 5, Math.sin(a) * 5, 3, 4));
    inner.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  hand(wood, inner, 0, true);
  c.fillStyle = "#6d7446";
  c.globalAlpha = 0.72;
  c.fill(wood, "evenodd");
  c.globalAlpha = 1;

  // ---- fields
  const pasture = new Path2D();
  hand(pasture, corners(PASTURE), 0.8, true);
  wash(pasture, "#8f9a4c", 0.75);
  const field = new Path2D();
  hand(field, corners(CROP_FIELD), 1.4, true);
  wash(field, "#a9762f", 0.62);
  const furrows = new Path2D();
  for (let z = CROP_FIELD.z0 + 2; z < CROP_FIELD.z1; z += bold ? 5 : 2.6)
    hand(
      furrows,
      [
        [CROP_FIELD.x0 + 1, z],
        [CROP_FIELD.x1 - 1, z],
      ],
      1.4,
    );
  line(furrows, w * 0.8, "#5e3b16");
  line(field, w * 0.9);
  for (const g of GARDENS) {
    const p = new Path2D();
    hand(p, corners(g), 0.4, true);
    wash(p, "#7d8a3c", 0.8);
    const rows = new Path2D();
    for (let x = g.x0 + 1.5; x < g.x1 - 0.5; x += bold ? 2.8 : 1.6)
      hand(
        rows,
        [
          [x, g.z0 + 1],
          [x, g.z1 - 1],
        ],
        0.4,
      );
    line(rows, w * 0.7, "#3e4218");
    line(p, w * 0.8);
  }
  if (!bold) {
    const tufts = new Path2D();
    for (let i = 0; i < 1500; i++) {
      const x = (hash2(i, 1, 31) * 2 - 1) * FOREST_INNER;
      const z = (hash2(i, 2, 31) * 2 - 1) * FOREST_INNER;
      if (wet(x, z, 3) || Math.hypot(x, z) < 14) continue;
      tufts.moveTo(x - 0.5, z - 0.6);
      tufts.lineTo(x - 0.15, z);
      tufts.lineTo(x + 0.05, z - 0.8);
      tufts.moveTo(x + 0.2, z);
      tufts.lineTo(x + 0.55, z - 0.6);
    }
    line(tufts, 0.13, "rgba(60,62,24,.6)");
  }

  // ---- lanes and the square
  const lanes = PATHS.map((l) => {
    const p = new Path2D();
    const pts = l.pts;
    p.moveTo(...pts[0]!);
    for (let i = 1; i < pts.length - 1; i++) {
      const [x, z] = pts[i]!;
      const [nx, nz] = pts[i + 1]!;
      p.quadraticCurveTo(x, z, (x + nx) / 2, (z + nz) / 2);
    }
    p.lineTo(...pts[pts.length - 1]!);
    return { p, width: l.width };
  });
  const square = new Path2D();
  square.arc(SQUARE.x, SQUARE.z, SQUARE.r * 0.95, 0, Math.PI * 2);
  c.lineCap = "butt";
  const widen = bold ? 0.7 : 0;
  for (const l of lanes) line(l.p, l.width + widen + w * 2, "#5a4327");
  line(square, w * 2, "#5a4327");
  for (const l of lanes) line(l.p, l.width + widen, LANE);
  c.lineCap = "round";
  wash(square, LANE);

  // ---- water: a wash that pools at the banks
  const river = riverPath();
  for (const p of [river, pondPath(1)]) {
    wash(p, WATER);
    c.save();
    c.clip(p);
    line(p, bold ? 2.4 : 2, "rgba(28,62,76,.5)");
    c.restore();
    line(p, w * 1.25, WATER_INK);
  }
  const flow = new Path2D();
  for (let i = 6; i < RIVER_LINE.length - 9; i += bold ? 15 : 9) {
    const off = (hash2(i, 7, 2) - 0.5) * 1.1;
    for (let k = 0; k <= 6; k++) {
      const s = RIVER_LINE[i + k]!;
      const o = off * s.half + Math.sin(k * 1.05) * 0.35;
      const x = s.x - s.dz * o;
      const z = s.z + s.dx * o;
      if (k) flow.lineTo(x, z);
      else flow.moveTo(x, z);
    }
  }
  line(flow, w * 0.85, "rgba(226,232,214,.75)");
  line(pondPath(0.66), w * 0.7, "rgba(226,232,214,.55)");
  line(pondPath(0.33), w * 0.7, "rgba(226,232,214,.45)");
  if (!bold) {
    const reeds = new Path2D();
    const o = { x: 0, z: 0 };
    for (let i = 0; i < 46; i++) {
      pondPoint(hash2(i, 4, 8) * 6.283, 1.05 + hash2(i, 5, 8) * 0.09, o);
      for (let k = -1; k <= 1; k++) {
        reeds.moveTo(o.x + k * 0.3, o.z);
        reeds.lineTo(o.x + k * 0.65, o.z - 1.5 + Math.abs(k) * 0.4);
      }
    }
    line(reeds, 0.18, "#38421c");
  }

  // ---- fences where they stand
  const fence = new Path2D();
  for (const b of colliders) {
    if (b.kind !== "box" || Math.min(b.hx, b.hz) > 0.3) continue;
    const l = Math.max(b.hx, b.hz);
    if (l < 0.6 || Math.hypot(b.x - BRIDGE.x, b.z - BRIDGE.z) < 9) continue;
    const a = b.hx > b.hz ? b.rot : b.rot + Math.PI / 2;
    const ux = Math.cos(a) * l;
    const uz = -Math.sin(a) * l;
    fence.moveTo(b.x - ux, b.z - uz);
    fence.lineTo(b.x + ux, b.z + uz);
  }
  line(fence, bold ? 0.7 : 0.34);

  // ---- trees: the real ones, then more beyond the edge of play
  const trees: [number, number, number][] = [];
  for (const t of colliders)
    if (t.kind === "circle" && t.top === 3 && t.r > 0.16 && t.r < 1.2)
      if (Math.hypot(t.x, t.z) > 24 && !wet(t.x, t.z, bold ? 1.6 : 0.4))
        trees.push([t.x, t.z, t.r]);
  for (let i = -half; i < half; i += 5)
    for (let j = -half; j < half; j += 5) {
      const x = i + hash2(i, j, 41) * 5;
      const z = j + hash2(i, j, 42) * 5;
      if (Math.max(Math.abs(x), Math.abs(z)) < PLAY_HALF + 1 || wet(x, z, 3))
        continue;
      if (Math.abs(x) > 6) trees.push([x, z, 0.4]);
    }
  trees.sort((a, b) => a[1] - b[1]);
  if (bold) {
    const p = new Path2D();
    for (const [x, z] of trees) {
      p.moveTo(x + 1.5, z);
      p.arc(x, z, 1.5, 0, Math.PI * 2);
    }
    wash(p, "#35401f", 0.72);
  } else
    for (const [x, z] of trees) {
      const s = 1.9 + hash2(Math.round(x * 9), Math.round(z * 9), 6) * 1.1;
      const p = new Path2D();
      p.moveTo(x, z - s * 1.7);
      p.quadraticCurveTo(x + s * 0.3, z - s * 0.5, x + s * 0.78, z);
      p.quadraticCurveTo(x, z + s * 0.28, x - s * 0.78, z);
      p.quadraticCurveTo(x - s * 0.3, z - s * 0.5, x, z - s * 1.7);
      wash(p, "#5d6a37");
      line(p, 0.2);
      const shade = new Path2D();
      shade.moveTo(x + s * 0.12, z - s * 1.1);
      shade.lineTo(x + s * 0.42, z - s * 0.1);
      shade.moveTo(x + s * 0.02, z - s * 0.7);
      shade.lineTo(x + s * 0.16, z);
      line(shade, 0.2);
    }

  // ---- buildings
  const put = (x: number, z: number, rot: number, draw: () => void) => {
    c.save();
    c.translate(x, z);
    c.rotate(-rot);
    draw();
    c.restore();
  };
  const house = (hw: number, hd: number, roof: string) => {
    const g = bold ? 0.5 : 0.35;
    const x = hw / 2 + g;
    const z = hd / 2 + g;
    c.fillStyle = "rgba(30,18,8,.4)";
    c.fillRect(-x + 0.9, -z + 0.9, x * 2, z * 2);
    c.fillStyle = roof;
    c.fillRect(-x, -z, x * 2, z * 2);
    c.fillStyle = "rgba(20,8,2,.32)";
    c.fillRect(-x, 0, x * 2, z);
    c.strokeStyle = INK;
    if (!bold) {
      c.lineWidth = 0.14;
      c.beginPath();
      for (let u = -x + 0.8; u < x; u += 0.9) {
        c.moveTo(u, -z);
        c.lineTo(u, z);
      }
      c.stroke();
    }
    c.lineWidth = w * 1.1;
    c.strokeRect(-x, -z, x * 2, z * 2);
    c.beginPath();
    c.moveTo(-x, 0);
    c.lineTo(x, 0);
    c.stroke();
  };
  for (const h of HOUSES)
    put(h.x, h.z, h.rot, () =>
      house(
        h.w,
        h.d,
        h.style === "thatched"
          ? "#a5702f"
          : h.style === "cottage"
            ? ROOF
            : "#5d4630",
      ),
    );
  put(MILL.x, MILL.z, MILL.rot, () => {
    house(MILL.w, MILL.d, "#5d4630");
    // the wheel, on the river side
    const z = MILL.d / 2 + (bold ? 2.1 : 1.7);
    const r = bold ? 2.5 : 1.9;
    c.fillStyle = BONE;
    c.beginPath();
    c.arc(0, z, r, 0, Math.PI * 2);
    c.fill();
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI;
      c.moveTo(Math.cos(a) * r, z + Math.sin(a) * r);
      c.lineTo(-Math.cos(a) * r, z - Math.sin(a) * r);
    }
    c.lineWidth = w * 0.95;
    c.stroke();
  });
  put(BRIDGE.x, BRIDGE.z, BRIDGE.rot, () => {
    const bw = BRIDGE.width + (bold ? 1.6 : 0.4);
    const l = BRIDGE.length;
    c.fillStyle = "#a9804a";
    c.fillRect(-bw / 2, -l / 2, bw, l);
    c.strokeStyle = INK;
    c.beginPath();
    for (let z = -l / 2 + 1; z < l / 2; z += bold ? 2.2 : 1) {
      c.moveTo(-bw / 2, z);
      c.lineTo(bw / 2, z);
    }
    c.lineWidth = w * 0.6;
    c.stroke();
    c.beginPath();
    for (const x of [-bw / 2, bw / 2]) {
      c.moveTo(x, -l / 2);
      c.lineTo(x, l / 2);
    }
    c.lineWidth = w * 1.7;
    c.stroke();
  });
  // the fire in the square and the graves by the lane
  const fire = new Path2D();
  fire.arc(SQUARE.x, SQUARE.z, bold ? 1.5 : 1.1, 0, Math.PI * 2);
  wash(fire, "#d9772a");
  line(fire, w);
  const graves = new Path2D();
  for (const k of bold ? [0] : [-2.4, 0, 2.4]) {
    const s = bold ? 1.5 : 0.8;
    graves.moveTo(GRAVES.x + k, GRAVES.z - s);
    graves.lineTo(GRAVES.x + k, GRAVES.z + s);
    graves.moveTo(GRAVES.x + k - s * 0.6, GRAVES.z - s * 0.35);
    graves.lineTo(GRAVES.x + k + s * 0.6, GRAVES.z - s * 0.35);
  }
  line(graves, bold ? 0.7 : 0.34);

  // ---- age
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalCompositeOperation = "multiply";
  c.imageSmoothingQuality = "high";
  c.drawImage(grain(), 0, 0, el.width, el.height);
  if (!bold) {
    // folded in thirds and carried in a pocket for years
    for (const f of [1 / 3, 2 / 3])
      for (const across of [true, false]) {
        const at = el.width * f;
        const b = 16;
        const g = across
          ? c.createLinearGradient(at - b, 0, at + b, 0)
          : c.createLinearGradient(0, at - b, 0, at + b);
        g.addColorStop(0, "rgba(90,62,30,0)");
        g.addColorStop(0.46, "rgba(90,62,30,.34)");
        g.addColorStop(0.5, "rgba(60,38,16,.62)");
        g.addColorStop(0.54, "rgba(90,62,30,.1)");
        g.addColorStop(1, "rgba(90,62,30,0)");
        c.fillStyle = g;
        if (across) c.fillRect(at - b, 0, b * 2, el.height);
        else c.fillRect(0, at - b, el.width, b * 2);
      }
    // torn, browned edge
    const S = el.width;
    const rim = (inset: number, seed: number) => {
      const p = new Path2D();
      const n = 90;
      for (let side = 0; side < 4; side++)
        for (let i = 0; i < n; i++) {
          const t = (i / n) * (S - inset * 2) + inset;
          const e =
            inset + fbm(i * 0.35 + side * 50, 0, 3, seed) * inset * 0.75;
          const q: [number, number] =
            side === 0
              ? [t, e]
              : side === 1
                ? [S - e, t]
                : side === 2
                  ? [S - t, S - e]
                  : [e, S - t];
          p.lineTo(...q);
        }
      p.closePath();
      return p;
    };
    const edge = rim(22, 14);
    c.lineJoin = "round";
    for (const [lw, a] of [
      [150, 0.13],
      [80, 0.16],
      [34, 0.22],
    ] as const) {
      c.strokeStyle = `rgba(74,42,14,${a})`;
      c.lineWidth = lw;
      c.stroke(edge);
    }
    c.globalCompositeOperation = "destination-in";
    c.fillStyle = "#000";
    c.fill(edge);
  }
  return el;
}

// ------------------------------------------------------------------ marks

export type Mark =
  | "me"
  | "soul"
  | "late"
  | "hurt"
  | "home"
  | "empty"
  | "lost"
  | "raid"
  | "dead"
  | "arrows"
  | "heal"
  | "flower"
  | "drop"
  | "flag"
  | "north"
  | "dot";

/** Half the size of each mark, in rem. */
const SIZE: Record<Mark, number> = {
  me: 1.05,
  soul: 0.62,
  late: 0.95,
  hurt: 0.95,
  home: 0.88,
  empty: 0.78,
  lost: 0.88,
  raid: 1.15,
  dead: 0.72,
  arrows: 0.86,
  heal: 0.86,
  flower: 0.86,
  drop: 0.9,
  flag: 1.3,
  north: 0.85,
  dot: 0.34,
};

const TAU = Math.PI * 2;
const bust = (c: C2, fill: string) => {
  c.beginPath();
  c.moveTo(-0.78, 0.86);
  c.bezierCurveTo(-0.78, 0, 0.78, 0, 0.78, 0.86);
  c.closePath();
  c.moveTo(0.42, -0.4);
  c.arc(0, -0.4, 0.42, 0, TAU);
  both(c, fill);
};
/** Dark round the shape first, so it stands out on any ground. */
function both(c: C2, fill: string, edge = 0.36) {
  c.strokeStyle = INK;
  c.lineWidth = edge;
  c.stroke();
  c.fillStyle = fill;
  c.fill();
}
const hut = (c: C2, fill: string, door: string) => {
  c.beginPath();
  c.moveTo(-0.98, -0.02);
  c.lineTo(0, -0.88);
  c.lineTo(0.98, -0.02);
  c.lineTo(0.7, -0.02);
  c.lineTo(0.7, 0.8);
  c.lineTo(-0.7, 0.8);
  c.lineTo(-0.7, -0.02);
  c.closePath();
  both(c, fill, 0.34);
  c.fillStyle = door;
  c.fillRect(-0.21, 0.14, 0.42, 0.66);
};
const seal = (c: C2) => {
  c.beginPath();
  c.arc(0, 0, 0.96, 0, TAU);
  c.fillStyle = INK;
  c.fill();
  c.strokeStyle = BONE;
  c.fillStyle = BONE;
  c.lineWidth = 0.09;
  c.beginPath();
  c.arc(0, 0, 0.84, 0, TAU);
  c.stroke();
};

const DRAW: Record<Mark, (c: C2) => void> = {
  me(c) {
    c.beginPath();
    c.moveTo(0, -0.95);
    c.lineTo(0.68, 0.78);
    c.lineTo(0, 0.4);
    c.lineTo(-0.68, 0.78);
    c.closePath();
    both(c, "#fffaf0", 0.42);
  },
  soul: (c) => bust(c, BONE),
  late: (c) => bust(c, "#ffab2e"),
  hurt: (c) => bust(c, "#ff4a2c"),
  home: (c) => hut(c, GLOW, "#6a3a10"),
  empty: (c) => hut(c, "#a89469", "#4a3820"),
  lost(c) {
    hut(c, "#54432f", INK);
    c.strokeStyle = RED;
    c.lineWidth = 0.26;
    c.beginPath();
    c.moveTo(-0.85, -0.75);
    c.lineTo(0.85, 0.85);
    c.moveTo(0.85, -0.75);
    c.lineTo(-0.85, 0.85);
    c.stroke();
  },
  raid: (c) => hut(c, "#ff3a1e", "#4a0a04"),
  dead(c) {
    c.fillStyle = "rgba(20,6,3,.55)";
    c.beginPath();
    c.arc(0, 0, 0.92, 0, TAU);
    c.fill();
    c.beginPath();
    c.arc(0, 0, 0.6, 0, TAU);
    c.fillStyle = "#ff2a14";
    c.fill();
  },
  arrows(c) {
    seal(c);
    c.lineWidth = 0.15;
    c.beginPath();
    c.moveTo(-0.5, 0.5);
    c.lineTo(0.4, -0.4);
    for (const k of [0, 0.17, 0.34]) {
      c.moveTo(-0.46 + k, 0.46 - k);
      c.lineTo(-0.62 + k, 0.2 - k);
      c.moveTo(-0.46 + k, 0.46 - k);
      c.lineTo(-0.2 + k, 0.62 - k);
    }
    c.stroke();
    c.beginPath();
    c.moveTo(0.6, -0.6);
    c.lineTo(0.42, -0.08);
    c.lineTo(0.08, -0.42);
    c.fill();
  },
  heal(c) {
    seal(c);
    c.fillRect(-0.17, -0.55, 0.34, 1.1);
    c.fillRect(-0.55, -0.17, 1.1, 0.34);
  },
  flower(c) {
    seal(c);
    c.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU;
      c.moveTo(Math.cos(a) * 0.37 + 0.22, Math.sin(a) * 0.37);
      c.arc(Math.cos(a) * 0.37, Math.sin(a) * 0.37, 0.22, 0, TAU);
    }
    c.fill();
    c.fillStyle = "#e08a1e";
    c.beginPath();
    c.arc(0, 0, 0.21, 0, TAU);
    c.fill();
  },
  drop(c) {
    c.beginPath();
    c.moveTo(0, -0.92);
    c.bezierCurveTo(0.2, -0.4, 0.66, -0.05, 0.66, 0.3);
    c.bezierCurveTo(0.66, 1.05, -0.66, 1.05, -0.66, 0.3);
    c.bezierCurveTo(-0.66, -0.05, -0.2, -0.4, 0, -0.92);
    c.closePath();
    both(c, "#5fb2cc", 0.36);
    c.strokeStyle = "#e9f6f4";
    c.lineWidth = 0.14;
    c.beginPath();
    c.arc(0, 0.28, 0.36, 1.9, 3.2);
    c.stroke();
  },
  flag(c) {
    // the foot of the staff stands on the spot
    c.beginPath();
    c.moveTo(0, 0);
    c.lineTo(0, -0.95);
    c.lineTo(0.86, -0.68);
    c.lineTo(0, -0.38);
    c.strokeStyle = INK;
    c.lineWidth = 0.34;
    c.stroke();
    c.beginPath();
    c.moveTo(0, -0.95);
    c.lineTo(0.86, -0.68);
    c.lineTo(0, -0.38);
    c.closePath();
    c.fillStyle = PLUM;
    c.fill();
    c.strokeStyle = BONE;
    c.lineWidth = 0.13;
    c.beginPath();
    c.moveTo(0, 0);
    c.lineTo(0, -0.95);
    c.stroke();
  },
  north(c) {
    // letters are drawn large and shrunk: fonts of one pixel are not to be trusted
    c.scale(0.01, 0.01);
    c.fillStyle = INK;
    c.beginPath();
    c.arc(0, 0, 92, 0, TAU);
    c.fill();
    c.fillStyle = BONE;
    c.font = `140px "Vod Woodcut", Georgia, serif`;
    c.textAlign = "center";
    const m = c.measureText("N");
    const y = m.actualBoundingBoxAscent - m.actualBoundingBoxDescent;
    c.fillText("N", 0, y / 2);
  },
  dot(c) {
    c.beginPath();
    c.arc(0, 0, 0.8, 0, TAU);
    c.fillStyle = BONE;
    c.fill();
    c.beginPath();
    c.arc(0, 0, 0.56, 0, TAU);
    c.fillStyle = PLUM;
    c.fill();
  },
};

export type Marks = Record<Mark, HTMLCanvasElement>;

/** One picture per mark; `rem` in device pixels. */
export function makeMarks(rem: number, scale = 1): Marks {
  const out = {} as Marks;
  for (const k of Object.keys(DRAW) as Mark[]) {
    const s = SIZE[k] * scale * rem;
    const [el, c] = sheet(Math.ceil(s * 2.5));
    c.translate(el.width / 2, el.height / 2);
    c.scale(s, s);
    c.lineJoin = c.lineCap = "round";
    DRAW[k](c);
    out[k] = el;
  }
  return out;
}

/** The small map's cut-out, and the inked rim laid over it. `r` in pixels. */
export function makeRim(size: number, r: number) {
  const edge = (radius: number, seed: number) => {
    const p = new Path2D();
    for (let i = 0; i < 140; i++) {
      const a = (i / 140) * TAU;
      const q =
        radius *
        (1 + 0.022 * fbm(Math.cos(a) * 6 + 9, Math.sin(a) * 6 + 9, 3, seed));
      p.lineTo(size / 2 + Math.cos(a) * q, size / 2 + Math.sin(a) * q);
    }
    p.closePath();
    return p;
  };
  const [mask, m] = sheet(size);
  m.fill(edge(r, 3));
  const [rim, c] = sheet(size);
  const g = c.createRadialGradient(
    size / 2,
    size / 2,
    r * 0.72,
    size / 2,
    size / 2,
    r,
  );
  g.addColorStop(0, "rgba(40,22,8,0)");
  g.addColorStop(1, "rgba(30,15,5,.55)");
  c.fillStyle = g;
  c.fill(edge(r, 3));
  c.lineJoin = "round";
  c.strokeStyle = "#120b06";
  c.lineWidth = r * 0.055;
  c.stroke(edge(r * 0.985, 3));
  c.strokeStyle = "rgba(243,231,200,.5)";
  c.lineWidth = Math.max(1, r * 0.009);
  c.stroke(edge(r * 0.95, 8));
  return { mask, rim };
}
