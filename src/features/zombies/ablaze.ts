import * as THREE from "three";
import { flames, type Flame } from "../effects/flames";
import { smoke } from "../effects/smoke";
import { burningMaterial, newBurn } from "./flesh";

/** A body on fire: it catches where it was struck, spreads, chars, smokes, and flails its arms. */

/** Where flames sit: a share of the way from one bone to the next, size, and how far up it leans. */
const POINTS: [string, string, number, number][] = [
  ["spine_01", "spine_02", 0.3, 0.62],
  ["spine_02", "spine_03", 0.5, 0.74],
  ["spine_03", "neck_01", 0.5, 0.8],
  ["neck_01", "head", 0.9, 0.62],
  ["clavicle_l", "upperarm_l", 0.9, 0.55],
  ["clavicle_r", "upperarm_r", 0.9, 0.55],
  ["upperarm_l", "lowerarm_l", 0.7, 0.44],
  ["upperarm_r", "lowerarm_r", 0.7, 0.44],
  ["lowerarm_l", "hand_l", 0.4, 0.42],
  ["lowerarm_r", "hand_r", 0.4, 0.42],
  ["lowerarm_l", "hand_l", 1, 0.34],
  ["lowerarm_r", "hand_r", 1, 0.34],
  ["thigh_l", "calf_l", 0.25, 0.52],
  ["thigh_r", "calf_r", 0.25, 0.52],
  ["thigh_l", "calf_l", 0.8, 0.46],
  ["thigh_r", "calf_r", 0.8, 0.46],
  ["calf_l", "foot_l", 0.55, 0.38],
  ["calf_r", "foot_r", 0.55, 0.38],
];
/** How fast it runs over the body (m/s). */
const SPREAD = 0.95;
/** Seconds until skin and cloth are black. */
const CHAR = 4.2;
/** Seconds it goes on smoking once the flames are out. */
const SMOULDER = 14;

interface Point {
  from: THREE.Object3D;
  to: THREE.Object3D;
  t: number;
  size: number;
  /** Seconds until the fire gets there. */
  wait: number;
  flame: Flame | null;
}

/** Arms beaten about: which bone swings towards what, and with how much of a will. */
interface Limb {
  bone: THREE.Object3D;
  tip: THREE.Object3D;
  side: 1 | -1;
  lower: boolean;
  base: THREE.Quaternion;
}

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _t = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _p = new THREE.Quaternion();
const _i = new THREE.Quaternion();

export class Ablaze {
  readonly burn = newBurn();
  /** Seconds of flames left. */
  left = 0;
  private points: Point[] = [];
  private limbs: Limb[] = [];
  private black = new Map<THREE.Material, THREE.Material>();
  private swapped: { mesh: THREE.Mesh; was: THREE.Material }[] = [];
  private smoulder = 0;
  private smokeT = 0;
  private wild = 0;
  private turned = false;
  private readonly seed = Math.random() * 50;

  constructor(
    model: THREE.Object3D,
    private meshes: () => THREE.Mesh[],
  ) {
    const b = (n: string) => model.getObjectByName(n);
    for (const [f, t, k, size] of POINTS) {
      const from = b(f);
      const to = b(t);
      if (from && to)
        this.points.push({ from, to, t: k, size, wait: 0, flame: null });
    }
    for (const s of ["l", "r"] as const)
      for (const [n, tip] of [
        ["upperarm_", "lowerarm_"],
        ["lowerarm_", "hand_"],
      ] as const) {
        const bone = b(n + s);
        const end = b(tip + s);
        if (bone && end)
          this.limbs.push({
            bone,
            tip: end,
            side: s === "l" ? 1 : -1,
            lower: n === "lowerarm_",
            base: new THREE.Quaternion(),
          });
      }
  }

  /** Burning, or still smoking. */
  get active(): boolean {
    return this.left > 0 || this.smoulder > 0;
  }

  get charred(): number {
    return this.burn.char.value;
  }

  private place(p: Point, out: THREE.Vector3): THREE.Vector3 {
    out.setFromMatrixPosition(p.from.matrixWorld);
    return out.lerp(_w.setFromMatrixPosition(p.to.matrixWorld), p.t);
  }

  /** Fire at `at` (or everywhere at once), for so many seconds. */
  start(at: THREE.Vector3 | null, seconds: number): void {
    const fresh = this.left <= 0;
    this.left = Math.max(this.left, seconds);
    if (!fresh) return;
    this.wild = 0;
    for (const p of this.points)
      p.wait = at
        ? Math.min(1.8, this.place(p, _v).distanceTo(at) / SPREAD) +
          Math.random() * 0.15
        : Math.random() * 1.1;
    this.blacken();
  }

  /** Materials of its own, that turn to coal. The shaders are ready: see the warm-up. */
  private blacken(): void {
    if (this.swapped.length) return;
    for (const mesh of this.meshes()) {
      const was = mesh.material as THREE.Material;
      let m = this.black.get(was);
      if (!m) this.black.set(was, (m = burningMaterial(was, this.burn)));
      mesh.material = m;
      this.swapped.push({ mesh, was });
    }
  }

  /** The plain materials back, for a moment or for good. */
  peel(): void {
    for (const s of this.swapped) s.mesh.material = s.was;
    this.swapped.length = 0;
  }
  recoat(): void {
    if (this.burn.char.value > 0 || this.left > 0) this.blacken();
  }

  /** `gone`: bones that are no longer there. `wet`: it stands in the water. */
  update(
    dt: number,
    vx: number,
    vz: number,
    far: number,
    gone: (bone: THREE.Object3D) => boolean,
    wet: boolean,
  ): void {
    const { char, glow } = this.burn;
    if (wet && this.left > 0) {
      this.left = 0;
      glow.value *= 0.3;
    }
    if (this.left > 0) {
      this.left -= dt;
      this.wild = Math.min(1, this.wild + dt * 1.6);
      this.smoulder = SMOULDER;
      char.value = Math.min(1, char.value + dt / CHAR);
      glow.value = Math.min(1, glow.value + dt * 0.8);
      const k = Math.min(1, 0.25 + this.left / 2);
      for (const p of this.points) {
        p.wait -= dt;
        if (p.wait > 0 || gone(p.from) || (p.t > 0.5 && gone(p.to))) {
          if (p.flame) p.flame.left = 0;
          p.flame = null;
          continue;
        }
        this.place(p, _v);
        if (!p.flame || p.flame.left <= 0)
          p.flame = flames.light(_v, p.size, 0.8);
        const f = p.flame;
        f.body = this;
        f.at.copy(_v);
        f.vx = vx;
        f.vz = vz;
        f.size = p.size * k;
        f.left = Math.min(0.8, this.left + 0.05);
      }
    } else {
      this.wild = Math.max(0, this.wild - dt);
      this.smoulder -= dt;
      glow.value *= Math.exp(-dt * 0.22);
    }
    this.smokeT -= dt;
    if (this.smokeT > 0 || far > 85) return;
    const on = this.left > 0;
    // fewer and thicker when half the village burns
    const crowd = 1 + Math.max(0, smoke.busy - 300) / 160;
    this.smokeT = (on ? 0.085 : 0.2) * crowd * (0.7 + Math.random() * 0.6);
    const p = this.points[Math.floor(Math.random() * this.points.length)]!;
    if (gone(p.from) || (on && p.wait > 0)) return;
    this.place(p, _v);
    if (on)
      smoke.puff(_v.x, _v.y + 0.35 + Math.random() * 0.25, _v.z, {
        size: 0.2 + Math.random() * 0.12,
        thick: 0.78,
        heat: 1,
        life: 4.2,
      });
    else
      smoke.puff(_v.x, _v.y + 0.05, _v.z, {
        size: 0.13,
        thick: 0.6 * Math.min(1, this.smoulder / 6),
        heat: 0.12,
        life: 3.2,
      });
  }

  /** Beat the air with both arms, on top of the animation. `k`: 0..1. */
  thrash(time: number, yaw: number, k: number): void {
    k *= this.wild;
    if (k < 0.02) return;
    this.turned = true;
    const t = time * 1.15 + this.seed;
    const sin = Math.sin(yaw);
    const cos = Math.cos(yaw);
    for (const l of this.limbs) {
      l.base.copy(l.bone.quaternion);
      const h = t + (l.side > 0 ? 0 : 2.3);
      // left, up, forward: over the head, out, across the face, down over the burning trunk
      let x: number;
      let y: number;
      let z: number;
      if (!l.lower) {
        x = l.side * (0.75 + 0.55 * Math.sin(h * 5.3));
        y = 0.35 + 0.95 * Math.sin(h * 7.1) * Math.sin(h * 1.7 + 1);
        z = 0.35 + 0.7 * Math.sin(h * 6.1 + 2);
      } else {
        x = l.side * (0.15 + 0.9 * Math.sin(h * 8.3 + 1));
        y = 0.45 + 0.9 * Math.sin(h * 9.7);
        z = 0.6 + 0.6 * Math.sin(h * 7.7 + 0.5);
      }
      _t.set(x * cos + z * sin, y, -x * sin + z * cos).normalize();
      l.bone.updateWorldMatrix(true, false);
      l.tip.updateWorldMatrix(false, false);
      _v.setFromMatrixPosition(l.bone.matrixWorld);
      _w.setFromMatrixPosition(l.tip.matrixWorld).sub(_v).normalize();
      _q.setFromUnitVectors(_w, _t);
      _q.slerp(_i.identity(), 1 - 0.85 * k);
      // the turn is in the world; the bone wants it in its parent
      l.bone.parent!.getWorldQuaternion(_p);
      _i.copy(_p).invert();
      l.bone.quaternion.premultiply(_i.multiply(_q).multiply(_p));
      l.bone.updateMatrixWorld(true);
    }
  }

  /** Undo that before the animation is applied again. */
  calm(): void {
    if (!this.turned) return;
    this.turned = false;
    for (const l of this.limbs) l.bone.quaternion.copy(l.base);
  }
  /** The pose is somebody else's from here on. */
  forget(): void {
    this.turned = false;
  }

  /** Its flames, for whatever it leaves behind. */
  handOver(): Flame[] {
    const out: Flame[] = [];
    for (const p of this.points) {
      if (p.flame && p.flame.left > 0) out.push(p.flame);
      p.flame = null;
    }
    return out;
  }

  /** Out, and as good as new. */
  reset(): void {
    this.left = this.smoulder = this.wild = 0;
    for (const f of this.handOver()) f.left = 0;
    this.peel();
    this.turned = false;
    this.burn.char.value = this.burn.glow.value = 0;
  }

  dispose(): void {
    this.reset();
    for (const m of this.black.values()) m.dispose();
    this.black.clear();
  }
}
