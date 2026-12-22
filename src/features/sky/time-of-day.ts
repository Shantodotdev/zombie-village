import * as THREE from "three";
import type { EventBus } from "../../core/events";
import type { DayPhase, TimeOfDay } from "../../core/types";
import {
  DAWN_LENGTH,
  DAY_LENGTH,
  DUSK_LENGTH,
  NIGHT_LENGTH,
} from "../../core/config";

const DEG = Math.PI / 180;

const LENGTHS: Record<DayPhase, number> = {
  day: DAY_LENGTH,
  dusk: DUSK_LENGTH,
  night: NIGHT_LENGTH,
  dawn: DAWN_LENGTH,
};
const NEXT: Record<DayPhase, DayPhase> = {
  day: "dusk",
  dusk: "night",
  night: "dawn",
  dawn: "day",
};

export function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}
/** GLSL-style smoothstep; edges may be reversed. */
export function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

// Sun elevation (degrees) over the day: quadratic through (0,E0) (PEAK_U,EP) (1,E1).
const E0 = 32; // mid-morning at the start of the day
const EP = 62;
const E1 = 18;
const PEAK_U = 0.45;
const QA = (EP - E0 - PEAK_U * (E1 - E0)) / (PEAK_U * PEAK_U - PEAK_U);
const QB = E1 - E0 - QA;
const ELEV_DUSK_END = -6;
const NIGHT_DEPTH = 44; // how far below the horizon the sun sinks at midnight

function sunElevation(phase: DayPhase, u: number): number {
  switch (phase) {
    case "day":
      return E0 + QA * u * u + QB * u;
    case "dusk":
      return lerp(E1, ELEV_DUSK_END, u);
    case "night":
      return ELEV_DUSK_END - NIGHT_DEPTH * Math.sin(Math.PI * u);
    case "dawn":
      return lerp(ELEV_DUSK_END, E0, u);
  }
}

function sunAzimuth(phase: DayPhase, u: number): number {
  switch (phase) {
    case "day":
      return 100 + 150 * u;
    case "dusk":
      return 250 + 25 * u;
    case "night":
      return 275 + 165 * u;
    case "dawn":
      return 440 + 20 * u;
  }
}

/**
 * Moon elevation (degrees). It comes up over the trees as dusk ends, climbs quickly and then
 * rides low, so it stays in view above the roofs for most of the night. Its azimuth is
 * opposite the sun: up in the east along the river, over the village, down in the west.
 */
const MOON_EDGE = 5;
const MOON_PEAK = 35;
function moonElevation(phase: DayPhase, u: number): number {
  switch (phase) {
    case "day":
      return -sunElevation(phase, u);
    case "dusk":
      return lerp(-E1, MOON_EDGE, u);
    case "night":
      return lerp(MOON_PEAK, MOON_EDGE, (1 - Math.sin(Math.PI * u)) ** 2);
    case "dawn":
      return lerp(MOON_EDGE, -E0, u);
  }
}

/** Owns the TimeOfDay state machine. */
export class TimeSystem {
  readonly state: TimeOfDay;
  constructor(private events: EventBus) {
    this.state = {
      phase: "day",
      phaseTime: 0,
      phaseLength: LENGTHS.day,
      nightFactor: 0,
      horror: 0,
      sunDir: new THREE.Vector3(),
      moonDir: new THREE.Vector3(),
      nightNumber: 0,
      timeScale: 1,
      skipTo: (p) => this.enter(p),
    };
    this.evaluate();
  }

  update(dt: number): void {
    const t = this.state;
    t.phaseTime += dt * t.timeScale;
    let guard = 0;
    while (t.phaseTime >= t.phaseLength && guard++ < 8) {
      const carry = t.phaseTime - t.phaseLength;
      this.enter(NEXT[t.phase]);
      t.phaseTime = carry;
    }
    if (t.phaseTime > t.phaseLength) t.phaseTime = t.phaseLength;
    this.evaluate();
  }

  private enter(phase: DayPhase): void {
    const t = this.state;
    t.phase = phase;
    t.phaseTime = 0;
    t.phaseLength = LENGTHS[phase];
    if (phase === "night") t.nightNumber++;
    this.evaluate();
    try {
      this.events.emit("phase-changed", {
        phase,
        nightNumber: t.nightNumber,
      });
      if (phase === "dawn" && t.nightNumber > 0)
        this.events.emit("night-survived", { nightNumber: t.nightNumber });
    } catch (err) {
      console.error("[env] phase event handler failed", err);
    }
  }

  private evaluate(): void {
    const t = this.state;
    const u = clamp01(t.phaseTime / t.phaseLength);
    const el = sunElevation(t.phase, u) * DEG;
    const az = sunAzimuth(t.phase, u) * DEG;
    const ce = Math.cos(el);
    t.sunDir.set(ce * Math.sin(az), Math.sin(el), ce * Math.cos(az));
    const me = moonElevation(t.phase, u) * DEG;
    const mc = Math.cos(me);
    t.moonDir.set(-mc * Math.sin(az), Math.sin(me), -mc * Math.cos(az));
    t.nightFactor =
      t.phase === "day"
        ? 0
        : t.phase === "night"
          ? 1
          : t.phase === "dusk"
            ? smoothstep(0, 1, u)
            : 1 - smoothstep(0, 1, u);
    const base = Math.min(0.3, 0.08 * Math.max(0, t.nightNumber - 1));
    t.horror =
      t.phase === "night"
        ? base + (1 - base) * smoothstep(0.02, 0.88, u)
        : t.phase === "dawn"
          ? 1 - smoothstep(0, 0.6, u)
          : 0;
  }
}
