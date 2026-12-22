import type { CollisionWorld } from "../core/collision";
import { deckAt } from "../world/ground/decks";
import { pondQ } from "../world/ground/ground";
import { riverAt } from "../world/ground/riverShape";
import { PATHS, PLAY_HALF, SQUARE } from "../world/layout";

/**
 * The way to the player's mark, along the lanes where they lead there. The dead use ctx.nav, which
 * takes the shortest line over the grass; a route on a map should follow the roads.
 * The ground is read once while loading, one field is worked out per mark (some 10 ms, the game
 * stands still then), and following it is a walk down that field.
 */
const HALF = PLAY_HALF + 1;
const N = HALF * 2 + 1;
const CELLS = N * N;
const INF = 0x7fffffff;
const BUCKETS = 256; // more than the dearest step
const OX = [1, -1, 0, 0, 1, 1, -1, -1];
const OZ = [0, 0, 1, -1, 1, -1, 1, -1];
/** Cost of a straight step on a lane, over grass and through water. */
const COST = [0, 10, 17, 130];
const LANE = 1;
const GRASS = 2;
const WATER = 3;
/** Metres between two dots. */
const GAP = 3.4;

export class Route {
  /** x, z of each dot, from the mark to the player. */
  readonly dots = new Float32Array(1200);
  count = 0;
  private ground = new Uint8Array(CELLS); // 0 = blocked
  private field = new Int32Array(CELLS);
  private way = new Int32Array(1600);
  private head = new Int32Array(BUCKETS);

  constructor(world: CollisionWorld) {
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const x = i - HALF;
        const z = j - HALF;
        if (!world.isFree(x, z, 0.5)) continue;
        const wet =
          (pondQ(x, z) < 1 || (riverAt(x, z)?.q ?? 9) < 1) &&
          deckAt(x, z) === null;
        this.ground[j * N + i] = wet ? WATER : GRASS;
      }
    const lane = (x: number, z: number, r: number) => {
      for (let j = Math.ceil(z - r); j <= z + r; j++)
        for (let i = Math.ceil(x - r); i <= x + r; i++) {
          const c = this.cell(i, j);
          if (c >= 0 && this.ground[c] === GRASS) this.ground[c] = LANE;
        }
    };
    for (const p of PATHS)
      for (let k = 1; k < p.pts.length; k++) {
        const [ax, az] = p.pts[k - 1]!;
        const [bx, bz] = p.pts[k]!;
        const n = Math.ceil(Math.hypot(bx - ax, bz - az));
        for (let s = 0; s <= n; s++)
          lane(ax + ((bx - ax) * s) / n, az + ((bz - az) * s) / n, p.width / 2);
      }
    lane(SQUARE.x, SQUARE.z, SQUARE.r * 0.8);
  }

  /** Works out the ways to a new mark. */
  aim(x: number, z: number): void {
    const { field, ground, head } = this;
    field.fill(INF);
    head.fill(-1);
    const goal = this.open(x, z, false);
    this.count = 0;
    if (goal < 0) return;
    // bucket queue; the lists live only while this runs
    const item: number[] = [];
    const link: number[] = [];
    let pending = 0;
    const push = (cell: number, cost: number) => {
      link.push(head[cost % BUCKETS]!);
      head[cost % BUCKETS] = item.push(cell) - 1;
      pending++;
    };
    field[goal] = 0;
    push(goal, 0);
    for (let cost = 0; pending > 0;) {
      const b = cost % BUCKETS;
      const n = head[b]!;
      if (n < 0) {
        cost++;
        continue;
      }
      head[b] = link[n]!;
      pending--;
      const c = item[n]!;
      if (field[c] !== cost) continue;
      const i = c % N;
      const j = (c / N) | 0;
      for (let k = 0; k < 8; k++) {
        const u = i + OX[k]!;
        const v = j + OZ[k]!;
        if (u < 0 || v < 0 || u >= N || v >= N) continue;
        const t = v * N + u;
        const g = ground[t]!;
        if (!g || (k > 3 && (!ground[j * N + u] || !ground[v * N + i])))
          continue;
        const next = cost + (k > 3 ? Math.round(COST[g]! * 1.41) : COST[g]!);
        if (next < field[t]!) {
          field[t] = next;
          push(t, next);
        }
      }
    }
  }

  /** Lays the dots from the player to the mark. */
  follow(px: number, pz: number): void {
    const { field, way, dots } = this;
    this.count = 0;
    let c = this.open(px, pz, true);
    if (c < 0) return;
    let n = 0;
    while (n < way.length) {
      way[n++] = c;
      let low = field[c]!;
      if (low === 0) break;
      let next = -1;
      for (let k = 0; k < 8; k++) {
        const t = c + OZ[k]! * N + OX[k]!;
        if (t >= 0 && t < CELLS && field[t]! < low) {
          low = field[t]!;
          next = t;
        }
      }
      if (next < 0) break;
      c = next;
    }
    // from the mark backwards, so that the dots stay put while the player walks
    let run = 0;
    let lx = NaN;
    let lz = 0;
    for (let i = n - 1; i >= 0 && this.count * 2 < dots.length; i--) {
      let x = 0;
      let z = 0;
      let w = 0;
      for (let k = Math.max(0, i - 4); k <= Math.min(n - 1, i + 4); k++) {
        x += (way[k]! % N) - HALF;
        z += ((way[k]! / N) | 0) - HALF;
        w++;
      }
      x /= w;
      z /= w;
      if (lx === lx) run += Math.hypot(x - lx, z - lz);
      lx = x;
      lz = z;
      if (run < GAP) continue;
      run -= GAP;
      dots[this.count * 2] = x;
      dots[this.count * 2 + 1] = z;
      this.count++;
    }
  }

  private cell(x: number, z: number): number {
    const i = Math.round(x) + HALF;
    const j = Math.round(z) + HALF;
    return i < 0 || j < 0 || i >= N || j >= N ? -1 : j * N + i;
  }

  /** The nearest cell one can stand on, with a known way if `led`. */
  private open(x: number, z: number, led: boolean): number {
    let best = -1;
    let bd = Infinity;
    for (let j = -8; j <= 8; j++)
      for (let i = -8; i <= 8; i++) {
        const c = this.cell(x + i, z + j);
        const d = i * i + j * j;
        if (c < 0 || d >= bd || !this.ground[c]) continue;
        if (led && this.field[c] === INF) continue;
        bd = d;
        best = c;
      }
    return best;
  }
}
