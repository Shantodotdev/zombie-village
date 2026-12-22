import type { GameContext } from "../../core/types";
import { RIVER_LINE } from "../ground/river-shape";

/** Where things are along the river, without allocating: shared by everything that lives there. */

export interface Near {
  /** Index into RIVER_LINE of the closest point of the middle line. */
  i: number;
  /** Metres to the water's edge, 0 when in the river. */
  shore: number;
}

const L = RIVER_LINE;

export function nearest(x: number, z: number, out: Near): Near {
  let best = Infinity;
  for (let i = 0; i < L.length; i++) {
    const d = (L[i].x - x) ** 2 + (L[i].z - z) ** 2;
    if (d < best) {
      best = d;
      out.i = i;
    }
  }
  out.shore = Math.max(0, Math.sqrt(best) - L[out.i].half);
  return out;
}

/** The sample at `along` metres, searching from a nearby index. */
export function indexAt(along: number, from: number): number {
  let i = Math.max(0, Math.min(L.length - 2, from));
  while (i < L.length - 2 && L[i + 1].along <= along) i++;
  while (i > 0 && L[i].along > along) i--;
  return i;
}

/** Point at `along`, `off` metres to the right of the middle line. Returns the index it used. */
export function placeAt(
  along: number,
  off: number,
  from: number,
  out: { x: number; z: number },
): number {
  const i = indexAt(along, from);
  const a = L[i];
  const b = L[i + 1];
  const t = (along - a.along) / (b.along - a.along || 1);
  const dx = a.dx + (b.dx - a.dx) * t;
  const dz = a.dz + (b.dz - a.dz) * t;
  out.x = a.x + (b.x - a.x) * t - dz * off;
  out.z = a.z + (b.z - a.z) * t + dx * off;
  return i;
}

const MAX = 48;

/** Whoever walks near the player: the player, cattle, zombies. Refreshed a few times a second. */
export class Threats {
  n = 0;
  readonly x = new Float32Array(MAX);
  readonly z = new Float32Array(MAX);
  /** Feet above the water line, in metres. */
  readonly up = new Float32Array(MAX);
  private timer = 0;

  constructor(
    private ctx: GameContext,
    private waterY: number,
  ) {}

  private add = (d: {
    alive: boolean;
    root: { position: { x: number; y: number; z: number } };
  }): void => {
    const p = d.root.position;
    const e = this.ctx.player.position;
    if (!d.alive || this.n >= MAX) return;
    if (Math.abs(p.x - e.x) > 70 || Math.abs(p.z - e.z) > 70) return;
    this.x[this.n] = p.x;
    this.up[this.n] = p.y - this.waterY;
    this.z[this.n++] = p.z;
  };

  update(dt: number): void {
    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = 0.15;
    this.n = 0;
    if (!this.ctx.player) return;
    this.x[0] = this.ctx.player.position.x;
    this.z[0] = this.ctx.player.position.z;
    this.up[0] = this.ctx.player.position.y - this.waterY;
    this.n = 1;
    this.ctx.damageables.forEach(this.add);
  }

  /**
   * Index of the closest one within `r` metres of (x, z), or -1. Those standing above `deck` (on
   * the bridge) do not count.
   */
  closest(x: number, z: number, r: number, deck = Infinity): number {
    let best = r * r;
    let k = -1;
    for (let i = 0; i < this.n; i++) {
      if (this.up[i] > deck) continue;
      const d = (this.x[i] - x) ** 2 + (this.z[i] - z) ** 2;
      if (d < best) {
        best = d;
        k = i;
      }
    }
    return k;
  }
}

export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
