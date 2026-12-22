import * as THREE from "three";
import type { Damageable, GameContext, System } from "../core/types";
import { BOW } from "../core/config";
import { playerStatus as ps, weaponStatus as ws } from "../player/status";
import { sfx } from "../player/audio";
import { flames, type Flame } from "../world/flames";
import { FIRE, fireHeat } from "../world/village/bonfire";
import { SolidIndex } from "./solids";
import { loadArrowModel } from "./arrow-model";
import { createArrows } from "./arrows";
import { loadArms } from "./arms";
import { createBow, type Shot } from "./bow";
import { createKnife } from "./knife";
import {
  BOW_HALF,
  loadBowModel,
  loadLongModel,
  makeWoodMaterial,
} from "./models";

const BASE_FOV = 70;
const ZOOM_FOV = 55;
/** Standing this close to the fire lights this many arrows. */
const FIRE_REACH = 2.3;
const FIRE_ARROWS = 5;
const SWITCH_DOWN = 0.16;
const SWITCH_UP = 0.22;

type WeaponName = "bow" | "knife";

const smooth = (t: number) => t * t * (3 - 2 * t);
const clamp01 = (t: number) => Math.max(0, Math.min(1, t));

export async function createWeapons(ctx: GameContext): Promise<System> {
  const cam = ctx.camera;
  const solids = new SolidIndex(ctx);
  solids.warm();
  // ------------------------------------------------------------ models
  const [woodMat, arrowModel, knifeGlb, bowGlb, arms] = await Promise.all([
    makeWoodMaterial(ctx),
    loadArrowModel(ctx),
    loadLongModel(ctx, "fish_knife.glb", 0.3, "knife"),
    loadBowModel(ctx, BOW_HALF * 2),
    loadArms(ctx),
  ]);

  const vm = new THREE.Group();
  vm.name = "viewmodel";
  cam.add(vm);

  // ============================================================ BOW
  let quiver = BOW.startArrows;
  /** Arrows left that burn: a rag dipped in the fire of the square. */
  let pitch = 0;
  const bow = createBow(ctx, {
    parent: vm,
    model: bowGlb,
    wood: woodMat,
    arrow: arrowModel,
    arms,
    left: () => quiver,
    shoot,
  });

  // ============================================================ KNIFE view-model
  const knife = createKnife(ctx, { parent: vm, model: knifeGlb, arms, solids });

  // ============================================================ state
  let weapon: WeaponName = "bow";
  let switching: { to: WeaponName; t: number; swapped: boolean } | null = null;
  let switchCd = 0;

  let lmb = false;
  let rmb = false;
  let lmbEdge = false;
  let rmbEdge = false;
  let pickEdge = false;

  let fov = BASE_FOV;
  /** The view opens for a moment as the arrow leaves. */
  let kickFov = 0;
  let wallTuck = 0;
  let wallTuckT = 0;
  let wallFrame = 0;

  const emitArrows = () =>
    ctx.events.emit("arrows-changed", { inQuiver: quiver });
  const emitWeapon = () => ctx.events.emit("weapon-changed", { weapon });

  ctx.events.on("arrows-given", ({ count }) => {
    quiver = Math.min(BOW.maxArrows, quiver + count);
    sfx.pickup();
    emitArrows();
    bow.supply();
  });

  bow.show(true);
  knife.root.visible = false;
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
    // eases the string back; the next draw needs a fresh click
    else if (e.code === "KeyQ") bow.cancel();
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
    bow.cancel();
    switching = { to, t: 0, swapped: false };
    switchCd = 0.25;
    sfx.holster();
  }

  // ============================================================ arrows
  const v1 = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  const v3 = new THREE.Vector3();
  const v4 = new THREE.Vector3();
  const dirV = new THREE.Vector3();
  const NEG_Z = new THREE.Vector3(0, 0, -1);
  let nowT = 0;

  const arrows = createArrows(ctx, solids, arrowModel, () => {
    if (quiver >= BOW.maxArrows) return false;
    quiver++;
    sfx.pickup();
    emitArrows();
    bow.supply();
    return true;
  });

  // ---------------------------------------------------------- pickups
  const lookDir = new THREE.Vector3();
  function updatePickups(dt: number) {
    ws.hint = "";
    if (ctx.playing) {
      const room = quiver < BOW.maxArrows;
      if (arrows.pickups(dt, pickEdge, room))
        ws.hint = room ? "Pick up arrow  [E]" : "Quiver full";
    }
    pickEdge = false;
  }

  // ---------------------------------------------------------- fire arrows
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
    const at = tipFlame?.at ?? v1;
    if (pitch > 0 && weapon === "bow" && bow.headAt(at)) {
      if (!tipFlame || tipFlame.left <= 0)
        tipFlame = flames.light(at, 0.16, 1e6);
    } else if (tipFlame) {
      tipFlame.left = 0;
      tipFlame = null;
    }
  }

  // ============================================================ bow logic
  function shoot({ draw: drawT, power, sway }: Shot) {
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
    arrows.shoot(origin, vel, pitch > 0);
    if (pitch > 0) {
      pitch--;
      sfx.whoosh(0.9);
    }
    quiver--;
    emitArrows();
    kickFov = 0.5 + drawT;
    sfx.twang(drawT * power);
    sfx.whoosh(0.4 + 0.6 * drawT);
  }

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
          bow.show(weapon === "bow");
          knife.root.visible = weapon === "knife";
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
      bow.update(dt, { canAct, draw: lmb, press: lmbEdge, zoom: rmb });
      bow.pose(dt, time, { lowered: switchOffset("bow"), wallTuck });
    } else {
      knife.update(dt, {
        canAct,
        light: lmb || lmbEdge,
        heavy: rmb || rmbEdge,
      });
      ws.drawT = 0;
      ws.drawing = false;
      ws.zoomed = false;
      knife.pose(dt, time, { lowered: switchOffset("knife"), wallTuck });
    }
    lmbEdge = rmbEdge = false;
    if (!ctx.playing) ws.hint = "";

    // FOV: zoom while drawn + RMB, tiny kick when sprinting; the eye narrows on
    // the target as the string comes back
    const target = ws.zoomed
      ? ZOOM_FOV
      : BASE_FOV + (ps.sprinting ? 3 : 0) - 2.5 * ws.drawT * ws.drawT;
    fov += (target - fov) * Math.min(1, dt * 9);
    kickFov = Math.max(0, kickFov - dt * 7);
    const wide = fov + kickFov;
    if (Math.abs(cam.fov - wide) > 0.02) {
      cam.fov = wide;
      cam.updateProjectionMatrix();
    }

    arrows.update(dt, time);
    const ePressed = pickEdge;
    updatePickups(dt);
    updateFire(ePressed);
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
      arrows.dispose();
    },
  };
}
