import * as THREE from "three";
import type { GameContext, System } from "../core/types";
import { PLAYER } from "../core/config";
import { PLAYER_SPAWN } from "../world/layout";
import { cameraKick, playerStatus as st } from "./status";
import { resumeAudio, sfx } from "./audio";
import { impact } from "../world/impact";
import { footing } from "../world/ground/afloat";
import { currentAt } from "../world/ground/current";

const EYE_STAND = 1.65;
const EYE_CROUCH = 1.05;
const MOUSE_BASE = 0.0022;
const STAMINA_DRAIN = 22;
const STAMINA_REGEN = 15;
/** Metres per step: about 2.4 steps a second walking, 3.2 running. */
const STEP_LEN = { walk: 1.35, sprint: 1.9, crouch: 0.95 };
/** Leaning into loose objects: a barrel gives way slowly, a bucket flies. */
const MOVER = { mass: 60, radius: PLAYER.radius, height: 1.5 };
/** Deepest the feet go below a water surface; past this the player floats. */
const MAX_WADE = 1.15;

export async function createPlayer(ctx: GameContext): Promise<System> {
  const cam = ctx.camera;
  cam.rotation.order = "YXZ";
  const dom = ctx.renderer.domElement;

  const heightAt = (x: number, z: number) =>
    ctx.terrain ? ctx.terrain.heightAt(x, z, feetY) : 0;
  const waterAt = (x: number, z: number) =>
    ctx.terrain ? ctx.terrain.waterAt(x, z, feetY) : null;

  /** What the feet rest on: the terrain, or a float line in deep water. */
  const floorAt = (x: number, z: number) =>
    ctx.terrain ? footing(ctx.terrain, x, z, feetY, MAX_WADE) : 0;

  let feetY = Infinity;
  feetY = floorAt(PLAYER_SPAWN.x, PLAYER_SPAWN.z);
  let eye = EYE_STAND;
  const position = new THREE.Vector3(
    PLAYER_SPAWN.x,
    feetY + eye,
    PLAYER_SPAWN.z,
  );
  const vel = new THREE.Vector3();
  let velY = 0;
  let grounded = true;

  let yaw = 0;
  let pitch = 0;
  let rawDX = 0;
  let rawDY = 0;

  st.maxStamina = 100;
  let stamina = st.maxStamina;
  let exhausted = false;
  let sprintCooldown = 0;

  let lastDamage = -100;
  let criedAt = -10;
  let trauma = 0;
  let rollKick = 0;
  let rollKickVel = 0;
  let pitchKick = 0;
  /** Jolt of a blow with the knife: angle and speed per axis. */
  const jolt = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };
  let landOff = 0;
  let landVel = 0;
  let stepCount = 0;
  let strafeRoll = 0;
  let deathT = 0;
  let breathTimer = 0;
  let started = false;
  let now = 0;
  /** What the water does: its speed here, and how much of that has taken hold of the player. */
  const flow = { x: 0, z: 0 };
  const carry = { x: 0, z: 0 };
  let swimming = false;
  /** 0 = firm on the ground, 1 = off the feet. */
  let afloat = 0;
  let wake = 0;

  const forward = new THREE.Vector3(0, 0, -1);
  const tmpP = { x: 0, z: 0 };

  const player = {
    position,
    forward,
    health: PLAYER.maxHealth,
    maxHealth: PLAYER.maxHealth,
    alive: true,
    damage(amount: number, from: THREE.Vector3) {
      if (!player.alive || amount <= 0) return;
      player.health = Math.max(0, player.health - amount);
      lastDamage = now;
      // the small bites of a fire come several times a second
      const small = amount < 5;
      trauma = Math.min(1, trauma + (small ? 0.1 : 0.35) + amount / 60);
      pitchKick += 0.03 + amount * 0.0015;
      // tilt away from the side the attacker is on
      const dx = from.x - position.x;
      const dz = from.z - position.z;
      const side = dx * Math.cos(yaw) - dz * Math.sin(yaw);
      rollKickVel += Math.sign(side || 1) * -(1.2 + amount * 0.04);
      if (!small || now - criedAt > 1.1) {
        criedAt = now;
        sfx.hurt();
      }
      ctx.events.emit("player-damaged", {
        amount,
        health: player.health,
        from: from.clone(),
      });
      if (player.health <= 0) die();
    },
  };
  ctx.player = player;
  ctx.playing = false;
  cam.position.copy(position);

  function die() {
    player.alive = false;
    ctx.playing = false;
    deathT = 0;
    st.sprinting = false;
    keys.clear();
    ctx.events.emit("player-died", {});
    if (document.pointerLockElement) document.exitPointerLock();
  }

  // ---------------------------------------------------------------- input
  const keys = new Set<string>();
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.code === "Space" || e.code === "Tab") {
      if (ctx.playing) e.preventDefault();
    }
    if (e.ctrlKey && ctx.playing && e.code !== "KeyR") e.preventDefault();
    keys.add(e.code);
  };
  const onKeyUp = (e: KeyboardEvent) => keys.delete(e.code);
  const onMouseMove = (e: MouseEvent) => {
    if (!ctx.playing) return;
    const mx = Math.max(-150, Math.min(150, e.movementX));
    const my = Math.max(-150, Math.min(150, e.movementY));
    const k = MOUSE_BASE * st.sensitivity;
    // slow the look while zoomed
    const zoomK = cam.fov < 65 ? cam.fov / 70 : 1;
    yaw -= mx * k * zoomK;
    pitch -= my * k * zoomK;
    pitch = Math.max(-1.52, Math.min(1.52, pitch));
    rawDX += mx;
    rawDY += my;
  };
  const requestLock = () => {
    if (!started || !player.alive || document.pointerLockElement) return;
    resumeAudio();
    try {
      const p = dom.requestPointerLock() as unknown as Promise<void> | void;
      if (p && typeof p.catch === "function") p.catch(() => {});
    } catch {
      /* browser may refuse right after Esc; user clicks again */
    }
  };
  const onClick = (e: MouseEvent) => {
    // dragging the pause-menu sensitivity slider must not grab the mouse
    if ((e.target as Element | null)?.closest?.(".vod-sens")) return;
    requestLock();
  };
  const debug = new URLSearchParams(location.search).has("debug");
  if (debug) {
    // test hook: aim the camera without pointer lock (automated play-tests)
    (window as unknown as { __look: (y: number, p: number) => void }).__look = (
      y: number,
      p: number,
    ) => {
      yaw = y;
      pitch = p;
    };
  }
  const onLockChange = () => {
    const locked = document.pointerLockElement === dom;
    ctx.playing = locked && player.alive;
    if (!locked) keys.clear();
  };
  const onBlur = () => {
    keys.clear();
    // losing focus pauses the game
    if (document.pointerLockElement === dom) document.exitPointerLock();
  };
  // Ctrl (crouch) + W closes the tab: ask first while a game is running
  const onBeforeUnload = (e: BeforeUnloadEvent) => {
    if (ctx.playing && !debug) e.preventDefault();
  };
  const offStart = ctx.events.on("game-start", () => {
    started = true;
  });

  addEventListener("keydown", onKeyDown);
  addEventListener("keyup", onKeyUp);
  addEventListener("mousemove", onMouseMove);
  addEventListener("blur", onBlur);
  addEventListener("beforeunload", onBeforeUnload);
  document.addEventListener("click", onClick);
  document.addEventListener("pointerlockchange", onLockChange);

  // ---------------------------------------------------------------- update
  const k = (c: string) => keys.has(c);

  function update(dt: number, time: number) {
    now = time;
    if (!player.alive) {
      deathUpdate(dt);
      return;
    }
    const playing = ctx.playing;

    // ---- intent
    let fwd = 0;
    let strafe = 0;
    if (playing) {
      if (k("KeyW") || k("ArrowUp")) fwd += 1;
      if (k("KeyS") || k("ArrowDown")) fwd -= 1;
      if (k("KeyD") || k("ArrowRight")) strafe += 1;
      if (k("KeyA") || k("ArrowLeft")) strafe -= 1;
    }
    const il = Math.hypot(fwd, strafe);
    if (il > 1) {
      fwd /= il;
      strafe /= il;
    }
    const wantCrouch =
      playing && (k("KeyC") || k("ControlLeft") || k("ControlRight"));
    const gx = position.x;
    const gz = position.z;
    const ground = heightAt(gx, gz);
    const water = waterAt(gx, gz);
    const depth = water !== null ? Math.max(0, water - ground) : 0;
    const wading = depth > 0.15 && feetY < water! + 0.05;
    const wadeF = wading ? Math.min(1, depth / 0.9) : 0;
    /** How deep the player stands in it, and how well the water can pull. */
    const under = water === null ? 0 : Math.max(0, water - feetY);
    const g01 = Math.max(0, Math.min(1, (under - 0.22) / 0.75));
    const grip = swimming ? 1 : g01 * g01 * (3 - 2 * g01) * 0.85;
    if (under > 0) currentAt(gx, gz, flow);
    else flow.x = flow.z = 0;
    // it takes a moment to be swept along, and feet on the ground stop at once
    const take = Math.min(1, dt * (under > 0.15 ? 1.7 : grounded ? 10 : 0.3));
    carry.x += (flow.x * grip - carry.x) * take;
    carry.z += (flow.z * grip - carry.z) * take;
    afloat += ((swimming ? 1 : 0) - afloat) * Math.min(1, dt * 3);

    // ---- stamina / sprint
    const wantSprint =
      playing &&
      (k("ShiftLeft") || k("ShiftRight")) &&
      fwd > 0.1 &&
      !wantCrouch &&
      !exhausted &&
      stamina > 0;
    if (wantSprint) {
      stamina -= STAMINA_DRAIN * dt;
      sprintCooldown = 0.9;
      if (stamina <= 0) {
        stamina = 0;
        exhausted = true;
      }
    } else {
      sprintCooldown -= dt;
      if (sprintCooldown <= 0)
        stamina = Math.min(
          st.maxStamina,
          stamina + STAMINA_REGEN * dt * (wantCrouch ? 1.3 : 1),
        );
      if (exhausted && stamina > 25) exhausted = false;
    }
    // in deep water the same effort goes into strong strokes
    const strokes = wantSprint && depth >= 0.5;
    const sprinting = wantSprint && !strokes;

    // ---- crouch / eye height
    const eyeTarget = wantCrouch && !swimming ? EYE_CROUCH : EYE_STAND;
    eye += (eyeTarget - eye) * Math.min(1, dt * 10);

    // ---- horizontal velocity
    let maxSpeed = sprinting
      ? PLAYER.sprintSpeed
      : wantCrouch
        ? PLAYER.crouchSpeed
        : PLAYER.walkSpeed;
    maxSpeed *= (1 - 0.5 * wadeF) * (strokes ? 1.45 : 1);
    const sy = Math.sin(yaw);
    const cy = Math.cos(yaw);
    // forward = (-sin, -cos), right = (cos, -sin)
    const tx = (-sy * fwd + cy * strafe) * maxSpeed * (fwd < 0 ? 0.8 : 1);
    const tz = (-cy * fwd - sy * strafe) * maxSpeed * (fwd < 0 ? 0.8 : 1);
    const hasInput = il > 0.01;
    // water gives no hold: slow to get going, and a long glide
    const wet = 1 - 0.78 * Math.min(1, under / 0.9);
    const accel = grounded ? (hasInput ? 22 : 14) * wet : 3;
    let dx = tx - vel.x;
    let dz = tz - vel.z;
    const dl = Math.hypot(dx, dz);
    const stepA = accel * dt;
    if (dl <= stepA || dl < 1e-6) {
      vel.x = tx;
      vel.z = tz;
    } else {
      vel.x += (dx / dl) * stepA;
      vel.z += (dz / dl) * stepA;
    }

    // ---- move + collide
    tmpP.x = position.x + (vel.x + carry.x) * dt;
    tmpP.z = position.z + (vel.z + carry.z) * dt;
    const ox = tmpP.x;
    const oz = tmpP.z;
    if (ctx.physics?.shove(tmpP, feetY, vel.x, vel.z, MOVER)) {
      // wading through clutter is slow
      vel.x *= Math.max(0, 1 - 3 * dt);
      vel.z *= Math.max(0, 1 - 3 * dt);
    }
    if (ctx.crowd.block(tmpP, PLAYER.radius, feetY, 1.4)) {
      // slides off at most as fast as it came
      const step = Math.hypot(tmpP.x - position.x, tmpP.z - position.z);
      const most = Math.max(
        3 * dt,
        Math.hypot(vel.x + carry.x, vel.z + carry.z) * dt,
      );
      if (step > most && step < 0.5) {
        tmpP.x = position.x + ((tmpP.x - position.x) / step) * most;
        tmpP.z = position.z + ((tmpP.z - position.z) / step) * most;
      }
    }
    ctx.collision.resolve(tmpP, PLAYER.radius, feetY);
    if (Math.abs(tmpP.x - ox) > 1e-5 || Math.abs(tmpP.z - oz) > 1e-5) {
      // slide: keep the velocity component along the surface
      dx = (tmpP.x - position.x) / Math.max(dt, 1e-4);
      dz = (tmpP.z - position.z) / Math.max(dt, 1e-4);
      // held by a pier or a stone, the current has no more of you than gets past it
      const cc = carry.x * carry.x + carry.z * carry.z;
      if (cc > 1e-4) {
        const s = Math.max(
          0,
          Math.min(1, ((dx - vel.x) * carry.x + (dz - vel.z) * carry.z) / cc),
        );
        carry.x *= s;
        carry.z *= s;
      }
      vel.x = dx - carry.x;
      vel.z = dz - carry.z;
    }
    position.x = tmpP.x;
    position.z = tmpP.z;
    const speed = Math.hypot(vel.x, vel.z);

    // ---- vertical
    const g2 = floorAt(position.x, position.z);
    const w2 = waterAt(position.x, position.z);
    const bed = heightAt(position.x, position.z);
    const swam = swimming;
    swimming =
      w2 !== null &&
      bed < w2 - MAX_WADE - (swam ? 0 : 0.04) &&
      feetY < w2 - (swam ? 0.2 : 0.7);
    if (swimming) swim(dt, time, w2!, bed, swam, playing && k("Space"));
    else if (swam) velY = Math.min(velY, 0.5);
    if (
      grounded &&
      playing &&
      k("Space") &&
      depth < 0.6 &&
      stamina > 6 &&
      !exhausted
    ) {
      velY = PLAYER.jumpVelocity * (wantCrouch ? 0.85 : 1);
      grounded = false;
      stamina = Math.max(0, stamina - 8);
      sprintCooldown = Math.max(sprintCooldown, 0.6);
      sfx.jump();
    }
    if (swimming) {
      // done: the water carries
    } else if (!grounded) {
      velY -= PLAYER.gravity * dt;
      feetY += velY * dt;
      if (feetY <= g2) {
        const hit = -velY;
        feetY = g2;
        velY = 0;
        grounded = true;
        if (hit > 2.5) {
          landVel -= Math.min(hit, 10) * 0.9;
          sfx.land(Math.min(1, hit / 8));
          const w = waterAt(position.x, position.z);
          if (w !== null)
            impact.splash(
              new THREE.Vector3(position.x, w, position.z),
              0.6 + hit * 0.12,
              1,
            );
          vel.x *= 0.7;
          vel.z *= 0.7;
        }
      }
    } else {
      const diff = feetY - g2;
      if (diff > 0.4) {
        grounded = false; // walked off a ledge
      } else {
        feetY += (g2 - feetY) * Math.min(1, dt * 28);
      }
    }
    position.y = feetY + eye;

    // ---- bob / footsteps
    const stepLen = sprinting
      ? STEP_LEN.sprint
      : wantCrouch
        ? STEP_LEN.crouch
        : STEP_LEN.walk;
    const moving = grounded && speed > 0.35;
    if (moving) st.bobPhase += (Math.PI * speed * dt) / stepLen;
    const ampTarget = moving
      ? Math.min(1, speed / PLAYER.walkSpeed) * (sprinting ? 1.5 : 1)
      : 0;
    st.bobAmp += (ampTarget - st.bobAmp) * Math.min(1, dt * 8);
    const sc = Math.floor(st.bobPhase / Math.PI);
    if (sc !== stepCount) {
      stepCount = sc;
      if (moving) {
        const vol = sprinting ? 1 : wantCrouch ? 0.25 : 0.55;
        if (swimming) {
          // a stroke, not a step
          impact.ring(position.x, position.z, 0.5);
          if (stepCount % 2)
            sfx.splash(strokes ? 0.6 : 0.32, {
              x: position.x,
              y: water!,
              z: position.z,
            });
        } else if (wading) {
          const at = new THREE.Vector3(position.x, water!, position.z);
          impact.splash(at, 0.25 + vol * 0.5, vol * 0.9);
        } else sfx.footstep(vol, sprinting);
      }
    }
    // rings where the water breaks on the body
    if (under > 0.25) {
      const run = Math.hypot(
        vel.x + carry.x - flow.x,
        vel.z + carry.z - flow.z,
      );
      wake += dt * Math.min(2.2, run);
      if (wake > 0.75) {
        wake = 0;
        impact.ring(position.x, position.z, 0.22 + 0.2 * Math.min(1, run / 2));
      }
    }
    // noise level for zombies
    const noiseT = !moving ? 0 : sprinting ? 1 : wantCrouch ? 0.15 : 0.5;
    st.noise += (noiseT - st.noise) * Math.min(1, dt * 6);

    st.stamina = stamina;
    st.sprinting = sprinting;
    st.crouching = wantCrouch;
    st.grounded = grounded;
    st.wading = wading;
    st.speed = speed;
    st.feetY = feetY;

    // ---- health regen
    if (player.health < player.maxHealth && time - lastDamage > 6)
      player.health = Math.min(
        player.maxHealth,
        player.health + PLAYER.regen * dt,
      );

    sfx.vitals(player.health / player.maxHealth);

    // ---- breathing (low stamina / low health)
    const lowS = stamina < 28 || exhausted;
    const lowH = player.health < 30;
    if ((lowS || lowH) && playing) {
      breathTimer -= dt;
      if (breathTimer <= 0) {
        const urgency = Math.max(
          lowS ? 1 - stamina / 28 : 0,
          lowH ? 1 - player.health / 30 : 0,
        );
        sfx.breath(0.5 + urgency * 0.6);
        breathTimer = 1.9 - urgency * 0.8;
      }
    } else breathTimer = Math.min(breathTimer, 0.3);

    // ---- look smoothing for weapon sway
    const f = Math.min(1, dt * 14);
    st.lookDX += (rawDX - st.lookDX) * f;
    st.lookDY += (rawDY - st.lookDY) * f;
    rawDX = rawDY = 0;

    applyCamera(dt, time, strafe, speed, sprinting);
  }

  /** Off the feet: the water bears the body up, slows a fall and lets it bob. */
  function swim(
    dt: number,
    time: number,
    level: number,
    bed: number,
    already: boolean,
    kick: boolean,
  ) {
    if (!already) {
      const hit = grounded ? 0 : -velY;
      if (hit > 1.5) {
        impact.splash(
          new THREE.Vector3(position.x, level, position.z),
          Math.min(1.5, 0.7 + hit * 0.12),
          1,
        );
        landVel -= Math.min(hit, 10) * 0.25;
      }
      velY *= 0.6;
    }
    grounded = true;
    const rest =
      level -
      MAX_WADE +
      Math.sin(time * 1.9) * 0.035 +
      Math.sin(time * 3.1 + 1) * 0.012 +
      (kick ? 0.22 : 0);
    velY += ((rest - feetY) * 30 - velY * 5.5) * dt;
    feetY += velY * dt;
    // the eyes stay above the water
    const lowest = Math.max(bed, level - eye + 0.16);
    if (feetY < lowest) {
      feetY = lowest;
      velY = Math.max(0, velY);
    }
  }

  function applyCamera(
    dt: number,
    time: number,
    strafe: number,
    speed: number,
    sprinting: boolean,
  ) {
    // landing spring
    landVel += (-130 * landOff - 14 * landVel) * dt;
    landOff += landVel * dt;
    landOff = Math.max(-0.35, Math.min(0.2, landOff));
    // damage roll spring
    rollKickVel += (-60 * rollKick - 9 * rollKickVel) * dt;
    rollKick += rollKickVel * dt;
    pitchKick *= Math.max(0, 1 - dt * 7);
    // jolts from the weapon hand: a stiff, well damped spring
    jolt.vx += cameraKick.pitch;
    jolt.vy += cameraKick.yaw;
    jolt.vz += cameraKick.roll;
    cameraKick.pitch = cameraKick.yaw = cameraKick.roll = 0;
    const jn = Math.max(1, Math.ceil(dt / 0.008));
    const jh = dt / jn;
    for (let i = 0; i < jn; i++) {
      jolt.vx += (-190 * jolt.x - 22 * jolt.vx) * jh;
      jolt.vy += (-190 * jolt.y - 22 * jolt.vy) * jh;
      jolt.vz += (-190 * jolt.z - 22 * jolt.vz) * jh;
      jolt.x += jolt.vx * jh;
      jolt.y += jolt.vy * jh;
      jolt.z += jolt.vz * jh;
    }
    trauma = Math.max(0, trauma - dt * 1.5);
    const sh = trauma * trauma;
    const sx = (Math.sin(time * 53) + Math.sin(time * 31.7)) * 0.5 * sh * 0.05;
    const sy2 = Math.sin(time * 47.3 + 1.3) * sh * 0.05;
    const sz = Math.sin(time * 39.1 + 2.1) * sh * 0.06;

    const amp = st.bobAmp;
    const bobScale = sprinting ? 0.055 : st.crouching ? 0.02 : 0.034;
    const bobY = -Math.cos(2 * st.bobPhase) * bobScale * amp * 0.5;
    const bobX = Math.sin(st.bobPhase) * bobScale * amp * 0.7;
    const bobRoll = Math.sin(st.bobPhase) * 0.006 * amp * (sprinting ? 1.6 : 1);
    const breathe = Math.sin(time * 1.3) * 0.0018 * (1 - amp);

    strafeRoll +=
      (-strafe * Math.min(1, speed / 3) * 0.018 - strafeRoll) *
      Math.min(1, dt * 6);

    // the river turns and rocks whoever it carries
    const rock =
      afloat * (Math.sin(time * 1.15) * 0.016 + Math.sin(time * 2.3) * 0.006);

    const cy = Math.cos(yaw);
    const sy = Math.sin(yaw);
    cam.position.set(
      position.x + cy * bobX,
      position.y + bobY + landOff + breathe,
      position.z - sy * bobX,
    );
    cam.rotation.set(
      pitch + sx + pitchKick + jolt.x + landOff * 0.12 + bobY * 0.15,
      yaw + sy2 + jolt.y,
      bobRoll + rock + strafeRoll + sz + rollKick + jolt.z,
    );
    forward.set(0, 0, -1).applyEuler(cam.rotation);
  }

  function deathUpdate(dt: number) {
    deathT += dt;
    const t = Math.min(1, deathT / 1.1);
    const e = 1 - (1 - t) * (1 - t);
    const deadEye = 0.3;
    const eyeNow = eye + (deadEye - eye) * e;
    cam.position.set(position.x, feetY + eyeNow, position.z);
    cam.rotation.set(pitch * (1 - e) - 0.25 * e, yaw, 1.25 * e);
    forward.set(0, 0, -1).applyEuler(cam.rotation);
    vel.set(0, 0, 0);
  }

  return {
    update,
    dispose() {
      removeEventListener("keydown", onKeyDown);
      removeEventListener("keyup", onKeyUp);
      removeEventListener("mousemove", onMouseMove);
      removeEventListener("blur", onBlur);
      removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onClick);
      document.removeEventListener("pointerlockchange", onLockChange);
      offStart();
    },
  };
}
