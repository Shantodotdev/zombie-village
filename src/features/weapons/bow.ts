import * as THREE from "three";
import type { GameContext } from "../../core/types";
import { BOW } from "../../core/config";
import { playerStatus as ps, weaponStatus as ws } from "../player/status";
import { sfx } from "../player/audio";
import { ARROW_LEN, type ArrowModel } from "./arrow-model";
import { createBowString } from "./bow-string";
import { placeArm, type Arms } from "./arms";
import { buildBowProcedural, lift, type BowModel } from "./models";

/**
 * The bow in the hands: drawing, loosing, taking the next arrow, and every movement of it that
 * the archer sees. What becomes of the arrow is up to `shoot`.
 */

const smooth = (t: number) => t * t * (3 - 2 * t);
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const clamp01 = (t: number) => clamp(t, 0, 1);
/** 0 before a, 1 after b. */
const ramp = (t: number, a: number, b: number) =>
  smooth(clamp01((t - a) / (b - a)));

/** How far the string comes back (m). */
const MAX_PULL = 0.4;
/**
 * The limb tips at full draw: so far towards the archer (m), and this share of their height lost.
 * Together with MAX_PULL they leave the string as long as it was.
 */
const TIP_BACK = 0.17;
const TIP_IN = 0.15;
/** From the loose to the next shot (s), and when the hand is where. */
const RECOVER = 0.5;
const LET_GO = 0.1;
const FETCH = 0.24;

export interface BowInput {
  canAct: boolean;
  /** The string is held back, and whether that began this frame. */
  draw: boolean;
  press: boolean;
  /** Let the arrow go. */
  loose: boolean;
}

export interface BowPose {
  /** 0 = in the hand, 1 = put away. */
  lowered: number;
  wallTuck: number;
}

export interface Shot {
  /** 0..1 */
  draw: number;
  /** Loss from holding too long, and how far it shakes the aim. */
  power: number;
  sway: number;
}

export interface Bow {
  root: THREE.Group;
  show(on: boolean): void;
  update(dt: number, input: BowInput): void;
  pose(dt: number, time: number, state: BowPose): void;
  /** Let the string down without shooting. */
  cancel(): void;
  /** There are arrows again: put one on the string if it is bare. */
  supply(): void;
  /** Where a rag on the head would burn (world); false when no arrow is on the string. */
  headAt(out: THREE.Vector3): boolean;
}

/** A value on a damped spring. */
class Spring {
  x = 0;
  v = 0;
  constructor(
    private k: number,
    private c: number,
  ) {}
  step(target: number, dt: number) {
    const n = Math.max(1, Math.ceil(dt / 0.012));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      this.v += ((target - this.x) * this.k - this.v * this.c) * h;
      this.x += this.v * h;
    }
    return this.x;
  }
}

export function createBow(
  ctx: GameContext,
  o: {
    parent: THREE.Object3D;
    model: BowModel | null;
    wood: THREE.Material;
    arrow: ArrowModel;
    arms: Arms;
    /** Arrows left, the one on the string included. */
    left: () => number;
    shoot: (s: Shot) => void;
  },
): Bow {
  const { arms } = o;
  const root = new THREE.Group();
  o.parent.add(root);
  let tipTop: THREE.Vector3;
  let tipBot: THREE.Vector3;
  const flex = { value: 0 };
  if (o.model) {
    root.add(o.model.obj);
    tipTop = o.model.tipTop;
    tipBot = o.model.tipBot;
    bendLimbs(root, o.model.obj, tipTop.y, flex);
  } else {
    const b = buildBowProcedural(o.wood);
    lift(b.group);
    root.add(b.group);
    tipTop = b.tipTop;
    tipBot = b.tipBot;
  }
  const gripZ = o.model?.grip.z ?? 0;
  const string = createBowString(tipTop.y);
  root.add(string.mesh);

  const arrow = new THREE.Mesh(o.arrow.near, o.arrow.material);
  lift(arrow);
  root.add(arrow);
  // where the arrow rests (bow frame), and where the left fist closes
  const rest = o.model
    ? new THREE.Vector3(
        o.model.shelf.x - 0.0015,
        o.model.shelf.y + 0.0052,
        gripZ,
      )
    : new THREE.Vector3(-0.016, 0.04, 0);
  const gripAt = new THREE.Vector3(0, -0.018, gripZ);
  o.parent.add(arms.grip.mesh, arms.draw.mesh);

  // ================================================================= state
  let nocked = o.left() > 0;
  let state: "ready" | "draw" | "recover" = "ready";
  let drawTime = 0;
  /** Asked to shoot before the string was far enough back. */
  let eager = false;
  let pull = 0;
  let aim = 0;
  /** Seconds since the arrow left, and how hard. */
  let since = 99;
  let blow = 0;
  /** 0..1: the next arrow on its way from below to the string. */
  let nock = 1;
  /** 0..1: the right hand sinks out of view once the arrow sits. */
  let sink = 1;
  let creakAt = 0;
  let held = 0;
  let sprint = 0;
  const lagX = new Spring(95, 12);
  const lagY = new Spring(95, 12);
  const jolt = new Spring(230, 15);
  const settle = new Spring(120, 11);

  function cancel() {
    if (state !== "draw") return;
    state = "ready";
    drawTime = 0;
  }

  function loose(drawT: number) {
    const hold = Math.max(0, drawTime - BOW.maxDrawTime - 3);
    o.shoot({
      draw: drawT,
      power: 1 - 0.4 * clamp01(hold / 3),
      sway: 0.01 * clamp01(hold / 2 + (hold > 0 ? 0.3 : 0)),
    });
    nocked = false;
    nock = 0;
    since = 0;
    blow = 0.2 + 0.8 * pull;
    jolt.v = -3.6 * blow;
    pull = 0;
    drawTime = 0;
    state = "recover";
  }

  function supply() {
    if (nocked || o.left() <= 0) return;
    nocked = true;
    nock = 0;
  }

  function update(dt: number, input: BowInput) {
    if (!input.canAct) cancel();
    since += dt;
    if (state === "ready") {
      // still held after a shot: the next arrow is drawn as soon as it sits
      if (input.canAct && input.draw) {
        if (nocked && o.left() > 0) {
          state = "draw";
          drawTime = 0;
          eager = false;
          creakAt = BOW.maxDrawTime + 0.9;
          sfx.bowCreak();
        } else if (o.left() <= 0 && input.press) sfx.dry();
      }
    } else if (state === "draw") {
      if (input.loose) eager = true;
      // the shot counts even if the string is let go of in the same instant
      if (eager && input.canAct && drawTime > 0.18)
        loose(clamp01(drawTime / BOW.maxDrawTime));
      else if (!input.draw || !input.canAct) cancel();
      else {
        const before = drawTime;
        drawTime += dt;
        // the anchor: hand to the cheek, shoulders lock
        if (before < BOW.maxDrawTime && drawTime >= BOW.maxDrawTime)
          settle.v = 0.16;
        // held at full draw the wood goes on complaining
        if (drawTime > creakAt) {
          creakAt = drawTime + 1.5 + Math.random();
          sfx.bowCreak();
        }
      }
    } else if (since >= RECOVER) state = "ready";
    if (!nocked && since > FETCH) supply();
    if (nocked && nock < 1) {
      const was = nock;
      nock = Math.min(1, nock + dt / (RECOVER - FETCH));
      if (was < 0.8 && nock >= 0.8) sfx.nock();
    }
    sink = nocked && nock >= 1 ? Math.min(1, sink + dt * 3.5) : 0;

    const drawT = state === "draw" ? clamp01(drawTime / BOW.maxDrawTime) : 0;
    // the first half comes easily, the last hand's breadth is work
    const want = 1 - Math.pow(1 - drawT, 1.55);
    pull += (want - pull) * Math.min(1, dt * (want > pull ? 18 : 10));
    // after the loose the bow arm stays up for a moment
    const up = state === "draw" || (state === "recover" && since < 0.2);
    aim += ((up ? 1 : 0) - aim) * Math.min(1, dt * (up ? 9 : 6.5));
    held =
      state === "draw" ? Math.max(0, drawTime - BOW.maxDrawTime * 0.85) : 0;
    ws.drawT = drawT;
    ws.drawing = state === "draw";
  }

  // ================================================================== pose
  // Full draw: the nock is anchored under the right eye and the arrow points
  // at the crosshair.
  const aimPose = (() => {
    const anchor = new THREE.Vector3(0.118, -0.142, -0.31);
    const nockAt = new THREE.Vector3(0, rest.y, tipTop.z + MAX_PULL);
    const local = rest.clone().sub(nockAt).normalize();
    const dir = new THREE.Vector3(0, 0, -20).sub(anchor).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(local, dir);
    q.premultiply(new THREE.Quaternion().setFromAxisAngle(dir, 0.16));
    const pos = anchor.clone().sub(nockAt.applyQuaternion(q));
    const r = new THREE.Euler().setFromQuaternion(q);
    return { x: pos.x, y: pos.y, z: pos.z, rx: r.x, ry: r.y, rz: r.z };
  })();
  const HIP = { x: -0.28, y: -0.24, z: -0.59, ry: -0.05, rz: 0.35, rx: -0.05 };

  const NEG_Z = new THREE.Vector3(0, 0, -1);
  const v1 = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  const v3 = new THREE.Vector3();
  const nockP = new THREE.Vector3();
  const handP = new THREE.Vector3();
  const axisP = new THREE.Vector3();
  const elbowP = new THREE.Vector3();
  const releaseP = new THREE.Vector3();
  const topV = new THREE.Vector3();
  const botV = new THREE.Vector3();
  const nockV = new THREE.Vector3();
  const qInv = new THREE.Quaternion();
  const qTip = new THREE.Quaternion();
  const eTip = new THREE.Euler();

  /** The tip of a limb when the bow is bent by `f`; the same curve as in the shader. */
  const flexTip = (tip: THREE.Vector3, f: number, out: THREE.Vector3) =>
    out.set(tip.x, tip.y * (1 - TIP_IN * f * f), tip.z + TIP_BACK * f);

  function pose(dt: number, time: number, st: BowPose) {
    const e = smooth(clamp01(aim));

    // ---- limbs and string
    // the limbs slap forward and ring for a moment, the string sings
    const ring =
      since < 1
        ? -0.13 * blow * Math.exp(-since * 9) * Math.cos(since * 82)
        : 0;
    flex.value = pull + ring;
    flexTip(tipTop, flex.value, topV);
    flexTip(tipBot, flex.value, botV);
    // strained to the end the fingers do not hold quite still
    const strain = clamp01(held * 1.2) * (0.35 + 0.65 * clamp01(held / 3.5));
    const shiver =
      strain *
      (Math.sin(time * 47) * 0.4 +
        Math.sin(time * 71 + 1) * 0.35 +
        Math.sin(time * 29) * 0.5);
    const nockZ = nocked
      ? tipTop.z + pull * MAX_PULL + shiver * 0.0011
      : topV.z;
    nockV.set(0, rest.y, nockZ);
    const hum = since < 1.2 ? Math.exp(-since * 6.5) * blow : 0;
    string.shape(
      topV,
      nockV,
      botV,
      hum * 0.02 * Math.sin(since * 190),
      hum * 0.011 * Math.sin(since * 251 + 1),
    );

    // ---- the whole bow in camera space
    let px = HIP.x + (aimPose.x - HIP.x) * e;
    let py = HIP.y + (aimPose.y - HIP.y) * e;
    let pz = HIP.z + (aimPose.z - HIP.z) * e;
    let rx = HIP.rx + (aimPose.rx - HIP.rx) * e;
    let ry = HIP.ry + (aimPose.ry - HIP.ry) * e;
    let rz = HIP.rz + (aimPose.rz - HIP.rz) * e;
    // raised in an arc, not along a line
    const arc = Math.sin(e * Math.PI);
    py -= 0.018 * arc;
    pz += 0.03 * arc;
    rz += 0.05 * arc;

    // it has weight: it trails behind the look and swings past
    const free = 1 - 0.72 * e;
    lagX.step(clamp(-ps.lookDX * 0.0006, -0.06, 0.06), dt);
    lagY.step(clamp(ps.lookDY * 0.00055, -0.045, 0.045), dt);
    px += lagX.x * free;
    py += lagY.x * free;
    ry += lagX.x * 1.25 * free;
    rz -= lagX.x * 1.5 * free;
    rx -= lagY.x * 1.3 * free;

    // steps
    const amp = ps.bobAmp * (1 - 0.6 * e);
    px += Math.sin(ps.bobPhase) * 0.012 * amp;
    py -= Math.cos(2 * ps.bobPhase) * 0.009 * amp;
    rz += Math.sin(ps.bobPhase) * 0.016 * amp;
    rx += Math.cos(2 * ps.bobPhase + 0.6) * 0.012 * amp;

    // breath: slow and full at rest, held while aiming
    const br = 1 - 0.7 * e;
    py += Math.sin(time * 1.35) * 0.0042 * br;
    px += Math.sin(time * 0.67 + 1) * 0.0026 * br;
    rz += Math.sin(time * 0.67 + 0.4) * 0.009 * br;
    rx += Math.sin(time * 1.35 + 0.9) * 0.006 * br;

    // sprint: lower and angle the bow across
    sprint += ((ps.sprinting ? 1 : 0) - sprint) * Math.min(1, dt * 7);
    py -= 0.07 * sprint;
    ry += 0.35 * sprint;
    rx += 0.2 * sprint;

    // the strain of the draw, and the tremble of holding it
    const tired = clamp01(held / 4);
    px += shiver * 0.0013 + Math.sin(time * 4.3) * 0.0026 * tired;
    py +=
      strain * Math.sin(time * 53 + 2) * 0.0009 +
      Math.sin(time * 6.1) * 0.003 * tired;
    rz += shiver * 0.0022;
    pz += settle.step(0, dt);

    // the loose: the hand springs forward and the bow rolls over it
    const j = jolt.step(0, dt);
    pz += j * 0.42;
    rx += j * 0.95;
    ry -= j * 0.25;
    py += j * 0.07;

    // while the next arrow is fetched the bow tips towards the hand that brings it
    const tend =
      o.left() > 0 ? ramp(since, 0.12, 0.3) * (1 - ramp(since, 0.42, 0.85)) : 0;
    rz -= 0.14 * tend;
    ry += 0.13 * tend;
    rx += 0.05 * tend;
    py += 0.02 * tend;
    // a nudge when the nock snaps on
    if (nocked && nock > 0.8 && nock < 1)
      pz += 0.006 * Math.sin((nock - 0.8) * 5 * Math.PI);

    // wall proximity: tuck weapon away
    py -= 0.16 * st.wallTuck;
    rx -= 0.5 * st.wallTuck;
    pz += 0.08 * st.wallTuck;

    // holster / draw animation
    py -= st.lowered * 0.4;
    rx -= st.lowered * 0.9;

    root.position.set(px, py, pz);
    root.rotation.set(rx, ry, rz);
    poseHands(nockZ, e);
  }

  function poseHands(nockZ: number, e: number) {
    const q = root.quaternion;
    axisP.set(0, 1, 0).applyQuaternion(q);

    // left fist round the grip
    handP.copy(gripAt).applyQuaternion(q).add(root.position);
    // elbow under and behind the hand, on the line back to the left shoulder
    elbowP.set(-0.34 + 0.2 * e, -0.56 + 0.22 * e, -0.16 - 0.16 * e);
    placeArm(arms.grip, handP, axisP, elbowP);
    arms.grip.mesh.visible = root.visible;

    // the arrow: nock on the string (in the fingers), shaft across the shelf;
    // on its way there it comes up from the hip, head first, and is laid over
    // the hand before the nock is pressed on
    arrow.visible = nocked;
    let gone: number;
    let come = 1;
    if (nocked) {
      come = 1 - ramp(nock, 0, 0.72);
      const lay = 1 - ramp(nock, 0.25, 0.86);
      v1.set(0, rest.y, nockZ);
      v2.copy(rest).sub(v1).normalize();
      arrow.quaternion.setFromUnitVectors(NEG_Z, v2);
      if (lay > 0) {
        eTip.set(0.62 * lay, 0.2 * lay, 0);
        arrow.quaternion.premultiply(qTip.setFromEuler(eTip));
        v2.copy(NEG_Z).applyQuaternion(arrow.quaternion);
      }
      qInv.copy(q).invert();
      v3.set(0.13, -0.36, 0.06).multiplyScalar(come).applyQuaternion(qInv);
      v1.add(v3);
      v1.x -= 0.02 * lay;
      v1.z += 0.035 * (1 - ramp(nock, 0.72, 0.92));
      arrow.position.copy(v1).addScaledVector(v2, ARROW_LEN - 0.004);
      nockP.copy(v1).applyQuaternion(q).add(root.position);
      releaseP.copy(nockP);
      // right hand: with the arrow, then on the string while it is drawn; at
      // rest it hangs below the view
      gone = Math.min(1 - ramp(aim, 0, 0.55), smooth(sink));
    } else {
      // follow-through: it stays at the cheek a moment, opens backwards, drops
      gone = ramp(since, LET_GO, FETCH);
      const back = ramp(since, 0, 0.09);
      nockP.copy(releaseP);
      nockP.z += 0.035 * back;
      nockP.x += 0.012 * back;
    }
    v1.set(0.1, -0.36, 0.04);
    handP.copy(nockP).addScaledVector(v1, gone);
    // the drawing forearm runs straight back in line with the arrow, so the
    // archer looks along the back of the hand
    const low = nocked ? Math.max(gone, come) : gone;
    elbowP.set(0.12, -0.03 - 0.25 * low, 0.38).add(handP);
    placeArm(arms.draw, handP, axisP, elbowP);
    arms.draw.mesh.visible = root.visible && gone < 0.98;
  }

  return {
    root,
    show(on) {
      root.visible = on;
      arms.grip.mesh.visible = arms.draw.mesh.visible = on;
    },
    update,
    pose,
    cancel,
    supply,
    headAt(out) {
      if (!nocked || !root.visible) return false;
      arrow.localToWorld(out.set(0, 0, 0.09));
      return true;
    },
  };
}

/** Bends the limbs in the vertex shader: `flex` 0 = braced, 1 = full draw. */
function bendLimbs(
  root: THREE.Group,
  obj: THREE.Object3D,
  tipY: number,
  flex: { value: number },
) {
  root.updateMatrixWorld(true);
  const toRoot = root.matrixWorld.clone().invert();
  const LIMB = (tipY - 0.07).toFixed(4);
  const pars = /* glsl */ `#include <common>
    uniform float uFlex;
    uniform mat4 uToBow;
    uniform mat4 uFromBow;
    float limb(float y) { return clamp((abs(y) - 0.07) / ${LIMB}, 0.0, 1.1); }`;
  obj.traverse((c) => {
    const mesh = c as THREE.Mesh;
    if (!mesh.isMesh || Array.isArray(mesh.material)) return;
    const m = toRoot.clone().multiply(mesh.matrixWorld);
    const mat = mesh.material.clone();
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uFlex = flex;
      sh.uniforms.uToBow = { value: m };
      sh.uniforms.uFromBow = { value: m.clone().invert() };
      sh.vertexShader = sh.vertexShader
        .replace("#include <common>", pars)
        .replace(
          "#include <beginnormal_vertex>",
          /* glsl */ `#include <beginnormal_vertex>
          {
            // the light follows the bend
            float y = (uToBow * vec4(position, 1.0)).y;
            float a = ${(2 * TIP_BACK).toFixed(4)} * uFlex * limb(y) / ${LIMB} * sign(y);
            vec3 n = mat3(uToBow) * objectNormal;
            float ca = inversesqrt(1.0 + a * a), sa = a * ca;
            n.yz = vec2(ca * n.y - sa * n.z, sa * n.y + ca * n.z);
            objectNormal = normalize(mat3(uFromBow) * n);
          }`,
        )
        .replace(
          "#include <begin_vertex>",
          /* glsl */ `#include <begin_vertex>
          {
            vec3 b = (uToBow * vec4(transformed, 1.0)).xyz;
            float t = limb(b.y);
            b.z += ${TIP_BACK.toFixed(4)} * uFlex * t * t;
            b.y *= 1.0 - ${TIP_IN.toFixed(4)} * uFlex * uFlex * t;
            transformed = (uFromBow * vec4(b, 1.0)).xyz;
          }`,
        );
    };
    mat.customProgramCacheKey = () => "bow-flex";
    mesh.material = mat;
  });
}
