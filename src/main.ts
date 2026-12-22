import * as THREE from "three";
import { EventBus } from "./core/events";
import { CollisionWorld } from "./core/collision";
import { Crowd } from "./core/crowd";
import { Assets } from "./core/assets";
import { warmUp } from "./core/warmup";
import { createQualityGuard } from "./core/quality-guard";
import { installDebug } from "./core/debug";
import { texturePress } from "./core/texture-press";
import { skipDarkLights } from "./core/shader-tweaks";
import type { GameContext, Quality, System } from "./core/types";
import { PLAY_HALF } from "./features/ground/layout";

import { createTerrain } from "./features/ground/terrain";
import { createWater } from "./features/river/water";
import { createBridge } from "./features/river/bridge";
import { createMill } from "./features/river/mill";
import { createRiverLife } from "./features/river/riverlife";
import { createGrass } from "./features/plants/grass";
import { createVillage } from "./features/village/village";
import {
  createEnvironment,
  type EnvironmentSystem,
} from "./features/sky/environment";
import { createHorror } from "./features/horror/horror";
import { createFlames } from "./features/effects/flames";
import { createImpact } from "./features/effects/impact";
import { createDoors } from "./features/village/doors";
import { createLife } from "./features/animals/life";
import { createPhysics } from "./features/physics/physics";
import { createLivestock } from "./features/animals/livestock";
import { createPoultry } from "./features/animals/poultry";
import { createCows } from "./features/animals/cows";
import { createPlayer } from "./features/player/player";
import { createWeapons } from "./features/weapons/weapons";
import { createZombies } from "./features/zombies/zombies";
import { createVillagers } from "./features/villagers/villagers";
import { createHud } from "./features/hud/hud";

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

boot().catch((err) => {
  console.error(err);
  document.body.insertAdjacentHTML(
    "beforeend",
    `<pre style="position:fixed;inset:20px;color:#f88;background:#000c;padding:16px;z-index:100">${String(err?.stack ?? err)}</pre>`,
  );
});
