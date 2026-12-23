/**
 * Thick fog that rolls in over the fields early in the night and does not lift again before the
 * sky pales: it only grows denser. env/horror.ts drives it; the environment reads `thick` every
 * frame, and what walks in the fog waits for it.
 */
export const fogBank = {
  /** 0 = none; 1 = the environment's thick fog; over 1 is denser still. */
  thick: 0,
};

const FOG = {
  /** Seconds into the night before it comes. */
  first: [45, 75],
  /** Seconds it takes to close in and, at dawn, to lift. */
  rise: 11,
  fall: 14,
  /** `thick` when it has just come in, and at the end of the night. */
  early: 0.65,
  late: 1.35,
};

let wait = 60;
let here = false;

const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** A new night: the air is clear for a while. */
export function liftFog(): void {
  here = false;
  wait = mix(FOG.first[0]!, FOG.first[1]!, Math.random());
}

/** Fog now. */
export function callFog(): void {
  here = true;
}

/** `u` is how much of the night has passed, or below 0 by day. True when the fog begins to roll in. */
export function updateFog(dt: number, u: number): boolean {
  let came = false;
  if (u < 0) here = false;
  else if (!here && (wait -= dt) <= 0) here = came = true;
  const want = here ? mix(FOG.early, FOG.late, Math.max(0, u)) : 0;
  const k = fogBank.thick;
  fogBank.thick =
    want > k
      ? Math.min(want, k + dt / FOG.rise)
      : Math.max(want, k - dt / FOG.fall);
  return came;
}
