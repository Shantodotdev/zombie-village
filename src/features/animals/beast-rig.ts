import { keepStill, type Still } from "../../core/still";
import * as THREE from "three";
import type { TerrainQuery } from "../../core/types";
import type { BeastCoat, BeastKit, BeastUniforms } from "./beast-model";

/**
 * Procedural body for the smaller four-legged animals, built like cowRig.ts: hooves and paws are
 * planted on the ground in world space and stepped, so they never slide; legs, neck, tail, ears,
 * jaw and eyelids follow. All sizes come from the rest pose of the model, so one rig serves the
 * sheep, the lambs, the pigs and the dog.
 *
 * Bone maths is done as rotations away from the rest pose, in model axes
 * (x = the animal's left, y up, z forward).
 */

type Ground = Pick<TerrainQuery, "heightAt" | "normalAt">;

export interface BeastShape {
  /** Neck1, Neck2 and Head pitch (rad) with the mouth on the ground, before fitting. */
  graze: [number, number, number];
  /** The same for the head carried high. */
  alert: [number, number, number];
  /** Direction the face points and the left eye looks, model axes. */
  face: [y: number, z: number];
  eye: [x: number, y: number, z: number];
  /** Lowest point of the belly, and of the brisket, above the ground (m). */
  belly: [front: number, back: number];
  toe: number;
  /** To get its mouth down it lowers the chest (m) and stretches the neck (share). */
  dip: number;
  stretchNeck: number;
  tail: "hang" | "curl" | "plume";
  /** Front legs: folded under when lying, or stretched out. */
  stretch: boolean;
  /** Ears of the resting animal: droop. */
  droop: number;
  /** Shake of the head while eating: sheep nibble, pigs shove. */
  root: boolean;
  /** Breaths per second, standing. */
  breath: number;
  swell: number;
}

const TAU = Math.PI * 2;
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
  bone: THREE.Object3D;
  parentInv: THREE.Quaternion;
  rest: THREE.Quaternion;
  pos: THREE.Vector3;
  local: THREE.Vector3;
}

interface Segment {
  len: number;
  inv: THREE.Matrix4;
}

interface Leg {
  front: boolean;
  side: 1 | -1;
  walk: number;
  trot: number;
  chain: RestBone[]; // upper bone(s) .. foot
  segs: Segment[];
  /** Rest tilt of the rear cannon bone. */
  lean: number;
  home: THREE.Vector3;
  x: number;
  z: number;
  yaw: number;
  lift: number;
  swing: boolean;
  s: number;
  dur: number;
  fromX: number;
  fromZ: number;
  fromYaw: number;
  frac: number;
}

function frame(a: THREE.Vector3, p: THREE.Vector3, out: THREE.Matrix4) {
  ex.crossVectors(p, a).normalize();
  ez.crossVectors(ex, a);
  return out.makeBasis(ex, a, ez);
}

function wrap(a: number) {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

export class BeastRig {
  readonly root = new THREE.Group();
  yaw = 0;

  /** Wishes, set by the brain; the rig eases towards them. */
  graze = 0;
  lie = 0;
  sit = 0;
  alert = 0;
  readonly look = new V();
  lookOn = false;
  chewing = false;
  sleepy = 0;
  /** 0..1, how hard the tail wags or twirls. */
  wag = 0;
  /** Mouth open, breathing fast. */
  pant = 0;
  hurry = 1;

  readonly uniforms: BeastUniforms;
  lying = 0;
  sitting = 0;
  speed = 0;

  private tilt = new THREE.Group();
  private rest = new Map<string, RestBone>();
  private legs: Leg[] = [];
  private meshes: THREE.Mesh[] = [];
  private inv = new THREE.Matrix4();
  /** Shift of the model so that `root` sits at the middle of the body. */
  private centre: number;
  private zf: number;
  private zr: number;
  /** Leg length against the cow the gait was tuned on, and its square root. */
  private S: number;
  private sq: number;
  private phase = Math.random();
  private vx = 0;
  private vz = 0;
  private spin = 0;
  private px = 0;
  private pz = 0;
  private pyaw = 0;
  private pitch = 0;
  /** How far the body tips up to bring the rump to the ground. */
  private sitAngle = 0;
  private roll = 0;
  private hf = NaN;
  private hr = NaN;
  private dropF = 0;
  private dropR = 0;
  private headYaw = 0;
  private headPitch = 0;
  private grazeK = 0;
  private grazeFit = 1;
  private alertK = 0;
  private wagK = 0;
  private pantK = 0;
  private time = Math.random() * 50;
  private lieSide: 1 | -1 = Math.random() < 0.5 ? 1 : -1;
  private blinkAt = 1;
  private blink = 9;
  private flickAt = [1, 2];
  private flick = [9, 9];
  private callT = 9;
  private callLen = 1;
  private neck: RestBone[];
  private lidAxis: THREE.Vector3[] = [];
  private cast = true;

  constructor(
    kit: BeastKit,
    private shape: BeastShape,
    coat: BeastCoat,
    seed: number,
    private size: number,
    private ground: Ground,
    cloneScene: (o: THREE.Object3D) => THREE.Object3D,
    young = false,
  ) {
    this.root.name = "beast";
    const model = cloneScene(kit.scene);
    this.tilt.add(model);
    this.root.add(this.tilt);
    this.root.updateMatrixWorld(true);
    const [mat, uniforms] = kit.material(coat, seed);
    this.uniforms = uniforms;

    model.traverse((o) => {
      const m = o as THREE.SkinnedMesh;
      if (m.isSkinnedMesh) {
        m.material = mat;
        m.castShadow = m.receiveShadow = true;
        this.meshes.push(m);
      }
      if (!(o as THREE.Bone).isBone) return;
      this.rest.set(o.name, {
        bone: o,
        parentInv: o.parent!.getWorldQuaternion(new Q()).invert(),
        rest: o.getWorldQuaternion(new Q()),
        pos: o.getWorldPosition(new V()),
        local: o.position.clone(),
      });
    });
    const at = (n: string) => this.rest.get(n)!;
    this.zf = at("FUpL").pos.z;
    this.zr = at("BUpL").pos.z;
    this.centre = -(this.zf + this.zr) / 2;
    model.position.z = this.centre;
    for (const m of this.meshes as THREE.SkinnedMesh[])
      m.boundingSphere = new THREE.Sphere(new V(0, 0.45, 0), 1.15).applyMatrix4(
        m2.copy(m.matrixWorld).invert(),
      );
    this.tilt.scale.setScalar(size);
    this.S = (at("BUpL").pos.y / 1.07) * size;
    this.sq = Math.sqrt(this.S);
    if (young) {
      // lambs: big head and ears, long legs come with the thin wool
      at("Head").bone.scale.setScalar(1.28);
      at("EarL").bone.scale.setScalar(1.1);
      at("EarR").bone.scale.setScalar(1.1);
    }

    const make = (front: boolean, side: 1 | -1, walk: number, trot: number) => {
      const s = side > 0 ? "L" : "R";
      const chain = (
        front ? ["FUp", "FLow", "FPas"] : ["BUp", "BLow", "BCan", "BPas"]
      ).map((n) => at(n + s));
      const segs: Segment[] = [];
      for (let i = 0; i < chain.length - 1; i++) {
        const a = chain[i + 1]!.pos.clone().sub(chain[i]!.pos);
        const len = a.length();
        a.divideScalar(len);
        segs.push({
          len,
          inv: frame(a, new V(0, 0, 1), new THREE.Matrix4())
            .clone()
            .invert(),
        });
      }
      const f = chain[chain.length - 1]!.pos;
      const h = chain[chain.length - 2]!.pos;
      this.legs.push({
        front,
        side,
        walk,
        trot,
        chain,
        segs,
        lean: Math.atan2(f.z - h.z, h.y - f.y),
        home: new V(f.x * 0.92, 0, f.z + shape.toe * 0.5),
        x: 0,
        z: 0,
        yaw: 0,
        lift: 0,
        swing: false,
        s: 0,
        dur: 0.3,
        fromX: 0,
        fromZ: 0,
        fromYaw: 0,
        frac: 0,
      });
    };
    make(false, 1, 0, 0);
    make(true, 1, 0.75, 0.5);
    make(false, -1, 0.5, 0.5);
    make(true, -1, 0.25, 0);

    for (const sx of [1, -1]) {
      const look = new V(shape.eye[0] * sx, shape.eye[1], shape.eye[2]);
      look.normalize();
      const fwd = new V(0, shape.face[0], shape.face[1]);
      fwd.addScaledVector(look, -fwd.dot(look)).normalize();
      const up = new V().crossVectors(look, fwd);
      if (up.y < 0) up.negate();
      this.lidAxis.push(new V().crossVectors(up, look).normalize());
    }
    const elbow = at("FUpL").pos.y;
    const hip = at("BUpL").pos.y;
    while (
      this.sitAngle < 0.9 &&
      elbow +
        (hip - elbow) * Math.cos(this.sitAngle) -
        (this.zf - this.zr) * Math.sin(this.sitAngle) >
        hip * 0.32
    )
      this.sitAngle += 0.01;
    this.neck = [at("Neck2"), at("Head")];
    this.fitGraze(young ? 1.28 : 1);
  }

  /** Scales the grazing pose until the mouth meets the grass. */
  private fitGraze(head: number): void {
    const p = ["Neck1", "Neck2", "Head", "Muzzle"].map(
      (n) => this.rest.get(n)!.pos,
    );
    let best = 9;
    for (let k = 0.6; k < 1.25; k += 0.01) {
      let a = 0;
      let y = p[0]!.y - this.shape.dip;
      for (let i = 0; i < 3; i++) {
        a += this.shape.graze[i]! * k;
        const long = i === 2 ? head : 1 + this.shape.stretchNeck;
        const dy = (p[i + 1]!.y - p[i]!.y) * long;
        const dz = (p[i + 1]!.z - p[i]!.z) * long;
        y += dy * Math.cos(a) - dz * Math.sin(a);
      }
      const off = Math.abs(y - 0.06);
      if (off < best) {
        best = off;
        this.grazeFit = k;
      }
    }
  }

  get clock(): number {
    return this.time;
  }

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
    this.sitting = this.sit;
    this.grazeK = this.graze;
  }

  /** Opens the mouth for a call of `len` seconds. */
  call(len: number): void {
    this.callT = 0;
    this.callLen = len;
  }

  startle(): void {
    this.flick[0] = this.flick[1] = 0;
    this.blinkAt = 0;
  }

  setShadow(on: boolean): void {
    if (on === this.cast) return;
    this.cast = on;
    for (const m of this.meshes) m.castShadow = on;
  }

  private turn(r: RestBone, d: THREE.Quaternion): void {
    r.bone.quaternion.copy(r.parentInv).multiply(d).multiply(r.rest);
  }

  private turnEuler(name: string, x: number, y: number, z: number): void {
    this.turn(this.rest.get(name)!, q1.setFromEuler(eul.set(x, y, z, "YXZ")));
  }

  // ---------------------------------------------------------------- feet

  private homeX(leg: Leg, x: number, yaw: number): number {
    const z = leg.home.z + this.centre;
    return x + (leg.home.x * Math.cos(yaw) + z * Math.sin(yaw)) * this.size;
  }

  private homeZ(leg: Leg, z: number, yaw: number): number {
    const lz = leg.home.z + this.centre;
    return z + (-leg.home.x * Math.sin(yaw) + lz * Math.cos(yaw)) * this.size;
  }

  private plant(): void {
    const p = this.root.position;
    for (const leg of this.legs) {
      const o = Math.sin(this.time + leg.walk * 9) * 0.05 * this.S;
      leg.x = this.homeX(leg, p.x, this.yaw) + Math.sin(this.yaw) * o;
      leg.z = this.homeZ(leg, p.z, this.yaw) + Math.cos(this.yaw) * o;
      leg.yaw = this.yaw;
      leg.lift = 0;
      leg.swing = false;
    }
  }

  /** Stride length (m), its time (s) and the share of it a foot is down. */
  private gait = { trot: 0, T: 1, duty: 0.6 };

  private setGait(): void {
    const u = this.speed / this.sq; // speed of a cow in the same gait
    const trot = smoothstep(u, 1.45, 2.1);
    // past a trot the strides lengthen, there is a moment with no foot down
    const stride =
      lerp(0.62 + 0.58 * u, 0.98 + 0.3 * u + 0.12 * Math.max(0, u - 3), trot) *
      this.S;
    const T = stride / Math.max(this.speed, 0.07 * this.sq);
    const g = this.gait;
    g.trot = trot;
    g.T = T;
    g.duty = Math.max(
      lerp(0.65, clamp(0.5 - 0.03 * u, 0.26, 0.42), trot),
      1 - (0.62 * this.sq) / T,
    );
  }

  private stepFeet(dt: number): void {
    const p = this.root.position;
    const { S, sq } = this;
    const { trot, T, duty } = this.gait;
    const moving = this.speed > 0.07 * sq;
    if (moving) this.phase = (this.phase + dt / T) % 1;
    let flying = 0;
    for (const leg of this.legs) if (leg.swing) flying++;

    if (!moving && !flying) {
      let worst: Leg | null = null;
      let err = 0.13 * S;
      for (const leg of this.legs) {
        const e =
          Math.hypot(
            leg.x - this.homeX(leg, p.x, this.yaw),
            leg.z - this.homeZ(leg, p.z, this.yaw),
          ) +
          Math.abs(wrap(leg.yaw - this.yaw)) * 0.25 * S;
        if (e > err) {
          err = e;
          worst = leg;
        }
      }
      if (worst) this.liftOff(worst, 0.42 * sq);
    }

    for (const leg of this.legs) {
      const frac = (this.phase + lerp(leg.walk, leg.trot, trot)) % 1;
      if (moving && !leg.swing && leg.frac < duty && frac >= duty)
        this.liftOff(leg, (1 - duty) * T);
      leg.frac = frac;
      if (!leg.swing && flying < 2) {
        const e = Math.hypot(
          leg.x - this.homeX(leg, p.x, this.yaw),
          leg.z - this.homeZ(leg, p.z, this.yaw),
        );
        if (e > (0.5 + 0.1 * trot) * S) {
          this.liftOff(leg, 0.3 * sq);
          flying++;
        }
      }
      if (!leg.swing) continue;
      leg.s = Math.min(1, leg.s + dt / leg.dur);
      const ahead = (1 - leg.s) * leg.dur + (moving ? duty * T * 0.5 : 0);
      const yaw = this.yaw + this.spin * Math.min(ahead, 0.6 * sq);
      const tx = this.homeX(leg, p.x + this.vx * ahead, yaw);
      const tz = this.homeZ(leg, p.z + this.vz * ahead, yaw);
      const k = leg.s * leg.s * (3 - 2 * leg.s);
      leg.x = lerp(leg.fromX, tx, k);
      leg.z = lerp(leg.fromZ, tz, k);
      leg.yaw = leg.fromYaw + wrap(yaw - leg.fromYaw) * k;
      const high =
        lerp(0.07 + 0.05 * Math.min(this.speed / sq, 1), 0.17, trot) * S;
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
    leg.dur = clamp(dur, 0.12, 0.62 * this.sq);
    leg.fromX = leg.x;
    leg.fromZ = leg.z;
    leg.fromYaw = leg.yaw;
  }

  private bendLeg(leg: Leg): void {
    const { front, side, chain } = leg;
    const { duty } = this.gait;
    const L = this.lying;
    const n = chain.length;
    const M = this.S / this.size; // model metres per cow metre
    const u = this.speed / this.sq;
    v1.set(
      leg.x,
      this.ground.heightAt(leg.x, leg.z) + leg.lift,
      leg.z,
    ).applyMatrix4(this.inv);
    const reach = ((v1.z - leg.home.z) / M) * (1 - this.sitting);

    let pitch = 0;
    const moving = u > 0.07;
    if (leg.swing) {
      const s = leg.s;
      pitch =
        s < 0.35
          ? lerp(0.55, 0.85, s / 0.35)
          : lerp(0.85, -0.16, smoothstep(s, 0.35, 0.9));
      if (s > 0.9) pitch = lerp(-0.16, 0, (s - 0.9) / 0.1);
      pitch *= Math.min(1, 0.35 + u);
      if (s < 0.12 && !moving) pitch *= s / 0.12;
    } else if (moving)
      pitch =
        0.55 * Math.min(1, 0.35 + u) * smoothstep(leg.frac / duty, 0.78, 1);

    const f0 = chain[n - 1]!.pos;
    const toe = this.shape.toe;
    qHoof.setFromEuler(
      eul.set(
        pitch - this.pitch * this.sitting,
        clamp(wrap(leg.yaw - this.yaw), -0.6, 0.6),
        0,
        "YXZ",
      ),
    );
    fet
      .set(f0.x - leg.home.x / 0.92, f0.y, f0.z - leg.home.z - toe)
      .applyQuaternion(qHoof);
    fet.x += v1.x;
    // the sole stays level while a sitting body is tipped
    const flat = -this.pitch * this.sitting;
    fet.y += v1.y - toe * Math.sin(flat);
    fet.z += v1.z + toe * Math.cos(flat);

    const r0 = chain[0]!.pos;
    root.copy(r0);
    root.z += clamp(reach * 0.32, -0.11, 0.11) * M;
    let theta = -reach * 1.05 - (leg.lift / this.S) * 3.2;
    pole.set(side * 0.06, 0, 1);

    if (this.sitting > 0 && !front) {
      // sits on the hocks: cannon bones flat on the ground, knees up and out
      const k = this.sitting;
      theta = lerp(theta, -1.38 - leg.lean - this.pitch, k);
      fet.x = lerp(fet.x, f0.x * 1.15, k);
      pole.set(side * (0.06 + 0.5 * k), 0.6 * k, 1);
    }
    if (L > 0) {
      const k = front ? smoothstep(L, 0.02, 0.4) : smoothstep(L, 0.3, 0.85);
      const down = front ? this.dropF : this.dropR;
      const low = f0.y * 0.55;
      if (front) {
        const late = smoothstep(L, 0.6, 1);
        const l1 = leg.segs[0]!.len;
        const l2 = leg.segs[1]!.len;
        const far = this.shape.stretch
          ? (l1 + l2) * 0.93
          : l1 * (0.29 + (side === this.lieSide ? 0.1 : 0));
        v2.set(
          f0.x * (1 + 0.1 * late),
          down + low,
          r0.z + lerp(-0.45 * l1, far, late),
        );
        const flat = this.shape.stretch ? 0.1 : 2.6;
        q2.setFromEuler(eul.set(lerp(2.2, flat, late), 0, 0));
      } else {
        const top = side === this.lieSide;
        v2.set(
          f0.x * (top ? 1.9 : 0.7),
          down + low + this.roll * f0.x * side,
          r0.z + (top ? 0.37 : 0.25) * M,
        );
        q2.setFromEuler(
          eul.set(this.shape.stretch ? 0.2 : 1.25, side * -0.2, 0, "YXZ"),
        );
        theta = lerp(theta, -1.36 - leg.lean, k);
        pole.x = lerp(pole.x, side * 0.55, k);
      }
      fet.lerp(v2, k);
      qHoof.slerp(q2, k);
      root.z = lerp(root.z, r0.z, k);
    }

    let end = fet;
    if (!front) {
      const seg = leg.segs[2]!;
      const t = theta + leg.lean * -1;
      dir.set(0, -Math.cos(t), -Math.sin(t));
      qCan.setFromRotationMatrix(frame(dir, pole, m1).multiply(seg.inv));
      hock.copy(fet).addScaledVector(dir, -seg.len);
      end = hock;
    }

    const a = leg.segs[0]!;
    const b = leg.segs[1]!;
    dir.subVectors(end, root);
    let d = dir.length();
    dir.divideScalar(d);
    const max = (a.len + b.len) * 0.9985;
    if (d > max) {
      root.addScaledVector(dir, Math.min(d - max, 0.09 * M));
      d = max;
    }
    d = Math.max(d, Math.abs(a.len - b.len) * 1.02 + 0.002);
    const cos = clamp(
      (a.len * a.len + d * d - b.len * b.len) / (2 * a.len * d),
      -1,
      1,
    );
    const sin = Math.sqrt(1 - cos * cos);
    v2.copy(pole).addScaledVector(dir, -pole.dot(dir)).normalize();
    joint
      .copy(root)
      .addScaledVector(dir, a.len * cos)
      .addScaledVector(v2, a.len * sin);
    v1.copy(root).addScaledVector(dir, d);

    ey.subVectors(joint, root).divideScalar(a.len);
    qUp.setFromRotationMatrix(frame(ey, pole, m1).multiply(a.inv));
    ey.subVectors(v1, joint).divideScalar(b.len);
    qLow.setFromRotationMatrix(frame(ey, pole, m1).multiply(b.inv));

    chain[0]!.bone.position
      .subVectors(root, r0)
      .applyQuaternion(chain[0]!.parentInv)
      .add(chain[0]!.local);
    this.turn(chain[0]!, qUp);
    this.turn(chain[1]!, q1.copy(qUp).invert().multiply(qLow));
    if (front) fet.copy(v1);
    else {
      this.turn(chain[2]!, q1.copy(qLow).invert().multiply(qCan));
      fet.add(v2.subVectors(v1, hock));
    }
    // feet hang from the Root bone, which never moves
    const foot = chain[n - 1]!;
    foot.bone.position
      .subVectors(fet, foot.pos)
      .applyQuaternion(foot.parentInv)
      .add(foot.local);
    this.turn(foot, qHoof);
  }

  // ---------------------------------------------------------------- frame

  private still?: Still;

  update(dt: number): void {
    if (dt <= 0) return;
    this.still ??= keepStill(this.root);
    this.still.touch();
    const p = this.root.position;
    const time = (this.time += dt);
    const { size, shape } = this;
    const k = 1 - Math.exp(-dt / 0.1);
    this.vx += ((p.x - this.px) / dt - this.vx) * k;
    this.vz += ((p.z - this.pz) / dt - this.vz) * k;
    this.spin += (wrap(this.yaw - this.pyaw) / dt - this.spin) * k;
    this.px = p.x;
    this.pz = p.z;
    this.pyaw = this.yaw;
    this.speed = Math.hypot(this.vx, this.vz);
    this.setGait();
    const { trot } = this.gait;
    const u = this.speed / this.sq;

    const pace = 1 / Math.max(0.5, this.sq);
    if (this.lie > 0.5 || this.lying > 0) {
      const was = this.lying;
      const rate = this.lie > 0.5 ? 1 / 3.2 : -this.hurry / 2.4;
      this.lying = clamp(was + rate * dt * pace, 0, 1);
      if (was === 1 && this.lying < 1) this.plant();
    }
    this.sitting = clamp(
      this.sitting + (this.sit > 0.5 ? 1.5 : -2.2 * this.hurry) * dt,
      0,
      1,
    );
    const L = this.lying;
    const sit = smoothstep(this.sitting, 0, 1);
    const [bf, br] = shape.belly;
    this.dropF =
      bf * (0.6 * smoothstep(L, 0.05, 0.4) + 0.4 * smoothstep(L, 0.72, 1)) +
      shape.dip * this.grazeK * (1 - L);
    this.dropR = br * smoothstep(L, 0.38, 0.86);
    const down = smoothstep(L, 0.5, 1);

    if (L === 0) this.stepFeet(dt);

    const s = Math.sin(this.yaw);
    const c = Math.cos(this.yaw);
    const zf = (this.zf + this.centre) * size;
    const zr = (this.zr + this.centre) * size;
    const hf = this.ground.heightAt(p.x + s * zf, p.z + c * zf);
    const hr = this.ground.heightAt(p.x + s * zr, p.z + c * zr);
    if (Number.isNaN(this.hf)) {
      this.hf = hf;
      this.hr = hr;
    }
    this.hf = damp(this.hf, hf, 12, dt);
    this.hr = damp(this.hr, hr, 12, dt);
    p.y = this.ground.heightAt(p.x, p.z);
    this.ground.normalAt(p.x, p.z, v1);
    const lean = v1.x * c - v1.z * s;
    const bob = lerp(0.011 * Math.min(1, u), 0.034, trot) * this.S;
    const beat = Math.cos(this.phase * TAU * 2);
    const sink = (0.012 * Math.min(1, u * 2) + 0.024 * trot) * this.S;
    const sway =
      Math.sin(this.phase * TAU) * 0.02 * Math.min(1, u * 1.5) * (1 - trot) +
      Math.sin(time * 0.4) * 0.006 * (1 - down);
    this.roll = down * (shape.stretch ? 0.06 : 0.14) * this.lieSide;
    const f = this.hf - p.y - this.dropF * size + bob * beat - sink;
    const r = this.hr - p.y - this.dropR * size - bob * beat * 0.7 - sink;
    const axles = this.zf - this.zr;
    this.pitch = lerp(Math.atan2(r - f, axles * size), -this.sitAngle, sit);
    const tilt = this.tilt;
    tilt.position.y =
      f +
      ((r - f) * this.zf) / axles +
      Math.sin(this.pitch) * this.centre * size;
    tilt.position.z = 0;
    if (sit > 0) {
      // sitting turns the body about its elbows, which stay above the front feet
      const y = this.rest.get("FUpL")!.pos.y;
      const z = this.zf + this.centre;
      const sn = Math.sin(this.pitch);
      const cs = Math.cos(this.pitch);
      tilt.position.y = lerp(
        tilt.position.y,
        this.hf - p.y + (y * (1 - cs) + z * sn) * size,
        sit,
      );
      tilt.position.z = (z * (1 - cs) - y * sn) * size * sit;
    }
    tilt.rotation.set(
      this.pitch,
      0,
      -Math.asin(clamp(lean, -0.4, 0.4)) * 0.7 + sway - this.roll,
    );
    this.root.rotation.y = this.yaw;
    this.root.updateMatrix();
    tilt.updateMatrix();
    this.inv
      .multiplyMatrices(this.root.matrix, tilt.matrix)
      .multiply(m2.makeTranslation(0, 0, this.centre))
      .invert();

    for (const leg of this.legs) this.bendLeg(leg);
    this.moveHead(dt, trot, down, sit, u);
    this.moveSmall(dt, trot, down, sit, u);
  }

  private moveHead(
    dt: number,
    trot: number,
    down: number,
    sit: number,
    u: number,
  ): void {
    const time = this.time;
    const { shape } = this;
    this.grazeK = damp(this.grazeK, this.graze * (1 - trot), 2.6, dt);
    this.alertK = damp(this.alertK, this.alert, 6, dt);
    const g = this.grazeK * this.grazeK * (3 - 2 * this.grazeK);
    const free = 1 - g;
    const neck = this.rest.get("Neck1")!.pos;

    let yaw = 0;
    let pitch = 0;
    if (this.lookOn) {
      v1.copy(this.look).applyMatrix4(this.inv);
      yaw = Math.atan2(v1.x, v1.z - neck.z);
      if (Math.abs(yaw) > 2.4) yaw = 0;
      yaw = clamp(yaw, -1.3, 1.3);
      const h = this.rest.get("Head")!.pos;
      pitch = -Math.atan2(v1.y - h.y, Math.hypot(v1.x, v1.z - h.z));
      pitch = clamp(pitch, -0.9, 0.5);
    } else {
      yaw =
        (Math.sin(time * 0.31) + Math.sin(time * 0.83 + 1.7)) *
        0.2 *
        (1 - trot);
      yaw += clamp(this.spin * 0.5, -0.5, 0.5);
      if (this.sleepy > 0) {
        yaw = lerp(yaw, this.lieSide * 1.15, this.sleepy);
        pitch = this.sleepy * (shape.stretch ? 0.5 : 0.35);
      }
    }
    const rate = this.lookOn ? 5 : 2.2;
    this.headYaw = damp(this.headYaw, yaw * free, rate, dt);
    this.headPitch = damp(this.headPitch, pitch * free, rate, dt);

    this.callT += dt;
    const call =
      this.callT < this.callLen
        ? Math.sin((this.callT / this.callLen) * Math.PI)
        : 0;
    const sweep = shape.root
      ? Math.sin(time * 1.1) * 0.22
      : Math.sin(time * 0.8) * 0.28 + Math.sin(time * 2.1) * 0.06;
    // sheep tug at the grass, pigs shove the soil up with the snout
    const work = shape.root
      ? Math.sin(time * 5.1) * 0.09 + Math.sin(time * 2.3) * 0.05
      : -0.08 * Math.max(0, Math.sin(time * 5.6)) ** 6;
    const y = this.headYaw + sweep * g;
    const nod =
      Math.sin(this.phase * TAU * 2 + 0.6) *
      0.045 *
      Math.min(1, u) *
      (1 - trot * 0.4);
    const x = this.headPitch;
    const level = -this.pitch * Math.max(sit, 0.3) - down * 0.1;
    const G = shape.graze;
    const A = shape.alert;
    const fit = g * this.grazeFit;
    const up = Math.max(this.alertK, trot * 0.35);
    for (const r of this.neck)
      r.bone.position.copy(r.local).multiplyScalar(1 + shape.stretchNeck * g);
    this.turnEuler(
      "Neck1",
      G[0] * fit + A[0] * up * free + level * 0.6 + nod * 0.5 + x * 0.15,
      y * 0.35,
      0,
    );
    this.turnEuler(
      "Neck2",
      G[1] * fit + A[1] * up * free + level * 0.4 + nod * 0.5 + x * 0.25,
      y * 0.3,
      0,
    );
    this.turnEuler(
      "Head",
      G[2] * fit +
        A[2] * up * free -
        nod +
        work * g +
        x * 0.6 -
        call * (shape.stretch ? 0.16 : 0.28),
      y * 0.35,
      -y * 0.08 + sweep * 0.2 * g,
    );
    const c = time * (shape.root ? 11 : 9.5);
    const chew = this.chewing ? 1 : 0;
    this.pantK = damp(this.pantK, this.pant, 3, dt);
    this.turnEuler(
      "Jaw",
      chew * (0.05 + 0.05 * Math.sin(c)) +
        this.pantK * (0.24 + 0.05 * Math.sin(time * 17)) +
        call * 0.42,
      chew * (shape.root ? 0 : 0.08) * Math.cos(c),
      0,
    );
  }

  private moveSmall(
    dt: number,
    trot: number,
    down: number,
    sit: number,
    u: number,
  ): void {
    const time = this.time;
    const { shape } = this;
    this.blinkAt -= dt;
    this.blink += dt;
    if (this.blinkAt <= 0) {
      this.blink = 0;
      this.blinkAt = 1.5 + Math.random() * 5;
    }
    const shut = Math.max(
      Math.sin(Math.min(1, this.blink / 0.2) * Math.PI),
      this.sleepy * 0.98,
    );
    this.turn(
      this.rest.get("LidL")!,
      q1.setFromAxisAngle(this.lidAxis[0]!, shut * 1.05),
    );
    this.turn(
      this.rest.get("LidR")!,
      q1.setFromAxisAngle(this.lidAxis[1]!, shut * 1.05),
    );

    for (let i = 0; i < 2; i++) {
      const sx = i ? -1 : 1;
      this.flickAt[i]! -= dt;
      this.flick[i]! += dt;
      if (this.flickAt[i]! <= 0) {
        this.flick[i] = 0;
        this.flickAt[i] = 1.2 + Math.random() * 6;
      }
      const t = this.flick[i]! / 0.36;
      const fl = t < 1 ? Math.sin(t * TAU * 1.5) * (1 - t) : 0;
      const back = trot * 0.4 + this.sleepy * 0.2 - this.alertK * 0.35;
      const flap = Math.sin(this.phase * TAU * 2 + 1) * 0.12 * Math.min(1, u);
      this.turnEuler(
        i ? "EarR" : "EarL",
        fl * 0.3 - (shape.stretch ? back * 0.9 : 0),
        sx * (back - fl * 0.5),
        sx * (-shape.droop * (1 - this.alertK) + fl * 0.3 - flap),
      );
    }

    // ---- tail
    this.wagK = damp(this.wagK, this.wag, 4, dt);
    const w = this.wagK;
    for (let i = 1; i <= 4; i++) {
      let x = 0;
      let z = Math.sin(this.phase * TAU - i * 0.5) * 0.06 * Math.min(1, u);
      let y = 0;
      if (shape.tail === "plume") {
        // carried level when it trots, wagging from the root, tucked round when it lies
        const lift = Math.max(trot * 0.55, w * 0.5, this.alertK * 0.45);
        x =
          lift * (i === 1 ? 0.75 : 0.28) +
          sit * (i === 1 ? this.sitAngle + 0.3 : 0.12);
        y = Math.sin(time * 11 - i * 0.7) * w * (i === 1 ? 0.42 : 0.2);
        if (down > 0) {
          y = lerp(y, this.lieSide * 0.45, down);
          x = lerp(x, i < 3 ? 0.12 : 0.22, down);
        }
      } else {
        const shake = Math.max(w, Math.sin(time * 0.7 + 2) > 0.86 ? 1 : 0);
        z += Math.sin(time * 19 - i * 0.6) * 0.16 * shake;
        x = trot * 0.12;
      }
      this.turnEuler(TAIL[i - 1]!, x, y, z);
    }

    const rate = lerp(shape.breath, 2.6, Math.max(trot, this.pantK));
    this.breathT += dt * rate * TAU;
    this.uniforms.uBreath.value =
      (0.5 + 0.5 * Math.sin(this.breathT)) * shape.swell * (1 + 0.6 * trot);
  }
  private breathT = 0;
}

const TAIL = ["Tail1", "Tail2", "Tail3", "Tail4"];
