import * as THREE from "three";
import type { GameContext } from "../../core/types";
import type { Tool } from "./roster";

/**
 * What only Owalis has: hair made of strands that catch the light, skin that lets a little of it
 * through, and the things she carries (a basket of flowers, a wreath in the making, a lantern).
 */

const DIR = "villagers/";

/** The lantern in her hand lights her, without being one more light for everything else. */
const lamp = {
  /** Its place in view space; w = strength in candela. */
  at: { value: new THREE.Vector4(0, 0, 0, 0) },
  color: { value: new THREE.Color(0xffc48a) },
};

const swap = (s: string, from: string, to: string) => {
  if (!s.includes(from)) console.warn("[iris] shader changed:", from);
  return s.replace(from, to);
};

/**
 * The sun of the game and a lamp an arm's length away are both strong enough to turn her into one
 * flat patch. Strong light is held back a little, and very orange light loses some of its colour.
 */
const DIRECT = swap(
  swap(
    THREE.ShaderChunk.lights_physical_pars_fragment,
    "void RE_Direct_Physical( const in IncidentLight directLight,",
    `vec3 tame(vec3 c) {
	float top = max(c.r, max(c.g, c.b));
	float low = min(c.r, min(c.g, c.b));
	float tint = top > 0.0 ? (top - low) / top : 0.0;
	c = mix(c, vec3(dot(c, vec3(0.3, 0.55, 0.15))), smoothstep(0.35, 0.9, tint) * 0.55);
	return c / (1.0 + top * HOLD);
}
void RE_Direct_Physical( const in IncidentLight rawLight,`,
  ),
  "float dotNL = saturate( dot( geometryNormal, directLight.direction ) );",
  `IncidentLight directLight = rawLight;
	directLight.color = tame(rawLight.color);
	float dotNL = saturate( dot( geometryNormal, directLight.direction ) );`,
);
const LAMP = /* glsl */ `
#include <lights_fragment_begin>
if (uLampAt.w > 0.0) {
  vec3 toLamp = uLampAt.xyz - geometryPosition;
  float gap = dot(toLamp, toLamp);
  directLight.direction = toLamp / sqrt(gap);
  directLight.color = uLampColor * uLampAt.w / (gap + 0.25);
  directLight.visible = true;
  RE_Direct(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
}`;

/** Light that goes a little way round the edge of shadow, red the furthest, as it does in skin. */
const SKIN = swap(
  DIRECT,
  "reflectedLight.directDiffuse += irradiance * diffuseBRDF * ( 1.0 - F );",
  /* glsl */ `
	vec3 round_ = vec3(0.50, 0.36, 0.31);
	vec3 soft = saturate((dot(geometryNormal, directLight.direction) + round_) / (1.0 + round_)) / (1.0 + round_ * 0.35);
	reflectedLight.directDiffuse += soft * directLight.color * diffuseBRDF * ( 1.0 - F );`,
);

/** Two sheens along the strands: a narrow white one and a broad one in the colour of the hair. */
const HAIR = swap(
  swap(
    swap(
      DIRECT,
      "void RE_Direct_Physical(",
      /* glsl */ `
vec3 strandT; vec3 strandN; float strandJ;
float strand(vec3 h, float lean, float tight) {
  float a = dot(normalize(strandT + strandN * lean), h);
  return pow(max(0.0, 1.0 - a * a), tight * 0.5);
}
void RE_Direct_Physical(`,
    ),
    "float dotNL = saturate( dot( geometryNormal, directLight.direction ) );",
    "float dotNL = saturate( dot( geometryNormal, directLight.direction ) * 0.82 + 0.18 );",
  ),
  "vec3 specularBRDF = BRDF_GGX( directLight.direction, geometryViewDir, geometryNormal, material );",
  /* glsl */ `vec3 hairH = normalize(directLight.direction + geometryViewDir);
	vec3 specularBRDF = vec3(0.05) * strand(hairH, strandJ - 0.10, 70.0) + material.diffuseColor * 0.62 * strand(hairH, strandJ + 0.10, 18.0);`,
);

/** How far towards the sun a surface looks for shade (m): the shadow map is too coarse for a nose. */
const CLEAR = { skin: 0.4, hair: 0.3, cloth: 0.1 };

function light(m: THREE.Material, direct: string | null): void {
  const key = direct === HAIR ? "hair" : direct ? "skin" : "cloth";
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uLampAt = lamp.at;
    sh.uniforms.uLampColor = lamp.color;
    let f = swap(
      sh.fragmentShader,
      "#include <common>",
      "#include <common>\nuniform vec4 uLampAt;\nuniform vec3 uLampColor;",
    );
    f = swap(f, "#include <lights_fragment_begin>", LAMP);
    f = swap(
      f,
      "#include <lights_physical_pars_fragment>",
      `#define HOLD ${key === "skin" ? "0.09" : "0.05"}\n${direct ?? DIRECT}`,
    );
    // fine strands and lashes keep their body when the picture is small
    if (key !== "skin")
      f = swap(
        f,
        "#include <map_fragment>",
        `#include <map_fragment>
vec2 texel = vMapUv * vec2(textureSize(map, 0));
vec2 ddx = dFdx(texel), ddy = dFdy(texel);
diffuseColor.a *= 1.0 + 0.25 * max(0.0, 0.5 * log2(max(dot(ddx, ddx), dot(ddy, ddy))));`,
      );
    sh.vertexShader = swap(
      sh.vertexShader,
      "#include <shadowmap_vertex>",
      `#include <shadowmap_vertex>
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
  // along the light, whatever its depth range: the third row of the matrix is that direction
  vec3 toSun = vec3(directionalShadowMatrix[0][0][2], directionalShadowMatrix[0][1][2], directionalShadowMatrix[0][2][2]);
  vDirectionalShadowCoord[0].z -= ${CLEAR[key].toFixed(2)} * length(toSun);
#endif`,
    );
    if (direct === HAIR) {
      // both sides of a lock are lit as the outside of the head of hair is
      f = swap(
        f,
        "#include <normal_fragment_begin>",
        swap(
          THREE.ShaderChunk.normal_fragment_begin,
          "normal *= faceDirection;",
          "faceDirection = 1.0;\nfloat away = dot(normal, normalize(vViewPosition));\nif (away < 0.0) normal = normalize(normal - normalize(vViewPosition) * away * 1.35);",
        ),
      );
      f = swap(
        f,
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
strandN = nonPerturbedNormal;
// a frame may have no direction at all where the picture is stretched to nothing
strandT = normalize(tbn[1] - normal * dot(tbn[1], normal) + vec3(1e-5));
strandJ = (diffuseColor.r - 0.12) * 0.5;`,
      );
    }
    sh.fragmentShader = f;
  };
  m.customProgramCacheKey = () => "iris-" + key;
}

let made: Promise<THREE.MeshStandardMaterial> | null = null;

/** Hair, flowers and wicker share one sheet of pictures. */
function hairMaterial(ctx: GameContext): Promise<THREE.MeshStandardMaterial> {
  return (made ??= Promise.all([
    ctx.assets.texture(`${DIR}iris_hair_diff.webp`, true),
    ctx.assets.texture(`${DIR}iris_hair_nor.jpg`, false),
  ]).then(([map, normalMap]) => {
    for (const t of [map, normalMap]) {
      t.flipY = false;
      t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
      t.anisotropy = 8;
      t.needsUpdate = true;
    }
    return new THREE.MeshStandardMaterial({
      map,
      normalMap,
      roughness: 0.62,
      metalness: 0,
      envMapIntensity: 0.38,
      side: THREE.DoubleSide,
      // the scene is drawn with multisampling: fine strands fade instead of flickering
      alphaTest: 0.32,
      alphaToCoverage: true,
    });
  }));
}

/** Prepares her materials; returns the one for her hair. */
export async function irisLook(
  ctx: GameContext,
  skin: THREE.MeshStandardMaterial,
  cloth: THREE.MeshStandardMaterial,
): Promise<THREE.Material> {
  const base = await hairMaterial(ctx);
  const hair = base.clone();
  // the sun of the game is strong: fair skin and linen need room before they turn white
  skin.color.setRGB(0.61, 0.545, 0.515);
  cloth.color.setRGB(0.8, 0.79, 0.77);
  cloth.alphaToCoverage = true; // lashes and fringes
  light(hair, HAIR);
  light(skin, SKIN);
  light(cloth, null);
  return hair;
}

function glowTexture(): THREE.Texture {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, "rgba(255,226,170,1)");
  r.addColorStop(0.2, "rgba(255,168,88,0.5)");
  r.addColorStop(1, "rgba(255,140,60,0)");
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Height of a lantern's ring above its foot. */
const RING = 0.284;

/** A lantern that is always lit; it stands on its foot at the origin. */
async function lantern(ctx: GameContext): Promise<THREE.Object3D> {
  const gl = await ctx.assets.gltf("models/Lantern_01.glb");
  const out = new THREE.Group();
  out.name = "lantern";
  gl.scene.traverse((o) => {
    const m = o as THREE.Mesh;
    const src = m.material as THREE.MeshStandardMaterial | undefined;
    if (!m.isMesh || !src || src.name.includes("glass")) return;
    // the file has its brass marked as clear glass
    const brass = new THREE.MeshStandardMaterial({
      map: src.map,
      normalMap: src.normalMap,
      roughnessMap: src.roughnessMap,
      metalnessMap: src.metalnessMap,
      metalness: 0.8,
      emissive: 0xff9a4a,
      emissiveIntensity: 0.06,
      side: THREE.DoubleSide,
    });
    out.add(new THREE.Mesh(m.geometry, brass));
  });
  const flame = new THREE.Mesh(
    new THREE.SphereGeometry(0.013, 8, 6).scale(1, 1.8, 1),
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.5, 0.86, 0.34),
      toneMapped: false,
      fog: false,
    }),
  );
  flame.position.y = 0.1;
  const glow = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: glowTexture(),
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
      opacity: 0.3,
      fog: false,
      toneMapped: false,
    }),
  );
  glow.position.y = 0.1;
  glow.scale.setScalar(0.55);
  glow.renderOrder = 5;
  glow.raycast = () => {};
  // the light on the ground round it, shown once it has been set down
  const pool = new THREE.Mesh(
    new THREE.CircleGeometry(1.5, 24).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({
      map: glow.material.map,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
      opacity: 0.22,
      fog: false,
    }),
  );
  pool.name = "pool";
  pool.position.y = 0.04;
  pool.visible = false;
  pool.raycast = () => {};
  out.add(flame, glow, pool);
  return out;
}

export async function irisTools(
  ctx: GameContext,
): Promise<Partial<Record<Tool, THREE.Object3D>>> {
  const [gl, mat, lit] = await Promise.all([
    ctx.assets.gltf(`${DIR}iris_props.glb`),
    hairMaterial(ctx),
    lantern(ctx),
  ]);
  const out: Partial<Record<Tool, THREE.Object3D>> = { lantern: lit };
  for (const n of ["basket", "wreath", "posy"] as const) {
    const o = gl.scene.getObjectByName(n);
    if (!o) continue;
    o.traverse((k) => {
      if ((k as THREE.Mesh).isMesh) (k as THREE.Mesh).material = mat;
    });
    out[n] = o;
  }
  return out;
}

const _q = new THREE.Quaternion();
const _r = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _e = new THREE.Euler();

/**
 * Hangs one of her things on her body. What is returned must run after every animation step: it
 * keeps the basket and the lantern hanging straight down, swinging a little.
 */
export function carry(
  root: THREE.Object3D,
  model: THREE.Object3D,
  tool: Tool,
  thing: THREE.Object3D,
): ((t: number, moving: number, kneeling: boolean) => void) | null {
  if (tool === "wreath") {
    const ring = new THREE.Group();
    ring.add(thing);
    ring.position.set(0, 0.722, 0.315);
    ring.rotation.x = 0.5;
    ring.visible = false;
    model.add(ring);
    return (t) => {
      ring.visible = thing.visible;
      thing.rotation.y = t * 0.16;
    };
  }
  const arm = tool === "basket";
  const bone = model.getObjectByName(arm ? "lowerarm_l" : "hand_r");
  const hand = model.getObjectByName("hand_l");
  if (!bone || !hand) return null;
  const at = arm
    ? hand.position.clone().multiplyScalar(0.5)
    : new THREE.Vector3(-0.0262, 0.0806, 0.0185);
  bone.add(thing);
  return (t, moving, kneeling) => {
    if (!thing.visible) return;
    bone.getWorldQuaternion(_q).invert();
    if (arm && kneeling) {
      // both hands are needed: the basket stands on the ground beside her
      thing.quaternion.copy(root.getWorldQuaternion(_r)).premultiply(_q);
      bone.worldToLocal(root.localToWorld(thing.position.set(0.4, 0.3, 0.34)));
      return;
    }
    root.getWorldQuaternion(_r);
    const k = 0.02 + 0.05 * moving;
    _e.set(
      Math.sin(t * 6.1) * k,
      arm ? 0.45 : 0.3,
      Math.sin(t * 3.05 + 0.6) * k,
    );
    thing.quaternion.setFromEuler(_e).premultiply(_r).premultiply(_q);
    // the origin of the basket is the top of its handle, of the lantern its foot
    if (arm) _v.set(0, 0.036, 0);
    else _v.set(0, -RING, 0).applyEuler(_e);
    thing.position.copy(at).add(_v.applyQuaternion(_q));
  };
}

/** Lights her by the lantern she holds; call once a frame, null when it is not there. */
export function lampLight(ctx: GameContext, thing: THREE.Object3D | null) {
  const k = thing ? Math.min(1, 0.25 + (ctx.time?.nightFactor ?? 0) * 2) : 0;
  lamp.at.value.w = k * 0.22;
  if (!thing) return;
  thing.getWorldPosition(_w);
  _w.y += 0.12;
  _w.applyMatrix4(ctx.camera.matrixWorldInverse);
  lamp.at.value.x = _w.x;
  lamp.at.value.y = _w.y;
  lamp.at.value.z = _w.z;
}
