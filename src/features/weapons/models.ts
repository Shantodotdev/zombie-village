import { fetchFile } from "../../core/fetch-file";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { GameContext } from "../../core/types";

export const ARROW_LEN = 0.62;
export const BOW_HALF = 0.45;

/** View-model setup: always drawn, no shadows, lit only by the scene (no glow). */
export function lift(root: THREE.Object3D): void {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.frustumCulled = false;
    m.castShadow = false;
    m.receiveShadow = false;
  });
}

type Part = { geo: THREE.BufferGeometry; color: number };

/** Merge parts into one mesh with vertex colours (a single draw call). */
function mergeParts(
  parts: Part[],
  material: THREE.Material,
  name: string,
): THREE.Mesh {
  const geos = parts.map(({ geo, color }) => {
    const g = geo.index ? geo.toNonIndexed() : geo;
    g.deleteAttribute("uv");
    if (g.hasAttribute("uv1")) g.deleteAttribute("uv1");
    const n = g.getAttribute("position").count;
    const c = new THREE.Color(color).convertSRGBToLinear();
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      arr[i * 3] = c.r;
      arr[i * 3 + 1] = c.g;
      arr[i * 3 + 2] = c.b;
    }
    g.setAttribute("color", new THREE.BufferAttribute(arr, 3));
    return g;
  });
  const merged = mergeGeometries(geos, false)!;
  const mesh = new THREE.Mesh(merged, material);
  mesh.name = name;
  return mesh;
}

export const vertexMat = (rough = 0.6, metal = 0.1) =>
  new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: rough,
    metalness: metal,
  });

/** Arrow with its TIP at the origin, pointing -Z, tail at +Z * ARROW_LEN. */
export function buildArrowProcedural(L = ARROW_LEN): THREE.Object3D {
  const parts: Part[] = [];
  const shaft = new THREE.CylinderGeometry(0.0042, 0.0042, L - 0.06, 8);
  shaft.rotateX(Math.PI / 2);
  shaft.translate(0, 0, 0.05 + (L - 0.06) / 2);
  parts.push({ geo: shaft, color: 0xb48a54 });
  const head = new THREE.ConeGeometry(0.0115, 0.07, 4);
  head.scale(1, 1, 0.28);
  head.rotateX(-Math.PI / 2);
  head.translate(0, 0, 0.035);
  parts.push({ geo: head, color: 0x8d9094 });
  for (let i = 0; i < 3; i++) {
    const vane = new THREE.BoxGeometry(0.0016, 0.022, 0.1);
    vane.translate(0, 0.0155, L - 0.085);
    vane.rotateZ((i * Math.PI * 2) / 3);
    parts.push({ geo: vane, color: i === 0 ? 0x9c2a22 : 0xe6dfcb });
  }
  const nock = new THREE.CylinderGeometry(0.0062, 0.0062, 0.014, 8);
  nock.rotateX(Math.PI / 2);
  nock.translate(0, 0, L);
  parts.push({ geo: nock, color: 0x24211e });
  const m = mergeParts(parts, vertexMat(0.6, 0.15), "arrow");
  m.frustumCulled = true;
  return m;
}

export interface BowParts {
  group: THREE.Group;
  /** Local-space tips where the string is tied. */
  tipTop: THREE.Vector3;
  tipBot: THREE.Vector3;
}

/** Recurve bow, vertical along Y, grip at the origin, limbs curving toward +Z (the archer). */
export function buildBowProcedural(wood: THREE.Material): BowParts {
  const group = new THREE.Group();
  const pts: THREE.Vector3[] = [];
  const N = 16;
  for (let i = 0; i <= N; i++) {
    const y = -BOW_HALF + (i / N) * BOW_HALF * 2;
    const t = Math.abs(y) / BOW_HALF;
    const flick = Math.max(0, (t - 0.78) / 0.22);
    const z = 0.1 * t * t - 0.055 * flick * flick;
    pts.push(new THREE.Vector3(0, y, z));
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  const seg = 56;
  const radial = 10;
  const tube = new THREE.TubeGeometry(curve, seg, 0.011, radial, false);
  const pos = tube.getAttribute("position");
  const c = new THREE.Vector3();
  const v = new THREE.Vector3();
  for (let i = 0; i <= seg; i++) {
    curve.getPointAt(i / seg, c);
    const t = Math.abs(i / seg - 0.5) * 2;
    const f = 1.4 - 0.85 * t;
    for (let j = 0; j <= radial; j++) {
      const idx = i * (radial + 1) + j;
      v.fromBufferAttribute(pos, idx).sub(c);
      // slightly flattened limb cross-section (wider in X)
      v.x *= 1.25;
      v.multiplyScalar(f).add(c);
      pos.setXYZ(idx, v.x, v.y, v.z);
    }
  }
  tube.computeVertexNormals();
  const limbs = new THREE.Mesh(tube, wood);
  group.add(limbs);

  // leather grip + wraps (merged)
  const gp: Part[] = [];
  const grip = new THREE.CylinderGeometry(0.019, 0.019, 0.13, 14);
  gp.push({ geo: grip, color: 0x2b1a10 });
  for (let i = 0; i < 6; i++) {
    const t = new THREE.TorusGeometry(0.0195, 0.0025, 6, 14);
    t.rotateX(Math.PI / 2);
    t.translate(0, -0.055 + i * 0.022, 0);
    gp.push({ geo: t, color: 0x4a3020 });
  }
  const gripMesh = mergeParts(gp, vertexMat(0.85, 0), "grip");
  gripMesh.position.z = 0.0;
  group.add(gripMesh);
  // arrow rest
  const rest = new THREE.Mesh(
    new THREE.BoxGeometry(0.012, 0.01, 0.03),
    vertexMat(0.7, 0),
  );
  rest.position.set(-0.016, 0.03, -0.004);
  const rg = rest.geometry;
  const col = new Float32Array(rg.getAttribute("position").count * 3).fill(
    0.12,
  );
  rg.setAttribute("color", new THREE.BufferAttribute(col, 3));
  group.add(rest);

  return {
    group,
    tipTop: pts[N].clone(),
    tipBot: pts[0].clone(),
  };
}

export function buildKnifeProcedural(): THREE.Group {
  const g = new THREE.Group();
  // blade silhouette in XY, extruded in Z, then rotated so length runs along -Z
  const s = new THREE.Shape();
  s.moveTo(0, 0.013);
  s.lineTo(0.15, 0.013);
  s.quadraticCurveTo(0.195, 0.011, 0.228, -0.004);
  s.quadraticCurveTo(0.195, -0.022, 0.12, -0.022);
  s.lineTo(0, -0.017);
  s.closePath();
  const blade = new THREE.ExtrudeGeometry(s, {
    depth: 0.0046,
    bevelEnabled: true,
    bevelThickness: 0.0012,
    bevelSize: 0.0012,
    bevelSegments: 1,
    curveSegments: 10,
  });
  blade.translate(0, 0, -0.0023);
  blade.rotateY(Math.PI / 2);
  const steel = new THREE.MeshStandardMaterial({
    color: 0xc4c8cc,
    metalness: 0.55,
    roughness: 0.3,
  });
  g.add(new THREE.Mesh(blade, steel));

  const hp: Part[] = [];
  const handle = new THREE.CylinderGeometry(0.0145, 0.0165, 0.125, 12);
  handle.scale(1, 1, 0.85);
  handle.rotateX(Math.PI / 2);
  handle.translate(0, -0.002, 0.0625);
  hp.push({ geo: handle, color: 0x3a2619 });
  const guard = new THREE.BoxGeometry(0.036, 0.034, 0.007);
  guard.translate(0, -0.004, 0.004);
  hp.push({ geo: guard, color: 0x6e5a36 });
  const pommel = new THREE.SphereGeometry(0.0175, 10, 8);
  pommel.translate(0, -0.002, 0.127);
  hp.push({ geo: pommel, color: 0x6e5a36 });
  for (let i = 0; i < 3; i++) {
    const r = new THREE.TorusGeometry(0.0158, 0.0018, 5, 12);
    r.scale(1, 0.85, 1);
    r.translate(0, -0.002, 0.03 + i * 0.03);
    hp.push({ geo: r, color: 0x1f130c });
  }
  g.add(mergeParts(hp, vertexMat(0.7, 0.1), "knife-handle"));
  return g;
}

export async function makeWoodMaterial(
  ctx: GameContext,
): Promise<THREE.Material> {
  try {
    const m = await ctx.assets.pbrMaterial("medieval_wood", 1, {
      color: new THREE.Color(0xc9b49a),
    });
    return m;
  } catch {
    return new THREE.MeshStandardMaterial({ color: 0x6b4423, roughness: 0.6 });
  }
}

// ------------------------------------------------------------ GLB handling

interface Entry {
  tip?: string;
  [k: string]: unknown;
}

let manifestPromise: Promise<unknown> | null = null;
function loadManifest(): Promise<unknown> {
  if (!manifestPromise)
    manifestPromise = fetchFile("/assets/manifest.json")
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
  return manifestPromise;
}

function findEntry(node: unknown, name: string, depth = 0): Entry | null {
  if (!node || typeof node !== "object" || depth > 5) return null;
  const obj = node as Record<string, unknown>;
  for (const [k, v] of Object.entries(obj)) {
    if (k.endsWith(name) && v && typeof v === "object") return v as Entry;
  }
  for (const v of Object.values(obj)) {
    if (typeof v === "string" && v.endsWith(name)) return obj as Entry;
  }
  for (const v of Object.values(obj)) {
    const r = findEntry(v, name, depth + 1);
    if (r) return r;
  }
  return null;
}

function parseDir(s: unknown): THREE.Vector3 | null {
  if (typeof s !== "string") return null;
  const m = /^([+-]?)([xyz])$/i.exec(s.trim());
  if (!m) return null;
  const v = new THREE.Vector3();
  v.setComponent("xyz".indexOf(m[2].toLowerCase()), m[1] === "-" ? -1 : 1);
  return v;
}

interface Analysis {
  size: THREE.Vector3;
  center: THREE.Vector3;
  centroid: THREE.Vector3;
}

function analyse(obj: THREE.Object3D): Analysis {
  obj.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(obj);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const sum = new THREE.Vector3();
  let n = 0;
  const v = new THREE.Vector3();
  obj.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const p = m.geometry.getAttribute("position");
    if (!p) return;
    const stride = Math.max(1, Math.floor(p.count / 4000));
    for (let i = 0; i < p.count; i += stride) {
      v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld);
      sum.add(v);
      n++;
    }
  });
  const centroid = n ? sum.divideScalar(n) : center.clone();
  return { size, center, centroid };
}

function axisOf(v: THREE.Vector3, i: number): THREE.Vector3 {
  const a = new THREE.Vector3();
  a.setComponent(i, 1);
  return a;
}

function wrapWith(obj: THREE.Object3D, bY: THREE.Vector3, bZ: THREE.Vector3) {
  const bX = new THREE.Vector3().crossVectors(bY, bZ);
  const m = new THREE.Matrix4().set(
    bX.x,
    bX.y,
    bX.z,
    0,
    bY.x,
    bY.y,
    bY.z,
    0,
    bZ.x,
    bZ.y,
    bZ.z,
    0,
    0,
    0,
    0,
    1,
  );
  const holder = new THREE.Group();
  holder.quaternion.setFromRotationMatrix(m);
  holder.add(obj);
  const outer = new THREE.Group();
  outer.add(holder);
  return outer;
}

/** Order axis indices by size, descending. */
function order(size: THREE.Vector3): number[] {
  return [0, 1, 2].sort((a, b) => size.getComponent(b) - size.getComponent(a));
}

/**
 * models/weapons/*.glb (tools/weapons/build_weapons.py) are authored at their final
 * size in the frame the game uses, so nothing has to be measured or turned.
 * Null when the file is missing: the older CC0 models take over.
 */
async function loadOwn(
  ctx: GameContext,
  name: string,
): Promise<THREE.Object3D | null> {
  try {
    const gltf = await ctx.assets.gltf(`models/weapons/${name}.glb`);
    const obj = gltf.scene.clone(true);
    obj.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const mat = m.material as THREE.MeshStandardMaterial;
      // seen along their length: keep the grain and the thread sharp
      for (const t of [mat.map, mat.normalMap, mat.roughnessMap])
        if (t) t.anisotropy = 8;
    });
    lift(obj);
    return obj;
  } catch {
    return null;
  }
}

/**
 * Long-thin tools (arrow, knife): length axis -> Z with the tip toward -Z.
 * `tipAtOrigin`: shift so the tip sits at the origin; otherwise the tail end is at z=tailZ.
 */
export async function loadLongModel(
  ctx: GameContext,
  file: string,
  length: number,
  mode: "arrow" | "knife",
): Promise<THREE.Object3D | null> {
  const own = await loadOwn(ctx, mode);
  if (own) return own;
  try {
    const gltf = await ctx.assets.gltf("models/" + file);
    const obj = gltf.scene.clone(true);
    const manifest = await loadManifest();
    const entry = findEntry(manifest, file);
    const a = analyse(obj);
    const ord = order(a.size);
    const lenI = ord[0];
    const midI = ord[1];
    let bZ = axisOf(a.size, lenI); // model axis that becomes +Z (tail/handle side)
    // our arrow.glb flies toward -Z, the knife blade points +Y (see manifest.json)
    const tipOverride = parseDir(
      entry?.tip ?? (mode === "arrow" ? "-z" : "+y"),
    );
    if (tipOverride) bZ = tipOverride.clone().negate();
    else {
      const shift = a.centroid.getComponent(lenI) - a.center.getComponent(lenI);
      // heavy end (handle / fletching) is the tail; tip is opposite
      if (shift < 0) bZ.negate();
    }
    const bY = axisOf(a.size, midI);
    const outer = wrapWith(obj, bY, bZ);
    outer.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(outer);
    const sz = box.getSize(new THREE.Vector3());
    const sc = length / Math.max(sz.z, 1e-4);
    outer.scale.setScalar(sc);
    outer.updateMatrixWorld(true);
    const b2 = new THREE.Box3().setFromObject(outer);
    const c2 = b2.getCenter(new THREE.Vector3());
    const wrap = new THREE.Group();
    wrap.add(outer);
    outer.position.x -= c2.x;
    outer.position.y -= c2.y;
    if (mode === "arrow")
      outer.position.z -= b2.min.z; // tip at origin
    else outer.position.z -= b2.max.z - 0.14; // rear of the handle sits behind the hand
    lift(wrap);
    return wrap;
  } catch {
    return null;
  }
}

export interface BowModel {
  obj: THREE.Object3D;
  tipTop: THREE.Vector3;
  tipBot: THREE.Vector3;
  /** Grip centre and arrow shelf, local to `obj`. */
  grip: THREE.Vector3;
  shelf: THREE.Vector3;
}

/** Fixed points of models/weapons/bow.glb; the same as those of the older bow. */
const OWN_BOW = {
  gripZ: 0.01545,
  tipY: 0.4432,
  tipZ: 0.11855,
  shelfX: -0.0134,
  shelfY: 0.05646,
};

export async function loadBowModel(
  ctx: GameContext,
  height: number,
): Promise<BowModel | null> {
  const own = await loadOwn(ctx, "bow");
  if (own) {
    const wrap = new THREE.Group();
    wrap.add(own);
    const k = height / 0.9; // authored 0.9 m tall, grip centre at the origin
    own.scale.setScalar(k);
    own.position.z = OWN_BOW.gripZ;
    return {
      obj: wrap,
      tipTop: new THREE.Vector3(0, OWN_BOW.tipY * k, OWN_BOW.tipZ),
      tipBot: new THREE.Vector3(0, -OWN_BOW.tipY * k, OWN_BOW.tipZ),
      grip: new THREE.Vector3(0, 0, OWN_BOW.gripZ),
      shelf: new THREE.Vector3(OWN_BOW.shelfX, OWN_BOW.shelfY, OWN_BOW.gripZ),
    };
  }
  try {
    const gltf = await ctx.assets.gltf("models/bow.glb");
    const obj = gltf.scene.clone(true);
    // the animated string is drawn in code; drop any static string baked into the model
    const baked: THREE.Object3D[] = [];
    obj.traverse((o) => {
      if (/string/i.test(o.name)) baked.push(o);
    });
    for (const o of baked) o.removeFromParent();
    const manifest = await loadManifest();
    const entry = findEntry(manifest, "bow.glb");
    const a = analyse(obj);
    const ord = order(a.size);
    const bY = axisOf(a.size, ord[0]);
    let bZ = axisOf(a.size, ord[1]);
    const front = parseDir(entry?.tip ?? "+z"); // string side; our bow.glb has its string on +z
    if (front) bZ = front.clone();
    else if (
      a.centroid.getComponent(ord[1]) - a.center.getComponent(ord[1]) <
      0
    )
      bZ.negate();
    const outer = wrapWith(obj, bY, bZ);
    outer.updateMatrixWorld(true);
    const sz = new THREE.Box3()
      .setFromObject(outer)
      .getSize(new THREE.Vector3());
    outer.scale.setScalar(height / Math.max(sz.y, 1e-4));
    outer.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(outer);
    const c = box.getCenter(new THREE.Vector3());
    // grip (front-most point of the belly) at the origin
    outer.position.set(-c.x, -c.y, -box.min.z);
    const wrap = new THREE.Group();
    wrap.add(outer);
    lift(wrap);
    wrap.updateMatrixWorld(true);
    // points from manifest.json, in the model's own frame
    const grip = obj.localToWorld(new THREE.Vector3(0, 0, 0));
    const shelf = obj.localToWorld(new THREE.Vector3(-0.024, 0.092, 0));
    const half = height / 2;
    const tz = box.max.z - box.min.z - 0.01;
    return {
      obj: wrap,
      tipTop: new THREE.Vector3(0, half * 0.985, tz),
      tipBot: new THREE.Vector3(0, -half * 0.985, tz),
      grip,
      shelf,
    };
  } catch {
    return null;
  }
}
