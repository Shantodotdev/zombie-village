import { keepStill, type Still } from "../core/still";
import * as THREE from "three";
import type { TerrainQuery } from "../core/types";
import type { Coat, CowKit, CowUniforms } from "./cowModel";

/**
 * Procedural body of one cow. The brain only moves `root` and sets a few wishes (graze, lie,
 * look); the rig plants the hooves on the ground in world space and steps them, so feet never
 * slide whatever the speed or turn. It then bends legs, neck, tail, ears, jaw and eyelids.
 *
 * All bone maths is done as rotations away from the rest pose, in model axes
 * (x = the cow's left, y up, z forward).
 */

type Ground = Pick<TerrainQuery, "heightAt" | "normalAt">;

const TAU = Math.PI * 2;
/** Shift of the model so that `root` sits at the middle of the body. */
const CENTRE = 0.36;
const SHOULDER_Z = 0.289;
const HIP_Z = -0.989;
const AXLES = SHOULDER_Z - HIP_Z;

const V = THREE.Vector3;
const Q = THREE.Quaternion;
const { clamp, lerp, smoothstep, damp } = THREE.MathUtils;

const q1 = new Q();
const q2 = new Q();
const qHoof = new Q();
const qUp = new Q();
const qLow = new Q();
const qCan = new Q();
const eul = new THREE.Euler();
const v1 = new V();
const v2 = new V();
const root = new V();
const fet = new V();
const hock = new V();
const joint = new V();
const pole = new V();
const dir = new V();
const ex = new V();
const ey = new V();
const ez = new V();
const m1 = new THREE.Matrix4();
const m2 = new THREE.Matrix4();

interface RestBone {
  /** Inverse of the parent's rest rotation, and the own one, in model space. */
  parentInv: THREE.Quaternion;
  rest: THREE.Quaternion;
  pos: THREE.Vector3;
  local: THREE.Vector3;
}

interface Segment {
  len: number;
  /** Rest frame of the limb segment, inverted. */
  inv: THREE.Matrix4;
}

interface LegSpec {
  names: string[]; // root carrier, bones, foot
  front: boolean;
  side: 1 | -1;
  /** Phase at which it lands: walk and trot. */
  walk: number;
  trot: number;
}

const LEGS: LegSpec[] = [
  {
    names: [
      "BackShoulderL",
      "BackLegL",
      "BackUpperLegL",
      "BackLowerLegL",
      "IKBackLegL",
    ],
    front: false,
    side: 1,
    walk: 0,
    trot: 0,
  },
  {
    names: [
      "FrontShoulderL",
      "FrontUpperLegL",
      "FrontLowerLegL",
      "IKFrontLegL",
    ],
    front: true,
    side: 1,
    walk: 0.75,
    trot: 0.5,
  },
  {
    names: [
      "BackShoulderR",
      "BackLegR",
      "BackUpperLegR",
      "BackLowerLegR",
      "IKBackLegR",
    ],
    front: false,
    side: -1,
    walk: 0.5,
    trot: 0.5,
  },
  {
    names: [
      "FrontShoulderR",
      "FrontUpperLegR",
      "FrontLowerLegR",
      "IKFrontLegR",
    ],
    front: true,
    side: -1,
    walk: 0.25,
    trot: 0,
  },
];

interface Leg {
  spec: LegSpec;
  bones: THREE.Object3D[];
  segs: Segment[];
  /** Rest point under the hoof, model space. */
  home: THREE.Vector3;
  /** Planted or flying hoof in the world, and its lift above the ground. */
  x: number;
  z: number;
  yaw: number;
  lift: number;
  swing: boolean;
  s: number; // 0..1 through the swing
  dur: number;
  fromX: number;
  fromZ: number;
  fromYaw: number;
  /** Phase 0..1 of the stride last frame. */
  frac: number;
}

/** Rotation taking the rest frame of a segment to one pointing along `a` with the hinge at right angles to `p`. */
function frame(a: THREE.Vector3, p: THREE.Vector3, out: THREE.Matrix4) {
  ex.crossVectors(p, a).normalize();
  ez.crossVectors(ex, a);
  return out.makeBasis(ex, a, ez);
}

function wrap(a: number) {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

export class CowRig {
  readonly root = new THREE.Group();
  yaw = 0;

  /** Wishes, set by the brain; the rig eases towards them. */
  graze = 0;
  lie = 0;
  /** 0 calm .. 1 head up, ears forward. */
  alert = 0;
  /** World point to look at, used while `lookOn` is true. */
  readonly look = new V();
  lookOn = false;
  chewing = false;
  sleepy = 0;
  /** Gets up (and down) this much faster. */
  hurry = 1;

  readonly uniforms: CowUniforms;
  readonly material: THREE.Material;

  /** How far lying down has got, 0 standing .. 1 down. */
  lying = 0;
  /** Smoothed ground speed (m/s). */
  speed = 0;

  private tilt = new THREE.Group();
  private bones = new Map<string, THREE.Object3D>();
  private rest = new Map<string, RestBone>();
  private legs: Leg[] = [];
  private meshes: THREE.Mesh[] = [];
  private unit = 1; // bone length units per metre
  private armInv = new THREE.Matrix4();
  private armQuatInv = new Q();
  private inv = new THREE.Matrix4();
  private size: number;
  private phase: number;
  private vx = 0;
  private vz = 0;
  private spin = 0;
  private px = 0;
  private pz = 0;
  private pyaw = 0;
  private pitch = 0;
  private roll = 0;
  private hf = 0;
  private hr = 0;
  private headYaw = 0;
  private headPitch = 0;
  private grazeK = 0;
  private alertK = 0;
  private time: number;
  private lieSide: 1 | -1;
  private tuck: number;
  private lieFrom = 0;
  private blinkAt = 1;
  private blink = 9;
  private flickAt = [2, 3];
  private flick = [9, 9];
  private call = 9;
  private swishAt = 4;
  private swish = 9;
  private swishSide = 1;
  private lidAxis: THREE.Vector3[] = [];
  private neck: RestBone[];
  private cast = true;

  constructor(
    kit: CowKit,
    coat: Coat,
    seed: number,
    private ground: Ground,
    cloneScene: (o: THREE.Object3D) => THREE.Object3D,
  ) {
    const rnd = (k: number) => {
      const x = Math.sin(seed * 12.9898 + k * 78.233) * 43758.5453;
      return x - Math.floor(x);
    };
    this.size = 0.95 + rnd(1) * 0.1;
    this.phase = rnd(2);
    this.time = rnd(3) * 50;
    this.lieSide = rnd(4) < 0.5 ? 1 : -1;
    this.tuck = rnd(5);
    this.root.name = "cow";

    const model = cloneScene(kit.scene);
    model.position.z += CENTRE;
    this.tilt.scale.setScalar(this.size);
    this.tilt.add(model);
    this.root.add(this.tilt);
    const [mat, uniforms] = kit.material(coat, seed);
    this.material = mat;
    this.uniforms = uniforms;
    this.tilt.scale.setScalar(1);
    this.root.updateMatrixWorld(true);

    // model space = tilt space without the CENTRE shift
    const toModel = new THREE.Matrix4().makeTranslation(0, 0, -CENTRE);
    const s = new V();
    const byName = new Map<string, THREE.Object3D>();
    model.traverse((o) => {
      byName.set(o.name, o);
      const m = o as THREE.SkinnedMesh;
      if (!m.isSkinnedMesh) return;
      m.material = mat;
      m.castShadow = true;
      m.receiveShadow = true;
      if (m.name === "CowHorns") m.visible = coat.horns;
      // one generous sphere for every pose, so off-screen cows are not drawn
      m2.copy(m.matrixWorld).invert();
      m.boundingSphere = new THREE.Sphere(new V(0, 0.75, 0), 1.75).applyMatrix4(
        m2,
      );
      this.meshes.push(m);
    });
    for (const [name, o] of byName) {
      if (!(o as THREE.Bone).isBone || !o.parent) continue;
      const pInv = o.parent.getWorldQuaternion(new Q()).invert();
      this.bones.set(name, o);
      this.rest.set(name, {
        parentInv: pInv,
        rest: o.getWorldQuaternion(new Q()),
        pos: o.getWorldPosition(new V()).applyMatrix4(toModel),
        local: o.position.clone(),
      });
    }
    const arm = this.bones.get("IKBackLegL")!.parent!;
    arm.matrixWorld.decompose(v1, q1, s);
    this.unit = 1 / s.x;
    this.armQuatInv.copy(q1).invert();
    this.armInv.copy(toModel).multiply(arm.matrixWorld).invert();
    this.tilt.scale.setScalar(this.size);

    for (const spec of LEGS) {
      const bones = spec.names.map((n) => this.bones.get(n)!);
      const pts = spec.names.map((n) => this.rest.get(n)!.pos);
      const segs: Segment[] = [];
      for (let i = 1; i < pts.length - 1; i++) {
        const a = pts[i + 1].clone().sub(pts[i]);
        const len = a.length();
        a.divideScalar(len);
        segs.push({
          len,
          inv: frame(a, new V(0, 0, 1), new THREE.Matrix4())
            .clone()
            .invert(),
        });
      }
      const f = pts[pts.length - 1];
      this.legs.push({
        spec,
        bones,
        segs,
        home: new V(f.x * 0.94, 0, spec.front ? 0.338 : -1.078),
        x: 0,
        z: 0,
        yaw: 0,
        lift: 0,
        swing: false,
        s: 0,
        dur: 0.4,
        fromX: 0,
        fromZ: 0,
        fromYaw: 0,
        frac: 0,
      });
    }
    for (const sx of [1, -1]) {
      const look = new V(0.9 * sx, 0.1, 0.42).normalize();
      const fwd = new V(0, -0.714, 0.7);
      fwd.addScaledVector(look, -fwd.dot(look)).normalize();
      const up = new V().crossVectors(look, fwd);
      if (up.y < 0) up.negate();
      this.lidAxis.push(new V().crossVectors(up, look).normalize());
    }
    this.neck = ["Torso3", "Neck1", "Neck2", "Neck3", "Head"].map((n) =>
      this.rest.get(n)!,
    );
  }

  /** Put the cow down somewhere at once. */
  place(x: number, z: number, yaw: number): void {
    this.yaw = yaw;
    this.root.position.set(x, this.ground.heightAt(x, z), z);
    this.root.rotation.y = yaw;
    this.px = x;
    this.pz = z;
    this.pyaw = yaw;
    this.vx = this.vz = this.spin = this.speed = 0;
    this.hf = this.hr = NaN;
    this.plant();
    this.lying = this.lie;
    this.grazeK = this.graze;
  }

  get clock(): number {
    return this.time;
  }

  /** Stretch the neck and open the mouth for a moo. */
  low(): void {
    this.call = 0;
  }

  /** Ears and tail go off at once. */
  startle(): void {
    this.flick[0] = this.flick[1] = this.swish = 0;
    this.blinkAt = 0;
  }

  setShadow(on: boolean): void {
    if (on === this.cast) return;
    this.cast = on;
    for (const m of this.meshes) m.castShadow = on;
  }

  /** World point between the ears (for others to look at). */
  headPosition(out: THREE.Vector3): THREE.Vector3 {
    return this.bones.get("Head")!.getWorldPosition(out);
  }

  // ---------------------------------------------------------------- bones

  /** Turn a bone by `d` (model axes) away from its rest pose. */
  private turn(name: string, d: THREE.Quaternion): void {
    const r = this.rest.get(name)!;
    this.bones
      .get(name)!
      .quaternion.copy(r.parentInv)
      .multiply(d)
      .multiply(r.rest);
  }

  private turnEuler(name: string, x: number, y: number, z: number): void {
    this.turn(name, q1.setFromEuler(eul.set(x, y, z, "YXZ")));
  }

  // ---------------------------------------------------------------- hooves

  private homeX(leg: Leg, x: number, yaw: number): number {
    return (
      x +
      (leg.home.x * Math.cos(yaw) + (leg.home.z + CENTRE) * Math.sin(yaw)) *
        this.size
    );
  }

  private homeZ(leg: Leg, z: number, yaw: number): number {
    return (
      z +
      (-leg.home.x * Math.sin(yaw) + (leg.home.z + CENTRE) * Math.cos(yaw)) *
        this.size
    );
  }

  /** All four hooves under the body. */
  private plant(): void {
    const p = this.root.position;
    for (const leg of this.legs) {
      // a natural stance is never perfectly square
      const o = Math.sin(this.time + leg.spec.walk * 9) * 0.05;
      leg.x = this.homeX(leg, p.x, this.yaw) + Math.sin(this.yaw) * o;
      leg.z = this.homeZ(leg, p.z, this.yaw) + Math.cos(this.yaw) * o;
      leg.yaw = this.yaw;
      leg.lift = 0;
      leg.swing = false;
    }
  }

  private stepFeet(dt: number): void {
    const p = this.root.position;
    const v = this.speed;
    const moving = v > 0.07;
    const trot = smoothstep(v, 1.5, 2.2);
    const stride = lerp(0.62 + 0.58 * v, 0.98 + 0.3 * v, trot);
    const T = stride / Math.max(v, 0.07);
    const duty = Math.max(lerp(0.65, 0.42, trot), 1 - 0.62 / T);
    if (moving) this.phase = (this.phase + dt / T) % 1;

    let flying = 0;
    for (const leg of this.legs) if (leg.swing) flying++;

    if (!moving && !flying) {
      // standing or turning on the spot: bring the worst placed hoof home
      let worst: Leg | null = null;
      let err = 0.13;
      for (const leg of this.legs) {
        const e =
          Math.hypot(
            leg.x - this.homeX(leg, p.x, this.yaw),
            leg.z - this.homeZ(leg, p.z, this.yaw),
          ) +
          Math.abs(wrap(leg.yaw - this.yaw)) * 0.25;
        if (e > err) {
          err = e;
          worst = leg;
        }
      }
      if (worst) this.liftOff(worst, 0.42);
    }

    for (const leg of this.legs) {
      const off = lerp(leg.spec.walk, leg.spec.trot, trot);
      const frac = (this.phase + off) % 1;
      if (moving && !leg.swing && leg.frac < duty && frac >= duty)
        this.liftOff(leg, (1 - duty) * T);
      leg.frac = frac;
      // left behind by a shove or a sharp turn: step now
      if (!leg.swing && !(flying > 1)) {
        const e = Math.hypot(
          leg.x - this.homeX(leg, p.x, this.yaw),
          leg.z - this.homeZ(leg, p.z, this.yaw),
        );
        if (e > 0.5 + 0.1 * trot) {
          this.liftOff(leg, 0.3);
          flying++;
        }
      }
      if (!leg.swing) continue;
      leg.s = Math.min(1, leg.s + dt / leg.dur);
      // land where the body will be half a stance later
      const ahead = (1 - leg.s) * leg.dur + (moving ? duty * T * 0.5 : 0);
      const yaw = this.yaw + this.spin * Math.min(ahead, 0.6);
      const tx = this.homeX(leg, p.x + this.vx * ahead, yaw);
      const tz = this.homeZ(leg, p.z + this.vz * ahead, yaw);
      const k = leg.s * leg.s * (3 - 2 * leg.s);
      leg.x = lerp(leg.fromX, tx, k);
      leg.z = lerp(leg.fromZ, tz, k);
      leg.yaw = leg.fromYaw + wrap(yaw - leg.fromYaw) * k;
      const high = lerp(0.07 + 0.05 * Math.min(v, 1), 0.17, trot);
      leg.lift = Math.sin(Math.PI * Math.pow(leg.s, 0.8)) * high;
      if (leg.s >= 1) {
        leg.swing = false;
        leg.lift = 0;
      }
    }
  }

  private liftOff(leg: Leg, dur: number): void {
    leg.swing = true;
    leg.s = 0;
    leg.dur = clamp(dur, 0.2, 0.62);
    leg.fromX = leg.x;
    leg.fromZ = leg.z;
    leg.fromYaw = leg.yaw;
  }

  // ---------------------------------------------------------------- legs

  private bendLeg(leg: Leg, duty: number): void {
    const { front, side } = leg.spec;
    const n = leg.bones.length;
    const L = this.lying;
    // hoof on the ground, in model space
    const gy = this.ground.heightAt(leg.x, leg.z) + leg.lift;
    v1.set(leg.x, gy, leg.z).applyMatrix4(this.inv);
    const reach = v1.z - leg.home.z;

    // hoof pitch: heel rises before push-off, toe hangs in the swing, then swings level
    let pitch = 0;
    const moving = this.speed > 0.07;
    if (leg.swing) {
      const s = leg.s;
      pitch =
        s < 0.35
          ? lerp(0.55, 0.85, s / 0.35)
          : lerp(0.85, -0.16, smoothstep(s, 0.35, 0.9));
      if (s > 0.9) pitch = lerp(-0.16, 0, (s - 0.9) / 0.1);
      pitch *= Math.min(1, 0.35 + this.speed);
      if (s < 0.12) pitch *= moving ? 1 : s / 0.12;
    } else if (moving)
      pitch =
        0.55 *
        Math.min(1, 0.35 + this.speed) *
        smoothstep(leg.frac / duty, 0.78, 1);

    const f0 = this.rest.get(leg.spec.names[n - 1])!.pos;
    const toe = 0.066;
    qHoof.setFromEuler(
      eul.set(pitch, clamp(wrap(leg.yaw - this.yaw), -0.6, 0.6), 0, "YXZ"),
    );
    fet
      .set(f0.x - leg.home.x / 0.94, f0.y, f0.z - leg.home.z - toe)
      .applyQuaternion(qHoof);
    fet.x += v1.x;
    fet.y += v1.y;
    fet.z += v1.z + toe;

    // the shoulder and hip swing along with the hoof
    const r0 = this.rest.get(leg.spec.names[1])!.pos;
    root.copy(r0);
    root.z += clamp(reach * 0.32, -0.11, 0.11);
    let theta = -reach * 1.05 - leg.lift * 3.2; // rear cannon bone
    pole.set(side * 0.06, 0, 1);

    if (L > 0) {
      const k = front ? smoothstep(L, 0.02, 0.4) : smoothstep(L, 0.3, 0.85);
      const down = front ? this.dropF : this.dropR;
      if (front) {
        // knees first, cannon folded back under; one leg may stay stretched out
        const out =
          (side === this.lieSide ? 1 : 0) * (this.tuck > 0.45 ? 1 : 0);
        const late = smoothstep(L, 0.6, 1);
        v2.set(
          side * (0.19 + 0.03 * late),
          down + lerp(0.07, 0.075, late),
          lerp(0.08, out ? 0.92 : 0.42, late),
        );
        q2.setFromEuler(eul.set(lerp(2.2, out ? 1.2 : 2.6, late), 0, 0));
      } else {
        const top = side === this.lieSide;
        v2.set(
          top ? side * 0.36 : side * 0.12,
          down + 0.06 + this.roll * v2.x,
          top ? -0.62 : -0.74,
        );
        q2.setFromEuler(eul.set(1.25, side * (top ? -0.25 : 0.1), 0, "YXZ"));
        theta = lerp(theta, -1.5, k);
        pole.x = lerp(pole.x, side * 0.55, k);
      }
      fet.lerp(v2, k);
      qHoof.slerp(q2, k);
      root.z = lerp(root.z, r0.z, k);
    }

    let end = fet;
    if (!front) {
      // rear cannon bone: its tilt follows the reach of the leg
      const seg = leg.segs[2];
      const t = theta - 0.142; // at rest it leans forward from the hock
      dir.set(0, -Math.cos(t), -Math.sin(t));
      qCan.setFromRotationMatrix(frame(dir, pole, m1).multiply(seg.inv));
      hock.copy(fet).addScaledVector(dir, -seg.len);
      end = hock;
    }

    // two-bone reach from the shoulder or hip to the fetlock or hock
    const [a, b] = leg.segs;
    dir.subVectors(end, root);
    let d = dir.length();
    dir.divideScalar(d);
    const max = (a.len + b.len) * 0.9985;
    if (d > max) {
      const give = Math.min(d - max, 0.09);
      root.addScaledVector(dir, give);
      d = max;
    }
    d = Math.max(d, Math.abs(a.len - b.len) * 1.02);
    const cos = (a.len * a.len + d * d - b.len * b.len) / (2 * a.len * d);
    const sin = Math.sqrt(Math.max(0, 1 - cos * cos));
    v2.copy(pole).addScaledVector(dir, -pole.dot(dir)).normalize();
    joint
      .copy(root)
      .addScaledVector(dir, a.len * cos)
      .addScaledVector(v2, a.len * sin);
    v1.copy(root).addScaledVector(dir, d); // reachable end

    ey.subVectors(joint, root).divideScalar(a.len);
    qUp.setFromRotationMatrix(frame(ey, pole, m1).multiply(a.inv));
    ey.subVectors(v1, joint).divideScalar(b.len);
    qLow.setFromRotationMatrix(frame(ey, pole, m1).multiply(b.inv));

    // carrier bone takes the shift of the shoulder
    const c = this.rest.get(leg.spec.names[0])!;
    leg.bones[0].position
      .subVectors(root, r0)
      .applyQuaternion(c.parentInv)
      .multiplyScalar(this.unit)
      .add(c.local);
    this.turn(leg.spec.names[1], qUp);
    this.turn(leg.spec.names[2], q1.copy(qUp).invert().multiply(qLow));
    if (!front)
      this.turn(leg.spec.names[3], q1.copy(qLow).invert().multiply(qCan));
    // the hoof hangs from the real end of the leg, so the skin never tears
    if (front) fet.copy(v1);
    else fet.addVectors(fet, v2.subVectors(v1, hock));
    const foot = leg.bones[n - 1];
    foot.position.copy(fet).applyMatrix4(this.armInv);
    this.turn(leg.spec.names[n - 1], qHoof);
  }

  private dropF = 0;
  private dropR = 0;

  // ---------------------------------------------------------------- frame

  private still?: Still;

  update(dt: number): void {
    if (dt <= 0) return;
    this.still ??= keepStill(this.root);
    this.still.touch();
    const p = this.root.position;
    const time = (this.time += dt);
    // measured from what really happened, so a push by a neighbour also makes it step
    const k = 1 - Math.exp(-dt / 0.12);
    this.vx += ((p.x - this.px) / dt - this.vx) * k;
    this.vz += ((p.z - this.pz) / dt - this.vz) * k;
    this.spin += (wrap(this.yaw - this.pyaw) / dt - this.spin) * k;
    this.px = p.x;
    this.pz = p.z;
    this.pyaw = this.yaw;
    this.speed = Math.hypot(this.vx, this.vz);
    const v = this.speed;
    const trot = smoothstep(v, 1.5, 2.2);

    // lying down takes longer than getting up
    if (this.lie > 0.5 || this.lying > 0) {
      const was = this.lying;
      this.lying = clamp(
        was + (this.lie > 0.5 ? dt / 4.6 : (-dt / 3.4) * this.hurry),
        0,
        1,
      );
      if (was === 1 && this.lying < 1) this.plant();
    }
    const L = this.lying;
    this.dropF = 0.3 * smoothstep(L, 0.05, 0.4) + 0.23 * smoothstep(L, 0.72, 1);
    this.dropR = 0.52 * smoothstep(L, 0.38, 0.86);
    const down = smoothstep(L, 0.5, 1);

    if (L === 0) this.stepFeet(dt);

    // ---- body follows the ground under its two axles
    const s = Math.sin(this.yaw);
    const c = Math.cos(this.yaw);
    const zf = (SHOULDER_Z + CENTRE) * this.size;
    const zr = (HIP_Z + CENTRE) * this.size;
    const hf = this.ground.heightAt(p.x + s * zf, p.z + c * zf);
    const hr = this.ground.heightAt(p.x + s * zr, p.z + c * zr);
    if (Number.isNaN(this.hf)) {
      this.hf = hf;
      this.hr = hr;
    }
    this.hf = damp(this.hf, hf, 9, dt);
    this.hr = damp(this.hr, hr, 9, dt);
    p.y = this.ground.heightAt(p.x, p.z);
    this.ground.normalAt(p.x, p.z, v1);
    const side = v1.x * c - v1.z * s; // lean of the ground to the cow's left
    const bob = lerp(0.011 * Math.min(1, v), 0.03, trot);
    const beat = Math.cos(this.phase * TAU * 2);
    const sink = 0.012 * Math.min(1, v * 2) + 0.02 * trot;
    const sway =
      Math.sin(this.phase * TAU) * 0.014 * Math.min(1, v * 1.5) * (1 - trot) +
      Math.sin(time * 0.33) * 0.006 * (1 - down);
    this.roll = down * 0.17 * this.lieSide;
    const f = this.hf - p.y - this.dropF * this.size + bob * beat - sink;
    const r = this.hr - p.y - this.dropR * this.size - bob * beat * 0.7 - sink;
    this.pitch = Math.atan2(r - f, AXLES * this.size);
    const tilt = this.tilt;
    tilt.position.y = f + ((r - f) * SHOULDER_Z) / AXLES;
    // height is given at the model origin, CENTRE ahead of the root
    tilt.position.y += Math.sin(this.pitch) * CENTRE * this.size;
    tilt.rotation.set(
      this.pitch,
      0,
      -Math.asin(clamp(side, -0.4, 0.4)) * 0.7 + sway - this.roll,
    );
    this.root.rotation.y = this.yaw;
    this.root.updateMatrix();
    tilt.updateMatrix();
    m1.multiplyMatrices(this.root.matrix, tilt.matrix);
    this.inv
      .copy(m1)
      .multiply(m2.makeTranslation(0, 0, CENTRE))
      .invert();

    const T = lerp(0.62 + 0.58 * v, 0.98 + 0.3 * v, trot) / Math.max(v, 0.07);
    const duty = Math.max(lerp(0.65, 0.42, trot), 1 - 0.62 / T);
    for (const leg of this.legs) this.bendLeg(leg, duty);

    this.moveHead(dt, trot, down);
    this.moveSmall(dt, trot, down);
  }

  private moveHead(dt: number, trot: number, down: number): void {
    const time = this.time;
    const v = this.speed;
    this.grazeK = damp(this.grazeK, this.graze * (1 - trot), 1.5, dt);
    this.alertK = damp(this.alertK, this.alert, 4, dt);
    const g = this.grazeK * this.grazeK * (3 - 2 * this.grazeK);
    const free = 1 - g;

    let yaw = 0;
    let pitch = 0;
    if (this.lookOn) {
      v1.copy(this.look).applyMatrix4(this.inv);
      yaw = Math.atan2(v1.x, v1.z - 0.3);
      // beyond the reach of the neck it gives up rather than straining
      if (Math.abs(yaw) > 2.4) yaw = 0;
      yaw = clamp(yaw, -1.25, 1.25);
      pitch = -Math.atan2(v1.y - 1.25, Math.hypot(v1.x, v1.z - 0.9));
      pitch = clamp(pitch, -0.5, 0.45);
    } else {
      yaw =
        (Math.sin(time * 0.23) + Math.sin(time * 0.61 + 1.7)) *
        0.17 *
        (1 - trot);
      yaw += clamp(this.spin * 0.7, -0.5, 0.5);
      if (this.sleepy > 0) {
        // asleep with the head turned back on the flank
        yaw = lerp(yaw, this.lieSide * 1.3, this.sleepy);
        pitch = this.sleepy * 0.55;
      }
    }
    const rate = this.lookOn ? 3.2 : 1.6;
    this.headYaw = damp(this.headYaw, yaw * free, rate, dt);
    this.headPitch = damp(this.headPitch, pitch * free, rate, dt);
    this.call += dt;
    const call = Math.sin(Math.min(1, this.call / 2.1) * Math.PI);

    // grazing: sweep from side to side and tug at the grass
    const sweep = Math.sin(time * 0.55) * 0.3 + Math.sin(time * 1.37) * 0.07;
    const tug = Math.max(0, Math.sin(time * 4.3)) ** 6;
    const y = this.headYaw + sweep * g;
    const nod = Math.sin(this.phase * TAU * 2 + 0.6);
    const n = nod * 0.035 * Math.min(1, v) * (1 - trot * 0.4);
    const up = -this.alertK * 0.2 - trot * 0.12;
    const slack = 0.1 * Math.min(1, v) * (1 - trot) + down * -0.12;
    const x = this.headPitch;
    const base = slack + up + n;
    this.turnEuler("Torso3", 0.13 * g, y * 0.06, 0);
    this.turnEuler("Neck1", 0.5 * g + base * 0.5 + x * 0.1, y * 0.24, 0);
    this.turnEuler("Neck2", 0.38 * g + base * 0.35 + x * 0.15, y * 0.24, 0);
    this.turnEuler("Neck3", 0.12 * g + base * 0.15 + x * 0.25, y * 0.22, 0);
    this.turnEuler(
      "Head",
      -0.28 * g - 0.07 * tug * g - base * 0.7 + x * 0.5 - call * 0.32,
      y * 0.24,
      -y * 0.06 + sweep * 0.25 * g,
    );
  }

  private moveSmall(dt: number, trot: number, down: number): void {
    const time = this.time;
    // ---- chewing: a sideways grind while grazing or ruminating
    const chew = this.chewing ? 1 : 0;
    const c = time * 7.2;
    this.turnEuler(
      "Jaw",
      chew * (0.045 + 0.045 * Math.sin(c)) +
        0.26 * Math.sin(Math.min(1, this.call / 2.1) * Math.PI),
      chew * 0.06 * Math.cos(c),
      0,
    );

    // ---- blinking
    this.blinkAt -= dt;
    this.blink += dt;
    if (this.blinkAt <= 0) {
      this.blink = 0;
      this.blinkAt = 1.5 + Math.random() * 5;
    }
    const shut = Math.max(
      Math.sin(Math.min(1, this.blink / 0.26) * Math.PI),
      this.sleepy * 0.95,
      down * 0.25 * (1 - this.alertK),
    );
    this.turn("LidL", q1.setFromAxisAngle(this.lidAxis[0], shut * 1.02));
    this.turn("LidR", q1.setFromAxisAngle(this.lidAxis[1], shut * 1.02));

    // ---- ears: turn to what it watches, flick at flies
    for (let i = 0; i < 2; i++) {
      const sx = i ? -1 : 1;
      this.flickAt[i] -= dt;
      this.flick[i] += dt;
      if (this.flickAt[i] <= 0) {
        this.flick[i] = 0;
        this.flickAt[i] = 1.5 + Math.random() * 7;
      }
      const t = this.flick[i] / 0.42;
      const fl = t < 1 ? Math.sin(t * TAU * 1.5) * (1 - t) : 0;
      const fwd = this.alertK * 0.4 - trot * 0.55 - this.sleepy * 0.2;
      const idle = Math.sin(time * 0.7 + i * 2.1) * 0.07;
      this.turnEuler(
        i ? "EarR" : "EarL",
        fl * 0.35,
        -sx * (fwd + idle + fl * 0.6),
        sx * (-0.16 + this.alertK * 0.2 + fl * 0.35 - this.sleepy * 0.2),
      );
    }

    // ---- tail: hangs, sways with the hips, swishes now and then
    this.swishAt -= dt;
    this.swish += dt;
    if (this.swishAt <= 0) {
      this.swish = 0;
      this.swishSide = Math.random() < 0.5 ? 1 : -1;
      this.swishAt = 2.5 + Math.random() * 8;
    }
    const v = Math.min(1, this.speed);
    const T = 1.9;
    for (let i = 1; i <= 7; i++) {
      const lag = i * 0.14;
      const t = (this.swish - lag) / T;
      const w =
        t > 0 && t < 1
          ? Math.sin(t * TAU * 1.5) * Math.sin(t * Math.PI) * this.swishSide
          : 0;
      const sway =
        Math.sin(this.phase * TAU - i * 0.45) * 0.05 * v +
        Math.sin(time * 0.9 - i * 0.5) * 0.018;
      let z = w * (i < 3 ? 0.1 : 0.27) + sway;
      let x = 0;
      if (i === 2) x = trot * 0.55; // carried away from the rump when it runs
      if (i > 2) x = trot * 0.06;
      if (down > 0) {
        z *= 1 - down * 0.75;
        // lies on the ground round the hock
        if (i === 2) x -= down * -0.12;
        if (i === 5) z += down * 0.3 * this.lieSide;
        if (i === 6) z += down * 0.6 * this.lieSide;
        if (i === 7) z += down * 0.45 * this.lieSide;
      }
      this.turnEuler(TAIL[i - 1], x, 0, z);
    }

    const rate = trot > 0.5 ? 5.5 : 1.7;
    this.uniforms.uBreath.value =
      (0.5 + 0.5 * Math.sin(time * rate)) * (0.014 + 0.01 * trot);
  }
}

const TAIL = ["Tail1", "Tail2", "Tail3", "Tail4", "Tail5", "Tail6", "Tail7"];
