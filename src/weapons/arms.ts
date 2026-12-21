import * as THREE from "three";
import type { GameContext } from "../core/types";

/**
 * Posed first-person forearms (tools/weapons/build_arms.py).
 * Mesh frame: origin = grip centre / string point, +Y = index side of the
 * fist, -Z = wrist -> knuckles; the elbow lies towards +Z.
 */
export interface Arm {
  mesh: THREE.Group;
  /** Direction from the grip to the elbow in the mesh frame, without its Y part. */
  forearm: THREE.Vector3;
}

export interface Arms {
  grip: Arm;
  draw: Arm;
  knife: Arm;
}

const ELBOW = {
  grip: new THREE.Vector3(0.002, 0, 0.357),
  draw: new THREE.Vector3(0.03, 0, 0.391),
  knife: new THREE.Vector3(-0.013, 0, 0.355),
};

export async function loadArms(ctx: GameContext): Promise<Arms> {
  const [gltf, map, normalMap, orm] = await Promise.all([
    ctx.assets.gltf("models/arms/arms.glb"),
    ctx.assets.texture("models/arms/diff.jpg", true),
    ctx.assets.texture("models/arms/nor.jpg"),
    ctx.assets.texture("models/arms/arm.jpg"),
  ]);
  for (const t of [map, normalMap, orm]) {
    t.flipY = false; // glTF UV convention
    t.anisotropy = 8;
    t.needsUpdate = true;
  }
  const material = new THREE.MeshStandardMaterial({
    map,
    normalMap,
    normalScale: new THREE.Vector2(1, -1),
    aoMap: orm,
    roughnessMap: orm,
    metalness: 0,
    envMapIntensity: 0.7,
  });
  const make = (name: string, elbow: THREE.Vector3): Arm => {
    const src = gltf.scene.getObjectByName(name);
    if (!src) throw new Error("arms.glb: missing " + name);
    const mesh = new THREE.Group();
    const obj = src.clone(true);
    obj.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.material = material;
      m.frustumCulled = false;
      m.castShadow = false;
      m.receiveShadow = false;
    });
    mesh.add(obj);
    return { mesh, forearm: elbow.clone().normalize() };
  };
  return {
    grip: make("L_grip", ELBOW.grip),
    draw: make("R_draw", ELBOW.draw),
    knife: make("R_knife", ELBOW.knife),
  };
}

const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
const _x = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _inv = new THREE.Matrix4();

/**
 * Orient an arm so its fist axis (+Y) follows `axis` while the forearm heads
 * as closely as that allows towards `elbow`. `at` = grip point.
 * All arguments are in the arm's parent space.
 */
export function placeArm(
  arm: Arm,
  at: THREE.Vector3,
  axis: THREE.Vector3,
  elbow: THREE.Vector3,
): void {
  _y.copy(axis).normalize();
  _z.subVectors(elbow, at).addScaledVector(_y, -_z.dot(_y)).normalize();
  _x.crossVectors(_y, _z);
  _m.makeBasis(_x, _y, _z);
  // the same frame in mesh space
  _z.copy(arm.forearm);
  _x.set(0, 1, 0).cross(_z);
  _y.set(0, 1, 0);
  _inv.makeBasis(_x, _y, _z).transpose();
  arm.mesh.quaternion.setFromRotationMatrix(_m.multiply(_inv));
  arm.mesh.position.copy(at);
}
