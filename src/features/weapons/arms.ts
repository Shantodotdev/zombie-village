import * as THREE from "three";
import type { GameContext } from "../../core/types";

/**
 * First-person arms (tools/weapons/build_arms.py): one mesh per grip, the fingers already closed
 * on the handle, with bones for the wrist, the turning of the forearm and the elbow.
 * Mesh frame: origin = grip centre / string point, +Y = index side of the
 * fist, -Z = wrist -> knuckles; the elbow lies towards +Z.
 */
export interface Arm {
  /** Moves with the fist; whatever the hand holds is a child of this. */
  mesh: THREE.Group;
  /** Direction from the grip to the elbow in the mesh frame, without its Y part. */
  forearm: THREE.Vector3;
  /** 1 = right, -1 = left. */
  side: number;
  /** Rest pose in the mesh frame. */
  elbow: THREE.Vector3;
  wrist: THREE.Vector3;
  bones: Record<"upper" | "fore" | "twist", THREE.Object3D>;
}

export interface Arms {
  grip: Arm;
  draw: Arm;
  knife: Arm;
}

const DEG = Math.PI / 180;
/** How far a wrist goes from its rest: to the little finger, to the thumb, to the palm, back. */
const LIMIT = { ulnar: 36, radial: 20, flex: 58, extend: 55 };
/** Shoulder in camera space (right arm). */
const SHOULDER = new THREE.Vector3(0.24, -0.36, 0.12);

export async function loadArms(ctx: GameContext): Promise<Arms> {
  const tex = (n: string, srgb = false) =>
    ctx.assets.texture(`models/arms/${n}.jpg`, srgb).then((t) => {
      t.flipY = false; // glTF UV convention
      t.anisotropy = 8;
      t.needsUpdate = true;
      return t;
    });
  const [gltf, skinMap, skinNor, skinArm, clothMap, clothNor, clothArm] =
    await Promise.all([
      ctx.assets.gltf("models/arms/arms.glb"),
      tex("skin_diff", true),
      tex("skin_nor"),
      tex("skin_arm"),
      tex("cloth_diff", true),
      tex("cloth_nor"),
      tex("cloth_arm"),
    ]);
  const make = (
    map: THREE.Texture,
    normalMap: THREE.Texture,
    arm: THREE.Texture,
  ) =>
    new THREE.MeshStandardMaterial({
      map,
      normalMap,
      normalScale: new THREE.Vector2(1, -1),
      roughnessMap: arm,
      metalness: 0,
      vertexColors: true, // contact shadows
      envMapIntensity: 0.75,
    });
  const skin = make(skinMap, skinNor, skinArm);
  scatter(skin);
  const cloth = make(clothMap, clothNor, clothArm);
  cloth.side = THREE.DoubleSide;

  const arm = (name: string): Arm => {
    const rig = gltf.scene.getObjectByName(name + "_rig");
    if (!rig) throw new Error("arms.glb: missing " + name);
    rig.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.material =
        (m.material as THREE.Material).name === "cloth" ? cloth : skin;
      m.frustumCulled = false;
      m.castShadow = false;
      m.receiveShadow = false;
    });
    const mesh = new THREE.Group();
    mesh.add(rig);
    const bone = (b: string) => rig.getObjectByName(`${name}_${b}`)!;
    const elbow = bone("fore").position.clone();
    return {
      mesh,
      forearm: elbow.clone().setY(0).normalize(),
      side: name[0] === "L" ? -1 : 1,
      elbow,
      wrist: bone("hand").position.clone(),
      bones: { upper: bone("upper"), fore: bone("fore"), twist: bone("twist") },
    };
  };
  return { grip: arm("L_grip"), draw: arm("R_draw"), knife: arm("R_knife") };
}

/** Light that has gone a little way through skin: the edge of the shadow turns soft and warm. */
function scatter(mat: THREE.MeshStandardMaterial): void {
  const chunk = THREE.ShaderChunk.lights_physical_pars_fragment;
  const from = "reflectedLight.directDiffuse += irradiance * diffuseBRDF";
  if (!chunk.includes(from)) return;
  const lit = chunk.replace(
    from,
    `vec3 skinWrap = vec3( 0.24, 0.10, 0.06 );
	vec3 skinLight = saturate( ( dot( geometryNormal, directLight.direction ) + skinWrap ) / ( 1.0 + skinWrap ) ) * directLight.color;
	reflectedLight.directDiffuse += skinLight * diffuseBRDF`,
  );
  mat.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace(
      "#include <lights_physical_pars_fragment>",
      lit,
    );
  };
  mat.customProgramCacheKey = () => "arm-skin";
}

const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
const _x = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _inv = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _d = new THREE.Vector3();
const _r = new THREE.Vector3();
const _u = new THREE.Vector3();

/** Clamp that starts to give way at three quarters of the limit. */
function soft(v: number, lo: number, hi: number): number {
  const l = v > 0 ? hi : lo;
  const a = Math.abs(v);
  const k = l * 0.75;
  const c = a <= k ? a : l - (l - k) * Math.exp(-(a - k) / (l - k));
  return v < 0 ? -c : c;
}

/**
 * Place an arm by the full orientation of its fist (handle +Y, knuckles -Z). The elbow goes
 * towards `elbow` as far as the wrist can bend. All arguments are in the arm's parent space.
 */
export function placeHand(
  arm: Arm,
  at: THREE.Vector3,
  q: THREE.Quaternion,
  elbow: THREE.Vector3,
): void {
  const { mesh, bones, side } = arm;
  mesh.position.copy(at);
  mesh.quaternion.copy(q);
  _q.copy(q).invert();
  // elbow -> wrist, in the frame of the fist
  _d.subVectors(elbow, at).applyQuaternion(_q);
  _d.subVectors(arm.wrist, _d).normalize();
  _r.subVectors(arm.wrist, arm.elbow);
  const len = _r.length();
  _r.multiplyScalar(1 / len);
  // sideways bend towards the little finger (+) or thumb (-); bend to the palm (+) or back (-)
  const dev0 = Math.atan2(_r.y, -_r.z);
  const flex0 = Math.asin(_r.x) * side;
  const dev = soft(
    Math.atan2(_d.y, -_d.z) - dev0,
    LIMIT.radial * DEG,
    LIMIT.ulnar * DEG,
  );
  const flex = soft(
    Math.asin(_d.x) * side - flex0,
    LIMIT.extend * DEG,
    LIMIT.flex * DEG,
  );
  const cf = Math.cos(flex + flex0);
  _d.set(
    Math.sin(flex + flex0) * side,
    Math.sin(dev + dev0) * cf,
    -Math.cos(dev + dev0) * cf,
  );
  // forearm: from its rest direction to the new one, hinged at the wrist
  bones.fore.quaternion.setFromUnitVectors(_r, _d);
  bones.fore.position.copy(arm.wrist).addScaledVector(_d, -len);
  bones.twist.quaternion.copy(bones.fore.quaternion);
  bones.twist.position.copy(bones.fore.position);
  // upper arm: on towards the shoulder (its rest direction goes on from the forearm's)
  _u.set(SHOULDER.x * side, SHOULDER.y, SHOULDER.z)
    .sub(at)
    .applyQuaternion(_q);
  _u.sub(bones.fore.position).normalize();
  bones.upper.position.copy(bones.fore.position);
  bones.upper.quaternion.setFromUnitVectors(_x.copy(_r).negate(), _u);
}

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
  _hand.setFromRotationMatrix(_m.multiply(_inv));
  placeHand(arm, at, _hand, elbow);
}
const _hand = new THREE.Quaternion();
