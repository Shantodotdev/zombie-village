import { setHealth } from "../audio/dread";
import {
  duck,
  ear,
  liveContext,
  mixer,
  play,
  startAudio,
  type Point,
} from "../audio/engine";
import { pathMask } from "../world/ground/ground";
import { deckAt } from "../world/ground/decks";

/**
 * The player's side of the sound: recordings where there are any (see src/audio), and small
 * synthesised effects (`noise`, `tone`) for the menu and as a fallback.
 */

let noiseBuf: AudioBuffer | null = null;

function noiseSource(c: BaseAudioContext): AudioBuffer {
  if (noiseBuf?.sampleRate === c.sampleRate) return noiseBuf;
  const len = c.sampleRate * 2;
  noiseBuf = c.createBuffer(1, len, c.sampleRate);
  const d = noiseBuf.getChannelData(0);
  let b = 0;
  for (let i = 0; i < len; i++) {
    // slightly pinkish noise
    b = b * 0.5 + (Math.random() * 2 - 1) * 0.5;
    d[i] = b * 1.4;
  }
  return noiseBuf;
}

/** Call from a user gesture (click) to unlock audio. */
export function resumeAudio(): void {
  startAudio();
}

interface NoiseOpts {
  type?: BiquadFilterType;
  freq: number;
  freqEnd?: number;
  q?: number;
  dur: number;
  gain: number;
  attack?: number;
  delay?: number;
  pan?: number;
}

export function noise(o: NoiseOpts): void {
  const c = liveContext();
  const master = mixer()?.effects;
  if (!c || !master) return;
  try {
    const t0 = c.currentTime + (o.delay ?? 0);
    const src = c.createBufferSource();
    src.buffer = noiseSource(c);
    src.loop = true;
    const f = c.createBiquadFilter();
    f.type = o.type ?? "bandpass";
    f.Q.value = o.q ?? 0.8;
    f.frequency.setValueAtTime(o.freq, t0);
    if (o.freqEnd)
      f.frequency.exponentialRampToValueAtTime(o.freqEnd, t0 + o.dur);
    const g = c.createGain();
    const a = o.attack ?? 0.005;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(Math.max(0.0002, o.gain), t0 + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + o.dur);
    let out: AudioNode = g;
    src.connect(f).connect(g);
    if (o.pan && c.createStereoPanner) {
      const p = c.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, o.pan));
      g.connect(p);
      out = p;
    }
    out.connect(master);
    src.start(t0, Math.random() * 1.5);
    src.stop(t0 + o.dur + 0.05);
  } catch {
    /* ignore audio errors */
  }
}

interface ToneOpts {
  type?: OscillatorType;
  freq: number;
  freqEnd?: number;
  dur: number;
  gain: number;
  attack?: number;
  delay?: number;
  lowpass?: number;
}

export function tone(o: ToneOpts): void {
  const c = liveContext();
  const master = mixer()?.effects;
  if (!c || !master) return;
  try {
    const t0 = c.currentTime + (o.delay ?? 0);
    const osc = c.createOscillator();
    osc.type = o.type ?? "sine";
    osc.frequency.setValueAtTime(o.freq, t0);
    if (o.freqEnd)
      osc.frequency.exponentialRampToValueAtTime(o.freqEnd, t0 + o.dur);
    const g = c.createGain();
    const a = o.attack ?? 0.004;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(Math.max(0.0002, o.gain), t0 + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + o.dur);
    let node: AudioNode = osc;
    if (o.lowpass) {
      const f = c.createBiquadFilter();
      f.type = "lowpass";
      f.frequency.value = o.lowpass;
      osc.connect(f);
      node = f;
    }
    node.connect(g).connect(master);
    osc.start(t0);
    osc.stop(t0 + o.dur + 0.05);
  } catch {
    /* ignore */
  }
}

const r = (a: number, b: number) => a + Math.random() * (b - a);

/** Synthesised stand-ins, used until (or instead of) a recording. */
const synth = {
  /** vol 0..1 */
  footstep(vol: number, sprint: boolean) {
    const v = vol;
    if (Math.random() < 0.3) {
      // dry dirt crunch: a few tiny clicks
      for (let i = 0; i < 3; i++)
        noise({
          freq: r(2600, 4200),
          q: 1.2,
          dur: 0.04,
          gain: 0.06 * v,
          delay: i * r(0.012, 0.03),
        });
      noise({ type: "lowpass", freq: 300, dur: 0.1, gain: 0.1 * v });
    } else {
      // soft grass rustle + thump
      noise({
        freq: r(1500, 2600),
        q: 0.6,
        dur: sprint ? 0.2 : 0.16,
        gain: 0.1 * v,
        attack: 0.02,
      });
      noise({ type: "lowpass", freq: r(220, 340), dur: 0.1, gain: 0.14 * v });
    }
  },
  splash(vol: number) {
    noise({
      freq: 1800,
      freqEnd: 700,
      q: 0.5,
      dur: 0.35,
      gain: 0.16 * vol,
      attack: 0.03,
    });
    noise({ type: "lowpass", freq: 500, dur: 0.25, gain: 0.12 * vol });
  },
  jump() {
    noise({ freq: 1400, q: 0.5, dur: 0.12, gain: 0.05 });
  },
  land(vol: number) {
    noise({ type: "lowpass", freq: 260, dur: 0.18, gain: 0.25 * vol });
    noise({ freq: 1800, q: 0.6, dur: 0.14, gain: 0.08 * vol });
  },
  hurt() {
    tone({
      type: "sawtooth",
      freq: 150,
      freqEnd: 70,
      dur: 0.28,
      gain: 0.12,
      lowpass: 500,
    });
    noise({ type: "lowpass", freq: 250, dur: 0.18, gain: 0.3 });
  },
  breath(vol: number) {
    noise({
      freq: 800,
      freqEnd: 1500,
      q: 0.9,
      dur: 0.6,
      gain: 0.07 * vol,
      attack: 0.25,
    });
    noise({
      freq: 1200,
      freqEnd: 600,
      q: 0.9,
      dur: 0.75,
      gain: 0.08 * vol,
      attack: 0.1,
      delay: 0.7,
    });
  },
  bowCreak() {
    tone({
      type: "sawtooth",
      freq: r(110, 150),
      freqEnd: r(170, 230),
      dur: 0.7,
      gain: 0.035,
      attack: 0.15,
      lowpass: 420,
    });
    noise({
      freq: 700,
      freqEnd: 1100,
      q: 4,
      dur: 0.5,
      gain: 0.02,
      attack: 0.2,
    });
  },
  nock() {
    tone({ type: "triangle", freq: 420, freqEnd: 300, dur: 0.05, gain: 0.07 });
    noise({ freq: 3000, q: 2, dur: 0.03, gain: 0.05 });
  },
  twang(power: number) {
    tone({
      type: "triangle",
      freq: 210,
      freqEnd: 150,
      dur: 0.45,
      gain: 0.16 * (0.5 + power * 0.5),
      attack: 0.002,
      lowpass: 1800,
    });
    tone({ type: "sine", freq: 420, freqEnd: 300, dur: 0.25, gain: 0.05 });
    noise({ freq: 2500, q: 1.5, dur: 0.05, gain: 0.12 });
    noise({ type: "lowpass", freq: 250, dur: 0.12, gain: 0.15 });
  },
  whoosh(power: number) {
    noise({
      freq: 600,
      freqEnd: 2600,
      q: 1.2,
      dur: 0.35,
      gain: 0.1 * power,
      attack: 0.1,
    });
  },
  impact(kind: "flesh" | "wood" | "ground" | "stone", vol: number) {
    if (kind === "flesh") {
      tone({
        type: "sine",
        freq: 130,
        freqEnd: 60,
        dur: 0.16,
        gain: 0.35 * vol,
      });
      noise({ type: "lowpass", freq: 700, dur: 0.15, gain: 0.35 * vol });
      noise({ freq: 1200, q: 1, dur: 0.06, gain: 0.15 * vol });
    } else if (kind === "wood") {
      tone({
        type: "sine",
        freq: 240,
        freqEnd: 140,
        dur: 0.12,
        gain: 0.3 * vol,
      });
      noise({ freq: 1500, q: 1.5, dur: 0.05, gain: 0.25 * vol });
      tone({ type: "triangle", freq: 180, dur: 0.3, gain: 0.05 * vol });
    } else if (kind === "stone") {
      tone({
        type: "triangle",
        freq: 2100,
        freqEnd: 1500,
        dur: 0.09,
        gain: 0.16 * vol,
      });
      noise({ freq: 3800, q: 2, dur: 0.04, gain: 0.3 * vol });
      noise({ freq: 900, q: 1, dur: 0.05, gain: 0.12 * vol });
    } else {
      noise({ type: "lowpass", freq: 450, dur: 0.14, gain: 0.3 * vol });
      tone({
        type: "sine",
        freq: 100,
        freqEnd: 60,
        dur: 0.12,
        gain: 0.2 * vol,
      });
    }
  },
  /** A fist or shoulder on a barred door; `strain` 0..1 adds cracking. */
  doorHit(vol: number, strain: number) {
    tone({ type: "sine", freq: 95, freqEnd: 48, dur: 0.22, gain: 0.6 * vol });
    noise({ type: "lowpass", freq: 520, dur: 0.16, gain: 0.5 * vol });
    noise({ freq: 1100, q: 2, dur: 0.05, gain: 0.2 * vol, delay: 0.015 });
    if (Math.random() < strain)
      noise({ freq: 2100, q: 3, dur: 0.07, gain: 0.3 * vol, delay: 0.05 });
  },
  doorBreak(vol: number) {
    tone({ type: "sine", freq: 80, freqEnd: 35, dur: 0.5, gain: 0.8 * vol });
    for (let i = 0; i < 7; i++)
      noise({
        freq: 700 + Math.random() * 2200,
        q: 2,
        dur: 0.06 + Math.random() * 0.1,
        gain: 0.45 * vol,
        delay: i * 0.045 + Math.random() * 0.04,
      });
    noise({ type: "lowpass", freq: 400, dur: 0.6, gain: 0.5 * vol });
  },
  /** The village bell: a few slow strokes. */
  bell(vol: number, strokes = 5) {
    for (let i = 0; i < strokes; i++) {
      const at = i * 1.9;
      // hum, prime, minor third, fifth, nominal and two upper partials of a small bell
      for (const [ratio, g, dur] of [
        [0.5, 0.5, 3.6],
        [1, 0.55, 2.8],
        [1.19, 0.4, 2.2],
        [1.5, 0.22, 1.7],
        [2, 0.42, 1.5],
        [2.67, 0.16, 0.8],
        [4.05, 0.1, 0.4],
      ])
        tone({
          type: "sine",
          freq: 392 * ratio,
          freqEnd: 391 * ratio,
          dur,
          gain: 0.16 * g * vol,
          delay: at,
        });
      noise({ freq: 3200, q: 2, dur: 0.04, gain: 0.06 * vol, delay: at });
    }
  },
  /** A frightened cry; `pitch` 1 = low man's voice, 1.8 = young woman's. */
  cry(vol: number, pitch: number) {
    const f = 210 * pitch * (0.95 + Math.random() * 0.1);
    for (const [k, g] of [
      [1, 0.5],
      [2, 0.3],
      [3, 0.16],
      [4, 0.08],
    ])
      tone({
        type: "sawtooth",
        freq: f * k * 1.25,
        freqEnd: f * k * 0.8,
        dur: 0.55,
        gain: 0.09 * g * vol,
      });
    noise({
      freq: 1500 * pitch,
      freqEnd: 900,
      q: 1.5,
      dur: 0.5,
      gain: 0.12 * vol,
    });
  },
  knifeSwish(heavy: boolean) {
    noise({
      freq: heavy ? 1500 : 2800,
      freqEnd: 700,
      q: 1.3,
      dur: heavy ? 0.28 : 0.2,
      gain: heavy ? 0.12 : 0.1,
      attack: 0.05,
    });
  },
  knifeHit(heavy: boolean) {
    tone({
      type: "sine",
      freq: 110,
      freqEnd: 55,
      dur: 0.18,
      gain: heavy ? 0.4 : 0.3,
    });
    noise({ type: "lowpass", freq: 900, dur: 0.16, gain: 0.35 });
    noise({ freq: 2200, q: 1, dur: 0.05, gain: 0.15 });
  },
  pickup() {
    tone({ type: "triangle", freq: 520, freqEnd: 700, dur: 0.07, gain: 0.07 });
    noise({ freq: 2500, q: 2, dur: 0.04, gain: 0.06 });
  },
  dry() {
    noise({ freq: 3500, q: 3, dur: 0.03, gain: 0.05 });
  },
  holster() {
    noise({ freq: 900, q: 1, dur: 0.1, gain: 0.05, attack: 0.03 });
  },
};

export type Ground = "grass" | "dirt" | "wood" | "water";
export type Surface = "flesh" | "wood" | "ground" | "stone";

const HITS = {
  flesh: "hit_flesh",
  wood: "hit_wood",
  ground: "hit_ground",
  stone: "hit_stone",
} as const;

export type AnimalKind =
  "sheep" | "lamb" | "pig" | "dog" | "hen" | "rooster" | "duck";

/** Recording, level, and the distance in metres at which the voice starts to fade. */
const VOICES = {
  sheep: ["sheep", 0.75, 6],
  lamb: ["lamb", 0.6, 5],
  pig: ["pig", 0.6, 4],
  dog: ["dog_bark", 0.9, 10],
  hen: ["hen", 0.4, 3],
  rooster: ["rooster", 0.8, 10],
  duck: ["duck", 0.5, 4],
} as const;

let foot = 1;
let mooAt = 0;

/**
 * All game sounds. `at` is optional everywhere: with it the sound comes from that place, without it
 * from straight ahead. The volumes given by callers already fall off with distance.
 */
export const sfx = {
  /** vol 0..1. The ground is looked up under the listener unless given. */
  footstep(vol: number, sprint: boolean, ground?: Ground) {
    const g =
      ground ??
      (deckAt(ear.x, ear.z) !== null
        ? "wood"
        : pathMask(ear.x, ear.z) > 0.45
          ? "dirt"
          : "grass");
    foot = -foot;
    const gain = (0.25 + 0.75 * vol) * (0.86 + Math.random() * 0.28);
    // running has its own, heavier recordings on open ground
    const own = sprint && (g === "grass" || g === "dirt");
    const name = own ? (`run_${g}` as const) : (`step_${g}` as const);
    const rate = sprint && !own ? 0.93 : 1;
    if (!play(name, { gain, rate, pan: foot * 0.09 }))
      synth.footstep(vol, sprint);
  },
  splash(vol: number, at?: Point) {
    // light splashes are steps in shallow water
    const name = vol < 0.95 ? "step_water" : "splash";
    if (!play(name, { gain: Math.min(1, vol), at, scaled: true }))
      synth.splash(vol);
  },
  jump() {
    if (!play("step_grass", { gain: 0.5, rate: 1.15 })) synth.jump();
  },
  land(vol: number) {
    if (!play("land", { gain: 0.35 + 0.65 * vol })) synth.land(vol);
  },
  hurt() {
    if (play("hurt")) play("body", { gain: 0.5, rate: 1.2 });
    else synth.hurt();
    duck(0.45, 0.5);
  },
  breath(vol: number) {
    if (!play("breath", { gain: Math.min(1.3, vol) })) synth.breath(vol);
  },
  /** 0..1 of full health, 0 = dead. Below a third the heart is heard. Cheap; call every frame. */
  vitals(health: number) {
    setHealth(health);
  },
  bowCreak() {
    if (!play("bow_creak")) synth.bowCreak();
  },
  nock() {
    synth.nock();
  },
  twang(power: number) {
    if (!play("bow_loose", { gain: 0.45 + 0.55 * power })) synth.twang(power);
  },
  whoosh(power: number) {
    if (!play("arrow_fly", { gain: power, delay: 0.03 })) synth.whoosh(power);
  },
  /** An arrow (or something as sharp) strikes. */
  impact(kind: Surface, vol: number, at?: Point) {
    if (!play(HITS[kind], { gain: vol, at, scaled: true }))
      synth.impact(kind, vol);
  },
  /** A loose thing of wood knocks against something. */
  knock(vol: number, at?: Point) {
    if (!play("knock", { gain: vol, at, scaled: true }))
      synth.impact("wood", vol);
  },
  /** Flesh torn and bone broken: a head or a limb comes off. */
  sever(vol: number, at?: Point) {
    const o = { at, scaled: true };
    play("hit_flesh", { ...o, gain: vol, rate: 0.72 });
    play("knife_hit", { ...o, gain: vol * 0.9, rate: 0.68, delay: 0.03 });
    play("wood_crack", { ...o, gain: vol * 0.45, rate: 1.7, delay: 0.015 });
  },
  /** Teeth and nails in a dead body. */
  gnaw(vol: number, at?: Point) {
    const o = { at, scaled: true };
    play("hit_flesh", {
      ...o,
      gain: vol * 0.6,
      rate: 0.6 + Math.random() * 0.2,
    });
    play("knife_hit", { ...o, gain: vol * 0.4, rate: 0.55, delay: 0.12 });
    if (Math.random() < 0.3)
      play("wood_crack", { ...o, gain: vol * 0.25, rate: 1.9, delay: 0.1 });
  },
  /** A body or a limb hits the ground. */
  bodyFall(vol: number, at?: Point) {
    if (!play("body", { gain: vol, at, scaled: true }))
      synth.impact("ground", vol);
  },
  /** A door swings open or falls shut; vol as for `impact`. */
  doorMove(open: boolean, vol: number, at?: Point) {
    const o = { gain: Math.min(1, vol * (open ? 3 : 2)), at, scaled: true };
    if (!play(open ? "door_creak" : "knock", o)) synth.impact("wood", vol);
  },
  /** A fist or shoulder on a barred door; `strain` 0..1 adds cracking. */
  doorHit(vol: number, strain: number, at?: Point) {
    if (!play("door_hit", { gain: vol, at, scaled: true, rate: 0.95 })) {
      synth.doorHit(vol, strain);
      return;
    }
    if (Math.random() < 0.15 + 0.8 * strain)
      play("wood_crack", {
        gain: vol * (0.4 + 0.5 * strain),
        at,
        scaled: true,
        delay: 0.02 + Math.random() * 0.04,
      });
  },
  /** A board of a door splits, or a hinge tears out. */
  doorCrack(vol: number, at?: Point) {
    const o = { at, scaled: true };
    if (!play("wood_crack", { ...o, gain: vol, rate: 0.78 }))
      synth.doorHit(vol, 1);
    play("wood_crack", { ...o, gain: vol * 0.7, rate: 1.25, delay: 0.05 });
    play("door_hit", { ...o, gain: vol * 0.7, rate: 0.7 });
  },
  /** What is left of a door comes down on the floor. */
  doorFall(vol: number, at?: Point) {
    const o = { at, scaled: true };
    if (!play("door_hit", { ...o, gain: vol, rate: 0.62, echo: 0.2 }))
      synth.doorHit(vol, 0);
    play("knock", { ...o, gain: vol * 0.7, rate: 0.7, delay: 0.09 });
  },
  doorBreak(vol: number, at?: Point) {
    const o = { at, scaled: true };
    if (!play("door_break", { ...o, gain: vol, echo: 0.3 }))
      synth.doorBreak(vol);
    // the blow under it, and the splinters after it
    play("door_hit", { ...o, gain: vol, rate: 0.55 });
    for (let i = 0; i < 4; i++)
      play("wood_crack", {
        ...o,
        gain: vol * (0.75 - i * 0.13),
        rate: 0.75 + Math.random() * 0.6,
        delay: 0.03 + i * 0.07 + Math.random() * 0.05,
      });
    duck(0.55 * Math.min(1, vol), 1.4);
  },
  /** The village bell: a few slow strokes. */
  bell(vol: number, strokes = 5, at?: Point) {
    let ok = false;
    for (let i = 0; i < strokes; i++)
      ok = play("bell", {
        gain: vol * (0.68 + Math.random() * 0.1),
        at,
        scaled: true,
        far: 28,
        delay: i * 1.95 + Math.random() * 0.06,
        echo: 0.35,
      });
    if (!ok) synth.bell(vol, strokes);
    duck(0.35, strokes * 1.9);
  },
  /** A frightened cry; `pitch` 1 = low man's voice, 1.8 = young woman's. */
  cry(vol: number, pitch: number, at?: Point) {
    const man = pitch < 1.3;
    const rate = man
      ? 1 + (pitch - 0.95) * 0.5
      : 0.94 + Math.min(0.14, (pitch - 1.3) * 0.25);
    const o = { gain: vol, at, scaled: true, rate };
    if (!play(man ? "cry_man" : "cry_woman", o)) synth.cry(vol, pitch);
  },
  /** One of the cows lows now and then; calls that come too soon are ignored. */
  moo(at: Point) {
    const now = performance.now();
    if (now < mooAt) return;
    mooAt = now + 9000 + Math.random() * 16000;
    play("moo", { gain: 0.8, at, ref: 7, rate: 0.96 });
  },
  /** An animal calls from `at`. When to call is up to the caller; distance is handled here. */
  animal(kind: AnimalKind, at: Point, gain = 1) {
    const [name, level, ref] = VOICES[kind];
    play(name, { gain: level * gain, at, ref });
  },
  knifeSwish(heavy: boolean) {
    if (
      !play("knife_swish", { gain: heavy ? 1 : 0.8, rate: heavy ? 0.82 : 1.05 })
    )
      synth.knifeSwish(heavy);
  },
  knifeHit(heavy: boolean) {
    if (
      !play("knife_hit", { gain: heavy ? 1 : 0.8, rate: heavy ? 0.92 : 1.05 })
    )
      synth.knifeHit(heavy);
  },
  /** An arrow goes into the quiver: the shaft rubs along the leather, knocks on the others. */
  pickup() {
    noise({
      freq: 1500,
      freqEnd: 3400,
      q: 0.9,
      dur: 0.17,
      gain: 0.3,
      attack: 0.03,
    });
    const rate = 1.75 + Math.random() * 0.25;
    if (!play("knock", { gain: 0.75, rate, delay: 0.1 })) synth.pickup();
    play("knock", { gain: 0.45, rate: rate * 1.22, delay: 0.17 });
    play("knock", { gain: 0.25, rate: rate * 1.1, delay: 0.23 });
    noise({ type: "lowpass", freq: 420, dur: 0.09, gain: 0.25, delay: 0.1 });
  },
  dry() {
    synth.dry();
  },
  holster() {
    synth.holster();
  },
};
