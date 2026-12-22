import * as THREE from "three";

/**
 * Takes work out of drawing that never shows: three's defaults are safe for scenes that change,
 * and most of the village does not. Run once, after everything is in the scene.
 */

/** Two-sided glass: three draws the back faces, then the front, and rebuilds the material for each
 *  of the two, every frame. Two fixed materials give the same picture. */
function splitGlass(scene: THREE.Scene): void {
  type Mat = THREE.MeshStandardMaterial;
  const twins = new Map<Mat, Mat>();
  const found: THREE.Mesh[] = [];
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    const mat = m.material as THREE.MeshStandardMaterial | undefined;
    // only plain materials: a patched one may keep handles to its shader
    if (!m.isMesh || !mat?.isMeshStandardMaterial) return;
    if (Object.hasOwn(mat, "onBeforeCompile")) return;
    if ((m as THREE.SkinnedMesh).isSkinnedMesh) return;
    if (mat.transparent && mat.side === THREE.DoubleSide)
      if (!mat.forceSinglePass) found.push(m);
  });
  for (const m of found) {
    const mat = m.material as Mat;
    const front = twins.get(mat) ?? mat.clone();
    front.side = THREE.FrontSide;
    twins.set(mat, front);
    const im = m as THREE.InstancedMesh;
    let twin: THREE.Mesh;
    if (im.isInstancedMesh) {
      const t = new THREE.InstancedMesh(im.geometry, front, 0);
      t.instanceMatrix = im.instanceMatrix;
      t.instanceColor = im.instanceColor;
      t.count = im.count;
      t.boundingSphere = im.boundingSphere;
      twin = t;
    } else twin = new THREE.Mesh(m.geometry, front);
    twin.name = m.name;
    twin.renderOrder = m.renderOrder;
    twin.receiveShadow = m.receiveShadow;
    twin.frustumCulled = m.frustumCulled;
    twin.matrixAutoUpdate = false;
    twin.raycast = () => {}; // the first one is hit already
    // lamps are lit and put out through the first material
    twin.onBeforeRender = () => {
      front.color.copy(mat.color);
      front.emissive.copy(mat.emissive);
      front.emissiveIntensity = mat.emissiveIntensity;
      front.opacity = mat.opacity;
    };
    m.add(twin);
  }
  for (const mat of twins.keys()) {
    mat.side = THREE.BackSide;
    mat.needsUpdate = true;
  }
}

/** One shadow material per sort of object: sharing a single one makes three look its shader up
 *  again whenever an instanced, a skinned and a plain object follow each other. */
function sortShadowMaterials(scene: THREE.Scene): void {
  const made = new Map<string, THREE.MeshDepthMaterial>();
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    const mat = m.material as THREE.MeshStandardMaterial | undefined;
    if (!m.isMesh || !mat || Array.isArray(mat) || m.customDepthMaterial)
      return;
    if (mat.alphaMap || mat.displacementMap) return;
    const cut = (mat.map && mat.alphaTest > 0) || mat.alphaToCoverage;
    const g = m.geometry;
    const key = [
      cut ? mat.uuid : `${mat.side}/${mat.shadowSide}`,
      (m as THREE.SkinnedMesh).isSkinnedMesh,
      (m as THREE.InstancedMesh).isInstancedMesh,
      !!(m as THREE.InstancedMesh).instanceColor,
      !!mat.map,
      !!g.attributes.tangent,
      Object.keys(g.morphAttributes).length,
    ].join();
    let depth = made.get(key);
    if (!depth) made.set(key, (depth = new THREE.MeshDepthMaterial()));
    m.customDepthMaterial = depth;
  });
}

/** Buildings and grounds stand still: their matrices need not be composed again every frame. */
function freezeStatic(scene: THREE.Scene): void {
  const village = scene.getObjectByName("village");
  village?.updateMatrixWorld(true);
  village?.traverse((o) => {
    if (!(o as THREE.Light).isLight) o.matrixAutoUpdate = false;
  });
}

/** Skinned people are never culled by their modules. A generous sphere around the whole body,
 *  wide enough for one lying a few steps from where he fell, is safe. */
function cullPeople(scene: THREE.Scene): void {
  const inv = new THREE.Matrix4();
  for (const root of scene.children) {
    if (!/^villager_/.test(root.name)) continue;
    root.updateMatrixWorld(true);
    root.traverse((o) => {
      const m = o as THREE.SkinnedMesh;
      if (!m.isSkinnedMesh || m.frustumCulled) return;
      const at = new THREE.Vector3().setFromMatrixPosition(root.matrixWorld);
      at.y += 0.9;
      m.boundingSphere = new THREE.Sphere(at, 3.5).applyMatrix4(
        inv.copy(m.matrixWorld).invert(),
      );
      m.frustumCulled = true;
    });
  }
}

export function tuneDrawing(scene: THREE.Scene): void {
  splitGlass(scene);
  sortShadowMaterials(scene);
  freezeStatic(scene);
  cullPeople(scene);
  // the scene itself never moves; while it says it might, everything in it is worked out again
  scene.matrixAutoUpdate = false;
}

/** Instanced meshes with nothing in them right now (detail levels, pools) still cost a full
 *  set-up each. Installed after the warm-up, which needs them drawn. */
export function skipEmptyDraws(renderer: THREE.WebGLRenderer): void {
  const draw = renderer.renderBufferDirect;
  renderer.renderBufferDirect = (camera, scene, geometry, mat, object, grp) => {
    if ((object as THREE.InstancedMesh).isInstancedMesh) {
      if ((object as THREE.InstancedMesh).count === 0) return;
    } else if ((geometry as THREE.InstancedBufferGeometry).instanceCount === 0)
      return;
    draw.call(renderer, camera, scene, geometry, mat, object, grp);
  };
}
