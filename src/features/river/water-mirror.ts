import * as THREE from "three";
import type { GameContext } from "../../core/types";
import { POND } from "../ground/layout";
import { getGround, pondPoint, pondQ } from "../ground/ground";
import { RIVER_LINE, riverAt } from "../ground/river-shape";

/**
 * Planar mirror for the pond and the river, which lie at one level: renders the trees and the sky
 * from below the water line at half resolution. Only the part of the screen the water covers is
 * rendered (cropped frustum), small things are left out and a coarse stand-in replaces the terrain.
 */
export interface PondMirror {
  texture: THREE.Texture;
  /** world position -> projective uv in the mirror texture */
  matrix: THREE.Matrix4;
  /** Largest uv that was rendered. */
  uvMax: THREE.Vector2;
  /** 0 = too far, not rendered; 1 = full mirror. */
  strength: { value: number };
  /** The same for the river. */
  riverStrength: { value: number };
  dispose(): void;
}

/**
 * Too small, too far behind the trees or too costly to matter in rippled water. Never a group with
 * a lamp in it: a different number of lamps makes three rebuild every shader.
 */
const SKIP =
  /grass|flower|cover_|^rock_|^shrub|^bush|^pond|halos|^terrain|garden|^prop_|pebble|woodpile|hay_|^fence|lamp_posts|ivy|^pads|^litter|foam|dragonfl|impact|^well_|house_ivy|house_door/i;
/** People and beasts are drawn only when they stand by the water. */
const FOLK = /cow|villager|zombie|^beast/i;
const FOLK_R2 = 34 * 34;
const FAR = 85;
/** The river is narrow: from further off it shows too little to be worth a mirror. */
const RIVER_FAR = 42;
/** How far along the river the mirror still looks for water, and how finely (samples of ~1 m). */
const RIVER_VIEW = 130;
const RIVER_STEP = 4;
/** Room around the pond for the bent rays, in NDC. */
const PAD_X = 0.14;
const PAD_Y = 0.3;
const LIMIT = 1.2;
const EDGE = 20;

/** The land around the pond as the mirror sees it: a few rings of the real heights. */
function landGeometry() {
  const ground = getGround();
  const radii = [1.0, 1.25, 1.7, 2.4, 3.6, 5.5, 8, 11];
  const segs = 40;
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const pt = { x: 0, z: 0 };
  radii.forEach((q, j) => {
    for (let i = 0; i <= segs; i++) {
      pondPoint((i / segs) * Math.PI * 2, q, pt);
      pos.push(pt.x, ground.heightAt(pt.x, pt.z), pt.z);
      if (j < 2) col.push(0.045, 0.034, 0.022);
      else col.push(0.05, 0.062, 0.02);
      if (j && i) {
        const b = j * (segs + 1) + i;
        const a = b - segs - 1;
        idx.push(a - 1, b - 1, a, a, b - 1, b);
      }
    }
  });
  // and both banks of the river
  const steps = [0, 1.6, 4, 8, 14, 24];
  for (const side of [-1, 1])
    for (let i = 0, row = 0; i < RIVER_LINE.length; i += 4, row++) {
      const s = RIVER_LINE[i];
      steps.forEach((d, j) => {
        const off = side * (s.half + d);
        const x = s.x - s.dz * off;
        const z = s.z + s.dx * off;
        pos.push(x, ground.heightAt(x, z), z);
        if (j < 1) col.push(0.045, 0.034, 0.022);
        else col.push(0.05, 0.062, 0.02);
        if (row && j) {
          const b = pos.length / 3 - 1;
          const a = b - steps.length;
          if (side > 0) idx.push(a - 1, b - 1, a, a, b - 1, b);
          else idx.push(a - 1, a, b - 1, a, b, b - 1);
        }
      });
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export function createPondMirror(ctx: GameContext, waterY: number): PondMirror {
  const { renderer, scene, camera } = ctx;
  const scale = ctx.quality.shadowMapSize <= 1024 ? 0.32 : 0.38;
  const buf = renderer.getDrawingBufferSize(new THREE.Vector2());
  const rt = new THREE.WebGLRenderTarget(
    Math.max(2, Math.round(buf.x * scale)),
    Math.max(2, Math.round(buf.y * scale)),
    {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearMipmapLinearFilter,
      generateMipmaps: true,
    },
  );
  rt.scissorTest = true;
  const size = new THREE.Vector2();

  const landMat = new THREE.MeshLambertMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
  });
  const land = new THREE.Mesh(landGeometry(), landMat);
  land.name = "pond_land";
  land.receiveShadow = true;
  land.visible = false;
  scene.add(land);

  const cam = new THREE.PerspectiveCamera();
  cam.matrixAutoUpdate = false;
  cam.matrixWorldAutoUpdate = false;
  const matrix = new THREE.Matrix4();
  const uvMax = new THREE.Vector2(1, 1);
  const strength = { value: 0 };
  const riverStrength = { value: 0 };
  const bias = new THREE.Matrix4();
  const flip = new THREE.Matrix4().makeScale(1, -1, 1);
  flip.elements[13] = 2 * waterY;
  const mirrorY = new THREE.Vector3(1, -1, 1);
  const plane = new THREE.Plane();
  const clip = new THREE.Vector4();
  const q = new THREE.Vector4();
  const vp = new THREE.Matrix4();
  const camPos = new THREE.Vector3();
  const v = new THREE.Vector4();
  const edge: THREE.Vector3[] = [];
  const pt = { x: 0, z: 0 };
  for (let i = 0; i < EDGE; i++) {
    pondPoint((i / EDGE) * Math.PI * 2, 1.04, pt);
    edge.push(new THREE.Vector3(pt.x, waterY, pt.z));
  }
  const radius = Math.max(POND.rx, POND.rz) + 2;
  // both shores of the river, as two lines
  const shores = [-1, 1].map((side) =>
    RIVER_LINE.filter((_, i) => i % RIVER_STEP === 0).map(
      (s) =>
        new THREE.Vector3(
          s.x - s.dz * side * (s.half + 0.6),
          waterY,
          s.z + s.dx * side * (s.half + 0.6),
        ),
    ),
  );
  const v2 = new THREE.Vector4();

  // everything the mirror leaves out; looked up again now and then as things come and go
  const skip: THREE.Object3D[] = [];
  let hidden: Uint8Array = new Uint8Array(256);
  let age = 1e9;
  const farOff = (o: THREE.Object3D) => {
    const m = o.matrixWorld.elements;
    const dx = m[12] - POND.x;
    const dz = m[14] - POND.z;
    if (dx * dx + dz * dz < FOLK_R2) return false;
    const r = riverAt(m[12], m[14]);
    return !r || Math.abs(r.off) > r.mid.half + 9;
  };
  const collect = (o: THREE.Object3D) => {
    if (o === camera)
      skip.push(o); // the weapon hangs off the camera
    else if (o !== land && SKIP.test(o.name)) skip.push(o);
    else if (FOLK.test(o.name) && farOff(o)) skip.push(o);
    else for (const c of o.children) collect(c);
  };
  let failed = false;
  // A steady view reuses the last image for one frame: it is looked up by world position, so it
  // stays in place. Any quick move draws a fresh one.
  let fresh = false;
  const seen = new THREE.Matrix4();
  const steady = () => {
    const a = seen.elements;
    const b = camera.matrixWorld.elements;
    const turn = a[8] * b[8] + a[9] * b[9] + a[10] * b[10];
    const move =
      Math.abs(a[12] - b[12]) +
      Math.abs(a[13] - b[13]) +
      Math.abs(a[14] - b[14]);
    return turn > 0.9994 && move < 0.2;
  };

  const render = () => {
    if (failed) return;
    let reuse = fresh;
    fresh = false;
    // follow the drawing buffer: window size and pixel ratio both change it
    renderer.getDrawingBufferSize(size);
    if (!size.equals(buf)) {
      buf.copy(size);
      rt.setSize(
        Math.max(2, Math.round(size.x * scale)),
        Math.max(2, Math.round(size.y * scale)),
      );
      reuse = false; // the old image went with the old size
    }
    camera.updateWorldMatrix(true, false);
    camPos.setFromMatrixPosition(camera.matrixWorld);
    const dist =
      Math.hypot(camPos.x - POND.x, camPos.z - POND.z) - radius * 0.7;
    strength.value = THREE.MathUtils.clamp((FAR - dist) / 20, 0, 1);
    const river = riverAt(camPos.x, camPos.z);
    let away = river ? Math.max(0, Math.abs(river.off) - river.mid.half) : 1e9;
    if (!river)
      for (const e of shores[0])
        away = Math.min(away, Math.hypot(e.x - camPos.x, e.z - camPos.z));
    riverStrength.value = THREE.MathUtils.clamp((RIVER_FAR - away) / 20, 0, 1);
    if (camPos.y <= waterY + 0.02) strength.value = riverStrength.value = 0;
    if (strength.value <= 0 && riverStrength.value <= 0) return;

    // the part of the screen the water covers
    vp.copy(camera.matrixWorld).invert().premultiply(camera.projectionMatrix);
    let x0 = 9;
    let x1 = -9;
    let y0 = 9;
    let y1 = -9;
    if (strength.value > 0) {
      let behind = 0;
      for (const e of edge) {
        v.set(e.x, e.y, e.z, 1).applyMatrix4(vp);
        if (v.w < 0.3) {
          behind++;
          continue;
        }
        x0 = Math.min(x0, v.x / v.w);
        x1 = Math.max(x1, v.x / v.w);
        y0 = Math.min(y0, v.y / v.w);
        y1 = Math.max(y1, v.y / v.w);
      }
      if (behind && behind < EDGE) {
        // over or beside the pond: all of it, unless it lies wholly to one side
        if (pondQ(camPos.x, camPos.z) < 1.3 || (x0 < 1 && x1 > -1)) {
          x0 = -LIMIT;
          x1 = LIMIT;
          y0 = -LIMIT;
        }
      }
      if (behind === EDGE || x0 > 1 || x1 < -1 || y0 > 1 || y1 < -1) {
        x0 = y0 = 9;
        x1 = y1 = -9;
      }
    }
    if (riverStrength.value > 0) {
      for (const line of shores)
        for (let i = 1; i < line.length; i++) {
          const p = line[i - 1];
          const e = line[i];
          if (Math.abs(e.x - camPos.x) > RIVER_VIEW) continue;
          v.set(p.x, p.y, p.z, 1).applyMatrix4(vp);
          v2.set(e.x, e.y, e.z, 1).applyMatrix4(vp);
          if (v.w < 0.3 && v2.w < 0.3) continue;
          if (v.w < 0.3) v.lerp(v2, (0.3 - v.w) / (v2.w - v.w));
          else if (v2.w < 0.3) v2.lerp(v, (0.3 - v2.w) / (v.w - v2.w));
          const ax = v.x / v.w;
          const ay = v.y / v.w;
          const bx = v2.x / v2.w;
          const by = v2.y / v2.w;
          if (Math.min(ax, bx) > 1 || Math.max(ax, bx) < -1) continue;
          if (Math.min(ay, by) > 1 || Math.max(ay, by) < -1) continue;
          x0 = Math.min(x0, ax, bx);
          x1 = Math.max(x1, ax, bx);
          y0 = Math.min(y0, ay, by);
          y1 = Math.max(y1, ay, by);
        }
      // in the water or on the bridge the near part has no shore line in view
      if (away < 0.8) {
        x0 = y0 = -LIMIT;
        x1 = LIMIT;
        if (y1 < -LIMIT) y1 = LIMIT;
      }
    }
    if (x0 > 1 || x1 < -1 || y0 > 1 || y1 < -1) return;
    if (reuse && steady()) return;
    seen.copy(camera.matrixWorld);
    fresh = true;
    x0 = Math.max(-LIMIT, x0 - PAD_X);
    x1 = Math.min(LIMIT, x1 + PAD_X);
    y0 = Math.max(-LIMIT, y0 - PAD_Y);
    y1 = Math.min(LIMIT, y1 + PAD_Y);
    const hx = (x1 - x0) / 2;
    const hy = (y1 - y0) / 2;
    const cx = (x0 + x1) / 2;
    const cy = -(y0 + y1) / 2; // the mirror image is upside down

    // Mirror the view through y = waterY. The extra local Y flip keeps the winding intact.
    cam.matrixWorld.multiplyMatrices(flip, camera.matrixWorld).scale(mirrorY);
    cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
    cam.projectionMatrix.copy(camera.projectionMatrix);
    const pe = cam.projectionMatrix.elements;
    pe[0] /= hx;
    pe[4] /= hx;
    pe[8] = (pe[8] + cx) / hx;
    pe[5] /= hy;
    pe[9] = (pe[9] + cy) / hy;

    const w = Math.min(rt.width, Math.ceil(hx * rt.width));
    const h = Math.min(rt.height, Math.ceil(hy * rt.height));
    rt.viewport.set(0, 0, w, h);
    rt.scissor.set(0, 0, w, h);
    const sx = w / rt.width;
    const sy = h / rt.height;
    uvMax.set(sx - 1.5 / rt.width, sy - 1.5 / rt.height);
    bias.set(
      ...([sx / 2, 0, 0, sx / 2, 0, sy / 2, 0, sy / 2] as const),
      ...([0, 0, 0.5, 0.5, 0, 0, 0, 1] as const),
    );
    matrix
      .copy(bias)
      .multiply(cam.projectionMatrix)
      .multiply(cam.matrixWorldInverse);

    // oblique near plane so nothing below the water leaks into the mirror
    plane.normal.set(0, 1, 0);
    plane.constant = -waterY + 0.03;
    plane.applyMatrix4(cam.matrixWorldInverse);
    clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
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

    if (++age > 90) {
      age = 0;
      skip.length = 0;
      collect(scene);
      if (hidden.length < skip.length) hidden = new Uint8Array(skip.length * 2);
    }
    for (let i = 0; i < skip.length; i++) {
      hidden[i] = skip[i].visible ? 1 : 0;
      skip[i].visible = false;
    }
    land.visible = true;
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
      strength.value = riverStrength.value = 0;
      console.warn("[water] planar reflection disabled", err);
    } finally {
      renderer.setRenderTarget(prev);
      renderer.shadowMap.autoUpdate = autoShadow;
      scene.matrixWorldAutoUpdate = autoMatrix;
      land.visible = false;
      for (let i = 0; i < skip.length; i++)
        if (hidden[i]) skip[i].visible = true;
    }
  };
  ctx.beforeRender.push(render);

  return {
    texture: rt.texture,
    matrix,
    uvMax,
    strength,
    riverStrength,
    dispose() {
      const i = ctx.beforeRender.indexOf(render);
      if (i >= 0) ctx.beforeRender.splice(i, 1);
      land.removeFromParent();
      land.geometry.dispose();
      landMat.dispose();
      rt.dispose();
    },
  };
}
