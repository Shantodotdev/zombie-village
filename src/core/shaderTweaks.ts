import * as THREE from "three";

/**
 * The village keeps all its lamps in the scene day and night, because a change in their number
 * would rebuild every shader. By default each of them costs its full share in every lit pixel, even
 * switched off or out of reach. Here a pixel skips the lamps that do not reach it: same picture.
 */
export function skipDarkLights(): void {
  const chunk = THREE.ShaderChunk.lights_fragment_begin;
  const call =
    "RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );";
  const from = chunk.indexOf("getPointLightInfo(");
  const at = from < 0 ? -1 : chunk.indexOf(call, from);
  if (at < 0) return console.warn("[shaders] point light loop not found");
  THREE.ShaderChunk.lights_fragment_begin =
    chunk.slice(0, at) + "if ( directLight.visible ) " + chunk.slice(at);
}
