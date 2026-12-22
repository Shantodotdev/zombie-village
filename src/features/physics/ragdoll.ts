import * as THREE from "three";
import type RAPIER from "@dimforge/rapier3d-compat";
import { GROUP } from "./groups";

/**
 * Ragdolls for the MakeHuman game rig (tools/zombies).
 *
 * Every body frame equals the character frame (x = left, y = up, z = forward) while the
 * skeleton is in its bind pose, so all joint axes and colliders are written in that frame.
 */
interface PartSpec {
  /** Bone that carries this body (its head is the joint). */
  bone: string;
  parent: string | null;
  /** kg */
  mass: number;
  /** Friction. Dead feet must slide away, or the body ends up propped on them. */
  grip: number;
}

const PARTS: PartSpec[] = [
  { bone: "pelvis", parent: null, mass: 13, grip: 0.6 },
  { bone: "spine_02", parent: "pelvis", mass: 24, grip: 0.7 },
  { bone: "neck_01", parent: "spine_02", mass: 5, grip: 0.5 },
  { bone: "upperarm_l", parent: "spine_02", mass: 2.2, grip: 0.4 },
  { bone: "lowerarm_l", parent: "upperarm_l", mass: 1.8, grip: 0.35 },
  { bone: "upperarm_r", parent: "spine_02", mass: 2.2, grip: 0.4 },
  { bone: "lowerarm_r", parent: "upperarm_r", mass: 1.8, grip: 0.35 },
  { bone: "thigh_l", parent: "pelvis", mass: 8, grip: 0.3 },
  { bone: "calf_l", parent: "thigh_l", mass: 5, grip: 0.1 },
  { bone: "thigh_r", parent: "pelvis", mass: 8, grip: 0.3 },
  { bone: "calf_r", parent: "thigh_r", mass: 5, grip: 0.1 },
];

/** Ball joints: how far they may bend from the bind pose (rad) before being pushed back. */
const CONE: Record<string, number> = {
  spine_02: 0.42,
  neck_01: 0.7,
  upperarm_l: 1.35,
  upperarm_r: 1.35,
  thigh_l: 0.8,
  thigh_r: 0.8,
};

interface Shape {
  kind: "capsule" | "box" | "ball";
  /** In the character frame, relative to the bone head. */
  at: THREE.Vector3;
  rot: THREE.Quaternion;
  /** capsule: half length, radius; ball: radius; box: half extents. */
  a: number;
  b: number;
  c: number;
}

interface RigPart extends PartSpec {
  index: number;
  parentIndex: number;
  /** World rotation of the bone in the bind pose. */
  bind: THREE.Quaternion;
  /** Bone head minus parent bone head, bind pose. */
  offset: THREE.Vector3;
  shapes: Shape[];
  /** Hinge axis (elbows, knees). */
  hinge: THREE.Vector3 | null;
  cone: number;
}

export interface RagdollRig {
  parts: RigPart[];
}

const UP = new THREE.Vector3(0, 1, 0);

/** Measure a character in its bind pose. Returns null if the skeleton is not the expected one. */
export function buildRagdollRig(source: THREE.Object3D): RagdollRig | null {
  source.updateMatrixWorld(true);
  const at = (n: string): THREE.Vector3 | null =>
    source.getObjectByName(n)?.getWorldPosition(new THREE.Vector3()) ?? null;
  const need = [
    ...PARTS.map((p) => p.bone),
    "head",
    "hand_l",
    "hand_r",
    "foot_l",
    "foot_r",
    "ball_l",
    "ball_r",
  ];
  const P = new Map<string, THREE.Vector3>();
  for (const n of need) {
    const v = at(n);
    if (!v) return null;
    P.set(n, v);
  }
  const g = (n: string) => P.get(n)!;

  const capsule = (
    origin: THREE.Vector3,
    a: THREE.Vector3,
    b: THREE.Vector3,
    r: number,
    extra = 0,
  ): Shape => {
    const d = b.clone().sub(a);
    const len = d.length();
    d.normalize();
    return {
      kind: "capsule",
      at: a
        .clone()
        .addScaledVector(d, (len + extra) / 2)
        .sub(origin),
      rot: new THREE.Quaternion().setFromUnitVectors(UP, d),
      a: Math.max(0.01, (len + extra) / 2 - r * 0.5),
      b: r,
      c: 0,
    };
  };
  const box = (
    origin: THREE.Vector3,
    centre: THREE.Vector3,
    hx: number,
    hy: number,
    hz: number,
  ): Shape => ({
    kind: "box",
    at: centre.clone().sub(origin),
    rot: new THREE.Quaternion(),
    a: hx,
    b: hy,
    c: hz,
  });

  const shapes: Record<string, Shape[]> = {};
  {
    const p = g("pelvis");
    const c = p.clone().lerp(g("spine_02"), 0.25);
    shapes.pelvis = [box(p, c, 0.135, 0.1, 0.085)];
    const s = g("spine_02");
    const n = g("neck_01");
    const m = s.clone().lerp(n, 0.52);
    shapes.spine_02 = [
      box(s, m, 0.145, Math.max(0.08, n.y - s.y) * 0.46, 0.095),
    ];
    const h = g("head");
    shapes.neck_01 = [
      {
        kind: "ball",
        at: h
          .clone()
          .add(new THREE.Vector3(0, 0.085, 0.02))
          .sub(n),
        rot: new THREE.Quaternion(),
        a: 0.1,
        b: 0,
        c: 0,
      },
    ];
  }
  const hinges: Record<string, THREE.Vector3> = {};
  for (const s of ["l", "r"]) {
    const ua = g("upperarm_" + s);
    const la = g("lowerarm_" + s);
    const ha = g("hand_" + s);
    shapes["upperarm_" + s] = [capsule(ua, ua, la, 0.045)];
    shapes["lowerarm_" + s] = [capsule(la, la, ha, 0.036, 0.13)];
    const th = g("thigh_" + s);
    const ca = g("calf_" + s);
    const fo = g("foot_" + s);
    const ba = g("ball_" + s);
    shapes["thigh_" + s] = [capsule(th, th, ca, 0.07)];
    shapes["calf_" + s] = [
      capsule(ca, ca, fo, 0.05),
      capsule(ca, fo, ba, 0.038, 0.05),
    ];
    // positive angle = the natural way to bend
    const arm = la.clone().sub(ua).normalize();
    hinges["lowerarm_" + s] = arm
      .clone()
      .cross(new THREE.Vector3(0, 0, 1))
      .normalize();
    hinges["calf_" + s] = new THREE.Vector3(1, 0, 0);
  }

  const parts: RigPart[] = PARTS.map((spec, index) => {
    const parentIndex = PARTS.findIndex((q) => q.bone === spec.parent);
    const bone = source.getObjectByName(spec.bone)!;
    return {
      ...spec,
      index,
      parentIndex,
      bind: bone.getWorldQuaternion(new THREE.Quaternion()),
      offset: spec.parent
        ? g(spec.bone).clone().sub(g(spec.parent))
        : new THREE.Vector3(),
      shapes: shapes[spec.bone]!,
      hinge: hinges[spec.bone] ?? null,
      cone: CONE[spec.bone] ?? 1,
    };
  });
  return { parts };
}

const _qa = new THREE.Quaternion();
const _qb = new THREE.Quaternion();
const _qc = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();

type Vec = { x: number; y: number; z: number };

/** Rotation vector (axis * angle, shortest way) of a unit quaternion. */
function rotVec(q: THREE.Quaternion, out: THREE.Vector3): THREE.Vector3 {
  const s = q.w < 0 ? -1 : 1;
  const l = Math.hypot(q.x, q.y, q.z);
  if (l < 1e-6) return out.set(0, 0, 0);
  const ang = 2 * Math.atan2(l, q.w * s);
  return out.set(q.x, q.y, q.z).multiplyScalar((s * ang) / l);
}

/** Angular damping of a limp body, and what the tensed body adds at the moment of death. */
const CALM = 1.4;
const STIFF = 5;
/** How long the dying muscles still hold the pose (s). */
const GO_LIMP = 0.55;

export class Ragdoll {
  readonly bodies: RAPIER.RigidBody[] = [];
  asleep = false;
  private bones: THREE.Object3D[] = [];
  /** Relative joint rotations at the moment of death. */
  private pose: THREE.Quaternion[] = [];
  private knees: RAPIER.RevoluteImpulseJoint[] = [];
  private folded = false;
  private age = 0;
  private still = 0;
  private gone = false;

  constructor(
    private R: typeof RAPIER,
    private world: RAPIER.World,
    private rig: RagdollRig,
    private scale: number,
    private onGone: () => void,
  ) {}

  /**
   * Take over a posed character. `root` must have current world matrices.
   * `vel` = common velocity in m/s; `topple` = extra velocity at chest height,
   * less at the feet, so the body goes over instead of sliding.
   */
  start(
    root: THREE.Object3D,
    vel: Vec,
    topple: Vec,
    /** Bones whose bodies are no longer there. */
    lost?: ReadonlySet<string>,
  ): void {
    const { R, world, rig, scale } = this;
    const qs: THREE.Quaternion[] = [];
    for (const p of rig.parts) {
      const bone = root.getObjectByName(p.bone)!;
      this.bones.push(bone);
      bone.getWorldPosition(_v);
      bone.getWorldQuaternion(_qa);
      // the root may be turned and scaled; bind rotations are for an unturned root
      const q = _qa.multiply(_qb.copy(p.bind).invert()).normalize().clone();
      qs.push(q);
      const lift = Math.min(1.6, Math.max(0.1, (_v.y - root.position.y) * 1.1));
      const body = world.createRigidBody(
        R.RigidBodyDesc.dynamic()
          .setTranslation(_v.x, _v.y, _v.z)
          .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
          .setLinvel(vel.x + topple.x * lift, vel.y, vel.z + topple.z * lift)
          .setLinearDamping(0.12)
          .setAngularDamping(CALM + STIFF)
          .setAdditionalSolverIterations(4)
          .setCcdEnabled(p.bone === "neck_01"),
      );
      this.bodies.push(body);
      if (lost?.has(p.bone)) {
        // the joints stay, with next to nothing on them
        const m = 0.25;
        const at = p.shapes[0]!.at;
        const i = 0.004;
        body.setAdditionalMassProperties(
          m,
          { x: at.x * 0.3, y: at.y * 0.3, z: at.z * 0.3 },
          { x: i, y: i, z: i },
          { x: 0, y: 0, z: 0, w: 1 },
          true,
        );
        continue;
      }
      const torso = p.index < 2;
      for (const s of p.shapes) {
        const d =
          s.kind === "capsule"
            ? R.ColliderDesc.capsule(s.a * scale, s.b * scale)
            : s.kind === "ball"
              ? R.ColliderDesc.ball(s.a * scale)
              : R.ColliderDesc.roundCuboid(
                  s.a * scale - 0.03,
                  s.b * scale - 0.03,
                  s.c * scale - 0.03,
                  0.03,
                );
        world.createCollider(
          d
            .setTranslation(s.at.x * scale, s.at.y * scale, s.at.z * scale)
            .setRotation({ x: s.rot.x, y: s.rot.y, z: s.rot.z, w: s.rot.w })
            .setMass(p.mass / p.shapes.length)
            .setFriction(p.grip)
            .setFrictionCombineRule(R.CoefficientCombineRule.Min)
            .setRestitution(0.02)
            .setCollisionGroups(torso ? GROUP.torso : GROUP.limb),
          body,
        );
      }
    }
    rig.parts.forEach((p, i) => {
      if (p.parentIndex < 0) {
        this.pose.push(new THREE.Quaternion());
        return;
      }
      const a = this.bodies[p.parentIndex]!;
      const b = this.bodies[i]!;
      const an = {
        x: p.offset.x * scale,
        y: p.offset.y * scale,
        z: p.offset.z * scale,
      };
      const zero = { x: 0, y: 0, z: 0 };
      if (p.hinge) {
        const j = world.createImpulseJoint(
          R.JointData.revolute(an, zero, p.hinge),
          a,
          b,
          true,
        ) as RAPIER.RevoluteImpulseJoint;
        j.setLimits(0, 2.3);
        j.setContactsEnabled(false);
        // the knees give way: without this a dead leg stands like a stilt
        if (p.bone.startsWith("calf")) {
          j.configureMotorPosition(0.7 + Math.random() * 0.8, 45, 5);
          this.knees.push(j);
        }
      } else {
        const j = world.createImpulseJoint(
          R.JointData.spherical(an, zero),
          a,
          b,
          true,
        );
        j.setContactsEnabled(false);
      }
      this.pose.push(qs[p.parentIndex]!.clone().invert().multiply(qs[i]!));
    });
  }

  /** Impulse (N s) on the body nearest to a world point. */
  hit(point: Vec, impulse: Vec): void {
    let best: RAPIER.RigidBody | null = null;
    let bd = Infinity;
    for (const b of this.bodies) {
      const c = b.worldCom();
      const d = Math.hypot(c.x - point.x, c.y - point.y, c.z - point.z);
      if (d < bd) {
        bd = d;
        best = b;
      }
    }
    if (!best) return;
    // not further off centre than the body itself, or limbs spin like propellers
    const c = best.worldCom();
    const k = bd > 0.12 ? 0.12 / bd : 1;
    best.applyImpulseAtPoint(
      impulse,
      {
        x: c.x + (point.x - c.x) * k,
        y: c.y + (point.y - c.y) * k,
        z: c.z + (point.z - c.z) * k,
      },
      true,
    );
    this.asleep = false;
    this.still = 0;
  }

  /** Soft joint limits, plus muscle tone that fades out after death. Called before each step. */
  muscles(dt: number): void {
    this.age += dt;
    const tone = Math.max(0, 1 - this.age / GO_LIMP);
    // still propped up on stiff legs: fold them
    if (!this.folded && this.age > 0.75) {
      this.folded = true;
      const hip = this.bodies[0]!.translation().y;
      const foot = Math.min(
        this.bodies[8]!.worldCom().y,
        this.bodies[10]!.worldCom().y,
      );
      if (hip - foot > 0.25)
        for (const k of this.knees) k.configureMotorPosition(1.9, 160, 12);
    }
    if (this.knees.length && this.age > 1.7) {
      for (const k of this.knees) k.configureMotorPosition(0.35, 1.5, 2);
      this.knees = [];
    }
    if (this.age < GO_LIMP + 0.1)
      for (const b of this.bodies) b.setAngularDamping(CALM + STIFF * tone);
    this.rig.parts.forEach((p, i) => {
      if (p.parentIndex < 0) return;
      const a = this.bodies[p.parentIndex]!;
      const b = this.bodies[i]!;
      const ra = a.rotation();
      const rb = b.rotation();
      _qa.set(ra.x, ra.y, ra.z, ra.w);
      _qb.set(rb.x, rb.y, rb.z, rb.w);
      const rel = _qc.copy(_qa).invert().multiply(_qb);
      _w.set(0, 0, 0);
      if (!p.hinge) {
        rotVec(rel, _v);
        const ang = _v.length();
        const over = ang - p.cone;
        if (over > 0) _w.addScaledVector(_v, (-Math.min(over, 0.6) * 90) / ang);
      }
      if (tone > 0) {
        // rotation that brings the joint back to the pose at death
        _qb.copy(this.pose[i]!).multiply(rel.invert());
        rotVec(_qb, _v);
        _w.addScaledVector(_v, tone * tone * 22);
      }
      if (_w.lengthSq() < 1e-6) return;
      // heavier parts take more torque; light ones would jitter
      _w.multiplyScalar(dt * Math.min(1, p.mass / 6));
      _w.applyQuaternion(_qa);
      b.applyTorqueImpulse(_w, true);
      a.applyTorqueImpulse(_w.negate(), true);
    });
  }

  /** Falls asleep once it has lain still for a while. */
  settle(dt: number, adrift = false): void {
    if (this.asleep || this.gone) return;
    let fastest = 0;
    for (const b of this.bodies) {
      const v = b.linvel();
      fastest = Math.max(fastest, Math.hypot(v.x, v.y, v.z));
    }
    this.still = fastest < 0.12 ? this.still + dt : 0;
    if (this.still > 0.7 || this.age > (adrift ? 45 : 14)) {
      this.asleep = true;
      for (const b of this.bodies) b.sleep();
    }
  }

  private fall = 0;
  private landed = false;
  /** Speed (m/s) at which the trunk struck the ground, once; otherwise 0. */
  thud(): number {
    if (this.landed || !this.bodies.length) return 0;
    const v = -this.bodies[1]!.linvel().y;
    if (v > this.fall) {
      this.fall = v;
      return 0;
    }
    if (this.fall < 1.2 || v > this.fall * 0.5) return 0;
    this.landed = true;
    return this.fall;
  }

  /** Centre of the hips. */
  position(out: THREE.Vector3): THREE.Vector3 {
    const t = this.bodies[0]!.translation();
    return out.set(t.x, t.y, t.z);
  }

  /** Write the simulated pose into the skeleton. The root's world matrix must be current. */
  apply(): void {
    this.rig.parts.forEach((p, i) => {
      const bone = this.bones[i]!;
      const parent = bone.parent!;
      parent.updateWorldMatrix(true, false);
      const t = this.bodies[i]!.translation();
      const r = this.bodies[i]!.rotation();
      if (p.parentIndex < 0)
        bone.position.copy(parent.worldToLocal(_v.set(t.x, t.y, t.z)));
      _qa.set(r.x, r.y, r.z, r.w).multiply(p.bind);
      parent.getWorldQuaternion(_qb).invert();
      bone.quaternion.copy(_qb.multiply(_qa));
    });
  }

  /** Drop the simulation, keep the pose. */
  freeze(): void {
    this.asleep = true;
    this.dispose();
  }

  dispose(): void {
    if (this.gone) return;
    this.gone = true;
    for (const b of this.bodies) this.world.removeRigidBody(b);
    this.bodies.length = 0;
    this.onGone();
  }
}
