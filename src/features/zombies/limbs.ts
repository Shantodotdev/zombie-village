import * as THREE from "three";
import type { GameContext } from "../../core/types";
import { sfx } from "../player/audio";
import { CUTS, petrify, type Anatomy, type Cut } from "./anatomy";
import { fleshMaterial } from "./flesh";
import type { ZombieFx } from "./fx";
import { Husk, type Remains, type Shape } from "./remains";

/** What it takes to make a mess; set by the zombies module, used by whoever bleeds. */
export interface Gore {
  fx: ZombieFx;
  remains: Remains;
}

export interface Tear {
  /** The way of the blow, and how hard (1 = an arrow). */
  dir: THREE.Vector3;
  force: number;
  /** Speed of the body it comes off. */
  vx: number;
  vz: number;
  /** Middle of the head, for a cut through the neck. */
  head: THREE.Vector3;
  /** How far off the player is (m), for the sound. */
  far: number;
}

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();

/** A living body that can lose its head and limbs: what is gone, and the raw ends that show. */
export class Limbs {
  lost: Cut[] = [];
  readonly wound: THREE.SkinnedMesh;
  private whole = new Map<THREE.SkinnedMesh, THREE.BufferGeometry>();

  constructor(
    private ctx: GameContext,
    private model: THREE.Object3D,
    private skinned: readonly THREE.SkinnedMesh[],
    private anatomy: Anatomy,
  ) {
    for (const m of skinned) this.whole.set(m, m.geometry);
    const like = skinned[0]!;
    const w = new THREE.SkinnedMesh(
      anatomy.body(["head"]).wound,
      fleshMaterial(),
    );
    w.name = "wound";
    w.position.copy(like.position);
    w.quaternion.copy(like.quaternion);
    w.scale.copy(like.scale);
    like.parent!.add(w);
    w.bind(like.skeleton, like.bindMatrix);
    w.boundingSphere = like.boundingSphere;
    w.frustumCulled = like.frustumCulled;
    w.receiveShadow = true;
    w.visible = false;
    this.wound = w;
  }

  /** Bodies of the ragdoll that are no longer there. */
  get gone(): Set<string> {
    return new Set(this.lost.flatMap((c) => CUTS[c].parts));
  }

  /** Still there to be torn off? */
  has(cut: Cut): boolean {
    return (
      !this.lost.includes(cut) &&
      !this.lost.includes(cut.replace("fore", "arm") as Cut)
    );
  }

  /**
   * Take a part off: it flies, bleeds and lies there; the rest shows a raw end.
   * World matrices of the body must be current.
   */
  tear(
    cut: Cut,
    gore: Gore,
    t: Tear,
  ): { husk: Husk; bone: THREE.Object3D } | null {
    const { ctx, anatomy, wound } = this;
    const { fx, remains } = gore;
    const { dir, force } = t;
    const spec = CUTS[cut];
    const bone = this.model.getObjectByName(spec.bone);
    const tip = this.model.getObjectByName(spec.tip);
    const stump = this.model.getObjectByName(spec.stump);
    if (!ctx.physics || !bone || !tip || !stump) return null;
    const joint = new THREE.Vector3().setFromMatrixPosition(bone.matrixWorld);
    const a = joint.clone();
    const b = new THREE.Vector3();
    if (cut === "head") {
      // from the root of the neck to the crown
      b.copy(t.head);
      a.lerp(b, 0.25);
      b.sub(joint).multiplyScalar(1.3).add(joint);
    } else {
      b.setFromMatrixPosition(tip.matrixWorld);
      b.sub(joint).multiplyScalar(1.25).add(joint);
    }
    const out = b.clone().sub(joint).normalize();
    const mid = a.clone().add(b).multiplyScalar(0.5);

    const part = anatomy.part(cut);
    const shapes: Shape[] = [];
    for (const m of this.skinned) {
      const g = part.meshes.get(m.name);
      if (g && m.visible)
        shapes.push({
          geometry: petrify(g, m, mid),
          material: m.material as THREE.Material,
        });
    }
    shapes.push({
      geometry: petrify(part.wound, wound, mid),
      material: wound.material as THREE.Material,
    });
    const husk = new Husk(
      shapes,
      mid,
      [joint.clone().sub(mid)],
      cut === "head" ? 0.42 : 0.36,
    );
    const r = Math.random;
    const l = Math.hypot(dir.x, dir.z) || 1;
    const sp = (cut === "head" ? 2.6 + r() * 1.8 : 1.6 + r() * 1.6) * force;
    _a.set(
      t.vx * 0.5 + (dir.x / l) * sp + (r() - 0.5) * 1.4,
      (cut === "head" ? 2.1 + r() * 1.7 : 1 + r() * 1.4) * force,
      t.vz * 0.5 + (dir.z / l) * sp + (r() - 0.5) * 1.4,
    );
    // over and over, the way it was struck
    _b.set(dir.z / l, (r() - 0.5) * 0.8, -dir.x / l).multiplyScalar(
      4 + r() * 7,
    );
    husk.body = ctx.physics.loosePart(
      a,
      b,
      cut === "head" ? 0.088 : 0.045,
      spec.mass,
      _a,
      _b,
    );
    remains.add(husk);

    this.lost.push(cut);
    const shell = anatomy.body(this.lost);
    for (const m of this.skinned) {
      const g = shell.meshes.get(m.name);
      if (g) m.geometry = g;
    }
    wound.geometry = shell.wound;
    wound.visible = true;

    fx.stopLeaks(bone);
    fx.burst(joint, dir, 60, 1.25);
    fx.burst(joint, out, 40, 0.9);
    const head = cut === "head";
    fx.leak(stump, joint, out, head ? 4.5 : 6, head ? 1 : 0.55);
    fx.leak(husk.root, joint, out.negate(), 3, 0.35);
    sfx.sever(0.9 / (1 + t.far * 0.07), joint);
    return { husk, bone };
  }

  /** All of a piece again. */
  mend(): void {
    if (!this.lost.length) return;
    this.lost = [];
    for (const [m, g] of this.whole) m.geometry = g;
    this.wound.visible = false;
  }
}
