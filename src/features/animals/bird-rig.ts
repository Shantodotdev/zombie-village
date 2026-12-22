import * as THREE from "three";
import type { TerrainQuery } from "../../core/types";
import { PART, POSE_STATE, type BirdShape } from "./bird-model";

/**
 * The body of one bird. The caller moves it about and says what it is doing (the public
 * fields); this file turns that into joints: planted feet, a head that stays put in space
 * between two nods, a neck that bends after it, and wings.
 */

const { clamp, damp, lerp, smoothstep } = THREE.MathUtils;
const V = () => new THREE.Vector3();
const Q = () => new THREE.Quaternion();
const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);

const qBody = Q();
const qInv = Q();
const qHead = Q();
const qA = Q();
const qB = Q();
const qP = Q();
const IDENT = Q();
const pBody = V();
const v1 = V();
const v2 = V();
const v3 = V();
const v4 = V();
const v5 = V();
const mBody = new THREE.Matrix4();
const mPart = new THREE.Matrix4();
const mAll = new THREE.Matrix4();
const SIDES = [1, -1] as const;
const ONE = new THREE.Vector3(1, 1, 1);

const rand = (a: number, b: number) => a + Math.random() * (b - a);
/** 0..1..0 over x = 0..1 */
const bump = (x: number) => (x <= 0 || x >= 1 ? 0 : Math.sin(Math.PI * x) ** 2);

interface Foot {
  /** On the ground, world space. */
  at: THREE.Vector3;
  from: THREE.Vector3;
  yaw: number;
  /** 0..1 while in the air, -1 while planted. */
  swing: number;
  side: 1 | -1;
}

export class BirdRig {
  // ---- where it is; set by the caller
  x = 0;
  z = 0;
  yaw = 0;
  /** Forward speed, m/s. */
  v = 0;
  /** Metres off the ground (a hop). */
  air = 0;
  /** 1 = afloat. */
  swim = 0;
  /** Height of the water it swims on. */
  water = 0;

  // ---- what it does, 0..1
  /** Head down at the ground, pecking. */
  feed = 0;
  /** Neck stretched. */
  alert = 0;
  /** Sitting on its legs. */
  sit = 0;
  /** Head drawn in or tucked away, eyes shut. */
  sleep = 0;
  /** Beak in the feathers of the left (1) or right (-1) wing. */
  preen = 0;
  /** Duck: tail up, head under water. */
  upend = 0;
  /** Beating wings. */
  flap = 0;
  /** Rolling in the dust. */
  dust = 0;
  /** Something worth looking at. */
  readonly look = V();
  lookOn = false;

  readonly scale: number;
  clock = rand(0, 100);
  private duck: boolean;
  private legA: number;
  private legB: number;
  private fold: number;
  private s = {
    feed: 0,
    alert: 0,
    sit: 0,
    sleep: 0,
    preen: 0,
    upend: 0,
    open: 0,
    dust: 0,
    pitch: 0,
    roll: 0,
    lean: 0,
    y: 0,
  };
  private feet: [Foot, Foot];
  private phase = 0;
  /** Head in world space, and the turn of the gaze. */
  private head = V();
  private thrust = false;
  private gaze = { yaw: 0, pitch: 0, roll: 0, ty: 0, tp: 0, tr: 0, next: 0 };
  private peck = { t: 9, next: 0, left: 0, at: 0 };
  private scratch = { t: 9, side: 1 };
  private blink = { t: 9, next: 2 };
  private callT = 9;
  private crowT = 9;
  private shakeT = 9;
  private wattle = { a: 0, v: 0 };
  private beat = 0;
  private fresh = true;

  constructor(
    private shape: BirdShape,
    private out: Float32Array,
    private at: number,
    private terrain: Pick<TerrainQuery, "heightAt">,
    kind: "hen" | "rooster" | "duck",
    scale: number,
  ) {
    this.scale = scale;
    this.duck = kind === "duck";
    const j = shape.joints;
    this.legA = j[PART.drumL]!.distanceTo(j[PART.shankL]!);
    this.legB = j[PART.shankL]!.distanceTo(j[PART.footL]!);
    // sitting: the belly comes down to the ground
    this.fold = kind === "hen" ? 0.12 : kind === "rooster" ? 0.178 : 0.08;
    const foot = (side: 1 | -1): Foot => ({
      at: V(),
      from: V(),
      yaw: 0,
      swing: -1,
      side,
    });
    this.feet = [foot(1), foot(-1)];
  }

  /** The beak opens and the throat works. */
  call(): void {
    this.callT = 0;
  }
  crow(): void {
    this.crowT = 0;
  }
  get crowing(): boolean {
    return this.crowT < 2.3;
  }
  /** Shakes its feathers into place. */
  shake(): void {
    this.shakeT = 0;
  }
  /** Rakes the ground, one foot after the other. */
  rake(): void {
    if (this.scratch.t > 1.6) {
      this.scratch.t = 0;
      this.scratch.side = Math.random() < 0.5 ? 1 : -1;
    }
  }
  /** Where the tip of the beak was last posed. */
  readonly beakAt = V();

  /** Local (rest pose) point to world space, with the body as it now is. */
  private world(p: THREE.Vector3): THREE.Vector3 {
    return p.applyMatrix4(mBody);
  }

  private put(part: number, now: THREE.Vector3, q: THREE.Quaternion): void {
    const r = this.shape.joints[part]!;
    mPart.compose(now, q, ONE);
    mAll.multiplyMatrices(mBody, mPart);
    const e = mAll.elements;
    const o = this.out;
    let k = this.at + part * 12;
    for (let row = 0; row < 3; row++) {
      const a = e[row]!;
      const b = e[row + 4]!;
      const c = e[row + 8]!;
      o[k++] = a;
      o[k++] = b;
      o[k++] = c;
      o[k++] = e[row + 12]! - a * r.x - b * r.y - c * r.z;
    }
  }

  update(dt: number): void {
    const s = this.s;
    const j = this.shape.joints;
    const k = this.scale;
    const duck = this.duck;
    const now = this.fresh ? 1e3 : dt;
    this.clock += dt;
    const t = this.clock;
    const ease = (key: keyof typeof s, to: number, rate: number) =>
      (s[key] = damp(s[key], to, rate, now));
    ease("feed", this.feed, 7);
    ease("alert", this.alert, 8);
    ease("sit", this.sit, 2.6);
    ease("sleep", this.sleep, 1.6);
    ease("preen", this.preen, 4.5);
    ease("upend", this.upend, 3.4);
    ease("dust", this.dust, 3);
    ease("open", this.flap > 0.05 ? 1 : 0, this.flap > 0.05 ? 16 : 7);
    this.callT += dt;
    this.crowT += dt;
    this.shakeT += dt;
    const crow =
      smoothstep(this.crowT, 0, 0.35) * (1 - smoothstep(this.crowT, 1.9, 2.3));
    const shake =
      this.shakeT < 0.9
        ? Math.sin(this.shakeT * 52) * bump(this.shakeT / 0.9)
        : 0;

    // ---------------------------------------------------------- body
    const fwdX = Math.sin(this.yaw);
    const fwdZ = Math.cos(this.yaw);
    const reach = 0.11 * k;
    const gA = this.terrain.heightAt(
      this.x + fwdX * reach,
      this.z + fwdZ * reach,
    );
    const gB = this.terrain.heightAt(
      this.x - fwdX * reach,
      this.z - fwdZ * reach,
    );
    const ground = (gA + gB) / 2;
    const slope = Math.atan2(gA - gB, 2 * reach) * 0.45 * (1 - this.swim);
    const run = smoothstep(this.v, 0.8, 2.2) * (1 - this.swim);
    const wave = Math.sin(this.phase * Math.PI * 4);
    const sway = Math.sin(this.phase * Math.PI * 2);
    const float = 0.135 * k;
    const bobble =
      this.swim * (0.004 * Math.sin(t * 1.7) + 0.003 * Math.sin(t * 2.9));
    const y = lerp(
      ground + this.air - s.sit * this.fold * k,
      this.water - float + bobble - s.upend * 0.045 * k,
      this.swim,
    );
    s.y = this.fresh || this.air > 0.01 ? y : damp(s.y, y, 22, dt);
    const stand = duck ? -0.16 * (1 - this.swim) * (1 - s.sit) : 0;
    const pitch =
      stand -
      slope +
      s.feed * (duck ? 0.34 : 0.5) * (1 - this.swim) +
      s.feed * this.swim * 0.16 +
      s.upend * 1.5 +
      run * (duck ? 0.05 : -0.05) -
      crow * 0.42 -
      s.alert * (duck ? 0.1 : 0.09) +
      s.sleep * -0.03 +
      this.swim * -0.03 * clamp(this.v, 0, 1.2) +
      s.open * -0.12;
    s.pitch = this.fresh ? pitch : damp(s.pitch, pitch, 14, dt);
    const waddle = duck ? 0.11 : 0.025;
    s.roll =
      sway * waddle * smoothstep(this.v, 0.02, 0.2) * (1 - this.swim) +
      s.dust * (0.5 + 0.22 * Math.sin(t * 9)) +
      s.preen * -0.05 +
      shake * 0.1 +
      this.swim * 0.02 * Math.sin(t * 1.3);
    const twist =
      sway * (duck ? 0.09 : 0.035) * (1 - this.swim) * Math.min(1, this.v * 4) +
      shake * 0.07;
    qBody.setFromAxisAngle(Y, this.yaw + twist);
    qBody.multiply(qA.setFromAxisAngle(X, s.pitch));
    qBody.multiply(qA.setFromAxisAngle(Z, s.roll));
    // the body turns about the hips
    const hip = j[PART.body]!;
    pBody.set(this.x, s.y + hip.y * k, this.z);
    pBody.y += Math.abs(wave) * 0.004 * (1 - this.swim) * Math.min(1, this.v);
    v1.copy(hip).multiplyScalar(-k).applyQuaternion(qBody);
    pBody.add(v1);
    mBody.compose(pBody, qBody, v2.setScalar(k));
    qInv.copy(qBody).invert();

    const breathe =
      1 + 0.012 * Math.sin(t * lerp(4.4, 2, s.sleep)) * (1 + 0.8 * s.sleep);
    this.put(PART.body, hip, IDENT);
    {
      // flanks swell with the breath
      const o = this.out;
      const a = this.at;
      for (let row = 0; row < 3; row++) o[a + row * 4]! *= breathe;
    }

    this.legs(dt, fwdX, fwdZ, ground);
    this.neck(dt, fwdX, fwdZ, crow, shake, ground);

    // ---------------------------------------------------------- tail
    const wag =
      duck && this.swim > 0.5
        ? Math.max(0, Math.sin(t * 0.37)) ** 12 * Math.sin(t * 30) * 0.3
        : 0;
    qA.setFromAxisAngle(
      X,
      s.alert * -0.12 +
        s.sit * (duck ? 0 : 0.12) +
        crow * 0.35 -
        s.pitch * (1 - s.upend) * 0.3 +
        wave * 0.04 * Math.min(1, this.v) +
        run * -0.15,
    );
    qB.setFromAxisAngle(Y, wag + shake * 0.25 + s.preen * 0.12);
    this.put(PART.tail, j[PART.tail]!, qA.multiply(qB));

    // ---------------------------------------------------------- wings
    this.beat += dt * lerp(11, 15, this.flap) * Math.PI * (duck ? 1 : 1.15);
    const beat = Math.sin(this.beat);
    for (const side of SIDES) {
      const part = side > 0 ? PART.wingL : PART.wingR;
      const lift =
        s.open * (0.25 + beat * 0.95) +
        (1 - s.open) *
          (0.03 * Math.abs(shake) +
            s.dust * (0.35 + 0.3 * Math.sin(t * 11 + side)) +
            crow * 0.16 * (1 + 0.5 * Math.sin(t * 16)) +
            Math.max(0, s.preen * side) * 0.16);
      qA.setFromAxisAngle(Z, side * lift);
      qB.setFromAxisAngle(X, s.open * (0.35 * Math.cos(this.beat) - 0.15));
      this.put(part, j[part]!, qA.multiply(qB));
    }

    // ---------------------------------------------------------- lids
    const b = this.blink;
    b.t += dt;
    if ((b.next -= dt) <= 0) {
      b.t = 0;
      b.next = rand(0.8, 5);
    }
    const o = this.at + POSE_STATE;
    this.out[o] = s.open;
    this.out[o + 1] = Math.max(
      bump(b.t / 0.17),
      smoothstep(s.sleep, 0.5, 0.95),
      s.dust * 0.4,
    );
    this.fresh = false;
  }

  // -------------------------------------------------------------- legs

  private home(f: Foot, lead: number, out: THREE.Vector3): THREE.Vector3 {
    const j = this.shape.joints[PART.footL]!;
    const k = this.scale;
    const side = f.side * j.x * k * (this.duck ? 0.9 : 0.82);
    const c = Math.cos(this.yaw);
    const n = Math.sin(this.yaw);
    const ahead = j.z * k + lead;
    out.set(this.x + c * side + n * ahead, 0, this.z - n * side + c * ahead);
    out.y = this.terrain.heightAt(out.x, out.z);
    return out;
  }

  private legs(dt: number, fx: number, fz: number, ground: number): void {
    const s = this.s;
    const k = this.scale;
    const j = this.shape.joints;
    const ankle = j[PART.footL]!.y * k;
    const speed = Math.abs(this.v);
    const stride = clamp(0.13 + speed * 0.17, 0.15, 0.62) * k;
    const airborne = this.air > 0.02;
    const loose = this.swim > 0.5 || airborne || s.sit > 0.4 || this.fresh;
    const stance = lerp(0.66, 0.42, smoothstep(speed, 0.5, 2.4));

    // feet that got left behind step even when the bird stands still
    let rate = speed / stride;
    if (speed < 0.12 && !loose) {
      let off = 0;
      for (const f of this.feet) {
        this.home(f, 0, v1);
        off = Math.max(off, Math.hypot(v1.x - f.at.x, v1.z - f.at.z));
      }
      const busy = this.feet[0].swing >= 0 || this.feet[1].swing >= 0;
      rate = off > 0.028 || busy ? Math.max(rate, 2.2) : 0;
    }
    if (this.swim > 0.5) rate = 0.9 + Math.min(speed, 1.2) * 1.9;
    this.phase = (this.phase + rate * dt) % 1;
    this.scratch.t += dt;

    for (const f of this.feet) {
      const left = f.side > 0;
      const p = (this.phase + (left ? 0 : 0.5)) % 1;
      let raise = 0;
      let curl = 0;
      let tip = 0;
      if (loose) {
        this.home(f, 0, f.at);
        f.from.copy(f.at);
        f.yaw = this.yaw;
        f.swing = -1;
      } else if (p < stance || rate === 0) {
        if (f.swing >= 0) {
          f.swing = -1;
          f.at.copy(v2.copy(f.at));
        }
        const far = this.home(f, 0, v1).distanceToSquared(f.at);
        if (far > (stride * 0.9) ** 2 + 0.01) f.at.copy(v1);
        f.from.copy(f.at);
        tip = smoothstep(p / stance, 0.72, 1) * Math.min(1, speed * 3);
      } else {
        const q = (p - stance) / (1 - stance);
        if (f.swing < 0) f.from.copy(f.at);
        f.swing = q;
        this.home(
          f,
          (this.v * stance * stride) / Math.max(speed, 0.05) / 2,
          v1,
        );
        const e = q * q * (3 - 2 * q);
        f.at.lerpVectors(f.from, v1, e);
        f.yaw = this.yaw;
        raise = Math.sin(Math.PI * q) * lerp(0.03, 0.07, Math.min(speed, 1));
        curl = Math.sin(Math.PI * Math.min(1, q * 1.15));
        tip = (1 - q) * 0.8 - q * 0.25;
      }
      // the ankle in world space
      v3.copy(f.at);
      v3.y += ankle + raise * k;
      let pitch = tip * 0.75;
      if (this.swim > 0.5) {
        // paddling: slow forward, quick push back with the web spread
        const a = p * Math.PI * 2;
        const push = Math.min(1, 0.35 + speed);
        v3.set(f.side * 0.045, 0.045, -0.035 + Math.cos(a) * 0.045 * push);
        v3.y += Math.sin(a) * 0.015;
        this.world(v3);
        pitch = 0.7 + 0.6 * Math.cos(a + 0.8);
        curl = Math.max(0, Math.sin(a));
        f.yaw = this.yaw;
      } else if (airborne) {
        v3.copy(j[left ? PART.footL : PART.footR]!);
        v3.y += 0.045;
        v3.z -= 0.03 + 0.02 * Math.sin(this.clock * 21 + f.side);
        this.world(v3);
        pitch = 0.9;
        curl = 0.8;
      } else if (s.sit > 0.01) {
        v3.x = lerp(v3.x, this.x + fx * 0.05 * k + fz * f.side * 0.03, s.sit);
        v3.z = lerp(v3.z, this.z + fz * 0.05 * k - fx * f.side * 0.03, s.sit);
        v3.y = lerp(v3.y, ground + ankle * 0.7, s.sit);
      }
      const rake =
        this.scratch.t * 1.9 - (this.scratch.side === f.side ? 0 : 1);
      if (rake > 0 && rake < 1 && !loose && speed < 0.15) {
        // reach forward, then rake back over the ground
        const go = rake < 0.35 ? rake / 0.35 : 1 - (rake - 0.35) / 0.65;
        const back = rake < 0.35 ? 0 : bump((rake - 0.35) / 0.65);
        const d = (go * 0.045 - back * 0.075) * k;
        v3.x += fx * d;
        v3.z += fz * d;
        v3.y += (rake < 0.35 ? go * 0.05 : (1 - rake) * 0.02 + 0.002) * k;
        curl = rake < 0.35 ? go : 0.35;
        pitch = back * 0.6;
      }

      // knee and hock, in the space of the body
      const drum = left ? PART.drumL : PART.drumR;
      const shank = left ? PART.shankL : PART.shankR;
      const foot = left ? PART.footL : PART.footR;
      const toes = left ? PART.toesL : PART.toesR;
      v3.sub(pBody).applyQuaternion(qInv).divideScalar(k);
      const knee = j[drum]!;
      v4.subVectors(v3, knee);
      const a = this.legA;
      const b = this.legB;
      let d = v4.length();
      const max = (a + b) * 0.985;
      if (d > max) {
        v4.multiplyScalar(max / d);
        v3.copy(knee).add(v4);
        d = max;
      }
      d = Math.max(d, Math.abs(a - b) + 0.012);
      v4.normalize();
      const along = (a * a - b * b + d * d) / (2 * d);
      const out = Math.sqrt(Math.max(0, a * a - along * along));
      v5.set(0, 0, -1).addScaledVector(v4, v4.z).normalize();
      v5.multiplyScalar(out).addScaledVector(v4, along).add(knee); // hock
      v1.subVectors(j[shank]!, knee).normalize();
      v2.subVectors(v5, knee).normalize();
      this.put(drum, knee, qA.setFromUnitVectors(v1, v2));
      v1.subVectors(j[foot]!, j[shank]!).normalize();
      v2.subVectors(v3, v5).normalize();
      this.put(shank, v5, qA.setFromUnitVectors(v1, v2));
      qA.copy(qInv)
        .multiply(qB.setFromAxisAngle(Y, f.yaw))
        .multiply(qP.setFromAxisAngle(X, pitch));
      this.put(foot, v3, qA);
      v1.subVectors(j[toes]!, j[foot]!).applyQuaternion(qA).add(v3);
      // toes stay flat while the heel rises, and close in the air
      qA.multiply(
        qB.setFromAxisAngle(X, f.swing < 0 && !loose ? -pitch : curl * 1.1),
      );
      this.put(toes, v1, qA);
    }
  }

  // -------------------------------------------------------------- neck and head

  private neck(
    dt: number,
    fx: number,
    fz: number,
    crow: number,
    shake: number,
    ground: number,
  ): void {
    const s = this.s;
    const j = this.shape.joints;
    const k = this.scale;
    const duck = this.duck;
    const t = this.clock;
    const rest = j[PART.head]!;
    const tall = rest.y - this.shape.neckBase.y;

    // ---- quick turns of the head
    const g = this.gaze;
    g.next -= dt;
    if (g.next <= 0) {
      const calm = s.sleep > 0.3 ? 0 : 1;
      g.next = rand(0.25, 1.7) * (duck ? 1.6 : 1);
      g.ty = rand(-1, 1) * (this.v > 0.3 ? 0.35 : 0.95) * calm;
      g.tp = rand(-0.2, 0.18) * calm;
      g.tr = (Math.random() < 0.35 ? rand(-0.4, 0.4) : 0) * calm;
    }
    let wantYaw = g.ty;
    let wantPitch = g.tp;
    if (this.lookOn && s.feed < 0.4) {
      const lx = this.look.x - this.x;
      const lz = this.look.z - this.z;
      const a = Math.atan2(lx, lz) - this.yaw;
      // birds look with one eye, so the head points past the thing
      const rel = Math.atan2(Math.sin(a), Math.cos(a));
      wantYaw = clamp(rel - Math.sign(rel || 1) * 0.55, -1.5, 1.5) + g.ty * 0.2;
      wantPitch = clamp(
        -Math.atan2(this.look.y - s.y - 0.35, Math.hypot(lx, lz)) * 0.5,
        -0.5,
        0.4,
      );
    }
    if (this.crowT < 2.3) {
      wantYaw *= 1 - crow;
      wantPitch = lerp(wantPitch, -0.55, crow);
    }
    const quick = duck ? 11 : 20;
    g.yaw = damp(g.yaw, wantYaw, quick, dt);
    g.pitch = damp(g.pitch, wantPitch, quick, dt);
    g.roll = damp(g.roll, g.tr, quick, dt);

    // ---- pecks: bursts of quick strokes with a pause to swallow or look
    const pk = this.peck;
    pk.t += dt;
    if (this.feed > 0.5 && s.feed > 0.75) {
      pk.next -= dt;
      if (pk.next <= 0) {
        pk.t = 0;
        if (pk.left-- > 0) pk.next = rand(0.26, 0.42);
        else {
          pk.left = Math.floor(rand(1, 6));
          pk.next = rand(0.5, 1.6);
        }
        pk.at = rand(-1, 1);
      }
    }
    const dip = bump(pk.t / 0.24);

    // ---- where the head wants to be, in the space of the body (rest pose)
    const p = v1.copy(rest);
    p.y += s.alert * tall * (duck ? 0.26 : 0.17) + crow * tall * 0.34;
    p.z += crow * 0.02 - s.alert * 0.008;
    if (duck) {
      // afloat and at ease the neck is folded down
      const ease = (1 - s.alert) * (1 - s.feed) * (0.35 + 0.45 * this.swim);
      p.y -= ease * tall * 0.42;
      p.z -= ease * 0.012;
    }
    const drawn = Math.max(s.sleep, s.sit * 0.55 * (1 - s.alert));
    if (!duck) {
      p.y -= drawn * tall * 0.62;
      p.z -= drawn * 0.022;
    }
    qHead.setFromAxisAngle(Y, g.yaw * (1 - s.sleep));
    qHead.multiply(
      qA.setFromAxisAngle(X, g.pitch - s.pitch * (1 - s.upend) + s.sleep * 0.3),
    );
    qHead.multiply(qA.setFromAxisAngle(Z, g.roll - s.roll * 0.8));
    this.world(p);

    // ---- the head keeps its place in space while the body walks on
    const h = this.head;
    const ahead = (p.x - h.x) * fx + (p.z - h.z) * fz;
    const step = clamp(0.035 + this.v * 0.045, 0.035, 0.07) * k;
    const nod =
      !duck || this.swim < 0.5
        ? (1 - smoothstep(this.v, 1.1, 1.8)) * (duck ? 0.6 : 1)
        : 0;
    if (this.fresh || h.distanceToSquared(p) > 0.05) h.copy(p);
    else {
      if (this.thrust ? ahead < -step * 0.42 : ahead > step * 0.5)
        this.thrust = !this.thrust;
      const go = this.thrust ? step * 0.55 : 0;
      const kx = this.thrust
        ? 34
        : 34 * (1 - nod * smoothstep(this.v, 0.03, 0.12));
      h.x = damp(h.x, p.x + fx * go * nod, Math.max(kx, 0.4), dt);
      h.z = damp(h.z, p.z + fz * go * nod, Math.max(kx, 0.4), dt);
      // sideways it follows, or turning would leave it behind
      const lat = (p.x - h.x) * fz - (p.z - h.z) * fx;
      const l = lat * (1 - Math.exp(-12 * dt));
      h.x += fz * l;
      h.z -= fx * l;
      h.y = damp(h.y, p.y, 18, dt);
    }
    p.copy(h).sub(pBody).applyQuaternion(qInv).divideScalar(k);

    // ---- feeding: the beak goes to the ground (or just under water)
    const feed = Math.max(s.feed, 0);
    if (feed > 0.01) {
      const down = duck ? 0.95 : 1.05 + 0.25 * dip;
      const hover = duck
        ? 0.004 + 0.008 * Math.sin(t * 17) * (1 - this.swim)
        : lerp(0.05, -0.002, dip) + 0.02 * (1 - bump(Math.min(pk.t, 0.5)));
      const front = (duck ? 0.235 : 0.205) + 0.012 * pk.at;
      const side = pk.at * 0.035 + (duck ? 0.05 * Math.sin(t * 1.4) : 0);
      v2.set(
        this.x + (fx * front + fz * side) * k,
        0,
        this.z + (fz * front - fx * side) * k,
      );
      v2.y =
        this.swim > 0.5
          ? this.water - 0.05 * k
          : this.terrain.heightAt(v2.x, v2.z) + hover * k;
      if (this.swim < 0.5) v2.y = Math.max(v2.y, ground - 0.05);
      v2.sub(pBody).applyQuaternion(qInv).divideScalar(k);
      qB.setFromAxisAngle(Y, pk.at * 0.25);
      qB.multiply(qA.setFromAxisAngle(X, down - s.pitch));
      v3.subVectors(this.shape.beak, rest).applyQuaternion(qB);
      v2.sub(v3);
      const e = smoothstep(feed, 0, 1);
      p.lerp(v2, e);
      p.z += 0.03 * bump(e);
      qHead.slerp(qB, e);
    }
    // ---- tail up: neck straight down into the pond
    if (s.upend > 0.01) {
      v2.copy(rest);
      v2.y -= 0.03;
      v2.z += 0.09 + 0.012 * Math.sin(t * 6);
      p.lerp(v2, s.upend);
      qHead.slerp(
        qB.setFromAxisAngle(X, 0.25 + 0.2 * Math.sin(t * 5)),
        s.upend,
      );
    }
    // ---- beak in the feathers
    const pre = Math.abs(s.preen);
    const tuck = duck ? s.sleep : 0;
    if (pre > 0.01 || tuck > 0.01) {
      const side = tuck > pre ? 1 : Math.sign(s.preen);
      const w = j[PART.wingL]!;
      const nib = Math.sin(t * 23) * Math.max(0, Math.sin(t * 1.9));
      if (tuck > pre) v2.set(w.x * 0.42, w.y + 0.058, w.z - 0.012);
      else
        v2.set(
          side * (w.x + 0.036),
          w.y + 0.022 + 0.014 * Math.sin(t * 0.9) + nib * 0.004,
          w.z - 0.012 + 0.03 * Math.sin(t * 0.57),
        );
      const turn = tuck > pre ? 2.72 : 2.35 + 0.22 * Math.sin(t * 0.57);
      qB.setFromAxisAngle(Y, side * turn);
      qB.multiply(
        qA.setFromAxisAngle(X, tuck > pre ? 0.34 : 0.75 + 0.12 * nib),
      );
      const e = Math.max(pre, tuck);
      // round the shoulder, not through the chest
      v3.copy(rest);
      v3.x += side * 0.075;
      v3.y += 0.01;
      const m = 1 - e;
      p.multiplyScalar(m * m)
        .addScaledVector(v3, 2 * m * e)
        .addScaledVector(v2, e * e);
      // by way of the side: the short way round would be through the back
      qP.setFromAxisAngle(Y, side * 1.4);
      if (e < 0.5) qHead.slerp(qP, e * 2);
      else qHead.copy(qP).slerp(qB, e * 2 - 1);
    }
    qHead.multiply(qA.setFromAxisAngle(Z, shake * 0.7));

    // ---- the neck: a curve from the chest to the skull
    const base = this.shape.neckBase;
    v2.subVectors(j[PART.neck1]!, base).normalize(); // direction at the chest
    v3.set(0, 0.86, 0.5).normalize().applyQuaternion(qHead); // and into the skull
    const len = Math.max(p.distanceTo(base), 0.05);
    const k0 = len * (0.42 - 0.2 * Math.max(pre, tuck));
    const k1 = len * 0.34;
    for (let i = 0; i < 3; i++) {
      const part = PART.neck1 + i;
      const r = j[part]!;
      const u =
        (r.distanceTo(base) / rest.distanceTo(base)) * (i === 0 ? 0.96 : 1);
      const m = 1 - u;
      const c0 = m * m * m;
      const c1 = 3 * m * m * u;
      const c2 = 3 * m * u * u;
      const c3 = u * u * u;
      v4.copy(base)
        .multiplyScalar(c0 + c1)
        .addScaledVector(v2, c1 * k0)
        .addScaledVector(p, c2 + c3)
        .addScaledVector(v3, -c2 * k1);
      // direction of the curve here, against the same at rest
      v5.copy(v2)
        .multiplyScalar(3 * m * m * k0 - 0)
        .addScaledVector(v3, 3 * u * u * k1);
      const q = 6 * m * u;
      v5.x += q * (p.x - v3.x * k1 - base.x - v2.x * k0);
      v5.y += q * (p.y - v3.y * k1 - base.y - v2.y * k0);
      v5.z += q * (p.z - v3.z * k1 - base.z - v2.z * k0);
      v5.normalize();
      const turn = 0.12 + 0.68 * u;
      qA.copy(IDENT).slerp(qHead, turn);
      REST[i]!.copy(j[part + 1]!)
        .sub(i === 0 ? base : j[part - 1]!)
        .normalize();
      const now = V5B.copy(REST[i]!).applyQuaternion(qA);
      qB.setFromUnitVectors(now, v5).multiply(qA);
      this.put(part, v4, qB);
    }
    this.put(PART.head, p, qHead);

    // ---- beak and wattles hang on the head
    const talk =
      this.callT < 0.45 ? bump(this.callT / 0.45) * 0.32 : crow * 0.5;
    const nibble = s.feed > 0.6 && dip === 0 && pk.t < 0.6 ? 0.12 : 0;
    const open = Math.max(
      talk,
      nibble * (0.5 + 0.5 * Math.sin(t * 40)),
      duck ? s.feed * 0.14 * (1 + Math.sin(t * 26)) : 0,
    );
    v2.subVectors(j[PART.jaw]!, rest).applyQuaternion(qHead).add(p);
    qA.copy(qHead).multiply(qB.setFromAxisAngle(X, open));
    this.put(PART.jaw, v2, qA);
    this.beakAt.copy(this.shape.beak).sub(rest).applyQuaternion(qHead).add(p);
    this.world(this.beakAt);

    // a small pendulum
    const w = this.wattle;
    v3.set(0, -1, 0)
      .applyQuaternion(qInv)
      .applyQuaternion(qB.copy(qHead).invert());
    const hang = clamp(Math.atan2(-v3.z, Math.max(-v3.y, 0.2)), -0.9, 0.9);
    w.v += ((hang + g.yaw * 0.1 - w.a) * 160 - w.v * 9) * Math.min(dt, 0.03);
    w.a = clamp(w.a + w.v * Math.min(dt, 0.03), -1.2, 1.2);
    v2.subVectors(j[PART.wattle]!, rest).applyQuaternion(qHead).add(p);
    qA.copy(qHead).multiply(qB.setFromAxisAngle(X, w.a));
    this.put(PART.wattle, v2, qA);
  }
}

const REST = [V(), V(), V()];
const V5B = V();
