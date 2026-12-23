import * as THREE from "three";
import type RAPIER from "@dimforge/rapier3d-compat";
import type { Damageable, GameContext } from "../../core/types";
import { BOW } from "../../core/config";
import { sfx } from "../player/audio";
import { impact } from "../effects/impact";
import { flames, type Flame } from "../effects/flames";
import { ARROW_LEN, type ArrowModel } from "./arrow-model";
import {
  createArrowView,
  MAX_ARROWS,
  type ArrowLook,
  type MarkKind,
  type Trail,
} from "./arrow-view";
import type { SolidIndex } from "./solids";

/**
 * The arrows that have left the bow: flight, what they strike, how they stand in it afterwards,
 * and picking them up again. How they are drawn is in arrow-view.ts.
 */

const GRAVITY = 9.81;
const PICKUP_WALK = 1.0;
const PICKUP_LOOK = 2.5;
/** From here an arrow that can be taken starts to glint. */
const GLINT_FROM = 4.5;
/** The rag of a fire arrow sits this far behind the tip. */
const RAG = 0.1;

/** A body, or a part of one, with an arrow in it. */
type Holder = Pick<Damageable, "alive" | "root">;

interface ArrowInst extends ArrowLook {
  vel: THREE.Vector3;
  flying: boolean;
  pickable: boolean;
  stuckTo: Holder | null;
  life: number;
  /** Tumbling after a glancing hit. */
  body: RAPIER.RigidBody | null;
  /** Stuck in a movable object: pose relative to its body. */
  prop: {
    body: RAPIER.RigidBody;
    p: THREE.Vector3;
    q: THREE.Quaternion;
  } | null;
  /** Burning head, and how far behind the tip it burns. */
  fire: Flame | null;
  fireAt: number;
  /** Shaft vibration after sticking: s since the hit, strength, direction. */
  hum: number;
  humAmp: number;
  humDir: number;
  /** Came to rest on the ground: the tail is lifted onto the grass, 0..1. */
  prop_up: number;
  trail: Trail | null;
}

interface Cand {
  t: number;
  kind: "zombie" | "solid" | "ground" | "prop";
  d?: Damageable;
  /** Bone the arrow went into. */
  bone?: THREE.Object3D | null;
  normal?: THREE.Vector3;
  object?: THREE.Object3D;
  body?: RAPIER.RigidBody;
  point: THREE.Vector3;
  head?: boolean;
}

/** How a surface takes an arrow. */
interface Surface {
  sound: "wood" | "ground";
  mark: MarkKind | null;
  /** Half the width of the mark (m). */
  markSize: number;
  /** How deep the tip goes in: soft shot, full shot (m). */
  depth: [number, number];
  bits: "chips" | "dust";
  puff: number;
  /** Lowest angle between the shaft and the surface, as a sine. */
  stand: number;
}

const SURFACE = {
  plaster: {
    sound: "wood",
    mark: "plaster",
    markSize: 0.14,
    depth: [0.05, 0.085],
    bits: "dust",
    puff: 0xd8cfbd,
    stand: 0.62,
  },
  wood: {
    sound: "wood",
    mark: "wood",
    markSize: 0.085,
    depth: [0.04, 0.075],
    bits: "chips",
    puff: 0xb59b78,
    stand: 0.58,
  },
  thatch: {
    sound: "ground",
    mark: null,
    markSize: 0,
    depth: [0.09, 0.14],
    bits: "chips",
    puff: 0xb9a06a,
    stand: 0.62,
  },
  earth: {
    sound: "ground",
    mark: "earth",
    markSize: 0.12,
    depth: [0.075, 0.12],
    bits: "dust",
    puff: 0x9a8264,
    stand: 0.72,
  },
} satisfies Record<string, Surface>;

/** Surfaces an arrow cannot bite into. */
const HARD = /stone|rock|boulder|chimney|fire_pit|roofTile|glass|iron|panes/i;
const namesOf = (o: THREE.Object3D) => {
  const mat = (o as THREE.Mesh).material;
  return [o.name, ...[mat].flat().map((m) => m?.name ?? "")].join(" ");
};
const surfaceOf = (names: string): Surface | null =>
  HARD.test(names)
    ? null
    : /plaster/i.test(names)
      ? SURFACE.plaster
      : /thatch|hay|straw/i.test(names)
        ? SURFACE.thatch
        : /garden_beds|terrain/i.test(names)
          ? SURFACE.earth
          : SURFACE.wood;

const clamp01 = (t: number) => Math.max(0, Math.min(1, t));

/** Closest approach between segments p1-q1 and p2-q2. Returns distance; `s` = param on the first. */
const _u = new THREE.Vector3();
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
function segSeg(
  p1: THREE.Vector3,
  q1: THREE.Vector3,
  p2: THREE.Vector3,
  q2: THREE.Vector3,
  out: { s: number },
): number {
  _u.subVectors(q1, p1);
  _v.subVectors(q2, p2);
  _w.subVectors(p1, p2);
  const a = _u.dot(_u);
  const e = _v.dot(_v);
  const f = _v.dot(_w);
  let s: number;
  let t: number;
  const c = _u.dot(_w);
  if (a <= 1e-9 && e <= 1e-9) {
    s = t = 0;
  } else if (a <= 1e-9) {
    s = 0;
    t = clamp01(f / e);
  } else if (e <= 1e-9) {
    t = 0;
    s = clamp01(-c / a);
  } else {
    const b = _u.dot(_v);
    const denom = a * e - b * b;
    s = denom > 1e-9 ? clamp01((b * f - c * e) / denom) : 0;
    t = (b * s + f) / e;
    if (t < 0) {
      t = 0;
      s = clamp01(-c / a);
    } else if (t > 1) {
      t = 1;
      s = clamp01((b - c) / a);
    }
  }
  out.s = s;
  const cx = p1.x + _u.x * s - (p2.x + _v.x * t);
  const cy = p1.y + _u.y * s - (p2.y + _v.y * t);
  const cz = p1.z + _u.z * s - (p2.z + _v.z * t);
  return Math.hypot(cx, cy, cz);
}

export interface WorldArrows {
  shoot(origin: THREE.Vector3, vel: THREE.Vector3, burning: boolean): void;
  update(dt: number, time: number): void;
  /**
   * Arrows within reach. `take` is asked for each one and says whether there was room for it.
   * Returns what the player is looking at.
   */
  pickups(dt: number, pressed: boolean, room: boolean): "arrow" | null;
  dispose(): void;
}

export function createArrows(
  ctx: GameContext,
  solids: SolidIndex,
  model: ArrowModel,
  take: () => boolean,
): WorldArrows {
  const cam = ctx.camera;
  const view = createArrowView(ctx, model);
  const arrows: ArrowInst[] = [];
  const heightAt = (x: number, z: number) =>
    ctx.terrain ? ctx.terrain.heightAt(x, z) : -1e9;
  let nowT = 0;

  const v1 = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  const v3 = new THREE.Vector3();
  const v4 = new THREE.Vector3();
  const dirV = new THREE.Vector3();
  const headV = new THREE.Vector3();
  const rootV = new THREE.Vector3();
  const segOut = { s: 0 };
  const A0 = new THREE.Vector3();
  const A1 = new THREE.Vector3();
  const AS = new THREE.Vector3();
  const raycaster = new THREE.Raycaster();
  raycaster.layers.enableAll();
  const NEG_Z = new THREE.Vector3(0, 0, -1);
  const UPV = new THREE.Vector3(0, 1, 0);
  const propQ = new THREE.Quaternion();
  const tmpQ = new THREE.Quaternion();
  const tmpHit = new THREE.Vector3();

  const volumeAt = (p: THREE.Vector3) =>
    1 / (1 + p.distanceTo(cam.position) * 0.06);

  // ------------------------------------------------------------ come and go

  function shoot(origin: THREE.Vector3, vel: THREE.Vector3, burning: boolean) {
    const node = new THREE.Object3D();
    node.position.copy(origin);
    node.quaternion.setFromUnitVectors(NEG_Z, v1.copy(vel).normalize());
    const trail: Trail = {
      from: origin.clone(),
      to: origin.clone(),
      strength: 0,
      fire: burning,
    };
    view.trails.push(trail);
    arrows.push({
      node,
      vel: vel.clone(),
      flying: true,
      pickable: false,
      stuckTo: null,
      life: 0,
      body: null,
      prop: null,
      fire: burning ? flames.light(origin, 0.34, 9) : null,
      fireAt: RAG,
      hum: 99,
      humAmp: 0,
      humDir: 0,
      prop_up: 1,
      trail,
      bendX: 0,
      bendY: 0,
      flex: 0,
      glint: 0,
      mark: null,
    });
    while (arrows.length > MAX_ARROWS) {
      // the oldest that is not in the air
      const idx = arrows.findIndex((a) => !a.flying);
      remove(arrows[Math.max(0, idx)]!);
    }
  }

  function remove(a: ArrowInst) {
    a.node.removeFromParent();
    if (a.fire) a.fire.left = 0;
    if (a.body) ctx.physics?.remove(a.body);
    a.body = null;
    endTrail(a);
    const i = arrows.indexOf(a);
    if (i >= 0) arrows.splice(i, 1);
  }

  function endTrail(a: ArrowInst) {
    if (!a.trail) return;
    view.trails.splice(view.trails.indexOf(a.trail), 1);
    a.trail = null;
  }

  // ---------------------------------------------------------------- sticking

  /**
   * How far a flat surface runs from a point, right, left, up and down (m), so that neither the
   * mark nor the shadow hangs over an edge.
   */
  const STEPS = [0.035, 0.07, 0.13, 0.25, 0.45, 0.8];
  const run = [0, 0, 0, 0];
  const sx = new THREE.Vector3();
  const sy = new THREE.Vector3();
  const so = new THREE.Vector3();
  const sd = new THREE.Vector3();
  function survey(p: THREE.Vector3, n: THREE.Vector3) {
    sy.set(0, 1, 0);
    if (Math.abs(n.y) > 0.8) sy.set(0, 0, 1);
    sx.crossVectors(sy, n).normalize();
    sy.crossVectors(n, sx);
    sd.copy(n).negate();
    for (let k = 0; k < 4; k++) {
      const axis = k < 2 ? sx : sy;
      const sign = k % 2 ? -1 : 1;
      run[k] = 0.02;
      for (const s of STEPS) {
        so.copy(p)
          .addScaledVector(n, 0.14)
          .addScaledVector(axis, s * sign);
        const h = solids.raycast(so, sd, 0.2, nowT);
        if (!h || Math.abs(h.dist - 0.14) > 0.045) break;
        run[k] = s;
      }
    }
  }

  /** The way the shaft comes to stand, from the way it flew: `dir` is changed in place. */
  function settle(
    dir: THREE.Vector3,
    n: THREE.Vector3,
    stand: number,
    kick: number,
  ) {
    // the blow throws the tail up and a little aside; seen from the bow the
    // shaft is then no longer end-on
    v1.crossVectors(UPV, dir);
    if (v1.lengthSq() < 1e-4) v1.set(1, 0, 0);
    v1.normalize();
    v2.crossVectors(dir, v1); // up, square to the flight
    const side = (Math.random() < 0.5 ? -1 : 1) * (0.1 + 0.1 * Math.random());
    dir
      .addScaledVector(v2, -kick * (0.24 + 0.08 * Math.random()))
      .addScaledVector(v1, kick * side)
      .normalize();
    // what would lie along the surface is turned out of it
    const into = -dir.dot(n);
    if (into < stand) {
      dir.addScaledVector(n, into);
      if (dir.lengthSq() < 1e-5) dir.copy(v1);
      dir
        .normalize()
        .multiplyScalar(Math.sqrt(1 - stand * stand))
        .addScaledVector(n, -stand)
        .normalize();
    }
  }

  function stick(
    a: ArrowInst,
    point: THREE.Vector3,
    dir: THREE.Vector3,
    n: THREE.Vector3,
    s: Surface,
    speed: number,
    flat: boolean,
  ) {
    a.flying = false;
    a.pickable = true;
    a.flex = 0;
    const f = clamp01(speed / BOW.maxSpeed);
    settle(dir, n, s.stand, 1);
    const depth = s.depth[0] + (s.depth[1] - s.depth[0]) * f;
    a.node.position.copy(point).addScaledVector(dir, depth);
    a.node.quaternion.setFromUnitVectors(NEG_Z, dir);
    // the red cock feather (-X) comes to lie to one side: with the tail thrown
    // up that is where the archer sees the flat of it
    v1.set(-1, 0, 0).applyQuaternion(a.node.quaternion);
    v2.crossVectors(dir, v1);
    a.node.rotateZ(
      (Math.random() < 0.5 ? 1 : -1) * 1.5 +
        (Math.random() - 0.5) * 0.4 -
        Math.atan2(v2.y, v1.y),
    );
    a.fireAt = depth + 0.035;
    if (a.fire) a.fire.left = 22;
    quiver(a, 0.35 + 0.65 * f, s === SURFACE.earth ? 0.6 : 1);
    if (s.mark) {
      let size: number = s.markSize;
      let reach = 0.9;
      let grain = false;
      if (flat) {
        survey(point, n);
        const w = Math.min(run[0]!, run[1]!);
        const h = Math.min(run[2]!, run[3]!);
        size = Math.min(size, 1.25 * Math.max(0.035, Math.min(w, h)));
        reach = Math.min(w, run[3]!);
        if (reach < 0.8) reach *= 0.9;
        else reach = 1.3;
        grain = s.mark === "wood" && w > h * 1.6;
      }
      a.mark = view.makeMark(a.node, s.mark, point, n, size, reach, grain);
    }
    impact.burst(s.bits, point, n, Math.round(6 + 10 * f));
    if (s === SURFACE.plaster) impact.burst("chips", point, n, 4);
    view.puff(point, n, s.puff, Math.round(5 + 4 * f), 0.16 + 0.1 * f);
    sfx.impact(s.sound, volumeAt(point), point);
  }

  /** The shaft quivers for a moment after it sticks. */
  function quiver(a: ArrowInst, strength: number, k: number) {
    a.hum = 0;
    a.humAmp = 0.042 * strength * k;
    a.humDir = Math.random() * 6.28;
  }

  /** Glance off: from here on the arrow is an ordinary tumbling stick. */
  function bounce(
    a: ArrowInst,
    point: THREE.Vector3,
    dir: THREE.Vector3,
    normal: THREE.Vector3,
    hard: boolean,
  ) {
    const phys = ctx.physics;
    if (!phys) return false;
    const speed = a.vel.length();
    const vn = a.vel.dot(normal);
    const out = a.vel.clone().addScaledVector(normal, -vn);
    out.multiplyScalar(hard ? 0.45 : 0.6);
    out.addScaledVector(normal, -vn * (hard ? 0.22 : 0.3));
    // splintered energy: nothing leaves faster than a throw
    if (out.length() > 16) out.setLength(16);
    v1.crossVectors(dir, normal).normalize();
    const spin = v1
      .multiplyScalar(-Math.min(26, speed * 0.55))
      .add(
        v2
          .set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5)
          .multiplyScalar(6),
      );
    a.node.position.copy(point).addScaledVector(normal, 0.03);
    a.body = phys.looseArrow(
      a.node.position,
      a.node.quaternion,
      ARROW_LEN,
      out,
      spin,
    );
    a.flying = false;
    a.pickable = true;
    a.prop_up = 0;
    a.flex = 0;
    a.fireAt = RAG;
    a.vel.set(0, 0, 0);
    sfx.impact(hard ? "stone" : "wood", volumeAt(point), point);
    impact.burst(hard ? "sparks" : "chips", point, normal, hard ? 9 : 5);
    if (hard) impact.burst("dust", point, normal, 3);
    view.puff(point, normal, hard ? 0xa8a49b : 0xb59b78, 5, 0.15);
    return true;
  }

  /** The wood it stuck in is gone: it falls. */
  const offGone = ctx.events.on("solid-gone", ({ had }) => {
    for (const a of arrows) {
      if (a.flying || a.stuckTo || a.body || a.prop) continue;
      if (!had(a.node.position)) continue;
      a.body =
        ctx.physics?.looseArrow(
          a.node.position,
          a.node.quaternion,
          ARROW_LEN,
          v1.set(Math.random() - 0.5, 0.4, Math.random() - 0.5),
          v2.set(Math.random() * 4 - 2, Math.random() * 4 - 2, 0),
        ) ?? null;
      a.prop_up = 0;
      a.mark = null;
    }
  });

  /** The body is gone: its arrow is left standing in the ground beside it. */
  function drop(a: ArrowInst) {
    const d = a.stuckTo!;
    a.stuckTo = null;
    a.node.removeFromParent();
    a.node.scale.setScalar(1);
    const ang = Math.random() * Math.PI * 2;
    const r = 0.35 + Math.random() * 0.45;
    d.root.getWorldPosition(rootV);
    const x = rootV.x + Math.cos(ang) * r;
    const z = rootV.z + Math.sin(ang) * r;
    v3.set(x, heightAt(x, z), z);
    dirV.set(Math.cos(ang + 1), -1.5, Math.sin(ang + 1)).normalize();
    a.node.position.copy(v3).addScaledVector(dirV, 0.09);
    a.node.quaternion.setFromUnitVectors(NEG_Z, dirV);
    ctx.terrain.normalAt(x, z, v2);
    a.mark = view.makeMark(a.node, "earth", v3, v2, 0.12, 0.9, false);
    a.pickable = true;
  }

  // --------------------------------------------------------------- striking

  const cZ: Cand = { t: 0, kind: "zombie", point: new THREE.Vector3() };

  /** Test a segment against one damageable. Returns true and fills `cZ` if hit. */
  function hitDamageable(
    d: Damageable,
    p0: THREE.Vector3,
    dir: THREE.Vector3,
    len: number,
    p1: THREE.Vector3,
  ): boolean {
    d.root.getWorldPosition(rootV);
    // coarse reject: segment vs sphere around the body centre
    v2.copy(rootV);
    v2.y += 0.9;
    v3.subVectors(v2, p0);
    const proj = clamp01(v3.dot(dir) / Math.max(len, 1e-5));
    const dx = v3.x - dir.x * len * proj;
    const dy = v3.y - dir.y * len * proj;
    const dz = v3.z - dir.z * len * proj;
    if (dx * dx + dy * dy + dz * dz > 2.6 * 2.6) return false;

    d.headPosition(headV);
    let best = Infinity;
    let hp: THREE.Vector3 | null = null;
    let bone: THREE.Object3D | null = null;

    raycaster.set(p0, dir);
    raycaster.near = 0;
    raycaster.far = len;
    const hits = raycaster.intersectObjects(d.hitMeshes, true);
    if (hits.length) {
      best = hits[0]!.distance;
      bone = hits[0]!.object.parent;
      hp = tmpHit.copy(hits[0]!.point);
    }
    // fallback capsule from the feet to the head
    v2.copy(rootV);
    v2.y += 0.1;
    v4.copy(headV);
    const dist = segSeg(p0, p1, v2, v4, segOut);
    if (dist < 0.27) {
      const tc = segOut.s * len;
      if (tc < best) {
        best = tc;
        hp = tmpHit.copy(p0).addScaledVector(dir, tc);
        // it passed close by: seat it in the flesh, not in the air beside it
        v4.sub(v2);
        const k = clamp01(v3.subVectors(hp, v2).dot(v4) / v4.lengthSq());
        v2.addScaledVector(v4, k);
        const off = v3.subVectors(hp, v2).length();
        if (off > 0.1) hp.copy(v2).addScaledVector(v3, 0.1 / off);
      }
    }
    if (!hp) return false;
    cZ.t = best;
    cZ.d = d;
    cZ.bone = bone;
    cZ.point.copy(hp);
    cZ.head = hp.distanceTo(headV) <= d.headRadius * 1.25;
    return true;
  }

  /** The bone of the body part nearest to a point; `out` is where on that part. */
  const partM = new THREE.Matrix4();
  function limbAt(
    d: Damageable,
    p: THREE.Vector3,
    out: THREE.Vector3,
  ): THREE.Object3D | null {
    let best: THREE.Object3D | null = null;
    let least = Infinity;
    for (const part of d.hitMeshes) {
      const g = (part as THREE.Mesh).geometry;
      if (!g) continue;
      if (!g.boundingBox) g.computeBoundingBox();
      part.updateWorldMatrix(true, false);
      v1.copy(p).applyMatrix4(partM.copy(part.matrixWorld).invert());
      g.boundingBox!.clampPoint(v1, v1).applyMatrix4(part.matrixWorld);
      const far = v1.distanceToSquared(p);
      if (far >= least) continue;
      least = far;
      best = part.parent;
      out.copy(v1);
    }
    return best;
  }

  function resolveHit(a: ArrowInst, hit: Cand, dir: THREE.Vector3) {
    const speed = a.vel.length();
    if (hit.kind === "zombie" && hit.d) {
      const d = hit.d;
      const f = clamp01((speed - BOW.minSpeed * 0.6) / (BOW.maxSpeed * 0.9));
      let dmg = BOW.damage * (0.35 + 0.65 * f);
      if (hit.head) dmg *= BOW.headshotMultiplier;
      const dirCopy = dir.clone();
      a.flying = false;
      a.flex = 0;
      a.vel.set(0, 0, 0);
      settle(dir, v4.copy(dir).negate(), 0, 0.6);
      a.node.position.copy(hit.point).addScaledVector(dir, 0.08 + 0.06 * f);
      a.node.quaternion.setFromUnitVectors(NEG_Z, dir);
      a.node.updateMatrixWorld(true);
      a.stuckTo = d;
      a.pickable = false;
      quiver(a, 0.3 + 0.5 * f, 0.8);
      // into the limb itself, before the blow moves it: held by the body as a whole it would
      // stay in the air when that falls
      let holder = hit.bone ?? null;
      if (!holder) {
        holder = limbAt(d, hit.point, v2) ?? d.root;
        // it passed close by: seat it in the flesh
        a.node.position.add(v2).sub(hit.point);
      }
      holder.updateWorldMatrix(true, false);
      holder.attach(a.node);
      if (a.fire) {
        a.fire.left = 0;
        d.ignite?.(hit.point);
      }
      d.takeHit(dmg, hit.point.clone(), dirCopy, !!hit.head, "arrow");
      sfx.impact("flesh", volumeAt(hit.point), hit.point);
      return;
    }
    const n = hit.normal ?? v4.copy(dir).negate().clone();
    const square = Math.abs(dir.dot(n)); // 1 = head on, 0 = grazing
    if (hit.kind === "prop" && hit.body) {
      const body = hit.body;
      // far more shove than a real 25 g arrow has, so that it reads on screen
      const j = Math.min(body.mass() * 1.6, 3 + speed * 0.32);
      body.applyImpulseAtPoint(
        { x: dir.x * j, y: dir.y * j, z: dir.z * j },
        hit.point,
        true,
      );
      if (square < 0.24 && bounce(a, hit.point, dir, n, false)) return;
      a.vel.set(0, 0, 0);
      stick(a, hit.point, dir, n, SURFACE.wood, speed, false);
      if (a.mark) {
        // the shadow is worked out for a body at rest, and barrels are round
        a.mark.reach = 0.12;
        a.mark.size = 0.06;
      }
      const t = body.translation();
      const r = body.rotation();
      propQ.set(r.x, r.y, r.z, r.w).invert();
      a.prop = {
        body,
        p: a.node.position
          .clone()
          .sub(v1.set(t.x, t.y, t.z))
          .applyQuaternion(propQ),
        q: propQ.clone().multiply(a.node.quaternion),
      };
      return;
    }
    let s: Surface | null = SURFACE.earth;
    if (hit.kind === "solid" && hit.object) {
      s = surfaceFor(hit.object);
      if ((!s || square < 0.2) && bounce(a, hit.point, dir, n, !s)) return;
      s ??= SURFACE.plaster;
    }
    a.vel.set(0, 0, 0);
    stick(a, hit.point, dir, n, s, speed, hit.kind === "solid");
    ctx.doors?.list
      .find((d) => d.spec.mesh === hit.object)
      ?.arrow(hit.point, !!a.fire);
  }

  const surfaceCache = new WeakMap<THREE.Object3D, { s: Surface | null }>();
  function surfaceFor(o: THREE.Object3D): Surface | null {
    let h = surfaceCache.get(o);
    if (!h) surfaceCache.set(o, (h = { s: surfaceOf(namesOf(o)) }));
    return h.s;
  }

  // ------------------------------------------------------------------ frame

  /** An arrow in a body: it moves with the limb; the fallen can be searched. */
  function followBody(a: ArrowInst) {
    // the limb came off, or the body was laid to rest: something else holds the arrow now
    const { rests } = a.node.userData as { rests?: Holder };
    if (rests) {
      a.stuckTo = rests;
      delete a.node.userData.rests;
    }
    const d = a.stuckTo!;
    if (d.alive) return;
    const r = d.root;
    const sunk = r.position.y < heightAt(r.position.x, r.position.z) - 0.04;
    if (!r.parent || sunk) drop(a);
    else a.pickable = true;
  }

  /** Arrows that do not fly: carried along by whatever holds them. */
  function rest(a: ArrowInst, dt: number) {
    const node = a.node;
    if (a.trail) {
      a.trail.strength -= dt * 1.9;
      if (a.trail.strength <= 0) endTrail(a);
    }
    if (a.stuckTo) followBody(a);
    else if (a.body) {
      const t = a.body.translation();
      const r = a.body.rotation();
      node.position.set(t.x, t.y, t.z);
      node.quaternion.set(r.x, r.y, r.z, r.w);
      if (a.body.isSleeping() || t.y < -40) {
        // at rest: it is scenery again
        ctx.physics?.remove(a.body);
        a.body = null;
      }
    } else if (a.prop) {
      const t = a.prop.body.translation();
      const r = a.prop.body.rotation();
      propQ.set(r.x, r.y, r.z, r.w);
      node.position.copy(a.prop.p).applyQuaternion(propQ);
      node.position.x += t.x;
      node.position.y += t.y;
      node.position.z += t.z;
      node.quaternion.copy(propQ).multiply(a.prop.q);
    } else if (a.prop_up < 1) liftTail(a, dt);
    if (a.hum < 0.9) {
      a.hum += dt;
      const w =
        Math.cos(a.hum * 105) *
        a.humAmp *
        Math.exp(-a.hum * 5.5) *
        +(a.hum < 0.9);
      a.bendX = Math.cos(a.humDir) * w;
      a.bendY = Math.sin(a.humDir) * w;
    }
  }

  /** A shaft lying flat is lost in the grass: its feathers come to lean on the blades. */
  function liftTail(a: ArrowInst, dt: number) {
    const node = a.node;
    const from = a.prop_up;
    a.prop_up = Math.min(1, from + dt * 2.5);
    v1.set(0, 0, 1).applyQuaternion(node.quaternion); // towards the nock
    if (node.position.y - heightAt(node.position.x, node.position.z) > 0.25)
      return;
    const want = 0.42;
    if (v1.y >= want) return;
    v2.set(v1.x, 0, v1.z).normalize();
    v2.multiplyScalar(Math.sqrt(1 - want * want)).y = want;
    tmpQ.setFromUnitVectors(v1, v2);
    propQ.identity().slerp(tmpQ, Math.min(1, (a.prop_up - from) / (1 - from)));
    node.quaternion.premultiply(propQ);
  }

  function fly(a: ArrowInst, dt: number) {
    a.life += dt;
    const pos = a.node.position;
    const speed = a.vel.length();
    const steps = Math.min(8, Math.max(1, Math.ceil((speed * dt) / 0.45)));
    const h = dt / steps;
    for (let s = 0; s < steps; s++) {
      A0.copy(pos);
      a.vel.y -= GRAVITY * h;
      // air drag grows with the square of the speed
      a.vel.multiplyScalar(1 / (1 + 0.0016 * a.vel.length() * h));
      AS.copy(a.vel).multiplyScalar(h);
      const len = AS.length();
      if (len < 1e-6) break;
      dirV.copy(AS).multiplyScalar(1 / len);
      const p0 = A0;
      const p1 = A1.copy(p0).add(AS);
      let best: Cand | null = null;
      // zombies
      let zT = Infinity;
      for (const d of ctx.damageables) {
        if (!d.alive) continue;
        if (hitDamageable(d, p0, dirV, len, p1) && cZ.t < zT) {
          zT = cZ.t;
          best = {
            t: cZ.t,
            kind: "zombie",
            d: cZ.d,
            point: cZ.point.clone(),
            head: cZ.head,
            bone: cZ.bone,
          };
        }
      }
      // static world
      const sh = solids.raycast(p0, dirV, len, nowT);
      if (sh && (!best || sh.dist < best.t)) {
        best = {
          t: sh.dist,
          kind: "solid",
          point: sh.point,
          normal: sh.normal,
          object: sh.object,
        };
      }
      // loose objects
      const ph = ctx.physics?.rayProp(p0, dirV, len);
      if (ph && (!best || ph.dist < best.t))
        best = {
          t: ph.dist,
          kind: "prop",
          point: ph.point,
          normal: ph.normal,
          body: ph.body,
        };
      // ground
      const g0 = p0.y - heightAt(p0.x, p0.z);
      const g1 = p1.y - heightAt(p1.x, p1.z);
      if (g1 <= 0) {
        const f = g0 > 0 ? g0 / (g0 - g1) : 0;
        const gt = f * len;
        if (!best || gt < best.t) {
          const point = p0.clone().addScaledVector(dirV, gt);
          best = {
            t: gt,
            kind: "ground",
            point,
            normal: ctx.terrain.normalAt(point.x, point.z, new THREE.Vector3()),
          };
        }
      }
      if (best) {
        if (a.trail) a.trail.to.copy(best.point);
        resolveHit(a, best, dirV);
        return;
      }
      // into the pond: a splash, and the water swallows most of the speed
      const w = a.vel.y < 0 ? ctx.terrain.waterAt(p1.x, p1.z) : null;
      if (w !== null && p0.y > w && p1.y <= w) {
        impact.splash(v4.set(p1.x, w, p1.z), 0.7, volumeAt(p1));
        a.vel.multiplyScalar(0.3);
        if (a.fire) a.fire.left = 0;
      }
      pos.copy(p1);
    }
    // the fletching steers the shaft along the path; it leaves the bow
    // fishtailing a little, bends round the grip and spins about its axis
    dirV.copy(a.vel).normalize();
    a.node.quaternion.setFromUnitVectors(NEG_Z, dirV);
    const wag = 0.035 * Math.exp(-a.life * 7);
    a.node.rotateY(Math.sin(a.life * 95) * wag);
    a.node.rotateZ(a.life * 28);
    a.flex = 0.02 * Math.exp(-a.life * 4) * Math.sin(a.life * 160);
    if (a.trail) {
      // a streak as long as the last few hundredths of a second
      const back = Math.min(0.075, a.life * 0.6);
      a.trail.to.copy(pos).addScaledVector(dirV, -ARROW_LEN * 0.9);
      a.trail.from.copy(a.trail.to).addScaledVector(a.vel, -back);
      a.trail.strength = 0.42 * clamp01(a.vel.length() / 45);
    }
    if (
      a.life > 10 ||
      Math.abs(pos.x) > 260 ||
      Math.abs(pos.z) > 260 ||
      pos.y < -50
    )
      remove(a);
  }

  const beforeRender = () => view.draw(arrows);
  ctx.beforeRender.push(beforeRender);

  // ---------------------------------------------------------------- pickups
  const lookDir = new THREE.Vector3();
  let pickTimer = 0;
  let looking: "arrow" | null = null;

  return {
    shoot,
    update(dt, time) {
      nowT = time;
      for (let i = arrows.length - 1; i >= 0; i--) {
        const a = arrows[i]!;
        if (a.flying) fly(a, dt);
        else rest(a, dt);
        if (a.fire) {
          if (a.fire.left <= 0) a.fire = null;
          else a.fire.at.set(0, 0, a.fireAt).applyMatrix4(poseOf(a.node));
        }
      }
      view.update(dt, time);
    },
    pickups(dt, pressed, room) {
      pickTimer -= dt;
      const P = ctx.player.position;
      if (pickTimer > 0 && !pressed) return looking;
      pickTimer = 0.08;
      looking = null;
      cam.getWorldDirection(lookDir);
      let bestLook: ArrowInst | null = null;
      let bestScore = 0.93; // cos ~ 21 deg
      for (let i = arrows.length - 1; i >= 0; i--) {
        const a = arrows[i]!;
        a.glint = 0;
        if (!a.pickable || a.flying) continue;
        // the tip is buried: what can be grasped is the shaft
        v4.set(0, 0, 0.3).applyMatrix4(poseOf(a.node));
        v1.subVectors(v4, P);
        const hd = Math.hypot(v1.x, v1.z);
        if (hd < PICKUP_WALK && v1.y > -2.2 && v1.y < 0.6 && take()) {
          remove(a);
          continue;
        }
        const dist = v1.length();
        if (room && dist < GLINT_FROM)
          a.glint = 0.55 * clamp01((GLINT_FROM - dist) / 1.5);
        if (dist < PICKUP_LOOK && dist > 0.01) {
          const score = v1.multiplyScalar(1 / dist).dot(lookDir);
          if (score > bestScore) {
            bestScore = score;
            bestLook = a;
          }
        }
      }
      if (bestLook) {
        looking = "arrow";
        if (pressed && take()) {
          remove(bestLook);
          looking = null;
        }
      }
      return looking;
    },
    dispose() {
      offGone();
      for (const a of [...arrows]) remove(a);
      const i = ctx.beforeRender.indexOf(beforeRender);
      if (i >= 0) ctx.beforeRender.splice(i, 1);
      view.dispose();
    },
  };

  function poseOf(node: THREE.Object3D): THREE.Matrix4 {
    if (node.parent) node.updateWorldMatrix(true, false);
    else {
      node.updateMatrix();
      node.matrixWorld.copy(node.matrix);
    }
    return node.matrixWorld;
  }
}
