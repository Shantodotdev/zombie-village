/**
 * Sheet lightning far beyond the forest. It lights the sky and the fog, so whatever stands in
 * between shows as a black shape. Two soft swells and a slow fade, never a flicker.
 */
export const storm = {
  /** 0..1, read by the environment every frame. */
  flash: 0,
  age: Infinity,
  power: 0,
};

export function strikeFar(power: number): void {
  storm.age = 0;
  storm.power = power;
}

const bump = (t: number, at: number, rise: number, fall: number): number =>
  t < at - rise ? 0 : t < at ? 1 - (at - t) / rise : Math.exp(-(t - at) / fall);

export function updateStorm(dt: number): void {
  if (storm.age > 3) {
    storm.flash = 0;
    return;
  }
  storm.age += dt;
  const t = storm.age;
  storm.flash =
    storm.power *
    Math.max(0.55 * bump(t, 0.1, 0.1, 0.16), bump(t, 0.55, 0.14, 0.5));
}

export function calmStorm(): void {
  storm.age = Infinity;
  storm.flash = 0;
}
