import type { Body as Solid } from "../core/crowd";
import * as THREE from "three";
import { clone } from "three/examples/jsm/utils/SkeletonUtils.js";
import type { GameContext } from "../core/types";
import type { HerdMember } from "../animals/cows";
import type { HouseDoor } from "../world/village/doors";
import type { Ragdoll } from "../physics/ragdoll";
import type { Prey } from "../zombies/prey";
import type { Zombie } from "../zombies/zombie";
import { sfx } from "../player/audio";
import { footing } from "../world/ground/afloat";
import { impact } from "../world/impact";
import type { Cut } from "../zombies/anatomy";
import { stillMaterial } from "../zombies/flesh";
import { Limbs } from "../zombies/limbs";
import type { Husk } from "../zombies/remains";
import { fitTool, type Body } from "./models";
import { carry } from "./iris";
import type { Act, Person, Spot, Tool } from "./roster";

export const LIFE = {
  health: 100,
  /** Runs for it when a zombie is this close (m). */
  fear: 13,
  followGap: 2.6,
  followSpeed: 4.4,
  radius: 0.3,
  /** How far below the surface the feet hang in deep water (m). */
  sink: 1.2,
  /** Seconds to step through a door. */
  doorway: 1.1,
  /** Pause between two cries (s). */
  cry: 2.4,
  /** Out of a house whose door is gone (s). */
  dash: 0.75,
  /** Blows weigh this much more on someone in the open. */
  frail: 2.1,
  /** Seized: seconds until it is over, and the health of one who is saved in time. */
  struggle: 2.4,
  saved: 35,
  /** Seconds of running for dear life until the breath is gone, and what speed is left then. */
  breath: 6,
  spent: 0.45,
  /** Those inside lift the bar this long after the first knock (s), if nothing is this close (m). */
  knock: 1.7,
  heels: 2.6,
  /** Parts a body can lose while it is eaten. */
  scraps: 4,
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
  | "panic" // no home to run to
  | "caught"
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
  /** The door of that home as something to break down. */
  siege(d: HouseDoor): Prey | null;
  /** Someone in there can open. */
  manned(d: HouseDoor): boolean;
  /** A known place away from the dead, on a route that is ready. */
  hideout(v: Villager): { x: number; z: number };
  /** Late in the day: time to be near the square. */
  late: boolean;
  /** Where flowers are laid today instead of at `s`. */
  mourn(s: Spot): Spot;
  /** Something has been laid down there. */
  leave(s: Spot): void;
  /** That spot's lamp has been seen to. */
  tended(s: Spot): void;
  died(v: Villager): void;
}

/** Down on one knee: getting there and up again takes a moment. */
const KNEELING = new Set<string | null>(["pick", "lay"]);

/** Too busy to wave: these only look up. */
const BUSY_HANDS = new Set<Act>(["pick", "lay", "bind", "light"]);

const _way = { x: 0, z: 0 };
const _dir = { x: 0, z: 0 };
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
  private actions = new Map<string, THREE.AnimationAction>();
  /** The clip that is playing. */
  private cur: string | null = null;
  private holding: Tool | null = null;
  private hung: ((t: number, moving: number, kneeling: boolean) => void)[] = [];
  /** What is left of the evening round, null when there is none. */
  duty: Spot[] | null = null;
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
  private turnNo = 0;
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
  private solid: Solid;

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
      const smile = m.morphTargetDictionary?.smile;
      if (smile !== undefined && m.morphTargetInfluences)
        this.lips.push({ influences: m.morphTargetInfluences, index: smile });
    }
    const skinned = this.meshes.filter(
      (m) => (m as THREE.SkinnedMesh).isSkinnedMesh,
    ) as THREE.SkinnedMesh[];
    if (body.anatomy && skinned.length) {
      this.limbs = new Limbs(w.ctx, this.model, skinned, body.anatomy);
      this.meshes.push(this.limbs.wound);
    }
    this.root.visible = false;
    w.ctx.scene.add(this.root);
    this.solid = w.ctx.crowd.add({
      kind: "person",
      at: this.position,
      radius: LIFE.radius,
      half: 0,
      yaw: () => this.yaw,
      firm: () =>
        !this.exposed || this.state === "exit"
          ? 0
          : this.state === "busy" || this.state === "caught"
            ? Infinity // keeps its place
            : 1,
    });
  }

  attach(tool: Tool, mesh: THREE.Object3D): void {
    const hand = this.model.getObjectByName("hand_r");
    if (!hand) return;
    if (tool === "basket" || tool === "wreath" || tool === "lantern") {
      const hang = carry(this.root, this.model, tool, mesh);
      if (!hang) return;
      this.hung.push(hang);
    } else {
      fitTool(this.who.id, mesh);
      hand.add(mesh);
    }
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
    if (this.state === "panic" || this.state === "caught") return this.route;
    if (this.state === "home" || this.state === "flee" || this.state === "exit")
      return nav.flowTo(this.door.step.x, this.door.step.z);
    return this.spot ? nav.flowTo(this.spot.x, this.spot.z) : null;
  }

  hurt(amount: number, from: THREE.Vector3): void {
    if (!this.alive) return;
    this.hurtAt = this.w.now;
    this.bleed(from, this.state === "caught" ? 26 : 16);
    if (this.state === "caught") {
      this.killer = from;
      return;
    }
    const open = this.state !== "inside" && this.state !== "enter";
    if (open) amount *= LIFE.frail * (this.state === "exit" ? 0.4 : 1);
    this.health -= amount;
    this.cry(0.9);
    if (this.health <= 0) {
      if (open && this.limbs && this.w.ctx.gore) this.seize(from);
      else this.die(from);
      return;
    }
    // it costs breath as well
    this.wind = Math.max(0, this.wind - 0.25);
    if (open) this.runHome();
  }

  /** Held fast; only whoever kills the dead around it can save it now. */
  private seize(by: THREE.Vector3): void {
    this.state = "caught";
    this.t = 0;
    this.freeT = this.spurtT = 0;
    this.health = 1;
    this.killer = by;
    this.cryAt = 0;
    this.cry(1.25);
    this.showTool(null);
    if (this.distToCam < 60)
      this.w.ctx.events.emit("notice", {
        title: `They have got ${this.who.name}`,
        text: "Kill whatever holds on, quickly.",
        tone: "bad",
      });
  }

  get held(): boolean {
    return this.state === "caught";
  }

  /** Bones by name, for wounds. */
  private spot3(bone: string, out: THREE.Vector3): THREE.Object3D | null {
    const o = this.model.getObjectByName(bone);
    if (o) out.setFromMatrixPosition(o.matrixWorld);
    return o ?? null;
  }

  private bleed(from: THREE.Vector3, count: number): void {
    const { gore } = this.w.ctx;
    if (!gore || !this.root.visible || this.distToCam > 60) return;
    const at = new THREE.Vector3();
    this.spot3(Math.random() < 0.5 ? "neck_01" : "spine_03", at);
    _v.copy(at).sub(from).setY(0).normalize();
    at.addScaledVector(_v, -0.1);
    // some of it over whoever did it
    _v.multiplyScalar(Math.random() < 0.4 ? 0.7 : -0.8);
    _v.y = 0.35;
    gore.fx.burst(at, _v, count, 0.9);
    sfx.impact("flesh", 0.7 / (1 + this.distToCam * 0.07), at);
  }

  private struggle(dt: number): void {
    this.stand(dt);
    const p = this.position;
    const by = this.killer;
    if (by)
      this.yaw = turn(this.yaw, Math.atan2(by.x - p.x, by.z - p.z), dt * 5);
    this.play(this.t < 0.55 ? "hit" : "cower", this.t < 0.55 ? 1.2 : 2.2, 0.25);
    if (this.w.now > this.cryAt - LIFE.cry * 0.5) {
      this.cryAt = 0;
      this.cry(1.2);
    }
    this.spurtT -= dt;
    if (this.spurtT <= 0 && by) {
      this.spurtT = 0.22 + Math.random() * 0.3;
      this.bleed(by, 12 + this.t * 8);
    }
    // whoever held it is dead
    this.freeT = this.w.threat(p.x, p.z, 2.1) ? 0 : this.freeT + dt;
    if (this.freeT > 0.3) {
      this.health = LIFE.saved;
      this.wind = 0.7;
      this.state = "wait";
      this.runHome();
      this.w.ctx.events.emit("notice", {
        title: `${this.who.name} got away`,
        text: "Badly hurt, but alive, thanks to you.",
        tone: "good",
      });
      return;
    }
    if (this.t > LIFE.struggle) this.die(by ?? p);
  }

  /* ------------------------------------------------------ torn apart */

  private limbs: Limbs | null = null;
  /** What lies about of it. */
  private scraps: Husk[] = [];
  private killer: THREE.Vector3 | null = null;
  private freeT = 0;
  private spurtT = 0;
  private diedAt = -1000;

  get carcass(): boolean {
    return (
      this.state === "dead" &&
      !this.buried &&
      !!this.doll &&
      this.w.now - this.diedAt < 90 &&
      this.w.ctx.terrain.waterAt(this.position.x, this.position.z) === null
    );
  }

  /** `dir`: the way it is pulled. */
  private tear(cut: Cut, dir: THREE.Vector3, force: number): void {
    const { gore } = this.w.ctx;
    if (!gore || !this.limbs?.has(cut)) return;
    this.root.updateMatrixWorld(true);
    const skull = this.model.getObjectByName("head");
    if (!skull) return;
    const off = this.limbs.tear(cut, gore, {
      dir,
      force,
      vx: this.vx,
      vz: this.vz,
      head: new THREE.Vector3(0, 0.1, 0).applyMatrix4(skull.matrixWorld),
      far: this.distToCam,
    });
    if (!off) return;
    off.husk.mortal = true;
    this.scraps.push(off.husk);
  }

  /** What can still come off; legs in a long skirt stay on. */
  private loose(): Cut[] {
    const all: Cut[] = ["fore_l", "fore_r", "arm_l", "arm_r", "head"];
    if (this.who.voice < 1.4) all.push("shin_l", "shin_r");
    return all.filter((c) => this.limbs?.has(c));
  }

  /** Work out now what would make the game stumble later; returns things to draw once. */
  rehearse(): THREE.Object3D[] {
    const { anatomy } = this.body;
    if (!anatomy) return [];
    for (const c of ["head", "arm_l", "arm_r"] as const) {
      anatomy.part(c);
      anatomy.body([c]);
    }
    const parts = [anatomy.part("head").meshes, anatomy.part("arm_l").meshes];
    const out: THREE.Object3D[] = [];
    for (const m of this.meshes) {
      const geo = parts[0]!.get(m.name) ?? parts[1]!.get(m.name);
      if (!geo) continue;
      const w = new THREE.Mesh(
        geo,
        stillMaterial(m.material as THREE.Material),
      );
      w.castShadow = w.receiveShadow = true;
      out.push(w);
    }
    return out;
  }

  gnaw(from: THREE.Vector3): void {
    const { gore } = this.w.ctx;
    if (!gore || this.distToCam > 60 || !this.carcass) return;
    const at = new THREE.Vector3();
    const near = ["spine_02", "pelvis", "neck_01", "upperarm_l", "thigh_r"];
    this.spot3(near[Math.floor(Math.random() * near.length)]!, at);
    at.y += 0.06;
    const dir = new THREE.Vector3().copy(from).sub(at).setY(0).normalize();
    dir.multiplyScalar(0.55).setY(0.75);
    gore.fx.burst(at, dir, 14, 0.75);
    sfx.gnaw(0.8 / (1 + this.distToCam * 0.09), at);
    if (Math.random() < 0.5)
      gore.fx.stain(
        at.x + (Math.random() - 0.5) * 1.3,
        this.w.ctx.terrain.heightAt(at.x, at.z),
        at.z + (Math.random() - 0.5) * 1.3,
        0.3 + Math.random() * 0.5,
      );
    const k = 7 + Math.random() * 9;
    this.doll?.hit(at, { x: dir.x * k, y: k * 0.5, z: dir.z * k });
    const can = this.loose();
    if (this.scraps.length < LIFE.scraps && can.length && Math.random() < 0.3)
      this.tear(can[Math.floor(Math.random() * can.length)]!, dir, 0.55);
  }

  /** Whole again, or gone for good: nothing of it is left on the ground. */
  private clean(): void {
    const { gore } = this.w.ctx;
    for (const h of this.scraps.splice(0)) gore?.remains.take(h);
    gore?.fx.stopLeaks(this.root);
    this.limbs?.mend();
  }

  /** Those who hunted it take the door it shut in their faces. */
  next(x: number, z: number): Prey | null {
    if (this.state !== "enter" && this.state !== "inside") return null;
    const s = this.door.step;
    return Math.hypot(s.x - x, s.z - z) < 14 ? this.w.siege(this.door) : null;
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
    this.diedAt = this.w.now;
    if (indoors) {
      // dragged out over the threshold
      this.position.copy(this.door.step).addScaledVector(this.door.out, 0.3);
      this.root.visible = true;
    }
    this.showTool(null);
    this.root.updateMatrixWorld(true);
    const phys = this.w.ctx.physics;
    if (phys && this.body.rig) {
      _v.copy(this.position).sub(from).setY(0);
      if (indoors || _v.lengthSq() < 1e-4) _v.copy(this.door.out);
      const away = _v.normalize().clone();
      if (this.distToCam < 70) {
        // they pull: the head goes sideways, an arm goes with whoever has hold of it
        const luck = Math.random();
        const side = Math.random() < 0.5 ? 1 : -1;
        const dir = away.clone().multiplyScalar(-1);
        if (luck < 0.5)
          this.tear(
            "head",
            dir.set(away.z * side - away.x, 0.2, -away.x * side - away.z),
            0.75,
          );
        else this.tear(luck < 0.75 ? "arm_l" : "arm_r", dir, 0.8);
        const { gore } = this.w.ctx;
        if (
          gore &&
          this.w.ctx.terrain.waterAt(this.position.x, this.position.z) === null
        )
          gore.fx.pool(
            this.position.x,
            this.position.y,
            this.position.z,
            1.7,
            14,
          );
      }
      const doll = phys.ragdoll(this.body.rig, this.root.scale.x);
      doll.start(
        this.root,
        { x: this.vx * 0.5, y: 0, z: this.vz * 0.5 },
        { x: away.x * 0.7, y: 0, z: away.z * 0.7 },
        this.limbs?.gone,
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
    this.duty = null;
    this.strays = false;
    this.gift = true;
    this.seated = 0;
    this.turnNo = 0;
    this.vx = this.vz = 0;
    this.wind = 1;
    this.boltAt = this.fallT = this.knockT = 0;
    this.dashing = this.buried = false;
    this.clean();
    this.goInside();
  }

  /** Start the day in the middle of it, already busy. */
  place(i: number): void {
    const s = this.who.day[i % this.who.day.length]!;
    this.turnNo = i + 1;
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
    if (s.act === "lay" && s.tool !== "lantern") s = this.w.mourn(s);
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

  /** The bell rings: one more round before going in. */
  goRound(): void {
    if (this.state === "exit") return;
    this.duty = [...(this.who.evening ?? [])];
    this.onward();
  }

  private onward(): void {
    if (!this.duty) return this.goTo(this.pick());
    const s = this.duty.shift();
    if (s) this.goTo(s);
    else this.goHome();
  }

  goHome(run = false): void {
    this.duty = null;
    if (!this.exposed || this.state === "exit") return;
    const d = this.w.refuge(this);
    if (!d) return;
    this.door = d;
    this.state = run ? "flee" : "home";
    this.knockT = 0;
    this.t = 0;
    this.stuckN = 0;
  }

  private runHome(): void {
    if (this.state === "panic" || this.state === "caught") return;
    if (this.state !== "exit" && !this.w.refuge(this)) {
      this.state = "panic"; // no home left anywhere
      this.duty = null;
      this.t = this.calm = this.goalT = 0;
      return;
    }
    this.goHome(true);
    if (this.state !== "flee" && this.state !== "exit") this.state = "wait";
  }

  /** The door is gone: out of there in `delay` seconds, past whatever stands outside. */
  breakOut(delay: number): void {
    if (this.state === "inside" && !this.boltAt)
      this.boltAt = this.w.now + delay;
  }
  private boltAt = 0;
  private dashing = false;

  private bolt(): void {
    this.boltAt = 0;
    this.position.copy(this.door.inside);
    this.yaw = Math.atan2(this.door.out.x, this.door.out.z);
    this.root.visible = true;
    this.state = "exit";
    this.dashing = true;
    this.t = 0;
    this.spot = null;
    this.pushed.clear();
    this.cryAt = 0;
    this.cry(1.2);
  }

  /** Whoever stands in the way is knocked aside, once. */
  private barge(): void {
    const p = this.position;
    const { out } = this.door;
    for (const d of this.w.ctx.damageables) {
      const z = d as Partial<Zombie>;
      if (!d.alive || !z.shove || this.pushed.has(d)) continue;
      const dx = d.root.position.x - p.x;
      const dz = d.root.position.z - p.z;
      if (Math.hypot(dx, dz) > 1.15) continue;
      this.pushed.add(d);
      const side = dx * out.z - dz * out.x > 0 ? 1 : -1;
      _v.set(out.x * 0.5 + out.z * side, 0, out.z * 0.5 - out.x * side);
      _v.normalize();
      z.shove(_v.x, _v.z, 3.4);
      impact.burst("dust", p, _v, 3);
    }
  }
  private pushed = new Set<unknown>();

  /* ------------------------------------------------ running for its life */

  /** 1 = fresh, 0 = out of breath. */
  private wind = 1;
  private fallT = 0;
  private knockT = 0;
  private poundT = 0;
  private calm = 0;
  private goalT = 0;
  private goal: { x: number; z: number } | null = null;
  /** The way it is taking, for those behind it. */
  private route: Int32Array | null = null;

  /** Share of its speed it can still manage. */
  private lungs(dt: number): number {
    const p = this.position;
    const hunted = !!this.w.threat(p.x, p.z, 18);
    this.wind = THREE.MathUtils.clamp(
      this.wind + (hunted ? -dt / LIFE.breath : dt / 7),
      0,
      1,
    );
    // legs that give way under it
    if (
      hunted &&
      this.wind < 0.7 &&
      this.distToCam < 70 &&
      Math.random() < dt * 0.13
    ) {
      this.fallT = 1.25;
      this.wind = Math.min(1, this.wind + 0.12);
      this.cryAt = 0;
      this.cry(1);
    } else if (hunted) this.cry(0.8);
    return THREE.MathUtils.lerp(
      LIFE.spent,
      1,
      THREE.MathUtils.smoothstep(this.wind, 0, 0.6),
    );
  }

  /** Down on hands and knees after a stumble; true while it lasts. */
  private sprawl(dt: number): boolean {
    if (this.fallT <= 0) return false;
    this.fallT -= dt;
    const k = Math.exp(-3 * dt);
    this.vx *= k;
    this.vz *= k;
    const p = this.position;
    p.x += this.vx * dt;
    p.z += this.vz * dt;
    this.w.ctx.collision.resolve(p, LIFE.radius, p.y);
    p.y = footing(this.w.ctx.terrain, p.x, p.z, p.y, LIFE.sink);
    this.play("crawl", 2.2, 0.22);
    return true;
  }

  /** At a barred door in the night: beat on it until somebody opens. True when it does. */
  private letIn(dt: number): boolean {
    const d = this.door;
    if (!this.w.night || !this.w.manned(d)) return true;
    this.knockT += dt;
    this.stand(dt);
    this.yaw = turn(this.yaw, Math.atan2(-d.out.x, -d.out.z), dt * 9);
    this.play("wave", 1.9, 0.15);
    this.poundT -= dt;
    if (this.poundT <= 0) {
      this.poundT = 0.32 + Math.random() * 0.2;
      sfx.doorHit(0.45 / (1 + this.distToCam * 0.05), 0, d.spec.sill);
      this.cry(1);
    }
    const p = this.position;
    if (this.knockT < LIFE.knock || this.w.threat(p.x, p.z, LIFE.heels))
      return false;
    this.knockT = 0;
    return true;
  }

  /** Nowhere to go: to the player, or simply away from them. */
  private run(dt: number): void {
    const { ctx } = this.w;
    const p = this.position;
    const P = ctx.player.position;
    this.showTool(null);
    if (this.sprawl(dt)) return;
    const toP = ctx.player.alive ? p.distanceTo(P) : Infinity;
    if (toP < 3.4 && !this.w.threat(p.x, p.z, 6)) {
      this.follow();
      return;
    }
    this.calm = this.w.threat(p.x, p.z, 20) ? 0 : this.calm + dt;
    if (this.calm > 5) {
      this.stop();
      return;
    }
    this.goalT -= dt;
    if (this.goalT <= 0) {
      this.goalT = 2.2;
      if (this.w.refuge(this)) {
        this.state = "wait";
        this.runHome();
        return;
      }
      this.goal = toP < 45 ? null : this.w.hideout(this);
    }
    const g = this.goal;
    const v = this.who.run * 1.12 * this.lungs(dt);
    const there = g
      ? this.walk(dt, ctx.nav?.flowTo(g.x, g.z), g.x, g.z, v, 1.5)
      : this.walk(dt, null, P.x, P.z, v, 2.2);
    if (there) {
      this.stand(dt);
      this.play("cower");
    }
  }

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
    // walking with something on the arm looks different, for those who have such a clip
    const laden = `${act}_${this.holding}`;
    const name = this.body.clips.has(laden as Act) ? laden : act;
    if (this.cur === name) {
      if (this.action) this.action.timeScale = speed;
      return;
    }
    const clip =
      this.body.clips.get(name as Act) ?? this.body.clips.get("idle");
    if (!clip) return;
    let a = this.actions.get(name);
    if (!a) this.actions.set(name, (a = this.mixer.clipAction(clip)));
    const once = act === "wave" || act === "hit" || act === "light";
    a.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
    a.clampWhenFinished = once;
    const prev = this.action;
    if (prev !== a) {
      a.reset();
      a.setEffectiveWeight(1);
      if (KNEELING.has(act) || KNEELING.has(this.cur)) fade = 0.7;
      if (!once && act !== "walk" && act !== "run" && !KNEELING.has(act))
        a.time = Math.random() * clip.duration;
      if (prev) a.crossFadeFrom(prev, fade, false);
      a.play();
    }
    a.timeScale = speed;
    this.cur = name;
    this.action = a;
  }

  private showTool(t: Tool | null): void {
    this.holding = t;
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
    this.route = field ?? null;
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
    _dir.x = dx;
    _dir.z = dz;
    ctx.crowd.steer(this.solid, _dir, this.cow?.position);
    dx = _dir.x;
    dz = _dir.z;
    const P = ctx.player.position;
    room(P.x, P.z, 1, 1.4);
    const l2 = Math.hypot(dx, dz) || 1;
    if (ctx.terrain.waterAt(p.x, p.z, p.y) !== null) speed *= 0.6;
    const k = Math.min(1, dt * 6);
    this.vx += ((dx / l2) * speed - this.vx) * k;
    this.vz += ((dz / l2) * speed - this.vz) * k;
    p.x += this.vx * dt;
    p.z += this.vz * dt;
    ctx.collision.resolve(p, LIFE.radius, p.y);
    p.y = footing(ctx.terrain, p.x, p.z, p.y, LIFE.sink);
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
    this.done = false;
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
      if (this.boltAt && !this.door.broken) this.boltAt = 0;
      if (this.boltAt && this.w.now >= this.boltAt) {
        this.bolt();
        return;
      }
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
        const k = Math.min(
          1,
          this.t / (this.dashing ? LIFE.dash : LIFE.doorway),
        );
        p.lerpVectors(this.door.inside, this.door.step, k);
        p.y = Math.max(
          ctx.terrain.heightAt(p.x, p.z),
          THREE.MathUtils.lerp(this.door.inside.y, this.door.step.y, k),
        );
        this.yaw = Math.atan2(this.door.out.x, this.door.out.z);
        if (this.dashing) {
          this.play("run", 1.1, 0.08);
          this.barge();
        } else this.play("walk", 1);
        if (k >= 1) {
          if (this.dashing) {
            this.dashing = false;
            this.wind = 1;
            this.vx = this.door.out.x * this.who.run;
            this.vz = this.door.out.z * this.who.run;
            this.state = "wait";
            this.runHome();
          } else this.goTo(this.pick());
          this.t = 0;
        }
        break;
      }
      case "walk": {
        const s = this.spot!;
        const f = ctx.nav?.flowTo(s.x, s.z);
        // on her way she has the basket on her arm, whatever she is about to do
        this.showTool(s.tool === "wreath" ? "basket" : (s.tool ?? null));
        const v = this.duty ? 1.75 : this.who.walk;
        if (this.walk(dt, f, s.x, s.z, v, 0.35)) this.arrive();
        this.greet();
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
        if (this.sprawl(dt)) break;
        const f = ctx.nav?.flowTo(d.step.x, d.step.z);
        const v =
          this.state === "flee"
            ? this.who.run * 1.12 * this.lungs(dt)
            : this.who.run;
        if (this.walk(dt, f, d.step.x, d.step.z, v, 0.6)) {
          if (!this.letIn(dt)) break;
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
      case "panic":
        this.run(dt);
        break;
      case "caught":
        this.struggle(dt);
        break;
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
      if (this.hung.length) {
        const sp = Math.min(1, Math.hypot(this.vx, this.vz) / 1.5);
        for (const f of this.hung) f(this.w.now, sp, this.cur === "lay");
      }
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
    // whoever has a round to make stays near the square towards evening
    if (this.who.evening && this.w.late) return d[0]!;
    return d[this.turnNo++ % d.length]!;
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
      this.showTool(leaving || this.seated < 0.6 ? null : (s.tool ?? null));
      this.play(leaving || this.seated < 0.35 ? "walk" : s.act, 1, 0.5);
      if (!leaving) this.greet();
      if (leaving && this.seated <= 0) this.onward();
      return;
    }
    if (s.act === "pet" && this.tendCow(dt)) {
      if (this.t > this.stay && !(this.strays && s.where))
        this.goTo(this.pick());
      return;
    }
    const near = p.distanceTo(player.position) < 4.5;
    const calm = s.act === "idle" || s.act === "idle2";
    this.greet();
    if (near && !this.greeted && !BUSY_HANDS.has(s.act)) {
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
    if (s.act === "light" && this.t > 1.1 && !this.done) {
      this.done = true;
      this.w.tended(s);
    }
    if (this.t > this.stay && !(this.strays && s.where)) {
      if (s.act === "lay") this.w.leave(s);
      this.onward();
    }
  }
  /** The lamp has been lit. */
  private done = false;

  /** A friendly word, once a day, from those who have one. */
  private greet(): void {
    const lines = this.who.lines;
    if (!lines || this.spoke || this.w.night || this.duty) return;
    if (this.position.distanceTo(this.w.ctx.player.position) > 4) return;
    this.spoke = true;
    this.w.ctx.events.emit("notice", {
      title: this.who.name,
      text: lines[this.line++ % lines.length]!,
      tone: "info",
    });
  }
  private spoke = false;
  private line = Math.floor(Math.random() * 6);

  /** A new day: she greets the player again. */
  wake(): void {
    this.spoke = this.greeted = false;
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
    this.position.set(_v.x, ter.heightAt(_v.x, _v.z, _v.y), _v.z);
    this.root.updateMatrixWorld(true);
    doll.apply();
  }

  /** The dead are carried away in the morning. False if that has been done. */
  bury(): boolean {
    if (this.buried) return false;
    this.buried = true;
    this.doll?.dispose();
    this.doll = null;
    this.clean();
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
      (s === "busy" ||
        s === "wait" ||
        s === "follow" ||
        (s === "walk" && this.lips.length > 0)) &&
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
    if (this.lips.length) this.lookUp(dt, want !== 0);
    this.blinkT -= dt;
    if (this.blinkT < 0) this.blinkT = 2 + Math.random() * 4;
    const shut =
      this.blinkT < 0.16 ? Math.sin((this.blinkT / 0.16) * Math.PI) : 0;
    for (const m of this.lids) m.influences[m.index] = shut;
  }

  /** Lifts the face from the work in hand towards the player, with a smile. */
  private lookUp(dt: number, seen: boolean): void {
    const C = this.w.ctx.camera.position;
    const head = this.neck[1];
    if (!head) return;
    const near = seen && this.distToCam < 5.5;
    const glad = near && !this.w.night && this.w.now - this.hurtAt > 20;
    this.joy += ((glad ? 1 : 0) - this.joy) * Math.min(1, dt * 2.2);
    for (const m of this.lips) m.influences[m.index] = this.joy * 0.75;
    // where the face points now, up or down
    head.bone.getWorldQuaternion(_pq);
    this.ahead ??= new THREE.Vector3(0, 0, 1).applyQuaternion(
      this.restHead(head.bone).invert(),
    );
    _v.copy(this.ahead).applyQuaternion(_pq);
    const now = Math.asin(THREE.MathUtils.clamp(_v.y, -1, 1));
    head.bone.getWorldPosition(_v);
    const to = Math.atan2(
      C.y - _v.y - 0.08,
      Math.hypot(C.x - _v.x, C.z - _v.z),
    );
    const want = near ? THREE.MathUtils.clamp(to - now, -0.25, 0.85) : 0;
    this.lift += (want - this.lift) * Math.min(1, dt * 3.2);
    if (Math.abs(this.lift) < 0.01) return;
    const a = this.yaw + this.gaze;
    for (const n of this.neck) {
      if (!n.turned) n.base.copy(n.bone.quaternion);
      n.bone.parent!.getWorldQuaternion(_pq).invert();
      _axis.set(Math.cos(a), 0, -Math.sin(a)).applyQuaternion(_pq);
      n.bone.quaternion.premultiply(
        _tq.setFromAxisAngle(_axis, -this.lift * n.share),
      );
      n.bone.updateMatrixWorld(true);
      n.turned = true;
    }
  }
  /** World rotation of the head in the rest pose, for a body that faces +z. */
  private restHead(bone: THREE.Object3D): THREE.Quaternion {
    const q = new THREE.Quaternion();
    for (let o: THREE.Object3D | null = bone; o && o !== this.root;) {
      const r = this.rest.find((k) => k.o === o);
      q.premultiply(r ? r.q : o.quaternion);
      o = o.parent;
    }
    return q;
  }
  private ahead: THREE.Vector3 | null = null;
  private joy = 0;
  private lift = 0;
  private lips: { influences: number[]; index: number }[] = [];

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
