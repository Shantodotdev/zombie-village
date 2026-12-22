import * as THREE from "three";
import type { GameContext, System } from "../../core/types";
import type { LanternSpot } from "./houses";
import { lampMood, unrest } from "./unrest";
import type { Mats } from "./util";

// A lamp is not a point: without this, whatever is within a hand of one burns out to white.
THREE.ShaderChunk.lights_pars_begin =
  THREE.ShaderChunk.lights_pars_begin.replace(
    "max( pow( lightDistance, decayExponent ), 0.01 )",
    "( pow( lightDistance, decayExponent ) + 1.1 )",
  );

/** Tuning knobs for the night lighting. */
export const NIGHT = {
  maxPointLights: 6,
  lightColor: 0xffa45c,
  /** candela */
  lightIntensity: 25,
  lightDistance: 17,
  haloSize: 0.85,
  windowGlow: 1.7,
  /** Fill light carried by the player (candela). */
  eyes: 0.9,
};

/** Lamps somebody has seen to tonight burn brighter and warmer; none ever burns less than usual. */
const lamps: { spots: LanternSpot[]; care: Float32Array; glow: Float32Array } =
  { spots: [], care: new Float32Array(0), glow: new Float32Array(0) };

/** The lamp nearest to (x, z) has been trimmed and lit. */
export function tend(x: number, z: number): void {
  let best = -1;
  let bd = 2.5 ** 2;
  lamps.spots.forEach((s, i) => {
    const d = (s.x - x) ** 2 + (s.z - z) ** 2;
    if (d < bd) [bd, best] = [d, i];
  });
  if (best >= 0) lamps.care[best] = 1;
}

/** A new day: all lamps are as they were. */
export function untend(): void {
  lamps.care.fill(0);
}

function radialTexture(): THREE.Texture {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d");
  if (g) {
    const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, "rgba(255,230,180,1)");
    gr.addColorStop(0.2, "rgba(255,170,90,0.55)");
    // eases out to nothing, so no rim shows when a lamp is close
    for (let r = 0.3; r < 0.95; r += 0.1) {
      const a = 0.55 * ((1 - r) / 0.8) ** 3;
      gr.addColorStop(r, `rgba(255,150,75,${a.toFixed(3)})`);
    }
    gr.addColorStop(1, "rgba(255,140,60,0)");
    g.fillStyle = gr;
    g.fillRect(0, 0, 64, 64);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function createNightLights(
  ctx: GameContext,
  mats: Mats,
  spots: LanternSpot[],
  group: THREE.Group,
): System {
  const n = spots.length;
  lamps.spots = spots;
  lamps.care = new Float32Array(n);
  lamps.glow = new Float32Array(n);
  // halos
  const pos = new Float32Array(n * 3);
  spots.forEach((s, i) => pos.set([s.x, s.y + 0.02, s.z], i * 3));
  const hg = new THREE.BufferGeometry();
  hg.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  const tone = new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3);
  hg.setAttribute("color", tone);
  hg.computeBoundingSphere();
  const haloMat = new THREE.PointsMaterial({
    size: NIGHT.haloSize,
    vertexColors: true,
    map: radialTexture(),
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    sizeAttenuation: true,
    opacity: 0,
    fog: false,
    toneMapped: false,
  });
  const halo = new THREE.Points(hg, haloMat);
  halo.frustumCulled = false;
  halo.renderOrder = 5;
  halo.name = "lantern_halos";
  group.add(halo);

  // glowing cores
  const coreMat = new THREE.MeshBasicMaterial({
    color: 0x000000,
    toneMapped: false,
    fog: false,
  });
  const cores = new THREE.InstancedMesh(
    new THREE.SphereGeometry(0.06, 8, 6),
    coreMat,
    Math.max(1, n),
  );
  const m = new THREE.Matrix4();
  const white = new THREE.Color(1, 1, 1);
  spots.forEach((s, i) => {
    cores.setMatrixAt(i, m.makeTranslation(s.x, s.y, s.z));
    cores.setColorAt(i, white);
  });
  cores.count = n;
  cores.frustumCulled = false;
  cores.name = "lantern_cores";
  group.add(cores);

  // pooled point lights (always in the scene so shader programs never recompile)
  const lights: THREE.PointLight[] = [];
  const assigned: number[] = [];
  const count = Math.min(NIGHT.maxPointLights, Math.max(0, n));
  for (let i = 0; i < count; i++) {
    const l = new THREE.PointLight(NIGHT.lightColor, 0, NIGHT.lightDistance, 2);
    l.castShadow = false;
    l.position.set(0, -50, 0);
    group.add(l);
    lights.push(l);
    assigned.push(-1);
  }
  const warm = new THREE.Color(1.0, 0.62, 0.28);
  const tint = new THREE.Color();
  let reassign = 0;
  let stirred = false;

  const assign = (): void => {
    const p = ctx.camera.position;
    const order = spots
      .map((s, i) => ({ i, d: (s.x - p.x) ** 2 + (s.z - p.z) ** 2 }))
      .sort((a, b) => a.d - b.d)
      .slice(0, count)
      .map((o) => o.i);
    const keep = new Set(order);
    const free: number[] = [];
    for (let k = 0; k < count; k++) {
      if (assigned[k] >= 0 && keep.has(assigned[k])) keep.delete(assigned[k]);
      else free.push(k);
    }
    const want = [...keep];
    free.forEach((slot, j) => {
      assigned[slot] = want[j] ?? -1;
    });
    for (let k = 0; k < count; k++) {
      const s = assigned[k] >= 0 ? spots[assigned[k]] : null;
      if (s) lights[k].position.set(s.x, s.y + 0.1, s.z);
      else lights[k].position.set(0, -50, 0);
    }
  };
  if (count) assign();

  // night eyes: a faint moonlit fill around the player, so a face up close is never a black shape
  const fill = new THREE.PointLight(0xa9bbe6, 0, 9, 1.4);
  group.add(fill);

  return {
    update(dt: number, time: number) {
      // lit early in the dusk, put out late in the dawn
      const nf = ctx.time ? Math.min(1, ctx.time.nightFactor * 3.5) : 0;
      reassign -= dt;
      if (reassign <= 0) {
        reassign = 1;
        if (count && (nf > 0.02 || lamps.care.some((k) => k > 0))) assign();
      }
      const c = ctx.camera.position;
      fill.position.set(c.x, c.y + 0.35, c.z);
      fill.intensity = nf * NIGHT.eyes;
      // a lamp that has been seen to is lit before the others, and stronger
      const { care, glow } = lamps;
      let first = 0;
      let moved = false;
      for (let i = 0; i < n; i++) {
        const d = care[i]! - glow[i]!;
        if (Math.abs(d) > 0.002) {
          glow[i]! += d * Math.min(1, dt * 1.6);
          moved = true;
        }
        if (glow[i]! > first) first = glow[i]!;
      }
      const lit = Math.max(nf, first * 0.8);
      const uneasy = unrest.level >= 0.02 || unrest.dip > 0;
      const level = (i: number) =>
        lit > 0
          ? (Math.max(nf, glow[i]! * 0.8) / lit) *
            (1 + 0.5 * glow[i]!) *
            lampMood(i, time, care[i]! > 0)
          : 0;
      if (moved || first > 0.01 || uneasy || stirred)
        for (let i = 0; i < n; i++) {
          const k = level(i);
          tint.setRGB(k, k * (1 - 0.06 * glow[i]!), k * (1 - 0.18 * glow[i]!));
          cores.setColorAt(i, tint);
          tone.setXYZ(i, tint.r, tint.g, tint.b);
          tone.needsUpdate = true;
          cores.instanceColor!.needsUpdate = true;
        }
      stirred = uneasy;
      const on = lit > 0.01;
      halo.visible = on;
      cores.visible = on;
      if (on) {
        const fl = 0.93 + 0.07 * Math.sin(time * 9.1) * Math.sin(time * 4.3);
        haloMat.opacity = lit * 0.45 * fl;
        coreMat.color.copy(warm).multiplyScalar(lit * 1.6 * fl);
      }
      for (let k = 0; k < count; k++) {
        const f =
          0.9 +
          0.1 *
            Math.sin(time * (7 + k * 1.3) + k * 2.1) *
            Math.sin(time * 3.3 + k);
        lights[k].intensity =
          assigned[k] >= 0
            ? lit * level(assigned[k]) * NIGHT.lightIntensity * f
            : 0;
      }
      mats.glass.forEach((g, i) => {
        const f =
          0.88 +
          0.12 *
            Math.sin(time * (2.1 + i * 0.7) + i * 4.0) *
            Math.sin(time * 5.3 + i);
        g.emissiveIntensity =
          nf * NIGHT.windowGlow * f * lampMood(100 + i, time);
      });
    },
    dispose() {
      group.remove(halo, cores, fill, ...lights);
    },
  };
}
