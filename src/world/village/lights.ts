import * as THREE from "three";
import type { GameContext, System } from "../../core/types";
import type { LanternSpot } from "./houses";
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

function radialTexture(): THREE.Texture {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d");
  if (g) {
    const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, "rgba(255,230,180,1)");
    gr.addColorStop(0.25, "rgba(255,170,90,0.55)");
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
  // halos
  const pos = new Float32Array(n * 3);
  spots.forEach((s, i) => pos.set([s.x, s.y + 0.02, s.z], i * 3));
  const hg = new THREE.BufferGeometry();
  hg.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  hg.computeBoundingSphere();
  const haloMat = new THREE.PointsMaterial({
    size: NIGHT.haloSize,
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
  spots.forEach((s, i) =>
    cores.setMatrixAt(i, m.makeTranslation(s.x, s.y, s.z)),
  );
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
  let reassign = 0;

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
        if (count && nf > 0.02) assign();
      }
      const c = ctx.camera.position;
      fill.position.set(c.x, c.y + 0.35, c.z);
      fill.intensity = nf * NIGHT.eyes;
      const on = nf > 0.01;
      halo.visible = on;
      cores.visible = on;
      if (on) {
        const fl = 0.93 + 0.07 * Math.sin(time * 9.1) * Math.sin(time * 4.3);
        haloMat.opacity = nf * 0.45 * fl;
        coreMat.color.copy(warm).multiplyScalar(nf * 1.6 * fl);
      }
      for (let k = 0; k < count; k++) {
        const f =
          0.9 +
          0.1 *
            Math.sin(time * (7 + k * 1.3) + k * 2.1) *
            Math.sin(time * 3.3 + k);
        lights[k].intensity =
          assigned[k] >= 0 ? nf * NIGHT.lightIntensity * f : 0;
      }
      mats.glass.forEach((g, i) => {
        const f =
          0.88 +
          0.12 *
            Math.sin(time * (2.1 + i * 0.7) + i * 4.0) *
            Math.sin(time * 5.3 + i);
        g.emissiveIntensity = nf * NIGHT.windowGlow * f;
      });
    },
    dispose() {
      group.remove(halo, cores, fill, ...lights);
    },
  };
}
