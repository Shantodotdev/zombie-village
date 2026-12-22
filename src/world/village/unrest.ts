/**
 * How the lamps and lit windows misbehave as the night gets worse: the flames shiver, one here and
 * there goes out for a second or two and catches again, and now and then all of them sink together.
 * Only a brightness; no light is ever added or removed.
 */

/** Set by env/horror.ts. `level` is how bad the night is, `dip` 0..1 sinks every lamp. */
export const unrest = { level: 0, dip: 0 };

const hash = (n: number): number => {
  const s = Math.sin(n * 91.3458) * 47453.5453;
  return s - Math.floor(s);
};
const ramp = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Brightness (0..1) of lamp `i` right now, on top of its usual flicker. */
export function lampMood(i: number, time: number): number {
  const h = unrest.level;
  if (h < 0.02 && unrest.dip <= 0) return 1;
  // a shiver of a few beats a second, never a strobe
  const w =
    Math.sin(time * 5.1 + i * 2.7) * Math.sin(time * 3.3 + i * 1.9) +
    0.5 * Math.sin(time * 11.7 + i * 5.1) * Math.sin(time * 1.7 + i);
  let k = 1 - 0.3 * h * ramp(0, 1.1, w);
  // each lamp lives through its own row of short spells; in some of them it fails
  const span = 7 + 6 * hash(i + 3);
  const at = time / span + hash(i + 11);
  const spell = Math.floor(at);
  if (hash(spell * 7.13 + i * 31.7) < 0.42 * h * h) {
    const t = (at - spell) * span;
    const from = 1 + 3 * hash(spell + i * 3.3);
    const until = from + 0.9 + 1.4 * hash(spell * 1.9 + i);
    k *=
      1 - 0.95 * ramp(from, from + 0.18, t) * (1 - ramp(until, until + 0.7, t));
  }
  return k * (1 - 0.88 * unrest.dip);
}
