import { fetchFile } from "../../core/fetch-file";
import { keepVolume, volume, volumeGain } from "./volume";
import { BANK, type Sound, type SoundName } from "./bank";

/**
 * The one audio context of the game: loads the recordings after the first click, places them in
 * space and mixes them.
 *
 *   effects ─┐
 *   world ───┼─ master ─ limiter ─ soft clip ─ volume ─ speakers
 *   ambience ┤ (ducked by loud events)
 *   outdoors ┘ (echo off the houses and the forest)
 *
 * Every call is safe before the first click or without audio: it does nothing and returns false.
 */

export interface Point {
  x: number;
  y: number;
  z: number;
}

export interface PlayOptions {
  /** Where the sound comes from. Missing = at the listener. */
  at?: Point;
  gain?: number;
  /** Playback speed, on top of the random variation. */
  rate?: number;
  /** Seconds from now. */
  delay?: number;
  /** -1..1, only without `at`. */
  pan?: number;
  /** The caller already lowered `gain` with distance; only direction and dullness are added. */
  scaled?: boolean;
  /** Distance in metres at which a placed sound starts to fade. */
  ref?: number;
  /** Not heard at all from this far on (m); it fades out gently on the way there. */
  reach?: number;
  /** 0..1 how much of it echoes; by default it grows with distance. */
  echo?: number;
  /** Treat it as being this far away when dulling it (for sounds placed near for direction). */
  far?: number;
  ambient?: boolean;
  /** 0..1: something solid stands between, the highs do not get round it. */
  dull?: number;
  /** Highs raised by so many dB: the ear needs them to tell where something is. */
  crisp?: number;
}

export interface Buses {
  effects: GainNode;
  ambience: GainNode;
  echo: GainNode;
}

const MAX_VOICES = 30;
const MASTER = 0.85;

interface Voice {
  src: AudioBufferSourceNode | null;
  out: GainNode | null;
  last: AudioNode | null;
  /** Rough loudness at the listener plus rank, to choose what gives way. */
  weight: number;
}

let ac: BaseAudioContext | null = null;
let buses: Buses | null = null;
let master: GainNode | null = null;
let duckGain: GainNode | null = null;
/** The player's own volume knob, behind everything else. */
let knob: GainNode | null = null;
let loading = false;
let loaded = false;
let paused = false;
let suspendTimer = 0;
let sampleTimer = 0;

const takes = new Map<SoundName, AudioBuffer[]>();
const lastTake = new Map<SoundName, number>();
const voices: Voice[] = Array.from({ length: MAX_VOICES }, () => ({
  src: null,
  out: null,
  last: null,
  weight: 0,
}));

/** The listener, kept as plain numbers for the distance sums; f = where it looks. */
export const ear = { x: 0, y: 1.7, z: 0, fx: 0, fz: -1 };

/** Counters for tests and the debug console. */
export const audioStats = {
  started: {} as Record<string, number>,
  missing: 0,
  dropped: 0,
  stolen: 0,
  failed: 0,
  files: 0,
};

const GESTURES = ["pointerdown", "keydown", "click", "touchstart"] as const;
for (const g of GESTURES)
  addEventListener(g, startAudio, { capture: true, passive: true });
document.addEventListener("visibilitychange", () => {
  if (document.hidden) hush();
  else if (!paused) wake();
});

/** Create or wake the audio context. Must first run inside a click or key press. */
export function startAudio(): void {
  try {
    if (!ac) {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!Ctor) return;
      useContext(new Ctor({ latencyHint: "interactive" }));
      void loadBank();
    }
    if (!paused) wake();
    if (ac?.state === "running")
      for (const g of GESTURES)
        removeEventListener(g, startAudio, { capture: true });
  } catch (err) {
    console.warn("[audio] unavailable", err);
    ac = null;
  }
}

/** Build the mixer on a context (an OfflineAudioContext in tests). */
export function useContext(ctx: BaseAudioContext): void {
  ac = ctx;
  master = ctx.createGain();
  master.gain.value = MASTER;
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -9;
  limiter.knee.value = 6;
  limiter.ratio.value = 12;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.18;
  // the browser adds make-up gain to a compressor; take it out again
  const trim = ctx.createGain();
  trim.gain.value = 0.68;
  const clip = ctx.createWaveShaper();
  const curve = new Float32Array(1025);
  for (let i = 0; i < curve.length; i++) {
    const x = (i / 512 - 1) * 1;
    const a = Math.abs(x);
    curve[i] =
      a < 0.7 ? x : Math.sign(x) * (0.7 + 0.25 * Math.tanh((a - 0.7) / 0.25));
  }
  clip.curve = curve;
  knob = ctx.createGain();
  knob.gain.value = volumeGain();
  master.connect(limiter).connect(trim).connect(clip).connect(knob);
  knob.connect(ctx.destination);

  const effects = ctx.createGain();
  effects.connect(master);
  const ambience = ctx.createGain();
  duckGain = ctx.createGain();
  ambience.connect(duckGain).connect(master);
  const echo = ctx.createGain();
  const room = ctx.createConvolver();
  room.normalize = true;
  room.buffer = outdoorEcho(ctx);
  const back = ctx.createGain();
  back.gain.value = 0.9;
  echo.connect(room).connect(back).connect(master);
  buses = { effects, ambience, echo };
}

/** A few late slaps from house fronts, then a thin, dark tail from the forest edge. */
function outdoorEcho(ctx: BaseAudioContext): AudioBuffer {
  const sr = ctx.sampleRate;
  const buf = ctx.createBuffer(2, Math.floor(sr * 1.5), sr);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    let lp = 0;
    for (let i = Math.floor(sr * 0.03); i < d.length; i++) {
      const t = i / sr;
      const k = 0.35 * Math.exp(-t * 1.6) + 0.04;
      lp += k * (Math.random() * 2 - 1 - lp);
      d[i] = lp * 0.35 * Math.exp(-t * 4.2);
    }
    for (const [t, g] of [
      [0.041, 0.5],
      [0.067, 0.35],
      [0.113, 0.3],
      [0.19, 0.2],
      [0.31, 0.12],
    ] as const) {
      const at = Math.floor(sr * (t + c * 0.0071));
      const w = Math.floor(sr * 0.004);
      for (let i = 0; i < w; i++)
        d[at + i]! += g * (Math.random() * 2 - 1) * (1 - i / w) * 0.6;
    }
  }
  return buf;
}

/** Fetch and decode all recordings, a few at a time. Missing ones stay silent or synthesised. */
export async function loadBank(): Promise<void> {
  const ctx = ac;
  if (!ctx || loading) return;
  loading = true;
  const jobs: { name: SoundName; file: string }[] = [];
  for (const name of Object.keys(BANK) as SoundName[]) {
    const n = BANK[name].takes;
    if (n === 0) jobs.push({ name, file: name });
    for (let i = 1; i <= n; i++) jobs.push({ name, file: name + i });
  }
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const { name, file } = jobs[next++]!;
      try {
        const res = await fetchFile(`/assets/sounds/${file}.ogg`);
        if (!res.ok) throw new Error(String(res.status));
        const buf = await ctx.decodeAudioData(await res.arrayBuffer());
        const list = takes.get(name);
        if (list) list.push(buf);
        else takes.set(name, [buf]);
        audioStats.files++;
      } catch (err) {
        if (audioStats.failed++ === 0)
          console.warn(`[audio] ${file} not loaded, using synthesis`, err);
      }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  loaded = true;
}

/** True once every file was tried. */
export const bankLoaded = (): boolean => loaded;

/** The context, if sound can be made right now. */
export function liveContext(): BaseAudioContext | null {
  return ac && ac.state === "running" ? ac : null;
}

export const mixer = (): Buses | null => buses;

/** A recording that is ready, or null. */
export function recording(name: SoundName): AudioBuffer | null {
  return takes.get(name)?.[0] ?? null;
}

function wake(): void {
  clearTimeout(suspendTimer);
  if (!(ac instanceof AudioContext) || !master) return;
  if (ac.state === "suspended") void ac.resume().catch(() => {});
  master.gain.setTargetAtTime(MASTER, ac.currentTime, 0.08);
}

/** Fade out, then stop the clock, so that a pause does not click. */
function hush(): void {
  const c = ac;
  if (!(c instanceof AudioContext) || !master) return;
  master.gain.setTargetAtTime(0, c.currentTime, 0.04);
  clearTimeout(suspendTimer);
  suspendTimer = window.setTimeout(() => void c.suspend().catch(() => {}), 200);
}

/**
 * Set the player's volume (0..1) or mute it. In a paused game the sound comes back for a moment, so
 * that the change can be heard.
 */
export function setVolume(level: number, muted: boolean): void {
  volume.level = Math.max(0, Math.min(1, level));
  volume.muted = muted;
  keepVolume();
  if (!knob || !ac) return;
  knob.gain.setTargetAtTime(volumeGain(), ac.currentTime, 0.03);
  if (!paused || document.hidden) return;
  wake();
  clearTimeout(sampleTimer);
  sampleTimer = window.setTimeout(() => {
    if (paused) hush();
  }, 1100);
}

export function pauseAudio(p: boolean): void {
  if (p === paused) return;
  paused = p;
  if (p) hush();
  else if (!document.hidden) wake();
}

/** Copy the camera's pose to the listener. No allocations; call once per frame. */
export function moveEar(e: ArrayLike<number>): void {
  ear.x = e[12]!;
  ear.y = e[13]!;
  ear.z = e[14]!;
  ear.fx = -e[8]!;
  ear.fz = -e[10]!;
  const l = ac?.listener;
  if (!l) return;
  if (l.positionX) {
    l.positionX.value = ear.x;
    l.positionY.value = ear.y;
    l.positionZ.value = ear.z;
    l.forwardX.value = -e[8]!;
    l.forwardY.value = -e[9]!;
    l.forwardZ.value = -e[10]!;
    l.upX.value = e[4]!;
    l.upY.value = e[5]!;
    l.upZ.value = e[6]!;
  } else {
    l.setPosition(ear.x, ear.y, ear.z);
    l.setOrientation(-e[8]!, -e[9]!, -e[10]!, e[4]!, e[5]!, e[6]!);
  }
}

/** Air swallows the highs: open at arm's length, about 5 kHz at 40 m, 1.5 kHz at 100 m. */
export const airCutoff = (d: number): number =>
  Math.max(700, 18000 * Math.exp(-d / 38) + 500);

/** 1 close by, 0 from `reach` metres on. */
export function within(d: number, reach?: number): number {
  if (reach === undefined) return 1;
  const q = Math.min(1, d / reach);
  return (1 - q * q) ** 1.5;
}

const REST: PlayOptions = {};

/** Play a random take. False if there is no recording (yet) or no room for it. */
export function play(name: SoundName, o: PlayOptions = REST): boolean {
  const list = takes.get(name);
  const ctx = liveContext();
  if (!list || !ctx || !buses) {
    audioStats.missing++;
    return false;
  }
  const def: Sound = BANK[name];
  let i = Math.floor(Math.random() * list.length);
  if (list.length > 1 && i === lastTake.get(name)) i = (i + 1) % list.length;
  lastTake.set(name, i);

  const at = o.at;
  const near = at ? Math.hypot(at.x - ear.x, at.y - ear.y, at.z - ear.z) : 0;
  const d = o.far ?? near;
  const gain = def.gain * (o.gain ?? 1) * within(d, o.reach);
  const ref = o.ref ?? 3;
  const heard =
    at && !o.scaled ? (gain * ref) / (ref + 1.3 * Math.max(0, d - ref)) : gain;
  if (heard < 0.004) return true; // too faint to hear
  const v = freeVoice(def.rank + heard);
  if (!v) return true;

  const t = ctx.currentTime + (o.delay ?? 0);
  const src = ctx.createBufferSource();
  src.buffer = list[i]!;
  src.playbackRate.value =
    (o.rate ?? 1) * (1 + (Math.random() * 2 - 1) * def.vary);
  const out = ctx.createGain();
  out.gain.value = gain;
  let last: AudioNode = out;
  let head: AudioNode = out;
  if (at) {
    const air = ctx.createBiquadFilter();
    air.type = "lowpass";
    air.Q.value = 0.4;
    // the head and ears dull what is behind, which the panner alone understates
    const ahead =
      ((at.x - ear.x) * ear.fx + (at.z - ear.z) * ear.fz) / Math.max(1, near);
    air.frequency.value =
      Math.min(ctx.sampleRate * 0.45, airCutoff(d)) *
      (1 - 0.84 * Math.max(0, -ahead)) *
      (1 - 0.94 * (o.dull ?? 0));
    air.connect(out);
    head = air;
    if (o.crisp) {
      const shelf = ctx.createBiquadFilter();
      shelf.type = "highshelf";
      shelf.frequency.value = 1500;
      shelf.gain.value = o.crisp;
      shelf.connect(air);
      head = shelf;
    }
    const p = ctx.createPanner();
    // the costlier head model tells front from back; only worth it close by
    p.panningModel = near < 45 ? "HRTF" : "equalpower";
    p.distanceModel = "inverse";
    p.refDistance = ref;
    p.maxDistance = 400;
    p.rolloffFactor = o.scaled || o.far !== undefined ? 0 : 1.3;
    p.positionX.value = at.x;
    p.positionY.value = at.y;
    p.positionZ.value = at.z;
    out.connect(p);
    last = p;
  } else if (o.pan) {
    const p = ctx.createStereoPanner();
    p.pan.value = o.pan;
    out.connect(p);
    last = p;
  }
  src.connect(head);
  last.connect(o.ambient ? buses.ambience : buses.effects);
  const wet = o.echo ?? (at ? 0.1 + 0.45 * Math.min(1, d / 60) : 0.03);
  if (wet > 0) {
    const send = ctx.createGain();
    // the echo fades more slowly with distance than the direct sound
    send.gain.value = at && gain > 0 ? wet * Math.sqrt(heard / gain) : wet;
    out.connect(send).connect(buses.echo);
  }
  src.onended = () => {
    if (v.src === src) free(v);
  };
  src.start(t);
  v.src = src;
  v.out = out;
  v.last = last;
  v.weight = def.rank + heard;
  audioStats.started[name] = (audioStats.started[name] ?? 0) + 1;
  return true;
}

function free(v: Voice): void {
  v.out?.disconnect();
  v.last?.disconnect();
  v.src = v.out = v.last = null;
}

/** An idle voice, or the least important one if it matters less than the newcomer. */
function freeVoice(weight: number): Voice | null {
  let low: Voice | null = null;
  for (const v of voices) {
    if (!v.src) return v;
    if (!low || v.weight < low.weight) low = v;
  }
  if (!low || low.weight >= weight || !ac) {
    audioStats.dropped++;
    return null;
  }
  audioStats.stolen++;
  const { src, out } = low;
  out!.gain.setTargetAtTime(0, ac.currentTime, 0.012);
  src!.onended = null;
  src!.stop(ac.currentTime + 0.06);
  low.src = low.out = low.last = null;
  return low;
}

export const activeVoices = (): number =>
  voices.reduce((n, v) => n + (v.src ? 1 : 0), 0);

/** Push the ambience down for a loud event: `depth` 0..1, for `hold` seconds. */
export function duck(depth: number, hold: number): void {
  const ctx = liveContext();
  if (!ctx || !duckGain) return;
  const g = duckGain.gain;
  const t = ctx.currentTime;
  g.cancelScheduledValues(t);
  g.setTargetAtTime(1 - depth, t, 0.06);
  g.setTargetAtTime(1, t + hold, 0.9);
}

/** White noise turned pink, for the synthesised layers. */
export function pinkNoise(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  for (let i = 0; i < len; i++) {
    const w = Math.random() * 2 - 1;
    b0 = 0.99765 * b0 + w * 0.099046;
    b1 = 0.963 * b1 + w * 0.2965164;
    b2 = 0.57 * b2 + w * 1.0526913;
    d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.2;
  }
  return buf;
}
