import * as THREE from "three";
import type { GameContext, System } from "../../core/types";
import { dread, shudder } from "../audio/dread";
import * as sound from "../audio/night-sounds";
import { unrest } from "../village/unrest";
import { createCrows } from "./crows";
import { callFog, fogBank, liftFog, updateFog } from "./fog-bank";
import { createShades } from "./shades";
import { calmStorm, strikeFar } from "../sky/storm";
import { createWatcher } from "./watcher";

/**
 * Makes the night worse as it goes on. `ctx.time.horror` (0..1) sets the pace: first only the
 * crickets stop, after midnight there are voices and lamps that fail, and towards the end the moon
 * is red, far lightning shows what stands in the fields, and things happen that nobody did.
 * Light and fog live in environment.ts, the lamps in unrest.ts; this decides what happens when.
 */

const between = (a: number, b: number) => a + Math.random() * (b - a);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** Lines at the turns of the night, by the share of it that has passed; each night takes the next. */
const TURNS: { at: number; bell?: boolean; lines: [string, string][] }[] = [
  {
    at: 0.27,
    lines: [
      ["The crickets have stopped", "Something out there has scared them."],
      ["It is too quiet", "Even the owls are gone."],
    ],
  },
  {
    at: 0.5,
    bell: true,
    lines: [
      ["Midnight", "The bell is ringing. Nobody is near it."],
      ["Midnight", "The bell again. The rope is not moving."],
    ],
  },
  {
    at: 0.71,
    lines: [
      ["The moon has turned red", "This is the worst of the night. Hold on."],
      ["Red moon", "They are not afraid of anything now."],
    ],
  },
];

/** Said when the first fog of a night rolls in. */
const FOGGY: [string, string][] = [
  ["Fog is rolling in", "Something is standing in it."],
  ["The fog is back", "So are they. Do not go and look."],
];

interface Event {
  name: string;
  /** Not before the night is this bad. */
  from: number;
  weight: number;
  /** Returns false if it cannot happen here and now. */
  run: (h: number) => boolean | void;
}

export async function createHorror(ctx: GameContext): Promise<System> {
  const crows = createCrows(ctx);
  const watcher = createWatcher(ctx);
  const shades = await createShades(ctx);
  const _at = new THREE.Vector3();

  /* ------------------------------------------------------------- sounds */

  const doorNear = (min: number, max: number, empty: boolean) => {
    const p = ctx.player.position;
    let best = null;
    let score = Infinity;
    for (const d of ctx.doors?.list ?? []) {
      if (d.broken || d.damage > 0) continue;
      const far = Math.hypot(d.step.x - p.x, d.step.z - p.z);
      if (far < min || far > max) continue;
      if (
        empty &&
        ctx.villagers?.people.some(
          (v) => v.who.home === d.house && v.state !== "dead",
        )
      )
        continue;
      const s = far * (0.6 + Math.random());
      if (s < score) [best, score] = [d, s];
    }
    return best;
  };

  const voices: Event[] = [
    { name: "scream", from: 0.3, weight: 1.2, run: (h) => sound.farScream(h) },
    { name: "woman", from: 0.42, weight: 0.8, run: () => sound.farWoman() },
    { name: "whisper", from: 0.5, weight: 1.3, run: (h) => sound.whisper(h) },
    {
      name: "creak",
      from: 0.15,
      weight: 1.2,
      run: () => {
        const d = doorNear(6, 60, false);
        if (!d) return false;
        sound.creak(
          d.spec.sill,
          Math.hypot(
            d.step.x - ctx.player.position.x,
            d.step.z - ctx.player.position.z,
          ),
        );
      },
    },
    {
      name: "breath",
      from: 0.62,
      weight: 0.45,
      run: () => sound.breathBehind(),
    },
  ];

  /* ------------------------------------------------------------- scares */

  let dipT = Infinity;
  const scares: Event[] = [
    {
      name: "lamps",
      from: 0.35,
      weight: 1,
      run: () => {
        dipT = 0;
        shudder(0.5);
      },
    },
    {
      name: "crows",
      from: 0.3,
      weight: 1,
      run: () => {
        const p = ctx.player.position;
        const f = ctx.player.forward;
        const look = Math.atan2(f.x, f.z);
        for (let k = 0; k < 10; k++) {
          const a = look + between(-0.6, 0.6);
          const d = between(8, 13);
          _at.set(p.x + Math.sin(a) * d, 0, p.z + Math.cos(a) * d);
          if (!ctx.collision.isFree(_at.x, _at.z, 2.5)) continue;
          if (ctx.terrain.waterAt(_at.x, _at.z) !== null) continue;
          _at.y = ctx.terrain.heightAt(_at.x, _at.z);
          crows.burst(_at);
          sound.crowsUp(_at);
          return true;
        }
        return false;
      },
    },
    {
      name: "watcher",
      from: 0.45,
      weight: 1.5,
      run: () => watcher.appear(),
    },
    {
      name: "slam",
      from: 0.4,
      weight: 1.1,
      run: () => {
        const d = doorNear(7, 45, true);
        if (!d) return false;
        const at = d.spec.sill;
        if (!d.haunt(() => sound.slamSound(at))) return false;
        sound.creak(at, 6);
      },
    },
    {
      name: "knocks",
      from: 0.4,
      weight: 0.7,
      run: () => {
        const d = doorNear(6, 40, false);
        if (!d) return false;
        sound.knocks(d.spec.sill);
      },
    },
  ];

  let lastVoice = "";
  let lastScare = "";
  /** One of the list that may happen now, not the same as last time. */
  function pick(list: Event[], last: string, h: number): string {
    let total = 0;
    for (const e of list) if (h >= e.from && e.name !== last) total += e.weight;
    let r = Math.random() * total;
    for (const e of list) {
      if (h < e.from || e.name === last) continue;
      r -= e.weight;
      if (r <= 0) return e.run(h) === false ? "" : e.name;
    }
    return "";
  }

  /* ------------------------------------------------------------- course */

  let voiceIn = 12;
  let scareIn = 40;
  let boltIn = 20;
  let lastU = 0;
  let calm = true;
  let ready = false;
  /** The fog has come in tonight. */
  let foggy = false;

  function reset(): void {
    calm = true;
    unrest.level = unrest.dip = 0;
    unrest.night = ctx.time?.nightNumber ?? 0;
    dipT = Infinity;
    voiceIn = 12;
    scareIn = between(25, 60);
    boltIn = between(6, 20);
    lastVoice = lastScare = "";
    crows.clear();
    watcher.clear();
    shades.clear();
    liftFog();
    foggy = false;
    calmStorm();
  }

  function turn(i: number): void {
    const t = TURNS[i]!;
    const lines = t.lines;
    const [title, text] =
      lines[(Math.max(1, ctx.time.nightNumber) - 1) % lines.length]!;
    ctx.events.emit("notice", { title, text, tone: "info" });
    if (t.bell) {
      sound.midnightBell(6);
      dipT = 0;
    }
    shudder(0.4 + 0.12 * i);
  }

  const off = ctx.events.on("game-restart", () => {
    reset();
    lastU = 0;
  });

  if (new URLSearchParams(location.search).has("debug"))
    Object.assign(window, {
      __horror: {
        run: (name: string) =>
          [...voices, ...scares].find((e) => e.name === name)?.run(1),
        bolt: (p = 1) => bolt(p),
        turn,
        crows,
        watcher,
        shades,
        fog: callFog,
      },
    });

  function bolt(power: number): void {
    strikeFar(power);
    sound.thunder(0.35 + 0.4 * power, between(2.5, 6));
  }

  return {
    update(dt: number) {
      const t = ctx.time;
      if (!t || dt <= 0) return;
      if (!ready) ready = sound.readyNightSounds();
      crows.update(dt);
      if (watcher.update(dt)) shudder(0.6);

      if (t.phase !== "night" || ctx.player?.alive === false) {
        // the lamps steady as the sky pales
        if (!calm) reset();
        unrest.level = t.horror * 0.6;
        lastU = 0;
        updateFog(dt, -1);
        shades.update(dt, 0, fogBank.thick, true);
        return;
      }
      calm = false;
      unrest.night = t.nightNumber;
      const h = t.horror;
      unrest.level = h;

      // the turns of the night; when the clock was moved, none are made up for
      const u = t.phaseTime / t.phaseLength;
      if (u - lastU < 0.05)
        for (let i = 0; i < TURNS.length; i++)
          if (lastU < TURNS[i]!.at && u >= TURNS[i]!.at) turn(i);
      lastU = u;

      // all lamps sink together, wait, and come back
      if (dipT < 6) {
        dipT += dt;
        const down = THREE.MathUtils.smoothstep(dipT, 0, 0.5);
        const back = THREE.MathUtils.smoothstep(dipT, 2.2, 3.6);
        unrest.dip = down * (1 - back);
      } else unrest.dip = 0;

      // in the middle of a fight nobody would notice, and it would not be fair
      const busy = dread.level > 0.72;
      if (updateFog(dt, u) && !foggy) {
        foggy = true;
        const [title, text] = FOGGY[(t.nightNumber - 1) % FOGGY.length]!;
        ctx.events.emit("notice", { title, text, tone: "info" });
      }
      // the figures keep coming through a fight, or there would be none late in the night
      shades.update(dt, h, fogBank.thick, false);
      voiceIn -= dt;
      if (voiceIn <= 0) {
        voiceIn = mix(34, 11, h) * between(0.6, 1.5);
        if (!busy) lastVoice = pick(voices, lastVoice, h) || lastVoice;
      }
      scareIn -= dt;
      if (scareIn <= 0) {
        if (busy) scareIn = 8;
        else {
          const done = pick(scares, lastScare, h);
          if (done) lastScare = done;
          scareIn = done ? mix(120, 48, h) * between(0.7, 1.4) : 5;
        }
      }
      if (h > 0.62) {
        boltIn -= dt;
        if (boltIn <= 0) {
          boltIn = mix(52, 20, (h - 0.62) / 0.38) * between(0.6, 1.5);
          bolt(between(0.55, 1));
        }
      }
    },
    dispose() {
      off();
      reset();
      crows.dispose();
      watcher.dispose();
      shades.dispose();
    },
  };
}
