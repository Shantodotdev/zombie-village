import * as THREE from "three";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import type { GameContext, System } from "../core/types";
import { PASTURE } from "../world/layout";

/** Cows grazing in the fenced pasture: idle, graze, and amble to new spots. */

const COUNT = 7;
const HEIGHT = 1.5; // highest point of the rest pose (poll/hips), metres
const MARGIN = 4; // keep away from the fence
const WALK_SPEED = 0.9;
const RADIUS = 0.9;

type State = "idle" | "eat" | "walk";

interface Cow {
  root: THREE.Object3D;
  mixer: THREE.AnimationMixer;
  actions: Record<string, THREE.AnimationAction | undefined>;
  current?: THREE.AnimationAction;
  state: State;
  timer: number;
  target: THREE.Vector2;
  yaw: number;
}

function randIn(a: number, b: number) {
  return a + Math.random() * (b - a);
}

export async function createCows(ctx: GameContext): Promise<System> {
  let gltf;
  try {
    gltf = await ctx.assets.gltf("models/cow.glb");
  } catch (err) {
    console.warn("[cows] model missing, no cows", err);
    return { update() {} };
  }

  // measure the source once to get the scale for a real-size cow
  const src = gltf.scene;
  src.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(src, true);
  const size = box.getSize(new THREE.Vector3());
  const scale = HEIGHT / Math.max(size.y, 1e-4);
  const minY = box.min.y * scale;

  // second coat (fawn Jersey) on the same mesh, so the herd isn't all clones
  let jersey: THREE.Material | undefined;
  try {
    const map = await ctx.assets.texture("textures/cow/diff_b.jpg", true);
    map.flipY = false; // glTF UV convention
    map.needsUpdate = true;
    src.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || jersey) return;
      const mat = (m.material as THREE.MeshStandardMaterial).clone();
      mat.map = map;
      jersey = mat;
    });
  } catch (err) {
    console.warn("[cows] jersey texture missing", err);
  }

  const clip = (name: string) => gltf.animations.find((a) => a.name === name);
  const cows: Cow[] = [];
  const tmp = new THREE.Vector3();

  const pick = (out: THREE.Vector2) =>
    out.set(
      randIn(PASTURE.x0 + MARGIN, PASTURE.x1 - MARGIN),
      randIn(PASTURE.z0 + MARGIN, PASTURE.z1 - MARGIN),
    );

  for (let i = 0; i < COUNT; i++) {
    const inner = cloneSkinned(src);
    inner.scale.setScalar(scale * randIn(0.92, 1.06));
    inner.position.y = -minY;
    inner.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        if (jersey && i % 3 === 1) m.material = jersey;
        m.castShadow = true;
        m.receiveShadow = true;
        m.frustumCulled = false; // skinned bounds are unreliable; only a handful of cows
      }
    });
    const root = new THREE.Group();
    root.name = "cow";
    root.add(inner);
    const p = pick(new THREE.Vector2());
    root.position.set(p.x, ctx.terrain.heightAt(p.x, p.y), p.y);
    const yaw = Math.random() * Math.PI * 2;
    root.rotation.y = yaw;
    ctx.scene.add(root);

    const mixer = new THREE.AnimationMixer(inner);
    const actions: Cow["actions"] = {};
    for (const n of ["Idle", "Idle2", "IdleHeadLow", "Eat", "Walk"]) {
      const c = clip(n);
      if (c) actions[n] = mixer.clipAction(c);
    }
    const cow: Cow = {
      root,
      mixer,
      actions,
      state: "idle",
      timer: randIn(0, 4),
      target: pick(new THREE.Vector2()),
      yaw,
    };
    play(cow, Math.random() < 0.5 ? "Eat" : "Idle", 0);
    mixer.update(Math.random() * 5); // desync
    cows.push(cow);
  }

  function play(cow: Cow, name: string, fade = 0.4) {
    const a = cow.actions[name] ?? cow.actions.Idle;
    if (!a || a === cow.current) return;
    a.reset().setEffectiveWeight(1).fadeIn(fade).play();
    a.timeScale = randIn(0.85, 1.1);
    cow.current?.fadeOut(fade);
    cow.current = a;
  }

  function choose(cow: Cow) {
    const r = Math.random();
    if (r < 0.45) {
      cow.state = "eat";
      cow.timer = randIn(6, 14);
      play(cow, Math.random() < 0.7 ? "Eat" : "IdleHeadLow");
    } else if (r < 0.7) {
      cow.state = "idle";
      cow.timer = randIn(3, 8);
      play(cow, Math.random() < 0.5 ? "Idle" : "Idle2");
    } else {
      cow.state = "walk";
      cow.timer = 25;
      pick(cow.target);
      play(cow, "Walk");
    }
  }

  return {
    update(dt) {
      const cam = ctx.camera.position;
      for (const cow of cows) {
        const d2 = cow.root.position.distanceToSquared(cam);
        // animate far cows less often (cheap, they're slow anyway)
        cow.mixer.update(d2 > 90 * 90 ? 0 : dt);
        cow.timer -= dt;
        if (cow.state === "walk") {
          const p = cow.root.position;
          const dx = cow.target.x - p.x;
          const dz = cow.target.y - p.z;
          const dist = Math.hypot(dx, dz);
          if (dist < 1 || cow.timer <= 0) {
            choose(cow);
            continue;
          }
          const want = Math.atan2(dx, dz);
          let diff = want - cow.yaw;
          diff = Math.atan2(Math.sin(diff), Math.cos(diff));
          cow.yaw += diff * Math.min(1, dt * 1.5);
          cow.root.rotation.y = cow.yaw;
          const step = WALK_SPEED * dt * Math.max(0, Math.cos(diff));
          p.x += Math.sin(cow.yaw) * step;
          p.z += Math.cos(cow.yaw) * step;
          // keep apart from other cows and the fence / static props
          for (const o of cows) {
            if (o === cow) continue;
            tmp.subVectors(p, o.root.position);
            tmp.y = 0;
            const l = tmp.length();
            if (l > 1e-3 && l < RADIUS * 2.2)
              p.addScaledVector(tmp, (RADIUS * 2.2 - l) / l);
          }
          ctx.collision.resolve(p, RADIUS);
          p.x = THREE.MathUtils.clamp(p.x, PASTURE.x0 + 1.5, PASTURE.x1 - 1.5);
          p.z = THREE.MathUtils.clamp(p.z, PASTURE.z0 + 1.5, PASTURE.z1 - 1.5);
          p.y = ctx.terrain.heightAt(p.x, p.z);
        } else if (cow.timer <= 0) {
          choose(cow);
        }
      }
    },
  };
}
