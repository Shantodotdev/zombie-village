import * as THREE from "three";
import { noSkyShine } from "./flesh";

/** Long wet hair for the bent ones: thin strands that hang from the head bone, over the face too. */

const COUNT = 210;
const STEPS = 4;

function strands(over: boolean): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  const r = Math.random;
  const p = new THREE.Vector3();
  const out = new THREE.Vector3();
  const side = new THREE.Vector3();
  // hanging head first the hair falls away from the crown, else down past the chin
  const fall = over ? 1 : -1;
  for (let i = 0; i < COUNT; i++) {
    // round the head: 0 = the face; fewer there, so that something looks out between them
    let a = ((Math.floor(r() * 15) + 0.5) / 15) * Math.PI * 2 - Math.PI;
    a += (r() - 0.5) * 0.3; // in wet locks
    if (Math.abs(a) < 0.6 && r() < 0.8) a = Math.sign(a) * (0.6 + r() * 0.6);
    out.set(Math.sin(a), 0, Math.cos(a));
    side.set(out.z, 0, -out.x);
    const h = over ? 0.06 + r() * 0.08 : 0.12 + r() * 0.06;
    const len = (over ? 0.16 : 0.26) + r() ** 2 * 0.3;
    const lean = (r() - 0.5) * 0.12;
    const curl = (r() - 0.5) * 0.05;
    const spread = over ? 0.05 : 0;
    const w = 0.004 + r() * 0.007;
    const first = pos.length / 3;
    for (let k = 0; k <= STEPS; k++) {
      const t = k / STEPS;
      const y = h + fall * len * t;
      // over the round of the skull first, then straight down
      const rad = over
        ? 0.088 * (1 - t * 0.25) + spread * t * t
        : 0.045 + 0.052 * Math.min(1, t * 2.6) - 0.02 * t;
      p.copy(out).multiplyScalar(rad);
      p.addScaledVector(side, lean * t + curl * Math.sin(t * 5));
      p.y = y;
      p.z += 0.018;
      const half = w * (1 - 0.75 * t);
      for (const s of [-1, 1]) {
        pos.push(p.x + side.x * half * s, p.y, p.z + side.z * half * s);
        nor.push(out.x, 0.25, out.z);
      }
      if (k < STEPS) {
        const q = first + k * 2;
        idx.push(q, q + 1, q + 2, q + 1, q + 3, q + 2);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

let mat: THREE.MeshStandardMaterial | null = null;
const made = new Map<boolean, THREE.BufferGeometry>();

/** `over`: for a head that hangs upside down. */
export function veil(over: boolean): THREE.Mesh {
  mat ??= new THREE.MeshStandardMaterial({
    color: 0x0b0908,
    roughness: 0.75,
    side: THREE.DoubleSide,
  });
  // black hair under the sky would shine blue
  mat.onBeforeCompile = noSkyShine;
  mat.customProgramCacheKey = () => "veil";
  let g = made.get(over);
  if (!g) made.set(over, (g = strands(over)));
  const m = new THREE.Mesh(g, mat);
  m.name = "veil";
  m.receiveShadow = true;
  return m;
}
