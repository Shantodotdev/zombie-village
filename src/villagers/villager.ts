import * as THREE from "three";
import { clone } from "three/examples/jsm/utils/SkeletonUtils.js";
import type { GameContext } from "../core/types";
import type { HerdMember } from "../animals/cows";
import type { HouseDoor } from "../world/village/doors";
import type { Ragdoll } from "../physics/ragdoll";
import type { Prey } from "../zombies/prey";
import { sfx } from "../player/audio";
import { fitTool, type Body } from "./models";
import type { Act, Person, Spot, Tool } from "./roster";

export const LIFE = {
  health: 100,
  /** Runs for it when a zombie is this close (m). */
  fear: 13,
  followGap: 2.6,
  followSpeed: 4.4,
  radius: 0.3,
  /** Seconds to step through a door. */
  doorway: 1.1,
  /** Pause between two cries (s). */
  cry: 2.4,
};

export type State =
  | "busy"
  | "walk"
  | "home" // on the way in, unhurried
  | "flee"
  | "enter"
  | "inside"
  | "exit"
  | "wait" // out after the bell, needs fetching
  | "follow"
  | "dead";

/** Facts and services shared by all villagers (owned by villagers.ts). */
export interface World {
  ctx: GameContext;
  now: number;
  night: boolean;
  people: Villager[];
  /** Nearest living zombie within `r`, or null. */
  threat(x: number, z: number, r: number): THREE.Vector3 | null;
  /** Nearest home that still has a door, the own one first. */
  refuge(v: Villager): HouseDoor | null;
  died(v: Villager): void;
}

const _way = { x: 0, z: 0 };
const _v = new THREE.Vector3();
const _axis = new THREE.Vector3();
const _pq = new THREE.Quaternion();
const _tq = new THREE.Quaternion();

function turn(from: number, to: number, most: number): number {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return from + Math.max(-most, Math.min(most, d));
}

export class Villager implements Prey {
  readonly root = new THREE.Group();
  readonly position = this.root.position;
  readonly isDoor = false;
  state: State = "inside";
  health = LIFE.health;
  /** The home currently used; changes when the own one is lost. */
  door: HouseDoor;
  /** Where it is going or busy. */
  spot: Spot | null = null;
  /** Meant to stay out too long today. */
  strays = false;
  /** Has something to give (arrows, a dressing). */
  gift = true;
  hurtAt = -100;
  distToCam = 0;

  private model: THREE.Object3D;
  private mixer: THREE.AnimationMixer;
  private actions = new Map<Act, THREE.AnimationAction>();
  private cur: Act | null = null;
  private action: THREE.AnimationAction | null = null;
  private meshes: THREE.Mesh[] = [];
  private tools: Partial<Record<Tool, THREE.Object3D>> = {};
  private rest: { o: THREE.Object3D; p: THREE.Vector3; q: THREE.Quaternion }[] =
    [];
  private yaw = 0;
  private vx = 0;
  private vz = 0;
  private t = 0;
  private stay = 0;
  private next = 0;
  private seated = 0;
  private greeted = false;
  private greeting = 0;
  private cryAt = 0;
  private stuckT = 0;
  private stuckN = 0;
  private dodge = 0;
  private lx = 0;
  private lz = 0;
  private doll: Ragdoll | null = null;

  constructor(
    readonly who: Person,
    private body: Body,
    readonly own: HouseDoor,
    private w: World,
  ) {
    this.door = own;
    this.model = clone(body.source);
    this.root.name = "villager_" + who.id;
    this.root.add(this.model);
    this.mixer = new THREE.AnimationMixer(this.model);
    this.model.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.receiveShadow = true;
        m.frustumCulled = false; // six people; skinned bounds are unreliable
        this.meshes.push(m);
      }
      if ((o as THREE.Bone).isBone)
        this.rest.push({
          o,
          p: o.position.clone(),
          q: o.quaternion.clone(),
        });
    });
    for (const [name, share] of [
      ["neck_01", 0.4],
      ["head", 0.6],
    ] as const) {
      const bone = this.model.getObjectByName(name);
      if (bone)
        this.neck.push({
          bone,
          share,
          base: new THREE.Quaternion(),
          turned: false,
        });
    }
    for (const m of this.meshes) {
      const index = m.morphTargetDictionary?.blink;
      if (index !== undefined && m.morphTargetInfluences)
        this.lids.push({ influences: m.morphTargetInfluences, index });
    }
    this.root.visible = false;
    w.ctx.scene.add(this.root);
  }

  attach(tool: Tool, mesh: THREE.Object3D): void {
    const hand = this.model.getObjectByName("hand_r");
    if (!hand) return;
    fitTool(this.who.id, mesh);
    hand.add(mesh);
    mesh.visible = false;
    mesh.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) this.meshes.push(o as THREE.Mesh);
    });
    this.tools[tool] = mesh;
  }

  /* ---------------------------------------------------------- as prey */

  get alive(): boolean {
    return this.state !== "dead";
  }

  /** In the open, where zombies can get at it. */
  get exposed(): boolean {
    return this.alive && this.state !== "inside" && this.state !== "enter";
  }

  get valid(): boolean {
    return this.exposed;
  }

  get field(): Int32Array | null {
    const nav = this.w.ctx.nav;
    if (!nav) return null;
    // whoever hunts it takes the same way it is taking
    if (this.state === "follow") return null; // behind the player: the player's field
    if (this.state === "wait")
      return nav.flowTo(this.position.x, this.position.z);
    if (this.state === "home" || this.state === "flee" || this.state === "exit")
      return nav.flowTo(this.door.step.x, this.door.step.z);
    return this.spot ? nav.flowTo(this.spot.x, this.spot.z) : null;
  }

  hurt(amount: number, from: THREE.Vector3): void {
    if (!this.alive) return;
    this.health -= amount;
    this.hurtAt = this.w.now;
    this.cry(0.9);
    if (this.health <= 0) {
      this.die(from);
      return;
    }
    if (this.state !== "inside" && this.state !== "enter") this.runHome();
  }

  private cry(loud: number): void {
    if (this.w.now < this.cryAt) return;
    this.cryAt = this.w.now + LIFE.cry * (0.7 + Math.random() * 0.6);
    sfx.cry(loud / (1 + this.distToCam * 0.05), this.who.voice, this.position);
  }

  private die(from: THREE.Vector3): void {
    const indoors = this.state === "inside" || this.state === "enter";
    this.state = "dead";
    this.t = 0;
    if (indoors) {
      // dragged out over the threshold
      this.position.copy(this.door.step).addScaledVector(this.door.out, 0.3);
      this.root.visible = true;
    }
    this.showTool(null);
    this.root.updateMatrixWorld(true);
    const phys = this.w.ctx.physics;
    if (phys && this.body.rig) {
      const doll = phys.ragdoll(this.body.rig, this.root.scale.x);
      _v.copy(this.position).sub(from).setY(0);
      if (indoors) _v.copy(this.door.out);
      _v.normalize().multiplyScalar(0.7);
      doll.start(
        this.root,
        { x: this.vx * 0.5, y: 0, z: this.vz * 0.5 },
        { x: _v.x, y: 0, z: _v.z },
      );
      this.doll = doll;
    }
    this.w.died(this);
  }

  /* ----------------------------------------------------------- orders */

  /** Back to a whole, living person indoors. */
  reset(): void {
    this.doll?.dispose();
    this.doll = null;
    this.mixer.stopAllAction();
    this.actions.clear();
    this.cur = null;
    this.action = null;
    for (const r of this.rest) {
      r.o.position.copy(r.p);
      r.o.quaternion.copy(r.q);
    }
    this.health = LIFE.health;
    this.door = this.own;
    this.spot = null;
    this.strays = false;
    this.gift = true;
    this.seated = 0;
    this.next = 0;
    this.vx = this.vz = 0;
    this.goInside();
  }

  /** Start the day in the middle of it, already busy. */
  place(i: number): void {
    const s = this.who.day[i % this.who.day.length]!;
    this.next = i + 1;
    this.spot = s;
    this.position.set(s.x, 0, s.z);
    this.yaw = s.yaw;
    this.root.visible = true;
    this.arrive();
    this.stay *= 0.4 + Math.random() * 0.6;
    if (s.seat) this.seated = 1;
  }

  /** Leave the house for the day's work. */
  goOut(): void {
    if (this.state !== "inside") return;
    this.spot = null;
    this.greeted = false;
    this.state = "exit";
    this.t = 0;
    this.root.visible = true;
  }

  goTo(s: Spot): void {
    if (s.act === "pet") {
      // the cows roam: set out for the nearest one, roughly (few different routes to keep)
      let bd = 70;
      for (const c of this.w.ctx.herd ?? []) {
        const d = c.position.distanceTo(this.position);
        if (d >= bd || Math.hypot(c.position.x, c.position.z) > 75) continue;
        const x = Math.round(c.position.x / 6) * 6;
        const z = Math.round(c.position.z / 6) * 6;
        if (!this.w.ctx.collision.isFree(x, z, 0.5)) continue;
        bd = d;
        s = { ...s, x, z };
      }
    }
    this.spot = s;
    this.state = "walk";
    this.t = 0;
    this.stuckN = 0;
  }

  goHome(run = false): void {
    if (!this.exposed || this.state === "exit") return;
    const d = this.w.refuge(this);
    if (!d) return;
    this.door = d;
    this.state = run ? "flee" : "home";
    this.t = 0;
    this.stuckN = 0;
  }

  private runHome(): void {
    if (this.state !== "exit" && !this.w.refuge(this)) {
      this.state = "wait"; // no home left anywhere
      return;
    }
    this.goHome(true);
    if (this.state !== "flee" && this.state !== "exit") this.state = "wait";
  }

  /** Break out of a home that is lost, towards another one. */
  escape(to: HouseDoor): void {
    this.position.copy(this.door.inside);
    this.root.visible = true;
    this.state = "exit";
    this.t = 0;
    this.spot = null;
    this.escapeTo = to;
  }
  private escapeTo: HouseDoor | null = null;

  follow(): void {
    this.state = "follow";
    this.t = 0;
  }

  stop(): void {
    this.state = "wait";
    this.t = 0;
  }

  private goInside(): void {
    this.state = "inside";
    this.t = 0;
    this.root.visible = false;
    this.position.copy(this.door.inside);
    this.showTool(null);
  }

  /* -------------------------------------------------------- animation */

  private play(act: Act, speed = 1, fade = 0.3): void {
    if (this.cur === act) {
      if (this.action) this.action.timeScale = speed;
      return;
    }
    const clip = this.body.clips.get(act) ?? this.body.clips.get("idle");
    if (!clip) return;
    let a = this.actions.get(act);
    if (!a) this.actions.set(act, (a = this.mixer.clipAction(clip)));
    const once = act === "wave" || act === "hit";
    a.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
    a.clampWhenFinished = once;
    const prev = this.action;
    if (prev !== a) {
      a.reset();
      a.setEffectiveWeight(1);
      if (!once && act !== "walk" && act !== "run")
        a.time = Math.random() * clip.duration;
      if (prev) a.crossFadeFrom(prev, fade, false);
      a.play();
    }
    a.timeScale = speed;
    this.cur = act;
    this.action = a;
  }

  private showTool(t: Tool | null): void {
    for (const k of Object.keys(this.tools) as Tool[])
      this.tools[k]!.visible = k === t;
  }

  /* ----------------------------------------------------------- moving */

  /** One step towards (x,z). True once there. */
  private walk(
    dt: number,
    field: Int32Array | null | undefined,
    x: number,
    z: number,
    speed: number,
    near: number,
  ): boolean {
    const p = this.position;
    const { ctx } = this.w;
    const gd = Math.hypot(x - p.x, z - p.z);
    if (gd < near) return true;
    let tx = x;
    let tz = z;
    if (gd > 1.2 && !ctx.nav?.clear(p.x, p.z, x, z)) {
      if (ctx.nav?.waypoint(p.x, p.z, _way, field)) {
        tx = _way.x;
        tz = _way.z;
      }
    }
    let dx = tx - p.x;
    let dz = tz - p.z;
    const len = Math.hypot(dx, dz) || 1;
    dx /= len;
    dz /= len;
    if (this.dodge !== 0) {
      const s = Math.sign(this.dodge);
      [dx, dz] = [dx * 0.3 - dz * s, dz * 0.3 + dx * s];
      this.dodge -= s * Math.min(Math.abs(this.dodge), dt);
    }
    // make room for each other and for the player
    const room = (ox: number, oz: number, r: number, k: number) => {
      const ax = p.x - ox;
      const az = p.z - oz;
      const d = Math.hypot(ax, az);
      if (d > r || d < 1e-4) return;
      const f = ((r - d) / r) * k;
      // slip past on one side rather than stopping head-on
      dx += (ax / d) * f - (az / d) * f * 0.7;
      dz += (az / d) * f + (ax / d) * f * 0.7;
    };
    for (const o of this.w.people)
      if (o !== this && o.exposed) room(o.position.x, o.position.z, 0.9, 1.2);
    const P = ctx.player.position;
    room(P.x, P.z, 1, 1.4);
    const l2 = Math.hypot(dx, dz) || 1;
    if (ctx.terrain.waterAt(p.x, p.z) !== null) speed *= 0.6;
    const k = Math.min(1, dt * 6);
    this.vx += ((dx / l2) * speed - this.vx) * k;
    this.vz += ((dz / l2) * speed - this.vz) * k;
    p.x += this.vx * dt;
    p.z += this.vz * dt;
    ctx.collision.resolve(p, LIFE.radius);
    p.y = ctx.terrain.heightAt(p.x, p.z);
    const sp = Math.hypot(this.vx, this.vz);
    if (sp > 0.2)
      this.yaw = turn(this.yaw, Math.atan2(this.vx, this.vz), dt * 6);
    if (sp > 2.3) this.play("run", sp / this.body.pace.run, 0.2);
    else this.play("walk", Math.max(0.5, sp / this.body.pace.walk));

    // wedged somewhere: sidestep, and as a last resort skip ahead unseen
    this.stuckT += dt;
    if (this.stuckT > 1) {
      const moved = Math.hypot(p.x - this.lx, p.z - this.lz);
      if (moved < speed * 0.3) {
        this.stuckN++;
        this.dodge = (Math.random() < 0.5 ? -1 : 1) * 0.6;
        if (this.stuckN > 8 && this.distToCam > 22) {
          p.x = x;
          p.z = z;
          this.stuckN = 0;
        }
      } else this.stuckN = Math.max(0, this.stuckN - 1);
      this.stuckT = 0;
      this.lx = p.x;
      this.lz = p.z;
    }
    return false;
  }

  private stand(dt: number): void {
    const k = Math.exp(-8 * dt);
    this.vx *= k;
    this.vz *= k;
  }

  private arrive(): void {
    this.state = "busy";
    this.seated = 0;
    this.t = 0;
    this.greeting = 0;
    this.stay = this.spot!.stay * (0.8 + Math.random() * 0.5);
  }

  /* ----------------------------------------------------------- update */

  update(dt: number): void {
    const { ctx } = this.w;
    const p = this.position;
    this.distToCam = p.distanceTo(ctx.camera.position);
    this.t += dt;
    if (this.state === "dead") {
      this.lie();
      return;
    }
    if (this.state === "inside") {
      if (this.health < LIFE.health && this.w.now - this.hurtAt > 20)
        this.health = Math.min(LIFE.health, this.health + dt * 4);
      return;
    }

    if (
      this.state === "busy" ||
      this.state === "walk" ||
      this.state === "home" ||
      this.state === "wait" ||
      this.state === "follow"
    ) {
      const r =
        this.state === "follow"
          ? 4
          : this.strays && this.w.night
            ? 5
            : LIFE.fear;
      if (this.w.threat(p.x, p.z, r)) {
        this.seated = 0;
        this.cry(0.6);
        this.runHome();
      }
    }

    switch (this.state) {
      case "exit": {
        const k = Math.min(1, this.t / LIFE.doorway);
        p.lerpVectors(this.door.inside, this.door.step, k);
        p.y = Math.max(
          ctx.terrain.heightAt(p.x, p.z),
          THREE.MathUtils.lerp(this.door.inside.y, this.door.step.y, k),
        );
        this.yaw = Math.atan2(this.door.out.x, this.door.out.z);
        this.play("walk", 1);
        if (k >= 1) {
          if (this.escapeTo) {
            this.door = this.escapeTo;
            this.escapeTo = null;
            this.state = "flee";
          } else this.goTo(this.pick());
          this.t = 0;
        }
        break;
      }
      case "walk": {
        const s = this.spot!;
        const f = ctx.nav?.flowTo(s.x, s.z);
        this.showTool(s.tool ?? null);
        if (this.walk(dt, f, s.x, s.z, this.who.walk, 0.35)) this.arrive();
        break;
      }
      case "busy":
        this.work(dt);
        break;
      case "home":
      case "flee": {
        const d = this.door;
        if (d.broken) {
          this.runHome();
          break;
        }
        this.showTool(null);
        const f = ctx.nav?.flowTo(d.step.x, d.step.z);
        const v = this.state === "flee" ? this.who.run * 1.12 : this.who.run;
        if (this.walk(dt, f, d.step.x, d.step.z, v, 0.6)) {
          this.state = "enter";
          this.t = 0;
          this.lx = p.x;
          this.lz = p.z;
        }
        break;
      }
      case "enter": {
        const d = this.door;
        const k = Math.min(1, Math.max(0, this.t - 0.3) / LIFE.doorway);
        p.x = THREE.MathUtils.lerp(this.lx, d.inside.x, k);
        p.z = THREE.MathUtils.lerp(this.lz, d.inside.z, k);
        p.y = Math.max(
          ctx.terrain.heightAt(p.x, p.z),
          THREE.MathUtils.lerp(d.step.y, d.inside.y, k),
        );
        this.yaw = turn(this.yaw, Math.atan2(-d.out.x, -d.out.z), dt * 8);
        this.play("walk", 1.1);
        if (k >= 1) this.goInside();
        break;
      }
      case "wait": {
        this.stand(dt);
        const scared = this.w.night && !!this.w.threat(p.x, p.z, 26);
        this.play(scared ? "cower" : "idle2");
        if (!scared) this.lookAtPlayer(dt, 7);
        break;
      }
      case "follow": {
        const P = ctx.player.position;
        const gap = Math.hypot(P.x - p.x, P.z - p.z);
        this.showTool(null);
        if (gap > LIFE.followGap) {
          const v = Math.min(LIFE.followSpeed, 1.1 + (gap - 2) * 0.9);
          this.walk(dt, null, P.x, P.z, v, LIFE.followGap);
        } else {
          this.stand(dt);
          this.play("idle");
          this.lookAtPlayer(dt, 6);
        }
        break;
      }
    }
    this.root.rotation.y = this.yaw;
    const every = this.distToCam > 60 ? 3 : 1;
    this.skip += dt;
    if (++this.frame % every === 0) {
      this.unlook();
      this.mixer.update(this.skip);
      this.root.updateMatrixWorld(true);
      this.look(this.skip);
      this.skip = 0;
    }
    const cast = this.distToCam < 38;
    for (const m of this.meshes) if (m.castShadow !== cast) m.castShadow = cast;
  }
  private skip = 0;
  private frame = 0;

  private pick(): Spot {
    const d = this.who.day;
    if (this.strays && this.pastNoon) return this.who.far;
    return d[this.next++ % d.length]!;
  }
  /** Set by the manager in the afternoon. */
  pastNoon = false;

  private work(dt: number): void {
    const s = this.spot!;
    const p = this.position;
    const { terrain, player } = this.w.ctx;
    this.stand(dt);
    this.showTool(s.tool ?? null);
    if (s.seat) {
      const leaving = this.t > this.stay;
      this.seated = THREE.MathUtils.clamp(
        this.seated + (leaving ? -dt : dt) / 0.8,
        0,
        1,
      );
      const k = this.seated * this.seated * (3 - 2 * this.seated);
      p.x = THREE.MathUtils.lerp(s.x, s.seat.x, k);
      p.z = THREE.MathUtils.lerp(s.z, s.seat.z, k);
      p.y = terrain.heightAt(p.x, p.z);
      this.yaw = turn(this.yaw, s.yaw, dt * 4);
      this.play(leaving || this.seated < 0.35 ? "walk" : "sit", 1, 0.5);
      if (leaving && this.seated <= 0) this.goTo(this.pick());
      return;
    }
    if (s.act === "pet" && this.tendCow(dt)) {
      if (this.t > this.stay && !(this.strays && s.where))
        this.goTo(this.pick());
      return;
    }
    const near = p.distanceTo(player.position) < 4.5;
    const calm = s.act === "idle" || s.act === "idle2";
    if (near && !this.greeted) {
      this.greeted = true;
      this.greeting = 2.2;
    }
    if (this.greeting > 0) {
      this.greeting -= dt;
      this.lookAtPlayer(dt, 9);
      this.showTool(null);
      this.play("wave");
    } else {
      if (near && calm) this.lookAtPlayer(dt, 6);
      else this.yaw = turn(this.yaw, s.yaw, dt * 3);
      this.play(s.act);
      this.toolSound(s.act);
    }
    if (this.t > this.stay && !(this.strays && s.where)) this.goTo(this.pick());
  }

  /** Walk up to the flank of the nearest cow and stroke it. False if none is within reach. */
  private tendCow(dt: number): boolean {
    const { herd, nav } = this.w.ctx;
    const p = this.position;
    let cow: HerdMember | null = null;
    let bd = 18;
    for (const c of herd ?? []) {
      const d = c.position.distanceTo(p) - (c === this.cow ? 4 : 0);
      if (d < bd) {
        bd = d;
        cow = c;
      }
    }
    this.cow = cow;
    if (!cow) return false;
    // level with the shoulder, on the side one comes from
    const fx = Math.sin(cow.yaw);
    const fz = Math.cos(cow.yaw);
    const side =
      (p.x - cow.position.x) * fz - (p.z - cow.position.z) * fx > 0 ? 1 : -1;
    const x = cow.position.x + fx * 0.35 + fz * side * 0.86;
    const z = cow.position.z + fz * 0.35 - fx * side * 0.86;
    const gap = Math.hypot(x - p.x, z - p.z);
    if (gap > (this.cur === "pet" ? 0.7 : 0.3)) {
      if (!nav?.clear(p.x, p.z, x, z)) return false;
      this.walk(dt, null, x, z, Math.min(this.who.walk, 0.5 + gap), 0.25);
      return true;
    }
    const to = Math.atan2(cow.position.x - p.x, cow.position.z - p.z);
    this.yaw = turn(this.yaw, to, dt * 4);
    this.play("pet");
    cow.hold = 2;
    return true;
  }
  private cow: HerdMember | null = null;

  /** The axe bites once per swing, the hoe once per stroke. */
  private toolSound(act: Act): void {
    if ((act !== "chop" && act !== "hoe") || !this.action) return;
    const k = this.action.time / this.action.getClip().duration;
    const hit = act === "chop" ? 0.55 : 0.5;
    if (this.beat < hit && k >= hit && this.distToCam < 45)
      sfx.impact(
        act === "chop" ? "wood" : "ground",
        (act === "chop" ? 0.8 : 0.4) / (1 + this.distToCam * 0.08),
        this.position,
      );
    this.beat = k;
  }
  private beat = 0;

  private lookAtPlayer(dt: number, r: number): void {
    const P = this.w.ctx.player.position;
    const p = this.position;
    if (p.distanceTo(P) < r)
      this.yaw = turn(this.yaw, Math.atan2(P.x - p.x, P.z - p.z), dt * 3.5);
  }

  private lie(): void {
    const doll = this.doll;
    if (!doll || doll.asleep) return;
    const ter = this.w.ctx.terrain;
    doll.position(_v);
    this.position.set(_v.x, ter.heightAt(_v.x, _v.z), _v.z);
    this.root.updateMatrixWorld(true);
    doll.apply();
  }

  /** The dead are carried away in the morning. False if that has been done. */
  bury(): boolean {
    if (this.buried) return false;
    this.buried = true;
    this.doll?.dispose();
    this.doll = null;
    this.root.visible = false;
    return true;
  }
  private buried = false;

  /** Eyes and head: follow the player when near, blink every few seconds. */
  private look(dt: number): void {
    const s = this.state;
    const P = this.w.ctx.player.position;
    const p = this.position;
    let want = 0;
    if (
      this.distToCam < 7 &&
      (s === "busy" || s === "wait" || s === "follow") &&
      this.cur !== "chop" &&
      this.cur !== "hoe" &&
      this.cur !== "cower"
    ) {
      const a = turn(0, Math.atan2(P.x - p.x, P.z - p.z) - this.yaw, 9);
      if (Math.abs(a) < 1.9) want = Math.max(-1.05, Math.min(1.05, a));
    }
    this.gaze += (want - this.gaze) * Math.min(1, dt * 4.5);
    if (Math.abs(this.gaze) > 0.01)
      for (const n of this.neck) {
        n.base.copy(n.bone.quaternion);
        n.bone.parent!.getWorldQuaternion(_pq).invert();
        _axis.set(0, 1, 0).applyQuaternion(_pq);
        n.bone.quaternion.premultiply(
          _tq.setFromAxisAngle(_axis, this.gaze * n.share),
        );
        n.bone.updateMatrixWorld(true);
        n.turned = true;
      }
    this.blinkT -= dt;
    if (this.blinkT < 0) this.blinkT = 2 + Math.random() * 4;
    const shut =
      this.blinkT < 0.16 ? Math.sin((this.blinkT / 0.16) * Math.PI) : 0;
    for (const m of this.lids) m.influences[m.index] = shut;
  }

  /** Undo the head turn before the animation is applied again. */
  private unlook(): void {
    for (const n of this.neck)
      if (n.turned) {
        n.bone.quaternion.copy(n.base);
        n.turned = false;
      }
  }
  private gaze = 0;
  private blinkT = Math.random() * 4;
  private neck: {
    bone: THREE.Object3D;
    share: number;
    base: THREE.Quaternion;
    turned: boolean;
  }[] = [];
  private lids: { influences: number[]; index: number }[] = [];
}
