/** Small deterministic value-noise helpers (CPU side). */

export function hash2(ix: number, iz: number, seed = 0): number {
  let h =
    Math.imul(ix | 0, 374761393) +
    Math.imul(iz | 0, 668265263) +
    Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

export function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Value noise in [0,1). */
export function valueNoise(x: number, z: number, seed = 0): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uz = fz * fz * fz * (fz * (fz * 6 - 15) + 10);
  const a = hash2(ix, iz, seed);
  const b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed);
  const d = hash2(ix + 1, iz + 1, seed);
  return mix(mix(a, b, ux), mix(c, d, ux), uz);
}

/** Fractal noise, roughly in [-1, 1]. */
export function fbm(x: number, z: number, octaves: number, seed = 0): number {
  let amp = 1;
  let sum = 0;
  let norm = 0;
  let fx = x;
  let fz = z;
  for (let i = 0; i < octaves; i++) {
    sum += (valueNoise(fx, fz, seed + i * 17) * 2 - 1) * amp;
    norm += amp;
    amp *= 0.5;
    // rotate + scale a little each octave to hide the lattice
    const nx = fx * 1.94 + fz * 0.34 + 11.3;
    const nz = fz * 1.94 - fx * 0.34 - 7.1;
    fx = nx;
    fz = nz;
  }
  return sum / norm;
}

/** Tileable value-noise lattice sampled into a Float32Array (size x size), values in [0,1]. */
export function tileableNoise(size: number, lattice: number, seed: number) {
  const out = new Float32Array(size * size);
  const lat = new Float32Array(lattice * lattice);
  for (let i = 0; i < lat.length; i++) lat[i] = hash2(i, seed * 31 + 5, seed);
  const at = (x: number, y: number) =>
    lat[
      (((y % lattice) + lattice) % lattice) * lattice +
        (((x % lattice) + lattice) % lattice)
    ];
  for (let j = 0; j < size; j++) {
    const fy = (j / size) * lattice;
    const iy = Math.floor(fy);
    const ty = fy - iy;
    const sy = ty * ty * (3 - 2 * ty);
    for (let i = 0; i < size; i++) {
      const fx = (i / size) * lattice;
      const ix = Math.floor(fx);
      const tx = fx - ix;
      const sx = tx * tx * (3 - 2 * tx);
      out[j * size + i] = mix(
        mix(at(ix, iy), at(ix + 1, iy), sx),
        mix(at(ix, iy + 1), at(ix + 1, iy + 1), sx),
        sy,
      );
    }
  }
  return out;
}
