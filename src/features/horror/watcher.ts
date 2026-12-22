import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { GameContext } from "../../core/types";

/**
 * Somebody who stands far off in the fog, too tall and quite still. Look away, or come closer, and
 * there is nobody. It cannot be hit, does nothing and is on no map.
 */

/** A long figure in a torn coat: only its outline is ever seen. */
function figure(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const V = (x: number, y: number) => new THREE.Vector2(x, y);
  const coat = new THREE.LatheGeometry(
    [
      V(0.0, 0.0),
      V(0.27, 0.0),
      V(0.24, 0.35),
      V(0.2, 0.8),
      V(0.17, 1.2),
      V(0.2, 1.5),
      V(0.235, 1.72),
      V(0.19, 1.82),
      V(0.07, 1.88),
      V(0.055, 2.0),
    ],
    14,
  );
  // broad across the shoulders, thin from the side, ragged at the hem
  const p = coat.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    const a = Math.atan2(p.getZ(i), p.getX(i));
    if (y < 0.01) p.setY(i, 0.1 * Math.abs(Math.sin(a * 3.5)));
    p.setX(i, p.getX(i) * (1 + 0.25 * Math.max(0, y - 1.2)));
    p.setZ(i, p.getZ(i) * 0.62);
  }
  parts.push(coat);
  const head = new THREE.SphereGeometry(0.105, 12, 10);
  head.scale(0.9, 1.35, 1);
  head.rotateZ(0.22); // hangs to one side
  head.translate(0.03, 2.1, 0.03);
  parts.push(head);
  for (const s of [1, -1]) {
    // arms that reach to the knees
    const arm = new THREE.CylinderGeometry(0.055, 0.035, 1.1, 7);
    arm.rotateZ(0.09 * s);
    arm.translate(0.31 * s, 1.18, 0.02);
    parts.push(arm);
    const hand = new THREE.ConeGeometry(0.045, 0.26, 5);
    hand.rotateX(Math.PI);
    hand.translate(0.36 * s, 0.53, 0.03);
    parts.push(hand);
  }
  const all = mergeGeometries(parts.map((g) => g.toNonIndexed()));
  for (const g of parts) g.dispose();
  all.deleteAttribute("uv");
  return all;
}

const NEAR = 17;

export function createWatcher(ctx: GameContext) {
  const mat = new THREE.MeshBasicMaterial({
    color: 0x030304,
    fog: false, // the ground mist is enough: the outline must hold
    transparent: true,
    opacity: 0,
  });
  const mesh = new THREE.Mesh(figure(), mat);
  mesh.name = "watcher";
  mesh.visible = false;
  mesh.scale.setScalar(1.08);
  ctx.scene.add(mesh);
  let there = false;
  let seen = 0;
  let age = 0;
  const at = mesh.position;

  const clearLine = (x: number, z: number): boolean => {
    const e = ctx.camera.position;
    const n = Math.ceil(Math.hypot(x - e.x, z - e.z) / 1.2);
    for (let i = 1; i < n; i++) {
      const t = i / n;
      if (!ctx.collision.isFree(e.x + (x - e.x) * t, e.z + (z - e.z) * t, 0.1))
        return false;
    }
    return true;
  };

  return {
    /** Stands somewhere just out of sight. False if there is no good place right now. */
    appear(): boolean {
      if (there) return false;
      const e = ctx.camera.position;
      const f = ctx.player.forward;
      const look = Math.atan2(f.x, f.z);
      for (let k = 0; k < 14; k++) {
        const turn = (Math.random() < 0.5 ? 1 : -1) * (1.05 + Math.random());
        const d = 25 + Math.random() * 12;
        const x = e.x + Math.sin(look + turn) * d;
        const z = e.z + Math.cos(look + turn) * d;
        if (Math.max(Math.abs(x), Math.abs(z)) > 140) continue;
        if (!ctx.collision.isFree(x, z, 0.8)) continue;
        if (ctx.terrain.waterAt(x, z) !== null || !clearLine(x, z)) continue;
        at.set(x, ctx.terrain.heightAt(x, z) - 0.05, z);
        mesh.rotation.y = Math.atan2(e.x - x, e.z - z);
        there = mesh.visible = true;
        seen = age = 0;
        mat.opacity = 1;
        return true;
      }
      return false;
    },
    /** True in the frame in which the player first sets eyes on it. */
    update(dt: number): boolean {
      if (!mesh.visible) return false;
      age += dt;
      const e = ctx.camera.position;
      const dx = at.x - e.x;
      const dz = at.z - e.z;
      const d = Math.hypot(dx, dz) || 1;
      const f = ctx.player.forward;
      const facing = (dx * f.x + dz * f.z) / d / (Math.hypot(f.x, f.z) || 1);
      let first = false;
      if (there) {
        if (facing > 0.72) {
          first = seen === 0;
          seen += dt;
        }
        const turnedAway = seen > 0.5 && facing < 0.45;
        if (turnedAway) mat.opacity = 0;
        if (turnedAway || d < NEAR || seen > 4.5 || age > 45) there = false;
      }
      if (!there) {
        mat.opacity -= dt * 2.2;
        if (mat.opacity <= 0) mesh.visible = false;
      }
      return first;
    },
    clear(): void {
      there = mesh.visible = false;
      mat.opacity = 0;
    },
    get here(): boolean {
      return mesh.visible;
    },
    dispose(): void {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      mat.dispose();
    },
  };
}
