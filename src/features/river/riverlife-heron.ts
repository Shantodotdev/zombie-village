import * as THREE from "three";
import type { GameContext } from "../../core/types";
import { getGround } from "../ground/ground";
import { RIVER_LINE } from "../ground/river-shape";
import { BRIDGE, MILL, PLAY_HALF } from "../ground/layout";
import { indexAt, placeAt, random, type Threats } from "./riverlife-course";

/**
 * A grey heron. It stands in the shallows, turning its head now and then; when anyone comes too
 * close it lifts off, flies along the river with slow beats and settles further on. Two small
 * meshes, one standing and one in flight, of which one is drawn.
 */

const SHY = 14;

type RGB = [number, number, number];
type Ring = [y: number, z: number, w: number, h: number];

const GREY: RGB = [0.15, 0.155, 0.165];
const PALE: RGB = [0.37, 0.35, 0.32];
const BLACK: RGB = [0.022, 0.022, 0.024];
const BILL: RGB = [0.36, 0.23, 0.07];
const LEG: RGB = [0.14, 0.12, 0.065];

class Shape {
  pos: number[] = [];
  col: number[] = [];
  bend: number[] = [];
  idx: number[] = [];

  /** A skin round a line in the plane x = const; `up` runs from -1 (belly) to 1 (back). */
  tube(
    x: number,
    rings: Ring[],
    seg: number,
    color: (j: number, up: number) => RGB,
    bend: (j: number) => number = () => 0,
  ): void {
    const o = this.pos.length / 3;
    rings.forEach(([y, z, w, h], j) => {
      const a = rings[Math.max(0, j - 1)];
      const b = rings[Math.min(rings.length - 1, j + 1)];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const ty = (b[0] - a[0]) / l;
      const tz = (b[1] - a[1]) / l;
      for (let k = 0; k < seg; k++) {
        const t = (k / seg) * Math.PI * 2;
        const up = Math.cos(t);
        this.pos.push(x + Math.sin(t) * w, y + up * h * tz, z - up * h * ty);
        this.col.push(...color(j, up));
        this.bend.push(bend(j));
        if (!j) continue;
        const p = o + (j - 1) * seg;
        const n = (k + 1) % seg;
        this.idx.push(p + k, p + k + seg, p + n);
        this.idx.push(p + n, p + k + seg, p + n + seg);
      }
    });
  }

  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute("aBend", new THREE.Float32BufferAttribute(this.bend, 1));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    return g;
  }
}

/** Forward is +z, feet at y = 0. */
function standing(): THREE.BufferGeometry {
  const s = new Shape();
  // tail, back, chest, the long S of the neck, head and bill in one skin
  // prettier-ignore
  const line: Ring[] = [
    [0.49, -0.4, 0.012, 0.008], [0.525, -0.3, 0.036, 0.03], [0.565, -0.16, 0.068, 0.07],
    [0.61, 0, 0.082, 0.098], [0.65, 0.11, 0.07, 0.092], [0.7, 0.185, 0.045, 0.06],
    [0.76, 0.222, 0.029, 0.036], [0.82, 0.222, 0.022, 0.026], [0.88, 0.186, 0.0185, 0.022],
    [0.94, 0.148, 0.017, 0.02], [1.0, 0.146, 0.0165, 0.019], [1.045, 0.176, 0.019, 0.022],
    [1.062, 0.215, 0.021, 0.026], [1.06, 0.252, 0.0165, 0.02], [1.052, 0.283, 0.0095, 0.012],
    [1.045, 0.33, 0.006, 0.008], [1.03, 0.41, 0.0015, 0.002],
  ];
  s.tube(
    0,
    line,
    10,
    (j, up) => {
      if (j >= 14) return BILL;
      if (j >= 11) return j === 12 && up > 0.25 && up < 0.9 ? BLACK : PALE;
      if (j >= 6) return up < -0.7 && j % 2 ? BLACK : PALE;
      return up < -0.55 ? PALE : GREY;
    },
    (j) => Math.min(1, Math.max(0, (j - 5) / 6)),
  );
  // folded wings with the black shoulder and flight feathers
  for (const x of [-0.056, 0.056])
    // prettier-ignore
    s.tube(x, [
      [0.675, 0.15, 0.012, 0.02], [0.655, 0.1, 0.034, 0.06], [0.62, 0, 0.044, 0.082],
      [0.58, -0.14, 0.038, 0.07], [0.53, -0.29, 0.024, 0.045], [0.48, -0.44, 0.006, 0.012],
    ], 8, (j, up) => (j === 0 || j >= 4 || (up < -0.6 && j > 1) ? BLACK : GREY));
  for (const x of [-0.04, 0.04]) {
    // prettier-ignore
    s.tube(x, [
      [-0.3, 0.015, 0.007, 0.007], [0.2, 0.0, 0.0065, 0.0065], [0.24, -0.008, 0.011, 0.011],
      [0.28, -0.004, 0.007, 0.007], [0.43, 0.01, 0.009, 0.009], [0.47, 0.012, 0.022, 0.028],
      [0.56, 0.015, 0.032, 0.045],
    ], 6, (j) => (j > 4 ? PALE : LEG));
  }
  // the crest hangs behind the head
  // prettier-ignore
  s.tube(0, [
    [1.083, 0.225, 0.009, 0.004], [1.072, 0.17, 0.008, 0.006], [1.035, 0.11, 0.005, 0.004],
    [0.985, 0.06, 0.001, 0.001],
  ], 5, () => BLACK, () => 1);
  for (const x of [-0.019, 0.019])
    s.tube(
      x,
      [
        [1.066, 0.226, 0.001, 0.001],
        [1.066, 0.231, 0.0035, 0.005],
        [1.066, 0.236, 0.001, 0.001],
      ],
      5,
      () => BLACK,
      () => 1,
    );
  return s.geometry();
}

/** Forward is +z, the middle of the body at the origin; the shader beats the wings. */
function flying(): THREE.BufferGeometry {
  const s = new Shape();
  // prettier-ignore
  const line: Ring[] = [
    [-0.02, -0.42, 0.05, 0.006], [-0.01, -0.3, 0.045, 0.028], [0, -0.14, 0.066, 0.062],
    [0, 0.02, 0.075, 0.08], [-0.01, 0.15, 0.06, 0.082], [-0.02, 0.25, 0.036, 0.075],
    [0.02, 0.33, 0.026, 0.05], [0.045, 0.385, 0.021, 0.026], [0.043, 0.43, 0.015, 0.017],
    [0.038, 0.46, 0.008, 0.01], [0.02, 0.58, 0.0015, 0.002],
  ];
  s.tube(0, line, 10, (j, up) =>
    j >= 9 ? BILL : j >= 4 ? PALE : up < -0.3 ? PALE : GREY,
  );
  for (const x of [-0.02, 0.02])
    // prettier-ignore
    s.tube(x, [
      [-0.035, -0.22, 0.02, 0.02], [-0.03, -0.36, 0.0075, 0.0075], [-0.035, -0.7, 0.0065, 0.0065],
      [-0.04, -0.72, 0.014, 0.008], [-0.05, -0.82, 0.004, 0.003],
    ], 5, () => LEG);
  // span, leading edge, chord
  const wing = [
    [0, 0.13, 0.33],
    [0.14, 0.17, 0.35],
    [0.3, 0.205, 0.36],
    [0.46, 0.19, 0.35],
    [0.62, 0.13, 0.31],
    [0.76, 0.05, 0.25],
    [0.86, -0.03, 0.17],
    [0.91, -0.11, 0.07],
  ];
  const N = 4;
  for (const side of [-1, 1]) {
    const o = s.pos.length / 3;
    wing.forEach(([x, z, c], j) => {
      for (let k = 0; k <= N; k++) {
        const t = k / N;
        // fingers at the tip and a gently scalloped hind edge
        const cut = k === N ? 0.03 * (j % 2) : 0;
        s.pos.push(
          side * (0.05 + x),
          0.045 + 0.05 * Math.sin(Math.min(1, t * 1.4) * Math.PI) * (1 - x),
          z - c * t + cut,
        );
        const dark = t > 0.45 || x > 0.58;
        s.col.push(...(dark ? BLACK : GREY));
        s.bend.push(2);
        if (!j || !k) continue;
        const a = o + (j - 1) * (N + 1) + k;
        const b = a + N + 1;
        if (side > 0) s.idx.push(a - 1, b - 1, a, a, b - 1, b);
        else s.idx.push(a - 1, a, b - 1, a, b, b - 1);
      }
    });
  }
  return s.geometry();
}

export function createHeron(ctx: GameContext, threats: Threats) {
  const { waterY } = getGround();
  const r = random(29);
  const p = { x: 0, z: 0 };

  /* ---- places to stand: a hand's breadth of water, away from bridge and mill ---- */
  const sites: { along: number; off: number; i: number }[] = [];
  RIVER_LINE.forEach((s, i) => {
    if (i % 3 || Math.abs(s.x) > PLAY_HALF - 25) return;
    if (Math.hypot(s.x - BRIDGE.x, s.z - BRIDGE.z) < BRIDGE.length / 2 + 6)
      return;
    if (Math.hypot(s.x - MILL.x, s.z - MILL.z) < 24) return;
    const side = r() < 0.5 ? -1 : 1;
    for (let q = 0.95; q > 0.5; q -= 0.04) {
      placeAt(s.along, side * q * s.half, i, p);
      const d = waterY - ctx.terrain.heightAt(p.x, p.z);
      if (d < 0.07 || d > 0.2) continue;
      if (ctx.collision.isFree(p.x, p.z, 0.5))
        sites.push({ along: s.along, off: side * q * s.half, i });
      return;
    }
  });
  if (!sites.length) return () => {};

  const uniforms = {
    uLook: { value: 0 },
    uBeat: { value: new THREE.Vector2() },
  };
  const mat = new THREE.MeshLambertMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
  });
  mat.customProgramCacheKey = () => "village-heron";
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace(
        "#include <common>",
        "#include <common>\nattribute float aBend;\nuniform float uLook;\nuniform vec2 uBeat;",
      )
      .replace(
        "#include <begin_vertex>",
        `vec3 transformed = position;
        if (aBend > 1.5) {
          float s = max(abs(position.x) - 0.05, 0.0);
          float inner = min(s, 0.42);
          float outer = s - inner;
          transformed.x = sign(position.x) * (0.05 + cos(uBeat.x) * inner + cos(uBeat.x + uBeat.y) * outer);
          transformed.y += sin(uBeat.x) * inner + sin(uBeat.x + uBeat.y) * outer;
        } else if (aBend > 0.0) {
          float a = uLook * aBend;
          vec2 q = position.xz - vec2(0.0, 0.17);
          transformed.xz = vec2(q.x * cos(a) + q.y * sin(a), q.y * cos(a) - q.x * sin(a)) + vec2(0.0, 0.17);
        }`,
      );
  };
  const stand = new THREE.Mesh(standing(), mat);
  const fly = new THREE.Mesh(flying(), mat);
  for (const o of [stand, fly]) {
    o.name = "heron";
    o.castShadow = true;
    o.receiveShadow = true;
    o.frustumCulled = false;
    o.rotation.order = "YXZ";
    o.visible = false;
    ctx.scene.add(o);
  }

  // the first place is a short walk upstream of the bridge
  let site = sites[0];
  for (const s of sites)
    if (Math.abs(RIVER_LINE[s.i].x + 36) < Math.abs(RIVER_LINE[site.i].x + 36))
      site = s;
  let up = false;
  let look = 0;
  let lookAt = 0;
  let lookT = 2;
  let from = site;
  let along = 0;
  let gone = 0;
  let speed = 0;
  let beat = 0;
  let i = site.i;
  let yaw = 0;

  const settle = () => {
    up = false;
    placeAt(site.along, site.off, site.i, p);
    stand.position.set(p.x, ctx.terrain.heightAt(p.x, p.z), p.z);
    // it looks out over the water, a little against the stream
    const s = RIVER_LINE[site.i];
    const o = site.off > 0 ? -1 : 1;
    stand.rotation.set(0, Math.atan2(-s.dz * o - s.dx, s.dx * o - s.dz), 0);
    yaw = stand.rotation.y;
  };

  const flush = (k: number) => {
    // of the places that are far from everyone, one at a fair flight's distance
    let best = -Infinity;
    let pick = site;
    const here = RIVER_LINE[site.i];
    const ahead =
      (here.x - threats.x[k]) * here.dx + (here.z - threats.z[k]) * here.dz;
    for (const s of sites) {
      const d = s.along - site.along;
      if (Math.abs(d) < 38) continue;
      const q = RIVER_LINE[s.i];
      if (threats.closest(q.x, q.z, SHY + 12) >= 0) continue;
      const v =
        -Math.abs(Math.abs(d) - 70) +
        (d * ahead > 0 ? 45 : 0) +
        Math.random() * 25;
      if (v > best) {
        best = v;
        pick = s;
      }
    }
    if (pick === site) return;
    from = site;
    site = pick;
    up = true;
    along = from.along;
    gone = 0;
    speed = 1.6;
    beat = 1.2;
    i = from.i;
    fly.position.copy(stand.position);
    fly.position.y += 0.6;
    fly.rotation.set(0, yaw, 0);
  };
  settle();

  const smooth = (x: number) => {
    const t = Math.min(1, Math.max(0, x));
    return t * t * (3 - 2 * t);
  };

  return (dt: number): void => {
    const pos = up ? fly.position : stand.position;
    const cam = ctx.camera.position;
    const seen = Math.hypot(pos.x - cam.x, pos.z - cam.z) < 130;
    stand.visible = seen && !up;
    fly.visible = seen && up;
    if (!up) {
      const k = threats.closest(pos.x, pos.z, SHY);
      if (k >= 0) return flush(k);
      lookT -= dt;
      if (lookT <= 0) {
        lookT = 2 + Math.random() * 6;
        lookAt = (Math.random() - 0.5) * 1.9;
      }
      look += (lookAt - look) * (1 - Math.exp(-5 * dt));
      uniforms.uLook.value = look;
      return;
    }
    const total = Math.abs(site.along - from.along);
    const dir = Math.sign(site.along - from.along);
    const left = total - gone;
    speed += dt * 3.4;
    speed = Math.min(speed, 8.2, 1.5 + left * 0.55);
    gone += speed * dt;
    if (gone >= total - 0.02) return settle();
    along = from.along + dir * gone;
    // out over the middle of the river and in again to the bank
    const off =
      from.off * (1 - smooth(gone / 16)) + site.off * smooth(1 - left / 14);
    i = placeAt(along, off, indexAt(along, i), p);
    const vx = p.x - fly.position.x;
    const vz = p.z - fly.position.z;
    const want = Math.atan2(vx, vz);
    const turn = Math.atan2(Math.sin(want - yaw), Math.cos(want - yaw));
    const step = turn * (1 - Math.exp(-3.2 * dt));
    yaw += step;
    const y =
      waterY + 0.55 + 6.4 * smooth(gone / 26) * smooth((left - 0.5) / 24);
    const climb = (y - fly.position.y) / Math.max(dt, 1e-4);
    fly.position.set(p.x, y, p.z);
    const roll = -Math.max(
      -0.5,
      Math.min(0.5, (step / Math.max(dt, 1e-4)) * 0.55),
    );
    const ease = 1 - Math.exp(-4 * dt);
    const pitch = -Math.atan2(climb, speed + 2) * 0.8 - (left < 7 ? 0.45 : 0);
    fly.rotation.set(
      fly.rotation.x + (pitch - fly.rotation.x) * ease,
      yaw,
      fly.rotation.z + (roll - fly.rotation.z) * ease,
    );
    // about two and a half slow beats a second, harder while climbing, gliding in to land
    const effort =
      left < 16 ? 0.3 + 0.5 * smooth((3.5 - left) / 3) : climb > 0.4 ? 1 : 0.72;
    beat += dt * (climb > 0.4 ? 17 : 13.5);
    uniforms.uBeat.value.set(
      0.12 + Math.sin(beat) * 0.62 * effort,
      -0.18 + Math.sin(beat - 1.15) * 0.5 * effort,
    );
  };
}
