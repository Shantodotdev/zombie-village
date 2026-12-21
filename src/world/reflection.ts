import * as THREE from "three";
import type { GameContext } from "../core/types";

/** Planar mirror for the pond: renders the scene from below the water line into a half-float target. */
export interface PlanarReflection {
  texture: THREE.Texture;
  /** world position -> projective uv in the mirror texture */
  matrix: THREE.Matrix4;
  /** 0 = too far / not rendered (use the sky env instead), 1 = full mirror */
  strength: { value: number };
}

/** Names of objects that are too small or too costly to matter in a rippled mirror. */
const SKIP = /grass|flower|cover_|^rock_|^shrub|reeds|pond|halos/i;
const FAR = 85;

export function createPondReflection(
  ctx: GameContext,
  waterY: number,
  center: { x: number; z: number },
  radius: number,
): PlanarReflection {
  const { renderer, scene, camera } = ctx;
  const res = ctx.quality.shadowMapSize <= 1024 ? 384 : 640;
  const rt = new THREE.WebGLRenderTarget(res * 1.6, res, {
    type: THREE.HalfFloatType,
    samples: 0,
  });
  const cam = new THREE.PerspectiveCamera();
  const matrix = new THREE.Matrix4();
  const strength = { value: 0 };
  const bias = new THREE.Matrix4().set(
    ...([0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1] as const),
  );
  const flip = new THREE.Matrix4();
  const plane = new THREE.Plane();
  const clip = new THREE.Vector4();
  const q = new THREE.Vector4();
  const sphere = new THREE.Sphere(
    new THREE.Vector3(center.x, waterY, center.z),
    radius,
  );
  const frustum = new THREE.Frustum();
  const vp = new THREE.Matrix4();
  const camPos = new THREE.Vector3();
  const hidden: THREE.Object3D[] = [];
  let failed = false;

  ctx.beforeRender.push(() => {
    if (failed) return;
    camera.updateWorldMatrix(true, false);
    camPos.setFromMatrixPosition(camera.matrixWorld);
    const dist =
      Math.hypot(camPos.x - center.x, camPos.z - center.z) - radius * 0.7;
    strength.value = THREE.MathUtils.clamp((FAR - dist) / 20, 0, 1);
    if (strength.value <= 0 || camPos.y <= waterY + 0.02) {
      strength.value = 0;
      return;
    }
    vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(vp);
    if (!frustum.intersectsSphere(sphere)) return;

    // Mirror the view through y = waterY. The extra local X flip keeps triangle winding intact;
    // it is undone in the uv matrix below because the same camera matrix is used there.
    flip.makeScale(1, -1, 1);
    flip.elements[13] = 2 * waterY;
    cam.matrixAutoUpdate = false;
    cam.matrix
      .multiplyMatrices(flip, camera.matrixWorld)
      .scale(new THREE.Vector3(1, -1, 1));
    cam.matrixWorld.copy(cam.matrix);
    cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
    cam.matrixWorldAutoUpdate = false;
    cam.projectionMatrix.copy(camera.projectionMatrix);
    // looking through the mirrored camera, local Y is flipped: use an asymmetric-safe copy
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    matrix
      .copy(bias)
      .multiply(cam.projectionMatrix)
      .multiply(cam.matrixWorldInverse);

    // oblique near plane so nothing below the water leaks into the mirror
    plane.set(new THREE.Vector3(0, 1, 0), -waterY + 0.03);
    plane.applyMatrix4(cam.matrixWorldInverse);
    clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    const pe = cam.projectionMatrix.elements;
    q.x = (Math.sign(clip.x) + pe[8]) / pe[0];
    q.y = (Math.sign(clip.y) + pe[9]) / pe[5];
    q.z = -1;
    q.w = (1 + pe[10]) / pe[14];
    clip.multiplyScalar(2 / clip.dot(q));
    pe[2] = clip.x;
    pe[6] = clip.y;
    pe[10] = clip.z + 1;
    pe[14] = clip.w;
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();

    hidden.length = 0;
    const hide = (o: THREE.Object3D) => {
      if (o.visible) {
        o.visible = false;
        hidden.push(o);
      }
    };
    hide(camera); // the weapon view-model hangs off the camera
    scene.traverse((o) => {
      if (SKIP.test(o.name)) hide(o);
    });
    const autoShadow = renderer.shadowMap.autoUpdate;
    const autoMatrix = scene.matrixWorldAutoUpdate;
    const prev = renderer.getRenderTarget();
    try {
      renderer.shadowMap.autoUpdate = false;
      // last frame's matrices are plenty for a rippled mirror; the main pass updates them
      scene.matrixWorldAutoUpdate = false;
      renderer.setRenderTarget(rt);
      renderer.clear();
      renderer.render(scene, cam);
    } catch (err) {
      failed = true;
      strength.value = 0;
      console.warn("[water] planar reflection disabled", err);
    } finally {
      renderer.setRenderTarget(prev);
      renderer.shadowMap.autoUpdate = autoShadow;
      scene.matrixWorldAutoUpdate = autoMatrix;
      for (const o of hidden) o.visible = true;
    }
  });

  return { texture: rt.texture, matrix, strength };
}
