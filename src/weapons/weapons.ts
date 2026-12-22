import * as THREE from "three";
import type RAPIER from "@dimforge/rapier3d-compat";
import type { Damageable, GameContext, System } from "../core/types";
import { BOW, KNIFE } from "../core/config";
import { playerStatus as ps, weaponStatus as ws } from "../player/status";
import { sfx } from "../player/audio";
import { impact } from "../world/impact";
import { flames, type Flame } from "../world/flames";
import { FIRE, fireHeat } from "../world/village/bonfire";
import { SolidIndex } from "./solids";
import { loadArms, placeArm } from "./arms";
import {
  ARROW_LEN,
  BOW_HALF,
  buildArrowProcedural,
  buildBowProcedural,
  buildKnifeProcedural,
  lift,
  loadBowModel,
  loadLongModel,
  makeWoodMaterial,
} from "./models";

const BASE_FOV = 70;
const ZOOM_FOV = 55;
const MAX_ARROWS_IN_WORLD = 80;
const GRAVITY = 9.81;
const PICKUP_WALK = 1.0;
const PICKUP_LOOK = 2.5;
/** Standing this close to the fire lights this many arrows. */
const FIRE_REACH = 2.3;
const FIRE_ARROWS = 5;
const SWITCH_DOWN = 0.16;
const SWITCH_UP = 0.22;
const REST_Z = 0.06; // string rest (local z of limb tips)
const MAX_PULL = 0.34;

type WeaponName = "bow" | "knife";

interface ArrowInst {
  mesh: THREE.Object3D;
  vel: THREE.Vector3;
  flying: boolean;
  pickable: boolean;
  stuckTo: Damageable | null;
  age: number;
  life: number;
  /** Tumbling after a glancing hit. */
  body: RAPIER.RigidBody | null;
  /** Stuck in a movable object: pose relative to its body. */
  prop: {
    body: RAPIER.RigidBody;
    p: THREE.Vector3;
    q: THREE.Quaternion;
  } | null;
  /** Burning head. */
  fire: Flame | null;
  /** Shaft vibration after sticking (s since impact, strength). */
  hum: number;
  humAmp: number;
  /** Rest orientation while it hums. */
  rest: THREE.Quaternion;
}

/** Surfaces an arrow cannot bite into. */
const HARD = /stone|rock|boulder|chimney|fire_pit|roofTile|glass/i;

const smooth = (t: number) => t * t * (3 - 2 * t);
const clamp01 = (t: number) => Math.max(0, Math.min(1, t));

/** Orient a unit-height Y cylinder between two points. */
const Y = new THREE.Vector3(0, 1, 0);
const _d = new THREE.Vector3();
function span(mesh: THREE.Mesh, a: THREE.Vector3, b: THREE.Vector3) {
  _d.subVectors(b, a);
  const len = _d.length();
  mesh.position.copy(a).addScaledVector(_d, 0.5);
  mesh.scale.set(1, Math.max(len, 1e-4), 1);
  if (len > 1e-5)
    mesh.quaternion.setFromUnitVectors(Y, _d.multiplyScalar(1 / len));
}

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

export async function createWeapons(ctx: GameContext): Promise<System> {
  const cam = ctx.camera;
  const scene = ctx.scene;
  const solids = new SolidIndex(ctx);
  solids.warm();
  const heightAt = (x: number, z: number) =>
    ctx.terrain ? ctx.terrain.heightAt(x, z) : -1e9;

  // ------------------------------------------------------------ models
  const [woodMat, arrowGlb, knifeGlb, bowGlb, arms] = await Promise.all([
    makeWoodMaterial(ctx),
    loadLongModel(ctx, "arrow.glb", ARROW_LEN, "arrow"),
    loadLongModel(ctx, "fish_knife.glb", 0.3, "knife"),
    loadBowModel(ctx, BOW_HALF * 2),
    loadArms(ctx),
  ]);

  const arrowProto: THREE.Object3D = arrowGlb ?? buildArrowProcedural();
  const makeArrow = (): THREE.Object3D => {
    const o = arrowProto.clone(true);
    o.traverse((c) => {
      c.frustumCulled = true;
    });
    return o;
  };

  const vm = new THREE.Group();
  vm.name = "viewmodel";
  cam.add(vm);

  // ============================================================ BOW view-model
  const bowRoot = new THREE.Group();
  vm.add(bowRoot);
  let tipTop: THREE.Vector3;
  let tipBot: THREE.Vector3;
  if (bowGlb) {
    bowRoot.add(bowGlb.obj);
    tipTop = bowGlb.tipTop;
    tipBot = bowGlb.tipBot;
  } else {
    const b = buildBowProcedural(woodMat);
    lift(b.group);
    bowRoot.add(b.group);
    tipTop = b.tipTop;
    tipBot = b.tipBot;
  }
  // the limbs flex with the draw (same curve in the shader and for the string ends)
  const flex = { value: 0 };
  const TIP_BACK = 0.085;
  const flexTip = (tip: THREE.Vector3, out: THREE.Vector3) =>
    out.set(
      tip.x,
      tip.y * (1 - 0.05 * flex.value),
      tip.z + TIP_BACK * flex.value,
    );
  if (bowGlb) {
    bowRoot.updateMatrixWorld(true);
    const toBow = bowRoot.matrixWorld.clone().invert();
    bowGlb.obj.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || Array.isArray(mesh.material)) return;
      const m = toBow.clone().multiply(mesh.matrixWorld);
      const mat = mesh.material.clone();
      mat.onBeforeCompile = (sh) => {
        sh.uniforms.uFlex = flex;
        sh.uniforms.uToBow = { value: m };
        sh.uniforms.uFromBow = { value: m.clone().invert() };
        sh.vertexShader = sh.vertexShader
          .replace(
            "#include <common>",
            "#include <common>\nuniform float uFlex;\nuniform mat4 uToBow;\nuniform mat4 uFromBow;",
          )
          .replace(
            "#include <begin_vertex>",
            `#include <begin_vertex>
            {
              vec3 b = (uToBow * vec4(transformed, 1.0)).xyz;
              float t = clamp((abs(b.y) - 0.07) / ${(tipTop.y - 0.07).toFixed(4)}, 0.0, 1.1);
              b.z += ${TIP_BACK.toFixed(4)} * uFlex * t * t;
              b.y *= 1.0 - 0.05 * uFlex * t;
              transformed = (uFromBow * vec4(b, 1.0)).xyz;
            }`,
          );
      };
      mat.customProgramCacheKey = () => "bow-flex";
      mesh.material = mat;
    });
  }
  const stringMat = new THREE.MeshStandardMaterial({
    color: 0x756850,
    roughness: 0.9,
  });
  const strGeo = new THREE.CylinderGeometry(0.0016, 0.0016, 1, 5);
  const strUp = new THREE.Mesh(strGeo, stringMat);
  const strDn = new THREE.Mesh(strGeo, stringMat);
  strUp.frustumCulled = strDn.frustumCulled = false;
  bowRoot.add(strUp, strDn);

  const arrowVM = makeArrow();
  lift(arrowVM);
  bowRoot.add(arrowVM);
  // where the arrow rests (bow frame), and where the left fist closes
  const rest = bowGlb
    ? new THREE.Vector3(bowGlb.shelf.x, bowGlb.shelf.y + 0.004, bowGlb.grip.z)
    : new THREE.Vector3(-0.016, 0.04, 0);
  const gripAt = new THREE.Vector3(0, -0.018, bowGlb ? bowGlb.grip.z : 0);
  vm.add(arms.grip.mesh, arms.draw.mesh);

  // ============================================================ KNIFE view-model
  const knifeRoot = new THREE.Group();
  vm.add(knifeRoot);
  const knifeInner = new THREE.Group();
  knifeRoot.add(knifeInner);
  const knifeMesh = knifeGlb ?? buildKnifeProcedural();
  lift(knifeMesh);
  knifeInner.add(knifeMesh);
  // the knife sits in the fist: blade (-Z) out of the index side (+Y)
  knifeRoot.add(arms.knife.mesh);
  const KNIFE_GRIP = 0.075; // handle centre, along the knife's +Z
  knifeInner.quaternion.setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(
      new THREE.Vector3(1, 0, 0),
      new THREE.Vector3(0, 0, 1),
      new THREE.Vector3(0, -1, 0),
    ),
  );
  knifeInner.position
    .set(0, 0, -KNIFE_GRIP)
    .applyQuaternion(knifeInner.quaternion);
  arms.knife.mesh.add(knifeInner);

  // ============================================================ state
  let weapon: WeaponName = "bow";
  let quiver = BOW.startArrows;
  let nocked = quiver > 0;
  let bowState: "ready" | "draw" | "recover" = "ready";
  let drawTime = 0;
  let pullVis = 0;
  let aimBlend = 0;
  let recoverT = 0;
  let twangT = 99;
  let twangAmp = 0;
  let kick = 0;
  let renockT = 1;

  let knifeT = -1; // <0 idle
  let knifeDur = 0.3;
  let knifeHeavy = false;
  let knifeSide = 1;
  let knifeHitDone = true;
  let knifeCd = 0;

  let switching: { to: WeaponName; t: number; swapped: boolean } | null = null;
  let switchCd = 0;

  let lmb = false;
  let rmb = false;
  let lmbEdge = false;
  let rmbEdge = false;
  let pickEdge = false;

  let fov = BASE_FOV;
  let wallTuck = 0;
  let wallTuckT = 0;
  let wallFrame = 0;
  let pickTimer = 0;

  const arrows: ArrowInst[] = [];

  const emitArrows = () =>
    ctx.events.emit("arrows-changed", { inQuiver: quiver });
  const emitWeapon = () => ctx.events.emit("weapon-changed", { weapon });

  ctx.events.on("arrows-given", ({ count }) => {
    quiver = Math.min(BOW.maxArrows, quiver + count);
    sfx.pickup();
    emitArrows();
    if (!nocked && bowState === "ready") {
      nocked = true;
      renockT = 0;
    }
  });

  bowRoot.visible = true;
  knifeRoot.visible = false;
  ws.weapon = "bow";
  emitArrows();
  emitWeapon();

  // ============================================================ input
  const onMouseDown = (e: MouseEvent) => {
    if (!ctx.playing) return;
    if (e.button === 0) {
      lmb = true;
      lmbEdge = true;
    } else if (e.button === 2) {
      rmb = true;
      rmbEdge = true;
    }
  };
  const onMouseUp = (e: MouseEvent) => {
    if (e.button === 0) lmb = false;
    else if (e.button === 2) rmb = false;
  };
  const onWheel = (e: WheelEvent) => {
    if (!ctx.playing || Math.abs(e.deltaY) < 1) return;
    requestSwitch(weapon === "bow" ? "knife" : "bow");
  };
  const onKey = (e: KeyboardEvent) => {
    if (!ctx.playing || e.repeat) return;
    if (e.code === "Digit1") requestSwitch("bow");
    else if (e.code === "Digit2") requestSwitch("knife");
    else if (e.code === "KeyE") pickEdge = true;
  };
  const onContext = (e: Event) => e.preventDefault();
  const onBlur = () => {
    lmb = rmb = false;
  };
  addEventListener("mousedown", onMouseDown);
  addEventListener("mouseup", onMouseUp);
  addEventListener("wheel", onWheel, { passive: true });
  addEventListener("keydown", onKey);
  addEventListener("contextmenu", onContext);
  addEventListener("blur", onBlur);

  function requestSwitch(to: WeaponName) {
    const target = switching ? switching.to : weapon;
    if (to === target || switchCd > 0) return;
    if (bowState === "draw") cancelDraw();
    switching = { to, t: 0, swapped: false };
    switchCd = 0.25;
    sfx.holster();
  }

  function cancelDraw() {
    bowState = "ready";
    drawTime = 0;
  }

  // ============================================================ arrows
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
  let nowT = 0;

  function spawnArrow(origin: THREE.Vector3, vel: THREE.Vector3) {
    const mesh = makeArrow();
    mesh.position.copy(origin);
    mesh.quaternion.setFromUnitVectors(NEG_Z, v1.copy(vel).normalize());
    scene.add(mesh);
    arrows.push({
      mesh,
      vel: vel.clone(),
      flying: true,
      pickable: false,
      stuckTo: null,
      age: 0,
      life: 0,
      body: null,
      prop: null,
      fire: null,
      hum: 99,
      humAmp: 0,
      rest: new THREE.Quaternion(),
    });
    trimArrows();
  }

  function removeArrow(a: ArrowInst) {
    a.mesh.removeFromParent();
    if (a.fire) a.fire.left = 0;
    if (a.body) ctx.physics?.remove(a.body);
    a.body = null;
    const i = arrows.indexOf(a);
    if (i >= 0) arrows.splice(i, 1);
  }

  function trimArrows() {
    while (arrows.length > MAX_ARROWS_IN_WORLD) {
      // oldest that is not currently flying
      const idx = arrows.findIndex((a) => !a.flying);
      removeArrow(idx >= 0 ? arrows[idx] : arrows[0]);
    }
  }

  function stickArrow(
    a: ArrowInst,
    point: THREE.Vector3,
    dir: THREE.Vector3,
    kind: "wood" | "ground",
    speed: number,
  ) {
    a.flying = false;
    a.pickable = true;
    // a hard shot buries itself deeper; earth gives way more than timber
    const f = clamp01(speed / BOW.maxSpeed);
    const depth = kind === "ground" ? 0.06 + 0.16 * f : 0.03 + 0.07 * f;
    a.mesh.position.copy(point).addScaledVector(dir, depth);
    a.mesh.quaternion.setFromUnitVectors(NEG_Z, dir);
    a.mesh.rotateX((Math.random() - 0.5) * 0.04);
    a.mesh.rotateZ(Math.random() * 6.28);
    hum(a, f * (kind === "ground" ? 0.5 : 1));
    impact.burst(
      kind === "ground" ? "dust" : "chips",
      point,
      kind === "ground" ? UPV : v1.copy(dir).negate(),
      Math.round(4 + 9 * f),
    );
    sfx.impact(kind, volumeAt(point), point);
  }

  /** The shaft quivers for a moment after it sticks. */
  function hum(a: ArrowInst, strength: number) {
    a.rest.copy(a.mesh.quaternion);
    a.hum = 0;
    a.humAmp = 0.055 * strength;
  }

  /** Glance off: from here on the arrow is an ordinary tumbling stick. */
  function bounceArrow(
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
    a.mesh.position.copy(point).addScaledVector(normal, 0.03);
    a.body = phys.looseArrow(
      a.mesh.position,
      a.mesh.quaternion,
      ARROW_LEN,
      out,
      spin,
    );
    a.flying = false;
    a.pickable = true;
    a.vel.set(0, 0, 0);
    sfx.impact(hard ? "stone" : "wood", volumeAt(point), point);
    impact.burst(hard ? "sparks" : "chips", point, normal, hard ? 9 : 5);
    if (hard) impact.burst("dust", point, normal, 3);
    return true;
  }

  function volumeAt(p: THREE.Vector3) {
    return 1 / (1 + p.distanceTo(cam.position) * 0.06);
  }

  function dropArrow(a: ArrowInst) {
    const d = a.stuckTo!;
    a.mesh.updateWorldMatrix(true, false);
    a.mesh.getWorldPosition(v1);
    a.stuckTo = null;
    a.mesh.removeFromParent();
    a.mesh.scale.setScalar(1);
    scene.add(a.mesh);
    // lie on the ground beside the body
    const ang = Math.random() * Math.PI * 2;
    const r = 0.35 + Math.random() * 0.45;
    d.root.getWorldPosition(rootV);
    const x = rootV.x + Math.cos(ang) * r;
    const z = rootV.z + Math.sin(ang) * r;
    const gy = heightAt(x, z);
    a.mesh.position.set(x, gy + 0.025, z);
    dirV.set(Math.cos(ang + 1), -0.06, Math.sin(ang + 1)).normalize();
    a.mesh.quaternion.setFromUnitVectors(NEG_Z, dirV);
    a.pickable = true;
  }

  const tmpHit = new THREE.Vector3();

  interface Cand {
    t: number;
    kind: "zombie" | "solid" | "ground" | "prop";
    d?: Damageable;
    /** Bone the arrow went into. */
    bone?: THREE.Object3D | null;
    normal?: THREE.Vector3;
    hard?: boolean;
    body?: RAPIER.RigidBody;
    point: THREE.Vector3;
    head?: boolean;
  }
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
      best = hits[0].distance;
      bone = hits[0].object.parent;
      hp = tmpHit.copy(hits[0].point);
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

  function updateArrows(dt: number) {
    for (let i = arrows.length - 1; i >= 0; i--) {
      const a = arrows[i];
      a.age += dt;
      if (a.fire) {
        if (a.fire.left <= 0) a.fire = null;
        else a.mesh.getWorldPosition(a.fire.at);
      }
      if (!a.flying) {
        if (a.stuckTo) followBody(a);
        else if (a.body) {
          const t = a.body.translation();
          const r = a.body.rotation();
          a.mesh.position.set(t.x, t.y, t.z);
          a.mesh.quaternion.set(r.x, r.y, r.z, r.w);
          if (a.body.isSleeping() || t.y < -40) {
            // at rest: it is scenery again
            ctx.physics?.remove(a.body);
            a.body = null;
          }
        } else if (a.prop) {
          const t = a.prop.body.translation();
          const r = a.prop.body.rotation();
          propQ.set(r.x, r.y, r.z, r.w);
          a.mesh.position.copy(a.prop.p).applyQuaternion(propQ);
          a.mesh.position.x += t.x;
          a.mesh.position.y += t.y;
          a.mesh.position.z += t.z;
          a.mesh.quaternion.copy(propQ).multiply(a.prop.q);
        }
        if (a.hum < 0.5) {
          a.hum += dt;
          const w = Math.sin(a.hum * 150) * a.humAmp * Math.exp(-a.hum * 9);
          if (!a.prop) a.mesh.quaternion.copy(a.rest);
          a.mesh.rotateX(w);
        }
        continue;
      }
      a.life += dt;
      const pos = a.mesh.position;
      const speed = a.vel.length();
      const steps = Math.min(8, Math.max(1, Math.ceil((speed * dt) / 0.45)));
      const h = dt / steps;
      let done = false;
      for (let s = 0; s < steps && !done; s++) {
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
        let zBest: Cand | null = null;
        let zT = Infinity;
        for (const d of ctx.damageables) {
          if (!d.alive) continue;
          if (hitDamageable(d, p0, dirV, len, p1) && cZ.t < zT) {
            zT = cZ.t;
            zBest = {
              t: cZ.t,
              kind: "zombie",
              d: cZ.d,
              point: cZ.point.clone(),
              head: cZ.head,
              bone: cZ.bone,
            };
          }
        }
        if (zBest) best = zBest;
        // static world
        const sh = solids.raycast(p0, dirV, len, nowT);
        if (sh && (!best || sh.dist < best.t)) {
          best = {
            t: sh.dist,
            kind: "solid",
            point: sh.point,
            normal: sh.normal,
            hard: isHard(sh.object),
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
            best = {
              t: gt,
              kind: "ground",
              point: p0.clone().addScaledVector(dirV, gt),
            };
          }
        }
        if (best) {
          done = true;
          resolveHit(a, best, dirV);
        } else {
          // into the pond: a splash, and the water swallows most of the speed
          const w = a.vel.y < 0 ? ctx.terrain.waterAt(p1.x, p1.z) : null;
          if (w !== null && p0.y > w && p1.y <= w) {
            impact.splash(v4.set(p1.x, w, p1.z), 0.7, volumeAt(p1));
            a.vel.multiplyScalar(0.3);
            if (a.fire) a.fire.left = 0;
          }
          pos.copy(p1);
        }
      }
      if (a.flying && !done) {
        // the fletching steers the shaft along the path; it leaves the bow
        // fishtailing a little and spins about its axis
        a.mesh.quaternion.setFromUnitVectors(
          NEG_Z,
          dirV.copy(a.vel).normalize(),
        );
        const wag = 0.035 * Math.exp(-a.life * 7);
        a.mesh.rotateY(Math.sin(a.life * 95) * wag);
        a.mesh.rotateZ(a.life * 28);
        if (
          a.life > 10 ||
          Math.abs(pos.x) > 260 ||
          Math.abs(pos.z) > 260 ||
          pos.y < -50
        ) {
          removeArrow(a);
        }
      }
    }
  }

  const hardCache = new WeakMap<THREE.Object3D, boolean>();
  function isHard(o: THREE.Object3D): boolean {
    let h = hardCache.get(o);
    if (h === undefined) {
      const mat = (o as THREE.Mesh).material;
      const names = [o.name, ...[mat].flat().map((m) => m?.name ?? "")];
      h = names.some((n) => HARD.test(n));
      hardCache.set(o, h);
    }
    return h;
  }

  const propQ = new THREE.Quaternion();
  /** An arrow in a body: it moves with the limb; the fallen can be searched. */
  function followBody(a: ArrowInst) {
    const d = a.stuckTo!;
    if (d.alive && ctx.damageables.has(d)) return;
    const r = d.root;
    const sunk = r.position.y < heightAt(r.position.x, r.position.z) - 0.04;
    if (!r.visible || !r.parent || sunk) dropArrow(a);
    else a.pickable = true;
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
      a.vel.set(0, 0, 0);
      a.mesh.position.copy(hit.point).addScaledVector(dir, 0.09 + 0.09 * f);
      a.mesh.quaternion.setFromUnitVectors(NEG_Z, dir);
      a.mesh.updateMatrixWorld(true);
      a.stuckTo = d;
      a.pickable = false;
      // into the limb itself, before the blow moves it
      const holder = hit.bone ?? d.root;
      holder.updateWorldMatrix(true, false);
      holder.attach(a.mesh);
      if (a.fire) {
        a.fire.left = 0;
        d.ignite?.();
      }
      d.takeHit(dmg, hit.point.clone(), dirCopy, !!hit.head);
      sfx.impact("flesh", volumeAt(hit.point), hit.point);
      return;
    }
    const n = hit.normal;
    const square = n ? Math.abs(dir.dot(n)) : 1; // 1 = head on, 0 = grazing
    if (hit.kind === "prop" && hit.body) {
      const body = hit.body;
      // far more shove than a real 25 g arrow has, so that it reads on screen
      const j = Math.min(body.mass() * 1.6, 3 + speed * 0.32);
      body.applyImpulseAtPoint(
        { x: dir.x * j, y: dir.y * j, z: dir.z * j },
        hit.point,
        true,
      );
      if (n && square < 0.24 && bounceArrow(a, hit.point, dir, n, false))
        return;
      a.vel.set(0, 0, 0);
      stickArrow(a, hit.point, dir, "wood", speed);
      const t = body.translation();
      const r = body.rotation();
      propQ.set(r.x, r.y, r.z, r.w).invert();
      a.prop = {
        body,
        p: a.mesh.position
          .clone()
          .sub(v1.set(t.x, t.y, t.z))
          .applyQuaternion(propQ),
        q: propQ.clone().multiply(a.mesh.quaternion),
      };
      return;
    }
    if (
      hit.kind === "solid" &&
      n &&
      (hit.hard || square < 0.2) &&
      bounceArrow(a, hit.point, dir, n, !!hit.hard)
    )
      return;
    a.vel.set(0, 0, 0);
    stickArrow(
      a,
      hit.point,
      dir,
      hit.kind === "ground" ? "ground" : "wood",
      speed,
    );
  }

  // ---------------------------------------------------------- pickups
  function collect(a: ArrowInst) {
    if (quiver >= BOW.maxArrows) return false;
    quiver++;
    removeArrow(a);
    sfx.pickup();
    emitArrows();
    if (!nocked && bowState === "ready") {
      nocked = true;
      renockT = 0;
    }
    return true;
  }

  const lookDir = new THREE.Vector3();
  function updatePickups(dt: number, force: boolean) {
    pickTimer -= dt;
    if (pickTimer > 0 && !force) return;
    pickTimer = 0.08;
    ws.hint = "";
    if (!ctx.playing) return;
    const px = ctx.player.position.x;
    const pz = ctx.player.position.z;
    const py = ctx.player.position.y;
    cam.getWorldDirection(lookDir);
    let bestLook: ArrowInst | null = null;
    let bestLookScore = 0.93; // cos ~ 21 deg
    for (let i = arrows.length - 1; i >= 0; i--) {
      const a = arrows[i];
      if (!a.pickable || a.flying) continue;
      // an arrow in a body hangs below its bone
      const ap = a.stuckTo ? a.mesh.getWorldPosition(v4) : a.mesh.position;
      const dx = ap.x - px;
      const dz = ap.z - pz;
      const dy = ap.y - py;
      const hd = Math.hypot(dx, dz);
      if (hd < PICKUP_WALK && dy > -2.2 && dy < 0.6) {
        if (collect(a)) continue;
      }
      // looking at it
      v1.set(dx, dy, dz);
      const dist = v1.length();
      if (dist < PICKUP_LOOK && dist > 0.01) {
        const score = v1.multiplyScalar(1 / dist).dot(lookDir);
        if (score > bestLookScore) {
          bestLookScore = score;
          bestLook = a;
        }
      }
    }
    if (bestLook) {
      if (quiver < BOW.maxArrows) ws.hint = "Pick up arrow  [E]";
      else ws.hint = "Quiver full";
      if (pickEdge) collect(bestLook);
    }
    pickEdge = false;
  }

  // ---------------------------------------------------------- fire arrows
  /** Arrows left that burn: a rag dipped in the fire of the square. */
  let pitch = 0;
  let tipFlame: Flame | null = null;
  function updateFire(ePressed: boolean) {
    const P = ctx.player.position;
    const atFire =
      weapon === "bow" &&
      fireHeat() > 0.3 &&
      Math.hypot(P.x - FIRE.x, P.z - FIRE.z) < FIRE_REACH;
    if (atFire && pitch < FIRE_ARROWS && quiver > 0 && ws.hint === "") {
      ws.hint = `Light ${FIRE_ARROWS} arrows  [E]`;
      if (ePressed) {
        pitch = FIRE_ARROWS;
        ws.hint = "";
        sfx.whoosh(1);
      }
    }
    const show = pitch > 0 && weapon === "bow" && nocked && arrowVM.visible;
    if (show) {
      if (!tipFlame || tipFlame.left <= 0)
        tipFlame = flames.light(arrowVM.getWorldPosition(v1), 0.16, 1e6);
      arrowVM.getWorldPosition(tipFlame.at);
    } else if (tipFlame) {
      tipFlame.left = 0;
      tipFlame = null;
    }
  }

  // ============================================================ bow logic
  function fireArrow(power: number, sway: number) {
    const drawT = clamp01(drawTime / BOW.maxDrawTime);
    const speed =
      (BOW.minSpeed +
        (BOW.maxSpeed - BOW.minSpeed) * drawT * drawT * (3 - 2 * drawT)) *
      power;
    cam.getWorldDirection(dirV);
    // aim error from holding too long
    if (sway > 0) {
      v1.set(Math.sin(nowT * 3.1) * sway, Math.cos(nowT * 2.3 + 1) * sway, 0);
      v2.set(1, 0, 0).applyQuaternion(cam.quaternion);
      v3.set(0, 1, 0).applyQuaternion(cam.quaternion);
      dirV.addScaledVector(v2, v1.x * 2.2).addScaledVector(v3, v1.y * 2.2);
      dirV.normalize();
    }
    v2.set(0, 1, 0).applyQuaternion(cam.quaternion);
    const origin = cam.position
      .clone()
      .addScaledVector(dirV, 0.35)
      .addScaledVector(v2, -0.05);
    const vel = dirV.clone().multiplyScalar(speed);
    spawnArrow(origin, vel);
    if (pitch > 0) {
      pitch--;
      arrows[arrows.length - 1]!.fire = flames.light(origin, 0.34, 9);
      sfx.whoosh(0.9);
    }
    quiver--;
    emitArrows();
    nocked = false;
    twangT = 0;
    twangAmp = pullVis * 0.8 + 0.1;
    kick = 0.6 + drawT * 0.6;
    pullVis = 0;
    bowState = "recover";
    recoverT = 0.5;
    renockT = 0;
    sfx.twang(drawT * power);
    sfx.whoosh(0.4 + 0.6 * drawT);
  }

  function updateBow(dt: number, canAct: boolean) {
    if (!canAct) {
      if (bowState === "draw") cancelDraw();
    }
    if (bowState === "ready") {
      if (canAct && lmbEdge) {
        if (nocked && quiver > 0) {
          bowState = "draw";
          drawTime = 0;
          sfx.bowCreak();
        } else if (quiver <= 0) sfx.dry();
      }
    } else if (bowState === "draw") {
      if (!lmb || !canAct) {
        if (drawTime > 0.18 && canAct) {
          const hold = Math.max(0, drawTime - BOW.maxDrawTime - 3);
          const power = 1 - 0.4 * clamp01(hold / 3);
          const sway = 0.01 * clamp01(hold / 2 + (hold > 0 ? 0.3 : 0));
          fireArrow(power, sway);
        } else {
          cancelDraw();
        }
      } else {
        drawTime += dt;
      }
    } else {
      recoverT -= dt;
      if (recoverT <= 0) {
        bowState = "ready";
        if (quiver > 0 && !nocked) {
          nocked = true;
          renockT = 0;
        }
      } else if (recoverT < 0.25 && !nocked && quiver > 0) {
        nocked = true;
        renockT = 0;
        sfx.nock();
      }
    }
    const drawT = bowState === "draw" ? clamp01(drawTime / BOW.maxDrawTime) : 0;
    const pullTarget = bowState === "draw" ? drawT : 0;
    pullVis +=
      (pullTarget - pullVis) *
      Math.min(1, dt * (pullTarget > pullVis ? 14 : 30));
    aimBlend +=
      ((bowState === "draw" ? 1 : 0) - aimBlend) * Math.min(1, dt * 9);
    ws.drawT = drawT;
    ws.drawing = bowState === "draw";
    ws.zoomed = bowState === "draw" && rmb && canAct;
    renockT = Math.min(1, renockT + dt * 4);
    kick = Math.max(0, kick - dt * 6);
    twangT += dt;
  }

  const sway = { x: 0, y: 0 };
  function poseBow(dt: number, time: number) {
    // ---- string + nock
    const hold =
      bowState === "draw" ? Math.max(0, drawTime - BOW.maxDrawTime - 3) : 0;
    const holdSway = clamp01(hold / 2);
    const osc =
      twangT < 0.6
        ? Math.cos(twangT * 70) * Math.exp(-twangT * 14) * twangAmp * MAX_PULL
        : 0;
    const nockZ =
      tipTop.z + (nocked ? pullVis * MAX_PULL : 0) + (nocked ? 0 : osc * 0.35);
    flex.value = nocked ? pullVis : osc;
    flexTip(tipTop, v1);
    v2.set(0, nocked ? rest.y : 0, nockZ);
    flexTip(tipBot, v3);
    span(strUp, v2, v1);
    span(strDn, v2, v3);
    strUp.scale.x = strUp.scale.z = strDn.scale.x = strDn.scale.z = 1;

    // ---- pose of the whole bow in camera space
    const hip = { x: -0.3, y: -0.25, z: -0.58, ry: -0.06, rz: 0.34, rx: -0.04 };
    const aim = aimPose;
    const e = smooth(aimBlend);
    let px = hip.x + (aim.x - hip.x) * e;
    let py = hip.y + (aim.y - hip.y) * e;
    let pz = hip.z + (aim.z - hip.z) * e;
    let rx = hip.rx + (aim.rx - hip.rx) * e;
    let ry = hip.ry + (aim.ry - hip.ry) * e;
    let rz = hip.rz + (aim.rz - hip.rz) * e;

    // sway from looking + walking
    const swayK = 1 - 0.7 * e;
    sway.x +=
      (clamp(-ps.lookDX * 0.00055, -0.05, 0.05) - sway.x) *
      Math.min(1, dt * 10);
    sway.y +=
      (clamp(ps.lookDY * 0.0005, -0.04, 0.04) - sway.y) * Math.min(1, dt * 10);
    const amp = ps.bobAmp * (1 - 0.6 * e);
    px += sway.x * swayK + Math.sin(ps.bobPhase) * 0.012 * amp;
    py +=
      sway.y * swayK -
      Math.cos(2 * ps.bobPhase) * 0.009 * amp +
      Math.sin(time * 1.4) * 0.0015;
    ry += sway.x * 1.2 * swayK;
    rx += -sway.y * 1.2 * swayK;

    // sprint: lower and angle the bow across
    const spr = ps.sprinting ? 1 : 0;
    sprintBlendBow += (spr - sprintBlendBow) * Math.min(1, dt * 7);
    py -= 0.07 * sprintBlendBow;
    ry += 0.35 * sprintBlendBow;
    rx += 0.2 * sprintBlendBow;

    // holding a full draw too long: trembling
    if (holdSway > 0) {
      const a = 0.006 * holdSway;
      px += Math.sin(time * 9.1) * a;
      py += Math.cos(time * 7.3) * a;
    }
    // recoil on release
    pz += kick * 0.035;
    rx += kick * 0.06;

    // wall proximity: tuck weapon away
    py -= 0.16 * wallTuck;
    rx -= 0.5 * wallTuck;
    pz += 0.08 * wallTuck;

    // holster / draw animation
    const sw = switchOffset("bow");
    py += sw * -0.4;
    rx += sw * -0.9;

    bowRoot.position.set(px, py, pz);
    bowRoot.rotation.set(rx, ry, rz);
    poseHands(nockZ);
  }

  // Full draw: the nock is anchored under the right eye and the arrow points
  // at the crosshair.
  const aimPose = (() => {
    const anchor = new THREE.Vector3(0.125, -0.15, -0.36);
    const nock = new THREE.Vector3(0, rest.y, tipTop.z + MAX_PULL);
    const local = rest.clone().sub(nock).normalize();
    const dir = new THREE.Vector3(0, 0, -20).sub(anchor).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(local, dir);
    q.premultiply(new THREE.Quaternion().setFromAxisAngle(dir, 0.14));
    const pos = anchor.clone().sub(nock.applyQuaternion(q));
    const r = new THREE.Euler().setFromQuaternion(q);
    return { x: pos.x, y: pos.y, z: pos.z, rx: r.x, ry: r.y, rz: r.z };
  })();

  const nockP = new THREE.Vector3();
  const handP = new THREE.Vector3();
  const axisP = new THREE.Vector3();
  const elbowP = new THREE.Vector3();
  const away = new THREE.Vector3();
  const releaseP = new THREE.Vector3();
  function poseHands(nockZ: number) {
    const q = bowRoot.quaternion;
    const e = smooth(aimBlend);
    axisP.set(0, 1, 0).applyQuaternion(q);

    // left fist round the grip
    handP.copy(gripAt).applyQuaternion(q).add(bowRoot.position);
    // elbow under and behind the hand, on the line back to the left shoulder
    elbowP.set(-0.34 + 0.2 * e, -0.56 + 0.22 * e, -0.16 - 0.16 * e);
    placeArm(arms.grip, handP, axisP, elbowP);
    const sw = switchOffset("bow");
    arms.grip.mesh.visible = bowRoot.visible;

    // right hand: on the string, or off to the quiver for the next arrow
    let fetch: number;
    if (nocked) fetch = 1 - smooth(renockT);
    else fetch = smooth(clamp01((twangT - 0.06) / 0.18));
    // at rest the hand stays below the view; it comes up with the draw
    let gone = fetch;
    if (nocked) gone = Math.max(fetch, 1 - smooth(clamp01(aimBlend * 1.7)));
    nockP.set(0, rest.y, nockZ).applyQuaternion(q).add(bowRoot.position);
    // follow-through: after the release the hand stays where it let go (at the
    // cheek), not riding the bow, then drops for the next arrow
    if (nocked) releaseP.copy(nockP);
    else nockP.copy(releaseP);
    away.set(0.1, -0.34, 0.02);
    handP.copy(nockP).addScaledVector(away, gone);
    // the drawing forearm runs straight back in line with the arrow, so the
    // archer looks along the back of the hand
    elbowP.set(0.12, -0.03 - 0.25 * gone, 0.38).add(handP);
    placeArm(arms.draw, handP, axisP, elbowP);
    arms.draw.mesh.visible = bowRoot.visible && gone < 0.98;

    // the arrow: nock on the string (in the fingers), shaft across the shelf
    arrowVM.visible = nocked;
    if (!nocked) return;
    v1.set(0, rest.y, nockZ);
    v2.copy(rest).sub(v1).normalize();
    arrowVM.quaternion.setFromUnitVectors(NEG_Z, v2);
    arrowVM.position.copy(v1).addScaledVector(v2, ARROW_LEN);
    // carried in by the hand while being nocked
    v3.copy(away).multiplyScalar(fetch).applyQuaternion(qInv.copy(q).invert());
    arrowVM.position.add(v3);
  }
  const qInv = new THREE.Quaternion();
  let sprintBlendBow = 0;
  let sprintBlendKnife = 0;

  const clamp = (v: number, a: number, b: number) =>
    Math.max(a, Math.min(b, v));

  /** 0 = fully drawn, 1 = fully lowered; applies only to the relevant weapon. */
  let swOffsetBow = 0;
  let swOffsetKnife = 0;
  function switchOffset(w: WeaponName) {
    return w === "bow" ? swOffsetBow : swOffsetKnife;
  }
  function updateSwitch(dt: number) {
    switchCd = Math.max(0, switchCd - dt);
    let tb = 0;
    let tk = 0;
    if (switching) {
      switching.t += dt;
      const down = clamp01(switching.t / SWITCH_DOWN);
      if (!switching.swapped) {
        const o = smooth(down);
        if (weapon === "bow") tb = o;
        else tk = o;
        if (down >= 1) {
          switching.swapped = true;
          weapon = switching.to;
          ws.weapon = weapon;
          bowRoot.visible = weapon === "bow";
          knifeRoot.visible = weapon === "knife";
          arms.grip.mesh.visible = arms.draw.mesh.visible = bowRoot.visible;
          if (weapon === "knife") swOffsetKnife = 1;
          else swOffsetBow = 1;
          emitWeapon();
          switching.t = 0;
        }
      } else {
        const up = clamp01(switching.t / SWITCH_UP);
        const o = 1 - smooth(up);
        if (weapon === "bow") tb = o;
        else tk = o;
        if (up >= 1) switching = null;
      }
    }
    swOffsetBow = tb;
    swOffsetKnife = tk;
  }

  // ============================================================ knife logic
  interface Key {
    t: number;
    p: [number, number, number];
    r: [number, number, number];
  }
  const slashKeys = (s: number): Key[] => [
    { t: 0, p: [0, 0, 0], r: [0, 0, 0] },
    { t: 0.28, p: [0.1 * s, 0.07, 0.06], r: [0.35, -0.55 * s, -0.7 * s] },
    { t: 0.62, p: [-0.3 * s, -0.06, -0.14], r: [-0.4, 1.0 * s, 0.75 * s] },
    { t: 1, p: [0, 0, 0], r: [0, 0, 0] },
  ];
  const stabKeys: Key[] = [
    { t: 0, p: [0, 0, 0], r: [0, 0, 0] },
    { t: 0.38, p: [0.03, 0.03, 0.12], r: [0.25, -0.1, 0.2] },
    { t: 0.6, p: [-0.07, 0.03, -0.2], r: [-0.42, 0.1, 0] },
    { t: 1, p: [0, 0, 0], r: [0, 0, 0] },
  ];
  const kPose = { p: [0, 0, 0], r: [0, 0, 0] };
  function sampleKeys(keys: Key[], u: number) {
    for (let i = 0; i < keys.length - 1; i++) {
      const a = keys[i];
      const b = keys[i + 1];
      if (u <= b.t) {
        const f = smooth(clamp01((u - a.t) / (b.t - a.t)));
        for (let k = 0; k < 3; k++) {
          kPose.p[k] = a.p[k] + (b.p[k] - a.p[k]) * f;
          kPose.r[k] = a.r[k] + (b.r[k] - a.r[k]) * f;
        }
        return;
      }
    }
    kPose.p.fill(0);
    kPose.r.fill(0);
  }

  function startKnife(heavy: boolean) {
    knifeT = 0;
    knifeHeavy = heavy;
    knifeDur = heavy ? 0.52 : 0.3;
    knifeCd = heavy ? KNIFE.cooldown * 1.7 : KNIFE.cooldown;
    knifeHitDone = false;
    if (!heavy) knifeSide *= -1;
    sfx.knifeSwish(heavy);
  }

  function knifeStrike() {
    cam.getWorldDirection(lookDir);
    const cp = cam.position;
    const maxDist = KNIFE.range + 0.35;
    const cosMin = Math.cos((50 * Math.PI) / 180);
    let bestD: Damageable | null = null;
    let bestDist = Infinity;
    const bestPoint = new THREE.Vector3();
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
      let hitDist = Infinity;
      let hitPt: THREE.Vector3 | null = null;
      for (const sp of samples) {
        v4.subVectors(sp, cp);
        const dist = v4.length();
        if (dist > maxDist + 0.4 || dist < 1e-4) continue;
        const cos = v4.multiplyScalar(1 / dist).dot(lookDir);
        if (cos < cosMin) continue;
        if (dist < hitDist) {
          hitDist = dist;
          hitPt = sp;
        }
      }
      if (hitPt && hitDist < bestDist && hitDist <= maxDist + 0.4) {
        bestDist = hitDist;
        bestD = d;
        bestPoint.copy(hitPt);
      }
    }
    if (!bestD) {
      const ph = ctx.physics?.rayProp(cp, lookDir, KNIFE.range);
      if (ph) {
        const j = Math.min(ph.body.mass() * 2.2, knifeHeavy ? 30 : 17);
        ph.body.applyImpulseAtPoint(
          { x: lookDir.x * j, y: lookDir.y * j + j * 0.15, z: lookDir.z * j },
          ph.point,
          true,
        );
        sfx.knock(0.9);
        kick = 0.5;
      }
      return;
    }
    const d = bestD as Damageable;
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
    v2.set(0, 0, 1).applyQuaternion(
      d.root.getWorldQuaternion(new THREE.Quaternion()),
    );
    v2.y = 0;
    v2.normalize();
    v3.set(cp.x - rootV.x, 0, cp.z - rootV.z).normalize();
    const back = v2.dot(v3) < -0.5;
    let dmg = KNIFE.damage * (knifeHeavy ? 1.75 : 1);
    if (back) dmg *= KNIFE.backstabMultiplier;
    if (head) dmg *= KNIFE.headMultiplier;
    const hitPoint = head ? headV.clone() : bestPoint.clone();
    d.takeHit(dmg, hitPoint, lookDir.clone(), head);
    sfx.knifeHit(knifeHeavy);
    kick = 0.5;
  }

  function updateKnife(dt: number, canAct: boolean) {
    knifeCd = Math.max(0, knifeCd - dt);
    if (knifeT >= 0) {
      knifeT += dt;
      const u = knifeT / knifeDur;
      if (!knifeHitDone && u >= (knifeHeavy ? 0.5 : 0.42)) {
        knifeHitDone = true;
        knifeStrike();
      }
      if (u >= 1) knifeT = -1;
    }
    if (canAct && knifeT < 0 && knifeCd <= 0) {
      if (lmb) startKnife(false);
      else if (rmb) startKnife(true);
    }
    lmbEdge = rmbEdge = false;
  }

  const kSway = { x: 0, y: 0 };
  const kEuler = new THREE.Euler();
  function poseKnife(dt: number, time: number) {
    let px = 0.2;
    let py = -0.22;
    let pz = -0.46;
    let rx = 1.05;
    let ry = 0.32;
    let rz = 0.05;
    kSway.x +=
      (clamp(-ps.lookDX * 0.0006, -0.05, 0.05) - kSway.x) *
      Math.min(1, dt * 10);
    kSway.y +=
      (clamp(ps.lookDY * 0.0005, -0.04, 0.04) - kSway.y) * Math.min(1, dt * 10);
    const amp = ps.bobAmp;
    px += kSway.x + Math.sin(ps.bobPhase) * 0.012 * amp;
    py +=
      kSway.y -
      Math.cos(2 * ps.bobPhase) * 0.009 * amp +
      Math.sin(time * 1.5) * 0.002;
    ry += kSway.x * 1.5;
    rx -= kSway.y * 1.5;
    const spr = ps.sprinting ? 1 : 0;
    sprintBlendKnife += (spr - sprintBlendKnife) * Math.min(1, dt * 7);
    py -= 0.05 * sprintBlendKnife;
    rx += 0.35 * sprintBlendKnife;
    rz += 0.3 * sprintBlendKnife;
    if (knifeT >= 0) {
      const u = clamp01(knifeT / knifeDur);
      sampleKeys(knifeHeavy ? stabKeys : slashKeys(knifeSide), u);
      px += kPose.p[0];
      py += kPose.p[1];
      pz += kPose.p[2];
      rx += kPose.r[0];
      ry += kPose.r[1];
      rz += kPose.r[2];
    }
    kick = Math.max(0, kick - dt * 6);
    py -= 0.14 * wallTuck;
    rx += 0.5 * wallTuck;
    pz += 0.1 * wallTuck;
    const sw = switchOffset("knife");
    py -= 0.4 * sw;
    rx -= 0.9 * sw;
    // the fist turns round the blade axis so the forearm stays low and right
    qInv.setFromEuler(kEuler.set(rx, ry, rz));
    axisP.set(0, 0, -1).applyQuaternion(qInv);
    elbowP.set(0.4 + (px - 0.2) * 0.4, -0.44 + (py + 0.22) * 0.4, -0.12);
    handP.set(px, py, pz);
    placeArm(arms.knife, handP, axisP, elbowP);
  }

  // ============================================================ frame update
  function update(dt: number, time: number) {
    nowT = time;
    const alive = ctx.player?.alive !== false;
    const canAct = ctx.playing && alive && !switching;

    updateSwitch(dt);

    // wall proximity (throttled raycast)
    wallFrame++;
    if (wallFrame % 3 === 0) {
      cam.getWorldDirection(lookDir);
      const h = solids.raycast(cam.position, lookDir, 0.9, time);
      wallTuckT = h ? clamp01((0.9 - h.dist) / 0.5) : 0;
    }
    wallTuck += (wallTuckT - wallTuck) * Math.min(1, dt * 10);

    if (weapon === "bow") {
      updateBow(dt, canAct && !switching);
      lmbEdge = rmbEdge = false;
      poseBow(dt, time);
    } else {
      updateKnife(dt, canAct);
      ws.drawT = 0;
      ws.drawing = false;
      ws.zoomed = false;
      poseKnife(dt, time);
    }
    if (!ctx.playing) ws.hint = "";

    // FOV: zoom while drawn + RMB, tiny kick when sprinting
    const target = ws.zoomed ? ZOOM_FOV : BASE_FOV + (ps.sprinting ? 3 : 0);
    fov += (target - fov) * Math.min(1, dt * 9);
    if (Math.abs(cam.fov - fov) > 0.02) {
      cam.fov = fov;
      cam.updateProjectionMatrix();
    }

    updateArrows(dt);
    const ePressed = pickEdge;
    updatePickups(dt, pickEdge);
    updateFire(ePressed);
    if (!ctx.playing) pickEdge = false;
  }

  return {
    update,
    dispose() {
      removeEventListener("mousedown", onMouseDown);
      removeEventListener("mouseup", onMouseUp);
      removeEventListener("wheel", onWheel);
      removeEventListener("keydown", onKey);
      removeEventListener("contextmenu", onContext);
      removeEventListener("blur", onBlur);
      cam.remove(vm);
      for (const a of [...arrows]) removeArrow(a);
    },
  };
}
