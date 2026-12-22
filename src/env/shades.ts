import * as THREE from "three";
import { clone } from "three/examples/jsm/utils/SkeletonUtils.js";
import type { GameContext } from "../core/types";
import { HOUSES } from "../world/layout";

/**
 * Dark figures far out in the fields. They stand and look, or walk by, one alone or a few in a
 * row, for some seconds, and then there is nobody. They do nothing, cannot be hit, are on no map
 * and never let anyone come near.
 */

const SHADES = {
  /** How far from the player they show themselves (m), and how close anyone gets to one. */
  near: 33,
  far: 60,
  shy: 26,
  /** Seconds one stays, and the pause between two sightings early and late in the night. */
  stay: [4, 9],
  pause: [45, 20],
  /** Not before the night is this bad. */
  from: 0.05,
  walk: 1.15,
  /** A little too tall and thin. */
  shape: new THREE.Vector3(1.02, 1.27, 1.02),
};
const WHO = ["osric", "marta", "bram", "elsa", "osric"];

const between = (a: number, b: number) => a + Math.random() * (b - a);

/** Soft and uneven, with nothing at the rim. */
function mistTexture(): THREE.Texture {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d");
  if (g)
    for (let i = 0; i < 26; i++) {
      const a = Math.random() * Math.PI * 2;
      const q = Math.random() * 26;
      const x = 64 + Math.cos(a) * q * 1.2;
      const y = 66 + Math.sin(a) * q * 0.8;
      const r = 22 + Math.random() * 12;
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, "rgba(255,255,255,0.11)");
      gr.addColorStop(0.5, "rgba(255,255,255,0.045)");
      gr.addColorStop(1, "rgba(255,255,255,0)");
      g.fillStyle = gr;
      g.fillRect(0, 0, 128, 128);
    }
  return new THREE.CanvasTexture(c);
}

interface Shade {
  root: THREE.Object3D;
  mixer: THREE.AnimationMixer;
  walk: THREE.AnimationAction | null;
  idle: THREE.AnimationAction | null;
  mat: THREE.MeshBasicMaterial;
  /** A breath of moonlit mist behind it, or it would be lost against the dark of the trees. */
  mist: THREE.Sprite;
  /** 0 = nobody there. */
  shown: number;
  /** Seconds until it goes. */
  left: number;
  /** Seconds until it comes: the ones in a row do not all appear at once. */
  wait: number;
  vx: number;
  vz: number;
  hurry: boolean;
}

export async function createShades(ctx: GameContext) {
  const shades: Shade[] = [];
  const group = new THREE.Group();
  group.name = "shades";
  ctx.scene.add(group);
  const puff = mistTexture();
  for (const who of WHO) {
    const gl = await ctx.assets.gltf(`villagers/${who}.glb`).catch(() => null);
    if (!gl) continue;
    // it comes and goes grain by grain, like smoke
    const mat = new THREE.MeshBasicMaterial({
      color: 0x020203,
      alphaHash: true,
      opacity: 0,
      fog: false, // the mist in front of it is enough: the outline must hold
      side: THREE.DoubleSide,
    });
    const body = clone(gl.scene);
    body.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.material = mat;
      m.castShadow = m.receiveShadow = false;
      m.frustumCulled = false;
    });
    const root = new THREE.Group();
    root.add(body);
    root.scale.copy(SHADES.shape);
    root.visible = false;
    group.add(root);
    const mist = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: puff,
        transparent: true,
        depthWrite: false,
        fog: false,
        opacity: 0,
      }),
    );
    mist.name = "pond_shade_mist"; // keeps it out of the water's mirror
    mist.scale.set(8.5, 5.2, 1);
    mist.visible = false;
    group.add(mist);
    const mixer = new THREE.AnimationMixer(body);
    const act = (name: string) => {
      const c = gl.animations.find((a) => a.name === name);
      return c ? mixer.clipAction(c) : null;
    };
    shades.push({
      root,
      mixer,
      walk: act("walk"),
      idle: act("idle"),
      mat,
      mist,
      shown: 0,
      left: 0,
      wait: 0,
      vx: 0,
      vz: 0,
      hurry: false,
    });
  }

  /** Open ground, away from the houses, in plain sight of the player. */
  const good = (x: number, z: number): boolean => {
    if (Math.max(Math.abs(x), Math.abs(z)) > 142) return false;
    if (!ctx.collision.isFree(x, z, 0.7)) return false;
    if (ctx.terrain.waterAt(x, z) !== null) return false;
    return HOUSES.every((h) => Math.hypot(h.x - x, h.z - z) > 15);
  };
  const inSight = (x: number, z: number): boolean => {
    const e = ctx.camera.position;
    const y = ctx.terrain.heightAt(x, z) + 1.2;
    const n = Math.ceil(Math.hypot(x - e.x, z - e.z) / 1.5);
    for (let i = 1; i < n; i++) {
      const t = i / n;
      const px = e.x + (x - e.x) * t;
      const pz = e.z + (z - e.z) * t;
      if (!ctx.collision.isFree(px, pz, 0.15)) return false;
      if (ctx.terrain.heightAt(px, pz) > e.y + (y - e.y) * t) return false;
    }
    return true;
  };

  const place = (s: Shade, x: number, z: number, vx: number, vz: number) => {
    const e = ctx.camera.position;
    const going = vx !== 0 || vz !== 0;
    s.root.position.set(x, ctx.terrain.heightAt(x, z) - 0.03, z);
    s.root.rotation.y = going
      ? Math.atan2(vx, vz)
      : Math.atan2(e.x - x, e.z - z) + between(-0.25, 0.25);
    [s.vx, s.vz] = [vx, vz];
    s.hurry = false;
    s.shown = 0;
    s.mixer.stopAllAction();
    const a = (going && s.walk) || s.idle;
    if (a) {
      a.reset().play();
      a.time = Math.random() * a.getClip().duration;
      a.timeScale = going ? 0.88 : 0.35;
    }
  };

  /** True if somebody could be put somewhere. `crowd` is how many may come together. */
  function appear(crowd = 1): boolean {
    const free = shades.filter((s) => s.shown <= 0 && s.left <= 0);
    if (!free.length) return false;
    const e = ctx.camera.position;
    const f = ctx.player.forward;
    const look = Math.atan2(f.x, f.z);
    // of the places that will do, the one with the most open ground behind it
    let best: { a: number; d: number } | null = null;
    let most = -1;
    for (let k = 0, found = 0; k < 70 && found < 6; k++) {
      // mostly where the player is looking, or just beside it
      const a = look + between(-0.75, 0.75) * (k < 45 ? 1 : 3);
      const d = between(SHADES.near, SHADES.far);
      const x = e.x + Math.sin(a) * d;
      const z = e.z + Math.cos(a) * d;
      if (!good(x, z) || !inSight(x, z)) continue;
      found++;
      let open = 1;
      while (
        open < 30 &&
        ctx.collision.isFree(
          x + Math.sin(a) * open,
          z + Math.cos(a) * open,
          0.6,
        )
      )
        open += 2;
      const score = open + 0.4 * (SHADES.far - d);
      if (score > most) [most, best] = [score, { a, d }];
    }
    if (best) {
      const { a, d } = best;
      const x = e.x + Math.sin(a) * d;
      const z = e.z + Math.cos(a) * d;
      const stay = between(SHADES.stay[0]!, SHADES.stay[1]!);
      // by, never towards: across the line of sight
      const side = Math.random() < 0.5 ? 1 : -1;
      const way = a + side * between(1.35, 1.85);
      const dx = Math.sin(way);
      const dz = Math.cos(way);
      let walks = Math.random() < 0.6;
      const reach = SHADES.walk * (stay + 2);
      for (let q = 1.5; walks && q < reach; q += 1.5)
        walks = good(x + dx * q, z + dz * q);
      const n = Math.min(free.length, 1 + Math.floor(Math.random() * crowd));
      let put = 0;
      for (let i = 0; i < n; i++) {
        // one behind the other when they walk, a loose line when they stand
        const back = i * between(2.6, 4.2) * (walks ? 1 : side);
        const px = x - dx * back + between(-0.5, 0.5);
        const pz = z - dz * back + between(-0.5, 0.5);
        if (i && !good(px, pz)) break;
        const s = free[i]!;
        const v = walks ? SHADES.walk : 0;
        place(s, px, pz, dx * v, dz * v);
        s.wait = i * between(0.2, 0.7);
        s.left = stay + between(-0.8, 0.8);
        put++;
      }
      return put > 0;
    }
    return false;
  }

  let next = 14;
  return {
    appear,
    shades,
    /** `h` is how bad the night is, 0 by day. True when somebody comes into view. */
    update(dt: number, h: number, busy: boolean): boolean {
      let came = false;
      if (h >= SHADES.from) {
        next -= dt;
        if (next <= 0 && !busy) {
          const [early, late] = SHADES.pause as [number, number];
          came = appear(h < 0.3 ? 1 : h < 0.6 ? 2 : 5);
          next = came ? (early + (late - early) * h) * between(0.6, 1.5) : 2;
        }
      }
      const e = ctx.camera.position;
      for (const s of shades) {
        if (s.left <= 0 && s.shown <= 0) continue;
        if (s.wait > 0) {
          s.wait -= dt;
          continue;
        }
        const p = s.root.position;
        s.left -= dt;
        if (Math.hypot(p.x - e.x, p.z - e.z) < SHADES.shy) {
          s.left = Math.min(s.left, 0);
          s.hurry = true;
        }
        if (h <= 0) s.left = Math.min(s.left, 0);
        s.shown =
          s.left > 0
            ? Math.min(1, s.shown + dt / 1.3)
            : Math.max(0, s.shown - dt / (s.hurry ? 0.35 : 1.6));
        s.root.visible = s.shown > 0.01;
        s.mat.opacity = s.shown;
        s.mist.visible = s.root.visible;
        if (!s.root.visible) continue;
        p.x += s.vx * dt;
        p.z += s.vz * dt;
        p.y = ctx.terrain.heightAt(p.x, p.z) - 0.03;
        s.mixer.update(dt);
        // just behind it, seen from here
        const d = Math.hypot(p.x - e.x, p.z - e.z) || 1;
        s.mist.position.set(
          p.x + ((p.x - e.x) / d) * 1.6,
          p.y + 1.5,
          p.z + ((p.z - e.z) / d) * 1.6,
        );
        s.mist.material.opacity = 0.75 * s.shown;
        const fog = ctx.scene.fog as THREE.FogExp2 | null;
        if (fog) s.mist.material.color.copy(fog.color).multiplyScalar(1.25);
      }
      return came;
    },
    clear(): void {
      next = between(8, 20);
      for (const s of shades) {
        s.shown = s.left = s.wait = s.mat.opacity = 0;
        s.root.visible = s.mist.visible = false;
      }
    },
    dispose(): void {
      group.removeFromParent();
      puff.dispose();
      for (const s of shades) {
        s.mat.dispose();
        s.mist.material.dispose();
      }
    },
  };
}
