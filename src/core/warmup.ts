import * as THREE from "three";
import type { GameContext } from "./types";
import { createTexturePress } from "./texturePress";

/** Lets the loading screen move on: the next frame, or at once in a hidden tab. */
const breathe = () =>
  new Promise<void>((done) => {
    if (document.hidden) return void setTimeout(done, 0);
    const t = setTimeout(done, 60);
    requestAnimationFrame(() => {
      clearTimeout(t);
      setTimeout(done, 0);
    });
  });

/** How long a stretch of work may hold up the loading screen, in milliseconds. */
const SLICE = 24;

/** A tiny render target with the settings of the scene's own, so the same shaders are built. */
function smallTarget() {
  return new THREE.WebGLRenderTarget(32, 16, { type: THREE.HalfFloatType });
}

/** Every texture a material will read, its own and those added by onBeforeCompile. */
function texturesOf(
  renderer: THREE.WebGLRenderer,
  material: THREE.Material,
  out: Set<THREE.Texture>,
): void {
  const add = (v: unknown) => {
    if (Array.isArray(v)) for (const x of v) add(x);
    else if (
      (v as THREE.Texture | null)?.isTexture &&
      !(v as THREE.Texture).isRenderTargetTexture
    )
      out.add(v as THREE.Texture);
  };
  for (const v of Object.values(material)) add(v);
  const { uniforms } = renderer.properties.get(material) as {
    uniforms?: Record<string, THREE.IUniform>;
  };
  for (const u of Object.values(uniforms ?? {})) add(u?.value);
}

/**
 * Does everything a first sight of something costs while the loading screen is still up: builds
 * all shaders, uploads (and compresses) all textures and meshes, and draws every object once,
 * hidden or not. Without it each of these stalls the game for up to a second in mid-play.
 */
export async function warmUp(ctx: GameContext): Promise<void> {
  const { renderer, scene, camera } = ctx;
  const extra = new THREE.Group();
  extra.add(...ctx.warm);
  scene.add(extra);
  // people, beasts and the dead cast a shadow only when near
  const casts: [THREE.Object3D, boolean][] = [];
  scene.traverse((o) => {
    if ((o as THREE.SkinnedMesh).isSkinnedMesh) casts.push([o, o.castShadow]);
  });
  for (const [o] of casts) o.castShadow = true;
  const rt = smallTarget();
  const t0 = performance.now();

  // ---- shaders, built in the background by the driver -----------------------------------------
  scene.updateMatrixWorld(true);
  renderer.setRenderTarget(rt);
  const shaders = renderer.compileAsync(scene, camera);
  renderer.setRenderTarget(null);
  await breathe();

  // ---- textures ---------------------------------------------------------------------------------
  const textures = new Set<THREE.Texture>();
  scene.traverse((o) => {
    const m = (o as THREE.Mesh).material;
    if (!m) return;
    for (const one of Array.isArray(m) ? m : [m])
      texturesOf(renderer, one, textures);
  });
  const plain = new URLSearchParams(location.search).has("nopress");
  const press = plain ? null : createTexturePress(renderer);
  let slice = performance.now();
  for (const t of textures) {
    const img = t.image as { complete?: boolean } | null;
    if (!img || img.complete === false || t.version === 0) continue;
    try {
      if (!press?.press(t)) renderer.initTexture(t);
    } catch (err) {
      console.warn("[warm-up] texture", err);
    }
    if (performance.now() - slice > SLICE) {
      await breathe();
      slice = performance.now();
    }
  }
  if (press)
    console.info(
      `[textures] ${(press.before / 1e6).toFixed(0)} MB pressed to ${(press.after / 1e6).toFixed(0)} MB`,
    );
  press?.dispose();
  await shaders;

  // ---- one drawing of everything, a few objects at a time ---------------------------------------
  const parts: THREE.Object3D[] = [];
  const shown: { o: THREE.Object3D; visible: boolean; culled: boolean }[] = [];
  scene.traverse((o) => {
    shown.push({ o, visible: o.visible, culled: o.frustumCulled });
    const m = o as THREE.Mesh;
    if (m.material && (m.isMesh || (o as THREE.Points).isPoints)) parts.push(o);
  });
  for (const s of shown) {
    s.o.frustumCulled = false;
    if (!(s.o as THREE.Light).isLight) s.o.visible = true;
  }
  // everything else is kept out through its layer, which does not reach down to children
  const layers = parts.map((o) => o.layers.mask);
  for (const o of parts) o.layers.mask = 0;
  const BATCH = 40;
  try {
    for (let i = 0; i < parts.length; i += BATCH) {
      for (let k = i; k < Math.min(i + BATCH, parts.length); k++)
        parts[k].layers.mask = layers[k];
      renderer.setRenderTarget(rt);
      renderer.render(scene, camera);
      renderer.setRenderTarget(null);
      for (let k = i; k < Math.min(i + BATCH, parts.length); k++)
        parts[k].layers.mask = 0;
      if (performance.now() - slice > SLICE) {
        await breathe();
        slice = performance.now();
      }
    }
  } catch (err) {
    console.warn("[warm-up] drawing", err);
  } finally {
    renderer.setRenderTarget(null);
    parts.forEach((o, i) => (o.layers.mask = layers[i]));
    for (const s of shown) {
      s.o.visible = s.visible;
      s.o.frustumCulled = s.culled;
    }
    for (const [o, cast] of casts) o.castShadow = cast;
    scene.remove(extra);
    extra.clear();
    ctx.warm.length = 0;
    rt.dispose();
  }
  console.info(
    `[warm-up] ${textures.size} textures, ${parts.length} objects, ${renderer.info.programs?.length} shaders in ${(performance.now() - t0).toFixed(0)} ms`,
  );
}
