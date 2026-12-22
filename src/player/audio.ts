/** Tiny procedural Web Audio toolkit and the game's synthesised sound effects. */

let actx: AudioContext | null = null;
let master: GainNode | null = null;
let noiseBuf: AudioBuffer | null = null;

function ensure(): AudioContext | null {
  if (actx) return actx;
  try {
    const AC =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    actx = new AC();
    master = actx.createGain();
    master.gain.value = 0.9;
    const comp = actx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    master.connect(comp).connect(actx.destination);
    const len = actx.sampleRate * 2;
    noiseBuf = actx.createBuffer(1, len, actx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    let b = 0;
    for (let i = 0; i < len; i++) {
      // slightly pinkish noise
      b = b * 0.5 + (Math.random() * 2 - 1) * 0.5;
      d[i] = b * 1.4;
    }
  } catch {
    actx = null;
  }
  return actx;
}

/** Call from a user gesture (click) to unlock audio. */
export function resumeAudio(): void {
  const c = ensure();
  if (c && c.state === "suspended") void c.resume().catch(() => {});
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
  const c = ensure();
  if (!c || !master || !noiseBuf || c.state !== "running") return;
  try {
    const t0 = c.currentTime + (o.delay ?? 0);
    const src = c.createBufferSource();
    src.buffer = noiseBuf;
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
  const c = ensure();
  if (!c || !master || c.state !== "running") return;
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

export const sfx = {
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
