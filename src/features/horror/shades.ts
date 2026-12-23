import * as THREE from "three";
import { clone } from "three/examples/jsm/utils/SkeletonUtils.js";
import type { GameContext } from "../../core/types";
import { CROP_FIELD, HOUSES, PASTURE } from "../ground/layout";

/**
 * Dark figures far out in the fields, nearly human: the arms are too long, the backs bent, some
 * have horns. They keep to the open land
 * far from the houses, come with the thick fog and are
 * no more than shadows in it. Mostly they stand and look; now and then they walk by, slowly. One
 * alone or a few in a row, for some seconds, and then there is nobody. They do nothing, cannot be hit, are on no map
 * and never let anyone come near.
 */

const SHADES = {
  /** How far from the player they show themselves (m), and how close anyone gets to one. */
  near: 46,
  far: 105,
  shy: 36,
  /** ... and how far they keep from every house. */
  home: 34,
  /** Seconds one stays, and the pause between two sightings, while the fog is thick. */
  stay: [9, 18],
  pause: [4, 11],
  /** They come when the fog is at least this thick, and go when it lifts. */
  fog: 0.5,
  lift: 0.3,
  /** The share of sightings that walk instead of standing, and how fast (m/s). */
  walking: 0.2,
  walk: 1,
  /** Ground speed of the walk clip on these bodies at a person's size (m/s), by the planted foot. */
  stride: 0.7,
  /** All of them tower over people. */
  big: 2.8,
};

/** Drawn a little larger the farther out it is, so distance does not shrink it away. */
const drawnSize = (size: number, far: number) =>
  size * SHADES.big * (1 + 0.45 * Math.min(1, far / SHADES.far));

/** How each is out of shape: once people, but it has been a long time. */
interface Shape {
  who: string;
  size: number;
  /** Lengths of the limbs and the neck, and how thin they are. */
  arm: number;
  leg: number;
  neck: number;
  thin: number;
  claw: number;
  /** Radians: how far the back is bent and the head hangs to the side. */
  hunch: number;
  tilt: number;
  horns?: "antlers" | "horns";
  spines?: boolean;
}
const SHAPES: Shape[] = [
  // prettier-ignore
  { who: "lean", size: 1.24, arm: 1.55, leg: 1.12, neck: 1.25, thin: 0.78, claw: 2.6, hunch: 0.3, tilt: 0.12, horns: "antlers" },
  // prettier-ignore
  { who: "woman", size: 1.2, arm: 1.7, leg: 1.2, neck: 1.6, thin: 0.72, claw: 3, hunch: 0.12, tilt: 0.75 },
  // prettier-ignore
  { who: "lean", size: 1.3, arm: 1.85, leg: 0.95, neck: 1, thin: 0.95, claw: 2.8, hunch: 0.5, tilt: -0.2, spines: true },
  // prettier-ignore
  { who: "farmer", size: 1.24, arm: 1.6, leg: 1.28, neck: 1.35, thin: 0.68, claw: 2.6, hunch: 0.2, tilt: -0.5 },
  // prettier-ignore
  { who: "heavy", size: 1.24, arm: 1.6, leg: 1.0, neck: 1.1, thin: 1, claw: 2.4, hunch: 0.5, tilt: 0.15, horns: "horns", spines: true },
];

/** The open land round the village: the field, the pasture and the meadows. x0, x1, z0, z1. */
const LAND: [number, number, number, number][] = [
  [CROP_FIELD.x0, CROP_FIELD.x1, CROP_FIELD.z0, CROP_FIELD.z1],
  [CROP_FIELD.x0, CROP_FIELD.x1, CROP_FIELD.z0, CROP_FIELD.z1],
  [PASTURE.x0, PASTURE.x1, PASTURE.z0, PASTURE.z1],
  [PASTURE.x0, PASTURE.x1, PASTURE.z0, PASTURE.z1],
  [-70, 60, 86, 122],
  [80, 122, -28, 34],
  [-122, -68, -40, 28],
  [-45, 34, -122, -82],
];

const between = (a: number, b: number) => a + Math.random() * (b - a);

/** A bent, tapering thorn through the points; `r` is its thickness at the root. */
function thorn(pts: number[][], r: number): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(
    pts.map((p) => new THREE.Vector3(p[0], p[1], p[2])),
  );
  const N = 8;
  const g = new THREE.TubeGeometry(curve, N, r, 5, false);
  const p = g.getAttribute("position");
  const c = new THREE.Vector3();
  for (let i = 0; i <= N; i++) {
    curve.getPointAt(i / N, c);
    const k = 1 - 0.93 * (i / N);
    for (let j = 0; j <= 5; j++) {
      const n = i * 6 + j;
      p.setXYZ(
        n,
        c.x + (p.getX(n) - c.x) * k,
        c.y + (p.getY(n) - c.y) * k,
        c.z + (p.getZ(n) - c.z) * k,
      );
    }
  }
  return g;
}

/** What grows out of the head, in its own frame: y up, z forward. */
function hornParts(kind: "antlers" | "horns"): THREE.BufferGeometry[] {
  const out: THREE.BufferGeometry[] = [];
  for (const s of [1, -1]) {
    // no two sides alike
    const q = s > 0 ? 1 : 0.82;
    if (kind === "horns") {
      // prettier-ignore
      out.push(thorn([[0.07 * s, 0.14, 0.03], [0.2 * s, 0.24 * q, 0], [0.25 * s, 0.4 * q, -0.02], [0.16 * s, 0.56 * q, 0.05]], 0.034));
      continue;
    }
    // prettier-ignore
    out.push(
      thorn([[0.05 * s, 0.15, 0], [0.17 * s, 0.32 * q, -0.06], [0.36 * s, 0.5 * q, -0.07], [0.4 * s, 0.78 * q, 0.02]], 0.026),
      thorn([[0.17 * s, 0.32 * q, -0.06], [0.2 * s, 0.48 * q, 0.06], [0.17 * s, 0.62 * q, 0.1]], 0.017),
      thorn([[0.3 * s, 0.44 * q, -0.07], [0.27 * s, 0.62 * q, -0.1], [0.24 * s, 0.76 * q, -0.06]], 0.016),
      thorn([[0.37 * s, 0.54 * q, -0.06], [0.52 * s, 0.62 * q, -0.02], [0.58 * s, 0.75 * q, 0.03]], 0.015),
    );
  }
  return out;
}

interface Shade {
  root: THREE.Object3D;
  mixer: THREE.AnimationMixer;
  walk: THREE.AnimationAction | null;
  idle: THREE.AnimationAction | null;
  mat: THREE.MeshBasicMaterial;
  /** 0 = nobody there. */
  shown: number;
  size: number;
  /** Length of the legs against a person's. */
  leg: number;
  /** Seconds until it goes. */
  left: number;
  /** Seconds until it comes: the ones in a row do not all appear at once. */
  wait: number;
  /** Bends the bones out of shape, after the clip has set them; `undo` first, before the clip. */
  warp: { bend(dt: number): void; undo(): void };
  vx: number;
  vz: number;
  hurry: boolean;
}

const X = new THREE.Vector3(1, 0, 0);
const Z = new THREE.Vector3(0, 0, 1);

/** Hangs horns and spines on the bones and returns what keeps them out of shape. */
function misshape(
  body: THREE.Object3D,
  s: Shape,
  mat: THREE.Material,
): Shade["warp"] {
  const bone = (n: string) => body.getObjectByName(n);
  body.updateMatrixWorld(true);
  const turn = new THREE.Quaternion();
  /** Fixes `parts`, given upright with +z forward, to a bone at `up` metres above it. */
  const wear = (n: string, parts: THREE.BufferGeometry[], up = 0) => {
    const b = bone(n);
    if (!b) return;
    const at = b.getWorldPosition(new THREE.Vector3());
    b.getWorldQuaternion(turn).invert();
    for (const g of parts) {
      const m = new THREE.Mesh(g, mat);
      m.quaternion.copy(turn);
      m.position.set(0, up, 0).applyQuaternion(turn);
      m.frustumCulled = false;
      m.name = `shade_growth_${at.y.toFixed(1)}`;
      b.add(m);
    }
  };
  if (s.horns) wear("head", hornParts(s.horns));
  if (s.spines)
    for (const [n, k] of [
      ["spine_01", 0.7],
      ["spine_02", 0.9],
      ["spine_03", 1.2],
      ["neck_01", 0.8],
    ] as const)
      wear(n, [
        // prettier-ignore
        thorn([[0, 0.06, -0.06], [0.02, 0.12, -0.2 * k], [-0.01, 0.24 * k, -0.34 * k]], 0.034),
      ]);

  const long = (n: string, w: number, l: number) => {
    const b = bone(n);
    return b ? { b, w, l } : null;
  };
  const scaled = [
    ...["l", "r"].flatMap((e, i) => [
      // one arm reaches lower than the other
      long("upperarm_" + e, s.thin, s.arm * (i ? 1 : 0.92)),
      long("lowerarm_" + e, 0.92, 1.12),
      long("hand_" + e, 1.15, 0.75),
      ...["index", "middle", "ring", "pinky", "thumb"].map((f) =>
        long(`${f}_01_${e}`, 0.9, f === "thumb" ? s.claw * 0.6 : s.claw),
      ),
      long("thigh_" + e, s.thin, s.leg),
    ]),
    long("neck_01", 0.62, s.neck),
    // the head keeps its size on the long neck, but is drawn out
    long("head", 0.9 / 0.62, 1.08 / s.neck),
  ].filter((q) => q !== null);
  const pelvis = bone("pelvis");
  const back = ["spine_01", "spine_02", "spine_03"].map(bone);
  const neck = bone("neck_01");
  const head = bone("head");
  let twitch = 0;
  let to = 0;
  let wait = 1;
  // the clip writes a bone only when its value changes, so what was bent is put back by hand
  const bent = [...back, neck, head, pelvis].flatMap((b) =>
    b ? [{ b, q: b.quaternion.clone(), p: b.position.clone() }] : [],
  );
  const undo = () => {
    for (const { b, q, p } of bent) {
      b.quaternion.copy(q);
      b.position.copy(p);
    }
  };
  const bend = (dt: number) => {
    for (const { b, q, p } of bent) {
      q.copy(b.quaternion);
      p.copy(b.position);
    }
    for (const { b, w, l } of scaled) b.scale.set(w, l, w);
    if (pelvis) pelvis.position.y += 0.86 * (s.leg - 1);
    for (const b of back)
      b?.quaternion.multiply(turn.setFromAxisAngle(X, s.hunch / 3));
    // the face stays on whoever it is looking at
    neck?.quaternion.multiply(turn.setFromAxisAngle(X, -s.hunch * 0.2));
    wait -= dt;
    if (wait <= 0) {
      // the head snaps over, holds, and snaps back
      to = to ? 0 : (Math.random() < 0.5 ? -1 : 1) * between(0.25, 0.6);
      wait = to ? between(0.15, 0.9) : between(0.6, 2.6);
    }
    twitch += (to - twitch) * Math.min(1, dt * 22);
    head?.quaternion
      .multiply(turn.setFromAxisAngle(X, -s.hunch * 0.3))
      .multiply(turn.setFromAxisAngle(Z, s.tilt + twitch));
  };
  return { bend, undo };
}

export async function createShades(ctx: GameContext) {
  const shades: Shade[] = [];
  const group = new THREE.Group();
  group.name = "shades";
  ctx.scene.add(group);
  for (const shape of SHAPES) {
    const gl = await ctx.assets
      .gltf(`zombies/human/human_${shape.who}.glb`)
      .catch(() => null);
    if (!gl) continue;
    // it comes and goes grain by grain, like smoke
    const mat = new THREE.MeshBasicMaterial({
      color: 0x020203,
      alphaHash: true,
      opacity: 0,
      fog: false, // it would swallow them: see below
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
    root.scale.setScalar(shape.size);
    root.visible = false;
    group.add(root);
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
      shown: 0,
      left: 0,
      wait: 0,
      size: shape.size,
      leg: shape.leg,
      warp: misshape(body, shape, mat),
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
    return HOUSES.every((h) => {
      const lived = h.style === "cottage" || h.style === "thatched";
      return (
        Math.hypot(h.x - x, h.z - z) > (lived ? SHADES.home : SHADES.home * 0.7)
      );
    });
  };
  const inSight = (x: number, z: number): boolean => {
    const e = ctx.camera.position;
    const y = ctx.terrain.heightAt(x, z) + 1.2;
    const n = Math.ceil(Math.hypot(x - e.x, z - e.z) / 1.5);
    let trunks = 0;
    for (let i = 1; i < n; i++) {
      const t = i / n;
      const px = e.x + (x - e.x) * t;
      const pz = e.z + (z - e.z) * t;
      if (!ctx.collision.isFree(px, pz, 0.15) && ++trunks > 1) return false;
      if (ctx.terrain.heightAt(px, pz) > e.y + (y - e.y) * t) return false;
    }
    return true;
  };

  const place = (s: Shade, x: number, z: number, vx: number, vz: number) => {
    const e = ctx.camera.position;
    const going = vx !== 0 || vz !== 0;
    s.root.position.set(x, ctx.terrain.heightAt(x, z) - 0.03, z);
    s.warp.undo();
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
      // long legs take slow steps: played any faster the feet slide and it scurries
      const far = Math.hypot(x - e.x, z - e.z);
      a.timeScale = going
        ? Math.hypot(vx, vz) / (SHADES.stride * drawnSize(s.size, far) * s.leg)
        : 0.3;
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
    for (let k = 0, found = 0; k < 36 && found < 2; k++) {
      const [x0, x1, z0, z1] = LAND[Math.floor(Math.random() * LAND.length)]!;
      const x = between(x0, x1);
      const z = between(z0, z1);
      const d = Math.hypot(x - e.x, z - e.z);
      if (d < SHADES.near || d > SHADES.far) continue;
      const a = Math.atan2(x - e.x, z - e.z);
      // where the player is looking, or just beside it
      const aside = Math.abs(
        Math.atan2(Math.sin(a - look), Math.cos(a - look)),
      );
      if (aside > (k < 24 ? 0.85 : 2)) continue;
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
      const score = open + 0.25 * (SHADES.far - d);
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
      let walks = Math.random() < SHADES.walking;
      const reach = SHADES.walk * (stay + 2);
      for (let q = 1.5; walks && q < reach; q += 1.5)
        walks = good(x + dx * q, z + dz * q);
      const n = Math.min(free.length, 1 + Math.floor(Math.random() * crowd));
      let put = 0;
      for (let i = 0; i < n; i++) {
        // one behind the other when they walk, a loose line when they stand
        const back = i * between(6, 10) * (walks ? 1 : side);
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

  let next = 1;
  return {
    appear,
    shades,
    rules: SHADES,
    /**
     * `h` is how bad the night is, `thick` the fog; with `hold` no new ones come. True when
     * somebody comes into view.
     */
    update(dt: number, h: number, thick: number, hold: boolean): boolean {
      let came = false;
      if (thick >= SHADES.fog) {
        next -= dt;
        if (next <= 0 && !hold) {
          came = appear(h < 0.3 ? 2 : h < 0.6 ? 3 : 5);
          next = came ? between(SHADES.pause[0]!, SHADES.pause[1]!) : 0.15;
        }
      } else next = Math.min(next, 1);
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
        if (thick < SHADES.lift) s.left = Math.min(s.left, 0);
        s.shown =
          s.left > 0
            ? Math.min(1, s.shown + dt / 1.3)
            : Math.max(0, s.shown - dt / (s.hurry ? 0.35 : 1.6));
        s.root.visible = s.shown > 0.01;
        s.mat.opacity = s.shown;
        if (!s.root.visible) continue;
        p.x += s.vx * dt;
        p.z += s.vz * dt;
        p.y = ctx.terrain.heightAt(p.x, p.z) - 0.03;
        // shadows in the fog: paler with distance, but never quite lost in it
        const far = Math.hypot(p.x - e.x, p.z - e.z);
        const fog = ctx.scene.fog as THREE.FogExp2 | null;
        if (fog)
          s.mat.color
            .copy(fog.color)
            .multiplyScalar(0.1 + 0.42 * Math.min(1, far / SHADES.far));
        s.root.scale.setScalar(drawnSize(s.size, far));
        s.warp.undo();
        s.mixer.update(dt);
        s.warp.bend(dt);
      }
      return came;
    },
    clear(): void {
      next = 1;
      for (const s of shades) {
        s.shown = s.left = s.wait = s.mat.opacity = 0;
        s.root.visible = false;
      }
    },
    dispose(): void {
      group.removeFromParent();
      for (const s of shades) s.mat.dispose();
    },
  };
}
