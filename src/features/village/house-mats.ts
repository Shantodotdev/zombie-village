import { HOUSES } from "../ground/layout";
import * as THREE from "three";
import type { Mats } from "./util";

/**
 * Weathered building materials. Vertex colours hold the real albedo; the scans only add
 * detail (their luminance, normalised by `avg`), so colours stay under control.
 *
 * Vertex attribute `aux` per material:
 *  plaster  x = metres above the wall foot, y = metres below the eave, z = house seed
 *  stone    x = metres above the ground
 *  timber   x = metres above the ground, y = age (0 fresh .. 1 silver), z = 1 for iron
 *  roofTile x = metres up from the eave, z = 1 for smooth pottery (no lichen)
 *  thatch   x = metres up from the eave, y = shade under the eaves, z = 1 for loose straw
 *  glass    x,y = window uv, z = seed
 */
export type HouseMatKind =
  "plaster" | "stone" | "timber" | "roofTile" | "thatch" | "ivy";

const NOISE = /* glsl */ `
varying vec3 vAux;
varying vec3 vHPos;
float hH(vec2 p){ p = fract(p * vec2(123.34, 345.45)); p += dot(p, p + 34.345); return fract(p.x * p.y); }
float hN(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hH(i), hH(i + vec2(1,0)), f.x), mix(hH(i + vec2(0,1)), hH(i + vec2(1,1)), f.x), f.y);
}
float hF(vec2 p){ return hN(p) * 0.52 + hN(p * 2.13 + 7.1) * 0.29 + hN(p * 4.31 + 3.7) * 0.19; }
vec3 hBump(vec3 N, float h){
  vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
  vec3 r1 = cross(sy, N), r2 = cross(N, sx);
  float det = dot(sx, r1);
  return normalize(abs(det) * N - sign(det) * (dFdx(h) * r1 + dFdy(h) * r2));
}
`;

const ALBEDO: Record<HouseMatKind, string> = {
  plaster: /* glsl */ `
    vec2 wu = vMapUv * 2.4;
    float sd = vAux.z * 17.3;
    float n1 = hF(wu * 0.8 + sd), n2 = hF(wu * 3.1 + sd), n3 = hF(wu * 11.0);
    float foot = vAux.x, eave = vAux.y;
    vec3 c = vColor.rgb * pow(lum, 0.55) * mix(0.86, 1.1, n1);
    // limewash laid on in brushed coats, older coats showing through
    c *= mix(vec3(1.0), vec3(1.03, 0.97, 0.86), smoothstep(0.4, 0.72, n2) * 0.55);
    // a repaired, fresher patch with a trowelled edge
    float rp = hF(wu * 0.42 + sd * 1.7 + 11.0) + (n2 - 0.5) * 0.06;
    float rep = smoothstep(0.655, 0.665, rp);
    c = mix(c, vColor.rgb * vec3(0.93, 0.92, 0.9) * mix(0.95, 1.08, n3), rep * 0.75);
    // rain: soot and algae washed down from the eaves in streaks
    float st = hF(vec2(wu.x * 4.5 + sd, wu.y * 0.3));
    float streak = smoothstep(0.38, 0.72, st) * exp(-eave * 0.55);
    c *= mix(vec3(1.0), vec3(0.42, 0.38, 0.3), clamp(streak * 0.95 + exp(-eave * 5.0) * 0.35, 0.0, 0.85));
    // rising damp, splashed mud and moss at the foot
    float wob = (n1 - 0.5) * 0.9 + (n2 - 0.5) * 0.4;
    float damp = 1.0 - smoothstep(0.1, 1.15, foot + wob);
    c = mix(c, c * vec3(0.6, 0.53, 0.41), damp * 0.8);
    float moss = smoothstep(0.5, 0.7, n2) * (1.0 - smoothstep(0.0, 0.55, foot + wob * 0.8));
    c = mix(c, vec3(0.095, 0.115, 0.04) * mix(0.7, 1.3, n3), moss * 0.7);
    // hairline cracks
    float cr = abs(hF(wu * vec2(1.5, 0.45) + sd + 31.0) - 0.5);
    float crack = (1.0 - smoothstep(0.0, 0.006, cr)) * smoothstep(0.56, 0.66, n1) * smoothstep(0.4, 0.6, n2) * (1.0 - rep);
    c *= 1.0 - crack * 0.4;
    // render fallen off the rubble wall
    float fall = hF(wu * 0.62 + sd * 2.3 + 5.0) + (n3 - 0.5) * 0.05 + (1.0 - smoothstep(0.0, 0.9, foot)) * 0.1;
    float hole = smoothstep(0.735, 0.747, fall) * (1.0 - rep);
    float rim = smoothstep(0.71, 0.735, fall) * (1.0 - hole) * (1.0 - rep);
    vec3 rub = texture2D(uRubble, wu / 1.7).rgb;
    c = mix(c * (1.0 - rim * 0.12), rub * vec3(0.62, 0.62, 0.6), hole);
    c *= 1.0 - smoothstep(0.735, 0.738, fall) * (1.0 - smoothstep(0.738, 0.765, fall)) * 0.6 * (1.0 - rep);
    gHole = hole;
    gBump = -hole * 0.02 + rep * 0.003 + n2 * 0.007 + n1 * 0.02 - crack * 0.004;
    diffuseColor.rgb = c;`,
  stone: /* glsl */ `
    vec2 wu = vHPos.xz * 0.8 + vHPos.y;
    vec2 sp = vHPos.xz + vHPos.y * vec2(0.6, 0.8);
    float n1 = hF(wu * 2.0 + vHPos.y * 1.7), n2 = hF(sp * 7.0);
    vec3 c = vColor.rgb * pow(lum, 0.9) * mix(0.82, 1.15, n1);
    float lich = smoothstep(0.62, 0.72, hF(sp * 5.0 + 4.0));
    c = mix(c, vec3(0.36, 0.36, 0.29) * mix(0.8, 1.15, n2), lich * 0.5);
    float moss = smoothstep(0.42, 0.66, n2 * 0.6 + n1 * 0.4) * (1.0 - smoothstep(0.02, 0.42, vAux.x + (n1 - 0.5) * 0.4));
    c = mix(c, vec3(0.075, 0.095, 0.03), moss * 0.75);
    c *= mix(0.62, 1.0, smoothstep(-0.05, 0.3, vAux.x + (n2 - 0.5) * 0.2));
    gBump = n2 * 0.006;
    diffuseColor.rgb = c;`,
  timber: /* glsl */ `
    vec3 chroma = sampledDiffuseColor.rgb / vec3(0.19, 0.069, 0.019) / max(lum, 0.05);
    float n1 = hF(vec2(vHPos.x + vHPos.z, vHPos.y * 0.8) * 3.0);
    vec3 c = vColor.rgb * pow(lum, 1.35) * mix(vec3(1.0), clamp(chroma, 0.6, 1.5), 0.15) * mix(0.75, 1.2, n1);
    c = mix(c, vec3(dot(c, vec3(0.3, 0.55, 0.15))) * vec3(1.08, 0.98, 0.87) * 1.08, vAux.y * 0.6);
    float wetf = 1.0 - smoothstep(0.0, 0.7, vAux.x + (n1 - 0.5) * 0.6);
    c *= mix(vec3(1.0), vec3(0.62, 0.64, 0.52), wetf * 0.8);
    c = mix(c, vec3(0.05, 0.044, 0.04) + vec3(0.05, 0.022, 0.01) * smoothstep(0.45, 0.7, n1), vAux.z);
    gIron = vAux.z;
    diffuseColor.rgb = c;`,
  roofTile: /* glsl */ `
    float up = vAux.x, pot = vAux.z;
    vec2 wu = vec2(vHPos.x + vHPos.z * 0.31, vHPos.z + vHPos.y);
    float n1 = hF(wu * 0.7), n2 = hF(wu * 6.0), n3 = hF(wu * 17.0);
    vec3 c = vColor.rgb * pow(lum, 0.7) * mix(0.78, 1.16, n1);
    c = mix(c, c * vec3(0.5, 0.47, 0.45), smoothstep(0.5, 0.75, n1 * 0.6 + n2 * 0.4) * 0.65);
    float lich = smoothstep(0.6, 0.68, n2 * 0.55 + n3 * 0.45) * smoothstep(0.35, 0.6, n1);
    c = mix(c, vec3(0.3, 0.3, 0.2), lich * 0.6 * (1.0 - pot));
    float moss = smoothstep(0.52, 0.66, n2 * 0.6 + n1 * 0.4) * (1.0 - smoothstep(0.3, 2.6, up));
    c = mix(c, vec3(0.085, 0.085, 0.034) * mix(0.7, 1.4, n3), moss * 0.7 * (1.0 - pot));
    diffuseColor.rgb = c;`,
  thatch: /* glsl */ `
    vec2 wu = vMapUv * THTILE;
    float n1 = hF(vHPos.xz * 0.45 + vHPos.y * 0.2), n2 = hF(vec2(wu.x * 5.0, wu.y * 0.55));
    float n3 = hF(vec2(wu.x * 34.0, wu.y * 1.6));
    float loose = vAux.z;
    vec3 c = vColor.rgb * mix(pow(lum, 0.75), 1.0, loose * 0.6);
    c *= mix(0.74, 1.2, n2) * mix(0.8, 1.2, n3);
    c *= mix(0.84, 1.14, hF(vHPos.xz * 0.9 + vHPos.y * 0.7 + 3.0));
    // rain-darkened streaks and weathered grey areas
    c = mix(c, vec3(dot(c, vec3(0.35, 0.5, 0.15))) * vec3(1.06, 0.95, 0.8), smoothstep(0.25, 0.85, n1) * 0.7 * (1.0 - loose));
    float moss = smoothstep(0.56, 0.72, n1 * 0.6 + n2 * 0.4) * (1.0 - loose);
    c = mix(c, vec3(0.11, 0.105, 0.045), moss * 0.35);
    // courses left by the thatcher's leggett
    float cs = fract((vAux.x + (n1 - 0.5) * 0.7 + (n2 - 0.5) * 0.16) / 0.62);
    c *= 1.0 - smoothstep(0.8, 1.0, cs) * 0.34 * smoothstep(0.35, 0.65, n2 * 0.5 + n1 * 0.5) * (1.0 - loose);
    c *= 1.0 - vAux.y;
    gBump = (n3 * 0.009 + n2 * 0.016) * (1.0 - loose);
    diffuseColor.rgb = c;`,
  ivy: /* glsl */ `
    diffuseColor.rgb = vColor.rgb;`,
};

const NORMAL: Partial<Record<HouseMatKind, string>> = {
  plaster: `mapN = mix(mapN, texture2D(uRubbleN, vMapUv * 2.4 / 1.7).xyz * 2.0 - 1.0, gHole);`,
};

function inject(
  mat: THREE.MeshStandardMaterial,
  kind: HouseMatKind | "glass",
  frag: (src: string) => string,
  uniforms: Record<string, THREE.IUniform> = {},
): void {
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader =
      "attribute vec3 aux;\nvarying vec3 vAux;\nvarying vec3 vHPos;\n" +
      sh.vertexShader.replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        vAux = aux;
        #ifdef USE_INSTANCING
          vHPos = (modelMatrix * instanceMatrix * vec4(position, 1.0)).xyz;
        #else
          vHPos = (modelMatrix * vec4(position, 1.0)).xyz;
        #endif`,
      );
    sh.fragmentShader = frag(sh.fragmentShader);
  };
  mat.customProgramCacheKey = () => "house_" + kind;
}

function weather(
  src: THREE.MeshStandardMaterial,
  kind: HouseMatKind,
  avg: number,
  uniforms: Record<string, THREE.IUniform> = {},
): THREE.MeshStandardMaterial {
  const mat = src.clone();
  mat.name = "house_" + kind;
  mat.color.setRGB(1, 1, 1);
  mat.vertexColors = true;
  const samplers = Object.keys(uniforms)
    .map((k) => `uniform sampler2D ${k};\n`)
    .join("");
  const hasMap = !!mat.map;
  inject(
    mat,
    kind,
    (f) => {
      const nm = THREE.ShaderChunk.normal_fragment_maps.replace(
        "mapN.xy *= normalScale;",
        `${NORMAL[kind] ?? ""}\nmapN.xy *= normalScale;`,
      );
      return (
        `#define THTILE ${THATCH_TILE.toFixed(2)}\n` +
        f
          .replace(
            "#include <common>",
            "#include <common>\n" + NOISE + samplers,
          )
          .replace(
            "void main() {",
            "void main() {\nfloat gHole = 0.0, gBump = 0.0, gIron = 0.0;",
          )
          .replace("#include <map_fragment>", "")
          .replace(
            "#include <color_fragment>",
            `${hasMap ? "vec4 sampledDiffuseColor = texture2D(map, vMapUv);\nfloat lum = dot(sampledDiffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722)) / " + avg.toFixed(4) + ";" : "float lum = 1.0;"}
            ${ALBEDO[kind]}`,
          )
          .replace(
            "#include <metalnessmap_fragment>",
            `#include <metalnessmap_fragment>
            metalnessFactor = gIron * 0.55;
            roughnessFactor = mix(max(roughnessFactor, 0.72), 0.6, gIron);`,
          )
          .replace(
            "#include <normal_fragment_maps>",
            nm + "\nif (gBump != 0.0) normal = hBump(normal, gBump);",
          )
      );
    },
    uniforms,
  );
  return mat;
}

/** World size of one thatch texture repeat (metres). */
export const THATCH_TILE = 1.5;

/** 1 = someone lives there and a candle burns, 0 = dark; by index in HOUSES. */
export const houseLit = { value: HOUSES.map(() => 1) };

/** Old, wavy panes: curtains and a candle behind them at night, dark room and sky by day. */
function glassLook(m: THREE.MeshStandardMaterial): void {
  if (m.userData.houseGlass) return;
  m.userData.houseGlass = true;
  const whose = HOUSES.map(
    (h, i) =>
      `if (distance(vHPos.xz, vec2(${h.x.toFixed(1)}, ${h.z.toFixed(1)})) < ${(Math.hypot(h.w, h.d) / 2 + 1).toFixed(2)}) lived = uLit[${i}];`,
  ).join("\n");
  const look = (f: string) =>
    f
      .replace(
        "#include <common>",
        `#include <common>\nuniform float uLit[${HOUSES.length}];\n` + NOISE,
      )
      .replace(
        "#include <color_fragment>",
        `vec2 q = vAux.xy; float sd = vAux.z;
        float side = min(q.x, 1.0 - q.x);
        float open = 0.17 + 0.09 * hH(vec2(sd, 3.0)) + 0.05 * (1.0 - q.y) + 0.012 * sin(q.y * 9.0 + sd);
        float cur = 1.0 - smoothstep(open - 0.012, open + 0.012, side);
        float fold = 0.62 + 0.38 * sin(q.x * 74.0 + sin(q.y * 5.0 + sd) * 1.3);
        diffuseColor.rgb = mix(vec3(0.012, 0.014, 0.015), vec3(0.2, 0.185, 0.15) * fold, cur * 0.8);
        // dust and rain marks collect in the corners of the panes
        float dirt = hF(q * vec2(9.0, 5.0) + sd) * smoothstep(0.35, 0.0, q.y);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.16, 0.15, 0.12), dirt * 0.45);`,
      )
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
        normal = hBump(normal, 0.0035 * hN(q * vec2(7.0, 9.0) + sd) + 0.0016 * sin(q.x * 18.8 + sd));`,
      )
      .replace(
        "#include <emissivemap_fragment>",
        `vec2 cn = q - vec2(0.36 + 0.28 * hH(vec2(sd, 9.0)), 0.24);
        float glow = 0.13 + 0.62 * exp(-dot(cn, cn) * 9.0);
        vec3 room = totalEmissiveRadiance * vec3(1.0, 0.84, 0.66) * glow * mix(0.72, 1.0, hF(q * 6.0 + sd));
        totalEmissiveRadiance = mix(room, room * vec3(1.0, 0.8, 0.62) * (0.45 + 0.4 * fold), cur);
        float lived = 1.0;
        ${whose}
        totalEmissiveRadiance *= lived;`,
      );
  inject(m, "glass", look, { uLit: houseLit });
  m.needsUpdate = true;
}

export interface HouseMats extends Record<
  HouseMatKind,
  THREE.MeshStandardMaterial
> {
  hay: THREE.MeshStandardMaterial;
}

let cached: HouseMats | null = null;

export function houseMats(mats: Mats): HouseMats {
  if (cached) return cached;
  const plaster = weather(mats.plaster, "plaster", 0.1717, {
    uRubble: { value: mats.stone.map },
    uRubbleN: { value: mats.stone.normalMap },
  });
  // stones and tiles are modelled one by one: the scan only adds the rough surface
  const stone = weather(mats.plasterStone, "stone", 0.0533);
  stone.normalScale.set(1.5, 1.5);
  const roofTile = weather(mats.plasterStone, "roofTile", 0.0533);
  roofTile.normalScale.set(0.7, 0.7);
  const timber = weather(mats.shutter, "timber", 0.0912);
  timber.normalScale.set(1.3, 1.3);
  const thatch = weather(mats.thatch, "thatch", 0.0861);
  thatch.side = THREE.DoubleSide;
  thatch.normalScale.set(1, 1);
  thatch.aoMapIntensity = 0.3;
  const ivy = weather(mats.plain, "ivy", 1);
  ivy.side = THREE.DoubleSide;
  ivy.roughness = 0.62;
  for (const g of [...mats.glass, mats.glassDark]) glassLook(g);
  cached = { plaster, stone, roofTile, timber, thatch, ivy, hay: thatch };
  return cached;
}
