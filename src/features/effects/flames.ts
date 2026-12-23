import * as THREE from "three";
import type { GameContext, System } from "../../core/types";
import { noise } from "../player/audio";
import { playerStatus } from "../player/status";
import { createSmoke } from "./smoke";

/** `uGain` of a flame material, by night and by day. */
export const FLAME_GAIN = { night: 0.44, day: 1.15 };

/**
 * Fire on camera-facing cards: a burning body with a soft, torn edge, which partly hides what is
 * behind it, yellow-hot at the foot and red at the rim. `licking`: sheets that run into each other,
 * for fire that clings to something; otherwise single tongues, as over logs.
 */
export function flameMaterial(licking = false): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    defines: licking ? { LICKING: 1 } : {},
    transparent: true,
    depthWrite: false,
    // premultiplied "over": flame covers, and only its faint glow adds to what is behind
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    side: THREE.DoubleSide,
    // uGain: how bright it burns; the eye is opened wide at night, so more of it by day
    uniforms: {
      uTime: { value: 0 },
      uHeat: { value: 0 },
      uGain: { value: FLAME_GAIN.night },
    },
    vertexShader: /* glsl */ `
      // which way the tip is blown (m); w = 0 for a flame on a body, which stands clear of it.
      // Without the attribute it reads 0, 0, 0, 1.
      attribute vec4 aLean;
      varying vec2 vUv; varying float vSeed;
      void main() {
        vUv = uv;
        vec4 c = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        vSeed = fract(float(gl_InstanceID) * 0.377);
        vec2 size = vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz));
        vec3 to = normalize(vec3(cameraPosition.x - c.x, 0.0, cameraPosition.z - c.z) + 1e-5);
        vec3 side = vec3(to.z, 0.0, -to.x);
        vec3 w = c.xyz + side * position.x * size.x + vec3(0.0, position.y * size.y, 0.0);
        if (aLean.w < 0.5) {
          // seen from above it still has a face, not just an edge
          vec3 eye = normalize(cameraPosition - c.xyz);
          vec3 up = normalize(vec3(0.0, 1.0, 0.0) - eye * eye.y * 0.9);
          side = normalize(cross(up, eye));
          w = c.xyz + side * position.x * size.x + up * position.y * size.y * mix(1.0, 0.65, abs(eye.y));
          w += aLean.xyz * position.y * position.y + eye * size.x * 0.3;
        }
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv; varying float vSeed;
      uniform float uTime; uniform float uHeat; uniform float uGain;
      float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float vn(vec2 p) {
        vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
      }
      float fbm(vec2 p) { return vn(p) * 0.55 + vn(p * 2.1 + 7.3) * 0.3 + vn(p * 4.3 + 1.7) * 0.15; }
      void main() {
        // how many tongues across and up, how fast they narrow and how high they reach
        #ifdef LICKING
        const vec2 GRAIN = vec2(3.4, 2.2);
        const float SLIM = 1.35, FALL = 0.62, SOLID = 0.82;
        #else
        const vec2 GRAIN = vec2(2.7, 2.0);
        const float SLIM = 1.15, FALL = 0.7, SOLID = 1.0;
        #endif
        vec2 p = vec2((vUv.x - 0.5) * 2.0, vUv.y);
        float t = uTime * (1.0 + vSeed * 0.35) + vSeed * 31.0;
        // the rising air twists it, the more the higher it gets
        vec2 q = p;
        q.x += (fbm(vec2(p.x * 1.7 + vSeed * 9.0, p.y * 2.0 - t * 1.9)) - 0.5) * (0.2 + 1.0 * p.y);
        q.y += (fbm(vec2(p.x * 2.3 - vSeed * 5.0, p.y * 1.6 - t * 2.6)) - 0.5) * 0.4 * p.y;
        // stretched upwards and streaming, with sharp creases between the tongues
        float n = fbm(vec2(q.x * GRAIN.x + vSeed * 13.0, q.y * GRAIN.y - t * 2.9));
        float crease = 1.0 - abs(fbm(vec2(q.x * GRAIN.x * 2.0 + 4.0, q.y * GRAIN.y * 1.4 - t * 4.1)) * 2.0 - 1.0);
        float f = 1.0 - abs(q.x) * (SLIM + q.y * 1.5) - q.y * FALL;
        f += (n - 0.55) * (1.1 + q.y * 1.5) + (crease - 0.75) * 0.4;
        // nothing may reach the sides of the card
        float card = smoothstep(0.0, 0.12, vUv.y) * smoothstep(1.0, 0.82, vUv.y) * smoothstep(1.0, 0.72, abs(p.x));
        f *= card;
        float body = smoothstep(0.07, 0.36, f);
        float hot = clamp((f - 0.15) * 1.0 + (n - 0.5) * 0.7 + (crease - 0.7) * 0.2 - p.y * 0.2, 0.0, 1.0);
        vec3 col = mix(vec3(0.45, 0.03, 0.0), vec3(0.8, 0.09, 0.002), smoothstep(0.0, 0.25, hot));
        col = mix(col, vec3(1.0, 0.24, 0.01), smoothstep(0.2, 0.55, hot));
        col = mix(col, vec3(1.08, 0.45, 0.04), smoothstep(0.5, 0.82, hot));
        col = mix(col, vec3(1.15, 0.72, 0.24), smoothstep(0.8, 1.0, hot));
        float cover = body * mix(0.6, 0.86, hot) * SOLID * uHeat;
        float glow = smoothstep(-0.45, 0.3, f) * (1.0 - body) * card * 0.06 * uHeat;
        gl_FragColor = vec4(col * cover * uGain + vec3(1.0, 0.2, 0.015) * glow, cover);
        #include <colorspace_fragment>
      }`,
  });
}

export function flameGeometry(): THREE.BufferGeometry {
  return new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
}

/** One burning thing. Move `at` every frame; set `left` to 0 to put it out. */
export interface Flame {
  at: THREE.Vector3;
  size: number;
  /** Seconds left. */
  left: number;
  age: number;
  /** Speed of what it sits on: the flame trails behind. */
  vx: number;
  vz: number;
  /** Which of the tongues it looks like. */
  slot: number;
  /** The body that burns with it: whoever comes too close is burnt. Null for a mere arrow. */
  body: object | null;
}

/** Fires that stay where they are, and burn whoever walks into them. */
export const hearths: {
  x: number;
  y: number;
  z: number;
  r: number;
  hot(): boolean;
}[] = [];

const BURNS = {
  /** This close to a flame on a body (m), over the ground. */
  reach: 0.62,
  /** Health per second from one fire, and at most from several. */
  one: 8,
  most: 14,
  tick: 0.35,
};

const MAX = 260;
const SPARKS = 200;
const list: Flame[] = [];
const free: number[] = Array.from({ length: MAX }, (_, i) => MAX - 1 - i);

export const flames = {
  light(at: THREE.Vector3, size: number, seconds: number): Flame {
    if (!free.length) drop(0);
    const f: Flame = {
      at: at.clone(),
      size,
      left: seconds,
      age: 0,
      vx: 0,
      vz: 0,
      slot: free.pop()!,
      body: null,
    };
    list.push(f);
    return f;
  },
};

function drop(i: number): void {
  const f = list[i]!;
  f.left = 0;
  free.push(f.slot);
  list.splice(i, 1);
}

/** Sparks that fly up from what burns, drawn out along their way. */
function createSparks(ctx: GameContext) {
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(
      [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0],
      3,
    ),
  );
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  const at = new Float32Array(SPARKS * 4);
  const vel = new Float32Array(SPARKS * 3);
  const life = new Float32Array(SPARKS);
  const aAt = new THREE.InstancedBufferAttribute(at, 4);
  const aVel = new THREE.InstancedBufferAttribute(vel, 3);
  aAt.setUsage(THREE.DynamicDrawUsage);
  aVel.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute("aAt", aAt);
  geo.setAttribute("aVel", aVel);
  geo.instanceCount = SPARKS;
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      attribute vec4 aAt; attribute vec3 aVel;
      varying vec2 vP; varying float vHot;
      void main() {
        vP = position.xy; vHot = aAt.w;
        vec4 mv = viewMatrix * vec4(aAt.xyz, 1.0);
        vec2 v = (viewMatrix * vec4(aVel, 0.0)).xy;
        float sp = length(v);
        vec2 y = sp > 0.05 ? v / sp : vec2(0.0, 1.0);
        float r = 0.0035 + 0.0013 * -mv.z;
        mv.xy += vec2(y.y, -y.x) * position.x * r + y * position.y * (r + sp * 0.012);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vP; varying float vHot;
      void main() {
        float k = 1.0 - dot(vP, vP);
        if (k <= 0.0 || vHot <= 0.0) discard;
        gl_FragColor = vec4(mix(vec3(0.9, 0.12, 0.01), vec3(1.0, 0.5, 0.12), vHot) * k * min(1.0, vHot * 2.0), 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 7;
  ctx.scene.add(mesh);
  let head = 0;
  let alive = 0;
  return {
    fly(f: Flame): void {
      const i = head;
      head = (head + 1) % SPARKS;
      const r = Math.random;
      const w = f.size * 0.4;
      at[i * 4] = f.at.x + (r() - 0.5) * w;
      at[i * 4 + 1] = f.at.y + r() * f.size * 0.5;
      at[i * 4 + 2] = f.at.z + (r() - 0.5) * w;
      vel[i * 3] = f.vx * 0.4 + (r() - 0.5) * 1.1;
      vel[i * 3 + 1] = 1.2 + r() * 1.9;
      vel[i * 3 + 2] = f.vz * 0.4 + (r() - 0.5) * 1.1;
      life[i] = 0.6 + r() * 1.3;
      at[i * 4 + 3] = 1;
      alive = 1;
    },
    update(dt: number, time: number): void {
      mesh.visible = alive > 0;
      if (!alive || dt <= 0) return;
      alive = 0;
      for (let i = 0; i < SPARKS; i++) {
        if (life[i]! <= 0) continue;
        life[i]! -= dt;
        const j = i * 3;
        const k = i * 4;
        vel[j]! += (Math.sin(time * 6 + i * 2.1) * 2.4 + 0.5) * dt;
        vel[j + 1]! += (0.7 - vel[j + 1]!) * dt * 0.8;
        vel[j + 2]! += Math.cos(time * 5.1 + i * 1.3) * 2.4 * dt;
        at[k]! += vel[j]! * dt;
        at[k + 1]! += vel[j + 1]! * dt;
        at[k + 2]! += vel[j + 2]! * dt;
        at[k + 3] = Math.max(0, Math.min(1, life[i]! * 1.4));
        alive++;
      }
      aAt.needsUpdate = aVel.needsUpdate = true;
    },
    dispose(): void {
      ctx.scene.remove(mesh);
      geo.dispose();
      mat.dispose();
    },
  };
}

/** Draws every flame in one call, with a light at the ones nearest to the camera. */
export function createFlames(ctx: GameContext): System {
  const mat = flameMaterial(true);
  mat.uniforms.uHeat!.value = 1;
  const geo = flameGeometry();
  const lean = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
  lean.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute("aLean", lean);
  const im = new THREE.InstancedMesh(geo, mat, MAX);
  im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  im.frustumCulled = false;
  im.renderOrder = 6;
  im.count = 0;
  ctx.scene.add(im);
  const glow = new THREE.PointLight(0xff8a3a, 0, 11, 1.8);
  glow.position.set(0, -50, 0);
  ctx.scene.add(glow);
  const sparks = createSparks(ctx);
  const fumes = createSmoke(ctx);
  const m = new THREE.Matrix4();
  const none = new THREE.Matrix4().makeScale(0, 0, 0);
  for (let i = 0; i < MAX; i++) im.setMatrixAt(i, none);
  let roarAt = 0;
  let shown = 0;

  /** The roar and the crackle of all of it, as heard from here. */
  function sound(dt: number, time: number, loud: number): void {
    if (loud < 0.02) return;
    if (time > roarAt) {
      roarAt = time + 0.32 + Math.random() * 0.2;
      const g = Math.min(0.34, loud * 0.13);
      noise({
        type: "lowpass",
        freq: 260 + Math.random() * 260,
        freqEnd: 170,
        q: 0.5,
        dur: 0.95,
        attack: 0.3,
        gain: g,
      });
      noise({
        freq: 750 + Math.random() * 500,
        q: 0.6,
        dur: 0.6,
        attack: 0.2,
        gain: g * 0.35,
      });
    }
    if (Math.random() < dt * Math.min(26, 6 + loud * 9))
      noise({
        freq: 1300 + Math.random() * 3800,
        q: 1.5 + Math.random() * 3,
        dur: 0.012 + Math.random() * 0.035,
        gain: Math.min(0.3, loud * 0.11) * (0.25 + Math.random() ** 3),
      });
  }

  /** The player stands in it. */
  let scaldT = 0;
  const hot = new Set<object>();
  const from = new THREE.Vector3();
  function scald(dt: number): void {
    scaldT = Math.max(0, scaldT - dt);
    if (scaldT > 0 || !ctx.playing || !ctx.player?.alive) return;
    const p = ctx.player.position;
    // the position of the player is that of the eyes
    const feet = p.y - (playerStatus.crouching ? 1.05 : 1.65);
    const level = ctx.terrain.waterAt(p.x, p.z);
    if (level !== null && feet < level) return;
    hot.clear();
    for (const f of list) {
      if (!f.body || hot.has(f.body) || f.age < 0.25 || f.left < 0.2) continue;
      // from the soles to over the head
      if (f.at.y < feet - 0.5 || f.at.y > p.y + 0.3) continue;
      if (Math.hypot(f.at.x - p.x, f.at.z - p.z) > BURNS.reach) continue;
      hot.add(f.body);
      from.copy(f.at);
    }
    for (const h of hearths) {
      if (!h.hot() || Math.abs(h.y - feet) > 1) continue;
      if (Math.hypot(h.x - p.x, h.z - p.z) > h.r) continue;
      hot.add(h);
      from.set(h.x, h.y, h.z);
    }
    if (!hot.size) return;
    scaldT = BURNS.tick;
    const rate = Math.min(BURNS.most, BURNS.one * hot.size);
    ctx.player.damage(rate * BURNS.tick, from);
    // it sizzles
    noise({
      type: "highpass",
      freq: 3200,
      freqEnd: 5200,
      dur: 0.4,
      attack: 0.02,
      gain: 0.16,
    });
  }

  return {
    update(dt, time) {
      if (dt > 0) scald(dt);
      let near: Flame | null = null;
      let nd = 40 * 40;
      let top = 0;
      let loud = 0;
      const eye = ctx.camera.position;
      for (let i = list.length - 1; i >= 0; i--) {
        const f = list[i]!;
        f.left -= dt;
        f.age += dt;
        if (f.left <= 0) {
          im.setMatrixAt(f.slot, none);
          drop(i);
          continue;
        }
        const k = f.size * Math.min(1, f.age * 4) * Math.min(1, f.left * 1.5);
        const s = f.slot;
        // no two alike, and none the same for long
        const puls = 0.86 + 0.2 * Math.sin(time * (5 + (s % 7)) + s * 1.7);
        const run = Math.hypot(f.vx, f.vz);
        const high = k * puls * (1 - Math.min(0.35, run * 0.07));
        m.makeScale(k * 0.9, high * 1.4, 1).setPosition(
          f.at.x,
          f.at.y - k * 0.12,
          f.at.z,
        );
        im.setMatrixAt(s, m);
        const back = Math.min(1, 0.32 * k);
        lean.setXYZW(
          s,
          -f.vx * back + Math.sin(time * 3.1 + s) * 0.1 * k + 0.07 * k,
          0,
          -f.vz * back + Math.cos(time * 2.7 + s * 2) * 0.1 * k,
          0,
        );
        top = Math.max(top, s + 1);
        const far = f.at.distanceTo(eye);
        const d = (far * far) / (k + 0.05);
        if (d < nd) {
          nd = d;
          near = f;
        }
        if (f.size > 0.2) {
          loud += (k * 0.35) / (1 + far * far * 0.02);
          if (far < 35 && Math.random() < dt * k * 2.6) sparks.fly(f);
        }
      }
      shown = top;
      im.count = shown;
      if (shown) {
        im.instanceMatrix.needsUpdate = lean.needsUpdate = true;
        mat.uniforms.uTime!.value = time;
        mat.uniforms.uGain!.value = THREE.MathUtils.lerp(
          FLAME_GAIN.day,
          FLAME_GAIN.night,
          ctx.time?.nightFactor ?? 1,
        );
      }
      if (near) {
        // the whole blaze it belongs to
        let heat = 0;
        const c = glow.position.set(0, 0, 0);
        for (const f of list) {
          if (f.at.distanceToSquared(near.at) > 2.4) continue;
          const k = f.size * Math.min(1, f.age * 2) * Math.min(1, f.left);
          c.addScaledVector(f.at, k);
          heat += k;
        }
        if (heat > 0) c.divideScalar(heat);
        else c.copy(near.at);
        c.y += 0.25;
        const fl = 0.84 + 0.16 * Math.sin(time * 17) * Math.sin(time * 7.3);
        glow.intensity = Math.min(1.5, heat * 0.55 + near.size * 0.5) * 11 * fl;
      } else glow.intensity = 0;
      sparks.update(dt, time);
      fumes.update(dt, time);
      if (dt > 0 && ctx.playing) sound(dt, time, loud);
    },
    dispose() {
      ctx.scene.remove(im, glow);
      sparks.dispose();
      fumes.dispose();
      while (list.length) drop(0);
    },
  };
}
