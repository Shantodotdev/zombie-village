import type { GameContext } from "../../core/types";
import { dread } from "../audio/dread";
import {
  ear,
  liveContext,
  mixer,
  recording,
  type Point,
} from "../audio/engine";
import type { SoundName } from "../audio/bank";
import { RIVER_LINE } from "../ground/river-shape";
import { BRIDGE, MILL } from "../ground/layout";
import { placeAt, type Near } from "./riverlife-course";

/**
 * The river's voice. Two loops of unequal length sound from the stretch of water closest to the
 * listener, one a little upstream and one a little downstream, so the river is wide and not a
 * point; a third stands where the water breaks, at the bridge posts or the mill wheel.
 */

interface Stream {
  gain: GainNode;
  air: BiquadFilterNode;
  pan: PannerNode;
}

const SPOTS: { at: Point; gain: number; reach: number }[] = [
  { at: { x: BRIDGE.x, y: 0, z: BRIDGE.z }, gain: 0.42, reach: 26 },
  {
    at: {
      x: MILL.x + Math.sin(MILL.rot) * (MILL.d / 2 + 0.8),
      y: 0,
      z: MILL.z + Math.cos(MILL.rot) * (MILL.d / 2 + 0.8),
    },
    gain: 0.42,
    reach: 24,
  },
];

const EVERY = 0.12;

export function createRiverSound(ctx: GameContext, waterY: number) {
  let ac: BaseAudioContext | null = null;
  let up: Stream | null = null;
  let down: Stream | null = null;
  let breaks: Stream | null = null;
  let spot = 0;
  let timer = 0;
  const p = { x: 0, z: 0 };

  const start = (
    c: BaseAudioContext,
    name: SoundName,
    rate: number,
  ): Stream | null => {
    const buffer = recording(name);
    if (!buffer) return null;
    const src = c.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.playbackRate.value = rate;
    const air = c.createBiquadFilter();
    air.type = "lowpass";
    air.Q.value = 0.3;
    air.frequency.value = 2000;
    const gain = c.createGain();
    gain.gain.value = 0;
    const pan = c.createPanner();
    pan.panningModel = "HRTF";
    pan.rolloffFactor = 0; // the level is set below, by the distance to the shore
    src.connect(air).connect(gain).connect(pan).connect(mixer()!.ambience);
    src.start(0, Math.random() * buffer.duration);
    return { gain, air, pan };
  };

  const set = (
    c: BaseAudioContext,
    s: Stream,
    x: number,
    z: number,
    level: number,
    d: number,
  ) => {
    const t = c.currentTime;
    s.pan.positionX.setTargetAtTime(x, t, 0.12);
    s.pan.positionY.setTargetAtTime(waterY, t, 0.12);
    s.pan.positionZ.setTargetAtTime(z, t, 0.12);
    s.gain.gain.setTargetAtTime(level, t, 0.25);
    s.air.frequency.setTargetAtTime(900 + 9500 * Math.exp(-d / 13), t, 0.25);
  };

  return (dt: number, near: Near): void => {
    timer -= dt;
    if (timer > 0) return;
    timer = EVERY;
    const c = liveContext();
    if (!c || !mixer()) return;
    if (ac !== c) {
      ac = c;
      up = down = breaks = null;
    }
    up ??= start(c, "bed_river1", 0.82);
    down ??= start(c, "bed_river2", 0.7);
    breaks ??= start(c, "bed_river2", 1.12);
    if (!up || !down || !breaks) return;

    // quieter after dark and when danger is close, so that footsteps stand out
    const n = ctx.time?.nightFactor ?? 0;
    const mix = (1 - 0.42 * n) * (1 - 0.45 * dread.level);
    const d = near.shore;
    const fade = Math.max(0, 1 - Math.max(0, d - 22) / 20);
    const level = (fade * fade * (3 - 2 * fade)) / Math.pow(1 + d / 11, 1.2);
    const mid = RIVER_LINE[near.i];
    const apart = Math.min(12, 5 + d * 0.45);
    // on the listener's side of the water
    const side =
      (ear.z - mid.z) * mid.dx - (ear.x - mid.x) * mid.dz > 0 ? 1 : -1;
    const off = side * mid.half * Math.min(0.7, d / 6);
    placeAt(mid.along - apart, off, near.i, p);
    set(c, up, p.x, p.z, 0.6 * level * mix, d);
    placeAt(mid.along + apart, off, near.i, p);
    set(c, down, p.x, p.z, 0.5 * level * mix, d);

    let k = 0;
    let best = Infinity;
    for (let i = 0; i < SPOTS.length; i++) {
      const s = SPOTS[i];
      const q = Math.hypot(s.at.x - ear.x, s.at.z - ear.z) / s.reach;
      if (q < best) {
        best = q;
        k = i;
      }
    }
    const s = SPOTS[k];
    const sd = best * s.reach;
    // it moves from one spot to the other only while silent
    const open = Math.max(0, 1 - best);
    const g = k === spot ? s.gain * open * (1 / (1 + sd / 7)) : 0;
    spot = k;
    set(c, breaks, s.at.x, s.at.z, g * mix, sd);
  };
}
