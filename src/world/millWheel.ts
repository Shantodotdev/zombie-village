import * as THREE from "three";
import { HouseMesh, V } from "./village/houseMesh";
import { IRON, pick, rr } from "./village/houseParts";
import { mulberry32 } from "./village/util";

export const WHEEL = {
  /** Tip of the paddles. */
  radius: 2.2,
  width: 1.15,
  paddles: 18,
  /** How deep the paddles reach into the river. */
  dip: 0.45,
  /** rad/s; the bottom moves downstream (local +x). */
  speed: 0.34,
};

const WET = [0x4a3d30, 0x41362b, 0x53463a, 0x3a3027];

/**
 * The undershot wheel around the origin, axle along z. `inner` and `outer` are how far the axle
 * reaches towards the wall and the outer bearing. aux.x = how high above the river a part counts as.
 */
export function buildWheel(inner: number, outer: number): HouseMesh {
  const b = new HouseMesh();
  const r = mulberry32(2251);
  const R = WHEEL.radius;
  const hz = WHEEL.width / 2;
  const at = (a: number, q: number, z: number) =>
    V(Math.cos(a) * q, Math.sin(a) * q, z);
  const wood = (high: number) => {
    b.tint(pick(r, WET), 0.18, r);
    b.ax = [high + rr(r, -0.05, 0.12), rr(r, 0.05, 0.35), 0];
  };
  // felloes: two rings of joined timbers
  const N = 18;
  for (const s of [-1, 1])
    for (let i = 0; i < N; i++) {
      const a0 = ((i - 0.02) / N) * Math.PI * 2;
      const a1 = ((i + 1.02) / N) * Math.PI * 2;
      const am = (a0 + a1) / 2;
      const q = 1.86 + rr(r, -0.008, 0.008);
      wood(0.28);
      b.beam(at(a0, q, s * hz), at(a1, q, s * hz), 0.075, 0.23, {
        up: V(Math.cos(am), Math.sin(am), 0),
        chamfer: 0.014,
        rng: r,
        caps: false,
      });
      // iron plate over every third joint
      if (i % 3) continue;
      b.tint(IRON);
      b.ax = [0.5, 0, 1];
      const p = at(a0, q, s * (hz + 0.041));
      const t = V(-Math.sin(a0), Math.cos(a0), 0).multiplyScalar(0.13);
      b.beam(p.clone().sub(t), p.clone().add(t), 0.008, 0.07, {
        up: V(Math.cos(a0), Math.sin(a0), 0),
        chamfer: 0.002,
      });
    }
  // paddles: two boards each on short starts driven through the rim
  for (let i = 0; i < WHEEL.paddles; i++) {
    const a = ((i + 0.5) / WHEEL.paddles) * Math.PI * 2;
    const up = V(Math.cos(a), Math.sin(a), 0);
    const back = V(Math.sin(a), -Math.cos(a), 0);
    for (const [q, h] of [
      [R - 0.125, 0.25],
      [R - 0.385, 0.24],
    ]) {
      const w = hz + rr(r, 0.05, 0.12);
      wood(0.02);
      const tilt = rr(r, -0.012, 0.012);
      b.beam(at(a, q - tilt, -w), at(a, q + tilt, w), 0.034, h, {
        up,
        rng: r,
        chamfer: 0.008,
      });
    }
    for (const s of [-1, 1]) {
      wood(0.2);
      const z = s * (hz - 0.16);
      b.beam(
        at(a, 1.62, z).addScaledVector(back, 0.05),
        at(a, R - 0.06, z).addScaledVector(back, 0.05),
        0.06,
        0.065,
        { rng: r, chamfer: 0.01, up: V(0, 0, 1) },
      );
    }
  }
  // arms, let into the axle
  for (const s of [-1, 1])
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2 + 0.2;
      wood(0.7);
      b.beam(
        at(a, 0.16, s * (hz - 0.02)),
        at(a, 1.82, s * (hz - 0.02)),
        0.09,
        0.13,
        {
          up: V(-Math.sin(a), Math.cos(a), 0),
          rng: r,
          wob: 0.012,
          chamfer: 0.016,
          taper: 0.85,
        },
      );
    }
  // stretchers between the rings
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2 + 0.2;
    wood(0.5);
    b.beam(at(a, 1.3, -hz), at(a, 1.3, hz), 0.06, 0.07, {
      rng: r,
      chamfer: 0.01,
      up: at(a, 1, 0),
    });
  }
  // eight-sided axle with iron hoops and wedged hubs
  b.tint(0x4a3c2e);
  b.ax = [1.1, 0.3, 0];
  b.tube([V(0, 0, -inner), V(0, 0, outer)], [0.2, 0.2], 8);
  for (const s of [-1, 1]) {
    b.tint(0x40342a);
    b.ax = [0.8, 0.2, 0];
    b.tube([V(0, 0, s * hz - 0.13), V(0, 0, s * hz + 0.13)], [0.33, 0.33], 8);
  }
  b.tint(IRON);
  b.ax = [1, 0, 1];
  for (const z of [-hz - 0.2, hz + 0.2, outer - 0.06, -inner * 0.6])
    b.tube([V(0, 0, z - 0.03), V(0, 0, z + 0.03)], [0.215, 0.215], 8);
  b.tube([V(0, 0, outer), V(0, 0, outer + 0.2)], [0.05, 0.05], 8);
  return b;
}
