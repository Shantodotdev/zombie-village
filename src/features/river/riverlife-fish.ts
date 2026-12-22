import * as THREE from "three";
import type { GameContext } from "../../core/types";
import { sfx } from "../player/audio";
import { getGround } from "../ground/ground";
import { RIVER_LINE } from "../ground/river-shape";
import { impact } from "../effects/impact";
import { indexAt, placeAt, random, type Threats } from "./riverlife-course";

/**
 * Trout. Each shoal holds its place in a clear shallow with noses to the current, shoots off when
 * someone comes close and drifts back when the water has been quiet for a while. Now and then one
 * rises to a fly, and seldom one leaps.
 */

const SHOALS = 9;
const SEE = 42;
const SCARE = 4.6;

interface Fish {
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  /** Place in the shoal: metres along and across the stream from its middle. */
  along: number;
  off: number;
  yaw: number;
  len: number;
  /** Tail beat: phase and width. */
  beat: number;
  wag: number;
  seed: number;
  /** Seconds of flight left. */
  dash: number;
  fx: number;
  fz: number;
}

interface Shoal {
  i: number;
  along: number;
  off: number;
  x: number;
  z: number;
  fish: Fish[];
  /** Seconds it stays where it fled to. */
  away: number;
  shift: number;
}

/** A trout of length 1, nose at -z, seen mostly from above. */
function troutGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const R = 8;
  // z, half width, half height
  const rings = [
    [-0.5, 0.012, 0.012],
    [-0.46, 0.036, 0.036],
    [-0.37, 0.056, 0.068],
    [-0.23, 0.065, 0.093],
    [-0.06, 0.057, 0.095],
    [0.12, 0.039, 0.072],
    [0.27, 0.02, 0.044],
    [0.38, 0.009, 0.034],
  ];
  rings.forEach(([z, w, h], j) => {
    for (let k = 0; k < R; k++) {
      const a = (k / R) * Math.PI * 2;
      const up = Math.cos(a);
      pos.push(Math.sin(a) * w, up * h, z);
      // dark olive back, brassy flank, pale belly
      const t = (up + 1) / 2;
      const m = 0.9 + 0.2 * Math.sin(j * 7.1 + k * 4.3);
      if (t > 0.6) col.push(0.05 * m, 0.048 * m, 0.02 * m);
      else if (t > 0.3) col.push(0.13 * m, 0.1 * m, 0.04 * m);
      else col.push(0.42, 0.38, 0.26);
      if (j) {
        const a0 = (j - 1) * R + k;
        const a1 = (j - 1) * R + ((k + 1) % R);
        idx.push(a0, a0 + R, a1, a1, a0 + R, a1 + R);
      }
    }
  });
  const fin = (...p: number[]) => {
    const b = pos.length / 3;
    pos.push(...p);
    for (let i = 0; i < p.length / 3; i++) col.push(0.05, 0.042, 0.018);
    for (let i = 2; i < p.length / 3; i++)
      idx.push(b, b + i - 1, b + i, b, b + i, b + i - 1);
  };
  // tail, back fin, breast fins
  // prettier-ignore
  fin(0, 0.03, 0.37, 0, 0.085, 0.5, 0, 0.0, 0.465, 0, -0.085, 0.5, 0, -0.03, 0.37);
  fin(0, 0.09, -0.08, 0, 0.15, 0.0, 0, 0.085, 0.1);
  fin(0.05, -0.04, -0.29, 0.155, -0.05, -0.17, 0.055, -0.045, -0.2);
  fin(-0.05, -0.04, -0.29, -0.155, -0.05, -0.17, -0.055, -0.045, -0.2);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export function createFish(ctx: GameContext, threats: Threats) {
  const { waterY } = getGround();
  const r = random(4101);
  const depthAt = (x: number, z: number) => waterY - ctx.terrain.heightAt(x, z);

  /* ---- shoals: clear shallows, some of them in view of the bridge and the mill ---- */
  const shoals: Shoal[] = [];
  const p = { x: 0, z: 0 };
  const tryAt = (i: number) => {
    const s = RIVER_LINE[i];
    for (let k = 0; k < 14; k++) {
      const off = (r() * 1.5 - 0.75) * s.half;
      placeAt(s.along, off, i, p);
      const d = depthAt(p.x, p.z);
      if (d < 0.3 || d > 0.68) continue;
      const fish: Fish[] = [];
      const n = 5 + Math.floor(r() * 4);
      for (let f = 0; f < n; f++)
        fish.push({
          x: p.x,
          y: waterY - 0.3,
          z: p.z,
          vx: 0,
          vz: 0,
          along: (r() - 0.5) * 3.4,
          off: (r() - 0.5) * 1.7,
          yaw: Math.atan2(s.dx, s.dz),
          len: 0.3 + r() * r() * 0.26,
          beat: r() * 6,
          wag: 0.3,
          seed: r() * 100,
          dash: 0,
          fx: 0,
          fz: 0,
        });
      // prettier-ignore
      shoals.push({ i, along: s.along, off, x: p.x, z: p.z, fish, away: 0, shift: 0 });
      return true;
    }
    return false;
  };
  const byX = (x: number) => RIVER_LINE.findIndex((s) => s.x >= x);
  for (const x of [-5.5, 3.5, 42]) tryAt(byX(x));
  for (let k = 0; k < 80 && shoals.length < SHOALS; k++) {
    const i = byX(r() * 230 - 115);
    if (shoals.every((s) => Math.abs(s.i - i) > 17)) tryAt(i);
  }

  const total = shoals.reduce((n, s) => n + s.fish.length, 0);
  if (!total) return () => {};
  const geo = troutGeometry();
  const swim = new THREE.InstancedBufferAttribute(
    new Float32Array(total * 2),
    2,
  );
  swim.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute("aSwim", swim);
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  mat.customProgramCacheKey = () => "village-trout";
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec2 aSwim;")
      .replace(
        "#include <begin_vertex>",
        `vec3 transformed = position;
        float bend = position.z + 0.5;
        transformed.x += sin(aSwim.x - position.z * 5.5) * aSwim.y * (0.012 + 0.11 * bend * bend);`,
      );
  };
  const mesh = new THREE.InstancedMesh(geo, mat, total);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  // the shadow on the bed is what gives a trout away
  mesh.castShadow = true;
  mesh.name = "pond_trout";
  mesh.frustumCulled = false;
  mesh.count = 0;
  ctx.scene.add(mesh);

  const m = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const e = new THREE.Euler(0, 0, 0, "YXZ");
  const at = new THREE.Vector3();
  const scale = new THREE.Vector3();
  /** The one that is rising or leaping. */
  let star: Fish | null = null;
  let leap = false;
  let starT = 0;
  let next = 6;

  const scareShoal = (s: Shoal, tx: number, tz: number) => {
    const c = RIVER_LINE[s.i];
    // up or down the stream, away from the feet, each by its own way
    const away = (s.x - tx) * c.dx + (s.z - tz) * c.dz >= 0 ? 1 : -1;
    s.away = 9 + Math.random() * 10;
    s.shift = away * (4 + Math.random() * 4);
    for (const f of s.fish) {
      const side = (Math.random() - 0.5) * 1.1;
      f.fx = away * c.dx - side * c.dz;
      f.fz = away * c.dz + side * c.dx;
      f.dash = 0.6 + Math.random() * 0.9;
    }
  };

  return (dt: number, time: number): void => {
    if (dt <= 0) return;
    const cam = ctx.camera.position;
    let n = 0;
    let close: Shoal | null = null;
    for (const s of shoals) {
      const dc = Math.hypot(s.x - cam.x, s.z - cam.z);
      if (dc > SEE) continue;
      if (dc < 26) close = s;
      const k = threats.closest(s.x, s.z, SCARE, 1);
      if (k >= 0 && s.away <= 0) scareShoal(s, threats.x[k], threats.z[k]);
      s.away -= dt;
      if (s.away <= 0) s.shift *= Math.exp(-dt * 0.25);
      const c = RIVER_LINE[s.i];
      placeAt(
        s.along + s.shift,
        s.off * (1 - 0.06 * Math.abs(s.shift)),
        s.i,
        p,
      );
      s.x = p.x;
      s.z = p.z;
      for (const f of s.fish) {
        // hold a place that wanders a little
        const u = time * 0.23 + f.seed;
        const a = f.along + 0.35 * Math.sin(u) + 0.2 * Math.sin(u * 2.7);
        const o =
          f.off + 0.22 * Math.sin(u * 1.3 + 2) + 0.1 * Math.sin(u * 3.1);
        const hx = s.x + c.dx * a - c.dz * o - f.x;
        const hz = s.z + c.dz * a + c.dx * o - f.z;
        let wx = hx * 0.7;
        let wz = hz * 0.7;
        const wl = Math.hypot(wx, wz);
        const top = s.away > 0 ? 1.1 : 0.45;
        if (wl > top) {
          wx *= top / wl;
          wz *= top / wl;
        }
        let rate = 2.2;
        if (f.dash > 0) {
          f.dash -= dt;
          wx = f.fx * 3.6;
          wz = f.fz * 3.6;
          rate = 11;
        }
        const b = 1 - Math.exp(-rate * dt);
        f.vx += (wx - f.vx) * b;
        f.vz += (wz - f.vz) * b;
        // do not run aground: slide along the slope of the bank
        const nx = f.x + f.vx * dt;
        const nz = f.z + f.vz * dt;
        let d = depthAt(nx, nz);
        if (d > 0.2) {
          f.x = nx;
          f.z = nz;
        } else {
          const mid = RIVER_LINE[indexAt(c.along + s.shift, s.i)];
          f.x += (mid.x - f.x) * Math.min(1, dt * 0.8);
          f.z += (mid.z - f.z) * Math.min(1, dt * 0.8);
          f.dash = 0;
          d = Math.max(0.2, depthAt(f.x, f.z));
        }
        const speed = Math.hypot(f.vx, f.vz);
        // nose into the current unless it really goes somewhere
        const ex = f.vx * 1.6 - c.dx * 0.45;
        const ez = f.vz * 1.6 - c.dz * 0.45;
        const want = Math.atan2(-ex, -ez) + 0.07 * Math.sin(u * 5.1);
        const turn = Math.atan2(Math.sin(want - f.yaw), Math.cos(want - f.yaw));
        f.yaw += turn * (1 - Math.exp(-(2.5 + speed * 5) * dt));
        f.wag +=
          (Math.min(1.5, 0.6 + speed * 0.5) - f.wag) * (1 - Math.exp(-6 * dt));
        f.beat += dt * (4.5 + speed * 11);

        const low = waterY - Math.max(0.1, d * 0.42);
        f.y += (low - f.y) * (1 - Math.exp(-2 * dt));
        let y = f.y;
        let pitch = 0;
        if (f === star) {
          starT += dt;
          if (leap) {
            // out in a low arc and back with a slap
            const v = 2.35;
            const span = (2 * v) / 9.8;
            const q = starT - 0.35;
            if (q < 0) y = f.y + (waterY - 0.05 - f.y) * (starT / 0.35);
            else y = waterY - 0.05 + v * q - 4.9 * q * q;
            pitch = q < 0 ? 0.6 : Math.atan2(v - 9.8 * q, 1.4);
            f.x += Math.sin(f.yaw) * -1.4 * dt;
            f.z += Math.cos(f.yaw) * -1.4 * dt;
            f.wag = 1.5;
            if (q >= 0 && q - dt < 0)
              impact.splash(at.set(f.x, waterY, f.z), 0.3, 0.16);
            if (q > span) {
              impact.splash(at.set(f.x, waterY, f.z), 0.6, 0.3);
              f.y = waterY - 0.1;
              star = null;
            }
          } else {
            const q = Math.min(1, starT / 0.9);
            y = f.y + (waterY - 0.035 - f.y) * Math.sin(q * Math.PI);
            pitch = 0.45 * Math.cos(q * Math.PI);
            if (q >= 0.5 && q - dt / 0.9 < 0.5) {
              impact.ring(f.x, f.z, 0.32);
              sfx.splash(0.1, at.set(f.x, waterY, f.z));
            }
            if (q >= 1) star = null;
          }
        }
        // a flash of the pale flank as it turns away
        const roll = Math.max(-0.7, Math.min(0.7, turn * speed * 0.8));
        e.set(pitch, f.yaw, roll);
        m.compose(
          at.set(f.x, y, f.z),
          quat.setFromEuler(e),
          scale.setScalar(f.len),
        );
        mesh.setMatrixAt(n, m);
        swim.setXY(n, f.beat, f.wag);
        n++;
      }
    }
    mesh.count = n;
    mesh.visible = n > 0;
    if (n) mesh.instanceMatrix.needsUpdate = swim.needsUpdate = true;

    next -= dt;
    if (next <= 0) {
      next = 7 + Math.random() * 16;
      if (close && close.away <= 0 && !star) {
        star = close.fish[Math.floor(Math.random() * close.fish.length)];
        starT = 0;
        leap = Math.random() < 0.3;
      }
    }
    if (!close) star = null;
  };
}
