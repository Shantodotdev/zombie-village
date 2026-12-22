import * as THREE from "three";
import type { GameContext } from "../../core/types";
import { clone } from "three/examples/jsm/utils/SkeletonUtils.js";
import { borrow } from "./borrow";
import type { BuildTemplate, ClipKey, Template } from "./models";
import { weirdClips } from "./weird";

/**
 * The possessed woman (made in tools/possessed), who only ever walks bent out of shape. Hair and
 * gown have been hung for the pose she is in, so there is one of her for each; and one whose hair
 * has mostly come out. While she lives a morph target gives the cloth its fall and the joints
 * their girth; without it the gown clings to the body, as it should once that lies on the ground.
 */
const DIR = "zombies/human/";
/** What the walking dead lend her for when a leg is gone. */
const LENT: ClipKey[] = ["crawl", "idle", "hit"];
/** Share of the hair (in whole locks) that the thin one has left. */
const THIN = 0.42;

/**
 * Pale things turn blue under the night sky: its light falls on her without most of the colour.
 * `wet`: black hair, which would be a hole in the picture without some sheen.
 */
const underSky =
  (wet: boolean) =>
  (sh: { fragmentShader: string }): void => {
    const grey = (v: string, k: number, gain: number) =>
      `${v} = mix(${v}, vec3(dot(${v}, vec3(0.333))), ${k.toFixed(2)}) * ${gain.toFixed(2)};\n`;
    sh.fragmentShader = sh.fragmentShader
      .replace(
        "#include <lights_fragment_maps>",
        "#include <lights_fragment_maps>\n" +
          (wet
            ? grey("irradiance", 1, 1.3) + grey("radiance", 0.9, 0.55)
            : grey("irradiance", 0.84, 1.1) + grey("radiance", 0.8, 0.8)),
      )
      .replace(
        "#include <lights_physical_fragment>",
        "#include <lights_physical_fragment>\n" +
          (wet
            ? "material.specularColor *= 0.45; material.specularColorBlended *= 0.45;"
            : ""),
      )
      .replace(
        "#include <emissivemap_fragment>",
        // nothing else on her is as smooth as her eyes: they are never quite dark
        wet
          ? "#include <emissivemap_fragment>"
          : "#include <emissivemap_fragment>\nif (roughnessFactor < 0.13) totalEmissiveRadiance += diffuseColor.rgb * 0.16;",
      );
  };

const HALF = new THREE.Quaternion();
const TURN = new THREE.Quaternion();

/**
 * A bone between a limb and the one above it, that keeps itself in place: it swings with the limb,
 * but turns about its length only by a share of the limb's turn. She has her thighs or upper arms
 * turned back to front, and without these the skin is wrung to a stalk at the joint. The names and
 * shares are those of ROOTS in tools/possessed/common.py.
 */
class LimbRoot extends THREE.Bone {
  share = 0;
  /** The limb's rest rotation, and this bone's own. */
  readonly limb0 = new THREE.Quaternion();
  readonly own0 = new THREE.Quaternion();
  /** The way the limb points at rest, in the space of the bone above. */
  readonly along = new THREE.Vector3();
  private limb: THREE.Object3D | null = null;

  /** Of `thigh_root1_l`: `thigh_l`. */
  private get limbName(): string {
    return this.name.replace(/_root\d/, "");
  }

  /** Take the place of a plain bone of the file; the skeleton must be at rest. */
  static replace(old: THREE.Object3D): LimbRoot | null {
    const up = old.parent;
    const b = new LimbRoot();
    b.name = old.name;
    const limb = up?.children.find((c) => c.name === b.limbName);
    const next = limb?.children.find((c) => /^(calf|lowerarm)_/.test(c.name));
    if (!up || !limb || !next) return null;
    b.position.copy(old.position);
    b.quaternion.copy(old.quaternion);
    b.share = old.name.includes("_root1") ? 0.5 : 0;
    b.limb0.copy(limb.quaternion);
    b.own0.copy(old.quaternion);
    b.along.copy(next.position).applyQuaternion(limb.quaternion).normalize();
    up.add(b);
    old.removeFromParent();
    return b;
  }

  override copy(source: this, recursive?: boolean): this {
    super.copy(source, recursive);
    this.share = source.share;
    this.limb0.copy(source.limb0);
    this.own0.copy(source.own0);
    this.along.copy(source.along);
    this.limb = null;
    return this;
  }

  override updateMatrix(): void {
    if (this.limb?.parent !== this.parent)
      this.limb =
        this.parent?.children.find((c) => c.name === this.limbName) ?? null;
    if (this.limb) {
      // the limb's movement from rest: first the turn about its length, then the swing
      TURN.copy(this.limb.quaternion).multiply(HALF.copy(this.limb0).invert());
      let a = 2 * Math.atan2(this.along.dot(TURN), TURN.w);
      if (a > Math.PI) a -= 2 * Math.PI;
      else if (a < -Math.PI) a += 2 * Math.PI;
      // more than a quarter and a bit: always the same way round, outwards
      const way = this.name.endsWith("_l") ? -1 : 1;
      if (Math.abs(a) > 1.7 && Math.sign(a) !== way) a += way * 2 * Math.PI;
      HALF.setFromAxisAngle(this.along, -(1 - this.share) * a);
      this.quaternion.copy(TURN).multiply(HALF).multiply(this.own0);
    }
    super.updateMatrix();
  }
}

/** Put those bones into the skeleton that came with the file. */
function driveRoots(scene: THREE.Object3D): void {
  const plain: THREE.Object3D[] = [];
  scene.traverse((o) => {
    if (/_root\d_[lr]$/.test(o.name) && !(o instanceof LimbRoot)) plain.push(o);
  });
  for (const old of plain) {
    const b = LimbRoot.replace(old);
    if (!b) continue;
    scene.traverse((o) => {
      const bones = (o as THREE.SkinnedMesh).skeleton?.bones;
      const i = bones?.indexOf(old as THREE.Bone) ?? -1;
      if (i >= 0) bones![i] = b;
    });
  }
}

/** The same shape with only the morph target of this pose, or none. */
function only(g: THREE.BufferGeometry, target: number): THREE.BufferGeometry {
  const c = new THREE.BufferGeometry();
  c.index = g.index;
  for (const [k, a] of Object.entries(g.attributes)) c.setAttribute(k, a);
  for (const k of ["position", "normal"] as const) {
    const a = g.morphAttributes[k]?.[target];
    if (a) c.morphAttributes[k] = [a];
  }
  c.morphTargetsRelative = g.morphTargetsRelative;
  return c;
}

export async function possessed(
  ctx: GameContext,
  build: BuildTemplate,
): Promise<Template[]> {
  try {
    const T = (name: string, colour: boolean) =>
      ctx.assets.texture(`${DIR}possessed_${name}`, colour);
    const [gl, sd, sn, sa, cd, cs, cb, ca, hd, hn, ha, ...lent] =
      await Promise.all([
        ctx.assets.gltf(`${DIR}possessed.glb`),
        T("skin_diff.jpg", true),
        T("skin_nor.jpg", false),
        T("skin_arm.jpg", false),
        T("cloth_diff.webp", true),
        T("cloth_spider_nor.jpg", false),
        T("cloth_bridge_nor.jpg", false),
        T("cloth_arm.jpg", false),
        T("hair_diff.webp", true),
        T("hair_nor.jpg", false),
        T("hair_arm.jpg", false),
        ...LENT.map((k) => borrow(ctx, `${DIR}human_woman.glb`, k)),
      ]);
    for (const t of [sd, sn, sa, cd, cs, cb, ca, hd, hn, ha]) {
      t.flipY = false; // glTF uv convention
      t.anisotropy = 8;
      t.needsUpdate = true;
    }
    driveRoots(gl.scene);
    const clips: Partial<Record<ClipKey, THREE.AnimationClip>> = weirdClips(
      gl.scene,
    );
    LENT.forEach((k, i) => (clips[k] = lent[i]?.(gl.scene)));

    const skin = [0xffe6c4, 0xeadcc0, 0xf0d8b0, 0xdcd4b4].map(
      (color) =>
        new THREE.MeshStandardMaterial({
          color,
          map: sd,
          normalMap: sn,
          aoMap: sa,
          roughnessMap: sa,
          roughness: 1,
          metalness: 0,
          envMapIntensity: 0.6,
        }),
    );
    const gown = (folds: THREE.Texture) =>
      [0xffffff, 0xd0d4cc, 0xe6d8bc, 0xbfc4cc].map(
        (color) =>
          new THREE.MeshStandardMaterial({
            color,
            map: cd,
            normalMap: folds,
            aoMap: ca,
            roughnessMap: ca,
            roughness: 1,
            metalness: 0,
            alphaTest: 0.5,
            side: THREE.DoubleSide,
            envMapIntensity: 0.5,
          }),
      );
    const hair = new THREE.MeshStandardMaterial({
      color: 0x666a74, // lamplight would make it brown
      map: hd,
      normalMap: hn,
      aoMap: ha,
      roughnessMap: ha,
      roughness: 1,
      metalness: 0,
      alphaTest: 0.4,
      side: THREE.DoubleSide,
    });
    hair.onBeforeCompile = underSky(true);
    hair.customProgramCacheKey = () => "wet-hair";
    const dim = underSky(false);
    const inTheDark = (m: THREE.MeshStandardMaterial) => {
      m.onBeforeCompile = dim;
      m.customProgramCacheKey = () => "possessed";
      return m;
    };
    skin.forEach(inTheDark);

    const make = (bent: "spider" | "bridge", thin: boolean): Template => {
      const body = clone(gl.scene);
      const gone: THREE.Object3D[] = [];
      body.traverse((o) => {
        const m = o as THREE.SkinnedMesh;
        if (!m.isSkinnedMesh) return;
        const k = m.name;
        // hair fallen past the crown would stand on end if she had to crawl on her belly
        const spare = bent === "bridge" && k.includes("hair_spider");
        if (spare) {
          m.visible = false;
          m.userData.spare = true;
        } else if (!k.includes("skin") && !k.includes(bent)) {
          gone.push(m);
          return;
        }
        const names = m.morphTargetDictionary ?? {};
        m.geometry = only(m.geometry, names[bent] ?? names.hang ?? -1);
        m.updateMorphTargets();
        if (thin && k.includes("hair")) {
          const i = m.geometry.index!;
          const n = Math.floor((i.count * THIN) / 6) * 6;
          m.geometry.setIndex(
            new THREE.BufferAttribute(i.array.slice(0, n), 1),
          );
        }
      });
      for (const o of gone) o.removeFromParent();
      const folds = gown(bent === "bridge" ? cb : cs).map(inTheDark);
      return {
        ...build(
          `possessed-${bent}${thin ? "-thin" : ""}`,
          body,
          clips,
          "human",
          {
            keepSize: true,
            loose: /hair/,
            variants: (m) =>
              m.name.includes("hair")
                ? [hair]
                : m.name.includes("cloth")
                  ? folds
                  : skin,
          },
        ),
        bent,
      };
    };
    return [make("spider", false), make("bridge", false), make("spider", true)];
  } catch (e) {
    console.warn("[zombies] the possessed woman failed", e);
    return [];
  }
}
