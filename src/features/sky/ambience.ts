import type { TimeOfDay } from "../../core/types";
import { dread, nightfall, setUnease, updateDread } from "../audio/dread";
import {
  bankLoaded,
  ear,
  liveContext,
  mixer,
  pauseAudio,
  pinkNoise,
  play,
  recording,
} from "../audio/engine";
import type { SoundName } from "../audio/bank";

/** A looping recording (or its synthesised stand-in) whose level wanders. */
interface Bed {
  name: SoundName;
  pan: number;
  /** Level by day and by night. */
  day: number;
  night: number;
  /** How far gusts and lulls move the level, 0..1. */
  sway: number;
  /** How much danger hushes it, 0..1. */
  shy: number;
  gain: GainNode | null;
}

const bed = (
  name: SoundName,
  pan: number,
  day: number,
  night: number,
  sway: number,
  shy: number,
): Bed => ({ name, pan, day, night, sway, shy, gain: null });

/** Something heard now and then in the distance. */
interface Caller {
  name: SoundName;
  /** Seconds between calls, shortest and longest. */
  every: [number, number];
  gain: [number, number];
  /** Metres away, for its dullness and echo. */
  far: [number, number];
  /** How likely it is right now, 0..1, from how much day (d) and night (n) there is. */
  when: (d: number, n: number, phase: string) => number;
  next: number;
}

const between = (r: [number, number]) => r[0] + Math.random() * (r[1] - r[0]);

/**
 * The village around the player: wind in the leaves, birds by day, crickets, an owl and a far dog
 * by night, a rooster at dawn. Recordings with loops of unequal length on the left and right, so
 * that the whole never repeats; synthesised where a recording is missing. Also drives the tension
 * bed, which swells when night begins.
 */
export class Ambience {
  private ac: BaseAudioContext | null = null;
  private out!: GainNode;
  private owlBus!: GainNode;
  private leaves: GainNode | null = null;
  private paramTimer = 0;
  private gustTimer = 0;
  private gust = 0.5;
  private lastPhase = "";
  private disposed = false;
  /** 0..1: how far the crickets and owls have gone quiet. */
  private hush = 0;

  private readonly beds: Bed[] = [
    bed("bed_wind1", -0.35, 0.42, 0.3, 0.75, 0),
    bed("bed_wind2", 0.4, 0.26, 0.34, 0.9, 0),
    bed("bed_birds1", -0.6, 0.62, 0, 0.35, 0.7),
    bed("bed_birds2", 0.6, 0.55, 0, 0.35, 0.7),
    bed("bed_crickets1", 0.55, 0, 0.24, 0.35, 0.75),
    bed("bed_crickets2", -0.55, 0, 0.2, 0.35, 0.75),
  ];

  private readonly callers: Caller[] = [
    {
      name: "bird",
      every: [4, 13],
      gain: [0.1, 0.3],
      far: [12, 45],
      when: (d) => d,
      next: 3,
    },
    {
      name: "crow",
      every: [35, 100],
      gain: [0.12, 0.25],
      far: [45, 90],
      when: (d, _n, phase) => (phase === "dusk" ? 1 : d),
      next: 25,
    },
    {
      name: "rooster",
      every: [70, 160],
      gain: [0.1, 0.18],
      far: [60, 100],
      when: (d, _n, phase) => (phase === "dawn" ? 1 : phase === "day" ? d : 0),
      next: 12,
    },
    {
      name: "dog",
      every: [45, 130],
      gain: [0.08, 0.18],
      far: [70, 130],
      when: () => 0.8,
      next: 40,
    },
    {
      name: "owl",
      every: [28, 75],
      gain: [0.14, 0.3],
      far: [35, 80],
      when: (_d, n) => n * (1 - this.hush),
      next: 14,
    },
    {
      name: "cricket",
      every: [5, 16],
      gain: [0.06, 0.16],
      far: [4, 14],
      when: (_d, n) => n * (1 - dread.level) * (1 - this.hush),
      next: 5,
    },
  ];

  constructor(private time: () => TimeOfDay | undefined) {}

  private init(ac: BaseAudioContext): void {
    this.ac = ac;
    this.out = ac.createGain();
    this.out.gain.value = 0;
    this.out.gain.setTargetAtTime(1, ac.currentTime, 1.5);
    this.out.connect(mixer()!.ambience);
    for (const b of this.beds) b.gain = null;
    this.leaves = this.buildLeaves(ac);
    this.buildOwlBus(ac);
  }

  /** Start a loop once its recording is there; if there is none, make one up. */
  private startBed(ac: BaseAudioContext, b: Bed): void {
    const buffer = recording(b.name);
    if (!buffer && !bankLoaded()) return;
    b.gain = ac.createGain();
    b.gain.gain.value = 0;
    const pan = ac.createStereoPanner();
    pan.pan.value = b.pan;
    b.gain.connect(pan).connect(this.out);
    if (buffer) {
      const src = ac.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      src.connect(b.gain);
      src.start(0, Math.random() * buffer.duration);
    } else if (b.name === "bed_crickets1") this.buildCrickets(ac, b.gain);
    else if (b.name.startsWith("bed_wind")) this.buildWind(ac, b.gain);
  }

  /** The fine hiss of leaves in a gust, which the wind recordings lack. */
  private buildLeaves(ac: BaseAudioContext): GainNode {
    const src = ac.createBufferSource();
    src.buffer = pinkNoise(ac, 9);
    src.loop = true;
    const hp = ac.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 2300;
    const lp = ac.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 6500;
    const g = ac.createGain();
    g.gain.value = 0;
    src.connect(hp).connect(lp).connect(g).connect(this.out);
    src.start();
    return g;
  }

  private buildWind(ac: BaseAudioContext, to: AudioNode): void {
    const src = ac.createBufferSource();
    src.buffer = pinkNoise(ac, 5);
    src.loop = true;
    const f = ac.createBiquadFilter();
    f.type = "bandpass";
    f.frequency.value = 420;
    f.Q.value = 0.6;
    const level = ac.createGain();
    level.gain.value = 0.25;
    src.connect(f).connect(level).connect(to);
    src.start();
  }

  private buildCrickets(ac: BaseAudioContext, to: AudioNode): void {
    const quiet = ac.createGain();
    quiet.gain.value = 0.2;
    quiet.connect(to);
    const voice = (freq: number, pulse: number, burst: number, pan: number) => {
      const osc = ac.createOscillator();
      osc.type = "sine";
      osc.frequency.value = freq;
      const am = ac.createGain();
      am.gain.value = 0.5;
      const pl = ac.createOscillator();
      pl.type = "square";
      pl.frequency.value = pulse;
      const plDepth = ac.createGain();
      plDepth.gain.value = 0.5;
      pl.connect(plDepth).connect(am.gain);
      const env = ac.createGain();
      env.gain.value = 0.5;
      const bl = ac.createOscillator();
      bl.frequency.value = burst;
      const blDepth = ac.createGain();
      blDepth.gain.value = 0.5;
      bl.connect(blDepth).connect(env.gain);
      const panner = ac.createStereoPanner();
      panner.pan.value = pan;
      const lvl = ac.createGain();
      lvl.gain.value = 0.5;
      osc.connect(am).connect(env).connect(lvl).connect(panner);
      panner.connect(quiet);
      osc.start();
      pl.start();
      bl.start();
    };
    voice(4300, 29, 1.7, -0.6);
    voice(4650, 34, 2.3, 0.5);
    voice(3900, 24, 1.1, 0.1);
  }

  private buildOwlBus(ac: BaseAudioContext): void {
    this.owlBus = ac.createGain();
    this.owlBus.gain.value = 0.9;
    const delay = ac.createDelay(1);
    delay.delayTime.value = 0.38;
    const fb = ac.createGain();
    fb.gain.value = 0.3;
    const lp = ac.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 900;
    this.owlBus.connect(lp);
    lp.connect(this.out);
    lp.connect(delay);
    delay.connect(fb).connect(delay);
    delay.connect(this.out);
  }

  private chirp(): void {
    const ac = this.ac;
    if (!ac) return;
    const t0 = ac.currentTime + 0.02;
    const pan = ac.createStereoPanner();
    pan.pan.value = Math.random() * 1.6 - 0.8;
    pan.connect(this.out);
    const base = 2200 + Math.random() * 2200;
    const notes = 2 + Math.floor(Math.random() * 4);
    const rise = Math.random() < 0.5;
    let t = t0;
    for (let i = 0; i < notes; i++) {
      const o = ac.createOscillator();
      o.type = "sine";
      const g = ac.createGain();
      const dur = 0.06 + Math.random() * 0.06;
      const f0 = base * (1 + (Math.random() - 0.5) * 0.15);
      const f1 = f0 * (rise ? 1.35 : 0.72);
      o.frequency.setValueAtTime(f0, t);
      o.frequency.exponentialRampToValueAtTime(f1, t + dur);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.05, t + dur * 0.25);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(pan);
      o.start(t);
      o.stop(t + dur + 0.02);
      t += dur + 0.05 + Math.random() * 0.05;
    }
    setTimeout(() => pan.disconnect(), (t - t0 + 0.5) * 1000);
  }

  private hoot(): void {
    const ac = this.ac;
    if (!ac) return;
    const pattern: Array<[number, number]> = [
      [0, 0.28],
      [0.45, 0.28],
      [0.95, 0.7],
    ];
    const t0 = ac.currentTime + 0.05;
    const f = 330 + Math.random() * 50;
    for (const [off, dur] of pattern) {
      const o = ac.createOscillator();
      o.type = "sine";
      const g = ac.createGain();
      const t = t0 + off;
      o.frequency.setValueAtTime(f * 1.12, t);
      o.frequency.exponentialRampToValueAtTime(f * 0.92, t + dur);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.12, t + 0.06);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(this.owlBus);
      o.start(t);
      o.stop(t + dur + 0.05);
    }
  }

  /** Silence everything while the game is paused. */
  setPaused(p: boolean): void {
    if (!this.disposed) pauseAudio(p);
  }

  private call(c: Caller): void {
    const a = Math.random() * Math.PI * 2;
    const at = {
      x: ear.x + Math.sin(a) * 14,
      y: ear.y + 3,
      z: ear.z + Math.cos(a) * 14,
    };
    const far = between(c.far);
    if (play(c.name, { at, far, gain: between(c.gain), ambient: true })) return;
    if (c.name === "bird") this.chirp();
    else if (c.name === "owl") this.hoot();
  }

  update(dt: number): void {
    if (this.disposed) return;
    updateDread(dt);
    const ac = liveContext();
    const t = this.time();
    if (!ac || !t || dt <= 0) return;
    if (this.ac !== ac) this.init(ac);

    const n = t.nightFactor;
    const dayish = Math.max(0, 1 - n * 1.4);
    const nightish = Math.max(0, n * 1.25 - 0.25);
    // the small night creatures fall silent one after the other
    this.hush = Math.min(1, t.horror * 1.5);
    setUnease(t.horror);

    if (t.phase !== this.lastPhase) {
      if (this.lastPhase) {
        if (t.phase === "night") nightfall();
        if (t.phase === "dawn") this.callers[2]!.next = 2.5;
      }
      this.lastPhase = t.phase;
    }

    // gusts and lulls: every few seconds the wind makes up its mind anew
    this.gustTimer -= dt;
    if (this.gustTimer <= 0) {
      this.gustTimer = 2.5 + Math.random() * 6;
      this.gust = Math.random() ** 1.4;
      this.paramTimer = 0;
    }
    this.paramTimer -= dt;
    if (this.paramTimer <= 0) {
      this.paramTimer = 0.5;
      const now = ac.currentTime;
      for (const b of this.beds) {
        if (!b.gain) this.startBed(ac, b);
        if (!b.gain) continue;
        const wind = b.name.startsWith("bed_wind");
        // crickets and birds hold their breath in a gust, and more so in danger
        const breath = wind ? this.gust : 1 - this.gust;
        const calm = b.name.startsWith("bed_crickets")
          ? 1 - this.hush
          : wind
            ? 1 + 0.5 * t.horror
            : 1;
        const level =
          calm *
          (b.day * dayish + b.night * nightish) *
          (1 - b.sway + b.sway * breath) *
          (1 - b.shy * dread.level);
        b.gain.gain.setTargetAtTime(level, now, 1.6);
      }
      this.leaves?.gain.setTargetAtTime(
        (0.01 + 0.06 * this.gust * this.gust) * (0.6 + 0.4 * dayish),
        now,
        1.1,
      );
    }

    for (const c of this.callers) {
      c.next -= dt;
      if (c.next > 0) continue;
      c.next = between(c.every);
      if (Math.random() < c.when(dayish, nightish, t.phase)) this.call(c);
    }
  }

  dispose(): void {
    this.disposed = true;
    if (this.ac) this.out.disconnect();
    this.ac = null;
  }
}
