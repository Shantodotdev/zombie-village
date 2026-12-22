/**
 * Thick fog that rolls in over the fields for a while and lifts again. env/horror.ts decides when;
 * the environment reads `thick` every frame, and what walks in the fog waits for it.
 */
export const fogBank = {
  /** 0..1. */
  thick: 0,
};

const FOG = {
  /** Seconds it takes to close in and to lift. */
  rise: 11,
  fall: 14,
  /** Seconds it stays, and the clear time between two, early and late in the night. */
  stay: [38, 62],
  gap: [105, 60],
};

let until = 0;
let next = 60;

const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** Clear air, and some time before the first one comes. */
export function liftFog(): void {
  until = 0;
  next = mix(45, 75, Math.random());
}

/** Fog now, for `seconds`. */
export function callFog(seconds: number): void {
  until = seconds;
}

/** `h` is how bad the night is, 0 by day. True when a bank begins to roll in. */
export function updateFog(dt: number, h: number): boolean {
  let came = false;
  if (h <= 0) until = 0;
  else if (until > 0) until -= dt;
  else if ((next -= dt) <= 0) {
    const vary = mix(0.75, 1.3, Math.random());
    until = FOG.rise + mix(FOG.stay[0]!, FOG.stay[1]!, h) * vary;
    next = FOG.fall + mix(FOG.gap[0]!, FOG.gap[1]!, h) * vary;
    came = true;
  }
  const step = until > 0 ? dt / FOG.rise : -dt / FOG.fall;
  fogBank.thick = Math.min(1, Math.max(0, fogBank.thick + step));
  return came;
}
