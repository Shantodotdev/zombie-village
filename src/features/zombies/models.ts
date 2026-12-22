import { fetchFile } from "../../core/fetch-file";
import * as THREE from "three";
import type { GameContext } from "../../core/types";
import { clone as SkeletonUtilsClone } from "three/examples/jsm/utils/SkeletonUtils.js";
import { grimeMaterial, TINTS } from "./materials";
import { TUNE } from "./tuning";
import { buildRagdollRig, type RagdollRig } from "../physics/ragdoll";
import { Anatomy } from "./anatomy";
import { borrow } from "./borrow";
import { possessed } from "./possessed";
import { weirdClips, type WeirdClip } from "./weird";

export type ClipKey =
  | "idle"
  | "walk"
  | "run"
  | "crawl"
  | "crawlRun"
  | "attack1"
  | "attack2"
  | "attackRun"
  | "scream"
  | "hit"
  | "death1"
  | "death2"
  | "crawlDeath"
  | "feed"
  | WeirdClip;

/** Hit proxy: capsule between two bones (stored relative to the first bone). */
export interface ProxySeg {
  bone: string;
  geometry: THREE.BufferGeometry;
  matrix: THREE.Matrix4;
  head: boolean;
}

export interface Template {
  id: string;
  /** Made for walking bent out of shape, and in this way only. */
  bent?: "spider" | "bridge";
  source: THREE.Object3D;
  clips: Partial<Record<ClipKey, THREE.AnimationClip>>;
  /** Per mesh name, material variants (grimed). */
  variants: Map<string, THREE.Material[]>;
  headBone: string;
  hipsBone: string;
  /** Head centre in head-bone space. */
  headLocal: THREE.Vector3;
  headRadius: number;
  segments: ProxySeg[];
  boundCenter: Map<string, THREE.Vector3>;
  boundRadius: number;
  /** Null when the skeleton has no ragdoll (old characters): death clips are used. */
  ragdoll: RagdollRig | null;
  /** How it comes apart; null when the skeleton is not known. */
  anatomy: Anatomy | null;
  height: number;
  /** "mixamo" or "cc0" - informational. */
  origin: string;
}

export interface ModelSet {
  origin: "mixamo" | "human" | "cc0";
  templates: Template[];
}

const TARGET_HEIGHT = 1.78;

function norm(name: string): string {
  return name
    .toLowerCase()
    .replace(/^mixamorig/, "")
    .replace(/[^a-z0-9]/g, "");
}

const BONE_ALIASES: Record<string, string[]> = {
  head: ["head"],
  neck: ["neck", "neck01"],
  hips: ["hips", "body", "pelvis"],
  chest: ["torso", "spine03", "spine2", "chest", "spine1"],
  uArmL: ["upperarml", "leftarm"],
  lArmL: ["lowerarml", "leftforearm"],
  handL: ["leftmiddle1", "middle1l", "lefthand", "handl"],
  uArmR: ["upperarmr", "rightarm"],
  lArmR: ["lowerarmr", "rightforearm"],
  handR: ["rightmiddle1", "middle1r", "righthand", "handr"],
  uLegL: ["upperlegl", "leftupleg", "thighl"],
  lLegL: ["lowerlegl", "leftleg", "calfl"],
  footL: ["footl", "leftfoot"],
  uLegR: ["upperlegr", "rightupleg", "thighr"],
  lLegR: ["lowerlegr", "rightleg", "calfr"],
  footR: ["footr", "rightfoot"],
};

function makeBoneFinder(root: THREE.Object3D) {
  const map = new Map<string, THREE.Object3D>();
  root.traverse((o) => {
    if ((o as THREE.Bone).isBone) map.set(norm(o.name), o);
  });
  return (key: string): THREE.Object3D | null => {
    for (const a of BONE_ALIASES[key] ?? []) {
      const b = map.get(a);
      if (b) return b;
    }
    return null;
  };
}

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 1, 0);
const _m = new THREE.Matrix4();

export type BuildTemplate = typeof buildTemplate;
function buildTemplate(
  id: string,
  gltfScene: THREE.Object3D,
  clips: Partial<Record<ClipKey, THREE.AnimationClip>>,
  origin: string,
  opts: {
    /** Keep the authored size (metres) instead of normalising to TARGET_HEIGHT. */
    keepSize?: boolean;
    /** Meshes that do not count when it is measured: long hair. */
    loose?: RegExp;
    variants?: (mesh: THREE.Mesh) => THREE.Material[];
  } = {},
): Template {
  const source = gltfScene;
  const nodeNames = new Set<string>();
  source.traverse((o) => nodeNames.add(o.name));
  const fclips: Partial<Record<ClipKey, THREE.AnimationClip>> = {};
  const cache = new Map<THREE.AnimationClip, THREE.AnimationClip>();
  for (const k of Object.keys(clips) as ClipKey[]) {
    const c = clips[k]!;
    let f = cache.get(c);
    if (!f) {
      const tracks = c.tracks.filter((t) =>
        nodeNames.has(t.name.slice(0, t.name.lastIndexOf("."))),
      );
      f = new THREE.AnimationClip(c.name, c.duration, tracks);
      cache.set(c, f);
    }
    fclips[k] = f;
  }
  source.traverse((o) => {
    if ((o as THREE.Light).isLight) o.visible = false;
  });
  const loose: [THREE.Object3D, THREE.Object3D][] = [];
  source.traverse((o) => {
    if ((o as THREE.Mesh).isMesh && opts.loose?.test(o.name))
      loose.push([o, o.parent!]);
  });
  for (const [o] of loose) o.removeFromParent();
  // normalise size, feet on the ground
  source.scale.setScalar(1);
  source.position.set(0, 0, 0);
  source.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(source, true);
  const h0 = Math.max(0.1, box.max.y - box.min.y);
  // crawl-posed or oddly sized files: use Box height but guard
  const s = opts.keepSize ? 1 : TARGET_HEIGHT / h0;
  source.scale.setScalar(s);
  source.updateMatrixWorld(true);
  box.setFromObject(source, true);
  source.position.y = -box.min.y;
  source.updateMatrixWorld(true);
  box.setFromObject(source, true);
  const height = box.max.y - box.min.y;
  for (const [o, up] of loose) up.add(o);
  source.updateMatrixWorld(true);

  const ragdoll = buildRagdollRig(source);
  const anatomy = ragdoll && new Anatomy(source);
  const find = makeBoneFinder(source);
  const head = find("head");
  const hips = find("hips");
  if (!head || !hips)
    throw new Error(`zombie rig ${id}: head/hips bone not found`);

  // head centre
  head.getWorldPosition(_a);
  const top = box.max.y;
  const centre = new THREE.Vector3(
    _a.x,
    _a.y + Math.max(0.05, (top - _a.y) * 0.5),
    _a.z,
  );
  const headLocal = head.worldToLocal(centre.clone());
  const headRadius = Math.max(0.13, Math.min(0.2, (top - _a.y) * 0.5));

  const segments: ProxySeg[] = [];
  const capsule = (
    keyA: string,
    keyB: string | null,
    radius: number,
    extraLen = 0,
  ) => {
    const A = find(keyA);
    const B = keyB ? find(keyB) : null;
    if (!A) return;
    A.getWorldPosition(_a);
    if (B) B.getWorldPosition(_b);
    else _b.set(_a.x, _a.y - 0.3, _a.z);
    const dir = _b.clone().sub(_a);
    const len = Math.max(0.05, dir.length() + extraLen);
    dir.normalize();
    const mid = _a
      .clone()
      .addScaledVector(dir, (len - extraLen) * 0.5 + extraLen * 0.25);
    _q.setFromUnitVectors(_up, dir);
    const world = new THREE.Matrix4().compose(
      mid,
      _q.clone(),
      new THREE.Vector3(1, 1, 1),
    );
    const local = _m.copy(A.matrixWorld).invert().multiply(world).clone();
    const geo = new THREE.CapsuleGeometry(
      radius,
      Math.max(0.01, len - radius * 2),
      2,
      6,
    );
    segments.push({ bone: A.name, geometry: geo, matrix: local, head: false });
  };
  // torso + pelvis
  capsule("hips", "neck", 0.21);
  capsule("uArmL", "lArmL", 0.075);
  capsule("lArmL", "handL", 0.065, 0.1);
  capsule("uArmR", "lArmR", 0.075);
  capsule("lArmR", "handR", 0.065, 0.1);
  capsule("uLegL", "lLegL", 0.11);
  capsule("lLegL", "footL", 0.09);
  capsule("uLegR", "lLegR", 0.11);
  capsule("lLegR", "footR", 0.09);
  // head sphere (a very short capsule)
  {
    const geo = new THREE.SphereGeometry(headRadius * 1.1, 8, 6);
    // headLocal is a point in bone space; the bone may carry a large scale, so build the
    // matrix from a unit-scale world transform like the other segments.
    const local = new THREE.Matrix4()
      .copy(head.matrixWorld)
      .invert()
      .multiply(
        new THREE.Matrix4().makeTranslation(centre.x, centre.y, centre.z),
      );
    segments.push({
      bone: head.name,
      geometry: geo,
      matrix: local,
      head: true,
    });
  }

  // bounding spheres per skinned mesh (mesh-local space), generous so any pose stays visible
  const boundCenter = new Map<string, THREE.Vector3>();
  const worldCentre = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const worldRadius = Math.max(size.x, size.y, size.z) * 0.75 + 0.5;
  let boundRadius = worldRadius;
  source.traverse((o) => {
    const sm = o as THREE.SkinnedMesh;
    if (sm.isSkinnedMesh) {
      const c = sm.worldToLocal(worldCentre.clone());
      boundCenter.set(sm.name, c);
      const ws = new THREE.Vector3();
      sm.matrixWorld.decompose(_a, _q, ws);
      boundRadius = worldRadius / Math.max(1e-6, ws.x);
    }
  });

  // material variants
  const variants = new Map<string, THREE.Material[]>();
  source.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (opts.variants) {
      variants.set(mesh.name, opts.variants(mesh));
      return;
    }
    const mat = Array.isArray(mesh.material)
      ? mesh.material[0]!
      : mesh.material;
    mesh.geometry.computeBoundingBox();
    const bb = mesh.geometry.boundingBox!;
    const unit = Math.max(bb.max.y - bb.min.y, bb.max.z - bb.min.z, 1e-3);
    variants.set(
      mesh.name,
      TINTS.map((t) => grimeMaterial(mat, t, unit)),
    );
  });

  return {
    id,
    source,
    clips: fclips,
    variants,
    headBone: head.name,
    hipsBone: hips.name,
    headLocal,
    headRadius,
    segments,
    boundCenter,
    boundRadius,
    ragdoll,
    anatomy: anatomy?.ok ? anatomy : null,
    height,
    origin,
  };
}

/* ---------------------------------------------------------------- CC0 set */

const CC0_SKINS = [
  "zombie_base",
  "zombie_sam",
  "zombie_matt",
  "zombie_shaun",
  "zombie_lis",
];

async function loadCC0(ctx: GameContext): Promise<ModelSet> {
  const base = await ctx.assets.gltf("zombies/zombie_base.glb");
  const byName = new Map(base.animations.map((c) => [c.name, c]));
  const g = (n: string) => byName.get(n);
  const clips: Partial<Record<ClipKey, THREE.AnimationClip>> = {};
  const set = (k: ClipKey, c?: THREE.AnimationClip) => {
    if (c) clips[k] = c;
  };
  set("idle", g("Idle"));
  set("walk", g("Walk"));
  set("run", g("Run"));
  set("crawl", g("Crawl"));
  set("crawlRun", g("Crawl"));
  set("attack1", g("Punch"));
  set("attack2", g("Idle_Attack"));
  set("attackRun", g("Run_Attack"));
  set("scream", g("Idle_Attack"));
  set("hit", g("HitReact"));
  set("death1", g("Death"));
  set("death2", g("Death"));
  const templates: Template[] = [];
  for (const name of CC0_SKINS) {
    try {
      const gl =
        name === "zombie_base"
          ? base
          : await ctx.assets.gltf(`zombies/${name}.glb`);
      // GLTF scenes are cached by Assets; template mutates source scale, so clone first.
      const src = SkeletonUtilsClone(gl.scene);
      templates.push(buildTemplate(name, src, clips, "cc0"));
    } catch (e) {
      console.warn("[zombies] skin failed", name, e);
    }
  }
  if (!templates.length) throw new Error("no CC0 zombie skins loaded");
  return { origin: "cc0", templates };
}

/* ------------------------------------------------- realistic human set (tools/zombies) */

const HUMANS = ["farmer", "woman", "heavy", "lean"];
/** Natural ground speed (m/s) of the authored in-place clips; retimed to TUNE.clipRef. */
const HUMAN_SPEED = { walk: 1.0, run: 3.26, crawl: 0.45 };

function retime(
  clip: THREE.AnimationClip,
  natural: number,
  ref: number,
): THREE.AnimationClip {
  const k = natural / ref;
  if (Math.abs(k - 1) < 0.02) return clip;
  const c = clip.clone();
  for (const t of c.tracks) t.times = t.times.map((v) => v * k);
  c.duration *= k;
  return c;
}

async function loadHumans(ctx: GameContext): Promise<ModelSet> {
  // on one knee, both hands at the ground: Owalis picking flowers, or a zombie that eats
  const feed = await borrow(ctx, "villagers/iris.glb", "pick");
  const templates = await Promise.all(
    HUMANS.map(async (name): Promise<Template | null> => {
      try {
        const dir = "zombies/human/";
        const [gl, sd, sn, sa, cd, cn, ca] = await Promise.all([
          ctx.assets.gltf(`${dir}human_${name}.glb`),
          ctx.assets.texture(`${dir}${name}_skin_diff.jpg`, true),
          ctx.assets.texture(`${dir}${name}_skin_nor.jpg`, false),
          ctx.assets.texture(`${dir}${name}_skin_arm.jpg`, false),
          ctx.assets.texture(`${dir}${name}_cloth_diff.webp`, true),
          ctx.assets.texture(`${dir}${name}_cloth_nor.jpg`, false),
          ctx.assets.texture(`${dir}${name}_cloth_arm.jpg`, false),
        ]);
        for (const t of [sd, sn, sa, cd, cn, ca]) {
          t.flipY = false; // glTF uv convention
          t.anisotropy = 4;
          t.needsUpdate = true;
        }
        const clips: Partial<Record<ClipKey, THREE.AnimationClip>> = {};
        for (const c of gl.animations) clips[c.name as ClipKey] = c;
        const ref = TUNE.clipRef;
        for (const k of ["walk", "run", "crawl"] as const)
          if (clips[k]) clips[k] = retime(clips[k], HUMAN_SPEED[k], ref[k]);
        clips.crawlRun = clips.crawl;
        clips.attackRun = clips.attack1;
        Object.assign(clips, weirdClips(gl.scene));
        clips.feed = feed?.(gl.scene);
        // same textures, different complexion and dye per variant
        const skinTint = [0xffffff, 0xe6ecd8, 0xd8dce6, 0xf2e2cc];
        const clothTint = [0xffffff, 0xc6ccb2, 0xb8c0cc, 0xdcc8a2];
        const variants = (mesh: THREE.Mesh): THREE.Material[] => {
          const cloth = mesh.name.includes("cloth");
          return (cloth ? clothTint : skinTint).map(
            (tint) =>
              new THREE.MeshStandardMaterial(
                cloth
                  ? {
                      color: tint,
                      map: cd,
                      normalMap: cn,
                      // leather, hair, dried blood and the buckle each have their own sheen
                      roughnessMap: ca,
                      metalnessMap: ca,
                      aoMap: ca, // keeps the sky's sheen off the hair
                      roughness: 1,
                      metalness: 1,
                      alphaTest: 0.5,
                      side: THREE.DoubleSide,
                      envMapIntensity: 0.5,
                    }
                  : {
                      color: tint,
                      map: sd,
                      normalMap: sn,
                      aoMap: sa,
                      // mouth, nostrils and lids go dark; elsewhere the albedo carries the shading
                      roughnessMap: sa,
                      roughness: 1,
                      metalness: 0,
                      envMapIntensity: 0.6,
                    },
              ),
          );
        };
        return buildTemplate(
          name,
          SkeletonUtilsClone(gl.scene),
          clips,
          "human",
          { keepSize: true, variants },
        );
      } catch (e) {
        console.warn("[zombies] human failed", name, e);
        return null;
      }
    }),
  );
  const ok = templates.filter((t): t is Template => !!t);
  if (!ok.length) throw new Error("no human zombies loaded");
  ok.push(...(await possessed(ctx, buildTemplate)));
  return { origin: "human", templates: ok };
}

/* ------------------------------------------------------------- Mixamo set */

interface MixamoManifest {
  characters: string[];
  animations: Record<string, string>;
}

function makeInPlace(clip: THREE.AnimationClip): void {
  for (const tr of clip.tracks) {
    if (!/hips\.position$/i.test(tr.name)) continue;
    const v = tr.values as unknown as Float32Array;
    const x0 = v[0]!;
    const z0 = v[2]!;
    for (let i = 0; i < v.length; i += 3) {
      v[i] = x0;
      v[i + 2] = z0;
    }
  }
}

async function loadMixamo(
  ctx: GameContext,
  man: MixamoManifest,
): Promise<ModelSet> {
  const clips: Partial<Record<ClipKey, THREE.AnimationClip>> = {};
  await Promise.all(
    Object.entries(man.animations).map(async ([key, file]) => {
      try {
        const gl = await ctx.assets.gltf(`mixamo/${file}`);
        const src = gl.animations[0];
        if (!src) return;
        const clip = src.clone();
        clip.name = key;
        makeInPlace(clip);
        clips[key as ClipKey] = clip;
      } catch (e) {
        console.warn("[zombies] mixamo clip failed", key, file, e);
      }
    }),
  );
  // sensible fallbacks
  const fb = (k: ClipKey, ...from: ClipKey[]) => {
    if (clips[k]) return;
    for (const f of from) if (clips[f]) return void (clips[k] = clips[f]);
  };
  fb("idle", "walk");
  fb("walk", "idle");
  fb("run", "walk");
  fb("crawl", "walk");
  fb("crawlRun", "crawl");
  fb("attack1", "attack2", "idle");
  fb("attack2", "attack1");
  fb("attackRun", "attack1");
  fb("scream", "attack2", "attack1", "idle");
  fb("hit", "idle");
  fb("death1", "death2");
  fb("death2", "death1");
  fb("crawlDeath", "death1", "death2");
  if (!clips.idle || !clips.walk)
    throw new Error("mixamo manifest lacks idle/walk");
  const templates: Template[] = [];
  for (const file of man.characters) {
    try {
      const gl = await ctx.assets.gltf(`mixamo/${file}`);
      templates.push(
        buildTemplate(file, SkeletonUtilsClone(gl.scene), clips, "mixamo"),
      );
    } catch (e) {
      console.warn("[zombies] mixamo character failed", file, e);
    }
  }
  if (!templates.length) throw new Error("no mixamo characters loaded");
  return { origin: "mixamo", templates };
}

export async function loadModelSet(ctx: GameContext): Promise<ModelSet> {
  try {
    const res = await fetchFile("/assets/mixamo/manifest.json", {
      cache: "no-cache",
    });
    if (res.ok) {
      const man = (await res.json()) as MixamoManifest;
      if (
        man &&
        Array.isArray(man.characters) &&
        man.characters.length &&
        man.animations
      ) {
        return await loadMixamo(ctx, man);
      }
    }
  } catch {
    /* no mixamo set (404 / html fallback / bad json): use the CC0 characters */
  }
  try {
    return await loadHumans(ctx);
  } catch (e) {
    console.warn("[zombies] falling back to the simple characters", e);
  }
  return loadCC0(ctx);
}
