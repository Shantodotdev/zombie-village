import * as THREE from "three";
import type { GameContext, System } from "../../core/types";
import { POND } from "../ground/layout";
import { sfx } from "../player/audio";
import { createGround } from "./ground";
import {
  Flock,
  loadShape,
  POSE_STRIDE,
  type BirdShape,
  type Plumage,
  type Shape,
} from "./bird-model";
import { BirdRig } from "./bird-rig";
import { Dangers } from "./bird-fear";
import { Hen, makeGroup } from "./bird-hens";
import { Duck, type Raft } from "./bird-ducks";

/**
 * Chickens in the yards and ducks on the pond. birdHens.ts and birdDucks.ts decide what each
 * bird does, birdRig.ts poses it, birdModel.ts draws them all. They cannot be hurt and never
 * stand in anyone's way.
 */

const T = {
  fine: 13, // m, the detailed model
  shadow: 26,
  /** Too small to see beyond this. */
  far: 110,
  /** Rings, dust and voices only for those near. */
  heard: 40,
};

/** Yards: middle and who lives there. */
const YARDS: { x: number; z: number; birds: Plumage[] }[] = [
  { x: -9, z: 6, birds: ["rooster", "brown", "white", "speckled", "brown"] },
  { x: 13, z: -13, birds: ["white", "brown", "speckled"] },
  { x: -21, z: 9, birds: ["brown", "speckled", "white"] },
];
const DUCKS: Plumage[] = ["drake", "duck", "duck", "drake", "duck"];

const SHAPE_OF = (p: Plumage): Shape =>
  p === "rooster" ? "rooster" : p === "drake" || p === "duck" ? "duck" : "hen";
const rand = (a: number, b: number) => a + Math.random() * (b - a);

/** The leaves on the pond, as the water module laid them out: x, z, radius. */
function lilyPads(ctx: GameContext): Float32Array {
  const m = ctx.scene.getObjectByName("pads") as
    THREE.InstancedMesh | undefined;
  if (!m?.isInstancedMesh) return new Float32Array(0);
  m.geometry.computeBoundingSphere();
  const size = m.geometry.boundingSphere!.radius;
  const out = new Float32Array(m.count * 3);
  const mat = new THREE.Matrix4();
  const e = mat.elements;
  for (let i = 0; i < m.count; i++) {
    m.getMatrixAt(i, mat);
    out[i * 3] = e[12]!;
    out[i * 3 + 1] = e[14]!;
    out[i * 3 + 2] = Math.hypot(e[0]!, e[1]!, e[2]!) * size;
  }
  return out;
}

export async function createPoultry(ctx: GameContext): Promise<System> {
  const plumages = [...YARDS.flatMap((y) => y.birds), ...DUCKS];
  const flock = new Flock(ctx.scene, plumages, T.shadow);
  let shapes: Record<Shape, BirdShape>;
  try {
    const [hen, rooster, duck] = await Promise.all([
      loadShape(ctx.assets, "hen"),
      loadShape(ctx.assets, "rooster"),
      loadShape(ctx.assets, "duck"),
    ]);
    shapes = { hen, rooster, duck };
    await flock.build(ctx.assets, shapes);
  } catch (err) {
    console.warn("[poultry] models missing, no birds", err);
    flock.dispose();
    return { update() {} };
  }

  const ground = createGround(ctx, 98);
  const danger = new Dangers(ctx);
  const rigs: BirdRig[] = [];
  const hens: Hen[] = [];
  const ducks: Duck[] = [];
  const raft: Raft = {
    x: POND.x + 6,
    z: POND.z - 2,
    next: 30,
    ring: 0,
    pads: lilyPads(ctx),
  };

  const addRig = (p: Plumage) => {
    const kind = SHAPE_OF(p);
    const i = rigs.length;
    const size =
      kind === "rooster"
        ? 1.02
        : p === "duck"
          ? rand(0.9, 0.95)
          : rand(0.93, 1.05);
    const rig = new BirdRig(
      shapes[kind],
      flock.pose,
      i * POSE_STRIDE,
      ctx.terrain,
      kind,
      size,
    );
    rigs.push(rig);
    return rig;
  };
  let cock: Hen | null = null;
  for (const yard of YARDS) {
    const group = makeGroup(yard.x, yard.z);
    for (const p of yard.birds) {
      const hen = new Hen(
        ctx,
        addRig(p),
        group,
        hens,
        hens.length,
        ground,
        danger,
        p === "rooster",
      );
      if (p === "rooster") cock = hen;
      hens.push(hen);
    }
  }
  for (const p of DUCKS)
    ducks.push(
      new Duck(ctx, addRig(p), raft, ducks, ducks.length, ground, danger),
    );
  const birds = [...hens, ...ducks];
  for (const r of rigs) r.update(0.016);
  if (location.search.includes("debug"))
    Object.assign(window, { __birds: birds });

  /** The rooster announces the morning, and himself now and then. */
  let crowIn = rand(20, 50);
  function crow(dt: number): void {
    if (!cock) return;
    crowIn -= dt;
    const phase = ctx.time?.phase;
    if (phase === "dawn") crowIn = Math.min(crowIn, 9);
    if (crowIn > 0) return;
    const busy =
      cock.state === "flee" || (cock.state === "roost" && phase !== "dawn");
    if (busy || phase === "night") {
      crowIn = 5;
      return;
    }
    cock.rig.crow();
    sfx.animal("rooster", cock.position);
    crowIn = phase === "dawn" ? rand(8, 14) : rand(40, 90);
  }

  const owed = new Float32Array(rigs.length);
  const sphere = new THREE.Sphere(new THREE.Vector3(), 0.45);
  const frustum = new THREE.Frustum();
  const pv = new THREE.Matrix4();
  let frame = 0;

  return {
    update(dt) {
      if (dt <= 0) return;
      frame++;
      danger.update(dt);
      raft.ring -= dt;
      crow(dt);
      flock.glint.value = 1 - 0.75 * (ctx.time?.nightFactor ?? 0);

      const cam = ctx.camera;
      const cp = cam.position;
      pv.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      frustum.setFromProjectionMatrix(pv);
      flock.begin();
      let posed = false;
      for (let i = 0; i < birds.length; i++) {
        const b = birds[i]!;
        const rig = rigs[i]!;
        const dx = b.position.x - cp.x;
        const dz = b.position.z - cp.z;
        const d = Math.hypot(dx, dz);
        b.update(dt, d < T.heard);
        owed[i]! += dt;
        if (d > T.far) continue;
        sphere.center.copy(b.position);
        const seen = frustum.intersectsSphere(sphere);
        // one just outside the picture may still throw its shadow into it
        if (!seen && d > 5) continue;
        const every = d > 55 ? 4 : d > 25 ? 2 : 1;
        if ((frame + i) % every === 0 || owed[i]! > 0.3) {
          rig.update(Math.min(owed[i]!, 0.1));
          owed[i] = 0;
          posed = true;
        }
        flock.show(i, d, d < T.fine);
      }
      flock.end(posed);
    },
    dispose() {
      flock.dispose();
    },
  };
}
