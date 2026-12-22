/**
 * Flow field towards the player on a 1 m grid, shared by all zombies.
 * Walkability is rasterised once from the static colliders; path costs (Dijkstra with a
 * bucket queue) are rebuilt when the player changes cell, a slice per frame, into a
 * back buffer that is swapped in when complete.
 */
import type { CollisionWorld } from "../core/collision";
import { deckAt } from "../world/ground/decks";
import { bankAt } from "../world/ground/riverBed";
import { pondQ } from "../world/ground/ground";
import { PLAY_HALF } from "../world/layout";
import { TUNE } from "./tuning";

const HALF = PLAY_HALF + 2;
const N = HALF * 2 + 1;
const CELLS = N * N;
const INF = 0x7fffffff;
const BUCKETS = 64; // must exceed the largest step cost
/** Extra cost of a metre of wading: crossing the river is worth a detour of some 20 m. */
const WADE = 22;

const OX = [1, -1, 0, 0, 1, 1, -1, -1];
const OZ = [0, 0, 1, -1, 1, -1, 1, -1];
const STEP = [10, 10, 10, 10, 14, 14, 14, 14];

export class NavField {
  private blocked = new Uint8Array(CELLS);
  private mask = new Uint8Array(CELLS); // bit k: may step to neighbour k
  private extra = new Uint8Array(CELLS); // penalty for hugging obstacles and wading
  private wet = new Uint8Array(CELLS);
  private front = new Int32Array(CELLS).fill(INF);
  private back = new Int32Array(CELLS).fill(INF);
  private head = new Int32Array(BUCKETS);
  private link = new Int32Array(CELLS * 8);
  private item = new Int32Array(CELLS * 8);
  private items = 0;
  private pending = 0;
  private cost = 0;
  private busy = false;
  private colliders = -1;
  private goal = -1;
  private nextAt = 0;
  private ready = false;
  /** Finished fields towards fixed places, by goal cell. */
  private fixed = new Map<number, Int32Array>();

  constructor(private world: CollisionWorld) {}

  /** Call once per frame; (px,pz) is the player. */
  update(now: number, px: number, pz: number): void {
    if (this.colliders !== this.world.all.length) this.build();
    if (!this.busy && now >= this.nextAt) {
      const g = this.nearestFree(px, pz);
      if (g >= 0 && g !== this.goal) {
        this.goal = g;
        this.nextAt = now + TUNE.navRefresh;
        this.begin(g);
      }
    }
    // the very first field is needed at once
    if (this.busy) this.expand(this.ready ? TUNE.navSlice : CELLS * 8);
  }

  /**
   * Field towards a place that does not move (a doorstep, a workbench). Worked out in one
   * go the first time (about 10 ms), then kept: ask for all of them while loading.
   */
  flowTo(x: number, z: number): Int32Array | null {
    if (this.colliders !== this.world.all.length) this.build();
    const g = this.nearestFree(x, z);
    if (g < 0) return null;
    const known = this.fixed.get(g);
    if (known) return known;
    if (this.busy) this.expand(Infinity); // the buckets are shared
    const { back, front, ready } = this;
    this.back = new Int32Array(CELLS);
    this.begin(g);
    this.expand(Infinity); // swaps the finished field to the front
    const field = this.front;
    this.back = back;
    this.front = front;
    this.ready = ready;
    this.fixed.set(g, field);
    return field;
  }

  /** Walking distance (m, roughly) left on a field; Infinity if it cannot be reached. */
  left(field: Int32Array, x: number, z: number): number {
    const c = this.cellAt(x, z);
    return c < 0 || field[c] === INF ? Infinity : field[c]! / 10;
  }

  /**
   * True if a body can walk the straight segment a -> b. From dry land a line into the water does
   * not count (`dry`), so that the field decides where to wade and when to take the bridge; only
   * the last few steps to a player who stands in the shallows are always straight.
   */
  clear(
    ax: number,
    az: number,
    bx: number,
    bz: number,
    dry = !this.isWet(ax, az) && !this.closing(ax, az, bx, bz),
  ): boolean {
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz);
    const steps = Math.ceil(len / 0.4);
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const x = ax + dx * t;
      const z = az + dz * t;
      const c = this.cellAt(x, z);
      if (dry && c >= 0 && this.wet[c]) return false;
      if (c >= 0 && !this.blocked[c]) continue;
      // the ends may legitimately be pressed against a wall: test those exactly
      const along = t * len;
      if (along > 0.8 && len - along > 0.8) return false;
      if (!this.world.isFree(x, z, 0.2)) return false;
    }
    return true;
  }

  /**
   * Point to head for from (x,z): the furthest cell down the field that is still in a
   * straight walkable line. False if the field does not cover this spot.
   * Without a `field` it leads to the player.
   */
  waypoint(
    x: number,
    z: number,
    out: { x: number; z: number },
    field?: Int32Array | null,
  ): boolean {
    if (!field && !this.ready) return false;
    let c = this.cellAt(x, z);
    if (c < 0) return false;
    const dist = field ?? this.front;
    if (this.blocked[c] || dist[c] === INF) {
      // brushing an obstacle: first get back to the best open cell close by
      const ci = c % N;
      const cj = (c / N) | 0;
      let best = -1;
      let bestScore = Infinity;
      for (let j = cj - 2; j <= cj + 2; j++)
        for (let i = ci - 2; i <= ci + 2; i++) {
          if (i < 0 || j < 0 || i >= N || j >= N) continue;
          const k = j * N + i;
          if (this.blocked[k] || dist[k] === INF) continue;
          const wx = i - HALF;
          const wz = j - HALF;
          const score = dist[k]! + Math.hypot(wx - x, wz - z) * 30;
          if (score < bestScore && this.clear(x, z, wx, wz)) {
            bestScore = score;
            best = k;
          }
        }
      if (best < 0) return false;
      out.x = (best % N) - HALF;
      out.z = ((best / N) | 0) - HALF;
      return true;
    }
    // on a dry way, such as over the bridge, do not cut a corner through the water
    let dry = !this.wet[c];
    for (let s = 0; s < TUNE.navLookAhead; s++) {
      let next = -1;
      let low = dist[c]!;
      const m = this.mask[c]!;
      for (let k = 0; k < 8; k++) {
        if (!(m & (1 << k))) continue;
        const n = c + OZ[k]! * N + OX[k]!;
        if (dist[n]! < low) {
          low = dist[n]!;
          next = n;
        }
      }
      if (next < 0) break;
      const wx = (next % N) - HALF;
      const wz = ((next / N) | 0) - HALF;
      if (this.wet[next]) dry = false;
      if (s > 0 && !this.clear(x, z, wx, wz, dry)) break;
      c = next;
      out.x = wx;
      out.z = wz;
    }
    if (dist[c] === 0 && this.cellAt(x, z) === c) {
      out.x = (c % N) - HALF;
      out.z = ((c / N) | 0) - HALF;
    }
    return true;
  }

  /** The segment is the last stretch to the player. */
  private closing(ax: number, az: number, bx: number, bz: number): boolean {
    if (this.goal < 0 || Math.hypot(bx - ax, bz - az) > 5) return false;
    const gx = (this.goal % N) - HALF;
    const gz = ((this.goal / N) | 0) - HALF;
    return Math.hypot(bx - gx, bz - gz) < 2.5;
  }

  private isWet(x: number, z: number): boolean {
    const c = this.cellAt(x, z);
    return c >= 0 && this.wet[c] === 1;
  }

  private cellAt(x: number, z: number): number {
    const i = Math.round(x) + HALF;
    const j = Math.round(z) + HALF;
    return i < 0 || j < 0 || i >= N || j >= N ? -1 : j * N + i;
  }

  private nearestFree(x: number, z: number): number {
    const c = this.cellAt(x, z);
    if (c < 0 || !this.blocked[c]) return c;
    let best = -1;
    let bd = Infinity;
    for (let j = -3; j <= 3; j++)
      for (let i = -3; i <= 3; i++) {
        const k = this.cellAt(x + i, z + j);
        if (k < 0 || this.blocked[k]) continue;
        const d = Math.hypot((k % N) - HALF - x, ((k / N) | 0) - HALF - z);
        if (d < bd) {
          bd = d;
          best = k;
        }
      }
    return best;
  }

  private build(): void {
    const r = TUNE.navRadius;
    const { blocked, mask, extra, wet } = this;
    this.colliders = this.world.all.length;
    const limit = this.world.bound - r;
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++)
        blocked[j * N + i] =
          Math.abs(i - HALF) > limit || Math.abs(j - HALF) > limit ? 1 : 0;
    for (const c of this.world.all) {
      if (c.span?.to !== undefined) continue; // under the bridge
      const reach = (c.kind === "circle" ? c.r : Math.hypot(c.hx, c.hz)) + r;
      const cos = c.kind === "box" ? Math.cos(c.rot) : 1;
      const sin = c.kind === "box" ? Math.sin(c.rot) : 0;
      const i1 = Math.min(N - 1, Math.floor(c.x + reach) + HALF);
      const j1 = Math.min(N - 1, Math.floor(c.z + reach) + HALF);
      for (let j = Math.max(0, Math.ceil(c.z - reach) + HALF); j <= j1; j++)
        for (let i = Math.max(0, Math.ceil(c.x - reach) + HALF); i <= i1; i++) {
          const dx = i - HALF - c.x;
          const dz = j - HALF - c.z;
          let d: number;
          if (c.kind === "circle") d = Math.hypot(dx, dz) - c.r;
          else {
            const lx = dx * cos - dz * sin;
            const lz = dx * sin + dz * cos;
            d = Math.hypot(
              Math.max(0, Math.abs(lx) - c.hx),
              Math.max(0, Math.abs(lz) - c.hz),
            );
          }
          if (d < r) blocked[j * N + i] = 1;
        }
    }
    const open = (i: number, j: number) =>
      i >= 0 && j >= 0 && i < N && j < N && !blocked[j * N + i];
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        let m = 0;
        let near = 0;
        for (let k = 0; k < 8; k++) {
          const x = OX[k]!;
          const z = OZ[k]!;
          if (!open(i + x, j + z)) near = TUNE.navHugCost;
          // no corner cutting on diagonals
          else if (k < 4 || (open(i + x, j) && open(i, j + z))) m |= 1 << k;
        }
        mask[j * N + i] = m;
        const x = i - HALF;
        const z = j - HALF;
        const deep =
          (pondQ(x, z) < 0.98 || (bankAt(x, z)?.d ?? 1) < -0.3) &&
          deckAt(x, z) === null;
        wet[j * N + i] = deep ? 1 : 0;
        extra[j * N + i] = near + (deep ? WADE : 0);
      }
    this.fixed.clear();
    this.goal = -1;
    this.busy = false;
    this.ready = false;
  }

  private begin(goal: number): void {
    this.back.fill(INF);
    this.head.fill(-1);
    this.items = 0;
    this.pending = 0;
    this.cost = 0;
    this.back[goal] = 0;
    this.push(goal, 0);
    this.busy = true;
  }

  private push(cell: number, cost: number): void {
    const b = cost % BUCKETS;
    const n = this.items++;
    this.item[n] = cell;
    this.link[n] = this.head[b]!;
    this.head[b] = n;
    this.pending++;
  }

  private expand(budget: number): void {
    const { back, mask, extra, head, link, item } = this;
    while (this.pending > 0 && budget > 0) {
      const b = this.cost % BUCKETS;
      const n = head[b]!;
      if (n < 0) {
        this.cost++;
        continue;
      }
      head[b] = link[n]!;
      this.pending--;
      const c = item[n]!;
      if (back[c] !== this.cost) continue; // stale entry
      budget--;
      const m = mask[c]!;
      for (let k = 0; k < 8; k++) {
        if (!(m & (1 << k))) continue;
        const t = c + OZ[k]! * N + OX[k]!;
        const v = this.cost + STEP[k]! + extra[t]!;
        if (v < back[t]!) {
          back[t] = v;
          this.push(t, v);
        }
      }
    }
    if (this.pending === 0) {
      this.back = this.front;
      this.front = back;
      this.busy = false;
      this.ready = true;
    }
  }
}
