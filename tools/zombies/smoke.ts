/**
 * Headless smoke test (no browser): bundles with rolldown and runs the zombie system in Node
 * against stub game context. Usage: see tools/zombies/smoke.sh
 */
import * as THREE from "three";
import { readFileSync } from "node:fs";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { EventBus } from "../../src/core/events";
import { CollisionWorld } from "../../src/core/collision";
import { createZombies } from "../../src/zombies/zombies";
import { loadModelSet } from "../../src/zombies/models";
import { clone } from "three/examples/jsm/utils/SkeletonUtils.js";

const g = globalThis as unknown as Record<string, unknown>;
g.location = { search: "?debug" };
const listeners: Record<string, ((e: unknown) => void)[]> = {};
g.addEventListener = (n: string, f: (e: unknown) => void) =>
  (listeners[n] ??= []).push(f);
g.removeEventListener = () => {};
g.document = {
  createElement: () => ({
    width: 0,
    height: 0,
    getContext: () => ({
      createRadialGradient: () => ({ addColorStop() {} }),
      fillRect() {},
      set fillStyle(_v: unknown) {},
    }),
  }),
};

function stripTextures(buf: Buffer): ArrayBuffer {
  const jsonLen = buf.readUInt32LE(12);
  const j = JSON.parse(buf.subarray(20, 20 + jsonLen).toString());
  delete j.images;
  delete j.textures;
  delete j.samplers;
  for (const m of j.materials ?? []) {
    if (m.pbrMetallicRoughness) delete m.pbrMetallicRoughness.baseColorTexture;
  }
  let js = Buffer.from(JSON.stringify(j));
  while (js.length % 4) js = Buffer.concat([js, Buffer.from(" ")]);
  const rest = buf.subarray(20 + jsonLen);
  const out = Buffer.alloc(20 + js.length + rest.length);
  buf.copy(out, 0, 0, 12);
  out.writeUInt32LE(out.length, 8);
  out.writeUInt32LE(js.length, 12);
  out.write("JSON", 16);
  js.copy(out, 20);
  rest.copy(out, 20 + js.length);
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.length);
}

const MX = process.env.MIXAMO_DIR;
g.fetch = async (url: string) => {
  if (MX && url.endsWith("mixamo/manifest.json")) {
    const body = readFileSync(MX + "/manifest.json", "utf8");
    return { ok: true, json: async () => JSON.parse(body) };
  }
  return { ok: false, json: async () => ({}) };
};
const loader = new GLTFLoader();
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.05, 1200);
camera.position.set(2, 1.65, 8);
camera.updateMatrixWorld();
const events = new EventBus();
const kills: string[] = [];
events.on("zombie-killed", (e) =>
  kills.push(e.kind + (e.headshot ? "-H" : "")),
);
events.on("wave-started", (e) => console.log("wave", e));
const collision = new CollisionWorld(145);
for (let i = 0; i < 40; i++)
  collision.addCircle(
    (Math.random() - 0.5) * 200,
    (Math.random() - 0.5) * 200,
    1,
  );
collision.addBox(10, 10, 4, 3, 0.3);
const player = {
  position: new THREE.Vector3(2, 1.65, 8),
  forward: new THREE.Vector3(0, 0, -1),
  health: 100,
  maxHealth: 100,
  alive: true,
  damage(a: number) {
    this.health -= a;
    dmg += a;
  },
};
let dmg = 0;
const time = { phase: "night", nightNumber: 1, nightFactor: 1 };
const ctx = {
  renderer: { compile() {} },
  scene,
  camera,
  events,
  collision,
  quality: {
    maxZombies: 35,
    shadowMapSize: 1024,
    grassDensity: 1,
    pixelRatio: 1,
  },
  terrain: {
    heightAt: (x: number, z: number) => Math.sin(x * 0.05) * 0.5,
    waterAt: () => null,
  },
  time,
  player,
  damageables: new Set(),
  solidMeshes: [],
  assets: {
    gltf: async (p: string) => {
      const b = readFileSync(
        MX && p.startsWith("mixamo/")
          ? MX + "/" + p.slice(7)
          : "public/assets/" + p,
      );
      return await loader.parseAsync(stripTextures(b), "");
    },
  },
} as never as Parameters<typeof createZombies>[0];

const sys = await createZombies(ctx);
const dt = 1 / 60;
let t = 0;
const step = (secs: number) => {
  for (let i = 0; i < secs * 60; i++) {
    t += dt;
    sys.update(dt, t);
    scene.updateMatrixWorld();
  }
};
const alive = () => [...ctx.damageables].length;
if (process.env.PROXY) {
  listeners.keydown?.forEach((f) => f({ code: "F7", preventDefault() {} }));
  step(0.7);
  const z = [...ctx.damageables][0] as never as {
    hitMeshes: THREE.Mesh[];
    headPosition(v: THREE.Vector3): THREE.Vector3;
    root: THREE.Object3D;
  };
  scene.updateMatrixWorld(true);
  const hp = z.headPosition(new THREE.Vector3());
  const test = (name: string, tgt: THREE.Vector3) => {
    const o = tgt.clone().add(new THREE.Vector3(0, 0, 13));
    const rc = new THREE.Raycaster(o, tgt.clone().sub(o).normalize());
    const hits = rc.intersectObjects(z.hitMeshes, true);
    console.log(
      name,
      "target dist 13 ->",
      hits
        .map(
          (h) =>
            `${h.object.userData.isHead ? "HEAD" : "body"}@${h.distance.toFixed(2)}`,
        )
        .join(" "),
    );
  };
  test("head", hp);
  test("chest", new THREE.Vector3(hp.x, hp.y - 0.5, hp.z));
  for (const m of z.hitMeshes) {
    const p = m.getWorldPosition(new THREE.Vector3());
    const sc = m.getWorldScale(new THREE.Vector3());
    console.log(
      m.userData.isHead ? "head" : "seg",
      p.toArray().map((n) => +n.toFixed(2)),
      "scale",
      sc.toArray().map((n) => +n.toFixed(2)),
    );
  }
  process.exit(0);
}
if (process.env.SIM === "long") {
  player.position.set(2, 1.65, 8);
  for (let k = 0; k < 10; k++) {
    step(30);
    const zs = [...ctx.damageables] as never as { root: THREE.Object3D }[];
    const ds = zs.map((z) =>
      Math.hypot(z.root.position.x - 2, z.root.position.z - 8),
    );
    const near = ds.filter((d) => d < 25).length;
    const bad = zs.filter(
      (z) =>
        !isFinite(z.root.position.x + z.root.position.y + z.root.position.z),
    ).length;
    console.log(
      `t=${t.toFixed(0)} alive=${zs.length} within25m=${near} meanDist=${(ds.reduce((a, b) => a + b, 0) / (ds.length || 1)).toFixed(0)} NaN=${bad} dmg=${dmg} hp=${player.health.toFixed(0)}`,
    );
    if (player.health <= 0) {
      player.health = 100;
    }
  }
  process.exit(0);
}
step(1);
for (const k of ["F7", "F8", "F9"])
  listeners.keydown?.forEach((f) => f({ code: k, preventDefault() {} }));
console.log("after debug spawn: damageables", alive());
const d0 = [...ctx.damageables][0] as never as {
  hitMeshes: THREE.Object3D[];
  headPosition(v: THREE.Vector3): THREE.Vector3;
  root: THREE.Object3D;
};
step(0.5);
const hp = d0.headPosition(new THREE.Vector3());
console.log(
  "head pos",
  hp.toArray().map((n) => +n.toFixed(2)),
  "root",
  d0.root.position.toArray().map((n) => +n.toFixed(2)),
  "proxies",
  d0.hitMeshes.length,
);
const rc = new THREE.Raycaster(
  new THREE.Vector3(hp.x + 3, hp.y, hp.z),
  new THREE.Vector3(-1, 0, 0),
);
console.log(
  "ray hits",
  rc.intersectObjects(d0.hitMeshes, false).map((h) => h.object.userData.isHead),
);
step(30);
console.log("t=31 alive", alive(), "dmg", dmg);
// kill everything with head shots
for (const z of [...ctx.damageables] as never as {
  takeHit: (
    a: number,
    p: THREE.Vector3,
    d: THREE.Vector3,
    h: boolean,
  ) => boolean;
}[]) {
  z.takeHit(
    200,
    new THREE.Vector3(0, 1.5, 0),
    new THREE.Vector3(1, 0, 0),
    true,
  );
}
console.log("kills", kills.length, kills.slice(0, 5).join(","));
step(100);
console.log("t=131 alive", alive(), "children", scene.children.length);
time.phase = "dawn";
step(25);
time.phase = "day";
step(2);
console.log("after day alive", alive(), "children", scene.children.length);
player.alive = false;
time.phase = "night";
step(60);
console.log("done ok, damage taken", dmg);

// ---- rig diagnostics
{
  const set = await loadModelSet(ctx);
  for (const tpl of set.templates.slice(0, 2)) {
    {
      const r0 = clone(tpl.source);
      r0.updateMatrixWorld(true);
      const hb = r0.getObjectByName(tpl.headBone)!;
      console.log(
        " REST head",
        hb
          .getWorldPosition(new THREE.Vector3())
          .toArray()
          .map((n) => +n.toFixed(2)),
        "src scale",
        r0.scale.x.toFixed(3),
        "pos y",
        r0.position.y.toFixed(3),
      );
      r0.traverse((o) => {
        const m = o as THREE.SkinnedMesh;
        if (m.isSkinnedMesh) {
          m.geometry.computeBoundingBox();
          console.log(
            " mesh",
            m.name,
            "geo bbox",
            m.geometry.boundingBox!.min.toArray().map((n) => +n.toFixed(2)),
            m.geometry.boundingBox!.max.toArray().map((n) => +n.toFixed(2)),
            "worldscale",
            m.matrixWorld.getMaxScaleOnAxis().toFixed(2),
          );
        }
      });
    }
    console.log(
      "template",
      tpl.id,
      "height",
      tpl.height.toFixed(2),
      "headLocal",
      tpl.headLocal.toArray().map((n) => +n.toFixed(2)),
      "bound",
      tpl.boundRadius.toFixed(2),
    );
    const root = clone(tpl.source);
    const mixer = new THREE.AnimationMixer(root);
    const head = root.getObjectByName(tpl.headBone)!;
    for (const [k, clip] of Object.entries(tpl.clips)) {
      const a = mixer.clipAction(clip!);
      a.play();
      let minY = 9,
        maxY = -9,
        hmin = 9,
        hmax = -9,
        zmin = 9,
        zmax = -9;
      for (let i = 0; i < 12; i++) {
        mixer.setTime((clip!.duration * i) / 12);
        root.updateMatrixWorld(true);
        const p = head.getWorldPosition(new THREE.Vector3());
        hmin = Math.min(hmin, p.y);
        hmax = Math.max(hmax, p.y);
        zmin = Math.min(zmin, p.z);
        zmax = Math.max(zmax, p.z);
      }
      a.stop();
      mixer.uncacheAction(clip!);
      console.log(
        "  clip",
        k,
        clip!.duration.toFixed(2),
        "head y",
        hmin.toFixed(2),
        hmax.toFixed(2),
        "z",
        zmin.toFixed(2),
        zmax.toFixed(2),
      );
    }
  }
}
