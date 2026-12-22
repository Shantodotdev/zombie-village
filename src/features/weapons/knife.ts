import * as THREE from "three";
import type { Damageable, GameContext } from "../../core/types";
import { KNIFE } from "../../core/config";
import { kickCamera, playerStatus as ps } from "../player/status";
import { sfx } from "../player/audio";
import { impact } from "../effects/impact";
import { placeHand, type Arms } from "./arms";
import { buildKnifeProcedural, lift } from "./models";
import type { SolidIndex } from "./solids";
import {
  COMBO,
  DRAW,
  IDLE,
  Pose,
  SPRINT,
  THRUST,
  Track,
  toPose,
  type Move,
} from "./knife-moves";

const smooth = (t: number) => t * t * (3 - 2 * t);
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const clamp01 = (t: number) => clamp(t, 0, 1);

/** Surfaces a blade only scrapes. */
const HARD = /stone|rock|boulder|chimney|fire_pit|roofTile|glass|iron|panes/i;
const KNIFE_GRIP = 0.075; // handle centre, along the knife's +Z
const BLADE_TIP = 0.235; // from the grip centre
const BLADE_BASE = 0.085;
/** A click this long before the arm is free again still counts. */
const BUFFER = 0.24;
/** The next cut of the combo, if the click comes within this time after the last one. */
const COMBO_KEEP = 0.95;

type Struck = "air" | "flesh" | "wood" | "stone" | "ground" | "prop";

export interface KnifeInput {
  canAct: boolean;
  light: boolean;
  heavy: boolean;
}

export interface KnifePose {
  /** 0 = in the hand, 1 = put away. */
  lowered: number;
  wallTuck: number;
}

export interface Knife {
  root: THREE.Group;
  update(dt: number, input: KnifeInput): void;
  pose(dt: number, time: number, state: KnifePose): void;
}

export function createKnife(
  ctx: GameContext,
  o: {
    parent: THREE.Object3D;
    model: THREE.Object3D | null;
    arms: Arms;
    solids: SolidIndex;
  },
): Knife {
  const cam = ctx.camera;
  const { arms } = o;

  // ------------------------------------------------------------ view-model
  const root = new THREE.Group();
  o.parent.add(root);
  const mesh = o.model ?? buildKnifeProcedural();
  lift(mesh);
  // the knife sits in the fist: blade (-Z) out of the index side (+Y), edge to the knuckles
  const holder = new THREE.Group();
  holder.add(mesh);
  holder.quaternion.setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(
      new THREE.Vector3(1, 0, 0),
      new THREE.Vector3(0, 0, 1),
      new THREE.Vector3(0, -1, 0),
    ),
  );
  holder.position.set(0, 0, -KNIFE_GRIP).applyQuaternion(holder.quaternion);
  arms.knife.mesh.add(holder);
  root.add(arms.knife.mesh);
  const blood = bloodyBlade(mesh);
  const trail = makeTrail();
  root.add(trail.mesh);

  // ------------------------------------------------------------ state
  const idle = toPose(IDLE);
  const sprint = toPose(SPRINT);
  /** Pose of the running movement, before sway, bob and the rest. */
  const base = new Pose().copy(idle);
  const out = new Pose();
  const tmp = new Pose();

  let track: Track | null = null;
  let move: Move | null = null;
  let t = 0;
  let heavy = false;
  let struck = true;
  let swished = true;
  let kicks = 0;
  /** Seconds of hit-stop left, and of the slower drag through the body after it. */
  let stop = 0;
  let drag = 0;
  let tremble = 0;
  /** Stepping in towards the target, so that the blade really gets there. */
  let reach = 0;
  let lunge = 0;

  let cd = 0;
  let combo = 0;
  let sinceCut = 9;
  let buffered: "light" | "heavy" | null = null;
  let bufferT = 0;
  let heldL = false;
  let heldR = false;
  let away = true;
  let drawTrack: Track | null = null;

  const v1 = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  const v3 = new THREE.Vector3();
  const v4 = new THREE.Vector3();
  const rootV = new THREE.Vector3();
  const headV = new THREE.Vector3();
  const lookDir = new THREE.Vector3();
  const qTmp = new THREE.Quaternion();
  const eTmp = new THREE.Euler();
  let now = 0;

  function play(next: Track, m: Move | null) {
    track = next;
    move = m;
    t = 0;
    kicks = 0;
  }

  /** Speed of the pose right now, so that one movement flows into the next. */
  function carry(k: number): Float64Array | undefined {
    if (!track) return undefined;
    const v = track.speed(t, base.q);
    for (let i = 0; i < v.length; i++) v[i] *= k;
    return v;
  }

  function start(isHeavy: boolean) {
    heavy = isHeavy;
    let m: Move;
    if (heavy) {
      m = THRUST;
      combo = 0;
    } else {
      if (sinceCut > COMBO_KEEP) combo = 0;
      m = COMBO[combo];
      combo = (combo + 1) % COMBO.length;
    }
    play(Track.of(m.keys, base, carry(0.35)), m);
    cd = heavy ? KNIFE.cooldown * 1.7 : KNIFE.cooldown;
    struck = false;
    swished = false;
    sinceCut = 0;
    stop = drag = tremble = 0;
    // how far off is whoever will be hit?
    const target = findTarget();
    reach = target
      ? clamp((target.dist - 0.9) * 0.3, 0, heavy ? 0.2 : 0.14)
      : 0;
  }

  // ------------------------------------------------------------ hitting
  interface Target {
    d: Damageable;
    dist: number;
    point: THREE.Vector3;
  }

  function findTarget(): Target | null {
    cam.getWorldDirection(lookDir);
    const cp = cam.position;
    const maxDist = KNIFE.range + 0.35;
    const cosMin = Math.cos((50 * Math.PI) / 180);
    let best: Target | null = null;
    for (const d of ctx.damageables) {
      if (!d.alive) continue;
      d.root.getWorldPosition(rootV);
      d.headPosition(headV);
      // three sample points: legs, chest, head
      const samples = [
        v1.set(rootV.x, rootV.y + 0.5, rootV.z),
        v2.set(rootV.x, (rootV.y + headV.y) / 2, rootV.z),
        v3.copy(headV),
      ];
      for (const sp of samples) {
        v4.subVectors(sp, cp);
        const dist = v4.length();
        if (dist > maxDist + 0.4 || dist < 1e-4) continue;
        if (v4.multiplyScalar(1 / dist).dot(lookDir) < cosMin) continue;
        if (!best || dist < best.dist) best = { d, dist, point: sp.clone() };
      }
    }
    return best;
  }

  function strike(): Struck {
    const target = findTarget();
    const cp = cam.position;
    if (!target) return strikeWorld();
    const { d } = target;
    d.root.getWorldPosition(rootV);
    d.headPosition(headV);
    // head: camera ray passes through the head sphere
    v1.subVectors(headV, cp);
    const along = v1.dot(lookDir);
    let head = false;
    if (along > 0 && along < KNIFE.range + 0.8) {
      const perp = v1.addScaledVector(lookDir, -along).length();
      head = perp <= d.headRadius * 1.15;
    }
    // backstab: facing = root local +Z in world
    v2.set(0, 0, 1).applyQuaternion(d.root.getWorldQuaternion(qTmp));
    v2.y = 0;
    v2.normalize();
    v3.set(cp.x - rootV.x, 0, cp.z - rootV.z).normalize();
    const back = v2.dot(v3) < -0.5;
    let dmg = KNIFE.damage * (heavy ? 1.75 : 1);
    if (back) dmg *= KNIFE.backstabMultiplier;
    if (head) dmg *= KNIFE.headMultiplier;
    const hitPoint = head ? headV.clone() : target.point;
    d.takeHit(dmg, hitPoint, lookDir.clone(), head, "blade");
    sfx.knifeHit(heavy);
    return "flesh";
  }

  function strikeWorld(): Struck {
    const cp = cam.position;
    const prop = ctx.physics?.rayProp(cp, lookDir, KNIFE.range);
    const wall = o.solids.raycast(cp, lookDir, KNIFE.range - 0.35, now);
    if (prop && (!wall || prop.dist < wall.dist)) {
      const j = Math.min(prop.body.mass() * 2.2, heavy ? 30 : 17);
      prop.body.applyImpulseAtPoint(
        { x: lookDir.x * j, y: lookDir.y * j + j * 0.15, z: lookDir.z * j },
        prop.point,
        true,
      );
      sfx.knock(0.9);
      return "prop";
    }
    if (wall) {
      const stone = isHard(wall.object);
      impact.burst(
        stone ? "sparks" : "chips",
        wall.point,
        wall.normal,
        stone ? 12 : 6,
      );
      if (stone) impact.burst("dust", wall.point, wall.normal, 2);
      sfx.impact(stone ? "stone" : "wood", 0.8, wall.point);
      return stone ? "stone" : "wood";
    }
    // into the turf
    if (ctx.terrain && lookDir.y < -0.35) {
      v1.copy(cp).addScaledVector(lookDir, KNIFE.range + 0.1);
      const g = ctx.terrain.heightAt(v1.x, v1.z);
      if (v1.y < g) {
        v1.y = g;
        impact.burst("dust", v1, v2.set(0, 1, 0), 4);
        sfx.impact("ground", 0.5, v1);
        return "ground";
      }
    }
    return "air";
  }

  function isHard(obj: THREE.Object3D): boolean {
    const mat = (obj as THREE.Mesh).material;
    return [obj.name, ...[mat].flat().map((m) => m?.name ?? "")].some((n) =>
      HARD.test(n),
    );
  }

  /** What the arm does once the blade has met something. */
  function react(hit: Struck) {
    if (!track || hit === "air") return;
    const at = new Pose().copy(base);
    if (hit === "flesh") {
      stop = heavy ? 0.065 : 0.05;
      blood.add(heavy ? 0.34 : 0.17);
      if (!heavy) {
        // the cut goes on through, slower
        drag = 0.07;
        kickCamera(-0.1, 0, 0);
        return;
      }
      // in up to the guard, caught for a moment, a twist, and out again with a jerk
      kickCamera(-0.5, 0.05, 0.12);
      const deep = new Pose().copy(at);
      deep.p.add(v1.set(-0.012, 0.004, -0.055));
      deep.el.add(v1.set(0, 0, -0.04));
      const turned = new Pose().copy(deep);
      turned.q.multiply(qTmp.setFromAxisAngle(v1.set(0, 1, 0), 0.5));
      turned.p.y -= 0.008;
      const loose = new Pose().copy(turned);
      loose.p.add(v1.set(0.045, -0.015, 0.09));
      const free = toPose({
        p: [0.25, -0.16, -0.31],
        b: [-0.32, 0.62, -0.7],
        e: [-0.75, 0.1, -0.35],
        el: [0.37, -0.36, -0.1],
      });
      tremble = 0.17;
      play(
        new Track([
          { t: 0, pose: at },
          { t: 0.05, pose: deep },
          { t: 0.17, pose: turned },
          { t: 0.235, pose: loose },
          { t: 0.31, pose: free },
          { t: 0.6, pose: idle },
        ]),
        after([
          [0.17, 0.28, -0.1, -0.12],
          [0.24, 0.2, 0, 0.08],
        ]),
      );
      return;
    }
    if (hit === "prop") {
      stop = 0.03;
      kickCamera(-0.12, 0, 0);
      return;
    }
    // back along the way it came
    track.sample(Math.max(0, t - 0.045), tmp);
    if (hit === "stone") {
      const rebound = new Pose().copy(tmp);
      rebound.p.z += 0.06;
      rebound.p.y += 0.03;
      rebound.q.copy(at.q).slerp(tmp.q, 1.2);
      stop = 0.02;
      tremble = 0.16;
      kickCamera(0.5, 0, heavy ? 0.5 : -0.35);
      play(
        new Track([
          { t: 0, pose: at },
          { t: 0.06, pose: rebound },
          { t: 0.2, pose: new Pose().copy(rebound).lerp(idle, 0.55) },
          { t: 0.42, pose: idle },
        ]),
        null,
      );
      return;
    }
    // wood and earth hold the point for a moment
    const hold = heavy ? 0.16 : 0.085;
    const bite = new Pose().copy(at);
    bite.p.add(v1.set(-0.004, 0, -0.02));
    const pulled = new Pose().copy(at);
    pulled.p.add(v1.set(0.03, 0.015, 0.075));
    pulled.q.slerp(tmp.q, 0.5);
    stop = 0.045;
    tremble = 0.12;
    kickCamera(-0.25, 0, 0.1);
    play(
      new Track([
        { t: 0, pose: at },
        { t: 0.02, pose: bite },
        { t: hold, pose: new Pose().copy(bite).lerp(pulled, 0.12) },
        { t: hold + 0.07, pose: pulled },
        { t: hold + 0.34, pose: idle },
      ]),
      after([[hold, 0.18, 0, -0.06]]),
    );
  }

  /** A movement that only follows a blow: it strikes nothing itself. */
  const after = (k: Move["kicks"]): Move => ({
    keys: [],
    contact: 9,
    swish: 9,
    kicks: k,
  });

  // ------------------------------------------------------------ frame
  function update(dt: number, input: KnifeInput) {
    cd = Math.max(0, cd - dt);
    sinceCut += dt;
    bufferT -= dt;
    // a click shortly before the arm is ready is kept
    if (input.light && !heldL) {
      buffered = "light";
      bufferT = BUFFER;
    } else if (input.heavy && !heldR) {
      buffered = "heavy";
      bufferT = BUFFER;
    }
    heldL = input.light;
    heldR = input.heavy;
    let want: typeof buffered = bufferT > 0 ? buffered : null;
    if (input.light) want = "light";
    else if (input.heavy) want = "heavy";
    if (input.canAct && cd <= 0 && want) {
      bufferT = 0;
      start(want === "heavy");
    }
    blood.add(-dt / 90); // it dries and flakes off
    advance(dt);
  }

  function advance(dt: number) {
    let rest = dt;
    // hit-stop first, then the slow drag, then full speed
    if (stop > 0) {
      const s = Math.min(stop, rest);
      stop -= s;
      rest -= s;
      t += s * 0.03;
    }
    if (drag > 0 && rest > 0) {
      const s = Math.min(drag, rest);
      drag -= s;
      rest -= s;
      t += s * 0.5;
    }
    tremble = Math.max(0, tremble - dt);
    if (!track) return;
    if (move && !struck && t + rest >= move.contact) {
      // stop exactly on the contact, whatever the frame rate
      rest = Math.max(0, t + rest - move.contact);
      t = move.contact;
      track.sample(t, base);
      struck = true;
      react(strike());
      if (stop > 0) rest = 0;
    }
    t += rest;
    if (move) {
      if (!swished && t >= move.swish) {
        swished = true;
        sfx.knifeSwish(heavy);
      }
      while (kicks < move.kicks.length && t >= move.kicks[kicks][0]) {
        const k = move.kicks[kicks++];
        kickCamera(k[1], k[2], k[3]);
      }
    }
    if (t >= track.end) {
      track = null;
      move = null;
    }
  }

  /** The hand trails behind the view and swings past a little when it stops. */
  const lagX = new Spring(150, 15);
  const lagY = new Spring(150, 15);
  const lagH = new Spring(120, 13);
  let sprintW = 0;
  let bobW = 0;
  let lastFeet = 0;

  /** Everything that lies over the movement itself. */
  const add = {
    p: new THREE.Vector3(),
    q: new THREE.Quaternion(),
    el: new THREE.Vector3(),
  };
  function overlay(dt: number, time: number, state: KnifePose) {
    const lx = lagX.step(clamp(ps.lookDX * 0.0016, -0.1, 0.1), dt);
    const ly = lagY.step(clamp(ps.lookDY * 0.0014, -0.08, 0.08), dt);
    const rise = dt > 0 ? (ps.feetY - lastFeet) / dt : 0;
    lastFeet = ps.feetY;
    const lh = lagH.step(
      ps.grounded ? 0 : clamp(-rise * 0.008, -0.035, 0.05),
      dt,
    );
    bobW += (ps.bobAmp * (track ? 0.45 : 1) - bobW) * Math.min(1, dt * 9);
    const ph = ps.bobPhase;
    const s = Math.sin(ph);
    const c2 = Math.cos(2 * ph);
    const tired = 1 + 1.6 * clamp01(1 - ps.stamina / 45);
    const breath = Math.sin(time * (0.5 + 0.95 * tired));
    const walk = bobW * (1 - sprintW);
    const pump = Math.min(1, bobW) * sprintW;
    const tuck = state.wallTuck;
    add.p.set(
      -lx * 0.36 + s * 0.011 * walk - s * 0.03 * pump,
      ly * 0.3 -
        c2 * 0.0075 * walk +
        breath * 0.0022 * tired +
        lh +
        s * 0.045 * pump -
        0.14 * tuck,
      Math.sin(ph + 0.5) * 0.006 * walk - s * 0.075 * pump + 0.1 * tuck,
    );
    add.el.set(add.p.x * 0.5, add.p.y * 0.55 - s * 0.02 * pump, add.p.z * 0.9);
    eTmp.set(
      -ly * 0.9 +
        breath * 0.006 * tired +
        Math.cos(2 * ph + 0.6) * 0.012 * walk +
        s * 0.3 * pump +
        0.45 * tuck,
      lx * 1.25 + s * 0.014 * walk + s * 0.12 * pump,
      lx * 0.8 - Math.sin(ph + 0.7) * 0.022 * walk,
      "YXZ",
    );
    add.q.setFromEuler(eTmp);
    if (tremble > 0) {
      const a = Math.min(1, tremble / 0.1);
      add.p.x += Math.sin(time * 171) * 0.0022 * a;
      add.p.y += Math.sin(time * 193 + 1) * 0.0022 * a;
      qTmp.setFromAxisAngle(
        v1.set(0.6, 0, 0.8),
        Math.sin(time * 157) * 0.022 * a,
      );
      add.q.multiply(qTmp);
    }
    // put away: down and back to the hip, the blade dipping first
    if (state.lowered > 0 && track !== drawTrack) {
      const d = state.lowered;
      add.p.add(v1.set(0.1 * d, -0.34 * d, 0.13 * d));
      add.el.add(v1.set(0.08 * d, -0.34 * d, 0.13 * d));
      qTmp.setFromAxisAngle(v1.set(1, 0.15, 0).normalize(), -0.75 * d);
      add.q.premultiply(qTmp);
    }
  }

  function compose(src: Pose, dst: Pose, step: number) {
    dst.copy(src);
    dst.p.add(add.p);
    dst.p.z -= step;
    dst.q.premultiply(add.q);
    dst.el.add(add.el);
    dst.el.z -= step * 0.8;
  }

  function pose(dt: number, time: number, state: KnifePose) {
    now = time;
    // coming out of the sheath
    if (state.lowered >= 1) away = true;
    if (away) {
      away = false;
      drawTrack = Track.of(DRAW);
      play(drawTrack, null);
    }
    const toSprint = ps.sprinting && !track ? 1 : 0;
    sprintW += (toSprint - sprintW) * Math.min(1, dt * (toSprint ? 7 : 12));
    if (track) track.sample(t, base);
    else base.copy(idle).lerp(sprint, smooth(sprintW));

    const m = move;
    let goal = 0;
    if (m && t < m.contact && !struck)
      goal = smooth(clamp01((t - m.swish) / (m.contact - m.swish)));
    else if (move) goal = clamp01(1 - (sinceCut - 0.25) / 0.2);
    lunge = goal > lunge ? goal : lunge + (goal - lunge) * Math.min(1, dt * 9);
    overlay(dt, time, state);
    const step = reach * lunge;
    compose(base, out, step);
    placeHand(arms.knife, out.p, out.q, out.el);
    drawTrail(step);
  }

  // ------------------------------------------------------------ blur of the blade
  let trailW = 0;
  function drawTrail(step: number) {
    const m = move;
    const cutting =
      !!m && m.keys.length > 0 && t > m.swish && t < m.contact + 0.11;
    trailW += ((cutting && stop <= 0 ? 1 : 0) - trailW) * 0.45;
    trail.mesh.visible = cutting && trailW > 0.03;
    if (!trail.mesh.visible || !track || !m) return;
    const span = 0.034;
    for (let i = 0; i < trail.steps; i++) {
      const u = i / (trail.steps - 1);
      track.sample(Math.max(m.swish - 0.02, t - u * span), tmp);
      compose(tmp, tmp, step);
      v1.set(0, BLADE_BASE, 0).applyQuaternion(tmp.q).add(tmp.p);
      v2.set(0, BLADE_TIP, 0).applyQuaternion(tmp.q).add(tmp.p);
      trail.set(i, v1, v2, trailW * (1 - u) ** 1.4);
    }
    trail.commit();
  }

  return { root, update, pose };
}

/** Damped spring that keeps its feel at any frame rate. */
class Spring {
  x = 0;
  v = 0;
  k: number;
  c: number;
  constructor(k: number, c: number) {
    this.k = k;
    this.c = c;
  }
  step(to: number, dt: number): number {
    const n = Math.max(1, Math.ceil(dt / 0.008));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      this.v += (this.k * (to - this.x) - this.c * this.v) * h;
      this.x += this.v * h;
    }
    return this.x;
  }
}

/** A strip through the last few hundredths of a second of the blade, lit like the steel. */
function makeTrail() {
  const steps = 12;
  const pos = new THREE.BufferAttribute(new Float32Array(steps * 9), 3);
  const col = new THREE.BufferAttribute(
    new Float32Array(steps * 12).fill(1),
    4,
  );
  const nor = new Float32Array(steps * 9);
  for (let i = 0; i < steps * 3; i++) nor.set([0, 0.6, 0.8], i * 3);
  const index: number[] = [];
  for (let i = 0; i < steps - 1; i++)
    for (const k of [0, 1]) {
      const a = i * 3 + k;
      index.push(a, a + 1, a + 3, a + 1, a + 4, a + 3);
    }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", pos.setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute("color", col.setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  geo.setIndex(index);
  const mesh = new THREE.Mesh(
    geo,
    new THREE.MeshStandardMaterial({
      color: 0xaab2b8,
      roughness: 0.6,
      metalness: 0,
      transparent: true,
      vertexColors: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  mesh.name = "knife-blur";
  mesh.frustumCulled = false;
  mesh.visible = false;
  return {
    mesh,
    steps,
    set(i: number, a: THREE.Vector3, b: THREE.Vector3, w: number) {
      const k = 0.72;
      pos.setXYZ(i * 3, a.x, a.y, a.z);
      pos.setXYZ(
        i * 3 + 1,
        a.x + (b.x - a.x) * k,
        a.y + (b.y - a.y) * k,
        a.z + (b.z - a.z) * k,
      );
      pos.setXYZ(i * 3 + 2, b.x, b.y, b.z);
      col.setW(i * 3, 0);
      col.setW(i * 3 + 1, 0.2 * w);
      col.setW(i * 3 + 2, 0.1 * w);
    },
    commit() {
      pos.needsUpdate = true;
      col.needsUpdate = true;
    },
  };
}

/** Blood on the steel: it runs back from the point in streaks and builds up with every hit. */
function bloodyBlade(knife: THREE.Object3D) {
  const amount = { value: 0 };
  knife.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (!m.isMesh || Array.isArray(m.material)) return;
    const mat = m.material.clone() as THREE.MeshStandardMaterial;
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uBlood = amount;
      sh.vertexShader = sh.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vKnife;")
        .replace(
          "#include <begin_vertex>",
          "#include <begin_vertex>\nvKnife = position;",
        );
      sh.fragmentShader = sh.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>
          uniform float uBlood;
          varying vec3 vKnife;
          float kbHash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
          float kbNoise(vec3 p) {
            vec3 i = floor(p), f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            return mix(
              mix(mix(kbHash(i), kbHash(i + vec3(1, 0, 0)), f.x), mix(kbHash(i + vec3(0, 1, 0)), kbHash(i + vec3(1, 1, 0)), f.x), f.y),
              mix(mix(kbHash(i + vec3(0, 0, 1)), kbHash(i + vec3(1, 0, 1)), f.x), mix(kbHash(i + vec3(0, 1, 1)), kbHash(i + vec3(1, 1, 1)), f.x), f.y),
              f.z);
          }
          float kbMask() {
            if (uBlood < 0.004 || vKnife.z > -0.001) return 0.0;
            float along = clamp(-vKnife.z / 0.16, 0.0, 1.0); // 0 guard, 1 point
            float edge = clamp((0.012 - vKnife.y) / 0.03, 0.0, 1.0);
            float n = 0.6 * kbNoise(vec3(vKnife.x * 60.0, vKnife.y * 260.0, vKnife.z * 45.0))
                    + 0.4 * kbNoise(vKnife * 420.0);
            float s = kbNoise(vKnife * 700.0 + 9.0);
            float want = uBlood * (0.35 + 0.65 * along) * (0.75 + 0.35 * edge);
            return max(smoothstep(0.0, 0.10, want * 1.25 - n), smoothstep(0.0, 0.06, want * 0.95 - s) * 0.9);
          }`,
        )
        .replace(
          "#include <roughnessmap_fragment>",
          `#include <roughnessmap_fragment>
          float kb = kbMask();
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.105, 0.006, 0.005) * (0.6 + 0.8 * kbNoise(vKnife * 300.0)), kb * 0.94);
          roughnessFactor = mix(roughnessFactor, 0.27, kb);`,
        )
        .replace(
          "#include <metalnessmap_fragment>",
          "#include <metalnessmap_fragment>\nmetalnessFactor *= 1.0 - kb;",
        );
    };
    mat.customProgramCacheKey = () => "knife-blood";
    m.material = mat;
  });
  return {
    add(v: number) {
      amount.value = clamp01(amount.value + v);
    },
  };
}
