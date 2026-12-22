import type * as THREE from "three";
import { alarm, sense } from "../audio/dread";
import {
  duck,
  ear,
  liveContext,
  mixer,
  moveEar,
  pinkNoise,
  play,
  within,
} from "../audio/engine";

/**
 * How far off (m) each sound of theirs is lost: the dead are heard when they are near, not from
 * across the village. A chase carries further than a shuffle, but no sound of theirs is loud.
 */
const REACH = {
  walk: 14,
  run: 19,
  drag: 11,
  bent: 13,
  groan: 18,
  chase: 24,
  scream: 34,
  blow: 20,
  hurt: 32,
  bones: 12,
};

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
 * Positional voices of the dead: recordings, varied in pitch and speed by kind. If a recording is
 * missing, a voice is synthesised: sawtooth + vibrato + noise -> two formant band-passes -> grit ->
 * envelope -> panner.
 */
export class ZombieAudio {
  private noise: AudioBuffer | null = null;
  private curve: Float32Array<ArrayBuffer> | null = null;
  private voices = 0;
  private static readonly MAX_VOICES = 10;

  constructor(private camera: THREE.Camera) {}

  get ready(): boolean {
    return !!liveContext();
  }

  /** Keep the listener on the camera. */
  update(): void {
    moveEar(this.camera.matrixWorld.elements);
  }

  /** One of the dead, `d` metres away, is chasing: raises the tension. Call every frame for each. */
  sense(d: number): void {
    sense(d);
  }

  private voice(x: number, y: number, z: number, s: VoiceSpec): void {
    const ac = liveContext();
    const out = mixer()?.effects;
    if (!ac || !out || this.voices >= ZombieAudio.MAX_VOICES) return;
    if (this.noise?.sampleRate !== ac.sampleRate) this.noise = pinkNoise(ac, 2);
    if (!this.curve) {
      this.curve = new Float32Array(256);
      for (let i = 0; i < 256; i++)
        this.curve[i] = Math.tanh(((i / 255) * 2 - 1) * 2.6);
    }
    const vol = s.vol * 0.35 * within(this.away(x, y, z), REACH.chase);
    if (vol < 0.004) return;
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
    shaper.curve = this.curve;
    const env = ac.createGain();
    const atk = s.attack ?? 0.09;
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(vol, t + atk);
    env.gain.setValueAtTime(vol, t + Math.max(atk, s.dur * 0.55));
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
    sum.connect(shaper).connect(env).connect(pan).connect(out);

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
    if (chasing) alarm(this.away(x, y, z));
    const loudest = chasing ? 0.3 : 0.2;
    const reach = chasing ? REACH.chase : REACH.groan;
    const at = { x, y, z };
    if (kind === "bent") {
      // clicks from deep in the throat, and now and then a joint that goes back into place
      play("croak", { at, gain: loudest * 1.15, reach, echo: 0.2 });
      if (Math.random() < 0.5)
        play("bones", {
          at,
          gain: 0.24,
          reach: REACH.bones,
          delay: 0.3 + Math.random() * 0.8,
        });
      return;
    }
    if (kind === "runner") {
      const name = chasing || Math.random() < 0.5 ? "z_chase" : "z_groan";
      if (play(name, { at, gain: loudest, reach, rate: 1.08 })) return;
    } else if (kind === "crawler") {
      if (play("z_rasp", { at, gain: loudest * 0.9, reach, rate: 0.95 }))
        return;
    } else {
      const name = chasing && Math.random() < 0.35 ? "z_chase" : "z_groan";
      if (play(name, { at, gain: loudest, reach, rate: 0.94 })) return;
    }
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
    const d = this.away(x, y, z);
    alarm(d * 0.5);
    if (d < 25) duck(0.35 * (1 - d / 25), 1.4);
    if (
      kind === "bent" &&
      play("shriek", {
        at: { x, y, z },
        gain: 0.28,
        reach: REACH.scream,
        echo: 0.25,
      })
    )
      return;
    const rate = kind === "runner" ? 1.12 : kind === "crawler" ? 0.86 : 0.97;
    if (
      play("z_scream", {
        at: { x, y, z },
        gain: 0.28,
        rate,
        reach: REACH.scream,
      })
    )
      return;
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

  /** Joints that go where they should not. */
  bones(at: THREE.Vector3, gain = 0.8): void {
    play("bones", { at, gain: gain * 0.4, reach: REACH.bones });
  }

  /**
   * A foot, or a hand, comes down there. These are what gives the dead away before they are seen,
   * so they are placed exactly and sound dull from behind a wall; but they are soft, softer than
   * the player's own, and only heard close by.
   */
  step(
    at: { x: number; y: number; z: number },
    gait: "walk" | "run" | "drag" | "bent",
    ground: "grass" | "dirt" | "wood" | "water",
    hidden: boolean,
  ): void {
    const r = Math.random;
    const o = {
      at,
      dull: hidden ? 0.8 : 0,
      crisp: 7,
      reach: REACH[gait],
      echo: 0.03,
    };
    const loud = (hidden ? 0.6 : 1) * (0.8 + r() * 0.4);
    const soft = ground === "wood" || ground === "water";
    const name = soft
      ? (`step_${ground}` as const)
      : gait === "run"
        ? (`run_${ground}` as const)
        : (`step_${ground}` as const);
    if (gait === "bent") {
      play("slap", { ...o, gain: 0.22 * loud });
      if (ground !== "dirt") play(name, { ...o, gain: 0.2 * loud, rate: 1.25 });
      return;
    }
    if (gait === "drag") {
      play(name, { ...o, gain: 0.28 * loud, rate: 0.62 });
      return;
    }
    play(name, {
      ...o,
      gain: (gait === "run" ? 0.55 : 0.34) * loud,
      rate: gait === "run" ? 0.96 : 0.84,
    });
    // the other foot is dragged after
    if (gait === "walk" && r() < 0.35)
      play(name, { ...o, gain: 0.16 * loud, rate: 0.58, delay: 0.2 });
  }

  attack(x: number, y: number, z: number): void {
    if (play("z_attack", { at: { x, y, z }, gain: 0.36, reach: REACH.blow }))
      return;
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
    if (play("z_hurt", { at: { x, y, z }, gain: 0.38, reach: REACH.hurt }))
      return;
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
    if (play("z_death", { at: { x, y, z }, gain: 0.4, reach: REACH.hurt }))
      return;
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

  private away(x: number, y: number, z: number): number {
    return Math.hypot(x - ear.x, y - ear.y, z - ear.z);
  }

  /** The context is shared with the rest of the game, so there is nothing to close. */
  dispose(): void {}
}
