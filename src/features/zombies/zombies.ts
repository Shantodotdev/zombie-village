import * as THREE from "three";
import { keepStill, type Still } from "../../core/still";
import type { GameContext, System } from "../../core/types";
import type { ZombieKind } from "../../core/config";
import { PLAY_HALF, ZOMBIE_SPAWN_RING } from "../ground/layout";
import { playerStatus } from "../player/status";
import { loadModelSet, type ModelSet } from "./models";
import { ZombieFx } from "./fx";
import { Remains } from "./remains";
import {
  burningMaterial,
  fleshMaterial,
  newBurn,
  stillMaterial,
} from "./flesh";
import { ZombieAudio } from "./audio";
import { Zombie, type Shared } from "./zombie";
import { NavField } from "./navfield";
import type { Prey } from "./prey";
import { TUNE } from "./tuning";

interface Spawn {
  kind: ZombieKind;
  /** The home it heads for, if any. */
  home: Prey | null;
  cx: number;
  cz: number;
  at: number;
}

const _proj = new THREE.Matrix4();
const _inv = new THREE.Matrix4();
const _frustum = new THREE.Frustum();
const _f = new THREE.Vector3();

export async function createZombies(ctx: GameContext): Promise<System> {
  let models: ModelSet;
  try {
    models = await loadModelSet(ctx);
  } catch (err) {
    console.error("[zombies] model loading failed, zombies disabled", err);
    return { update() {} };
  }
  console.info(
    `[zombies] using ${models.origin} characters (${models.templates.length} skins)`,
  );

  const fx = new ZombieFx(ctx);
  const remains = new Remains(ctx, fx);
  const audio = new ZombieAudio(ctx.camera);
  const active: Zombie[] = [];
  const pools: Zombie[][] = models.templates.map(() => []);
  /** Those that walk upright, and the possessed by the way they are bent. */
  const plain = models.templates.filter((t) => !t.bent);
  const twisted = {
    spider: models.templates.filter((t) => t.bent === "spider"),
    bridge: models.templates.filter((t) => t.bent === "bridge"),
  };
  const queue: Spawn[] = [];
  const stills = new WeakMap<Zombie, Still>();
  const DEBUG = new URLSearchParams(location.search).has("debug");

  const sh: Shared = {
    ctx,
    fx,
    remains,
    audio,
    nav: new NavField(ctx.collision),
    zombies: active,
    now: 0,
    noiseRadius: TUNE.noiseBase,
    sightRange: TUNE.sightRange,
    playerCrouching: false,
    lastScream: -10,
    frame: 0,
    layable: 0,
    los(ax, az, bx, bz) {
      const dx = bx - ax;
      const dz = bz - az;
      const len = Math.hypot(dx, dz);
      const steps = Math.min(36, Math.ceil(len / 0.9));
      for (let i = 1; i < steps; i++) {
        const t = i / steps;
        if (!ctx.collision.isFree(ax + dx * t, az + dz * t, 0.05)) return false;
      }
      return true;
    },
    alertNear(x, z, r, from) {
      const r2 = r * r;
      for (const o of active) {
        if (o === from || !o.alive) continue;
        const dx = o.root.position.x - x;
        const dz = o.root.position.z - z;
        if (dx * dx + dz * dz < r2) o.hearAlert();
      }
    },
    pickGoal(out) {
      for (let k = 0; k < 6; k++) {
        let x: number;
        let z: number;
        if (Math.random() < 0.7) {
          const a = Math.random() * Math.PI * 2;
          const r = Math.sqrt(Math.random()) * 38;
          x = Math.cos(a) * r;
          z = Math.sin(a) * r;
        } else {
          const P = ctx.player.position;
          x = P.x + (Math.random() - 0.5) * 50;
          z = P.z + (Math.random() - 0.5) * 50;
        }
        x = Math.max(-PLAY_HALF + 5, Math.min(PLAY_HALF - 5, x));
        z = Math.max(-PLAY_HALF + 5, Math.min(PLAY_HALF - 5, z));
        out.x = x;
        out.z = z;
        if (ctx.collision.isFree(x, z, 0.5)) return;
      }
    },
  };

  /* ---------------------------------------------------------- spawning */

  function spawn(
    kind: ZombieKind,
    x: number,
    z: number,
    debug = false,
  ): Zombie | null {
    try {
      const over = Math.random() < TUNE.bent.bridge;
      const own = twisted[over ? "bridge" : "spider"];
      const from = kind === "crawler" && own.length ? own : plain;
      const ti = models.templates.indexOf(
        from[Math.floor(Math.random() * from.length)]!,
      );
      let zb = pools[ti]!.pop();
      if (!zb) zb = new Zombie(models.templates[ti]!, sh);
      zb.init(kind, x, z, debug);
      let still = stills.get(zb);
      if (!still) stills.set(zb, (still = keepStill(zb.root)));
      still.touch();
      active.push(zb);
      return zb;
    } catch (err) {
      console.error("[zombies] spawn failed", err);
      return null;
    }
  }

  function alive(): number {
    let n = 0;
    for (const z of active) if (z.alive) n++;
    return n;
  }

  function pickSpawnCenter(nightNo: number): { x: number; z: number } {
    const R = ZOMBIE_SPAWN_RING.r;
    const N = ZOMBIE_SPAWN_RING.count;
    const P = ctx.player.position;
    const fl = Math.hypot(ctx.player.forward.x, ctx.player.forward.z) || 1;
    const fx2 = ctx.player.forward.x / fl;
    const fz2 = ctx.player.forward.z / fl;
    const off = ((nightNo * 0.37) % 1) * ((Math.PI * 2) / N);
    let total = 0;
    const cand: { x: number; z: number; w: number }[] = [];
    let far = { x: R, z: 0, d: -1 };
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2 + off;
      const x = Math.cos(a) * R;
      const z = Math.sin(a) * R;
      const dx = x - P.x;
      const dz = z - P.z;
      const d = Math.hypot(dx, dz);
      if (d > far.d) far = { x, z, d };
      if (d < TUNE.spawnMinPlayerDist) continue;
      const inView = d < 150 && (dx * fx2 + dz * fz2) / d > 0.35;
      const w = inView ? 0.05 : 1;
      total += w;
      cand.push({ x, z, w });
    }
    if (!cand.length) return far;
    let r = Math.random() * total;
    for (const c of cand) {
      r -= c.w;
      if (r <= 0) return c;
    }
    return cand[cand.length - 1]!;
  }

  /* -------------------------------------------------------------- waves */

  let nightNo = 0;
  let waveIdx = 0;
  let nextWaveAt = Infinity;
  /** Homes under siege by the current waves. */
  const homes: (Prey | null)[] = [];

  function startWave(): void {
    const n = Math.max(1, nightNo);
    const w = waveIdx;
    const count = Math.min(
      TUNE.waveCountMax,
      Math.round(
        TUNE.waveCountBase +
          TUNE.waveCountPerNight * n +
          TUNE.waveCountPerWave * w +
          0.3 * n * w,
      ),
    );
    const runnerP =
      w >= TUNE.runnerFromWave ? Math.min(0.45, 0.12 + 0.06 * n + 0.05 * w) : 0;
    const crawlerP =
      w >= 2 || n >= 2 ? Math.min(0.3, 0.08 + 0.04 * n + 0.03 * w) : 0;
    const raidP = Math.min(
      TUNE.raidShare.max,
      TUNE.raidShare.base + TUNE.raidShare.perWave * (w + n - 1),
    );
    // two waves in a row fall on the same home, later in the game on two or three at once:
    // the player has to be able to get there
    const sieges = Math.min(3, 1 + Math.floor((w + 3 * (n - 1)) / 4));
    if (w % 2 === 0) homes.length = 0;
    for (let i = 0; i < sieges; i++)
      if (!homes[i]?.valid) homes[i] = ctx.villagers?.raidTarget() ?? null;
    let center = pickSpawnCenter(n);
    let g = 0;
    for (let i = 0; i < count; i++) {
      if (i > 0 && i % TUNE.groupSize === 0) {
        center = pickSpawnCenter(n);
        g++;
      }
      const r = Math.random();
      const kind: ZombieKind =
        r < runnerP ? "runner" : r < runnerP + crawlerP ? "crawler" : "walker";
      queue.push({
        kind,
        home:
          kind !== "crawler" && Math.random() < raidP
            ? homes[Math.floor(Math.random() * homes.length)]!
            : null,
        cx: center.x,
        cz: center.z,
        at:
          sh.now +
          g * 2.5 +
          (i % TUNE.groupSize) * (0.35 + Math.random() * 0.5),
      });
    }
    ctx.events.emit("wave-started", { wave: w + 1, count });
    waveIdx++;
    const interval = Math.max(
      TUNE.waveIntervalMin,
      TUNE.waveIntervalBase - TUNE.waveIntervalPerNight * (n - 1),
    );
    nextWaveAt =
      sh.now + interval * (1 - TUNE.lateWaves * (ctx.time?.horror ?? 0));
  }

  function processQueue(): void {
    if (!queue.length) return;
    let cap = ctx.quality.maxZombies - alive();
    let spawned = 0;
    for (let i = queue.length - 1; i >= 0 && cap > 0 && spawned < 2; i--) {
      const s = queue[i]!;
      if (s.at > sh.now) continue;
      let x = s.cx;
      let z = s.cz;
      for (let k = 0; k < 8; k++) {
        const a = Math.random() * Math.PI * 2;
        const r = Math.sqrt(Math.random()) * 5;
        x = s.cx + Math.cos(a) * r;
        z = s.cz + Math.sin(a) * r;
        if (ctx.collision.isFree(x, z, 0.5)) break;
      }
      const zb = spawn(s.kind, x, z);
      if (s.home?.valid) zb?.hunt(s.home);
      queue[i] = queue[queue.length - 1]!;
      queue.pop();
      cap--;
      spawned++;
    }
  }

  function clearAll(keepDebug: boolean): void {
    for (const z of active) if (!keepDebug || !z.debug) z.release();
    queue.length = 0;
  }

  let lastPhase = ctx.time?.phase ?? "day";
  function onPhase(phase: string): void {
    if (phase === "night") {
      nightNo = ctx.time?.nightNumber ?? nightNo + 1;
      waveIdx = 0;
      nextWaveAt = sh.now + TUNE.waveFirstDelay;
    } else {
      nextWaveAt = Infinity;
      queue.length = 0;
    }
    if (phase === "dawn") {
      for (const z of active) {
        if (z.alive && !z.debug)
          z.startDawn(
            TUNE.dawnBurnMin +
              Math.random() * (TUNE.dawnBurnMax - TUNE.dawnBurnMin),
          );
      }
    } else if (phase === "day") {
      // the living are gone by now; the fallen burn in their own time
      for (const z of active) if (!z.debug && z.alive) z.release();
      fx.dryUp();
    }
  }
  if (lastPhase === "night") onPhase("night");

  const offRestart = ctx.events.on("game-restart", () => {
    clearAll(false);
    remains.clear();
    fx.clearAll();
    lastPhase = ctx.time?.phase ?? "day";
    onPhase(lastPhase);
  });
  let lastQuiver = -1;
  let shotNoiseUntil = 0;
  const offArrows = ctx.events.on("arrows-changed", ({ inQuiver }) => {
    if (lastQuiver >= 0 && inQuiver < lastQuiver) shotNoiseUntil = sh.now + 2.5;
    lastQuiver = inQuiver;
  });

  /* -------------------------------------------------------------- debug */

  const onKey = (e: KeyboardEvent) => {
    const kind: ZombieKind | null =
      e.code === "F7"
        ? "walker"
        : e.code === "F8"
          ? "runner"
          : e.code === "F9"
            ? "crawler"
            : null;
    if (!kind) return;
    e.preventDefault();
    const P = ctx.player.position;
    const fl = Math.hypot(ctx.player.forward.x, ctx.player.forward.z) || 1;
    const x = P.x + (ctx.player.forward.x / fl) * 15;
    const z = P.z + (ctx.player.forward.z / fl) * 15;
    spawn(kind, x, z, true);
  };
  if (DEBUG) addEventListener("keydown", onKey);

  /* ------------------------------------------------- warm up (shaders) */

  try {
    const tmp: Zombie[] = [];
    for (let i = 0; i < models.templates.length; i++) {
      const zb = new Zombie(models.templates[i]!, sh);
      zb.init(models.templates[i]!.bent ? "crawler" : "walker", 0, -900, true);
      tmp.push(zb);
    }
    for (let i = 0; i < tmp.length; i++) {
      tmp[i]!.release();
      pools[i]!.push(tmp[i]!);
      ctx.warm.push(tmp[i]!.root); // drawn once behind the loading screen
    }
    // a body at rest, and one that burns: the same, but not skinned
    const sample = (o: THREE.Object3D) => {
      const m = o as THREE.SkinnedMesh;
      if (!m.isSkinnedMesh) return;
      const still = stillMaterial(
        m.name === "wound" ? fleshMaterial() : (m.material as THREE.Material),
      );
      for (const mat of [still, burningMaterial(still, newBurn())]) {
        const w = new THREE.Mesh(m.geometry, mat);
        w.castShadow = w.receiveShadow = true;
        ctx.warm.push(w);
      }
      // and one that burns while it still walks
      const b = new THREE.SkinnedMesh(
        m.geometry,
        burningMaterial(
          m.name === "wound" ? fleshMaterial() : (m.material as THREE.Material),
          newBurn(),
        ),
      );
      b.bind(m.skeleton, m.bindMatrix);
      b.castShadow = b.receiveShadow = true;
      if (m.morphTargetInfluences)
        b.morphTargetInfluences = [...m.morphTargetInfluences];
      ctx.warm.push(b);
    };
    tmp[0]!.root.traverse(sample);
    tmp.find((z) => z.tpl.bent)?.root.traverse(sample);
    active.length = 0;
  } catch (err) {
    console.warn("[zombies] warm-up skipped", err);
    for (const z of active) z.release();
    active.length = 0;
  }

  ctx.nav = sh.nav;
  ctx.gore = { fx, remains };

  // rasterise the walk grid and first flow field now, not mid-game
  if (ctx.player) {
    const P = ctx.player.position;
    sh.nav.update(0, P.x, P.z);
  }

  /* ------------------------------------------------------------- update */

  const frustumOf = () => {
    ctx.camera.updateMatrixWorld();
    _inv.copy(ctx.camera.matrixWorld).invert();
    _proj.multiplyMatrices(ctx.camera.projectionMatrix, _inv);
    _frustum.setFromProjectionMatrix(_proj);
  };

  function update(dt: number, time: number): void {
    sh.now = time;
    sh.frame++;
    if (!ctx.player) return;

    // phase transitions
    const phase = ctx.time?.phase ?? "day";
    if (phase !== lastPhase) {
      lastPhase = phase;
      onPhase(phase);
    }

    // senses
    const crouch = playerStatus.crouching;
    sh.playerCrouching = crouch;
    sh.sightRange =
      TUNE.sightRange *
      (crouch ? TUNE.sightCrouchMul : 1) *
      (0.75 + 0.25 * (ctx.time?.nightFactor ?? 1));
    sh.noiseRadius = TUNE.noiseBase + playerStatus.noise * TUNE.noiseScale;
    if (time < shotNoiseUntil)
      sh.noiseRadius = Math.max(sh.noiseRadius, TUNE.arrowShotNoise);

    // waves
    if (phase === "night" && time >= nextWaveAt) startWave();
    if (phase === "night") processQueue();

    if (active.length || ctx.villagers?.escorting) {
      const P = ctx.player.position;
      sh.nav.update(time, P.x, P.z);
    }

    // zombies
    frustumOf();
    const cx = ctx.camera.position.x;
    const cz = ctx.camera.position.z;
    sh.layable = 1;
    for (let i = 0; i < active.length; i++) {
      const z = active[i]!;
      const p = z.root.position;
      const d = Math.hypot(p.x - cx, p.z - cz);
      z.distToCam = d;
      if (z.chasing) audio.sense(d);
      let interval = 1;
      for (const [lim, iv] of TUNE.lod) {
        if (d < lim) {
          interval = iv;
          break;
        }
      }
      if (interval < 3 && d > 20 && !z.inFrustum(_frustum)) interval = 3;
      if (z.tumbling) interval = 1;
      z.accDt += dt;
      if ((sh.frame + z.id) % interval === 0) {
        const step = Math.min(z.accDt, 0.25);
        const still = stills.get(z);
        z.accDt = 0;
        still?.touch();
        z.update(step);
        if (z.active && d < 50) {
          z.syncBones();
          still?.settle();
        }
      }
      if (z.active) z.setShadows(d < (z.isCorpse ? 20 : TUNE.shadowDist));
    }
    remains.update(
      dt,
      phase === "day" || (phase === "dawn" && ctx.time.phaseTime > 4),
      ctx.camera.position,
    );

    // return released zombies to the pool
    for (let i = active.length - 1; i >= 0; i--) {
      const z = active[i]!;
      if (!z.active) {
        active[i] = active[active.length - 1]!;
        active.pop();
        pools[models.templates.indexOf(z.tpl)]!.push(z);
      }
    }

    fx.update(dt);
    audio.update();
    _f.set(0, 0, 0);
  }

  return {
    update,
    dispose() {
      offRestart();
      offArrows();
      if (DEBUG) removeEventListener("keydown", onKey);
      for (const z of active) z.release();
      for (const p of pools) for (const z of p) z.dispose();
      remains.clear();
      fx.dispose();
      audio.dispose();
    },
  };
}
