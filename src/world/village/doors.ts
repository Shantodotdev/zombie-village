import * as THREE from "three";
import type { GameContext, System } from "../../core/types";
import type RAPIER from "@dimforge/rapier3d-compat";
import { GROUP } from "../../physics/groups";
import { sfx } from "../../player/audio";
import { impact } from "../impact";

/** What the house builder knows about a front door. */
export interface DoorSpec {
  /** Index in HOUSES. */
  house: number;
  /** Boards and ironwork, in world space, closed. */
  mesh: THREE.Mesh;
  /** On the hinge line, at the threshold. */
  hinge: THREE.Vector3;
  /** Middle of the threshold. */
  sill: THREE.Vector3;
  /** Horizontal direction out of the house. */
  out: THREE.Vector3;
  width: number;
  height: number;
}

export const DOOR = {
  health: 560,
  /** Width of the opening swing (rad); doors open inwards. */
  swing: 1.75,
  /** Planks thrown when it gives way. */
  planks: 6,
  plankLife: 40,
};

/** A door nobody opened hangs ajar this long before it slams (s). */
const SLAM_AT = 3.4;

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _one = new THREE.Vector3(1, 1, 1);
const UP = new THREE.Vector3(0, 1, 0);

interface Plank {
  mesh: THREE.Mesh;
  body: RAPIER.RigidBody;
  left: number;
}

/**
 * A front door that can be opened, beaten on and broken down.
 * It never blocks walking: the house footprint does, whoever goes in or out is moved
 * through the opening by the villagers' code.
 */
export class HouseDoor {
  readonly house: number;
  /** Where one stands to knock, or to break in. */
  readonly step: THREE.Vector3;
  /** Just inside the threshold. */
  readonly inside: THREE.Vector3;
  readonly out: THREE.Vector3;
  health = DOOR.health;
  broken = false;
  /** Barred from inside. */
  locked = false;
  private angle = 0;
  private want = 0;
  private shake = 0;
  private planks: Plank[] = [];
  private posed = NaN;
  /** Seconds since nobody opened it; it falls shut at SLAM_AT. */
  private ghost = Infinity;
  private onSlam: (() => void) | null = null;

  constructor(
    private ctx: GameContext,
    readonly spec: DoorSpec,
  ) {
    this.house = spec.house;
    this.out = spec.out;
    this.step = spec.sill.clone().addScaledVector(spec.out, 1.35);
    this.step.y = ctx.terrain.heightAt(this.step.x, this.step.z);
    this.inside = spec.sill.clone().addScaledVector(spec.out, -0.75);
    spec.mesh.matrixAutoUpdate = false;
    this.pose();
  }

  /** 0 = whole, 1 = about to give way. */
  get damage(): number {
    return 1 - Math.max(0, this.health) / DOOR.health;
  }

  open(on: boolean): void {
    if (this.broken || (on && this.want > 0)) return;
    if (!on && this.want === 0) return;
    this.want = on ? DOOR.swing : 0;
    const d = this.ctx.camera.position.distanceTo(this.spec.sill);
    if (d < 40) sfx.doorMove(on, 0.25 / (1 + d * 0.1), this.spec.sill);
  }

  /** A blow from outside. Returns true if this one broke it down. */
  hit(amount: number): boolean {
    if (this.broken) return false;
    this.health -= amount;
    this.shake = 1;
    const at = this.spec.sill;
    const d = this.ctx.camera.position.distanceTo(at);
    sfx.doorHit(1 / (1 + d * 0.045), this.damage, at);
    _v.copy(at).addScaledVector(this.out, 0.1);
    _v.y += 0.9 + Math.random() * 0.6;
    impact.burst("chips", _v, this.out, 3 + Math.round(this.damage * 5));
    if (this.health > 0) return false;
    this.smash();
    return true;
  }

  /** Boards nailed across, from the street side. Closes a broken doorway again. */
  mend(amount: number): void {
    if (this.broken) {
      this.repair();
      this.health = 0;
    }
    this.health = Math.min(DOOR.health, this.health + amount);
    this.shake = 0.5;
    const d = this.ctx.camera.position.distanceTo(this.spec.sill);
    sfx.doorHit(0.55 / (1 + d * 0.05), 0, this.spec.sill);
  }

  /** Drifts open with nobody there and is thrown shut; `shut` is called at that moment. */
  haunt(shut: () => void): boolean {
    if (this.broken || this.want > 0 || this.angle > 0) return false;
    this.ghost = 0;
    this.onSlam = shut;
    return true;
  }

  repair(): void {
    this.health = DOOR.health;
    this.broken = false;
    this.want = this.angle = 0;
    this.ghost = Infinity;
    this.onSlam = null;
    this.spec.mesh.visible = true;
    this.posed = NaN;
  }

  private smash(): void {
    this.broken = true;
    this.spec.mesh.visible = false;
    const { sill, width, height } = this.spec;
    const d = this.ctx.camera.position.distanceTo(sill);
    sfx.doorBreak(1 / (1 + d * 0.03), sill);
    const phys = this.ctx.physics;
    if (!phys) return;
    const R = phys.rapier;
    const side = _v.crossVectors(UP, this.out).normalize().clone();
    const yaw = Math.atan2(this.out.x, this.out.z);
    _q.setFromAxisAngle(UP, yaw);
    const mat = this.spec.mesh.material as THREE.Material;
    const w = width / DOOR.planks;
    for (let i = 0; i < DOOR.planks; i++) {
      const h = height * (0.45 + Math.random() * 0.5);
      const geo = new THREE.BoxGeometry(w * 0.94, h, 0.045);
      dress(geo, this.spec.mesh.geometry);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = mesh.receiveShadow = true;
      this.ctx.scene.add(mesh);
      const off = (i - (DOOR.planks - 1) / 2) * w;
      const y = sill.y + h / 2 + Math.random() * (height - h);
      const push = -(1.2 + Math.random() * 1.6); // inwards, some fall back out
      const k = Math.random() < 0.35 ? -0.7 : 1;
      const body = phys.world.createRigidBody(
        R.RigidBodyDesc.dynamic()
          .setTranslation(
            sill.x + side.x * off + this.out.x * 0.15,
            y,
            sill.z + side.z * off + this.out.z * 0.15,
          )
          .setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w })
          .setLinvel(
            this.out.x * push * -k,
            0.8 + Math.random(),
            this.out.z * push * -k,
          )
          .setAngvel({
            x: (Math.random() - 0.5) * 6,
            y: (Math.random() - 0.5) * 4,
            z: (Math.random() - 0.5) * 6,
          })
          .setAngularDamping(0.6),
      );
      phys.world.createCollider(
        R.ColliderDesc.cuboid(w * 0.47, h / 2, 0.022)
          .setMass(3)
          .setFriction(0.7)
          .setCollisionGroups(GROUP.prop),
        body,
      );
      this.planks.push({ mesh, body, left: DOOR.plankLife });
    }
  }

  private pose(): void {
    const { hinge, mesh } = this.spec;
    const g = this.ghost;
    const ajar =
      g < SLAM_AT
        ? 0.75 * THREE.MathUtils.smoothstep(g, 0, 2.2)
        : 0.75 * Math.max(0, 1 - (g - SLAM_AT) / 0.13);
    const a =
      this.angle +
      ajar +
      (this.shake > 0
        ? Math.sin(this.shake * 40) * 0.035 * this.shake * (1 + this.damage)
        : 0);
    if (a === this.posed) return;
    this.posed = a;
    _q.setFromAxisAngle(UP, a);
    mesh.matrix
      .compose(hinge, _q, _one)
      .multiply(_m.makeTranslation(-hinge.x, -hinge.y, -hinge.z));
    mesh.matrixWorldNeedsUpdate = true;
  }

  update(dt: number): void {
    if (!this.broken) {
      if (this.ghost < 10) {
        this.ghost += dt;
        if (this.onSlam && this.ghost > SLAM_AT + 0.12) {
          this.onSlam();
          this.onSlam = null;
          this.shake = 0.6;
        }
      }
      this.angle += (this.want - this.angle) * Math.min(1, dt * 5);
      if (Math.abs(this.want - this.angle) < 0.004) this.angle = this.want;
      this.shake = Math.max(0, this.shake - dt * 2.6);
      this.pose();
    }
    for (let i = this.planks.length - 1; i >= 0; i--) {
      const p = this.planks[i]!;
      p.left -= dt;
      if (p.left <= 0) {
        this.ctx.physics?.remove(p.body);
        p.mesh.removeFromParent();
        p.mesh.geometry.dispose();
        this.planks.splice(i, 1);
        continue;
      }
      if (p.body.isSleeping()) continue;
      const t = p.body.translation();
      const r = p.body.rotation();
      p.mesh.position.set(t.x, t.y, t.z);
      p.mesh.quaternion.set(r.x, r.y, r.z, r.w);
    }
  }
}

/** Give a plain box the vertex attributes the building material reads. */
function dress(box: THREE.BufferGeometry, like: THREE.BufferGeometry): void {
  const n = box.getAttribute("position").count;
  for (const name of Object.keys(like.attributes)) {
    if (box.getAttribute(name)) continue;
    const src = like.getAttribute(name);
    const k = src.itemSize;
    const a = new Float32Array(n * k);
    for (let i = 0; i < n; i++)
      for (let j = 0; j < k; j++)
        a[i * k + j] = src.array[j]! / (src.normalized ? 255 : 1);
    box.setAttribute(name, new THREE.BufferAttribute(a, k));
  }
}

/** Filled by the house builder, read by createDoors. */
export const doorSpecs: DoorSpec[] = [];

export interface Doors extends System {
  list: HouseDoor[];
  /** The door of a house, if it has one. */
  of(house: number): HouseDoor | undefined;
}

export async function createDoors(ctx: GameContext): Promise<Doors> {
  const list = doorSpecs.map((s) => new HouseDoor(ctx, s));
  return {
    list,
    of: (house) => list.find((d) => d.house === house),
    update(dt) {
      if (dt <= 0) return;
      for (const d of list) d.update(dt);
    },
  };
}
