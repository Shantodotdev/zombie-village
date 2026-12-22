import { ear, liveContext, mixer, pinkNoise, play, type Point } from "./engine";

/**
 * What the night does when it turns bad: recordings slowed down and sent far off, and whispers,
 * wings and thunder made from noise. Each call makes one sound; env/horror.ts decides when.
 */

const between = (a: number, b: number) => a + Math.random() * (b - a);

let noise: AudioBuffer | null = null;
let noiseOf: BaseAudioContext | null = null;
function hiss(ctx: BaseAudioContext): AudioBufferSourceNode {
  if (!noise || noiseOf !== ctx) {
    noise = pinkNoise(ctx, 6);
    noiseOf = ctx;
  }
  const src = ctx.createBufferSource();
  src.buffer = noise;
  src.loop = true;
  return src;
}

/** Make the noise ahead of time: filling the buffer takes a few milliseconds. */
export function readyNightSounds(): boolean {
  const ctx = liveContext();
  if (!ctx) return false;
  if (noiseOf !== ctx) hiss(ctx);
  return true;
}

/** A point `d` metres from the listener, `turn` radians off to the side of where they look. */
function around(turn: number, d: number, up = 0): Point {
  const a = Math.atan2(ear.fx, ear.fz) + turn;
  return {
    x: ear.x + Math.sin(a) * d,
    y: ear.y + up,
    z: ear.z + Math.cos(a) * d,
  };
}

/** Near enough for its direction to be heard, dulled as if it were `far` away. */
const distant = (far: number, turn = Math.random() * Math.PI * 2) => ({
  at: around(turn, 16, 3),
  far,
  echo: 0.6,
  ambient: true,
});

/** Out in the forest, slowed until it is no longer quite a person. */
export function farScream(h: number): void {
  play("z_scream", {
    ...distant(between(85, 130)),
    gain: between(0.07, 0.13) * (0.7 + 0.5 * h),
    rate: between(0.55, 0.72),
  });
}

/** A woman, somewhere in the forest. Two or three times, further apart each time. */
export function farWoman(): void {
  const turn = Math.random() * Math.PI * 2;
  let t = 0;
  const n = 2 + Math.floor(Math.random() * 2);
  for (let i = 0; i < n; i++) {
    play("cry_woman", {
      ...distant(100 + i * 14, turn + i * 0.12),
      gain: 0.17 - i * 0.03,
      rate: 0.8 - i * 0.04,
      delay: t,
    });
    t += 2.4 + i * 1.6 + Math.random();
  }
}

/** Old timber under a slow load, at a house. */
export function creak(at: Point, d: number): void {
  play("door_creak", {
    at,
    gain: 0.5,
    ref: 5,
    far: Math.max(8, d),
    rate: between(0.5, 0.68),
    echo: 0.35,
  });
  if (Math.random() < 0.5)
    play("wood_crack", {
      at,
      gain: 0.2,
      ref: 5,
      rate: between(0.6, 0.8),
      delay: between(1.2, 2.4),
      echo: 0.4,
    });
}

/** Three slow knocks. */
export function knocks(at: Point): void {
  for (let i = 0; i < 3; i++)
    play("knock", {
      at,
      gain: 1.1 - i * 0.12,
      ref: 6,
      rate: 0.72,
      delay: i * 0.85 + (i === 2 ? 0.25 : 0),
      echo: 0.4,
    });
}

/** A door thrown shut. */
export function slamSound(at: Point): void {
  play("door_hit", { at, gain: 1, ref: 7, rate: 0.72, echo: 0.55 });
}

/** The village bell, struck slowly by nobody. */
export function midnightBell(strokes: number): void {
  for (let i = 0; i < strokes; i++)
    play("bell", {
      at: { x: 0, y: 7, z: 0 },
      ref: 16,
      far: 42,
      gain: 0.62 - i * 0.03,
      rate: 0.68,
      delay: i * 3.4,
      echo: 0.7,
    });
}

/** Someone breathes right behind you, twice. */
export function breathBehind(): void {
  const turn = Math.PI + between(-0.5, 0.5);
  for (let i = 0; i < 2; i++)
    play("breath", {
      at: around(turn, 0.9, -0.05),
      scaled: true,
      gain: 0.75 - i * 0.15,
      rate: 0.58 + i * 0.03,
      delay: i * 2.1,
      echo: 0,
    });
}

/** Words without voice: breath shaped by a mouth, never quite clear. */
export function whisper(h: number): void {
  const ctx = liveContext();
  const out = mixer();
  if (!ctx || !out) return;
  const at = around(
    (Math.random() < 0.5 ? 1 : -1) * between(1.7, 2.9),
    between(1.2, 3),
  );
  const t0 = ctx.currentTime + 0.05;
  const src = hiss(ctx);
  const p = ctx.createPanner();
  p.panningModel = "HRTF";
  p.rolloffFactor = 0;
  p.positionX.value = at.x;
  p.positionY.value = at.y;
  p.positionZ.value = at.z;
  const level = ctx.createGain();
  level.gain.value = 0.55 + 0.35 * h;
  const voice = ctx.createGain();
  voice.gain.value = 0;
  // two resonances of the mouth that move with every syllable
  const f1 = ctx.createBiquadFilter();
  const f2 = ctx.createBiquadFilter();
  for (const f of [f1, f2]) {
    f.type = "bandpass";
    src.connect(f).connect(voice);
  }
  f1.Q.value = 5;
  f2.Q.value = 9;
  // and the hiss of s and t
  const teeth = ctx.createBiquadFilter();
  teeth.type = "highpass";
  teeth.frequency.value = 5200;
  const spit = ctx.createGain();
  spit.gain.value = 0;
  src.connect(teeth).connect(spit).connect(level);
  voice.connect(level);
  level.connect(p).connect(out.effects);
  const send = ctx.createGain();
  send.gain.value = 0.25;
  level.connect(send).connect(out.echo);
  let t = t0;
  const words = 2 + Math.floor(Math.random() * 3);
  for (let w = 0; w < words; w++) {
    const n = 1 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) {
      const dur = between(0.11, 0.24);
      f1.frequency.setTargetAtTime(between(380, 950), t, 0.03);
      f2.frequency.setTargetAtTime(between(1300, 2700), t, 0.03);
      voice.gain.setTargetAtTime(between(1.6, 2.8), t, 0.025);
      voice.gain.setTargetAtTime(0, t + dur * 0.7, 0.04);
      if (Math.random() < 0.6) {
        const s = t + dur * 0.8;
        spit.gain.setTargetAtTime(between(0.5, 0.9), s, 0.012);
        spit.gain.setTargetAtTime(0, s + 0.05, 0.03);
      }
      t += dur;
    }
    t += between(0.12, 0.4);
  }
  src.onended = () => {
    p.disconnect();
    send.disconnect();
  };
  src.start(t0, Math.random() * 5);
  src.stop(t + 0.4);
}

/** Thunder from beyond the forest, `delay` seconds after the light. */
export function thunder(power: number, delay: number): void {
  const ctx = liveContext();
  const out = mixer();
  if (!ctx || !out) return;
  const t0 = ctx.currentTime + delay;
  const src = hiss(ctx);
  src.playbackRate.value = 0.5;
  const low = ctx.createBiquadFilter();
  low.type = "lowpass";
  low.Q.value = 0.5;
  low.frequency.setValueAtTime(320 + 260 * power, t0);
  low.frequency.exponentialRampToValueAtTime(75, t0 + 5.5);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, ctx.currentTime);
  // it rolls: a few claps run into each other and die away
  let t = t0;
  let a = 1.1 * power;
  for (let i = 0; i < 6; i++) {
    g.gain.setTargetAtTime(a * between(0.7, 1), t, 0.09);
    g.gain.setTargetAtTime(a * 0.3, t + 0.3, 0.35);
    t += between(0.45, 1.1);
    a *= 0.74;
  }
  g.gain.setTargetAtTime(0, t, 0.8);
  const pan = ctx.createStereoPanner();
  pan.pan.value = between(-0.6, 0.6);
  src.connect(low).connect(g).connect(pan).connect(out.effects);
  src.onended = () => pan.disconnect();
  src.start(t0, Math.random() * 5);
  src.stop(t + 5);
}

/** A crowd of crows goes up at `at`. */
export function crowsUp(at: Point): void {
  for (let i = 0; i < 7; i++)
    play("crow", {
      at: { x: at.x, y: at.y + 1 + i, z: at.z },
      gain: between(0.5, 0.9),
      ref: 7,
      rate: between(0.8, 1.08),
      delay: 0.1 + i * between(0.16, 0.36),
      echo: 0.4,
    });
  const ctx = liveContext();
  const out = mixer();
  if (!ctx || !out) return;
  const src = hiss(ctx);
  const f = ctx.createBiquadFilter();
  f.type = "bandpass";
  f.frequency.value = 900;
  f.Q.value = 0.7;
  const g = ctx.createGain();
  const t0 = ctx.currentTime + 0.02;
  g.gain.setValueAtTime(0, t0);
  for (let i = 0; i < 26; i++) {
    const t = t0 + i * 0.075 + Math.random() * 0.03;
    g.gain.setTargetAtTime(1.1 * Math.exp(-i / 11), t, 0.008);
    g.gain.setTargetAtTime(0, t + 0.025, 0.018);
  }
  const p = ctx.createPanner();
  p.panningModel = "HRTF";
  p.distanceModel = "inverse";
  p.refDistance = 7;
  p.rolloffFactor = 1.2;
  p.positionX.value = at.x;
  p.positionY.value = at.y + 2;
  p.positionZ.value = at.z;
  src.connect(f).connect(g).connect(p).connect(out.effects);
  src.onended = () => p.disconnect();
  src.start(t0, Math.random() * 5);
  src.stop(t0 + 2.6);
}
