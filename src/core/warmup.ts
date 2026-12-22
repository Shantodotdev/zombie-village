import * as THREE from "three";
import type { GameContext } from "./types";
import { texturePress } from "./texture-press";
import { skipEmptyDraws, tuneDrawing } from "./draw-tuning";

/** Lets the browser draw the loading screen if it is due, and go on at once if not. */
const breathe = () => new Promise<void>((done) => setTimeout(done, 0));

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

/** The shaders of the shadow pass, asked for the way that pass will: no lights, no fog. */
function compileShadows(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
): void {
  const swapped: [THREE.Mesh, THREE.Material | THREE.Material[]][] = [];
  const shown = scene.visible;
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    const mat = m.material as THREE.MeshStandardMaterial | undefined;
    if (!mat) return;
    swapped.push([m, m.material]);
    const depth = m.customDepthMaterial as THREE.MeshDepthMaterial | undefined;
    if (!m.isMesh || !depth || !m.castShadow || Array.isArray(mat)) {
      m.material = [];
      return;
    }
    // as WebGLShadowMap sets it up
    const flipped = [THREE.BackSide, THREE.FrontSide, THREE.DoubleSide];
    depth.side = mat.shadowSide ?? flipped[mat.side];
    depth.map = mat.map;
    depth.alphaTest = mat.alphaToCoverage ? 0.5 : (mat.alphaTest ?? 0);
    m.material = depth;
  });
  scene.visible = false; // keeps the lights out
  try {
    renderer.compile(scene, camera, new THREE.Scene());
  } finally {
    scene.visible = shown;
    for (const [m, mat] of swapped) m.material = mat;
  }
}

/** Resolves when the driver has built every shader asked for so far. */
async function allReady(renderer: THREE.WebGLRenderer): Promise<void> {
  type Program = { isReady?(): boolean };
  const waiting = new Set((renderer.info.programs ?? []) as Program[]);
  const until = performance.now() + 30000;
  while (waiting.size && performance.now() < until) {
    for (const p of waiting) if (p.isReady?.() ?? true) waiting.delete(p);
    if (waiting.size) await new Promise((r) => setTimeout(r, 15));
  }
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
  tuneDrawing(scene);
  // people, beasts and the dead cast a shadow only when near
  const casts: [THREE.Object3D, boolean][] = [];
  scene.traverse((o) => {
    // and so does what they hold
    let held = o.parent;
    while (held && !(held as THREE.Bone).isBone) held = held.parent;
    if ((o as THREE.SkinnedMesh).isSkinnedMesh || held)
      casts.push([o, o.castShadow]);
  });
  for (const [o] of casts) o.castShadow = true;
  const rt = smallTarget();
  const t0 = performance.now();

  // ---- shaders, built in the background by the driver -----------------------------------------
  scene.updateMatrixWorld(true);
  renderer.setRenderTarget(rt);
  renderer.compile(scene, camera);
  compileShadows(renderer, scene, camera);
  renderer.setRenderTarget(null);
  const shaders = allReady(renderer);
  await breathe();

  // ---- textures ---------------------------------------------------------------------------------
  const textures = new Set<THREE.Texture>();
  scene.traverse((o) => {
    const m = (o as THREE.Mesh).material;
    if (!m) return;
    for (const one of Array.isArray(m) ? m : [m])
      texturesOf(renderer, one, textures);
  });
  const press = await texturePress(renderer);
  await press?.settled();
  let slice = performance.now();
  const pause = async () => {
    if (performance.now() - slice < SLICE) return;
    await breathe();
    slice = performance.now();
  };
  const ready = [...textures].filter((t) => {
    const img = t.image as { complete?: boolean } | null;
    return img && img.complete !== false && t.version > 0;
  });
  ctx.assets.expect(ready.length);
  // a few pictures are always being decoded on other threads, ahead of the one being uploaded
  const coming: Promise<ImageBitmap | null>[] = [];
  const AHEAD = 8;
  for (let i = 0; i < ready.length; i++) {
    for (let k = coming.length; k < Math.min(i + AHEAD, ready.length); k++)
      coming.push(
        press?.wants(ready[k])
          ? press.decode(ready[k]).catch(() => null)
          : Promise.resolve(null),
      );
    const t = ready[i];
    try {
      const picture = await coming[i];
      const own = picture !== t.image;
      if (!press?.wants(t) || !press.press(t, picture)) renderer.initTexture(t);
      if (own) picture?.close();
    } catch (err) {
      console.warn("[warm-up] texture", err);
    }
    ctx.assets.arrived();
    await pause();
  }
  if (press)
    console.info(
      `[textures] ${(press.before / 1e6).toFixed(0)} MB pressed to ${(press.after / 1e6).toFixed(0)} MB`,
    );
  const checked = await press?.check();
  if (checked?.again)
    console.warn(
      `[textures] ${checked.again} came out wrong and were pressed again, ${checked.wrong} still are`,
    );
  press?.dispose();
  const t1 = performance.now();
  await shaders;
  const t2 = performance.now();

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
      await pause();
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
    skipEmptyDraws(renderer);
    rt.dispose();
  }
  console.info(
    `[warm-up] ${textures.size} textures, ${parts.length} objects, ${renderer.info.programs?.length} shaders in ${(performance.now() - t0).toFixed(0)} ms (textures ${(t1 - t0).toFixed(0)}, shaders ${(t2 - t1).toFixed(0)}, drawing ${(performance.now() - t2).toFixed(0)})`,
  );
}
