import { liveContext, mixer, pinkNoise } from "./engine";

/**
 * Danger you can hear: a low, tuneless bed that rises with the dead on your heels and falls silent
 * after, and a heartbeat when you are badly hurt. Both are synthesised.
 */

/** 0..1, smoothed. Read by the ambience: the crickets go quiet when it is high. */
export const dread = { level: 0 };

let want = 0;
let sensed = 0;
let sensing = false;
let health = 1;
let beatIn = 0;
let paramIn = 0;
let swell = 0;
let floor = 0;

interface Bed {
  ctx: BaseAudioContext;
  out: GainNode;
  low: BiquadFilterNode;
  air: GainNode;
}
let bed: Bed | null = null;

/** One of the dead, `d` metres away, is after someone. Call every frame for each, or use `alarm`. */
export function sense(d: number): void {
  sensing = true;
  sensed += d < 6 ? 0.5 : d < 45 ? 0.5 * (1 - (d - 6) / 39) ** 1.5 : 0;
}

/** A single sign of danger (a chasing groan); fades by itself. */
export function alarm(d: number): void {
  if (!sensing) want = Math.min(1, want + 0.3 * Math.max(0, 1 - d / 40));
}

/** 0..1 of full health; 0 = dead. */
export function setHealth(h: number): void {
  health = h;
}

/** How bad the night is, 0..1: from now on it is never quite silent underneath. */
export function setUnease(h: number): void {
  floor = 0.44 * h ** 1.2;
}

/** A shudder: the bed swells to `v` (0..1) and takes its time to sink. */
export function shudder(v: number): void {
  swell = Math.max(swell, v);
}

/** Night has fallen. */
export function nightfall(): void {
  swell = 0.45;
}

export function updateDread(dt: number): void {
  if (sensing) {
    want = 1 - Math.exp(-sensed);
    sensed = 0;
  } else want = Math.max(0, want - dt * 0.09);
  swell = Math.max(0, swell - dt / 25);
  const goal = health <= 0 ? 0 : Math.max(want, swell, floor);
  dread.level +=
    (goal - dread.level) * Math.min(1, dt / (goal > dread.level ? 1.8 : 3.2));
  if (dread.level < 0.004 && goal === 0) dread.level = 0;

  const ctx = liveContext();
  if (!ctx) return;
  paramIn -= dt;
  if (paramIn <= 0) {
    paramIn = 0.2;
    if (dread.level > 0 && bed?.ctx !== ctx) bed = build(ctx);
    if (bed) {
      const t = ctx.currentTime;
      const l = dread.level;
      bed.out.gain.setTargetAtTime(l < 0.02 ? 0 : 0.34 * l ** 1.3, t, 0.35);
      bed.low.frequency.setTargetAtTime(130 + 330 * l * l, t, 0.5);
      bed.air.gain.setTargetAtTime(0.5 * Math.max(0, l - 0.45), t, 0.6);
    }
  }

  if (health > 0 && health < 0.35) {
    beatIn -= dt;
    if (beatIn <= 0) {
      const k = 1 - health / 0.35;
      beatIn = 0.86 - 0.34 * k;
      thump(ctx, 0, 0.32 + 0.3 * k);
      thump(ctx, 0.17, 0.2 + 0.2 * k);
    }
  } else beatIn = 0;
}

/** Close, beating low tones that never settle into a chord, dark noise, and a cold breath on top. */
function build(ctx: BaseAudioContext): Bed {
  const out = ctx.createGain();
  out.gain.value = 0;
  out.connect(mixer()!.effects);
  const low = ctx.createBiquadFilter();
  low.type = "lowpass";
  low.frequency.value = 130;
  low.Q.value = 0.8;
  low.connect(out);
  const lfo = (hz: number, depth: number, to: AudioParam) => {
    const o = ctx.createOscillator();
    o.frequency.value = hz;
    const g = ctx.createGain();
    g.gain.value = depth;
    o.connect(g).connect(to);
    o.start();
  };
  // rates share no common period, so the pattern does not come round again
  for (const [hz, type, level, rate] of [
    [41.3, "sawtooth", 0.3, 0.071],
    [43.9, "sawtooth", 0.26, 0.113],
    [58.6, "triangle", 0.3, 0.047],
    [87.1, "sawtooth", 0.1, 0.163],
  ] as const) {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = hz;
    lfo(rate * 1.7, hz * 0.012, o.frequency);
    const g = ctx.createGain();
    g.gain.value = level * 0.6;
    lfo(rate, level * 0.4, g.gain);
    o.connect(g).connect(low);
    o.start();
  }
  const noise = ctx.createBufferSource();
  noise.buffer = pinkNoise(ctx, 7);
  noise.loop = true;
  const rumble = ctx.createGain();
  rumble.gain.value = 0.7;
  lfo(0.089, 0.35, rumble.gain);
  noise.connect(rumble).connect(low);
  const band = ctx.createBiquadFilter();
  band.type = "bandpass";
  band.frequency.value = 620;
  band.Q.value = 2.2;
  lfo(0.059, 170, band.frequency);
  const air = ctx.createGain();
  air.gain.value = 0;
  noise.connect(band).connect(air).connect(out);
  noise.start();
  return { ctx, out, low, air };
}

/** One half of a heartbeat, with enough overtone to be heard on small speakers. */
function thump(ctx: BaseAudioContext, delay: number, gain: number): void {
  const t = ctx.currentTime + delay;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(gain, t + 0.014);
  g.gain.setTargetAtTime(0, t + 0.03, 0.045);
  const lp = ctx.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = 210;
  lp.connect(g).connect(mixer()!.effects);
  for (const [type, k, level] of [
    ["sine", 1, 0.9],
    ["triangle", 2.1, 0.35],
  ] as const) {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(68 * k, t);
    o.frequency.exponentialRampToValueAtTime(42 * k, t + 0.12);
    const l = ctx.createGain();
    l.gain.value = level;
    o.connect(l).connect(lp);
    o.start(t);
    o.stop(t + 0.32);
  }
}
