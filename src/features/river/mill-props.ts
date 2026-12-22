import * as THREE from "three";
import { HouseMesh, noise3, V } from "../village/house-mesh";
import { IRON, pick, rr } from "../village/house-parts";
import type { Rng } from "../village/util";

/** Things a miller leaves about. Every helper builds at the origin of the current frame. */

/** Body of revolution around y from a [radius, height] outline, bottom to top on the outside. */
export function lathe(
  b: HouseMesh,
  outline: [number, number][],
  seg: number,
  paint?: (k: number) => void,
): void {
  for (let i = 0; i + 1 < outline.length; i++) {
    const [r0, h0] = outline[i];
    const [r1, h1] = outline[i + 1];
    const l = Math.hypot(r1 - r0, h1 - h0) || 1;
    const nr = (h1 - h0) / l;
    const ny = -(r1 - r0) / l;
    for (let k = 0; k < seg; k++) {
      paint?.(k);
      const id = [k, k + 1].map((q) => {
        const a = (q / seg) * Math.PI * 2;
        const [c, s] = [Math.cos(a), Math.sin(a)];
        const n = V(c * nr, ny, s * nr);
        const u = (k * 0.145 + (q - k) * 0.12) % 1;
        return [
          b.vert(V(c * r0, h0, s * r0), n, u, h0 * 0.5),
          b.vert(V(c * r1, h1, s * r1), n, u, h1 * 0.5 + 0.02),
        ];
      });
      b.quadI(id[0][0], id[1][0], id[1][1], id[0][1]);
    }
  }
}

export function barrel(b: HouseMesh, r: Rng, open: boolean): void {
  const tones = [0x6b5641, 0x5d4a38, 0x776048];
  const shade = Array.from({ length: 14 }, () => [
    pick(r, tones),
    rr(r, 0.9, 1.1),
  ]);
  const R = (h: number) => 0.27 + 0.055 * Math.sin((h / 0.86) * Math.PI);
  const o: [number, number][] = [];
  for (const h of [0, 0.2, 0.43, 0.66, 0.86]) o.push([R(h), h]);
  o.push(
    [R(0.86) - 0.028, 0.86],
    [R(0.86) - 0.03, open ? 0.6 : 0.82],
    [0.001, open ? 0.6 : 0.82],
  );
  b.ax = [2, 0.45, 0];
  lathe(b, o, 14, (k) => {
    const [c, j] = shade[k];
    b.tint(c).color.multiplyScalar(j);
  });
  b.tint(IRON);
  b.ax = [2, 0, 1];
  for (const h of [0.07, 0.27, 0.59, 0.79]) {
    const q = R(h) + 0.006;
    lathe(
      b,
      [
        [q - 0.012, h - 0.022],
        [q, h - 0.022],
        [q + 0.001, h + 0.022],
        [q - 0.012, h + 0.022],
      ],
      12,
    );
  }
}

/** Old millstone lying flat: eye in the middle, furrows on the face. */
export function millstone(b: HouseMesh, r: Rng, R = 0.62): void {
  const T = 0.2;
  b.tint(pick(r, [0x8d8371, 0x857b6b]), 0.06, r);
  b.ax = [1.2, 0, 0];
  lathe(
    b,
    [
      [0.1, 0],
      [R - 0.03, 0],
      [R, 0.03],
      [R + 0.004, T - 0.03],
      [R - 0.03, T],
      [0.1, T],
      [0.1, 0],
    ],
    26,
  );
  b.tint(0x4c463c);
  for (let k = 0; k < 10; k++) {
    const a = (k / 10) * Math.PI * 2;
    for (const [q, off] of [
      [0.14, 0],
      [0.34, 0.09],
    ]) {
      const d = V(Math.cos(a), 0, Math.sin(a));
      const t = V(-d.z, 0, d.x);
      const p = d.clone().multiplyScalar(q).addScaledVector(t, off);
      const e = d
        .clone()
        .multiplyScalar(R - 0.05)
        .addScaledVector(t, off + 0.05);
      const w = t.clone().multiplyScalar(0.014);
      p.y = e.y = T + 0.002;
      b.quad(
        [
          p.clone().sub(w),
          e.clone().sub(w),
          e.clone().add(w),
          p.clone().add(w),
        ],
        V(0, 1, 0),
      );
    }
  }
}

/** Spoked cart wheel in the x-y plane, hub at the origin. */
export function cartWheel(b: HouseMesh, r: Rng, R = 0.6): void {
  const at = (a: number, q: number, z = 0) =>
    V(Math.cos(a) * q, Math.sin(a) * q, z);
  const N = 14;
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2;
    const e = ((i + 1.03) / N) * Math.PI * 2;
    const up = at((a + e) / 2, 1);
    b.tint(0x65523f, 0.12, r);
    b.ax = [2, 0.6, 0];
    b.beam(at(a, R - 0.045), at(e, R - 0.045), 0.06, 0.075, {
      up,
      rng: r,
      caps: false,
      chamfer: 0.01,
    });
    b.tint(IRON);
    b.ax = [2, 0, 1];
    b.beam(at(a, R), at(e, R), 0.052, 0.01, {
      up,
      caps: false,
      chamfer: 0.002,
    });
  }
  for (let k = 0; k < 10; k++) {
    const a = (k / 10) * Math.PI * 2 + 0.1;
    if (k === 7) continue; // broken out
    b.tint(0x6b5743, 0.12, r);
    b.ax = [2, 0.6, 0];
    b.beam(at(a, 0.07), at(a, R - 0.07), 0.034, 0.045, {
      rng: r,
      up: V(0, 0, 1),
      chamfer: 0.008,
      caps: false,
    });
  }
  b.tint(0x55432f);
  b.ax = [2, 0.4, 0];
  b.tube(
    [V(0, 0, -0.13), V(0, 0, -0.05), V(0, 0, 0.05), V(0, 0, 0.13)],
    [0.065, 0.09, 0.09, 0.06],
    9,
  );
}

/** Tied grain sack standing on the ground (or hanging: `hung` stretches it). */
export function sack(b: HouseMesh, r: Rng, hung = false): void {
  const O: [number, number][] = hung
    ? [
        [0.01, 0],
        [0.13, 0.02],
        [0.2, 0.12],
        [0.2, 0.3],
        [0.17, 0.48],
        [0.11, 0.62],
        [0.05, 0.71],
        [0.045, 0.74],
        [0.09, 0.84],
      ]
    : [
        [0.01, 0],
        [0.2, 0.01],
        [0.26, 0.09],
        [0.265, 0.24],
        [0.23, 0.38],
        [0.16, 0.48],
        [0.065, 0.54],
        [0.06, 0.57],
        [0.12, 0.66],
      ];
  const s = r() * 40;
  const seg = 12;
  b.tint(pick(r, [0xa08a66, 0x93805f, 0xab9670]), 0.08, r);
  b.surface(
    O.length - 1,
    seg,
    (i, j) => {
      const a = (j / seg) * Math.PI * 2;
      const [q, h] = O[i];
      const fold = i > 4 ? 0.12 * Math.sin(a * 5 + s) : 0;
      const k =
        1 +
        0.12 * noise3(Math.cos(a) * 1.4 + s, h * 4, Math.sin(a) * 1.4) +
        fold;
      return V(Math.cos(a) * q * k * 1.1, h, Math.sin(a) * q * k * 0.86);
    },
    {
      out: V(1, 0, 0),
      refI: 3,
      refJ: 0,
      uv: (i, j) => [(j / seg) * 0.7 + s, O[i][1] + s],
      aux: () => [3, 0, 1], // drawn with the tiles: smooth clay passes for sacking
    },
  );
}

export function placed(
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0,
): THREE.Matrix4 {
  return new THREE.Matrix4()
    .makeRotationFromEuler(new THREE.Euler(rx, ry, rz, "YXZ"))
    .setPosition(x, y, z);
}
