import { currentAt } from "../world/ground/current";
import * as THREE from "three";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import type { Body } from "../core/crowd";
import type { Damageable, GameContext } from "../core/types";
import { ZOMBIE_KINDS, type ZombieKind } from "../core/config";
import type { ClipKey, Template } from "./models";
import type { ZombieFx } from "./fx";
import type { ZombieAudio } from "./audio";
import type { NavField } from "./navfield";
import type { Prey } from "./prey";
import { TUNE } from "./tuning";
import { sfx } from "../player/audio";
import { impact } from "../world/impact";
import { PLAY_HALF } from "../world/layout";
import { flames, type Flame } from "../world/flames";
import type { Ragdoll } from "../physics/ragdoll";
import { CUTS, petrify, type Cut } from "./anatomy";
import { fleshMaterial } from "./flesh";
import { Husk, type Remains, type Shape } from "./remains";

export const S = {
  Wander: 0,
  Idle: 1,
  Chase: 2,
  Attack: 3,
  Hit: 4,
  Scream: 5,
  Dead: 6,
  Feed: 7,
} as const;

/** Services and per-frame facts shared by all zombies (owned by zombies.ts). */
export interface Shared {
  ctx: GameContext;
  fx: ZombieFx;
  remains: Remains;
  audio: ZombieAudio;
  nav: NavField;
  zombies: Zombie[];
  now: number;
  /** Player horizontal noise radius this frame (m). */
  noiseRadius: number;
  sightRange: number;
  playerCrouching: boolean;
  lastScream: number;
  los(ax: number, az: number, bx: number, bz: number): boolean;
  alertNear(x: number, z: number, r: number, from: Zombie): void;
  pickGoal(out: { x: number; z: number }): void;
  frame: number;
  /** Bodies may be laid to rest once more this frame. */
  layable: number;
}

const proxyMat = new THREE.MeshBasicMaterial({
  visible: false,
  side: THREE.DoubleSide,
});
const _v = new THREE.Vector3();
const _sph = new THREE.Sphere();
const _way = { x: 0, z: 0 };
const _axis = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _seg = new THREE.Line3();
const _fq = new THREE.Quaternion();
const _pq = new THREE.Quaternion();
/** What a zombie brings to bear when it walks into a barrel. */
const MOVER = { mass: 75, radius: 0.33, height: 1.5 };
const MOVER_LOW = { mass: 60, radius: 0.35, height: 0.5 };

/** Give of the upper body when hit: how much each bone takes. */
const FLINCH: [string, number][] = [
  ["spine_01", 0.35],
  ["spine_02", 0.45],
  ["neck_01", 0.5],
];

interface FlinchBone {
  bone: THREE.Object3D;
  share: number;
  /** Rotation from the animation, before the flinch was added. */
  base: THREE.Quaternion;
}

const LOCOMOTION_FADE = 0.25;
let NEXT_ID = 1;

function angDiff(a: number, b: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

const _side = { x: 0, z: 0 };

export class Zombie implements Damageable {
  readonly id = NEXT_ID++;
  kind: ZombieKind = "walker";
  cfg: (typeof ZOMBIE_KINDS)[ZombieKind] = ZOMBIE_KINDS.walker;
  readonly root = new THREE.Group();
  hitMeshes: THREE.Object3D[] = [];
  alive = false;
  headRadius = 0.15;
  /** Present in the scene (not pooled). */
  active = false;
  debug = false;

  private solid: Body;
  private model: THREE.Object3D;
  private mixer: THREE.AnimationMixer;
  private actions: Partial<Record<ClipKey, THREE.AnimationAction>> = {};
  private cur: ClipKey | null = null;
  private curAction: THREE.AnimationAction | null = null;
  private headBone: THREE.Object3D;
  private skinned: THREE.SkinnedMesh[] = [];
  private meshes: THREE.Mesh[] = [];

  health = 100;
  state: number = S.Wander;
  private stateT = 0;
  private yaw = 0;
  private vx = 0;
  private vz = 0;
  private kbx = 0;
  private kbz = 0;
  private dx = 0;
  private dz = 1;
  private goal = { x: 0, z: 0 };
  private thinkT = 0;
  private idleT = 0;
  private attackCd = 0;
  private attackT = 0;
  private attackDone = false;
  private attackTotal = 1;
  private attackHitAt = 0.5;
  private hitCd = 0;
  private groanT = 0;
  private aggro = false;
  private hasScreamed = false;
  private lastSeen = 0;
  /** Seconds of burning left, and the flames on the body. */
  private fireT = 0;
  private fires: { flame: Flame; bone: THREE.Object3D }[] = [];
  /** What it is after; null = the player. */
  prey: Prey | null = null;
  private lastX = 0;
  private lastZ = 0;
  private lastCheck = 0;
  private stuck = 0;
  private avoidSign = 0;
  private avoidUntil = 0;
  private sidestepUntil = 0;
  private sidestepSign = 1;
  /** Straight walkable line to the player at the last think. */
  private direct = false;
  private lane = 0;
  private goalBest = Infinity;
  private goalBestAt = 0;
  private corpseT = 0;
  private doll: Ragdoll | null = null;
  /** Local transforms to put back before the skeleton is reused. */
  private rest: { o: THREE.Object3D; p: THREE.Vector3; q: THREE.Quaternion }[] =
    [];
  /** What it has lost, the raw end that shows, and how to make it whole again. */
  private lost: Cut[] = [];
  private wound: THREE.SkinnedMesh | null = null;
  private whole = new Map<THREE.SkinnedMesh, THREE.BufferGeometry>();
  private allHitMeshes: THREE.Object3D[] = [];
  /** It was on fire when it fell. */
  private charred = false;
  private flinchBones: FlinchBone[] = [];
  /** Lean (rad) away from a hit about world x / z, as a damped spring. */
  private fx = 0;
  private fz = 0;
  private fvx = 0;
  private fvz = 0;
  private flinching = false;
  private variantIdx = 0;
  private speedJitter = 1;
  private inWater = false;
  /** What the river does to it. */
  private drift = { x: 0, z: 0 };
  /** Metres to wade until the next ring on the water. */
  private wadeT = 0;
  private lunged = false;
  // dawn
  dawn = false;
  private burnAt = 0;
  burning = false;
  private burnT = 0;
  private smokeT = 0;
  // lod
  lodInterval = 1;
  accDt = 0;
  distToCam = 0;

  constructor(
    readonly tpl: Template,
    private sh: Shared,
  ) {
    this.headRadius = tpl.headRadius;
    this.model = cloneSkinned(tpl.source);
    this.root.add(this.model);
    this.mixer = new THREE.AnimationMixer(this.model);
    const hb = this.model.getObjectByName(tpl.headBone);
    if (!hb) throw new Error("zombie clone lost its head bone");
    this.headBone = hb;
    this.model.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        this.meshes.push(m);
        if ((m as THREE.SkinnedMesh).isSkinnedMesh) {
          const sm = m as THREE.SkinnedMesh;
          this.skinned.push(sm);
          const c = tpl.boundCenter.get(sm.name);
          if (c)
            sm.boundingSphere = new THREE.Sphere(c.clone(), tpl.boundRadius);
          sm.frustumCulled = true;
        }
      }
    });
    for (const [name, share] of FLINCH) {
      const bone = this.model.getObjectByName(name);
      if (bone)
        this.flinchBones.push({ bone, share, base: new THREE.Quaternion() });
    }
    // hit proxies parented to bones
    for (const seg of tpl.segments) {
      const bone = this.model.getObjectByName(seg.bone);
      if (!bone) continue;
      const p = new THREE.Mesh(seg.geometry, proxyMat);
      p.matrixAutoUpdate = false;
      p.matrix.copy(seg.matrix);
      p.userData.zombie = this;
      p.userData.isHead = seg.head;
      p.castShadow = false;
      p.receiveShadow = false;
      bone.add(p);
      this.hitMeshes.push(p);
    }
    this.allHitMeshes = this.hitMeshes;
    for (const m of this.skinned) this.whole.set(m, m.geometry);
    const like = this.skinned[0];
    if (tpl.anatomy && like) {
      const w = new THREE.SkinnedMesh(
        tpl.anatomy.body(["head"]).wound,
        fleshMaterial(),
      );
      w.name = "wound";
      w.position.copy(like.position);
      w.quaternion.copy(like.quaternion);
      w.scale.copy(like.scale);
      like.parent!.add(w);
      w.bind(like.skeleton, like.bindMatrix);
      w.boundingSphere = like.boundingSphere;
      w.receiveShadow = true;
      w.visible = false;
      this.wound = w;
    }
    this.root.visible = false;
    this.solid = this.sh.ctx.crowd.add({
      kind: "zombie",
      at: this.root.position,
      radius: TUNE.bodyRadius,
      half: 0,
      yaw: () => this.yaw,
      firm: () => (this.alive && this.active ? 1 : 0),
    });
  }

  /* ------------------------------------------------------------ lifecycle */

  init(kind: ZombieKind, x: number, z: number, debug: boolean): void {
    this.dropDoll();
    this.fx = this.fz = this.fvx = this.fvz = 0;
    this.flinching = false;
    this.mend();
    this.charred = false;
    this.kind = kind;
    this.cfg = ZOMBIE_KINDS[kind];
    this.debug = debug;
    this.health = this.cfg.health * (0.9 + Math.random() * 0.2);
    this.alive = true;
    this.active = true;
    this.state = S.Wander;
    this.stateT = 0;
    this.aggro = false;
    this.prey = null;
    this.hasScreamed = false;
    this.dawn = false;
    this.burning = false;
    this.burnT = 0;
    this.stuck = 0;
    this.avoidSign = 0;
    this.avoidUntil = 0;
    this.sidestepUntil = 0;
    this.corpseT = 0;
    this.vx = this.vz = this.kbx = this.kbz = 0;
    this.attackCd = 0.5 + Math.random();
    this.hitCd = 0;
    this.idleT = 0;
    this.lunged = false;
    this.direct = false;
    this.lane = (Math.random() * 2 - 1) * TUNE.laneWidth;
    this.goalBest = Infinity;
    this.speedJitter = 0.9 + Math.random() * 0.2;
    this.variantIdx = Math.floor(Math.random() * 4);
    for (const m of this.meshes) {
      const v = this.tpl.variants.get(m.name);
      if (v) m.material = v[this.variantIdx % v.length]!;
    }
    const sc =
      (kind === "crawler" ? 0.95 : kind === "runner" ? 0.97 : 1) *
      (0.93 + Math.random() * 0.14);
    this.root.scale.setScalar(sc);
    const ter = this.sh.ctx.terrain;
    this.root.position.set(x, ter.heightAt(x, z), z);
    this.yaw = Math.random() * Math.PI * 2;
    this.root.rotation.set(0, this.yaw, 0);
    this.sh.pickGoal(this.goal);
    {
      const gx = this.goal.x - x;
      const gz = this.goal.z - z;
      const gl = Math.hypot(gx, gz) || 1;
      this.dx = gx / gl;
      this.dz = gz / gl;
      this.yaw = Math.atan2(gx, gz);
    }
    this.lastX = x;
    this.lastZ = z;
    this.lastCheck = this.sh.now;
    this.thinkT = Math.random() * 0.3;
    this.groanT = 2 + Math.random() * 8;
    this.lodInterval = 1;
    this.accDt = 0;
    this.cur = null;
    this.mixer.stopAllAction();
    this.actions = {};
    this.curAction = null;
    this.setAnim(
      kind === "crawler" ? "crawl" : "idle",
      kind === "crawler" ? 0.12 : 1,
      0,
    );
    const ca = this.curAction as THREE.AnimationAction | null;
    if (ca) ca.time = Math.random() * 1.2;
    this.root.rotation.y = this.yaw;
    this.root.visible = true;
    if (!this.root.parent) this.sh.ctx.scene.add(this.root);
    this.sh.ctx.damageables.add(this);
    this.model.updateMatrixWorld(true);
    this.root.updateMatrixWorld(true);
    for (const m of this.meshes) m.castShadow = false;
  }

  /** Remove from the world (back to the pool). */
  release(): void {
    this.alive = false;
    this.active = false;
    this.sh.ctx.damageables.delete(this);
    this.root.visible = false;
    for (const f of this.fires) f.flame.left = 0;
    this.fires.length = 0;
    this.fireT = 0;
    this.sh.fx.stopLeaks(this.root);
    this.dropDoll();
    this.mixer.stopAllAction();
    this.cur = null;
    this.curAction = null;
    this.actions = {};
    if (this.root.parent) this.root.parent.remove(this.root);
  }

  dispose(): void {
    this.release();
    this.mixer.uncacheRoot(this.model);
  }

  /* --------------------------------------------------------------- damage */

  headPosition(out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this.tpl.headLocal).applyMatrix4(this.headBone.matrixWorld);
  }

  takeHit(
    amount: number,
    hitPoint: THREE.Vector3,
    dir: THREE.Vector3,
    isHead: boolean,
    by: "arrow" | "blade" = "arrow",
  ): boolean {
    if (!this.alive) return false;
    const sh = this.sh;
    this.health -= amount;
    // an arrow to the head drops walkers and runners outright
    const headKill =
      isHead && this.kind !== "crawler" && amount >= this.cfg.health * 0.45;
    const fatal = this.health <= 0 || headKill;
    // out at the back, and some of it back at whoever struck
    sh.fx.burst(hitPoint, dir, fatal ? 46 : 26, isHead ? 1.15 : 0.95);
    _v.copy(dir).multiplyScalar(-0.6);
    _v.y += 0.25;
    sh.fx.burst(hitPoint, _v, fatal ? 18 : 10, 0.6);
    const cut = this.whatGives(hitPoint, dir, amount, isHead, fatal, by);
    if (cut) this.sever(cut, dir, by === "blade" ? 0.7 : 1);
    else {
      const on = this.limbAt(hitPoint).bone;
      _v.copy(dir).multiplyScalar(-1);
      sh.fx.leak(on, hitPoint, _v, fatal ? 5 : 3.5, fatal ? 0.3 : 0.12);
    }
    if (fatal) {
      this.die(isHead, dir, false, hitPoint, amount);
      return true;
    }
    sh.ctx.events.emit("zombie-hit", { headshot: isHead, kind: this.kind });
    // aggro towards the shooter, whatever it was busy with
    if (!this.burning) {
      this.prey = null;
      this.makeAggro(false);
    }
    // knockback + flinch
    const kb = Math.min(2.2, 0.6 + amount * 0.025);
    const len = Math.hypot(dir.x, dir.z) || 1;
    this.kbx += (dir.x / len) * kb;
    this.kbz += (dir.z / len) * kb;
    // the trunk gives way under the blow, then springs back
    const give = Math.min(7, 2.2 + amount * 0.06);
    this.fvx += (dir.z / len) * give;
    this.fvz -= (dir.x / len) * give;
    sh.audio.hurt(
      this.root.position.x,
      this.root.position.y + 1.4,
      this.root.position.z,
    );
    if (cut?.startsWith("shin")) {
      this.dropDown();
      return false;
    }
    if (this.hitCd <= 0 && this.state !== S.Dead) {
      this.hitCd = 0.5;
      this.state = S.Hit;
      this.stateT = 0;
      if (this.kind === "crawler") this.setAnim("crawl", 2.4, 0.08);
      else this.setAnim("hit", 1.25, 0.08, true);
    }
    return false;
  }

  /** The limb nearest to a point: the bone, and the cut that would take it off. */
  private limbAt(p: THREE.Vector3): { bone: THREE.Object3D; cut: Cut | null } {
    let best: { bone: THREE.Object3D; cut: Cut | null } = {
      bone: this.model.getObjectByName("spine_02") ?? this.headBone,
      cut: null,
    };
    let least = Infinity;
    const at = (n: string, out: THREE.Vector3) => {
      const b = this.model.getObjectByName(n);
      if (b) out.setFromMatrixPosition(b.matrixWorld);
      return b;
    };
    const test = (from: string, to: string, r: number, cut: Cut | null) => {
      const b = at(from, _seg.start);
      if (!b || !at(to, _seg.end)) return;
      _seg.closestPointToPoint(p, true, _c);
      const d = _c.distanceTo(p) - r;
      if (d < least) {
        least = d;
        best = { bone: b, cut };
      }
    };
    test("spine_01", "neck_01", 0.17, null);
    test("neck_01", "head", 0.06, "head");
    for (const s of ["l", "r"] as const) {
      if (!this.lost.includes(`arm_${s}`)) {
        test("upperarm_" + s, "lowerarm_" + s, 0.05, `arm_${s}`);
        if (!this.lost.includes(`fore_${s}`))
          test("lowerarm_" + s, "hand_" + s, 0.05, `fore_${s}`);
      }
      test("thigh_" + s, "calf_" + s, 0.08, null);
      if (!this.lost.includes(`shin_${s}`))
        test("calf_" + s, "foot_" + s, 0.06, `shin_${s}`);
    }
    return best;
  }

  /** What a blow takes off, if anything. */
  private whatGives(
    p: THREE.Vector3,
    dir: THREE.Vector3,
    amount: number,
    isHead: boolean,
    fatal: boolean,
    by: "arrow" | "blade",
  ): Cut | null {
    if (!this.tpl.anatomy || !this.sh.ctx.physics || this.distToCam > 70)
      return null;
    const luck = Math.random();
    if (isHead) return fatal && luck < TUNE.gore.head ? "head" : null;
    if (by === "blade") {
      // a slash takes what is in its way: an arm held out, or the neck
      if (fatal && luck < TUNE.gore.bladeHead) return "head";
      const limit = fatal ? TUNE.gore.bladeHead + 0.35 : TUNE.gore.bladeArm;
      if (luck > limit) return null;
      const side = dir.x * Math.cos(this.yaw) - dir.z * Math.sin(this.yaw);
      const order: Cut[] =
        side > 0 ? ["fore_r", "fore_l"] : ["fore_l", "fore_r"];
      return (
        order.find(
          (c) =>
            !this.lost.includes(c) &&
            !this.lost.includes(c.replace("fore", "arm") as Cut),
        ) ?? null
      );
    }
    let { cut } = this.limbAt(p);
    if (cut === "head") cut = fatal ? cut : null;
    // the sleeve of an arm that already ends at the elbow stays on
    if (
      cut?.startsWith("arm") &&
      this.lost.includes(cut.replace("arm", "fore") as Cut)
    )
      cut = null;
    if (cut)
      return luck < (fatal ? TUNE.gore.limbDead : TUNE.gore.limb) &&
        amount >= TUNE.gore.minBlow
        ? cut
        : null;
    if (!fatal) return null;
    // high in the chest: the neck goes with it
    this.headPosition(_c);
    return _c.y - p.y < 0.42 && p.y < _c.y && luck < TUNE.gore.chestHead
      ? "head"
      : null;
  }

  /** Take a part off: it flies, bleeds and lies there; the rest shows a raw end. */
  private sever(cut: Cut, dir: THREE.Vector3, force: number): void {
    const { anatomy } = this.tpl;
    const { ctx, fx, remains } = this.sh;
    const spec = CUTS[cut];
    const bone = this.model.getObjectByName(spec.bone);
    const tip = this.model.getObjectByName(spec.tip);
    const stump = this.model.getObjectByName(spec.stump);
    if (!anatomy || !ctx.physics || !this.wound || !bone || !tip || !stump)
      return;
    this.root.updateMatrixWorld(true);
    const joint = new THREE.Vector3().setFromMatrixPosition(bone.matrixWorld);
    const a = joint.clone();
    const b = new THREE.Vector3();
    if (cut === "head") {
      // from the root of the neck to the crown
      this.headPosition(b);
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
      if (g)
        shapes.push({
          geometry: petrify(g, m, mid),
          material: m.material as THREE.Material,
        });
    }
    shapes.push({
      geometry: petrify(part.wound, this.wound, mid),
      material: this.wound.material as THREE.Material,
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
      this.vx * 0.5 + (dir.x / l) * sp + (r() - 0.5) * 1.4,
      (cut === "head" ? 2.1 + r() * 1.7 : 1 + r() * 1.4) * force,
      this.vz * 0.5 + (dir.z / l) * sp + (r() - 0.5) * 1.4,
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
    this.wound.geometry = shell.wound;
    this.wound.visible = true;
    // arrows go along, and nothing can be hit there any more
    const stuck: THREE.Object3D[] = [];
    bone.traverse((o) => {
      if ((o as THREE.Bone).isBone)
        for (const c of o.children)
          if (!(c as THREE.Bone).isBone && !this.allHitMeshes.includes(c))
            stuck.push(c);
    });
    for (const o of stuck) {
      husk.root.attach(o);
      o.userData.rests = husk;
    }
    this.hitMeshes = this.hitMeshes.filter((m) => {
      let o: THREE.Object3D | null = m;
      while (o && o !== bone) o = o.parent;
      return !o;
    });

    fx.stopLeaks(bone);
    fx.burst(joint, dir, 60, 1.25);
    fx.burst(joint, out, 40, 0.9);
    const head = cut === "head";
    fx.leak(stump, joint, out, head ? 4.5 : 6, head ? 1 : 0.55);
    fx.leak(husk.root, joint, out.negate(), 3, 0.35);
    sfx.sever(0.9 / (1 + this.distToCam * 0.07), joint);
  }

  /** All of a piece again, for the next one that uses this body. */
  private mend(): void {
    if (!this.lost.length) return;
    this.lost = [];
    this.hitMeshes = this.allHitMeshes;
    for (const [m, g] of this.whole) m.geometry = g;
    if (this.wound) this.wound.visible = false;
  }

  /** A leg is gone: it comes on over the ground. */
  private dropDown(): void {
    this.hitCd = 0.6;
    if (this.kind === "crawler") return;
    this.kind = "crawler";
    this.cfg = ZOMBIE_KINDS.crawler;
    this.health = Math.min(this.health, this.cfg.health * 0.7);
    this.state = S.Hit;
    this.stateT = -0.5;
    this.setAnim("crawl", 0.4, 0.5);
  }

  ignite(): void {
    if (this.inWater || !this.active) return;
    if (this.fireT <= 0) this.kindle(TUNE.fire.time + 2.5);
    this.fireT = TUNE.fire.time;
  }

  /** Flames on chest, back and an arm for `seconds`. */
  private kindle(seconds: number): void {
    for (const [name, size] of [
      ["spine_03", 0.95],
      ["spine_01", 0.75],
      ["lowerarm_l", 0.5],
    ] as const) {
      const bone = this.model.getObjectByName(name) ?? this.headBone;
      bone.getWorldPosition(_v);
      this.fires.push({ flame: flames.light(_v, size, seconds), bone });
    }
  }

  private burnOn(dt: number): void {
    for (let i = this.fires.length - 1; i >= 0; i--) {
      const f = this.fires[i]!;
      if (f.flame.left <= 0 || this.inWater) {
        f.flame.left = 0;
        this.fires.splice(i, 1);
      } else f.bone.getWorldPosition(f.flame.at);
    }
    if (this.fireT <= 0 || !this.alive) return;
    this.fireT -= dt;
    if (this.inWater) {
      this.fireT = 0;
      return;
    }
    const p = this.root.position;
    this.smokeT -= dt;
    if (this.smokeT <= 0) {
      this.smokeT = 0.12;
      this.sh.fx.smoke(p.x, p.y + 1.5, p.z);
    }
    if (Math.random() < TUNE.fire.spread * dt)
      for (const o of this.sh.zombies)
        if (
          o !== this &&
          o.alive &&
          o.fireT <= 0 &&
          o.root.position.distanceTo(p) < TUNE.fire.reach
        ) {
          o.ignite();
          break;
        }
    this.health -= TUNE.fire.damage * dt;
    if (this.health <= 0) {
      this.charred = true;
      this.die(false, null, false);
    }
  }

  private die(
    headshot: boolean,
    dir: THREE.Vector3 | null,
    silent: boolean,
    point: THREE.Vector3 | null = null,
    amount = 0,
  ): void {
    if (!this.alive) return;
    const sh = this.sh;
    this.alive = false;
    sh.ctx.damageables.delete(this);
    this.state = S.Dead;
    this.stateT = 0;
    this.corpseT = 0;
    this.burning = false;
    if (dir) {
      const len = Math.hypot(dir.x, dir.z) || 1;
      this.kbx += (dir.x / len) * 1.4;
      this.kbz += (dir.z / len) * 1.4;
    }
    if (this.goLimp(headshot, dir, point, amount)) {
      const p = this.root.position;
      sh.audio.death(p.x, p.y + 1, p.z);
      if (!silent)
        sh.ctx.events.emit("zombie-killed", {
          position: p.clone(),
          headshot,
          kind: this.kind,
        });
      return;
    }
    let key: ClipKey =
      this.kind === "crawler"
        ? "crawlDeath"
        : Math.random() < 0.5
          ? "death1"
          : "death2";
    if (!this.tpl.clips[key]) key = "death1";
    if (this.kind === "crawler" && !this.tpl.clips.crawlDeath) {
      // no dedicated clip: freeze mid-crawl
      this.setAnim("crawl", 0.0, 0.2);
    } else this.setAnim(key, 0.95 + Math.random() * 0.2, 0.1, true);
    const p = this.root.position;
    sh.audio.death(p.x, p.y + 1, p.z);
    if (!silent) {
      sh.ctx.events.emit("zombie-killed", {
        position: p.clone(),
        headshot,
        kind: this.kind,
      });
    }
  }

  /** Hand the body over to the physics. False if there is no ragdoll for it. */
  private goLimp(
    headshot: boolean,
    dir: THREE.Vector3 | null,
    point: THREE.Vector3 | null,
    amount: number,
  ): boolean {
    const phys = this.sh.ctx.physics;
    if (!phys || !this.tpl.ragdoll || this.distToCam > 70) return false;
    this.unflinch();
    this.root.updateMatrixWorld(true);
    // stopping the mixer resets the bones: keep the pose of this very moment
    const pose: { o: THREE.Object3D; p: THREE.Vector3; q: THREE.Quaternion }[] =
      [];
    this.model.traverse((o) => {
      if ((o as THREE.Bone).isBone)
        pose.push({ o, p: o.position.clone(), q: o.quaternion.clone() });
    });
    this.mixer.stopAllAction();
    this.actions = {};
    this.cur = null;
    this.curAction = null;
    this.rest = pose.map(({ o }) => ({
      o,
      p: o.position.clone(),
      q: o.quaternion.clone(),
    }));
    for (const b of pose) {
      b.o.position.copy(b.p);
      b.o.quaternion.copy(b.q);
    }
    this.root.updateMatrixWorld(true);
    const doll = phys.ragdoll(this.tpl.ragdoll, this.root.scale.x);
    // an arrow is light, but this is what a hit should feel like: most of it
    // carries the whole body along, the rest jerks the part that was struck
    const beheaded = this.lost.includes("head");
    // the head took the blow with it: the rest stands a moment, then folds up
    const j = !dir
      ? 0
      : beheaded
        ? 16
        : headshot
          ? 55
          : Math.min(66, 34 + amount * 0.3);
    const carry = (0.75 * j) / 75;
    doll.start(
      this.root,
      {
        x: this.vx * 0.5 + this.kbx * 0.4,
        y: 0,
        z: this.vz * 0.5 + this.kbz * 0.4,
      },
      dir ? { x: dir.x * carry, y: 0, z: dir.z * carry } : { x: 0, y: 0, z: 0 },
      new Set(this.lost.flatMap((c) => CUTS[c].parts)),
    );
    if (dir && point && !beheaded) {
      const k = headshot ? 9 : j * 0.25;
      doll.hit(point, { x: dir.x * k, y: dir.y * k, z: dir.z * k });
    }
    this.doll = doll;
    return true;
  }

  private dropDoll(): void {
    this.doll?.dispose();
    this.doll = null;
    for (const r of this.rest) {
      r.o.position.copy(r.p);
      r.o.quaternion.copy(r.q);
    }
    this.rest = [];
  }

  /** The body is still falling or rolling. */
  get tumbling(): boolean {
    return !!this.doll && !this.doll.asleep;
  }

  /** Dawn: stumble about, then burn at `delay` seconds from now. */
  startDawn(delay: number): void {
    if (!this.alive || this.dawn) return;
    this.dawn = true;
    this.aggro = false;
    this.prey = null;
    this.burnAt = this.sh.now + delay;
    if (
      this.state === S.Chase ||
      this.state === S.Attack ||
      this.state === S.Feed
    ) {
      this.state = S.Wander;
      this.stateT = 0;
    }
    this.sh.pickGoal(this.goal);
  }

  /* ------------------------------------------------------------ animation */

  private setAnim(
    key: ClipKey,
    ts: number,
    fade = LOCOMOTION_FADE,
    once = false,
  ): void {
    let clip = this.tpl.clips[key];
    if (!clip) {
      const fb: ClipKey = key === "crawl" ? "walk" : "idle";
      clip = this.tpl.clips[fb];
      key = fb;
    }
    if (!clip) return;
    if (this.cur === key && !once) {
      if (this.curAction) this.curAction.timeScale = ts;
      return;
    }
    let a = this.actions[key];
    if (!a) a = this.actions[key] = this.mixer.clipAction(clip);
    const prev = this.curAction;
    a.enabled = true;
    a.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
    a.clampWhenFinished = once;
    a.reset();
    a.timeScale = ts;
    a.setEffectiveWeight(1);
    if (prev && prev !== a) a.crossFadeFrom(prev, fade, false);
    else a.fadeIn(fade);
    a.play();
    this.cur = key;
    this.curAction = a;
  }

  /* ------------------------------------------------------------------- AI */

  private makeAggro(spotted: boolean): void {
    const sh = this.sh;
    if (this.dawn) return;
    this.lastSeen = sh.now;
    if (this.aggro) {
      return;
    }
    this.aggro = true;
    const p = this.root.position;
    if (
      spotted &&
      !this.hasScreamed &&
      Math.random() < TUNE.screamChance[this.kind]! &&
      sh.now - sh.lastScream > 1.6 &&
      (this.state === S.Wander || this.state === S.Idle)
    ) {
      this.hasScreamed = true;
      sh.lastScream = sh.now;
      this.state = S.Scream;
      this.stateT = 0;
      this.setAnim("scream", 1, 0.2, true);
      sh.audio.scream(p.x, p.y + 1.5, p.z, this.kind);
      sh.alertNear(p.x, p.z, TUNE.alertRadius, this);
    } else if (
      this.state === S.Wander ||
      this.state === S.Idle ||
      this.state === S.Feed
    ) {
      this.state = S.Chase;
      this.stateT = 0;
      if (spotted) sh.alertNear(p.x, p.z, TUNE.alertRadius * 0.6, this);
    }
  }

  /** Go for a villager or a door until it is gone, or the player gets in the way. */
  hunt(prey: Prey): void {
    if (!this.alive || this.dawn || this.state === S.Dead) return;
    this.prey = prey;
    this.place.copy(prey.position);
    if (prey.out) {
      // shoulder to shoulder along the wall, the late ones behind
      const s = this.lane * 0.95;
      const b = Math.abs(this.lane) * 0.25 + Math.random() * 0.35;
      this.place.x += prey.out.z * s + prey.out.x * b;
      this.place.z += -prey.out.x * s + prey.out.z * b;
    }
    this.aggro = true;
    this.lastSeen = this.sh.now;
    if (this.state === S.Wander || this.state === S.Idle) {
      this.state = S.Chase;
      this.stateT = 0;
    }
  }

  /** The prey is gone: look for the next one, else roam. */
  private letGo(): void {
    this.prey = null;
    this.aggro = false;
    if (this.state === S.Chase) {
      this.state = S.Wander;
      this.stateT = 0;
      this.sh.pickGoal(this.goal);
    }
  }

  private get quarry(): THREE.Vector3 {
    const { prey } = this;
    if (!prey) return this.sh.ctx.player.position;
    return prey.isDoor ? this.place : prey.position;
  }
  /** Its own spot in the crowd at a door. */
  private place = new THREE.Vector3();

  /** Called by neighbours' screams. */
  hearAlert(): void {
    if (!this.alive || this.dawn || this.aggro || this.state === S.Dead) return;
    if (Math.random() > TUNE.alertChance) return;
    this.aggro = true;
    this.lastSeen = this.sh.now;
    if (this.state === S.Wander || this.state === S.Idle) {
      this.state = S.Chase;
      this.stateT = 0;
    }
  }

  private freeAt(x: number, z: number): boolean {
    return this.sh.ctx.collision.isFree(x, z, TUNE.bodyRadius);
  }

  /** Head for the quarry: straight when the way is clear, else along the flow field. */
  private pursue(): void {
    const nav = this.sh.nav;
    const p = this.root.position;
    const P = this.quarry;
    const d = Math.hypot(P.x - p.x, P.z - p.z);
    this.direct = d < 60 && nav.clear(p.x, p.z, P.x, P.z);
    let tx = P.x;
    let tz = P.z;
    let lane = this.lane;
    if (this.direct) lane *= Math.max(0, Math.min(1.5, (d - 3) / 6));
    else if (nav.waypoint(p.x, p.z, _way, this.prey?.field)) {
      tx = _way.x;
      tz = _way.z;
    } else {
      this.steer(P.x, P.z); // off the field: old behaviour
      return;
    }
    const len = Math.hypot(tx - p.x, tz - p.z);
    if (len > 1.5 && lane !== 0) {
      const ox = tx - ((tz - p.z) / len) * lane;
      const oz = tz + ((tx - p.x) / len) * lane;
      if (nav.clear(p.x, p.z, ox, oz)) {
        tx = ox;
        tz = oz;
      }
    }
    this.steer(tx, tz, 0.7);
  }

  /** Whisker steering around static obstacles; stores the result in dx/dz. */
  private steer(tx: number, tz: number, reach = 0): void {
    const p = this.root.position;
    let ddx = tx - p.x;
    let ddz = tz - p.z;
    const len = Math.hypot(ddx, ddz);
    if (len < 1e-4) return;
    ddx /= len;
    ddz /= len;
    const now = this.sh.now;
    const probe = Math.min(len, reach || (this.kind === "runner" ? 2.0 : 1.3));
    if (now < this.sidestepUntil) {
      const a = (Math.PI / 2) * this.sidestepSign;
      const c = Math.cos(a);
      const s = Math.sin(a);
      const nx = ddx * c - ddz * s;
      const nz = ddx * s + ddz * c;
      ddx = nx;
      ddz = nz;
    } else if (!this.freeAt(p.x + ddx * probe, p.z + ddz * probe)) {
      const pref = this.avoidSign || (Math.random() < 0.5 ? 1 : -1);
      let found = false;
      for (const k of [0.55, 1.0, 1.5, 2.2]) {
        for (const sg of [pref, -pref]) {
          const a = k * sg;
          const c = Math.cos(a);
          const s = Math.sin(a);
          const nx = ddx * c - ddz * s;
          const nz = ddx * s + ddz * c;
          if (this.freeAt(p.x + nx * probe, p.z + nz * probe)) {
            ddx = nx;
            ddz = nz;
            this.avoidSign = sg;
            this.avoidUntil = now + 1.2;
            found = true;
            break;
          }
        }
        if (found) break;
      }
    } else if (now > this.avoidUntil) this.avoidSign = 0;
    this.dx = ddx;
    this.dz = ddz;
  }

  private think(): void {
    const sh = this.sh;
    const ctx = sh.ctx;
    const p = this.root.position;
    const P = ctx.player.position;
    const now = sh.now;
    const toX = P.x - p.x;
    const toZ = P.z - p.z;
    const d = Math.hypot(toX, toZ);
    const water = ctx.terrain.waterAt(p.x, p.z);
    this.inWater = water !== null;

    // ---- perception
    if (this.state === S.Dead) return;
    if (this.prey && !this.prey.valid) this.letGo();
    if (!ctx.player.alive) {
      this.aggro = false;
      this.prey = null;
      if (
        this.state !== S.Attack &&
        this.state !== S.Hit &&
        this.state !== S.Scream
      ) {
        this.state = S.Feed;
      }
    } else if (this.state === S.Feed) {
      this.state = S.Wander;
    }
    if (ctx.player.alive && !this.dawn && !this.burning) {
      let notice = false;
      let spotted = false;
      if (d < Math.max(TUNE.closeSenseRange, sh.noiseRadius)) notice = true;
      const sight = sh.sightRange * (this.kind === "crawler" ? 0.75 : 1);
      if (!notice && d < sight) {
        const fx = Math.sin(this.yaw);
        const fz = Math.cos(this.yaw);
        const dot = (toX * fx + toZ * fz) / (d || 1);
        if (dot > TUNE.sightConeCos && sh.los(p.x, p.z, P.x, P.z)) {
          notice = true;
          spotted = true;
        }
      }
      if (this.prey) {
        // busy with someone else: only a player close by, or in plain sight, is better
        if (
          notice &&
          (d < TUNE.preyDropRange || (spotted && Math.random() < 0.012))
        ) {
          this.prey = null;
          this.lastSeen = now;
        }
      } else if (notice) {
        if (!spotted && d < sight && sh.los(p.x, p.z, P.x, P.z)) spotted = true;
        if (!this.aggro) this.makeAggro(spotted || d < 6);
        else this.lastSeen = now;
      } else if (this.aggro) {
        if (
          d > TUNE.loseRange ||
          (now - this.lastSeen > TUNE.loseTime && d > 30)
        ) {
          this.aggro = false;
          if (this.state === S.Chase) {
            this.state = S.Wander;
            this.stateT = 0;
            this.goal.x = P.x + (Math.random() - 0.5) * 20;
            this.goal.z = P.z + (Math.random() - 0.5) * 20;
          }
        }
      }
    }

    if (!this.aggro && !this.dawn && !this.burning && ctx.player.alive) {
      const next = ctx.villagers?.preyNear(p.x, p.z);
      if (next) this.hunt(next);
    }

    // ---- goals / steering
    const Q = this.quarry;
    const qd = Math.hypot(Q.x - p.x, Q.z - p.z);
    switch (this.state) {
      case S.Chase:
        this.pursue();
        break;
      case S.Wander: {
        const gx = this.goal.x - p.x;
        const gz = this.goal.z - p.z;
        const gd = Math.hypot(gx, gz);
        if (this.stateT < 0.5 || gd < this.goalBest - 1) {
          this.goalBest = gd;
          this.goalBestAt = now;
        } else if (now - this.goalBestAt > 6) {
          // no progress (something big in the way): go somewhere else
          sh.pickGoal(this.goal);
          this.goalBest = Infinity;
          this.goalBestAt = now;
        }
        if (gd < 3) {
          this.state = S.Idle;
          this.stateT = 0;
          this.idleT = 1.5 + Math.random() * 4.5;
        } else this.steer(this.goal.x, this.goal.z);
        break;
      }
      case S.Idle:
        if (this.stateT > this.idleT) {
          sh.pickGoal(this.goal);
          this.state = S.Wander;
          this.stateT = 0;
        }
        break;
      case S.Feed:
        if (d > 1.1) this.pursue();
        break;
    }

    // ---- stuck recovery
    if (now - this.lastCheck > 0.7) {
      const mx = p.x - this.lastX;
      const mz = p.z - this.lastZ;
      const moved = Math.hypot(mx, mz);
      const wanted = this.currentSpeed() * 0.7;
      const arrived = this.state !== S.Wander && qd < 2;
      if (
        wanted > 0.3 &&
        moved < wanted * 0.3 &&
        this.state !== S.Attack &&
        !arrived
      ) {
        this.stuck++;
        // last resort while chasing: the field gets a second chance first
        if (this.state === S.Wander || this.stuck > 1) {
          this.sidestepSign = Math.random() < 0.5 ? 1 : -1;
          this.sidestepUntil = now + 0.5 + Math.random() * 0.5;
        }
        if (this.stuck > 3 && this.state === S.Wander) {
          sh.pickGoal(this.goal);
          this.stuck = 0;
        }
      } else if (moved > wanted * 0.6) this.stuck = 0;
      this.lastX = p.x;
      this.lastZ = p.z;
      this.lastCheck = now;
    }
  }

  private currentSpeed(): number {
    const c = this.cfg;
    switch (this.state) {
      case S.Chase:
        return c.chaseSpeed;
      case S.Wander:
        if (this.dawn) return c.speed * 0.6;
        // march in faster while still out in the forest
        {
          const p = this.root.position;
          return p.x * p.x + p.z * p.z > 3600 ? c.speed * 1.5 : c.speed;
        }
      case S.Feed:
        return c.speed;
      default:
        return 0;
    }
  }

  /* --------------------------------------------------------------- update */

  update(dt: number): void {
    const sh = this.sh;
    const ctx = sh.ctx;
    const p = this.root.position;
    this.stateT += dt;
    if (this.hitCd > 0) this.hitCd -= dt;
    if (this.fires.length || this.fireT > 0) this.burnOn(dt);
    if (this.attackCd > 0) this.attackCd -= dt;

    if (this.state === S.Dead) {
      this.updateCorpse(dt);
      return;
    }

    // dawn burning
    if (this.dawn && !this.burning && sh.now >= this.burnAt) {
      this.burning = true;
      this.burnT = 0;
      if (this.distToCam < 60) this.kindle(TUNE.burnDuration + 3);
    }
    if (this.burning) {
      this.burnT += dt;
      this.smokeT -= dt;
      if (this.smokeT <= 0) {
        this.smokeT = 0.06;
        sh.fx.smoke(p.x, p.y + 0.9 + Math.random() * 0.8, p.z);
      }
      if (this.burnT > TUNE.burnDuration) {
        this.charred = true;
        this.die(false, null, true);
        return;
      }
    }

    // thinking (staggered)
    this.thinkT -= dt;
    if (this.thinkT <= 0) {
      this.thinkT = (this.distToCam < 40 ? 0.18 : 0.32) + Math.random() * 0.1;
      this.think();
      if (this.state === S.Dead) return;
    }

    if (this.inWater && this.distToCam < 45) {
      this.wadeT -= dt * Math.hypot(this.vx, this.vz);
      if (this.wadeT <= 0) {
        this.wadeT = 0.5;
        impact.ring(p.x, p.z, 0.5);
      }
    }

    // groans
    this.groanT -= dt;
    if (this.groanT <= 0) {
      const chasing = this.state === S.Chase || this.state === S.Attack;
      this.groanT = (chasing ? 2.2 : 6) + Math.random() * (chasing ? 3.5 : 9);
      if (this.distToCam < 70)
        sh.audio.groan(p.x, p.y + 1.5, p.z, this.kind, chasing);
    }

    const P = ctx.player.position;
    const Q = this.quarry;
    let toX = Q.x - p.x;
    let toZ = Q.z - p.z;
    const d = Math.hypot(toX, toZ) || 1e-3;
    const wall = this.prey?.out;
    if (wall && d < 1.7) {
      // in the crowd at a door: face the door, not the spot on the ground
      toX = -wall.x * d;
      toZ = -wall.z * d;
    }
    const inPlace =
      !wall ||
      d < 0.5 ||
      (d < 1.7 && this.vx * this.vx + this.vz * this.vz < 0.06);

    // ---- state behaviour
    let want = 0;
    let faceX = 0;
    let faceZ = 0;
    let facePlayer = false;
    switch (this.state) {
      case S.Chase: {
        want = this.cfg.chaseSpeed;
        if (this.prey?.isDoor && d > 12) want = Math.min(want, TUNE.raidPace);
        facePlayer = d < 4 && this.direct;
        if (
          this.direct &&
          !wall &&
          d < 5 &&
          sh.now > this.avoidUntil &&
          sh.now > this.sidestepUntil
        ) {
          this.dx = toX / d;
          this.dz = toZ / d;
        }
        if (d <= (wall ? 0.35 : this.cfg.attackRange * 0.85)) want = 0;
        if (
          ctx.player.alive &&
          this.attackCd <= 0 &&
          inPlace &&
          d <= (wall ? 1.7 : this.cfg.attackRange) &&
          (toX * Math.sin(this.yaw) + toZ * Math.cos(this.yaw)) / d > 0.75
        ) {
          this.beginAttack();
        }
        break;
      }
      case S.Attack: {
        this.attackT += dt;
        facePlayer = this.attackT < this.attackHitAt;
        if (!this.attackDone && this.attackT >= this.attackHitAt) {
          this.attackDone = true;
          this.strike(d, toX, toZ);
        }
        if (this.attackT >= this.attackTotal) {
          this.state = this.aggro ? S.Chase : S.Wander;
          this.stateT = 0;
        }
        break;
      }
      case S.Hit:
        if (this.stateT > 0.45) {
          this.state = this.aggro ? S.Chase : S.Wander;
          this.stateT = 0;
        }
        break;
      case S.Scream:
        facePlayer = true;
        if (this.stateT > 1.35) {
          this.state = S.Chase;
          this.stateT = 0;
        }
        break;
      case S.Wander:
        want = this.currentSpeed();
        break;
      case S.Feed:
        want = d > 1.2 ? this.cfg.speed : 0;
        facePlayer = d < 3;
        break;
      case S.Idle:
        break;
    }
    if (this.inWater) want *= 0.55;
    if (this.burning) want *= 0.5;
    want *= this.speedJitter * (1 + TUNE.lateHaste * (ctx.time?.horror ?? 0));

    // ---- velocity
    let tvx = 0;
    let tvz = 0;
    const atDoor = want <= 0.01 && !!this.prey?.isDoor;
    if (want > 0.01 || atDoor) {
      _side.x = this.dx;
      _side.z = this.dz;
      sh.ctx.crowd.steer(this.solid, _side); // round the cattle
      const wl = Math.max(1, Math.hypot(_side.x, _side.z));
      tvx = (_side.x / wl) * want;
      tvz = (_side.z / wl) * want;
      // separation
      const zs = sh.zombies;
      for (let i = 0; i < zs.length; i++) {
        const o = zs[i]!;
        if (o === this || !o.alive) continue;
        const ox = p.x - o.root.position.x;
        const oz = p.z - o.root.position.z;
        const dd = ox * ox + oz * oz;
        if (dd < 0.81 && dd > 1e-6) {
          const inv = (0.9 - Math.sqrt(dd)) / 0.9;
          const k = (inv * 2.2) / Math.sqrt(dd);
          tvx += ox * k;
          tvz += oz * k;
        }
      }
    }
    const acc = Math.min(1, TUNE.accel[this.kind]! * dt);
    this.vx += (tvx - this.vx) * acc;
    this.vz += (tvz - this.vz) * acc;
    // knockback decays
    const kd = Math.exp(-6 * dt);
    this.kbx *= kd;
    this.kbz *= kd;
    p.x += (this.vx + this.kbx) * dt;
    p.z += (this.vz + this.kbz) * dt;
    if (this.inWater) {
      // the current pulls at the legs, and carries off whoever crawls
      const deep = (ctx.terrain.waterAt(p.x, p.z) ?? p.y) - p.y;
      const pull = Math.min(1, deep / (this.kind === "crawler" ? 0.5 : 1.8));
      currentAt(p.x, p.z, this.drift);
      p.x += this.drift.x * pull * 0.8 * dt;
      p.z += this.drift.z * pull * 0.8 * dt;
    }
    // never stand inside the player: keep them at arm's length, in view
    if (ctx.player.alive) {
      const px = p.x - P.x;
      const pz = p.z - P.z;
      const pd = Math.hypot(px, pz);
      const gap =
        this.kind === "crawler" ? TUNE.playerGapCrawler : TUNE.playerGap;
      if (pd < gap && pd > 1e-4) {
        const k = ((gap - pd) / pd) * Math.min(1, dt * 12);
        p.x += px * k;
        p.z += pz * k;
      }
    }
    if (this.distToCam < 60)
      ctx.physics?.shove(
        p,
        p.y,
        this.vx,
        this.vz,
        this.kind === "crawler" ? MOVER_LOW : MOVER,
      );
    ctx.collision.resolve(p, TUNE.bodyRadius);
    p.y = ctx.terrain.heightAt(p.x, p.z);

    // ---- facing
    let desiredYaw = this.yaw;
    if (facePlayer) desiredYaw = Math.atan2(toX, toZ);
    else if (Math.hypot(this.vx, this.vz) > 0.15)
      desiredYaw = Math.atan2(this.vx, this.vz);
    else if (faceX !== 0 || faceZ !== 0) desiredYaw = Math.atan2(faceX, faceZ);
    const maxTurn = TUNE.turnRate[this.kind]! * dt;
    this.yaw += Math.max(
      -maxTurn,
      Math.min(maxTurn, angDiff(this.yaw, desiredYaw)),
    );
    this.root.rotation.y = this.yaw;

    // ---- animation selection
    this.pickAnim(want);
    this.unflinch();
    this.mixer.update(dt);
    this.flinch(dt);
  }

  /** Lean the spine with the last hit, on top of the animation. */
  private flinch(dt: number): void {
    const { fx, fz, fvx, fvz } = this;
    if (Math.abs(fx) + Math.abs(fz) + Math.abs(fvx) + Math.abs(fvz) < 0.02)
      return;
    const h = Math.min(dt, 0.033);
    this.fvx += (-140 * fx - 15 * fvx) * h;
    this.fvz += (-140 * fz - 15 * fvz) * h;
    this.fx += this.fvx * h;
    this.fz += this.fvz * h;
    const ang = Math.min(0.9, Math.hypot(this.fx, this.fz));
    if (ang < 1e-3) return;
    this.flinching = true;
    for (const f of this.flinchBones) {
      f.base.copy(f.bone.quaternion);
      f.bone.parent!.getWorldQuaternion(_pq).invert();
      _axis.set(this.fx, 0, this.fz).normalize().applyQuaternion(_pq);
      _fq.setFromAxisAngle(_axis, ang * f.share);
      f.bone.quaternion.premultiply(_fq);
    }
  }

  private unflinch(): void {
    if (!this.flinching) return;
    this.flinching = false;
    for (const f of this.flinchBones) f.bone.quaternion.copy(f.base);
  }

  private beginAttack(): void {
    const t = TUNE.attack[this.kind]!;
    this.state = S.Attack;
    this.stateT = 0;
    this.attackT = 0;
    this.attackDone = false;
    this.lunged = false;
    let key: ClipKey = this.kind === "crawler" ? "crawl" : "attack1";
    if (
      this.kind === "walker" &&
      Math.random() < 0.35 &&
      this.tpl.clips.attack2
    )
      key = "attack2";
    let ts = t.ts;
    let clipDur = this.tpl.clips[key]?.duration ?? 0.8;
    if (this.kind === "crawler") {
      ts = 2.6;
      clipDur = 0.9 / ts;
      this.setAnim("crawl", ts, 0.1);
      this.attackTotal = 1.0;
      this.attackHitAt = 0.55;
    } else {
      if (key === "attack2") ts = 0.9;
      this.setAnim(key, ts, 0.12, true);
      this.attackTotal = clipDur / ts;
      this.attackHitAt = this.attackTotal * t.hit;
    }
    this.attackCd = this.cfg.attackCooldown;
    const p = this.root.position;
    this.sh.audio.attack(p.x, p.y + 1.5, p.z);
  }

  private strike(d: number, toX: number, toZ: number): void {
    const ctx = this.sh.ctx;
    if (!ctx.player.alive) return;
    if (this.kind === "crawler" && !this.lunged) {
      this.lunged = true;
      this.kbx += (toX / d) * 2.4;
      this.kbz += (toZ / d) * 2.4;
    }
    const range = this.prey?.out ? 2 : this.cfg.attackRange * 1.15 + 0.25;
    const dot = (toX * Math.sin(this.yaw) + toZ * Math.cos(this.yaw)) / d;
    if (d <= range && dot > 0.2) {
      if (this.prey) {
        this.prey.hurt(this.cfg.damage * this.grip, this.root.position);
        return;
      }
      ctx.player.damage(this.cfg.damage * this.grip, this.root.position);
    }
  }

  /** Fewer arms, weaker blows. */
  private get grip(): number {
    const arms = this.lost.filter((c) => /^(arm|fore)/.test(c)).length;
    return 1 - 0.3 * Math.min(2, arms);
  }

  private pickAnim(want: number): void {
    const sp = Math.hypot(this.vx, this.vz);
    const ref = TUNE.clipRef;
    switch (this.state) {
      case S.Attack:
      case S.Hit:
        return; // set when entering
      case S.Scream:
        if (this.cur !== "scream" && this.kind === "crawler")
          this.setAnim("crawl", 0.3);
        return;
      default:
    }
    if (this.kind === "crawler") {
      if (sp < 0.12) this.setAnim("crawl", 0.12, 0.3);
      else {
        const key: ClipKey =
          this.state === S.Chase && this.tpl.clips.crawlRun
            ? "crawlRun"
            : "crawl";
        this.setAnim(key, Math.max(0.3, sp / ref.crawl), 0.25);
      }
      return;
    }
    if (this.state === S.Feed && want <= 0.01) {
      this.setAnim(this.tpl.clips.attack2 ? "attack2" : "idle", 0.7, 0.3);
      return;
    }
    if (sp < 0.12 && want <= 0.01) {
      this.setAnim("idle", 0.85 + Math.random() * 0.0, 0.3);
      return;
    }
    if (this.kind === "runner" && sp > 3.0) {
      this.setAnim("run", sp / ref.run, 0.2);
    } else {
      this.setAnim("walk", Math.max(0.35, sp / ref.walk), 0.25);
    }
  }

  private updateCorpse(dt: number): void {
    const p = this.root.position;
    const ter = this.sh.ctx.terrain;
    this.corpseT += dt;
    const { doll } = this;
    if (doll) {
      if (doll.asleep) {
        this.layDown();
        return;
      }
      const thud = doll.thud();
      if (thud > 0)
        sfx.bodyFall(Math.min(1, thud / 4) / (1 + this.distToCam * 0.09), p);
      doll.position(_v);
      p.set(_v.x, ter.heightAt(_v.x, _v.z), _v.z);
      // carried out of the valley by the river
      if (Math.max(Math.abs(p.x), Math.abs(p.z)) > PLAY_HALF + 2) {
        this.release();
        return;
      }
      this.root.updateMatrixWorld(true);
      doll.apply();
      return;
    }
    // no physics for it: slide to a stop, play the fall to its end
    const kd = Math.exp(-5 * dt);
    this.kbx *= kd;
    this.kbz *= kd;
    p.x += this.kbx * dt;
    p.z += this.kbz * dt;
    this.sh.ctx.collision.resolve(p, 0.3);
    p.y = ter.heightAt(p.x, p.z);
    this.mixer.update(dt);
    if (this.corpseT > 3.5) this.layDown();
  }

  /** It has come to rest: leave a plain copy lying there, and free this body for the next one. */
  private layDown(): void {
    const { remains } = this.sh;
    if (this.sh.layable <= 0) return; // next frame
    this.sh.layable--;
    this.root.updateMatrixWorld(true);
    const spots = ["spine_02", "pelvis", "calf_l", "neck_01"].map((n) =>
      (this.model.getObjectByName(n) ?? this.headBone).getWorldPosition(
        new THREE.Vector3(),
      ),
    );
    const mid = spots[1]!.clone();
    // blood gathers under the neck if there is no head on it
    if (this.lost.includes("head")) spots.unshift(spots.pop()!);
    const shapes = [
      ...this.skinned,
      ...(this.lost.length ? [this.wound!] : []),
    ];
    const husk = new Husk(
      shapes.map((m) => ({
        geometry: petrify(m.geometry, m, mid),
        material: m.material as THREE.Material,
      })),
      mid,
      spots.map((s) => s.sub(mid)),
      1.25,
    );
    const stuck: THREE.Object3D[] = [];
    this.model.traverse((o) => {
      if ((o as THREE.Bone).isBone)
        for (const c of o.children)
          if (!(c as THREE.Bone).isBone && !this.allHitMeshes.includes(c))
            stuck.push(c);
    });
    remains.add(husk);
    for (const o of stuck) {
      husk.root.attach(o);
      o.userData.rests = husk;
    }
    if (this.charred) remains.hurry(husk);
    this.release();
  }

  /** Set shadow casting by camera distance (called by the system). */
  setShadows(on: boolean): void {
    for (const m of this.meshes) if (m.castShadow !== on) m.castShadow = on;
    if (this.wound) this.wound.castShadow = on;
  }

  /** Update bone world matrices so hit proxies / head position are exact. */
  syncBones(): void {
    this.root.updateMatrixWorld(true);
  }

  /** Visible in the camera frustum? */
  inFrustum(fr: THREE.Frustum): boolean {
    const p = this.root.position;
    _sph.center.set(p.x, p.y + 0.9, p.z);
    _sph.radius = 1.6;
    return fr.intersectsSphere(_sph);
  }

  get chasing(): boolean {
    return this.state === S.Chase || this.state === S.Attack;
  }

  get corpseAge(): number {
    return this.corpseT;
  }

  get isCorpse(): boolean {
    return this.state === S.Dead;
  }

  /** Position of the chest (smoke, etc.) into _v. */
  debugInfo(): string {
    return `${this.kind}#${this.id} s${this.state} hp${this.health.toFixed(0)}`;
  }
}
