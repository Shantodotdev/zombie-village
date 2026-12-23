import * as THREE from "three";
import type { GameContext, System } from "../../core/types";
import type RAPIER from "@dimforge/rapier3d-compat";
import { GROUP } from "../physics/groups";
import { sfx } from "../player/audio";
import { impact } from "../effects/impact";
import { flames, type Flame } from "../effects/flames";
import { smoke } from "../effects/smoke";
import type { Leaf, Part } from "./door-wood";
import { HALL } from "./house-parts";

/** What the house builder knows about a front door. */
export interface DoorSpec {
  /** Index in HOUSES. */
  house: number;
  /** Boards and ironwork, in world space, closed. */
  mesh: THREE.Mesh;
  /** The same in pieces. */
  leaf: Leaf;
  /** Black, behind the leaf: hides the room as long as there is no hole. */
  curtain: THREE.Mesh;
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
  /** What happens to the leaf, and at which damage (0..1). */
  stages: [
    [0.13, "crack"],
    [0.25, "crack"],
    [0.36, "hole"],
    [0.47, "crack"],
    [0.57, "hole"],
    [0.67, "hinge"],
    [0.76, "hole"],
    [0.88, "hole"],
  ] as [number, "crack" | "hole" | "hinge"][],
  /** Pieces that have not come to rest after this long are stopped (s). */
  settle: 9,
  /** Health an arrow takes out of it. */
  arrow: 30,
  /**
   * Set alight by a fire arrow: seconds it burns and health lost per second (most of a whole
   * door: a second arrow finishes it), and how many tongues of fire spread over it.
   */
  burn: { time: 14, damage: 32, flames: 11 },
};

/** A door nobody opened hangs ajar this long before it slams (s). */
const SLAM_AT = 3.4;

const _m = new THREE.Matrix4();
const _m2 = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _n = new THREE.Vector3();
const _one = new THREE.Vector3(1, 1, 1);
const UP = new THREE.Vector3(0, 1, 0);
const ATTRS = ["position", "normal", "uv", "color", "aux"] as const;

/** A piece on its way to the floor. */
interface Loose {
  mesh: THREE.Mesh;
  body: RAPIER.RigidBody;
  age: number;
  speed: number;
  /** Comes down with a crash. */
  heavy: boolean;
  /** Its length, in the frame of the body. */
  along: THREE.Vector3;
}

/** One value on a spring: jolts and swings back. */
class Jolt {
  x = 0;
  v = 0;
  step(dt: number, w: number, damp: number): void {
    for (let left = dt; left > 0; left -= 0.008) {
      const h = Math.min(left, 0.008);
      this.v += (-w * w * this.x - 2 * damp * w * this.v) * h;
      this.x += this.v * h;
    }
    if (Math.abs(this.x) + Math.abs(this.v) * 0.05 < 2e-4) this.x = this.v = 0;
  }
}

/**
 * A front door that can be opened, beaten on and broken down. It goes board by board: cracked,
 * stove in, off its upper hinge, and in the end it falls into the house in one or two pieces.
 * It never blocks walking: the house footprint does, whoever goes in or out is moved
 * through the opening by the villagers' code.
 */
export class HouseDoor {
  readonly house: number;
  /** Where one stands to knock, or to break in. */
  readonly step: THREE.Vector3;
  /** Just inside the threshold; further back in the room once one can see into it. */
  readonly inside: THREE.Vector3;
  readonly out: THREE.Vector3;
  health = DOOR.health;
  broken = false;
  /** Barred from inside. */
  locked = false;
  /** Seconds the wood still burns, and the fire on it. */
  private burning = 0;
  private fires: Flame[] = [];
  private spreadIn = 0;
  private burnIn = 0;
  private smokeIn = 0;
  private charred = false;
  private angle = 0;
  private want = 0;
  private posed = "";
  /** Seconds since nobody opened it; it falls shut at SLAM_AT. */
  private ghost = Infinity;
  private onSlam: (() => void) | null = null;

  /** Along the door, away from the hinges. */
  private side: THREE.Vector3;
  private yaw: number;
  /** Blows: turning on the hinges, and leaning in at the top. */
  private kick = new Jolt();
  private lean = new Jolt();
  /** The upper hinge has torn out; 0..1 how far it has sunk since. */
  private hung = false;
  private sag = 0;

  private stage = 0;
  private there: boolean[];
  /** Boards whose stretch between the ledges is cracked, and by how much it is pushed in (rad). */
  private bent: number[];
  private moved = new Map<Part, THREE.Matrix4>();
  private base: { pos: Float32Array; nor: Float32Array; idx: Uint32Array };
  private paint: { color: Float32Array; aux: Float32Array };
  /** Boards nailed on, last one on top, and the damage they were nailed at. */
  private rough: { part: Part; at: number }[] = [];
  private stale = false;

  private loose: Loose[] = [];
  /** Everything that has come to rest, in one piece. */
  private wreck: THREE.Mesh | null = null;
  private room: RAPIER.Collider[] = [];
  private dust: { at: number; n: number }[] = [];
  private clock = 0;

  constructor(
    private ctx: GameContext,
    readonly spec: DoorSpec,
  ) {
    this.house = spec.house;
    this.out = spec.out;
    this.side = new THREE.Vector3().crossVectors(UP, spec.out).normalize();
    this.yaw = Math.atan2(spec.out.x, spec.out.z);
    this.step = spec.sill.clone().addScaledVector(spec.out, 1.35);
    this.step.y = ctx.terrain.heightAt(this.step.x, this.step.z);
    this.inside = spec.sill.clone();
    const g = spec.leaf.geometry;
    this.base = {
      pos: (g.getAttribute("position").array as Float32Array).slice(),
      nor: (g.getAttribute("normal").array as Float32Array).slice(),
      idx: (g.index!.array as Uint32Array).slice(),
    };
    this.paint = {
      color: (g.getAttribute("color").array as Float32Array).slice(),
      aux: (g.getAttribute("aux").array as Float32Array).slice(),
    };
    this.there = spec.leaf.parts.map(() => false);
    this.bent = Array.from({ length: spec.leaf.boards }, () => 0);
    spec.mesh.matrixAutoUpdate = false;
    this.whole();
  }

  /** 0 = whole, 1 = about to give way. */
  get damage(): number {
    return 1 - Math.max(0, this.health) / DOOR.health;
  }

  private get far(): number {
    return this.ctx.camera.position.distanceTo(this.spec.sill);
  }

  open(on: boolean): void {
    if (this.broken || (on && this.want > 0)) return;
    if (!on && this.want === 0) return;
    this.want = on ? DOOR.swing : 0;
    const d = this.far;
    if (d < 40) sfx.doorMove(on, 0.25 / (1 + d * 0.1), this.spec.sill);
  }

  get alight(): boolean {
    return this.burning > 0;
  }

  /** An arrow of the player's strikes it at `at`; a burning one sets the wood alight. */
  arrow(at: THREE.Vector3, fire: boolean): void {
    if (this.broken) return;
    if (fire) this.ignite(at);
    if (this.hit(DOOR.arrow, at, false))
      this.lost("Your arrows went through it.");
  }

  /**
   * Damage from outside, by someone standing at `from`. `blow` is false for what does not beat
   * on it: an arrow, or fire. True if this one broke it down.
   */
  hit(amount: number, from?: THREE.Vector3, blow = true): boolean {
    if (this.broken) return false;
    this.health -= amount;
    const { sill, width } = this.spec;
    const hurt = this.damage;
    const vol = 1 / (1 + this.far * 0.045);
    // where it lands: in front of whoever strikes, between belly and brow
    let across = from ? _v.copy(from).sub(sill).dot(this.side) : 0;
    across = THREE.MathUtils.clamp(
      across + (Math.random() - 0.5) * 0.35,
      -width / 2 + 0.06,
      width / 2 - 0.06,
    );
    const at = sill
      .clone()
      .addScaledVector(this.side, across)
      .addScaledVector(this.out, -0.08);
    at.y += 0.85 + Math.random() * 0.65;

    // it gives against the bar, more so the worse it holds
    if (blow) {
      const force = Math.min(1.6, 0.6 + amount * 0.05) * (0.7 + hurt * 1.5);
      this.kick.v += force * (0.5 + (across / width) * 0.7);
      this.lean.v += force * (0.45 - (across / width) * 0.3);

      sfx.doorHit(vol, hurt, sill);
      impact.burst("chips", at, this.out, 4 + Math.round(hurt * 7));
      this.dusty(2 + Math.round(hurt * 4), this.far > 40 ? 0 : 1);
    }

    this.shedRough(hurt);
    if (this.health <= 0) {
      this.smash();
      return true;
    }
    while (
      this.stage < DOOR.stages.length &&
      hurt >= DOOR.stages[this.stage]![0]
    ) {
      const what = DOOR.stages[this.stage++]![1];
      if (what === "hinge") this.unhinge();
      else if (what === "crack") this.crack(across);
      else this.stave(across);
      sfx.doorCrack(vol, sill);
      impact.burst("chips", at, this.out, 8);
    }
    // what is cracked is driven in further by every blow
    for (let b = 0; blow && b < this.bent.length; b++)
      if (this.bent[b]! > 0 && this.is("mid", b)) {
        this.bent[b] = Math.min(
          0.17,
          this.bent[b]! + 0.006 + Math.random() * 0.01,
        );
        this.stale = true;
      }
    return false;
  }

  /* ------------------------------------------------------------- fire */

  /** A place on the street side of the leaf, `across` from the middle and `up` from the sill. */
  private onFace(across: number, up: number): THREE.Vector3 {
    const p = this.spec.sill.clone().addScaledVector(this.side, across);
    p.addScaledVector(this.out, 0.09).y += up;
    return p;
  }

  private tongue(across: number, up: number, size: number): void {
    const f = flames.light(this.onFace(across, up), size, this.burning);
    // whoever stands in it is burnt
    f.body = this;
    this.fires.push(f);
  }

  private ignite(at: THREE.Vector3): void {
    if (!this.alight)
      this.ctx.events.emit("notice", {
        title: "A door is on fire",
        text: "The wood has caught from your arrow.",
        tone: "bad",
      });
    this.burning = DOOR.burn.time;
    for (const f of this.fires) f.left = this.burning;
    const half = this.spec.width / 2 - 0.1;
    this.tongue(
      THREE.MathUtils.clamp(
        _v.copy(at).sub(this.spec.sill).dot(this.side),
        -half,
        half,
      ),
      THREE.MathUtils.clamp(at.y - this.spec.sill.y - 0.15, 0.05, 1.6),
      0.65,
    );
  }

  private douse(): void {
    for (const f of this.fires) f.left = 0;
    this.fires.length = 0;
    this.burning = 0;
  }

  /** The fire spreads over it, blackens it and eats it away. */
  private burn(dt: number): void {
    this.burning -= dt;
    if (this.burning <= 0) return this.douse();
    const { width } = this.spec;
    this.spreadIn -= dt;
    if (this.spreadIn <= 0 && this.fires.length < DOOR.burn.flames) {
      this.spreadIn = 0.55;
      this.tongue(
        (Math.random() - 0.5) * (width - 0.15),
        0.05 + Math.random() * 1.55,
        0.55 + Math.random() * 0.4,
      );
    }
    this.smokeIn -= dt;
    if (this.smokeIn <= 0 && this.far < 85) {
      this.smokeIn = 0.16;
      const p = this.onFace((Math.random() - 0.5) * width, 1.7);
      smoke.puff(p.x, p.y, p.z, { size: 0.2, thick: 0.6, heat: 0.8 });
    }
    this.burnIn -= dt;
    if (this.burnIn > 0) return;
    this.burnIn = 0.3;
    this.char(0.975);
    if (this.hit(DOOR.burn.damage * 0.3, undefined, false))
      this.lost("The fire has eaten through it.");
  }

  private char(k: number): void {
    const a = this.spec.leaf.geometry.getAttribute(
      "color",
    ) as THREE.BufferAttribute;
    const c = a.array as Float32Array;
    for (let i = 0; i < c.length; i++) c[i]! *= k;
    a.needsUpdate = true;
    this.charred = true;
  }

  /** Brought down by the player, not by the dead. */
  private lost(how: string): void {
    this.ctx.events.emit("notice", {
      title: "A door is down",
      text: how,
      tone: "bad",
    });
  }

  /** Boards nailed across, from the street side. Closes a broken doorway again. */
  mend(amount: number): void {
    // the first board goes to beating out the flames
    this.douse();
    if (this.broken) this.propUp();
    const { parts } = this.spec.leaf;
    const n = this.rough.length;
    const part = parts.filter((p) => p.kind === "rough")[n];
    if (part) {
      // over the holes first
      const up = [1.05, 1.36, 0.74, 1.6, 0.44, 1.2][n]!;
      _q.setFromAxisAngle(this.out, (Math.random() - 0.5) * 0.17);
      this.moved.set(
        part,
        new THREE.Matrix4()
          .makeTranslation(
            part.at.x + this.side.x * (Math.random() - 0.5) * 0.04,
            this.spec.sill.y + up + (Math.random() - 0.5) * 0.06,
            part.at.z + this.side.z * (Math.random() - 0.5) * 0.04,
          )
          .multiply(_m.makeRotationFromQuaternion(_q))
          .multiply(_m2.makeTranslation(-part.at.x, -part.at.y, -part.at.z)),
      );
      this.there[parts.indexOf(part)] = true;
      this.rough.push({ part, at: this.damage });
      this.stale = true;
    }
    this.health = Math.min(DOOR.health, this.health + amount);
    this.kick.v += 0.35;
    sfx.doorHit(0.55 / (1 + this.far * 0.05), 0, this.spec.sill);
    if (this.stale) this.write();
  }

  /** Drifts open with nobody there and is thrown shut; `shut` is called at that moment. */
  haunt(shut: () => void): boolean {
    if (this.broken || this.want > 0 || this.angle > 0) return false;
    this.ghost = 0;
    this.onSlam = shut;
    return true;
  }

  repair(): void {
    const used =
      this.stage > 0 || this.broken || this.rough.length > 0 || this.charred;
    this.douse();
    this.health = DOOR.health;
    this.broken = false;
    this.want = this.angle = 0;
    this.ghost = Infinity;
    this.onSlam = null;
    if (used) this.letArrowsGo();
    this.clear();
    if (used) this.whole();
  }

  /* ----------------------------------------------------------- pieces */

  private is(kind: Part["kind"], board: number): boolean {
    const { parts } = this.spec.leaf;
    return this.there[
      parts.findIndex((p) => p.kind === kind && p.board === board)
    ]!;
  }

  private find(kind: Part["kind"], board?: number): Part[] {
    return this.spec.leaf.parts.filter(
      (p, i) =>
        this.there[i] && p.kind === kind && (board ?? p.board) === p.board,
    );
  }

  private drop(p: Part): void {
    this.there[this.spec.leaf.parts.indexOf(p)] = false;
    this.moved.delete(p);
    this.stale = true;
  }

  /** As the joiner left it. */
  private whole(): void {
    const { leaf, curtain, sill, out } = this.spec;
    this.charred = false;
    leaf.parts.forEach((p, i) => {
      this.there[i] =
        p.kind !== "stub" && p.kind !== "shard" && p.kind !== "rough";
    });
    this.bent.fill(0);
    this.moved.clear();
    this.rough.length = 0;
    this.stage = 0;
    this.hung = false;
    this.sag = 0;
    this.kick.x = this.kick.v = this.lean.x = this.lean.v = 0;
    curtain.visible = true;
    this.inside.copy(sill).addScaledVector(out, -0.75);
    const g = leaf.geometry;
    for (const n of ["color", "aux"] as const) {
      const a = g.getAttribute(n) as THREE.BufferAttribute;
      (a.array as Float32Array).set(this.paint[n]);
      a.needsUpdate = true;
    }
    this.write();
    this.posed = "";
    this.pose();
  }

  /** One can see in from now on. */
  private lookIn(): void {
    if (!this.spec.curtain.visible) return;
    this.spec.curtain.visible = false;
    this.inside.copy(this.spec.sill).addScaledVector(this.out, -1.75);
  }

  /** The torn wood of a piece shows. */
  private bare(p: Part): void {
    const { leaf } = this.spec;
    const g = leaf.geometry;
    for (const [n, from] of [
      ["color", leaf.rawColor],
      ["aux", leaf.rawAux],
    ] as const) {
      const a = g.getAttribute(n) as THREE.BufferAttribute;
      (a.array as Float32Array).set(
        from.subarray(p.v0 * 3, p.v1 * 3),
        p.v0 * 3,
      );
      a.needsUpdate = true;
    }
  }

  /** Which of the boards in `among` is nearest to a place across the door. */
  private nearest(among: number[], across: number): number | undefined {
    const { parts } = this.spec.leaf;
    const off = (b: number) => {
      const p = parts.find((o) => o.kind === "mid" && o.board === b)!;
      return Math.abs(
        _v.copy(p.at).sub(this.spec.sill).dot(this.side) - across,
      );
    };
    return [...among].sort((a, b) => off(a) - off(b))[0];
  }

  private boards(test: (b: number) => boolean): number[] {
    return this.bent.map((_, b) => b).filter(test);
  }

  private crack(across: number): void {
    const b = this.nearest(
      this.boards((i) => !this.bent[i] && this.is("mid", i)),
      across,
    );
    if (b === undefined) return;
    this.bent[b] = 0.035 + Math.random() * 0.03;
    for (const k of ["low", "mid", "top"] as const)
      for (const p of this.find(k, b)) this.bare(p);
    this.stale = true;
  }

  /** The stretch between the ledges is knocked out of a board. */
  private stave(across: number, quiet = false): void {
    // the one with the handle stays to the end; what is cracked goes first
    const can = this.boards(
      (i) => i < this.bent.length - 1 && this.is("mid", i),
    );
    const weak = can.filter((i) => this.bent[i]! > 0);
    const b = this.nearest(weak.length ? weak : can, across);
    if (b === undefined) return;
    for (const k of ["low", "top"] as const)
      for (const p of this.find(k, b)) this.bare(p);
    const [p] = this.find("mid", b);
    if (!p) return;
    if (!quiet) {
      this.throwIn([p], 2.4, 5);
      this.splinters(2 + Math.floor(Math.random() * 2), p.at, 2);
      this.dusty(8, 1);
    }
    this.drop(p);
    this.lookIn();
    this.letArrowsGo(p);
  }

  private unhinge(quiet = false): void {
    this.hung = true;
    this.lookIn();
    this.kick.v += 1.2;
    if (quiet) {
      this.sag = 1;
      return;
    }
    this.dusty(10, 1);
  }

  /** Nailed boards come off again as the door is beaten back to where it was. */
  private shedRough(hurt: number): void {
    while (this.rough.length) {
      const { part, at } = this.rough[this.rough.length - 1]!;
      if (hurt < at - 0.03) return;
      this.rough.pop();
      this.throwIn([part], -0.8, 3);
      this.drop(part);
      sfx.doorCrack(0.7 / (1 + this.far * 0.045), this.spec.sill);
    }
  }

  /** A beaten door set up in its frame again, holes and all; the player nails boards over it. */
  private propUp(): void {
    this.clear();
    this.broken = false;
    this.whole();
    this.health = 0;
    this.stage = DOOR.stages.length;
    for (const b of this.boards(() => true)) {
      this.bent[b] = 0.02 + Math.random() * 0.05;
      for (const k of ["low", "mid", "top"] as const)
        for (const p of this.find(k, b)) this.bare(p);
    }
    for (let i = 0; i < 3; i++) this.stave((Math.random() - 0.5) * 0.8, true);
    this.unhinge(true);
    this.stale = true;
  }

  private smash(): void {
    const { sill, leaf } = this.spec;
    this.pose();
    this.write();
    this.lookIn();
    this.broken = true;
    this.health = 0;
    if (this.alight) {
      // what was burning lies on the floor and dies there
      this.douse();
      for (const across of [-0.2, 0.25]) {
        const f = flames.light(this.onFace(across, 0.02), 0.34, 7);
        f.body = this;
        this.fires.push(f);
      }
    }
    sfx.doorBreak(1 / (1 + this.far * 0.03), sill);
    this.letArrowsGo();

    // a board or two flies by itself, the rest hangs together by its ledges
    const mids = this.find("mid").filter((p) => p.board < this.bent.length - 1);
    for (const p of mids.slice(0, 2)) {
      this.bare(p);
      this.throwIn([p], 2.8, 6);
      this.drop(p);
    }
    for (const p of this.find("bar")) {
      this.bare(p);
      this.throwIn([p], 1.8, 4);
      this.drop(p);
    }
    const left = leaf.parts.filter((_, i) => this.there[i]);
    if (Math.random() < 0.55) {
      // it parts along a seam
      const latch = (p: Part) =>
        p.kind === "back"
          ? p.board === 1
          : p.kind === "ring" || (p.kind !== "iron" && p.board >= 3);
      for (const p of this.find("back")) this.bare(p);
      this.throwIn(left.filter(latch), 2.6, 2.4, true);
      this.throwIn(
        left.filter((p) => !latch(p)),
        1.7,
        1.7,
        true,
      );
    } else this.throwIn(left, 2, 2, true);
    for (const p of left) this.drop(p);
    _v.copy(sill).y += 1;
    this.splinters(9, _v.clone(), 2.6);

    leaf.parts.forEach((p, i) => {
      if (p.kind !== "stub") return;
      this.there[i] = true;
      this.bare(p);
    });
    this.rough.length = 0;
    this.want = this.angle = 0;
    this.write();
    this.posed = "";
    this.pose();
    this.dusty(40, 2);
    this.dust.push(
      { at: this.clock + 0.12, n: 24 },
      { at: this.clock + 0.4, n: 16 },
    );
    _v.copy(sill).y += 1.1;
    for (let i = 0; i < 4; i++) {
      _n.copy(_v).addScaledVector(this.side, (i / 3 - 0.5) * 0.8);
      _n.y += Math.random() - 0.5;
      impact.burst("chips", _n, this.out, 7);
    }
  }

  /** Dust from the frame; `where` 0 = none, 1 = the edges, 2 = the whole doorway. */
  private dusty(n: number, where: number): void {
    const { sill, width, height } = this.spec;
    if (!where || this.far > 45) return;
    const p = new THREE.Vector3();
    while (n > 0) {
      const a = Math.random();
      const edge = Math.random() < 0.5 ? -0.5 : 0.5;
      const over = where === 1 && Math.random() < 0.6;
      const x = where === 2 || over ? a - 0.5 : edge;
      p.copy(sill)
        .addScaledVector(this.side, x * width)
        .addScaledVector(this.out, 0.02);
      p.y += over ? height : Math.random() * height;
      impact.burst("cloud", p, this.out, 2);
      n -= 2;
    }
  }

  /** Arrows in the leaf, or in one piece of it, lose their hold. */
  private letArrowsGo(p?: Part): void {
    const c = p ? p.at : _v.copy(this.spec.sill).clone();
    if (!p) c.y += this.spec.height / 2;
    const hx = p ? p.half.x : this.spec.width / 2;
    const hy = p ? p.half.y : this.spec.height / 2;
    const d = new THREE.Vector3();
    this.ctx.events.emit("solid-gone", {
      had: (q) => {
        d.copy(q).sub(c);
        return (
          Math.abs(d.dot(this.side)) < hx + 0.03 &&
          Math.abs(d.y) < hy + 0.05 &&
          Math.abs(d.dot(this.out)) < 0.4
        );
      },
    });
  }

  /* ----------------------------------------------------------- shapes */

  /** Bring the mesh in line with which pieces are there and where. */
  private write(): void {
    this.stale = false;
    const { leaf } = this.spec;
    const g = leaf.geometry as THREE.BufferGeometry & { boundsTree?: unknown };
    for (const p of this.find("mid")) {
      const a = this.bent[p.board]!;
      if (a)
        this.moved.set(
          p,
          new THREE.Matrix4()
            .makeTranslation(p.fold.x, p.fold.y, p.fold.z)
            .multiply(_m.makeRotationAxis(this.side, -a))
            .multiply(_m2.makeTranslation(-p.fold.x, -p.fold.y, -p.fold.z)),
        );
      else this.moved.delete(p);
    }
    const pos = g.getAttribute("position") as THREE.BufferAttribute;
    const nor = g.getAttribute("normal") as THREE.BufferAttribute;
    const idx = g.index!;
    let n = 0;
    leaf.parts.forEach((p, i) => {
      if (!this.there[i]) return;
      const from = this.base.idx.subarray(p.i0, p.i1);
      (idx.array as Uint32Array).set(from, n);
      n += from.length;
      const m = this.moved.get(p);
      const a = p.v0 * 3;
      const b = p.v1 * 3;
      (pos.array as Float32Array).set(this.base.pos.subarray(a, b), a);
      (nor.array as Float32Array).set(this.base.nor.subarray(a, b), a);
      if (!m) return;
      for (let v = p.v0; v < p.v1; v++) {
        _v.fromBufferAttribute(pos, v).applyMatrix4(m);
        pos.setXYZ(v, _v.x, _v.y, _v.z);
        _v.fromBufferAttribute(nor, v).transformDirection(m);
        nor.setXYZ(v, _v.x, _v.y, _v.z);
      }
    });
    idx.needsUpdate = pos.needsUpdate = nor.needsUpdate = true;
    g.setDrawRange(0, n);
    // the arrows' search tree was made for the old shape
    delete g.boundsTree;
  }

  /** Copy pieces of the leaf as they hang now, relative to `c`. */
  private slice(
    list: Part[],
    c: THREE.Vector3,
    turn?: THREE.Matrix4,
  ): THREE.BufferGeometry {
    const src = this.spec.leaf.geometry;
    const count = list.reduce((s, p) => s + p.v1 - p.v0, 0);
    const out = new THREE.BufferGeometry();
    for (const name of ATTRS) {
      const a = src.getAttribute(name) as THREE.BufferAttribute;
      const k = a.itemSize;
      const to = new Float32Array(count * k);
      let o = 0;
      for (const p of list) {
        to.set((a.array as Float32Array).subarray(p.v0 * k, p.v1 * k), o);
        o += (p.v1 - p.v0) * k;
      }
      out.setAttribute(name, new THREE.BufferAttribute(to, k));
    }
    const m = this.spec.mesh.matrix;
    const pos = out.getAttribute("position");
    const nor = out.getAttribute("normal");
    for (let v = 0; v < count; v++) {
      _v.fromBufferAttribute(pos, v).applyMatrix4(m);
      if (turn) _v.applyMatrix4(turn);
      pos.setXYZ(v, _v.x - c.x, _v.y - c.y, _v.z - c.z);
      _v.fromBufferAttribute(nor, v).transformDirection(m);
      if (turn) _v.transformDirection(turn);
      nor.setXYZ(v, _v.x, _v.y, _v.z);
    }
    const idx = new Uint32Array(list.reduce((s, p) => s + p.i1 - p.i0, 0));
    let o = 0;
    let base = 0;
    for (const p of list) {
      for (let i = p.i0; i < p.i1; i++)
        idx[o++] = this.base.idx[i]! - p.v0 + base;
      base += p.v1 - p.v0;
    }
    out.setIndex(new THREE.BufferAttribute(idx, 1));
    out.computeBoundingSphere();
    return out;
  }

  private meshOf(g: THREE.BufferGeometry): THREE.Mesh {
    const like = this.spec.mesh;
    const mesh = new THREE.Mesh(g, like.material);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.customDepthMaterial = like.customDepthMaterial;
    this.ctx.scene.add(mesh);
    return mesh;
  }

  /** Let pieces go as one body, `speed` m/s into the house (negative: out of it). */
  private throwIn(
    list: Part[],
    speed: number,
    spin: number,
    heavy = false,
    from?: THREE.Matrix4,
  ): void {
    const phys = this.ctx.physics;
    if (!phys || !list.length || this.far > 90) return;
    this.enclose();
    const R = phys.rapier;
    // the middle and extents of them all, in the frame of the door
    const box = new THREE.Box3();
    for (const p of list) {
      _v.copy(p.at).sub(this.spec.sill);
      _v.set(_v.dot(this.side), _v.y, _v.dot(this.out));
      box.expandByPoint(_n.copy(_v).sub(p.half));
      box.expandByPoint(_n.copy(_v).add(p.half));
    }
    const mid = box.getCenter(new THREE.Vector3());
    const half = box.getSize(new THREE.Vector3()).multiplyScalar(0.5);
    const c = this.spec.sill
      .clone()
      .addScaledVector(this.side, mid.x)
      .addScaledVector(this.out, mid.z);
    c.y += mid.y;
    const m = _m.copy(this.spec.mesh.matrix);
    if (from) m.premultiply(from);
    else if (list.length === 1) {
      const own = this.moved.get(list[0]!);
      if (own) m.multiply(own);
    }
    c.applyMatrix4(m);
    const lie = new THREE.Quaternion()
      .setFromRotationMatrix(m)
      .multiply(_q.setFromAxisAngle(UP, this.yaw));
    const r = () => Math.random() - 0.5;
    const mesh = this.meshOf(this.slice(list, c, from));
    mesh.position.copy(c);
    const v = -speed * (0.75 + Math.random() * 0.5);
    const stray = heavy ? 0.25 : 1.6;
    const w = -spin * (0.7 + Math.random() * 0.6);
    const wild = heavy ? 0.3 : 5;
    const body = phys.world.createRigidBody(
      R.RigidBodyDesc.dynamic()
        .setTranslation(c.x, c.y, c.z)
        .setLinvel(
          this.out.x * v + this.side.x * r() * stray,
          heavy ? 0 : 0.6 + Math.random(),
          this.out.z * v + this.side.z * r() * stray,
        )
        .setAngvel({
          x: this.side.x * w + r() * wild,
          y: r() * wild,
          z: this.side.z * w + r() * wild,
        })
        .setLinearDamping(0.1)
        .setAngularDamping(heavy ? 0.4 : 1),
    );
    const mass = Math.max(0.05, half.x * half.y * half.z * 8 * 650);
    const x = Math.max(0.008, half.x);
    const y = Math.max(0.008, half.y);
    const z = heavy ? 0.03 : Math.max(0.008, half.z);
    phys.world.createCollider(
      R.ColliderDesc.cuboid(x, y, z)
        .setRotation({ x: lie.x, y: lie.y, z: lie.z, w: lie.w })
        .setMass(Math.min(40, mass))
        .setFriction(0.75)
        .setRestitution(0.08)
        .setCollisionGroups(GROUP.wreck),
      body,
    );
    this.loose.push({
      mesh,
      body,
      age: 0,
      speed,
      heavy,
      along: new THREE.Vector3(+(x > y), +(x <= y), 0).applyQuaternion(lie),
    });
  }

  /** Slivers from around `at`. */
  private splinters(n: number, at: THREE.Vector3, speed: number): void {
    const all = this.spec.leaf.parts.filter((p) => p.kind === "shard");
    for (let i = 0; i < n; i++) {
      const p = all[Math.floor(Math.random() * all.length)]!;
      this.bare(p);
      const m = new THREE.Matrix4()
        .makeTranslation(
          at.x + this.side.x * (Math.random() - 0.5) * 0.7,
          at.y + (Math.random() - 0.5) * 0.9,
          at.z + this.side.z * (Math.random() - 0.5) * 0.7,
        )
        .multiply(_m2.makeTranslation(-p.at.x, -p.at.y, -p.at.z));
      // most go in, some spring back at whoever struck
      const back = Math.random() < 0.4;
      this.throwIn([p], back ? -speed * 0.6 : speed, 7, false, m);
    }
  }

  /** Floor, walls and doorstep for the pieces, which pass through the solid block of the house. */
  private enclose(): void {
    const phys = this.ctx.physics;
    if (!phys || this.room.length) return;
    const { sill } = this.spec;
    _q.setFromAxisAngle(UP, this.yaw);
    const rot = { x: _q.x, y: _q.y, z: _q.z, w: _q.w };
    const box = (
      x: number,
      y: number,
      z: number,
      hx: number,
      hy: number,
      hz: number,
    ) =>
      this.room.push(
        phys.world.createCollider(
          phys.rapier.ColliderDesc.cuboid(hx, hy, hz)
            .setTranslation(
              sill.x + this.side.x * x + this.out.x * z,
              sill.y + y,
              sill.z + this.side.z * x + this.out.z * z,
            )
            .setRotation(rot)
            .setFriction(0.8)
            .setCollisionGroups(GROUP.ground),
        ),
      );
    const d = HALL.depth / 2;
    const h = HALL.half;
    box(0, -0.48, -d + 0.1, h, 0.5, d + 0.15);
    for (const s of [-1, 1]) {
      box(s * (h + 0.25), 1, -d - 0.15, 0.25, 1.2, d);
      // the wall beside the doorway
      box(s * 1.05, 1, -0.1, 0.55, 1.2, 0.07);
    }
    box(0, 1, -HALL.depth - 0.4, h, 1.2, 0.25);
    box(0, -0.42, 0.42, 0.75, 0.3, 0.26);
    box(0.05, -0.58, 0.8, 0.75, 0.3, 0.23);
  }

  private clear(): void {
    const phys = this.ctx.physics;
    for (const l of this.loose) {
      phys?.remove(l.body);
      l.mesh.removeFromParent();
      l.mesh.geometry.dispose();
    }
    this.loose.length = 0;
    for (const c of this.room) phys?.world.removeCollider(c, false);
    this.room.length = 0;
    this.dust.length = 0;
    this.wreck?.removeFromParent();
    this.wreck?.geometry.dispose();
    this.wreck = null;
  }

  /** All of it lies still: from here on it is one mesh and no bodies. */
  private freeze(): void {
    const list = this.loose.map((l) => l.mesh);
    if (this.wreck) list.push(this.wreck);
    const sum = (f: (g: THREE.BufferGeometry) => number) =>
      list.reduce((s, m) => s + f(m.geometry), 0);
    const count = sum((g) => g.getAttribute("position").count);
    const c = this.spec.sill;
    const g = new THREE.BufferGeometry();
    const idx = new Uint32Array(sum((o) => o.index!.count));
    let base = 0;
    let n = 0;
    const at = list.map((m) => {
      const from = base;
      for (const i of m.geometry.index!.array) idx[n++] = i + from;
      base += m.geometry.getAttribute("position").count;
      m.updateMatrix();
      return from;
    });
    for (const name of ATTRS) {
      const k = list[0]!.geometry.getAttribute(name).itemSize;
      const to = new Float32Array(count * k);
      list.forEach((m, i) => {
        const a = m.geometry.getAttribute(name);
        if (name !== "position" && name !== "normal") {
          to.set(a.array as Float32Array, at[i]! * k);
          return;
        }
        for (let v = 0; v < a.count; v++) {
          _v.fromBufferAttribute(a, v);
          if (name === "position") _v.applyMatrix4(m.matrix).sub(c);
          else _v.transformDirection(m.matrix);
          _v.toArray(to, (at[i]! + v) * 3);
        }
      });
      g.setAttribute(name, new THREE.BufferAttribute(to, k));
    }
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeBoundingSphere();
    for (const l of this.loose) this.ctx.physics?.remove(l.body);
    this.loose.length = 0;
    for (const m of list) {
      m.removeFromParent();
      m.geometry.dispose();
    }
    this.wreck = this.meshOf(g);
    this.wreck.name = "door_wreck";
    this.wreck.position.copy(c);
  }

  /* ----------------------------------------------------------- moving */

  private pose(): void {
    const { hinge, sill, mesh } = this.spec;
    const g = this.ghost;
    const ajar =
      g < SLAM_AT
        ? 0.75 * THREE.MathUtils.smoothstep(g, 0, 2.2)
        : 0.75 * Math.max(0, 1 - (g - SLAM_AT) / 0.13);
    let a = this.angle + ajar;
    let lean = 0;
    let roll = 0;
    if (!this.broken) {
      const s = this.sag;
      // the bar keeps it from coming out
      a += Math.max(-0.008, Math.min(0.13, this.kick.x)) + 0.05 * s;
      lean =
        Math.max(-0.006, Math.min(0.09, this.lean.x)) +
        0.085 * s +
        (s > 0 ? this.damage * 0.03 : 0);
      roll = 0.024 * s;
    }
    const key = `${a.toFixed(5)}/${lean.toFixed(5)}/${roll.toFixed(5)}`;
    if (key === this.posed) return;
    this.posed = key;
    mesh.matrix
      .makeTranslation(hinge.x, sill.y + 0.03, hinge.z)
      .multiply(_m.makeRotationAxis(UP, a));
    if (lean) mesh.matrix.multiply(_m.makeRotationAxis(this.side, -lean));
    if (roll) mesh.matrix.multiply(_m.makeRotationAxis(this.out, -roll));
    mesh.matrix.multiply(
      _m.makeTranslation(-hinge.x, -sill.y - 0.03, -hinge.z),
    );
    mesh.matrixWorldNeedsUpdate = true;
  }

  update(dt: number): void {
    this.clock += dt;
    if (this.alight && !this.broken) this.burn(dt);
    if (!this.broken) {
      if (this.ghost < 10) {
        this.ghost += dt;
        if (this.onSlam && this.ghost > SLAM_AT + 0.12) {
          this.onSlam();
          this.onSlam = null;
          this.kick.v += 0.8;
        }
      }
      this.angle += (this.want - this.angle) * Math.min(1, dt * 5);
      if (Math.abs(this.want - this.angle) < 0.004) this.angle = this.want;
      this.kick.step(dt, 27, 0.22);
      this.lean.step(dt, 23, 0.25);
      if (this.hung && this.sag < 1) {
        this.sag = Math.min(1, this.sag + dt * (1.2 + this.sag * 9));
        if (this.sag === 1) this.lean.v += 0.5;
      }
      if (this.stale) this.write();
      this.pose();
    }
    for (let i = this.dust.length - 1; i >= 0; i--)
      if (this.clock > this.dust[i]!.at) {
        this.dusty(this.dust[i]!.n, 2);
        this.dust.splice(i, 1);
      }
    if (this.loose.length) this.fall(dt);
  }

  private fall(dt: number): void {
    let still = true;
    for (const l of this.loose) {
      l.age += dt;
      if (l.body.isSleeping()) continue;
      if (l.age < DOOR.settle) still = false;
      const t = l.body.translation();
      const r = l.body.rotation();
      l.mesh.position.set(t.x, t.y, t.z);
      l.mesh.quaternion.set(r.x, r.y, r.z, r.w);
      const v = l.body.linvel();
      const speed = Math.hypot(v.x, v.y, v.z);
      if (l.heavy && l.speed - speed > 0.9) {
        l.heavy = false;
        sfx.doorFall(1 / (1 + this.far * 0.05), t);
        _v.set(t.x, this.spec.sill.y + 0.08, t.z);
        for (let k = 0; k < 6; k++) {
          _n.copy(_v)
            .addScaledVector(this.side, (Math.random() - 0.5) * 1.2)
            .addScaledVector(this.out, (Math.random() - 0.3) * 1.4);
          impact.burst("cloud", _n, UP, 3);
        }
      }
      l.speed = speed;
      // nothing stays standing on its end
      if (l.age > 0.8 && speed < 0.25) {
        _v.copy(l.along).applyQuaternion(l.mesh.quaternion);
        if (Math.abs(_v.y) > 0.75) {
          _n.crossVectors(_v, UP).normalize();
          if (_n.lengthSq() < 0.5) _n.copy(this.side);
          const w = _v.y > 0 ? -3 : 3;
          l.body.setAngvel({ x: _n.x * w, y: 0, z: _n.z * w }, true);
        }
      }
    }
    if (still) this.freeze();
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
