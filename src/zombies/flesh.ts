import * as THREE from "three";

/** Materials of the dead: raw flesh, plain copies for bodies at rest, and burning away in the sun. */

function fleshPicture(): THREE.Texture {
  const S = 512;
  const c = document.createElement("canvas");
  c.width = c.height = S;
  const g = c.getContext("2d")!;
  g.clearRect(0, 0, S, S);
  const R = Math.random;
  const H = S / 2;
  // ---- cross-section, lower left (v grows upwards, the canvas downwards)
  {
    const cx = H / 2;
    const cy = S - H / 2;
    g.save();
    g.beginPath();
    g.rect(0, H, H, H);
    g.clip();
    g.fillStyle = "#3d0705";
    g.fillRect(0, H, H, H);
    // muscle in bundles
    for (let i = 0; i < 340; i++) {
      const a = R() * 6.28;
      const r = Math.sqrt(R()) * 118;
      const x = cx + Math.cos(a) * r;
      const y = cy + Math.sin(a) * r;
      const k = 3 + R() * 10;
      g.fillStyle = `rgba(${90 + R() * 75},${8 + R() * 20},${8 + R() * 14},0.55)`;
      g.beginPath();
      g.ellipse(x, y, k, k * (0.4 + R() * 0.5), a, 0, 6.28);
      g.fill();
      g.strokeStyle = "rgba(20,1,1,0.55)";
      g.lineWidth = 1.2;
      g.stroke();
    }
    // sinews, vessels
    for (let i = 0; i < 26; i++) {
      const a = R() * 6.28;
      const r = 25 + R() * 75;
      g.fillStyle = R() < 0.5 ? "rgba(190,150,125,0.6)" : "rgba(12,0,0,0.9)";
      g.beginPath();
      g.arc(cx + Math.cos(a) * r, cy + Math.sin(a) * r, 1.5 + R() * 4, 0, 6.28);
      g.fill();
    }
    // a thin ring of fat under the skin
    for (let i = 0; i < 200; i++) {
      const a = (i / 200) * 6.28;
      const r = 108 + R() * 7;
      g.fillStyle = `rgba(${150 + R() * 50},${95 + R() * 40},${60 + R() * 25},0.5)`;
      g.beginPath();
      g.arc(cx + Math.cos(a) * r, cy + Math.sin(a) * r, 2 + R() * 3.5, 0, 6.28);
      g.fill();
    }
    // blood over all of it
    for (let i = 0; i < 60; i++) {
      const a = R() * 6.28;
      const r = R() * 118;
      const k = 8 + R() * 24;
      const x = cx + Math.cos(a) * r;
      const y = cy + Math.sin(a) * r;
      const q = g.createRadialGradient(x, y, 1, x, y, k);
      q.addColorStop(0, "rgba(48,2,2,0.8)");
      q.addColorStop(1, "rgba(48,2,2,0)");
      g.fillStyle = q;
      g.fillRect(x - k, y - k, 2 * k, 2 * k);
    }
    g.restore();
  }
  // ---- bone, lower right
  g.fillStyle = "#7d5f47";
  g.fillRect(H, H, H, H);
  for (let i = 0; i < 150; i++) {
    g.fillStyle = `rgba(${90 + R() * 60},${20 + R() * 30},${12 + R() * 18},${0.15 + R() * 0.4})`;
    g.fillRect(H + R() * H, H + R() * H, 2 + R() * 10, 6 + R() * 40);
  }
  // ---- blood running down, upper half: v = 0.52 is the wound, 0.99 the far end
  {
    const img = g.createImageData(S, H);
    const runs: { x: number; w: number; l: number }[] = [];
    for (let i = 0; i < 34; i++)
      runs.push({
        x: R() * S,
        w: 5 + R() * 15,
        l: 0.3 + R() ** 1.6 * 0.75,
      });
    for (let y = 0; y < H; y++) {
      const v = 1 - y / H; // 0 at the wound
      for (let x = 0; x < S; x++) {
        let a =
          v < 0.2 + 0.05 * Math.sin(x * 0.0736) + 0.03 * Math.sin(x * 0.172)
            ? 1
            : 0;
        for (const r of runs) {
          let d = Math.abs(x - r.x - Math.sin(v * 9 + r.x) * 4);
          d = Math.min(d, S - d);
          const bulb = v > r.l - 0.06 ? 1.25 : 0.55 + 0.5 * (1 - v);
          if (v < r.l && d < r.w * bulb) a = 1;
        }
        const n = R();
        const o = (y * S + x) * 4;
        img.data[o] = 58 + n * 16;
        img.data[o + 1] = 4 + n * 3;
        img.data[o + 2] = 4 + n * 3;
        img.data[o + 3] = a * 255;
      }
    }
    // the canvas starts at the top, v = 1
    g.putImageData(img, 0, 0);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

let flesh: THREE.MeshStandardMaterial | null = null;

/** Wet red under a blue sky comes out purple: no reflection of it, and its light without the blue. */
export function noSkyShine(sh: { fragmentShader: string }): void {
  sh.fragmentShader = sh.fragmentShader
    .replace(
      "#include <lights_fragment_maps>",
      `#include <lights_fragment_maps>
irradiance = vec3(dot(irradiance, vec3(0.333)));
radiance = vec3(0.0);`,
    )
    .replace(
      "#include <lights_physical_fragment>",
      "#include <lights_physical_fragment>\nmaterial.specularColor *= 0.4; material.specularColorBlended *= 0.4;",
    );
}

export function fleshMaterial(): THREE.MeshStandardMaterial {
  if (flesh) return flesh;
  flesh = new THREE.MeshStandardMaterial({
    map: fleshPicture(),
    alphaTest: 0.5,
    side: THREE.DoubleSide,
    roughness: 0.38, // wet
    metalness: 0,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
  });
  flesh.name = "flesh";
  flesh.onBeforeCompile = noSkyShine;
  flesh.customProgramCacheKey = () => "flesh";
  return flesh;
}

/** Plain twin of a material, so that three need not swap shaders between skinned and still. */
const twins = new WeakMap<THREE.Material, THREE.Material>();
export function stillMaterial(m: THREE.Material): THREE.Material {
  let t = twins.get(m);
  if (!t) {
    twins.set(m, (t = m.clone()));
    // three does not copy these two
    if (Object.hasOwn(m, "onBeforeCompile")) {
      t.onBeforeCompile = m.onBeforeCompile;
      t.customProgramCacheKey = m.customProgramCacheKey;
    }
  }
  return t;
}

export interface Burn {
  /** 0..1: turned to ash and gone. */
  value: number;
  /** 0..1: blackened. */
  char: { value: number };
  /** 0..1: how much of it still glows. */
  glow: { value: number };
}
export const newBurn = (): Burn => ({
  value: 0,
  char: { value: 0 },
  glow: { value: 0 },
});

/** A copy that chars, glows at the edges and is eaten away as `burn` goes from 0 to 1. */
export function burningMaterial(
  m: THREE.Material,
  burn: Burn,
): THREE.MeshStandardMaterial {
  const b = m.clone() as THREE.MeshStandardMaterial;
  b.side = THREE.DoubleSide;
  // three copies neither of these two
  const own = Object.hasOwn(m, "onBeforeCompile") ? m : null;
  b.onBeforeCompile = (sh, gl) => {
    own?.onBeforeCompile(sh, gl);
    sh.uniforms.uBurn = burn;
    sh.uniforms.uChar = burn.char;
    sh.uniforms.uGlow = burn.glow;
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vAsh;")
      .replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvAsh = position;",
      );
    sh.fragmentShader = sh.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
varying vec3 vAsh;
uniform float uBurn;
uniform float uChar;
uniform float uGlow;
float ah(vec3 p){ p = fract(p*0.3183099+vec3(.1,.2,.3)); p*=17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
float an(vec3 x){ vec3 i=floor(x); vec3 f=fract(x); f=f*f*(3.0-2.0*f);
  return mix(mix(mix(ah(i),ah(i+vec3(1,0,0)),f.x),mix(ah(i+vec3(0,1,0)),ah(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(ah(i+vec3(0,0,1)),ah(i+vec3(1,0,1)),f.x),mix(ah(i+vec3(0,1,1)),ah(i+vec3(1,1,1)),f.x),f.y),f.z); }
float ashEdge = 0.0;
float coalGlow = 0.0;`,
      )
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
{
  // black spreads in patches; where it has just been, and in the cracks, it glows
  float w = an(vAsh*5.0)*0.65 + an(vAsh*17.0)*0.35;
  float c = smoothstep(w*0.85, w*0.85 + 0.2, uChar*1.12);
  float grain = an(vAsh*60.0);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.017,0.014,0.013)*(0.4 + 1.3*grain), c*0.97);
  float crack = smoothstep(0.055, 0.0, abs(an(vAsh*31.0 + 3.0*an(vAsh*9.0)) - 0.5));
  coalGlow = (crack*c*smoothstep(0.45, 0.8, an(vAsh*8.0 + 5.0)) + 0.5*c*(1.0 - c)) * uGlow;
  float n = an(vAsh*7.0)*0.6 + an(vAsh*23.0)*0.3 + an(vAsh*61.0)*0.1;
  float eaten = uBurn*1.5 - 0.55;
  if (n < eaten) discard;
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.012,0.01,0.009), smoothstep(n - 0.25, n + 0.05, uBurn*1.7));
  ashEdge = smoothstep(eaten + 0.07, eaten, n) * step(0.02, uBurn);
}`,
      )
      .replace(
        "#include <emissivemap_fragment>",
        "#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(5.0,1.3,0.18) * ashEdge + vec3(0.55,0.085,0.006) * coalGlow;",
      );
  };
  b.customProgramCacheKey = () =>
    own ? "ash-" + own.customProgramCacheKey() : "ash";
  return b;
}
