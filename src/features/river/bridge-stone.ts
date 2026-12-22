import * as THREE from "three";
import { HouseMesh, V } from "../village/house-mesh";
import { MORTAR, pick, rr, STONES } from "../village/house-parts";
import type { Rng } from "../village/util";

type Plan = readonly [number, number];

/** Frame standing on the plan line a -> b (x, z): x along it, z out of the wall. */
export function wallFrame(a: Plan, b: Plan): THREE.Matrix4 {
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const x = V((b[0] - a[0]) / l, 0, (b[1] - a[1]) / l);
  const y = V(0, 1, 0);
  return new THREE.Matrix4()
    .makeBasis(x, y, x.clone().cross(y))
    .setPosition((a[0] + b[0]) / 2, 0, (a[1] + b[1]) / 2);
}

export interface RubbleOpts {
  y0: number;
  /** Top of the wall; x runs from -length/2 to length/2. */
  top: (x: number) => number;
  course?: number;
  rng: Rng;
  /** Brightness of the stones. */
  tone?: number;
  /** How unequal the courses are. */
  vary?: number;
  /** Openings left free: x centre, bottom, width, height. */
  holes?: { x: number; y: number; w: number; h: number }[];
  /** Heights a course has to start at (edges of the openings). */
  snap?: number[];
}

/** Coursed rubble on the wall a -> b, seen from its right-hand side. */
export function rubble(b: HouseMesh, a: Plan, e: Plan, o: RubbleOpts): void {
  const { rng: r, holes = [], tone = 0.92, vary = 0.2 } = o;
  const L = Math.hypot(e[0] - a[0], e[1] - a[1]) / 2;
  const course = o.course ?? 0.24;
  b.push(wallFrame(a, e));
  // mortar behind the stones, in strips so that it follows the top and leaves the openings
  const xs = [-L, L, ...holes.flatMap((h) => [h.x - h.w / 2, h.x + h.w / 2])];
  const n = Math.max(1, Math.round((2 * L) / 0.7));
  for (let i = 1; i < n; i++) xs.push(-L + (2 * L * i) / n);
  xs.sort((p, q) => p - q);
  b.tint(MORTAR, 0.05, r);
  b.ax = [1, 0, 0];
  const N = V(0, 0, 1);
  const back = -0.045;
  for (let i = 0; i + 1 < xs.length; i++) {
    const [x0, x1] = [xs[i], xs[i + 1]];
    if (x1 - x0 < 1e-3) continue;
    const mid = (x0 + x1) / 2;
    const t = (x: number) => o.top(x) - 0.02;
    const h = holes.find((q) => Math.abs(q.x - mid) < q.w / 2);
    const strip = (ya: number, yb: number, yc: number) =>
      b.quad(
        [V(x0, ya, back), V(x1, ya, back), V(x1, yc, back), V(x0, yb, back)],
        N,
        undefined,
        1.2,
      );
    if (!h) strip(o.y0, t(x0), t(x1));
    else {
      strip(o.y0, h.y, h.y);
      strip(h.y + h.h, t(x0), t(x1));
    }
  }
  // courses
  let hi = -Infinity;
  for (const x of xs) hi = Math.max(hi, o.top(x));
  const marks = [...(o.snap ?? [])].sort((p, q) => p - q);
  let y = o.y0;
  while (y < hi - 0.05) {
    let h = course * rr(r, 1 - vary, 1 + vary);
    const m = marks.find((q) => q > y + 0.03);
    if (m !== undefined && m - y < h * 1.55) h = m - y;
    const free = holes.filter((q) => y + h / 2 > q.y && y + h / 2 < q.y + q.h);
    let x = -L;
    while (x < L - 0.05) {
      const hole = free.find(
        (q) => x >= q.x - q.w / 2 - 0.02 && x < q.x + q.w / 2,
      );
      if (hole) {
        x = hole.x + hole.w / 2;
        continue;
      }
      let end = L;
      for (const q of free)
        if (q.x - q.w / 2 > x) end = Math.min(end, q.x - q.w / 2);
      let w = rr(r, 0.8, 2.3) * course;
      if (end - x - w < course * 0.8) w = end - x;
      if (w > course * 3) w /= 2;
      const top = Math.min(y + h, o.top(x + w / 2));
      if (top - y > 0.06) {
        b.tint(pick(r, STONES), 0.18, r).color.multiplyScalar(tone);
        b.facing(
          x + w / 2,
          (y + top) / 2,
          rr(r, -0.016, 0.014),
          w - 0.012,
          top - y - 0.01,
          0.045,
          r,
        );
      }
      x += w;
    }
    y += h;
  }
  b.pop();
}
