import * as THREE from "three";
import type { GameContext, System } from "../../core/types";
import { NIGHT } from "../village/lights";
import { lampMood } from "../village/unrest";
import { getModel, type Mats } from "../village/util";

/** Lanterns by the river. They light with the village lamps and share one point light. */
export const riverLamps: THREE.Vector3[] = [];

function glowTexture(): THREE.Texture {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d");
  if (g) {
    const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, "rgba(255,240,205,1)");
    gr.addColorStop(0.09, "rgba(255,225,165,1)");
    gr.addColorStop(0.17, "rgba(255,180,100,0.5)");
    // eases out to nothing, so no rim shows when a lamp is close
    for (let r = 0.3; r < 0.95; r += 0.1) {
      const a = 0.5 * ((1 - r) / 0.83) ** 3;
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

/** The river lanterns are a little larger than the ones in the square. */
const SIZE = 1.3;

/** Call from the bridge; lamps may be added to `riverLamps` until the first update. */
export async function createRiverLamps(
  ctx: GameContext,
  mats: Mats,
  group: THREE.Group,
): Promise<System> {
  const model = await getModel(ctx, "Lantern_01", mats);
  const light = new THREE.PointLight(
    NIGHT.lightColor,
    0,
    NIGHT.lightDistance,
    2,
  );
  light.position.set(0, -50, 0);
  group.add(light);
  const glow = new THREE.PointsMaterial({
    size: NIGHT.haloSize * 1.15,
    map: glowTexture(),
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    opacity: 0,
    fog: false,
    toneMapped: false,
  });
  let halo: THREE.Points | null = null;

  const build = () => {
    const m = new THREE.Matrix4();
    for (const part of model?.parts ?? []) {
      const im = new THREE.InstancedMesh(
        part.geometry,
        part.material as THREE.Material,
        riverLamps.length,
      );
      riverLamps.forEach((p, i) =>
        im.setMatrixAt(
          i,
          m
            .makeRotationY(i * 1.3 + 0.4)
            .scale(new THREE.Vector3(SIZE, SIZE, SIZE))
            .setPosition(p.x, p.y - 0.12 * SIZE, p.z),
        ),
      );
      im.computeBoundingSphere();
      im.receiveShadow = true;
      im.name = "river_lanterns";
      im.matrixAutoUpdate = false;
      group.add(im);
    }
    halo = new THREE.Points(
      new THREE.BufferGeometry().setFromPoints(riverLamps),
      glow,
    );
    halo.geometry.computeBoundingSphere();
    halo.name = "river_halos";
    halo.renderOrder = 5;
    halo.matrixAutoUpdate = false;
    group.add(halo);
  };

  let at = -1;
  let fade = 0;
  return {
    update(dt, time) {
      if (!halo) build();
      const nf = ctx.time ? Math.min(1, ctx.time.nightFactor * 3.5) : 0;
      halo!.visible = nf > 0.01;
      const flick =
        (0.92 + 0.08 * Math.sin(time * 8.3) * Math.sin(time * 3.7)) *
        lampMood(200, time);
      glow.opacity = nf * 0.8 * flick;
      // the light belongs to the nearer lamp; it dims out before it moves over
      const p = ctx.camera.position;
      let near = -1;
      let best = Infinity;
      riverLamps.forEach((l, i) => {
        const d = Math.hypot(l.x - p.x, l.z - p.z) - (i === at ? 2 : 0);
        if (d < best) {
          best = d;
          near = i;
        }
      });
      fade = Math.max(0, Math.min(1, fade + (near === at ? dt : -dt) * 1.6));
      if (near !== at && fade === 0) {
        at = near;
        const l = riverLamps[at];
        if (l) light.position.set(l.x, l.y + 0.1, l.z);
      }
      light.intensity = nf * NIGHT.lightIntensity * flick * fade;
    },
  };
}
