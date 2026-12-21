import * as THREE from "three";
import type { GameContext, System } from "../core/types";
import { HOUSES, PLAY_HALF, POND } from "./layout";

/**
 * Small signs of life: chimney smoke, a circling flock, butterflies over the meadow,
 * drifting leaves and, after dark, fireflies. All motion runs in vertex shaders from one
 * clock, so the CPU cost is a handful of uniforms and five draw calls.
 */

const HASH = /* glsl */ `
  float h1(float n) { return fract(sin(n * 91.3458) * 47453.5453); }
`;

function rng(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Two folded triangles: a pair of wings, spanning x = -1..1. */
function wings(chord: number): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  // prettier-ignore
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array([
    0, 0, -chord,  0, 0, chord,  -1, 0, chord * 0.15,
    0, 0, chord,   0, 0, -chord,  1, 0, chord * 0.15,
  ]), 3));
  return g;
}

export async function createLife(ctx: GameContext): Promise<System> {
  const root = new THREE.Group();
  root.name = "life";
  ctx.scene.add(root);
  const r = rng(77);

  const clock = { value: 0 };
  const day = { value: 1 };
  const night = { value: 0 };
  const eye = { value: ctx.camera.position };
  const px = { value: 600 };

  const add = (o: THREE.Object3D, order = 5) => {
    o.frustumCulled = false;
    o.renderOrder = order;
    root.add(o);
    return o;
  };

  /* ------------------------------------------------------ chimney smoke */
  {
    const per = 30;
    const src: number[] = [];
    const seed: number[] = [];
    for (const h of HOUSES) {
      if (h.style !== "cottage" && h.style !== "thatched") continue;
      const lx = -h.w / 2 - 0.1;
      const x = h.x + lx * Math.cos(h.rot);
      const z = h.z - lx * Math.sin(h.rot);
      const y =
        ctx.terrain.heightAt(h.x, h.z) + (h.style === "thatched" ? 5.9 : 6.3);
      for (let i = 0; i < per; i++) {
        src.push(x, y, z);
        seed.push((i + r() * 0.6) / per, r());
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(src, 3));
    g.setAttribute("aSeed", new THREE.Float32BufferAttribute(seed, 2));
    const m = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uT: clock, uDay: day, uPx: px },
      vertexShader: /* glsl */ `
        attribute vec2 aSeed;
        uniform float uT, uPx;
        varying float vA;
        varying float vR;
        void main() {
          float life = fract(aSeed.x + uT / 11.0);
          float up = 5.5 * life + 1.6 * sqrt(life);
          vec3 p = position;
          p.y += up;
          // rises straight, then the wind takes it
          float drift = life * life * 5.0;
          p.x += drift + sin(uT * 0.7 + aSeed.y * 40.0 + up) * 0.35 * life;
          p.z += drift * 0.45 + cos(uT * 0.6 + aSeed.y * 31.0 + up * 0.8) * 0.35 * life;
          vA = smoothstep(0.0, 0.08, life) * pow(1.0 - life, 1.6);
          vR = aSeed.y * 6.28 + life * 1.5;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = uPx * (0.5 + 2.6 * life) / max(0.5, -mv.z);
        }`,
      fragmentShader: /* glsl */ `
        uniform float uDay;
        varying float vA;
        varying float vR;
        void main() {
          vec2 q = gl_PointCoord - 0.5;
          float c = cos(vR), s = sin(vR);
          q = mat2(c, -s, s, c) * q;
          float lump = 0.5 + 0.25 * sin(q.x * 17.0 + vR) * cos(q.y * 13.0 - vR);
          float a = smoothstep(0.5, 0.08, length(q) * (0.8 + 0.4 * lump));
          vec3 col = mix(vec3(0.045, 0.05, 0.065), vec3(0.62, 0.63, 0.65), uDay);
          gl_FragColor = vec4(col, a * vA * 0.42);
        }`,
    });
    add(new THREE.Points(g, m));
  }

  /* --------------------------------------------------- birds, butterflies */
  const flyer = (
    n: number,
    geo: THREE.BufferGeometry,
    vertex: string,
    color: string,
    alphaBy: { value: number },
    data: (i: number) => [number, number, number, number],
  ) => {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute("position", geo.getAttribute("position"));
    g.instanceCount = n;
    const a = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) a.set(data(i), i * 4);
    g.setAttribute("aD", new THREE.InstancedBufferAttribute(a, 4));
    const m = new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      transparent: true,
      depthWrite: false,
      uniforms: { uT: clock, uOn: alphaBy, uEye: eye },
      vertexShader:
        HASH +
        /* glsl */ `
        attribute vec4 aD;
        uniform float uT;
        uniform vec3 uEye;
        varying vec3 vC;
        varying float vFar;
        void main() {
          vec3 p, c, dir;
          vC = vec3(1.0);
          float id = aD.w;
          ${vertex}
          vec3 f = normalize(vec3(dir.x, 0.0, dir.z) + 1e-5);
          vec3 right = vec3(-f.z, 0.0, f.x);
          vec3 w = c + right * p.x + vec3(0.0, p.y, 0.0) - f * p.z;
          vec4 mv = viewMatrix * vec4(w, 1.0);
          vFar = -mv.z;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform float uOn;
        varying vec3 vC;
        varying float vFar;
        void main() {
          gl_FragColor = vec4(${color}, uOn * smoothstep(320.0, 160.0, vFar));
          if (gl_FragColor.a < 0.02) discard;
        }`,
    });
    add(new THREE.Mesh(g, m), 4);
  };

  // a loose flock that wheels over the village
  flyer(
    26,
    wings(0.16),
    /* glsl */ `
      float lead = uT * 0.085 + aD.z * 0.35;
      float rad = 48.0 + 20.0 * sin(uT * 0.05 + aD.z) + aD.x * 9.0;
      c = vec3(cos(lead) * rad + aD.y * 6.0, 27.0 + 6.0 * sin(uT * 0.11) + aD.x * 4.0 + sin(uT * 0.9 + id) * 0.8, sin(lead) * rad);
      dir = vec3(-sin(lead), 0.0, cos(lead));
      // a few beats, then a glide
      float beat = smoothstep(-0.2, 0.5, sin(uT * 0.8 + id * 2.1));
      float flap = sin(uT * 13.0 + id * 1.7) * 0.75 * beat + 0.18;
      p = position * 0.62;
      p.y += abs(position.x) * flap * 0.62;
    `,
    "vec3(0.03, 0.03, 0.035)",
    day,
    (i) => [r() * 2 - 1, r() * 2 - 1, (i % 2) * 7 + r(), i],
  );
  // butterflies stay near whoever walks through the meadow
  const flutterAt: [number, number, number, number][] = [];
  for (let k = 0; k < 400 && flutterAt.length < 34; k++) {
    const x = (r() * 2 - 1) * 80;
    const z = (r() * 2 - 1) * 80;
    if (Math.hypot(x, z) < 14 || ctx.terrain.waterAt(x, z) !== null) continue;
    if (!ctx.collision.isFree(x, z, 1.5)) continue;
    flutterAt.push([x, ctx.terrain.heightAt(x, z), z, k]);
  }
  flyer(
    flutterAt.length,
    wings(0.62),
    /* glsl */ `
      float t = uT * (0.5 + 0.3 * h1(id)) + id;
      c = aD.xyz + vec3(sin(t) * 2.6 + sin(t * 2.7) * 0.7, 0.85 + 0.35 * sin(t * 2.3) + 0.12 * sin(uT * 5.0 + id), cos(t * 0.8) * 2.6 + cos(t * 3.1) * 0.6);
      dir = vec3(cos(t) * 2.6 + cos(t * 2.7) * 1.9, 0.0, -sin(t * 0.8) * 2.1 - sin(t * 3.1) * 1.9);
      p = position * 0.05;
      p.y += abs(position.x) * (0.25 + 0.75 * abs(sin(uT * 11.0 + id))) * 0.05;
      p.x *= 0.45 + 0.55 * abs(cos(uT * 11.0 + id));
      float k = h1(id + 3.0);
      vC = k < 0.4 ? vec3(0.85, 0.83, 0.74) : k < 0.7 ? vec3(0.8, 0.5, 0.1) : vec3(0.75, 0.68, 0.2);
    `,
    "vC * 0.8",
    day,
    (i) => flutterAt[i]!,
  );

  /* ------------------------------------------------------ drifting leaves */
  // a box of falling leaves that wraps round the camera
  flyer(
    46,
    (() => {
      const g = new THREE.BufferGeometry();
      // prettier-ignore
      g.setAttribute("position", new THREE.BufferAttribute(new Float32Array([
        -1, 0, 0,  0, 0.25, 0.5,  0, 0.25, -0.5,
        1, 0.1, 0,  0, 0.25, -0.5,  0, 0.25, 0.5,
      ]), 3));
      return g;
    })(),
    /* glsl */ `
      vec3 box = vec3(44.0, 9.0, 44.0);
      vec3 q = aD.xyz * box + vec3(uT * 0.9, -uT * (0.55 + 0.3 * h1(id)), uT * 0.4);
      q += vec3(sin(uT * 1.1 + id) * 0.7, 0.0, cos(uT * 0.9 + id * 1.3) * 0.7);
      vec3 o = vec3(uEye.x, 0.0, uEye.z) - vec3(box.x, 0.0, box.z) * 0.5;
      c.xz = o.xz + mod(q.xz - o.xz, box.xz);
      c.y = uEye.y - 2.2 + mod(q.y, box.y);
      float a = uT * (1.2 + h1(id + 1.0)) + id;
      dir = vec3(cos(a), 0.0, sin(a));
      float tilt = sin(uT * 2.3 + id) * 1.1;
      p = position * 0.03;
      p = vec3(p.x, p.y * cos(tilt) - p.z * sin(tilt), p.y * sin(tilt) + p.z * cos(tilt));
      vC = mix(vec3(0.2, 0.26, 0.06), vec3(0.42, 0.27, 0.07), h1(id + 9.0));
    `,
    "vC",
    day,
    (i) => [r(), r(), r(), i],
  );

  /* ------------------------------------------------------------ fireflies */
  {
    const n = 170;
    const pos: number[] = [];
    const seed: number[] = [];
    for (let k = 0; k < 2000 && seed.length < n; k++) {
      const nearPond = r() < 0.5;
      const a = r() * Math.PI * 2;
      const d = nearPond ? 15 + r() * 14 : 16 + r() * 70;
      const x = (nearPond ? POND.x : 0) + Math.cos(a) * d;
      const z = (nearPond ? POND.z : 0) + Math.sin(a) * d;
      if (Math.abs(x) > PLAY_HALF || Math.abs(z) > PLAY_HALF) continue;
      if (!ctx.collision.isFree(x, z, 0.8)) continue;
      const w = ctx.terrain.waterAt(x, z);
      const y = w ?? ctx.terrain.heightAt(x, z);
      pos.push(x, y + 0.5 + r() * 1.1, z);
      seed.push(r());
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("aS", new THREE.Float32BufferAttribute(seed, 1));
    const m = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uT: clock, uOn: night, uPx: px },
      vertexShader: /* glsl */ `
        attribute float aS;
        uniform float uT, uPx, uOn;
        varying float vA;
        void main() {
          float t = uT * (0.25 + aS * 0.2) + aS * 60.0;
          vec3 p = position + vec3(sin(t) + 0.5 * sin(t * 2.3), 0.35 * sin(t * 1.7), cos(t * 0.8) + 0.5 * cos(t * 2.1)) * 1.3;
          vec4 mv = viewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          // slow pulses with long dark gaps
          float beat = sin(uT * (0.9 + aS * 0.5) + aS * 90.0);
          vA = smoothstep(0.0, 0.8, beat) * uOn;
          float s = uPx * 0.16 / max(0.5, -mv.z);
          vA *= min(1.0, s / 2.0);
          gl_PointSize = clamp(s, 2.0, 40.0);
        }`,
      fragmentShader: /* glsl */ `
        varying float vA;
        void main() {
          float d = length(gl_PointCoord - 0.5) * 2.0;
          float a = exp(-d * d * 5.0) - 0.007;
          gl_FragColor = vec4(vec3(1.1, 1.35, 0.35) * max(a, 0.0) * vA * 2.6, 1.0);
        }`,
    });
    add(new THREE.Points(g, m), 6);
  }

  const size = new THREE.Vector2();
  return {
    update(_dt, time) {
      clock.value = time;
      const n = ctx.time?.nightFactor ?? 0;
      day.value = Math.max(0, 1 - n * 1.6);
      night.value = Math.max(0, (n - 0.5) * 2);
      ctx.renderer.getDrawingBufferSize(size);
      px.value =
        size.y / (2 * Math.tan(THREE.MathUtils.degToRad(ctx.camera.fov / 2)));
      root.children.forEach((c) => {
        if (c.renderOrder === 4) c.visible = day.value > 0.03;
        if (c.renderOrder === 6) c.visible = night.value > 0.03;
      });
    },
    dispose() {
      ctx.scene.remove(root);
    },
  };
}
