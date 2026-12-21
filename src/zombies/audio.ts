import type * as THREE from "three";

interface VoiceSpec {
  f0: number;
  f1: number;
  f2?: number;
  dur: number;
  vol: number;
  rasp: number;
  formA: number;
  formB: number;
  attack?: number;
  jitter?: number;
}

/**
 * Procedurally synthesised, positional zombie voices (Web Audio). Created lazily, started only after
 * a user gesture. A voice = sawtooth + vibrato + noise -> two formant band-passes -> grit -> envelope -> panner.
 */
export class ZombieAudio {
  private ac: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private shaper: WaveShaperNode | null = null;
  private voices = 0;
  private static readonly MAX_VOICES = 10;
  private unlock = () => this.start();

  constructor(private camera: THREE.Camera) {
    for (const ev of ["pointerdown", "keydown", "click", "touchstart"])
      addEventListener(ev, this.unlock, { capture: true });
  }

  private start(): void {
    try {
      if (!this.ac) {
        const AC =
          window.AudioContext ??
          (window as unknown as { webkitAudioContext: typeof AudioContext })
            .webkitAudioContext;
        if (!AC) return;
        const ac = new AC();
        this.ac = ac;
        const comp = ac.createDynamicsCompressor();
        comp.threshold.value = -14;
        comp.ratio.value = 6;
        this.master = ac.createGain();
        this.master.gain.value = 0.9;
        this.master.connect(comp).connect(ac.destination);
        // noise buffer
        const len = ac.sampleRate * 2;
        const buf = ac.createBuffer(1, len, ac.sampleRate);
        const d = buf.getChannelData(0);
        let b0 = 0;
        for (let i = 0; i < len; i++) {
          const w = Math.random() * 2 - 1;
          b0 = 0.97 * b0 + 0.03 * w; // brown-ish
          d[i] = (w * 0.5 + b0 * 6) * 0.6;
        }
        this.noise = buf;
        const sh = ac.createWaveShaper();
        const curve = new Float32Array(256);
        for (let i = 0; i < 256; i++) {
          const x = (i / 255) * 2 - 1;
          curve[i] = Math.tanh(x * 2.6);
        }
        sh.curve = curve;
        this.shaper = sh;
      }
      if (this.ac.state === "suspended") void this.ac.resume();
      if (this.ac.state === "running") {
        for (const ev of ["pointerdown", "keydown", "click", "touchstart"])
          removeEventListener(ev, this.unlock, { capture: true });
      }
    } catch {
      /* audio unavailable */
    }
  }

  get ready(): boolean {
    return !!this.ac && this.ac.state === "running";
  }

  /** Keep the listener on the camera. */
  update(): void {
    const ac = this.ac;
    if (!ac || ac.state !== "running") return;
    const l = ac.listener;
    const e = this.camera.matrixWorld.elements;
    if (l.positionX) {
      l.positionX.value = e[12]!;
      l.positionY.value = e[13]!;
      l.positionZ.value = e[14]!;
      l.forwardX.value = -e[8]!;
      l.forwardY.value = -e[9]!;
      l.forwardZ.value = -e[10]!;
      l.upX.value = e[4]!;
      l.upY.value = e[5]!;
      l.upZ.value = e[6]!;
    }
  }

  private voice(x: number, y: number, z: number, s: VoiceSpec): void {
    const ac = this.ac;
    if (
      !ac ||
      ac.state !== "running" ||
      !this.master ||
      !this.noise ||
      !this.shaper
    )
      return;
    if (this.voices >= ZombieAudio.MAX_VOICES) return;
    this.voices++;
    const t = ac.currentTime;
    const end = t + s.dur;

    const osc = ac.createOscillator();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(s.f0, t);
    osc.frequency.linearRampToValueAtTime(s.f1, t + s.dur * 0.5);
    osc.frequency.linearRampToValueAtTime(s.f2 ?? s.f1 * 0.85, end);
    const lfo = ac.createOscillator();
    lfo.frequency.value = 4 + Math.random() * 5;
    const lg = ac.createGain();
    lg.gain.value = s.f0 * (s.jitter ?? 0.05);
    lfo.connect(lg).connect(osc.frequency);

    const nz = ac.createBufferSource();
    nz.buffer = this.noise;
    nz.loop = true;
    nz.playbackRate.value = 0.7 + Math.random() * 0.6;
    const ng = ac.createGain();
    ng.gain.value = s.rasp;

    const mix = ac.createGain();
    osc.connect(mix);
    nz.connect(ng).connect(mix);

    const sum = ac.createGain();
    sum.gain.value = 1;
    const mkFormant = (f: number, q: number, gain: number) => {
      const b = ac.createBiquadFilter();
      b.type = "bandpass";
      b.frequency.setValueAtTime(f * 0.85, t);
      b.frequency.linearRampToValueAtTime(f * 1.1, t + s.dur * 0.5);
      b.frequency.linearRampToValueAtTime(f * 0.9, end);
      b.Q.value = q;
      const g = ac.createGain();
      g.gain.value = gain;
      mix.connect(b).connect(g).connect(sum);
    };
    mkFormant(s.formA, 4, 1.6);
    mkFormant(s.formB, 7, 1.1);
    const low = ac.createBiquadFilter();
    low.type = "lowpass";
    low.frequency.value = 220;
    const lowG = ac.createGain();
    lowG.gain.value = 0.7;
    mix.connect(low).connect(lowG).connect(sum);

    const shaper = ac.createWaveShaper();
    shaper.curve = this.shaper.curve;
    const env = ac.createGain();
    const atk = s.attack ?? 0.09;
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(s.vol, t + atk);
    env.gain.setValueAtTime(s.vol, t + Math.max(atk, s.dur * 0.55));
    env.gain.exponentialRampToValueAtTime(0.0001, end);

    const pan = ac.createPanner();
    pan.panningModel = "equalpower";
    pan.distanceModel = "inverse";
    pan.refDistance = 3;
    pan.maxDistance = 90;
    pan.rolloffFactor = 1.35;
    if (pan.positionX) {
      pan.positionX.value = x;
      pan.positionY.value = y;
      pan.positionZ.value = z;
    }
    sum.connect(shaper).connect(env).connect(pan).connect(this.master);

    osc.start(t);
    lfo.start(t);
    nz.start(t);
    const stopAt = end + 0.1;
    osc.stop(stopAt);
    lfo.stop(stopAt);
    nz.stop(stopAt);
    osc.onended = () => {
      this.voices--;
      try {
        pan.disconnect();
      } catch {
        /* ignore */
      }
    };
  }

  groan(x: number, y: number, z: number, kind: string, chasing: boolean): void {
    const r = Math.random();
    const loud = chasing ? 1.0 : 0.65;
    if (kind === "runner") {
      this.voice(x, y, z, {
        f0: 130 + r * 40,
        f1: 170 + r * 40,
        f2: 110,
        dur: 0.6 + r * 0.5,
        vol: 0.55 * loud,
        rasp: 0.5,
        formA: 650,
        formB: 1500,
        jitter: 0.07,
      });
    } else if (kind === "crawler") {
      this.voice(x, y, z, {
        f0: 80 + r * 20,
        f1: 100 + r * 20,
        f2: 62,
        dur: 1.0 + r * 0.8,
        vol: 0.55 * loud,
        rasp: 0.75,
        formA: 420,
        formB: 900,
        jitter: 0.09,
        attack: 0.18,
      });
    } else {
      this.voice(x, y, z, {
        f0: 95 + r * 30,
        f1: 120 + r * 30,
        f2: 65,
        dur: 1.0 + r * 0.9,
        vol: 0.6 * loud,
        rasp: 0.4,
        formA: 520,
        formB: 1150,
        jitter: 0.06,
        attack: 0.16,
      });
    }
  }

  scream(x: number, y: number, z: number, kind: string): void {
    const base = kind === "crawler" ? 200 : kind === "runner" ? 330 : 260;
    this.voice(x, y, z, {
      f0: base,
      f1: base * 1.9,
      f2: base * 1.2,
      dur: 1.35,
      vol: 0.95,
      rasp: 0.35,
      formA: 820,
      formB: 1900,
      jitter: 0.045,
      attack: 0.07,
    });
    this.voice(x, y, z, {
      f0: base * 0.5,
      f1: base * 0.8,
      f2: base * 0.45,
      dur: 1.4,
      vol: 0.6,
      rasp: 0.6,
      formA: 500,
      formB: 1200,
      jitter: 0.06,
      attack: 0.1,
    });
  }

  attack(x: number, y: number, z: number): void {
    this.voice(x, y, z, {
      f0: 150,
      f1: 110,
      f2: 80,
      dur: 0.45,
      vol: 0.7,
      rasp: 0.6,
      formA: 600,
      formB: 1300,
      jitter: 0.08,
      attack: 0.04,
    });
  }

  hurt(x: number, y: number, z: number): void {
    this.voice(x, y, z, {
      f0: 170,
      f1: 120,
      f2: 90,
      dur: 0.38,
      vol: 0.65,
      rasp: 0.5,
      formA: 700,
      formB: 1500,
      jitter: 0.08,
      attack: 0.03,
    });
  }

  death(x: number, y: number, z: number): void {
    this.voice(x, y, z, {
      f0: 140,
      f1: 80,
      f2: 38,
      dur: 1.5,
      vol: 0.7,
      rasp: 0.7,
      formA: 480,
      formB: 1000,
      jitter: 0.1,
      attack: 0.05,
    });
  }

  dispose(): void {
    for (const ev of ["pointerdown", "keydown", "click", "touchstart"])
      removeEventListener(ev, this.unlock, { capture: true });
    try {
      void this.ac?.close();
    } catch {
      /* ignore */
    }
  }
}
