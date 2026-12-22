import * as THREE from "three";
import { BRIDGE, MILL, PLAY_HALF } from "../ground/layout";
import { bankAt } from "../ground/river-bed";
import { getGround } from "../ground/ground";
import { valueNoise } from "../ground/noise";
import { RIVER_LINE } from "../ground/river-shape";
import { riverStones } from "./river-stones";

/** Reeds, cattails and sedge along the river, in clumps with open bank between them. */

interface PlantKit {
  leaf: THREE.BufferGeometry;
  leafMat: THREE.Material;
  cattail: THREE.BufferGeometry;
  cattailMat: THREE.Material;
}

/** Metres of river per culled piece, and how far off a piece is still drawn. */
const PIECE = 34;
const SEEN = 95;

/** Banks kept open: the bridge and its approach, and the mill with its view of the water. */
export function openBank(x: number, z: number): boolean {
  return (
    Math.hypot(x - BRIDGE.x, z - BRIDGE.z) < BRIDGE.length / 2 + 4.5 ||
    Math.hypot(x - MILL.x, z - MILL.z - 6) < 11
  );
}

export function createRiverPlants(kit: PlantKit, rnd: () => number) {
  const ground = getGround();
  const group = new THREE.Group();
  group.name = "river_plants";
  const tmp = new THREE.Object3D();
  const height = (x: number, z: number) =>
    ground.heightAt(x, z) - ground.waterY;

  interface Lot {
    m: THREE.Matrix4[];
    c: THREE.Color[];
  }
  const put = (
    lot: Lot,
    x: number,
    z: number,
    w: number,
    h: number,
    tilt: number,
    color: THREE.Color,
  ) => {
    tmp.position.set(x, ground.heightAt(x, z) - 0.05, z);
    tmp.rotation.set(
      (rnd() - 0.5) * tilt,
      rnd() * Math.PI * 2,
      (rnd() - 0.5) * tilt,
      "YXZ",
    );
    tmp.scale.set(w, h, w);
    tmp.updateMatrix();
    lot.m.push(tmp.matrix.clone());
    lot.c.push(color);
  };

  const pieces: { centre: THREE.Vector3; meshes: THREE.InstancedMesh[] }[] = [];
  const build = (from: number, to: number) => {
    const leaves: Lot = { m: [], c: [] };
    const tails: Lot = { m: [], c: [] };
    for (let i = from; i < to; i++) {
      const s = RIVER_LINE[i];
      if (Math.abs(s.x) > PLAY_HALF + 12) continue;
      for (const side of [-1, 1]) {
        // reed beds a few metres long, then bare bank
        const bed = valueNoise(s.along * 0.085, side * 9.3 + 40, 33);
        const thick = bed > 0.56;
        if (!thick && rnd() > 0.16) continue;
        if (thick && rnd() > 0.72) continue;
        const off = side * (s.half + (rnd() - 0.55) * 1.7);
        const cx = s.x - s.dz * off + (rnd() - 0.5);
        const cz = s.z + s.dx * off + (rnd() - 0.5);
        if (openBank(cx, cz)) continue;
        const h = height(cx, cz);
        if (h < -0.42 || h > 0.36) continue;
        const b = bankAt(cx, cz);
        // the current keeps the outer bank bare but for a few
        if (b && b.inner < -0.55 && rnd() < 0.6) continue;
        const sedge = !thick;
        const n = sedge
          ? 12 + Math.floor(rnd() * 10)
          : 18 + Math.floor(rnd() * 20);
        const tone = 0.75 + rnd() * 0.4;
        for (let k = 0; k < n; k++) {
          const r = Math.pow(rnd(), 0.7) * (sedge ? 0.28 : 1);
          const t = rnd() * Math.PI * 2;
          const x = cx + Math.cos(t) * r;
          const z = cz + Math.sin(t) * r;
          const y = height(x, z);
          if (y < -0.5 || y > 0.42) continue;
          const dry = rnd() * rnd();
          const color = new THREE.Color(1, 1, 1)
            .lerp(new THREE.Color(2.2, 1.7, 0.7), dry * 0.9)
            .multiplyScalar(tone * (0.8 + rnd() * 0.4));
          if (sedge)
            put(leaves, x, z, 0.6 + rnd() * 0.4, 0.4 + rnd() * 0.4, 1, color);
          else
            put(
              leaves,
              x,
              z,
              0.8 + rnd() * 0.7,
              0.8 + rnd() * 1.05,
              0.35,
              color,
            );
        }
        if (thick && rnd() < 0.34)
          for (let k = 2 + Math.floor(rnd() * 5); k > 0; k--) {
            const x = cx + (rnd() - 0.5) * 1.6;
            const z = cz + (rnd() - 0.5) * 1.6;
            const y = height(x, z);
            if (y < -0.5 || y > 0.32) continue;
            const f = 0.8 + rnd() * 0.45;
            put(
              tails,
              x,
              z,
              f,
              f,
              0.2,
              new THREE.Color(0.85 + rnd() * 0.3, 0.9 + rnd() * 0.2, 0.85),
            );
          }
      }
    }
    // a tuft of sedge where a stone shelters it
    for (const st of riverStones()) {
      const near = RIVER_LINE[from].x;
      const far = RIVER_LINE[Math.min(to, RIVER_LINE.length) - 1].x;
      if (st.x < near || st.x >= far || st.r < 0.25 || rnd() > 0.3) continue;
      const h = height(st.x, st.z);
      if (h < -0.35) continue;
      for (let k = 0; k < 10; k++)
        put(
          leaves,
          st.x + (rnd() - 0.3) * st.r * 1.6,
          st.z + (rnd() - 0.5) * st.r * 1.6,
          0.6,
          0.35 + rnd() * 0.35,
          0.9,
          new THREE.Color(0.9, 1, 0.8),
        );
    }
    const meshes: THREE.InstancedMesh[] = [];
    const add = (lot: Lot, g: THREE.BufferGeometry, m: THREE.Material) => {
      if (!lot.m.length) return;
      const im = new THREE.InstancedMesh(g, m, lot.m.length);
      lot.m.forEach((mx, i) => {
        im.setMatrixAt(i, mx);
        im.setColorAt(i, lot.c[i]);
      });
      im.name = "reeds";
      im.receiveShadow = true;
      im.computeBoundingSphere();
      group.add(im);
      meshes.push(im);
    };
    add(leaves, kit.leaf, kit.leafMat);
    add(tails, kit.cattail, kit.cattailMat);
    if (meshes.length)
      pieces.push({ centre: meshes[0].boundingSphere!.center, meshes });
  };
  for (let i = 0; i < RIVER_LINE.length; i += PIECE)
    build(i, Math.min(RIVER_LINE.length, i + PIECE));

  return {
    group,
    update(eye: THREE.Vector3) {
      for (const p of pieces) {
        const near = Math.hypot(p.centre.x - eye.x, p.centre.z - eye.z) < SEEN;
        for (const m of p.meshes) m.visible = near;
      }
    },
    dispose() {
      for (const p of pieces) for (const m of p.meshes) m.dispose();
    },
  };
}
