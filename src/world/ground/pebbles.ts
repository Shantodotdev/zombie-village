import * as THREE from "three";
import { hash2 } from "./noise";

/**
 * A tile of river pebbles seen from above, packed at build time: rgb = colour with the shade in
 * the gaps, a = height (0 in the gaps, up to 1 on top).
 */
export function pebbleTexture(): THREE.DataTexture {
  const S = 512;
  const h = new Float32Array(S * S);
  const c = new Float32Array(S * S * 3);
  // muted greys and browns of flint, sandstone and slate, a few pale quartz ones
  const tones = [
    [0.135, 0.108, 0.068],
    [0.18, 0.138, 0.08],
    [0.105, 0.096, 0.072],
    [0.225, 0.16, 0.088],
    [0.15, 0.1, 0.054],
    [0.27, 0.232, 0.165],
  ];
  const N = 4200;
  for (let k = 0; k < N; k++) {
    const r = (n: number) => hash2(k, n, 61);
    const cx = r(1) * S;
    const cy = r(2) * S;
    // many small, few large; the large ones go down last and lie on top
    const t = k / N;
    const a = 3 + 5 * r(3) ** 2 + 15 * Math.pow(t, 9) * r(4);
    const b = a * (0.62 + 0.3 * r(5));
    const rot = r(6) * Math.PI;
    const co = Math.cos(rot);
    const si = Math.sin(rot);
    const top = 0.45 + 0.35 * r(7) + 0.2 * Math.pow(t, 5);
    const pick = r(8);
    const tone = tones[pick > 0.95 ? 5 : Math.floor(pick * 5.2) % 5];
    const l = 0.62 + 0.7 * r(9);
    const R = Math.ceil(a);
    const lump = r(10) * 6.28;
    for (let j = -R; j <= R; j++)
      for (let i = -R; i <= R; i++) {
        const u = (i * co + j * si) / a;
        const v = (-i * si + j * co) / b;
        const ang = Math.atan2(v, u);
        const q =
          (u * u + v * v) * (1 + 0.13 * Math.sin(ang * 3 + lump) + 0.05);
        if (q >= 1) continue;
        const y = top * Math.pow(1 - q, 0.55);
        const x0 = (((cx + i) | 0) + S) % S;
        const y0 = (((cy + j) | 0) + S) % S;
        const o = y0 * S + x0;
        if (y <= h[o]) continue;
        h[o] = y;
        const fleck = 0.88 + 0.24 * hash2(x0, y0, 62);
        // the rim sits in its neighbours' shade
        const s = l * fleck * (0.42 + 0.58 * Math.min(1, (1 - q) * 2.6));
        c[o * 3] = tone[0] * s;
        c[o * 3 + 1] = tone[1] * s;
        c[o * 3 + 2] = tone[2] * s;
      }
  }
  const data = new Uint8Array(S * S * 4);
  const enc = (v: number) =>
    Math.round(255 * Math.pow(Math.min(1, v), 1 / 2.2));
  for (let o = 0; o < S * S; o++) {
    data[o * 4] = enc(c[o * 3] || 0.03);
    data[o * 4 + 1] = enc(c[o * 3 + 1] || 0.024);
    data[o * 4 + 2] = enc(c[o * 3 + 2] || 0.016);
    data[o * 4 + 3] = Math.round(255 * h[o]);
  }
  const t = new THREE.DataTexture(data, S, S);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}
