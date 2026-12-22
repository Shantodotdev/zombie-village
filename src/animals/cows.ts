import * as THREE from "three";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import type { Damageable, GameContext, System } from "../core/types";
import { sfx } from "../player/audio";
import { PASTURE } from "../world/layout";
import { COATS, loadCowKit } from "./cowModel";
import { CowRig } from "./cowRig";

/**
 * The herd in the fenced pasture. By day it grazes in a loose group that drifts over the field;
 * at night it gathers at the barn side to lie down. Zombies and a sprinting player startle it.
 * This file decides where cows go; cowRig.ts moves their bodies.
 */

const { clamp, damp } = THREE.MathUtils;

const T = {
  walk: 0.85, // m/s
  creep: 0.28, // step by step while grazing
  trot: 2.75,
  turnRadius: 1.35, // m, cows walk in an arc
  /** Body = two circles, this far before and behind the middle. */
  half: 0.55,
  radius: 0.42,
  fence: 0.75, // closest a body circle comes to the fence
  herd: 9, // m, how loose the group is by day
  apart: 3.4, // m, room each cow likes to have
  zombieFear: 13,
  calmAfter: 7, // s without a threat
  think: 0.25, // s between decisions
  shadow: 38, // m
};

/** Resting place: the south side of the pasture, across the fence from the barn. */
const REST = { x: 57, z: -38.5 };
/** Bed of each cow relative to REST, whether it lies (1) or dozes on its feet (0), and its heading. */
const BEDS: [x: number, z: number, lies: 0 | 1, yaw: number][] = [
  [0, 0, 1, 1.3],
  [4.1, -1.2, 1, -2.5],
  [-3.7, -1.5, 1, 2.2],
  [1.4, -3.9, 0, -0.6],
  [7.6, -0.4, 1, -1.4],
  [5.4, -4.9, 1, 0.5],
  [-2.2, -5.2, 0, 0.9],
];

type State = "graze" | "stand" | "walk" | "rest" | "flee" | "watch";

export interface HerdMember {
  /** Live position of the middle of the body, on the ground. */
  readonly position: THREE.Vector3;
  readonly yaw: number;
}

export interface CowSystem extends System {
  /** The cows, for villagers who walk up to one. */
  herd: HerdMember[];
}

interface Cow extends HerdMember {
  rig: CowRig;
  bed: (typeof BEDS)[number];
  state: State;
  timer: number;
  tx: number;
  tz: number;
  yaw: number;
  /** Forward speed now and wanted. */
  v: number;
  want: number;
  /** Heading wanted. */
  aim: number;
  creep: number;
  think: number;
  calm: number;
  /** Seconds until a neighbour's fright reaches it, or -1. */
  spook: number;
  trot: number;
  owed: number;
  skip: number;
}

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
/** Headings tried when something is in the way, nearest first. */
const DETOURS = [0, 0.45, -0.45, 0.9, -0.9, 1.4, -1.4, 2];

export async function createCows(ctx: GameContext): Promise<CowSystem> {
  const herd: Cow[] = [];
  let kit;
  try {
    kit = await loadCowKit(ctx.assets);
  } catch (err) {
    console.warn("[cows] model missing, no cows", err);
    return { herd, update() {} };
  }

  const probe = { x: 0, z: 0 };
  const anchor = { x: 66, z: -56, timer: 50 };
  /** Nearest danger found by the last look round. */
  const threat = { x: 0, z: 0, d: Infinity, y: 0 };
  const last = { x: 0, z: 0, speed: 0, seen: false };
  const x0 = PASTURE.x0 + T.fence;
  const x1 = PASTURE.x1 - T.fence;
  const z0 = PASTURE.z0 + T.fence;
  const z1 = PASTURE.z1 - T.fence;

  function free(x: number, z: number, r: number): boolean {
    if (x < x0 + r || x > x1 - r || z < z0 + r || z > z1 - r) return false;
    probe.x = x;
    probe.z = z;
    return !ctx.collision.resolve(probe, r);
  }

  const night = () => (ctx.time?.nightFactor ?? 0) > 0.55;

  // ---------------------------------------------------------------- moods

  function enter(cow: Cow, state: State, time: number): void {
    cow.state = state;
    cow.timer = time;
    const rig = cow.rig;
    rig.graze = state === "graze" ? 1 : 0;
    rig.lie = state === "rest" && cow.bed[2] ? 1 : 0;
    rig.sleepy = 0;
    rig.hurry = state === "flee" ? 2.4 : 1;
    if (state !== "walk" && state !== "flee") cow.want = 0;
  }

  function walkTo(cow: Cow, x: number, z: number): void {
    cow.tx = x;
    cow.tz = z;
    enter(cow, "walk", 70);
  }

  /** A free spot in the loose group, away from the others. */
  function newSpot(cow: Cow): void {
    let best = -Infinity;
    let bx = anchor.x;
    let bz = anchor.z;
    for (let i = 0; i < 10; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * T.herd;
      const x = anchor.x + Math.cos(a) * r;
      const z = anchor.z + Math.sin(a) * r;
      if (!free(x, z, 1.4)) continue;
      let near = 9;
      for (const o of herd)
        if (o !== cow)
          near = Math.min(near, Math.hypot(o.tx - x, o.tz - z) - T.apart);
      const far = Math.hypot(x - cow.position.x, z - cow.position.z);
      const score = Math.min(near, 2) * 2 - Math.max(0, far - 6) * 0.15;
      if (score > best) {
        best = score;
        bx = x;
        bz = z;
      }
    }
    walkTo(cow, bx, bz);
  }

  function choose(cow: Cow): void {
    const p = cow.position;
    if (night()) {
      const bx = REST.x + cow.bed[0];
      const bz = REST.z + cow.bed[1];
      const far = Math.hypot(p.x - bx, p.z - bz);
      const h = cow.bed[3];
      // comes in from behind its bed, so that they do not all lie the same way
      if (far > 4.5) walkTo(cow, bx - Math.sin(h) * 3, bz - Math.cos(h) * 3);
      else if (far > 1.3) walkTo(cow, bx, bz);
      else enter(cow, "rest", rand(12, 30));
      return;
    }
    const strayed = Math.hypot(p.x - anchor.x, p.z - anchor.z) > T.herd + 2;
    const r = Math.random();
    if (strayed || r < 0.22) newSpot(cow);
    else if (r < 0.85 || cow.state === "stand") {
      enter(cow, "graze", rand(18, 45));
      cow.creep = rand(1, 5);
    } else enter(cow, "stand", rand(6, 14));
  }

  // ---------------------------------------------------------------- fear

  /** Sets `threat` to the closest danger to this cow; an empty Set walk costs nothing. */
  function lookRound(cow: Cow): void {
    const p = cow.position;
    threat.d = Infinity;
    for (const d of ctx.damageables as Set<Damageable>) {
      if (!d.alive || !("prey" in d)) continue;
      const z = d.root.position;
      const dist = Math.hypot(z.x - p.x, z.z - p.z);
      if (dist < T.zombieFear && dist < threat.d) {
        threat.d = dist;
        threat.x = z.x;
        threat.z = z.z;
        threat.y = z.y + 1.6;
      }
    }
    // a player who runs straight at them
    if (last.speed > 4.3 && ctx.player) {
      const q = ctx.player.position;
      const dist = Math.hypot(q.x - p.x, q.z - p.z);
      const closing =
        ((p.x - q.x) * playerV.x + (p.z - q.z) * playerV.z) /
        Math.max(dist * last.speed, 1e-3);
      if (dist < 8 && closing > 0.6 && dist < threat.d) {
        threat.d = dist;
        threat.x = q.x;
        threat.z = q.z;
        threat.y = q.y;
      }
    }
  }
  const playerV = { x: 0, z: 0 };
  let mooIn = rand(12, 40);

  function moo(cow: Cow): void {
    sfx.moo(cow.position);
    cow.rig.low();
    mooIn = night() ? rand(80, 180) : rand(25, 60);
  }

  function startle(cow: Cow): void {
    if (cow.state !== "flee") {
      cow.trot = T.trot * rand(0.9, 1.1);
      cow.rig.startle();
      if (cow.spook < 0 && !herd.some((o) => o.state === "flee")) moo(cow);
    }
    enter(cow, "flee", 9);
    cow.calm = 0;
    cow.rig.look.set(threat.x, threat.y, threat.z);
    // run to the free spot that puts most room between them, without passing it
    const p = cow.position;
    const away = Math.atan2(p.x - threat.x, p.z - threat.z);
    let best = -Infinity;
    for (let i = 0; i < 9; i++) {
      const a = away + (i - 4) * 0.4;
      const r = i % 2 ? 13 : 19;
      const x = clamp(p.x + Math.sin(a) * r, x0 + 1.5, x1 - 1.5);
      const z = clamp(p.z + Math.cos(a) * r, z0 + 1.5, z1 - 1.5);
      if (!free(x, z, 0.8)) continue;
      let score = Math.hypot(x - threat.x, z - threat.z);
      score -= Math.abs(i - 4) * 0.7;
      score -= Math.abs(wrap(a - cow.yaw)) * 0.8;
      score -= Math.hypot(x - 70, z + 58) * 0.12; // keeps the herd together
      if (score > best) {
        best = score;
        cow.tx = x;
        cow.tz = z;
      }
    }
    for (const o of herd)
      if (o !== cow && o.state !== "flee" && o.spook < 0)
        if (o.position.distanceToSquared(p) < 110) o.spook = rand(0.15, 0.8);
  }

  // ---------------------------------------------------------------- deciding

  function think(cow: Cow): void {
    const p = cow.position;
    const rig = cow.rig;
    lookRound(cow);
    const scared = threat.d < Infinity;
    if (scared) {
      cow.calm = 0;
      rig.look.set(threat.x, threat.y, threat.z);
      const arrived = Math.hypot(cow.tx - p.x, cow.tz - p.z) < 2;
      if (cow.state !== "flee") startle(cow);
      else if (arrived || threat.d < 6) startle(cow);
    } else if (cow.state === "flee") {
      cow.calm += T.think;
      const left = Math.hypot(cow.tx - p.x, cow.tz - p.z);
      if (left < 1.6 || cow.calm > 5) {
        enter(cow, "watch", rand(5, T.calmAfter + 4));
      }
    }

    // who is worth a look
    let dp = 99;
    if (ctx.player) {
      const q = ctx.player.position;
      dp = Math.hypot(q.x - p.x, q.z - p.z);
    }
    if (cow.state === "watch" || cow.state === "flee") {
      rig.lookOn = cow.state === "watch";
      rig.alert = 1;
    } else if (dp < 6.5 && rig.sleepy < 0.5) {
      // a grazing cow only lifts its head for someone close
      rig.lookOn = true;
      rig.alert = dp < 4 ? 0.55 : 0.3;
      rig.graze = cow.state === "graze" && dp > 4 ? 1 : 0;
      if (dp < 1.5 && !rig.lying && last.speed > 0.2 && cow.v < 0.1) {
        // too close: walk off a few steps
        const q = ctx.player.position;
        const a =
          Math.atan2(p.x - q.x, p.z - q.z) * 0.5 +
          (cow.yaw + wrap(Math.atan2(p.x - q.x, p.z - q.z) - cow.yaw)) * 0.5;
        const x = clamp(p.x + Math.sin(a) * 4, x0 + 1, x1 - 1);
        const z = clamp(p.z + Math.cos(a) * 4, z0 + 1, z1 - 1);
        if (free(x, z, 0.6)) walkTo(cow, x, z);
      }
    } else {
      rig.lookOn = false;
      rig.alert = 0;
      rig.graze = cow.state === "graze" ? 1 : 0;
    }
    rig.chewing =
      cow.state === "graze" ||
      ((cow.state === "stand" || cow.state === "rest") &&
        rig.sleepy === 0 &&
        Math.sin(rig.clock * 0.21) > -0.55);

    // ---- where to
    if (cow.state === "walk" || cow.state === "flee") {
      const dx = cow.tx - p.x;
      const dz = cow.tz - p.z;
      const dist = Math.hypot(dx, dz);
      let sx = dx / Math.max(dist, 1e-3);
      let sz = dz / Math.max(dist, 1e-3);
      for (const o of herd) {
        if (o === cow) continue;
        const ox = p.x - o.position.x;
        const oz = p.z - o.position.z;
        const d = Math.hypot(ox, oz);
        if (d > 3.6 || d < 1e-3) continue;
        // give way, more to the side than backwards
        const w = (3.6 - d) * (cow.state === "flee" ? 0.35 : 0.5);
        sx += (ox / d) * w;
        sz += (oz / d) * w;
      }
      const base = Math.atan2(sx, sz);
      cow.aim = base;
      for (const off of DETOURS) {
        const a = base + off;
        const s = Math.sin(a);
        const c = Math.cos(a);
        if (
          free(p.x + s * 1.5, p.z + c * 1.5, 0.5) &&
          (dist < 2.6 || free(p.x + s * 2.6, p.z + c * 2.6, 0.5))
        ) {
          cow.aim = a;
          break;
        }
      }
      if (cow.state === "flee") cow.want = cow.trot;
      else {
        cow.want = T.walk * Math.min(1, 0.35 + dist * 0.4);
        if (dist < 0.7) choose(cow);
      }
    } else if (cow.state === "graze") {
      cow.creep -= T.think;
      if (cow.want > 0 && cow.creep <= 0) {
        cow.want = 0;
        cow.creep = rand(4, 11);
      } else if (cow.want === 0 && cow.creep <= 0 && rig.graze) {
        cow.want = T.creep;
        cow.creep = rand(2, 4.5);
        cow.aim = cow.yaw + rand(-0.9, 0.9);
      }
      if (cow.want > 0) {
        const s = Math.sin(cow.aim);
        const c = Math.cos(cow.aim);
        let ok = free(p.x + s * 1.7, p.z + c * 1.7, 0.5);
        for (const o of herd)
          if (
            o !== cow &&
            Math.hypot(
              p.x + s * 1.6 - o.position.x,
              p.z + c * 1.6 - o.position.z,
            ) < 2.2
          )
            ok = false;
        if (!ok) cow.aim += 0.7;
      }
    }

    if (cow.state === "rest") {
      if (!night() && ctx.time?.phase !== "dawn") choose(cow);
      else if (cow.timer <= 0) {
        cow.timer = rand(14, 40);
        rig.sleepy = Math.random() < 0.45 ? 1 : 0;
      }
    } else if (cow.timer <= 0) choose(cow);
    else if (
      night() &&
      (cow.state === "graze" || cow.state === "stand") &&
      cow.timer > 6
    )
      cow.timer = rand(0, 6); // evening: they set off one after the other
  }

  // ---------------------------------------------------------------- moving

  function move(cow: Cow, dt: number): void {
    const rig = cow.rig;
    const p = cow.position;
    if (rig.lying > 0) {
      cow.v = 0;
      return;
    }
    const diff = wrap(cow.aim - cow.yaw);
    // slows down for a turn, and turns by walking
    const want =
      cow.want * (cow.want > T.walk ? 1 : 0.45 + 0.55 * Math.cos(diff / 1.6));
    const rate = cow.state === "flee" ? 3.2 : 0.9;
    cow.v += clamp(want - cow.v, -rate * 1.6 * dt, rate * dt);
    if (cow.v > 0.02) {
      const turn = cow.v / (T.turnRadius + cow.v * 0.35);
      cow.yaw = wrap(cow.yaw + clamp(diff * 1.6, -turn, turn) * dt);
      p.x += Math.sin(cow.yaw) * cow.v * dt;
      p.z += Math.cos(cow.yaw) * cow.v * dt;
    }
  }

  /** Keeps both ends of the body out of walls, trees, other cows; also turns the cow. */
  function push(cow: Cow, fx: number, fz: number, bx: number, bz: number) {
    const p = cow.position;
    p.x += (fx + bx) * 0.5;
    p.z += (fz + bz) * 0.5;
    const s = Math.sin(cow.yaw);
    const c = Math.cos(cow.yaw);
    cow.yaw = wrap(
      cow.yaw + (((fx - bx) * c - (fz - bz) * s) * 0.5) / (T.half * 2),
    );
  }

  function separate(dt: number): void {
    const min = T.radius * 2;
    const soft = Math.min(1, dt * 8);
    for (let i = 0; i < herd.length; i++) {
      const a = herd[i];
      for (let j = i + 1; j < herd.length; j++) {
        const b = herd[j];
        if (a.position.distanceToSquared(b.position) > 4.2) continue;
        const wa = a.rig.lying > 0 ? 0 : b.rig.lying > 0 ? 1 : 0.5;
        const wb = b.rig.lying > 0 ? 0 : 1 - wa;
        for (let k = -1; k <= 1; k += 2)
          for (let l = -1; l <= 1; l += 2) {
            const ax = a.position.x + Math.sin(a.yaw) * T.half * k;
            const az = a.position.z + Math.cos(a.yaw) * T.half * k;
            const bx = b.position.x + Math.sin(b.yaw) * T.half * l;
            const bz = b.position.z + Math.cos(b.yaw) * T.half * l;
            const dx = ax - bx;
            const dz = az - bz;
            const d = Math.hypot(dx, dz);
            if (d >= min || d < 1e-4) continue;
            const f = ((min - d) / d) * soft;
            if (k > 0) push(a, dx * f * wa, dz * f * wa, 0, 0);
            else push(a, 0, 0, dx * f * wa, dz * f * wa);
            if (l > 0) push(b, -dx * f * wb, -dz * f * wb, 0, 0);
            else push(b, 0, 0, -dx * f * wb, -dz * f * wb);
          }
      }
    }
  }

  /** Solid things and the fence. Only needed while the cow is under way. */
  function confine(cow: Cow): void {
    for (let k = -1; k <= 1; k += 2) {
      const x = cow.position.x + Math.sin(cow.yaw) * T.half * k;
      const z = cow.position.z + Math.cos(cow.yaw) * T.half * k;
      probe.x = clamp(x, x0, x1);
      probe.z = clamp(z, z0, z1);
      ctx.collision.resolve(probe, T.radius);
      const dx = probe.x - x;
      const dz = probe.z - z;
      if (dx === 0 && dz === 0) continue;
      if (k > 0) push(cow, dx, dz, 0, 0);
      else push(cow, 0, 0, dx, dz);
    }
  }

  /** Half a ton does not give way: the player goes round. */
  function blockPlayer(cow: Cow): void {
    const q = ctx.player?.position;
    if (!q) return;
    const p = cow.position;
    if (Math.abs(q.x - p.x) > 1.6 || Math.abs(q.z - p.z) > 1.6) return;
    if (q.y - p.y > 3.2) return;
    const min = T.radius + 0.3;
    for (let k = -1; k <= 1; k++) {
      const dx = q.x - (p.x + Math.sin(cow.yaw) * (T.half + 0.1) * k);
      const dz = q.z - (p.z + Math.cos(cow.yaw) * (T.half + 0.1) * k);
      const d = Math.hypot(dx, dz);
      if (d >= min || d < 1e-4) continue;
      q.x += (dx / d) * (min - d);
      q.z += (dz / d) * (min - d);
    }
  }

  // ---------------------------------------------------------------- start

  COATS.forEach((coat, i) => {
    const rig = new CowRig(kit, coat, i + 1, ctx.terrain, cloneSkinned);
    ctx.scene.add(rig.root);
    const cow: Cow = {
      rig,
      position: rig.root.position,
      bed: BEDS[i % BEDS.length],
      state: "stand",
      timer: 0,
      tx: 0,
      tz: 0,
      yaw: rand(-Math.PI, Math.PI),
      v: 0,
      want: 0,
      aim: 0,
      creep: 3,
      think: rand(0, T.think),
      calm: 0,
      spook: -1,
      trot: T.trot,
      owed: 0,
      skip: i,
    };
    herd.push(cow);
    if (night()) {
      cow.tx = REST.x + cow.bed[0];
      cow.tz = REST.z + cow.bed[1];
      enter(cow, "rest", rand(5, 20));
    } else {
      newSpot(cow);
      enter(cow, "graze", rand(4, 30));
    }
    cow.aim = cow.yaw;
    rig.place(cow.tx, cow.tz, cow.yaw);
    for (let k = 0; k < 3; k++) rig.update(0.05);
  });

  // ---------------------------------------------------------------- frame

  let frame = 0;
  return {
    herd,
    update(dt) {
      if (dt <= 0) return;
      frame++;
      const cam = ctx.camera;
      const cp = cam.position;
      const e = cam.matrixWorld.elements; // third column looks backwards

      if (ctx.player) {
        const q = ctx.player.position;
        const vx = (q.x - last.x) / dt;
        const vz = (q.z - last.z) / dt;
        const ok = last.seen && Math.hypot(vx, vz) < 12; // not a teleport
        playerV.x = damp(playerV.x, ok ? vx : 0, 8, dt);
        playerV.z = damp(playerV.z, ok ? vz : 0, 8, dt);
        last.speed = Math.hypot(playerV.x, playerV.z);
        last.x = q.x;
        last.z = q.z;
        last.seen = true;
      }

      // the whole group drifts across the field
      anchor.timer -= dt;
      if (anchor.timer <= 0) {
        anchor.timer = rand(60, 120);
        anchor.x = clamp(
          anchor.x + rand(-14, 14),
          PASTURE.x0 + 12,
          PASTURE.x1 - 12,
        );
        anchor.z = clamp(
          anchor.z + rand(-14, 14),
          PASTURE.z0 + 12,
          PASTURE.z1 - 14,
        );
      }

      mooIn -= dt;
      if (mooIn <= 0) {
        const cow = herd[Math.floor(Math.random() * herd.length)];
        // not with a mouthful of grass, nor asleep: try another one shortly
        if (cow.rig.graze || cow.rig.sleepy) mooIn = 1;
        else moo(cow);
      }

      const glint = 1 - 0.72 * (ctx.time?.nightFactor ?? 0);
      for (const cow of herd) {
        const rig = cow.rig;
        cow.timer -= dt;
        cow.think -= dt;
        if (cow.spook >= 0) {
          cow.spook -= dt;
          if (cow.spook < 0) startle(cow);
        }
        if (cow.think <= 0) {
          cow.think += T.think;
          think(cow);
        }
        move(cow, dt);
        if (cow.v > 0.02) confine(cow);
      }
      separate(dt);

      for (const cow of herd) {
        const rig = cow.rig;
        const p = cow.position;
        blockPlayer(cow);
        const dx = p.x - cp.x;
        const dz = p.z - cp.z;
        const d = Math.hypot(dx, dz);
        const behind = dx * -e[8] + dz * -e[10] < -3;
        // far or unseen bodies are posed less often
        const every = behind || d > 85 ? 6 : d > 45 ? 3 : d > 25 ? 2 : 1;
        cow.owed += dt;
        if ((frame + cow.skip) % every) continue;
        rig.yaw = cow.yaw;
        rig.uniforms.uGlint.value = glint;
        rig.setShadow(d < T.shadow);
        rig.update(Math.min(cow.owed, 0.25));
        cow.owed = 0;
      }
    },
  };
}
