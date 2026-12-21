import * as THREE from "three";
import { EventBus } from "./core/events";
import { CollisionWorld } from "./core/collision";
import { Assets } from "./core/assets";
import type { GameContext, Quality, System } from "./core/types";
import { PLAY_HALF } from "./world/layout";

import { createTerrain } from "./world/terrain";
import { createWater } from "./world/water";
import { createGrass } from "./world/grass";
import { createVillage } from "./world/village";
import { createEnvironment, type EnvironmentSystem } from "./env/environment";
import { createCows } from "./animals/cows";
import { createPlayer } from "./player/player";
import { createWeapons } from "./weapons/weapons";
import { createZombies } from "./zombies/zombies";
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
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(
    70,
    innerWidth / innerHeight,
    0.05,
    1200,
  );
  scene.add(camera); // so weapon view-models parented to the camera render

  const ctx = {
    renderer,
    scene,
    camera,
    events: new EventBus(),
    assets: new Assets(renderer),
    collision: new CollisionWorld(PLAY_HALF),
    quality,
    uiRoot,
    damageables: new Set(),
    solidMeshes: [],
    beforeRender: [],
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
      const s = await make();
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
  await load("cows", () => createCows(ctx));
  await load("player", () => createPlayer(ctx));
  await load("weapons", () => createWeapons(ctx));
  await load("zombies", () => createZombies(ctx));
  ctx.events.emit("game-start", {});

  addEventListener("resize", () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
    env?.resize?.(innerWidth, innerHeight);
  });

  if (DEBUG) installDebug(ctx);

  const clock = new THREE.Clock();
  let elapsed = 0;
  renderer.setAnimationLoop(() => {
    const dt = Math.min(clock.getDelta(), 0.05);
    elapsed += dt;
    for (const s of systems) {
      try {
        s.update(dt, elapsed);
      } catch (err) {
        console.error("[update]", err);
      }
    }
    for (const f of ctx.beforeRender) f(dt);
    if (env?.render) env.render(dt);
    else renderer.render(scene, camera);
  });
}

function installDebug(ctx: GameContext) {
  const el = document.createElement("div");
  el.style.cssText =
    "position:fixed;left:8px;bottom:8px;font:12px monospace;color:#fff;background:#0008;padding:4px 6px;z-index:99;pointer-events:none;white-space:pre";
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
