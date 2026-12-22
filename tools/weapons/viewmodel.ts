/**
 * Test stand for the first-person knife and hands: only the view-model, a plain sky and a sun,
 * so filmstrips take a few seconds and every frame falls on an exact time.
 * Open /tools/weapons/viewmodel.html and call window.strip({...}); used by automated checks.
 */
import * as THREE from "three";
import { Assets } from "../../src/core/assets";
import { EventBus } from "../../src/core/events";
import type { GameContext } from "../../src/core/types";
import { createKnife } from "../../src/features/weapons/knife";
import { loadArms, placeArm } from "../../src/features/weapons/arms";
import { loadLongModel } from "../../src/features/weapons/models";
import { playerStatus as ps } from "../../src/features/player/status";
import type { SolidIndex } from "../../src/features/weapons/solids";

const renderer = new THREE.WebGLRenderer({
  antialias: true,
  preserveDrawingBuffer: true,
});
renderer.toneMapping = THREE.ACESFilmicToneMapping;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.05, 1200);
scene.add(camera);

const sky = new THREE.Mesh(
  new THREE.SphereGeometry(500, 32, 24),
  new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: { k: { value: 1 }, sun: { value: new THREE.Vector3() } },
    vertexShader:
      "varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
    fragmentShader: `varying vec3 d; uniform float k; uniform vec3 sun;
      void main(){ vec3 n = normalize(d);
        vec3 c = mix(vec3(0.62,0.70,0.80), vec3(0.22,0.38,0.70), smoothstep(0.0,0.7,n.y));
        c = mix(c, vec3(0.13,0.14,0.07), smoothstep(0.02,-0.05,n.y));
        c += vec3(8.0,7.0,5.0) * pow(max(dot(n, normalize(sun)),0.0), 400.0);
        gl_FragColor = vec4(c * k, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }),
);
scene.add(sky);
const sun = new THREE.DirectionalLight(0xfff0d8, 3.2);
scene.add(sun, sun.target);
const pmrem = new THREE.PMREMGenerator(renderer);

type Hit = "air" | "wood" | "stone" | "flesh";
let hitKind: Hit = "air";
const ctx = {
  renderer,
  scene,
  camera,
  events: new EventBus(),
  assets: new Assets(renderer),
  damageables: new Set(),
  solidMeshes: [],
  beforeRender: [],
  playing: true,
} as unknown as GameContext;
const stone = new THREE.Object3D();
stone.name = "stone";
const wood = new THREE.Object3D();
wood.name = "plank";
const solids = {
  raycast(o: THREE.Vector3, d: THREE.Vector3, len: number) {
    if (hitKind !== "wood" && hitKind !== "stone") return null;
    if (len < 1.1) return null;
    return {
      dist: 1.1,
      point: o.clone().addScaledVector(d, 1.1),
      normal: d.clone().negate(),
      object: hitKind === "stone" ? stone : wood,
    };
  },
} as unknown as SolidIndex;
const dummy = {
  root: new THREE.Object3D(),
  hitMeshes: [],
  alive: true,
  headRadius: 0.13,
  takeHit: () => false,
  headPosition: (v: THREE.Vector3) => v.set(0, 0.05, -1.4),
};
dummy.root.position.set(0, -1.65, -1.4);

const vm = new THREE.Group();
camera.add(vm);
let knife: ReturnType<typeof createKnife>;
let arms: Awaited<ReturnType<typeof loadArms>>;
let time = 0;

function light(night: boolean, yaw: number) {
  const s = new THREE.Vector3(0.45, 0.62, 0.35).applyAxisAngle(
    new THREE.Vector3(0, 1, 0),
    yaw,
  );
  sun.position.copy(s).multiplyScalar(50);
  sun.color.set(night ? 0x9db4d8 : 0xfff0d8);
  sun.intensity = night ? 0.5 : 3.2;
  const u = (sky.material as THREE.ShaderMaterial).uniforms;
  u.k.value = night ? 0.035 : 1;
  u.sun.value.copy(s);
  renderer.toneMappingExposure = night ? 1.5 : 0.85;
  const bare = new THREE.Scene();
  bare.add(sky);
  scene.environment = pmrem.fromScene(bare, 0, 0.1, 1000).texture;
  scene.environmentIntensity = night ? 0.8 : 0.75;
  scene.add(sky);
}

const lerpDt = 1 / 120;
function advance(t: number, input: { light?: boolean; heavy?: boolean }) {
  const n = Math.round(t / lerpDt);
  for (let i = 0; i < n; i++) {
    time += lerpDt;
    knife.update(lerpDt, {
      canAct: true,
      light: !!input.light,
      heavy: !!input.heavy,
    });
    knife.pose(lerpDt, time, { lowered, wallTuck: 0 });
    camera.rotation.set(0, 0, 0);
    for (const f of ctx.beforeRender) f(lerpDt);
  }
}
let lowered = 0;

interface StripOptions {
  /** Which click, and how many earlier light clicks to run first (combo step). */
  attack?: "light" | "heavy" | "none";
  before?: number;
  hit?: Hit;
  from?: number;
  to?: number;
  frames?: number;
  cols?: number;
  w?: number;
  night?: boolean;
  yaw?: number;
  zoom?: number;
  look?: [number, number];
  sprint?: boolean;
  walk?: boolean;
  /** Seconds between the clicks of a combo. */
  gap?: number;
  /** Runs at every captured frame, with the stand's internals. */
  each?: string;
}

function strip(o: StripOptions = {}) {
  const frames = o.frames ?? 12;
  const cols = o.cols ?? 4;
  const w = o.w ?? 480;
  const h = Math.round((w * 9) / 16);
  renderer.setSize(w, h, false);
  const z = o.zoom ?? 1;
  camera.fov = 70;
  camera.aspect = 16 / 9;
  if (z !== 1) {
    const [lx, ly] = o.look ?? [0.5, 0.5];
    const fw = w * z;
    const fh = h * z;
    camera.setViewOffset(fw, fh, fw * lx - w / 2, fh * ly - h / 2, w, h);
  } else camera.clearViewOffset();
  camera.updateProjectionMatrix();
  light(!!o.night, o.yaw ?? 0);
  hitKind = o.hit ?? "air";
  ctx.damageables.clear();
  if (hitKind === "flesh") ctx.damageables.add(dummy as never);
  ps.sprinting = !!o.sprint;
  ps.bobAmp = o.sprint ? 1.5 : o.walk ? 1 : 0;
  advance(1.5, {});
  for (let i = 0; i < (o.before ?? 0); i++) {
    advance(1 / 60, { light: true });
    advance(o.gap ?? 0.45, {});
  }
  const canvas = document.getElementById("out") as HTMLCanvasElement;
  canvas.width = w * cols;
  canvas.height = h * Math.ceil(frames / cols);
  const g = canvas.getContext("2d")!;
  const from = o.from ?? 0;
  const to = o.to ?? 0.45;
  const atk = o.attack ?? "none";
  const click = { light: atk === "light", heavy: atk === "heavy" };
  let t = 0;
  for (let i = 0; i < frames; i++) {
    const target = from + ((to - from) * i) / Math.max(1, frames - 1);
    while (t < target - 1e-6) {
      const d = Math.min(1 / 60, target - t);
      if (o.sprint || o.walk) ps.bobPhase += d * (o.sprint ? 14 : 9);
      advance(d, t < 0.02 ? click : {});
      t += d;
    }
    if (o.each)
      new Function("s", o.each)({ camera, arms, knife, i, t, THREE, scene });
    renderer.render(scene, camera);
    const x = (i % cols) * w;
    const y = Math.floor(i / cols) * h;
    g.drawImage(renderer.domElement, x, y);
    g.fillStyle = "#fff";
    g.font = "14px monospace";
    g.fillText(`${Math.round(t * 1000)} ms`, x + 6, y + 16);
  }
  ps.sprinting = false;
  ps.bobAmp = 0;
  return canvas.toDataURL("image/jpeg", 0.9);
}

(async () => {
  const [model, a] = await Promise.all([
    loadLongModel(ctx, "fish_knife.glb", 0.3, "knife"),
    loadArms(ctx),
  ]);
  arms = a;
  knife = createKnife(ctx, { parent: vm, model, arms, solids });
  Object.assign(window, {
    strip,
    placeArm,
    stand: { ctx, scene, camera, arms },
  });
})();
