import * as THREE from "three";
import { EventBus } from "./core/events";
import { CollisionWorld } from "./core/collision";
import { Crowd } from "./core/crowd";
import { Assets } from "./core/assets";
import { warmUp } from "./core/warmup";
import { texturePress } from "./core/texturePress";
import { skipDarkLights } from "./core/shaderTweaks";
import type { GameContext, Quality, System } from "./core/types";
import { PLAY_HALF } from "./world/layout";

import { createTerrain } from "./world/terrain";
import { createWater } from "./world/water";
import { createBridge } from "./world/bridge";
import { createMill } from "./world/mill";
import { createRiverLife } from "./world/riverlife";
import { createGrass } from "./world/grass";
import { createVillage } from "./world/village";
import { createEnvironment, type EnvironmentSystem } from "./env/environment";
import { createHorror } from "./env/horror";
import { createFlames } from "./world/flames";
import { createImpact } from "./world/impact";
import { createDoors } from "./world/village/doors";
import { createLife } from "./world/life";
import { createPhysics } from "./physics/physics";
import { createLivestock } from "./animals/livestock";
import { createPoultry } from "./animals/poultry";
import { createCows } from "./animals/cows";
import { createPlayer } from "./player/player";
import { createWeapons } from "./weapons/weapons";
import { createZombies } from "./zombies/zombies";
import { createVillagers } from "./villagers/villagers";
import { createHud } from "./ui/hud";

const params = new URLSearchParams(location.search);
const DEBUG = params.has("debug");

function pickQuality(): Quality {
  const q = params.get("q") ?? "high";
  if (q === "low")
    return {
      shadowMapSize: 1024,
      grassDensity: 0.4,
      pixelRatio: 1,
      maxZombies: 25,
    };
  if (q === "ultra")
    return {
      shadowMapSize: 4096,
      grassDensity: 1.4,
      pixelRatio: Math.min(devicePixelRatio, 1.5),
      maxZombies: 45,
    };
  return {
    shadowMapSize: 2048,
    grassDensity: 1,
    pixelRatio: Math.min(devicePixelRatio, 1.25),
    maxZombies: 35,
  };
}

async function boot() {
  skipDarkLights();
  const canvas = document.getElementById("game") as HTMLCanvasElement;
  const uiRoot = document.getElementById("ui-root") as HTMLElement;
  const quality = pickQuality();

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    powerPreference: "high-performance",
  });
  renderer.setPixelRatio(quality.pixelRatio);
  renderer.setSize(innerWidth, innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  // reading back every shader's log holds up the start; wanted only when working on them
  renderer.debug.checkShaderErrors = DEBUG;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  // The composer renders several passes per frame; reset once per frame so the
  // debug overlay shows whole-frame totals.
  renderer.info.autoReset = false;

  void texturePress(renderer); // starts building its shader now

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(
    70,
    innerWidth / innerHeight,
    0.05,
    1200,
  );
  scene.add(camera); // so weapon view-models parented to the camera render

  const collision = new CollisionWorld(PLAY_HALF);
  const ctx = {
    renderer,
    scene,
    camera,
    events: new EventBus(),
    assets: new Assets(renderer),
    collision,
    crowd: new Crowd(collision),
    quality,
    uiRoot,
    damageables: new Set(),
    solidMeshes: [],
    beforeRender: [],
    warm: [],
    playing: false,
  } as unknown as GameContext;
  (window as unknown as { __game: GameContext }).__game = ctx;

  const hud = await createHud(ctx);
  const systems: System[] = [hud];

  /** Create a module; a failure is logged and shown, but the game keeps going. */
  async function load<T extends System>(
    name: string,
    make: () => Promise<T>,
  ): Promise<T | null> {
    try {
      const t = performance.now();
      const s = await make();
      if (DEBUG)
        console.info(`[boot] ${name} ${(performance.now() - t).toFixed(0)} ms`);
      systems.push(s);
      return s;
    } catch (err) {
      console.error(`[boot] ${name} failed`, err);
      return null;
    }
  }

  // Order matters: terrain sets ctx.terrain, environment sets ctx.time, player sets ctx.player.
  await load("terrain", () => createTerrain(ctx));
  const env = (await load("environment", () =>
    createEnvironment(ctx),
  )) as EnvironmentSystem | null;
  await Promise.all([
    load("water", () => createWater(ctx)),
    load("grass", () => createGrass(ctx)),
    load("village", () => createVillage(ctx)),
  ]);
  await Promise.all([
    load("bridge", () => createBridge(ctx)),
    load("mill", () => createMill(ctx)),
  ]);
  await load("physics", () => createPhysics(ctx));
  await load("impact", () => createImpact(ctx));
  await load("life", () => createLife(ctx));
  await load("river life", () => createRiverLife(ctx));
  await load("flames", async () => createFlames(ctx));
  const doors = await load("doors", () => createDoors(ctx));
  if (doors) ctx.doors = doors;
  const cows = await load("cows", () => createCows(ctx));
  if (cows) ctx.herd = cows.herd;
  await Promise.all([
    load("livestock", () => createLivestock(ctx)),
    load("poultry", () => createPoultry(ctx)),
  ]);
  await load("player", () => createPlayer(ctx));
  const weapons = await load("weapons", () => createWeapons(ctx));
  await load("zombies", () => createZombies(ctx));
  const villagers = await load("villagers", () => createVillagers(ctx));
  if (villagers) ctx.villagers = villagers;
  await load("horror", () => createHorror(ctx));

  // everything a first sight would cost, paid while the loading screen is still up
  try {
    env?.prepare?.();
    await warmUp(ctx);
    for (const f of ctx.beforeRender) f(0);
    env?.render?.(0);
  } catch (err) {
    console.error("[boot] warm-up failed", err);
  }
  systems.push(ctx.crowd); // after everybody has moved
  ctx.events.emit("game-start", {});

  let width = 0;
  let height = 0;
  const resize = () => {
    width = innerWidth;
    height = innerHeight;
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
    env?.resize?.(w, h);
  };

  if (DEBUG) {
    installDebug(ctx);
    Object.assign(window, { __env: env });
  }

  // The day must not tick behind the start menu or after death.
  // (Debug sessions keep the clock running so scripts can drive it without a click.)
  if (!DEBUG && ctx.time) ctx.time.timeScale = 0;
  ctx.events.on("player-died", () => {
    if (ctx.time) ctx.time.timeScale = 0;
  });

  const guard = createQualityGuard((scale) => env?.setScale?.(scale));

  const timer = new THREE.Timer();
  timer.connect(document);
  let elapsed = 0;
  let everPlayed = false;
  let paused = false;
  let errors = 0;
  const report = (tag: string, err: unknown) => {
    // a fault repeating every frame must not flood the console
    if (errors++ < 20) console.error(tag, err);
  };

  const step = (s: System, dt: number) => {
    try {
      s.update(dt, elapsed);
    } catch (err) {
      report("[update]", err);
    }
  };

  renderer.setAnimationLoop((timestamp) => {
    const began = performance.now();
    // An exception escaping this callback would stop the loop for good.
    try {
      // Compared every frame, not on "resize": the window can change size while
      // the game is still loading, and that event would be missed.
      if (innerWidth !== width || innerHeight !== height) resize();
      timer.update(timestamp);
      const raw = Math.max(0, timer.getDelta());
      let dt = Math.min(raw, 0.05);

      if (ctx.playing && !everPlayed) {
        everPlayed = true;
        if (ctx.time) ctx.time.timeScale = 1;
      }
      const wasPaused = paused;
      paused = everPlayed && !ctx.playing && ctx.player?.alive !== false;

      renderer.info.reset();
      if (paused) {
        // one zero-length tick so a half-drawn bow is let down, not fired on resume
        if (!wasPaused && weapons) step(weapons, 0);
        step(hud, dt);
        dt = 0;
      } else {
        elapsed += dt;
        for (const s of systems) step(s, dt);
      }
      for (const f of ctx.beforeRender) f(dt);
      if (hud.covers) {
        // the last picture stays where it is, under the full map
      } else if (env?.render) env.render(dt);
      else renderer.render(scene, camera);

      if (ctx.playing && !document.hidden)
        guard.frame(raw, (performance.now() - began) / 1000);
      else guard.reset();
    } catch (err) {
      report("[frame]", err);
    }
  });
}

/**
 * Lowers the resolution of the 3D scene in small, unnoticeable steps when the graphics card cannot
 * keep up, and raises it again once there is room. Nothing is reallocated, so a step costs nothing.
 * When the time goes into the game's own work instead, fewer pixels would not help: left alone.
 * A level that proved too slow after a step up is not tried again, so it cannot oscillate.
 */
function createQualityGuard(apply: (scale: number) => void) {
  const FLOOR = 0.8;
  const STEP = 0.05;
  let scale = 1;
  let ceiling = 1;
  let steppedUp = false;
  let time = 0;
  let busy = 0;
  let frames = 0;
  let slow = 0;
  let fast = 0;
  let settle = 3;

  const set = (next: number) => {
    scale = Math.min(ceiling, Math.max(FLOOR, next));
    slow = fast = 0;
    settle = 1;
    apply(scale);
    console.info(`[quality] resolution ${Math.round(scale * 100)}%`);
  };
  const reset = () => {
    time = frames = busy = slow = fast = 0;
    settle = Math.max(settle, 1);
  };

  return {
    reset,
    /** `dt`: seconds since the last frame; `work`: seconds of it spent in scripts. */
    frame(dt: number, work: number) {
      // a long stall (tab switch, debugger, window drag) says nothing about speed
      if (dt > 0.5) return reset();
      time += dt;
      busy += work;
      frames++;
      if (time < 1) return;
      const fps = frames / time;
      const cpuBound = busy / time > 0.7;
      const span = time;
      time = frames = busy = 0;
      if (settle > 0) {
        settle -= span;
        return;
      }
      slow = fps < 50 && !cpuBound ? slow + span : 0;
      fast = fps > 57 ? fast + span : 0;
      if (slow >= 3 && scale > FLOOR + 1e-3) {
        if (steppedUp) ceiling = Math.max(FLOOR, scale - STEP);
        steppedUp = false;
        set(scale - STEP);
      } else if (fast >= 15 && scale < ceiling - 1e-3) {
        steppedUp = true;
        set(scale + STEP);
      }
    },
  };
}

function installDebug(ctx: GameContext) {
  const el = document.createElement("div");
  el.style.cssText =
    "position:fixed;left:8px;top:8px;font:12px monospace;color:#fff;background:#0008;padding:4px 6px;z-index:99;pointer-events:none;white-space:pre";
  document.body.appendChild(el);
  let frames = 0;
  let last = performance.now();
  const tick = () => {
    frames++;
    const now = performance.now();
    if (now - last > 500) {
      const info = ctx.renderer.info;
      const t = ctx.time;
      el.textContent =
        `${Math.round((frames * 1000) / (now - last))} fps  calls ${info.render.calls}  tris ${(info.render.triangles / 1e6).toFixed(2)}M\n` +
        (t
          ? `${t.phase} ${t.phaseTime.toFixed(0)}/${t.phaseLength}s night ${t.nightFactor.toFixed(2)} x${t.timeScale}`
          : "");
      frames = 0;
      last = now;
    }
    requestAnimationFrame(tick);
  };
  tick();
  addEventListener("keydown", (e) => {
    const t = ctx.time;
    if (!t) return;
    if (e.code === "F1") t.skipTo("day");
    if (e.code === "F2") t.skipTo("dusk");
    if (e.code === "F3") t.skipTo("night");
    if (e.code === "F4") t.skipTo("dawn");
    if (e.code === "F6") t.timeScale = t.timeScale === 1 ? 10 : 1;
  });
}

boot().catch((err) => {
  console.error(err);
  document.body.insertAdjacentHTML(
    "beforeend",
    `<pre style="position:fixed;inset:20px;color:#f88;background:#000c;padding:16px;z-index:100">${String(err?.stack ?? err)}</pre>`,
  );
});
