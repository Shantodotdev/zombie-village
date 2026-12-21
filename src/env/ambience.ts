import type { TimeOfDay } from "../core/types";

/**
 * Procedurally synthesised ambience (no audio files): wind + birds by day, crickets + owl by
 * night, and a low drone that swells when night begins. Starts after the first user gesture.
 */
export class Ambience {
  private ac: AudioContext | null = null;
  private master!: GainNode;
  private windGain!: GainNode;
  private windFilter!: BiquadFilterNode;
  private cricketGain!: GainNode;
  private droneGain!: GainNode;
  private owlBus!: GainNode;
  private birdBus!: GainNode;
  private birdTimer = 4;
  private owlTimer = 15;
  private paramTimer = 0;
  private swell = 0;
  private lastPhase = "";
  private disposed = false;
  private paused = false;
  private readonly start = () => this.init();

  constructor(private time: () => TimeOfDay | undefined) {
    addEventListener("pointerdown", this.start, { once: true });
    addEventListener("keydown", this.start, { once: true });
  }

  private init(): void {
    removeEventListener("pointerdown", this.start);
    removeEventListener("keydown", this.start);
    if (this.disposed || this.ac) return;
    try {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      const ac = new Ctor();
      void ac.resume();
      this.ac = ac;
      this.master = ac.createGain();
      this.master.gain.value = 0;
      this.master.connect(ac.destination);
      this.master.gain.setTargetAtTime(0.55, ac.currentTime, 1.5);
      this.buildWind(ac);
      this.buildCrickets(ac);
      this.buildDrone(ac);
      this.birdBus = ac.createGain();
      this.birdBus.gain.value = 0.5;
      this.birdBus.connect(this.master);
      this.buildOwlBus(ac);
    } catch (err) {
      console.warn("[env] ambience audio unavailable", err);
      this.ac = null;
    }
  }

  private noiseBuffer(ac: AudioContext, seconds: number): AudioBuffer {
    const len = Math.floor(ac.sampleRate * seconds);
    const buf = ac.createBuffer(1, len, ac.sampleRate);
    const d = buf.getChannelData(0);
    // pink-ish noise (Paul Kellet)
    let b0 = 0,
      b1 = 0,
      b2 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + w * 0.099046;
      b1 = 0.963 * b1 + w * 0.2965164;
      b2 = 0.57 * b2 + w * 1.0526913;
      d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.2;
    }
    return buf;
  }

  private buildWind(ac: AudioContext): void {
    const src = ac.createBufferSource();
    src.buffer = this.noiseBuffer(ac, 5);
    src.loop = true;
    this.windFilter = ac.createBiquadFilter();
    this.windFilter.type = "bandpass";
    this.windFilter.frequency.value = 420;
    this.windFilter.Q.value = 0.6;
    this.windGain = ac.createGain();
    this.windGain.gain.value = 0.1;
    // slow gusts
    const lfo = ac.createOscillator();
    lfo.frequency.value = 0.11;
    const lfoDepth = ac.createGain();
    lfoDepth.gain.value = 220;
    lfo.connect(lfoDepth).connect(this.windFilter.frequency);
    const lfo2 = ac.createOscillator();
    lfo2.frequency.value = 0.07;
    const lfo2Depth = ac.createGain();
    lfo2Depth.gain.value = 0.04;
    lfo2.connect(lfo2Depth).connect(this.windGain.gain);
    src.connect(this.windFilter).connect(this.windGain).connect(this.master);
    src.start();
    lfo.start();
    lfo2.start();
  }

  private buildCrickets(ac: AudioContext): void {
    this.cricketGain = ac.createGain();
    this.cricketGain.gain.value = 0;
    this.cricketGain.connect(this.master);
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
      panner.connect(this.cricketGain);
      osc.start();
      pl.start();
      bl.start();
    };
    voice(4300, 29, 1.7, -0.6);
    voice(4650, 34, 2.3, 0.5);
    voice(3900, 24, 1.1, 0.1);
  }

  private buildDrone(ac: AudioContext): void {
    this.droneGain = ac.createGain();
    this.droneGain.gain.value = 0;
    const lp = ac.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 170;
    lp.connect(this.droneGain).connect(this.master);
    for (const [f, type, g] of [
      [55, "sawtooth", 0.5],
      [55.7, "sawtooth", 0.5],
      [82.4, "sine", 0.4],
      [27.5, "sine", 0.6],
    ] as const) {
      const o = ac.createOscillator();
      o.type = type;
      o.frequency.value = f;
      const gn = ac.createGain();
      gn.gain.value = g;
      o.connect(gn).connect(lp);
      o.start();
    }
    const lfo = ac.createOscillator();
    lfo.frequency.value = 0.08;
    const d = ac.createGain();
    d.gain.value = 40;
    lfo.connect(d).connect(lp.frequency);
    lfo.start();
  }

  private buildOwlBus(ac: AudioContext): void {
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
    lp.connect(this.master);
    lp.connect(delay);
    delay.connect(fb).connect(delay);
    delay.connect(this.master);
  }

  private chirp(): void {
    const ac = this.ac;
    if (!ac) return;
    const t0 = ac.currentTime + 0.02;
    const pan = ac.createStereoPanner();
    pan.pan.value = Math.random() * 1.6 - 0.8;
    pan.connect(this.birdBus);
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

  /** Silence wind, crickets and birds while the game is paused. */
  setPaused(p: boolean): void {
    if (p === this.paused) return;
    this.paused = p;
    const ac = this.ac;
    if (!ac || ac.state === "closed") return;
    void (p ? ac.suspend() : ac.resume()).catch(() => {});
  }

  update(dt: number): void {
    const ac = this.ac;
    const t = this.time();
    if (!ac || !t || ac.state === "closed") return;
    if (ac.state === "suspended" && !this.paused) void ac.resume();

    const night = t.nightFactor;
    const dayish = Math.max(0, 1 - night * 1.4);
    const nightish = Math.max(0, night * 1.25 - 0.25);

    if (t.phase !== this.lastPhase) {
      this.lastPhase = t.phase;
      if (t.phase === "night") this.swell = 1; // swell as night begins
    }
    this.swell = Math.max(0, this.swell - dt / 30);

    this.paramTimer -= dt;
    if (this.paramTimer <= 0) {
      this.paramTimer = 0.25;
      const now = ac.currentTime;
      this.windGain.gain.setTargetAtTime(0.07 + 0.05 * dayish, now, 0.8);
      this.cricketGain.gain.setTargetAtTime(0.05 * nightish, now, 1.2);
      this.droneGain.gain.setTargetAtTime(
        0.015 + 0.05 * night + 0.1 * this.swell,
        now,
        this.swell > 0.5 ? 2.5 : 3,
      );
    }

    if (dayish > 0.5) {
      this.birdTimer -= dt;
      if (this.birdTimer <= 0) {
        this.birdTimer = 2.5 + Math.random() * 7;
        this.chirp();
      }
    }
    if (nightish > 0.5) {
      this.owlTimer -= dt;
      if (this.owlTimer <= 0) {
        this.owlTimer = 20 + Math.random() * 30;
        this.hoot();
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    removeEventListener("pointerdown", this.start);
    removeEventListener("keydown", this.start);
    void this.ac?.close();
    this.ac = null;
  }
}
