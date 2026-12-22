import * as THREE from "three";
import type RAPIER from "@dimforge/rapier3d-compat";
import type { GameContext, System } from "../core/types";
import type { Collider as Flat } from "../core/collision";
import { PLAY_HALF } from "../world/layout";
import { sfx } from "../player/audio";
import { impact } from "../world/impact";
import { currentAt } from "../world/ground/current";
import { decks } from "../world/ground/decks";
import { GROUP } from "./groups";
import { MOVABLE, movables, type Movable, type MovableSpec } from "./movables";
import { Ragdoll, type RagdollRig } from "./ragdoll";

type R = typeof RAPIER;

export interface PropHit {
  dist: number;
  point: THREE.Vector3;
  normal: THREE.Vector3;
  body: RAPIER.RigidBody;
}

/** Someone walking into loose objects. */
export interface Mover {
  /** Mass that leans into the object (kg): decides who gives way. */
  mass: number;
  radius: number;
  height: number;
}

export interface Physics extends System {
  readonly rapier: R;
  readonly world: RAPIER.World;
  /** Nearest movable prop along a segment (`dir` normalised). */
  rayProp(o: THREE.Vector3, dir: THREE.Vector3, len: number): PropHit | null;
  /** Shove loose objects out of a walker's way; writes the walker's own push-back into `pos`. */
  shove(
    pos: { x: number; z: number },
    feetY: number,
    vx: number,
    vz: number,
    who: Mover,
  ): boolean;
  /** A thin tumbling body for an arrow that glanced off something. */
  looseArrow(
    tip: THREE.Vector3,
    q: THREE.Quaternion,
    length: number,
    vel: THREE.Vector3,
    spin: THREE.Vector3,
  ): RAPIER.RigidBody;
  /** A severed part: a capsule from `a` to `b`, its body in the middle and unturned. */
  loosePart(
    a: THREE.Vector3,
    b: THREE.Vector3,
    radius: number,
    mass: number,
    vel: THREE.Vector3,
    spin: THREE.Vector3,
  ): RAPIER.RigidBody;
  remove(body: RAPIER.RigidBody): void;
  ragdoll(rig: RagdollRig, scale: number): Ragdoll;
}

interface Prop {
  m: Movable;
  spec: MovableSpec;
  body: RAPIER.RigidBody;
  col: RAPIER.Collider;
  /** Model origin relative to the body (body origin = centre of the box). */
  off: THREE.Vector3;
  size: THREE.Vector3;
  reach: number;
  speed: number;
  /** Was in the pond last frame; metres drifted since the last ring. */
  wet: boolean;
  drift: number;
  quiet: number;
  awake: boolean;
}

const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _v = new THREE.Vector3();

export async function createPhysics(ctx: GameContext): Promise<Physics> {
  const rapier = (await import("@dimforge/rapier3d-compat")).default;
  await rapier.init();
  const world = new rapier.World({ x: 0, y: -9.81, z: 0 });

  /* ------------------------------------------------------ static world */

  // ground: 1 m grid (columns run along z, rows along x in Rapier's layout)
  {
    const half = PLAY_HALF + 5;
    const n = half * 2;
    const h = new Float32Array((n + 1) * (n + 1));
    for (let i = 0; i <= n; i++)
      for (let j = 0; j <= n; j++)
        h[i * (n + 1) + j] = ctx.terrain.heightAt(
          i - half,
          j - half,
          -Infinity,
        );
    world.createCollider(
      rapier.ColliderDesc.heightfield(n, n, h, { x: n, y: 1, z: n })
        .setFriction(0.9)
        .setCollisionGroups(GROUP.ground),
    );
  }
  // decks are boxes of their own, so that the river can carry things through below them
  for (const d of decks)
    for (const s of d.slabs) {
      _q.setFromEuler(new THREE.Euler(s.pitch, s.yaw, 0, "YXZ"));
      world.createCollider(
        rapier.ColliderDesc.cuboid(s.hx, s.hy, s.hz)
          .setTranslation(s.x, s.y, s.z)
          .setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w })
          .setFriction(0.9)
          .setCollisionGroups(GROUP.ground),
      );
    }
  for (const m of movables) if (m.holder) ctx.collision.remove(m.holder);
  const addStatic = (c: Flat) => {
    const y0 = ctx.terrain.heightAt(c.x, c.z, c.span?.to);
    const hh = c.top / 2 + 0.5; // reaches half a metre into the ground
    const d =
      c.kind === "circle"
        ? rapier.ColliderDesc.cylinder(hh, c.r)
        : rapier.ColliderDesc.cuboid(c.hx, hh, c.hz);
    d.setTranslation(c.x, y0 + c.top - hh, c.z)
      .setFriction(0.7)
      .setCollisionGroups(GROUP.world);
    if (c.kind === "box") {
      _q.setFromAxisAngle(_v.set(0, 1, 0), c.rot);
      d.setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w });
    }
    world.createCollider(d);
  };
  for (const c of ctx.collision.all) addStatic(c);

  /* ----------------------------------------------------------- movables */

  const props: Prop[] = [];
  const byBody = new Map<number, Prop>();
  for (const m of movables) {
    const spec = MOVABLE[m.id];
    if (!spec) continue;
    const size = m.box.getSize(new THREE.Vector3()).multiplyScalar(m.scale);
    const centre = m.box.getCenter(new THREE.Vector3()).multiplyScalar(m.scale);
    m.matrix.decompose(_p, _q, _s);
    const at = centre.clone().applyQuaternion(_q).add(_p);
    const body = world.createRigidBody(
      rapier.RigidBodyDesc.dynamic()
        .setTranslation(at.x, at.y + 0.02, at.z)
        .setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w })
        .setLinearDamping(0.15)
        .setAngularDamping(0.5)
        .setCcdEnabled(true),
    );
    const cd =
      spec.shape === "cylinder"
        ? rapier.ColliderDesc.roundCylinder(
            Math.max(0.02, size.y / 2 - 0.02),
            Math.max(0.03, Math.min(size.x, size.z) / 2 - 0.02),
            0.02,
          )
        : rapier.ColliderDesc.cuboid(size.x / 2, size.y / 2, size.z / 2);
    const col = world.createCollider(
      cd
        .setMass(spec.mass)
        .setFriction(spec.friction)
        .setRestitution(spec.restitution)
        .setCollisionGroups(GROUP.prop),
      body,
    );
    const p: Prop = {
      m,
      spec,
      body,
      col,
      off: centre.negate(),
      size,
      reach: size.length() / 2,
      speed: 0,
      wet: false,
      drift: 0,
      quiet: 0,
      awake: true,
    };
    props.push(p);
    byBody.set(body.handle, p);
  }

  function writeProp(p: Prop): void {
    const t = p.body.translation();
    const r = p.body.rotation();
    _q.set(r.x, r.y, r.z, r.w);
    _p.copy(p.off).applyQuaternion(_q);
    _p.x += t.x;
    _p.y += t.y;
    _p.z += t.z;
    _m.compose(_p, _q, _s.setScalar(p.m.scale));
    for (const im of p.m.meshes) {
      im.setMatrixAt(p.m.index, _m);
      im.instanceMatrix.needsUpdate = true;
    }
  }

  // let stacks settle before anyone sees them
  world.timestep = 1 / 60;
  for (let i = 0; i < 90; i++) world.step();
  for (const p of props) {
    writeProp(p);
    p.body.sleep();
  }
  for (const m of movables)
    for (const im of m.meshes) {
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.computeBoundingSphere();
      // props wander: keep the culling sphere generous
      if (im.boundingSphere) im.boundingSphere.radius += 40;
    }

  /* ------------------------------------------------------------ queries */

  const ray = new rapier.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });
  function rayProp(o: THREE.Vector3, dir: THREE.Vector3, len: number) {
    ray.origin.x = o.x;
    ray.origin.y = o.y;
    ray.origin.z = o.z;
    ray.dir.x = dir.x;
    ray.dir.y = dir.y;
    ray.dir.z = dir.z;
    const h = world.castRayAndGetNormal(
      ray,
      len,
      true,
      undefined,
      GROUP.propRay,
    );
    const body = h?.collider.parent();
    if (!h || !body) return null;
    return {
      dist: h.timeOfImpact,
      point: o.clone().addScaledVector(dir, h.timeOfImpact),
      normal: new THREE.Vector3(h.normal.x, h.normal.y, h.normal.z),
      body,
    };
  }

  const near = (dx: number, dz: number, r: number) => dx * dx + dz * dz < r * r;

  function shove(
    pos: { x: number; z: number },
    feetY: number,
    vx: number,
    vz: number,
    who: Mover,
  ): boolean {
    let touched = false;
    for (const p of props) {
      const t = p.body.translation();
      if (!near(t.x - pos.x, t.z - pos.z, p.reach + who.radius)) continue;
      if (t.y - p.reach > feetY + who.height || t.y + p.reach < feetY + 0.08)
        continue;
      // nearest point of the object at the height where it is widest for us
      const y = Math.max(feetY + 0.15, Math.min(feetY + who.height, t.y));
      const pr = p.col.projectPoint({ x: pos.x, y, z: pos.z }, true);
      if (!pr) continue;
      let nx = pr.point.x - pos.x;
      let nz = pr.point.z - pos.z;
      let d = Math.hypot(nx, nz);
      if (Math.abs(pr.point.y - y) > 0.35) continue;
      let depth: number;
      if (pr.isInside || d < 1e-4) {
        nx = t.x - pos.x;
        nz = t.z - pos.z;
        d = Math.hypot(nx, nz) || 1e-4;
        depth = who.radius;
      } else {
        if (d >= who.radius) continue;
        depth = who.radius - d;
      }
      nx /= d;
      nz /= d;
      touched = true;
      const m = p.spec.mass;
      const give = who.mass / (who.mass + m * 1.6); // how much the object yields
      pos.x -= nx * depth * (1 - give * 0.6);
      pos.z -= nz * depth * (1 - give * 0.6);
      const into = Math.max(0, vx * nx + vz * nz);
      const lv = p.body.linvel();
      const want = into * give + depth * 3 * give;
      const have = lv.x * nx + lv.z * nz;
      if (want <= have) continue;
      const j = Math.min(m * (want - have), who.mass * 0.6);
      p.body.applyImpulseAtPoint(
        { x: nx * j, y: j * 0.04, z: nz * j },
        { x: pr.point.x, y: Math.min(y, t.y + p.size.y * 0.2), z: pr.point.z },
        true,
      );
    }
    return touched;
  }

  /* ------------------------------------------------------- loose arrows */

  function looseArrow(
    tip: THREE.Vector3,
    q: THREE.Quaternion,
    length: number,
    vel: THREE.Vector3,
    spin: THREE.Vector3,
  ): RAPIER.RigidBody {
    const body = world.createRigidBody(
      rapier.RigidBodyDesc.dynamic()
        .setTranslation(tip.x, tip.y, tip.z)
        .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
        .setLinvel(vel.x, vel.y, vel.z)
        .setAngvel({ x: spin.x, y: spin.y, z: spin.z })
        .setLinearDamping(0.1)
        .setAngularDamping(0.8)
        .setCcdEnabled(true),
    );
    // shaft along +Z behind the tip
    const lie = new THREE.Quaternion().setFromAxisAngle(
      _v.set(1, 0, 0),
      Math.PI / 2,
    );
    world.createCollider(
      rapier.ColliderDesc.capsule(length / 2 - 0.012, 0.012)
        .setTranslation(0, 0, length / 2)
        .setRotation({ x: lie.x, y: lie.y, z: lie.z, w: lie.w })
        .setMass(0.04)
        .setFriction(0.6)
        .setRestitution(0.3)
        .setCollisionGroups(GROUP.arrow),
      body,
    );
    sticks.add(body);
    return body;
  }

  function loosePart(
    a: THREE.Vector3,
    b: THREE.Vector3,
    radius: number,
    mass: number,
    vel: THREE.Vector3,
    spin: THREE.Vector3,
  ): RAPIER.RigidBody {
    const len = a.distanceTo(b);
    _q.setFromUnitVectors(
      _p.set(0, 1, 0),
      _v
        .copy(b)
        .sub(a)
        .divideScalar(len || 1),
    );
    const body = world.createRigidBody(
      rapier.RigidBodyDesc.dynamic()
        .setTranslation((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2)
        .setLinvel(vel.x, vel.y, vel.z)
        .setAngvel({ x: spin.x, y: spin.y, z: spin.z })
        .setLinearDamping(0.1)
        .setAngularDamping(1.6) // nothing round about it
        .setCcdEnabled(true),
    );
    world.createCollider(
      rapier.ColliderDesc.capsule(Math.max(0.01, len / 2 - radius), radius)
        .setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w })
        .setMass(mass)
        .setFriction(0.9)
        .setRestitution(0.12)
        .setCollisionGroups(GROUP.limb),
      body,
    );
    chunks.add(body);
    return body;
  }

  /* --------------------------------------------------------------- step */

  const dolls = new Set<Ragdoll>();
  /** Arrows that glanced off something. */
  const sticks = new Set<RAPIER.RigidBody>();
  /** Parts of the dead. */
  const chunks = new Set<RAPIER.RigidBody>();
  const eye = ctx.camera.position;

  const flow = { x: 0, z: 0 };
  /** Upward push for whatever is in the water, and the pull of the water that runs past it. */
  function float(
    body: RAPIER.RigidBody,
    half: number,
    density: number,
    dt: number,
  ): void {
    const t = body.translation();
    const w = ctx.terrain.waterAt(t.x, t.z, t.y);
    if (w === null) return;
    const under = Math.max(0, Math.min(1, (w - (t.y - half)) / (2 * half)));
    if (under <= 0) return;
    const m = body.mass();
    const v = body.linvel();
    const a = body.angvel();
    const k = 2.2 * under * dt;
    currentAt(t.x, t.z, flow);
    body.applyImpulse(
      {
        x: (flow.x - v.x) * m * k,
        y: m * ((9.81 * under * dt) / density) - v.y * m * k * 1.6,
        z: (flow.z - v.z) * m * k,
      },
      true,
    );
    const s = Math.max(0, 1 - 2.5 * under * dt);
    body.setAngvel({ x: a.x * s, y: a.y * s, z: a.z * s }, true);
  }

  function update(dt: number): void {
    if (dt <= 0) return;
    const steps = dt > 1 / 45 ? 2 : 1;
    const h = dt / steps;
    world.timestep = h;
    for (let i = 0; i < steps; i++) {
      for (const p of props)
        if (!p.body.isSleeping())
          float(p.body, p.size.y / 2, p.spec.density, h);
      for (const d of dolls) {
        if (d.asleep) continue;
        d.muscles(h);
        for (const b of d.bodies) float(b, 0.12, 0.97, h);
      }
      for (const b of sticks) if (!b.isSleeping()) float(b, 0.02, 0.7, h);
      for (const b of chunks) if (!b.isSleeping()) float(b, 0.08, 1.15, h);
      world.step();
    }
    for (const p of props) {
      const sleeping = p.body.isSleeping();
      p.quiet -= dt;
      if (sleeping && !p.awake) continue;
      p.awake = !sleeping;
      writeProp(p);
      const t = p.body.translation();
      if (t.y < -40) {
        // slipped through the world: put it back where it started
        p.m.matrix.decompose(_p, _q, _s);
        p.body.setTranslation({ x: _p.x, y: _p.y + 1, z: _p.z }, true);
        p.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      }
      const w = ctx.terrain.waterAt(t.x, t.z, t.y);
      const wet = w !== null && t.y - p.size.y / 2 < w;
      if (wet && !p.wet)
        impact.splash(
          _v.set(t.x, w, t.z),
          1.2,
          0.8 / (1 + eye.distanceTo(_v) * 0.1),
        );
      p.wet = wet;
      const v = p.body.linvel();
      if (wet) {
        p.drift += Math.hypot(v.x, v.y, v.z) * dt;
        if (p.drift > 0.35) {
          p.drift = 0;
          impact.ring(t.x, t.z, 0.35);
        }
      }
      const sp = Math.hypot(v.x, v.y, v.z);
      // a sudden loss of speed is a knock
      const knock = p.speed - sp;
      p.speed = sp;
      if (knock > 0.9 && p.quiet <= 0) {
        p.quiet = 0.12;
        const d = Math.hypot(t.x - eye.x, t.y - eye.y, t.z - eye.z);
        sfx.knock((Math.min(1, knock / 5) * 0.8) / (1 + d * 0.12), t);
      }
    }
    for (const d of dolls) {
      const b = d.bodies[0];
      const t = b?.translation();
      // what drifts does not come to rest
      const w = t ? ctx.terrain.waterAt(t.x, t.z, t.y) : null;
      d.settle(dt, w !== null && t!.y < w + 0.1);
    }
  }

  const physics: Physics = {
    rapier,
    world,
    rayProp,
    shove,
    looseArrow,
    loosePart,
    remove(body) {
      chunks.delete(body);
      sticks.delete(body);
      world.removeRigidBody(body);
    },
    ragdoll(rig, scale) {
      const d = new Ragdoll(rapier, world, rig, scale, () => dolls.delete(d));
      dolls.add(d);
      return d;
    },
    update,
    dispose() {
      world.free();
    },
  };
  ctx.physics = physics;
  return physics;
}
