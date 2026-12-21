/** Shared GLSL snippets for the ground, grass and water shaders. */
import { MAP_HALF } from "../layout";

export const GROUND_GLSL = /* glsl */ `
uniform sampler2D uHeight;
uniform sampler2D uNoise;
float groundH(vec2 xz) {
  vec2 g = clamp(xz + ${MAP_HALF}.0, 0.0, ${MAP_HALF * 2}.0 - 0.001);
  ivec2 i = ivec2(floor(g));
  vec2 f = g - vec2(i);
  float h00 = texelFetch(uHeight, i, 0).r;
  float h10 = texelFetch(uHeight, i + ivec2(1, 0), 0).r;
  float h01 = texelFetch(uHeight, i + ivec2(0, 1), 0).r;
  float h11 = texelFetch(uHeight, i + ivec2(1, 1), 0).r;
  return mix(mix(h00, h10, f.x), mix(h01, h11, f.x), f.y);
}
`;

/** Wind: returns a horizontal displacement for a point with full-length bend (scale by bend^2). */
export const WIND_GLSL = /* glsl */ `
uniform float uTime;
vec2 windOffset(vec2 wp, float phase) {
  float a = 0.55 + 0.2 * sin(uTime * 0.05);
  vec2 dir = vec2(cos(a), sin(a));
  vec2 perp = vec2(-dir.y, dir.x);
  float gust = texture2D(uNoise, wp * 0.016 - dir * uTime * 0.035).g;
  gust = smoothstep(0.25, 0.8, gust);
  float sw = 0.5 + 0.5 * sin(uTime * 1.9 + dot(wp, dir) * 0.8 + phase)
           + 0.25 * sin(uTime * 4.3 + dot(wp, perp) * 1.7 + phase * 2.3);
  float amp = 0.05 + 0.2 * gust;
  return dir * amp * (0.45 + 0.55 * sw) + perp * 0.025 * sin(uTime * 3.1 + phase * 3.1 + wp.x * 0.5);
}
`;

const warned = new Set<string>();
/** True if every chunk the patch needs exists; otherwise warns once so the material stays unpatched. */
export function chunksPresent(
  shader: { vertexShader: string; fragmentShader: string },
  vertex: string[],
  fragment: string[],
): boolean {
  const missing = [
    ...vertex
      .filter((c) => !shader.vertexShader.includes(c))
      .map((c) => "vs " + c),
    ...fragment
      .filter((c) => !shader.fragmentShader.includes(c))
      .map((c) => "fs " + c),
  ];
  if (!missing.length) return true;
  const key = missing.join(",");
  if (!warned.has(key)) {
    warned.add(key);
    console.warn("[shader patch] chunks not found, patch skipped:", key);
  }
  return false;
}
