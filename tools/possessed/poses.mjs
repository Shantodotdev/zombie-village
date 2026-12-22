// The poses the game will put her in (src/features/zombies/weird.ts), for a skeleton read from a GLB: skin matrices for every
// bone at some moments of every clip, so that gown and hair can be hung in Blender from the body as it will stand.
//   node tools/possessed/poses.mjs <body.glb> <out.json>
import { readFileSync, writeFileSync } from "node:fs";
import * as THREE from "three";
import { weirdClips } from "../../src/features/zombies/weird.ts";

const [glb, out] = process.argv.slice(2);
const b = readFileSync(glb);
const n = b.readUInt32LE(12);
const j = JSON.parse(b.subarray(20, 20 + n).toString());
const nodes = j.nodes.map((d) => {
  const o = new THREE.Bone();
  o.name = d.name;
  if (d.translation) o.position.fromArray(d.translation);
  if (d.rotation) o.quaternion.fromArray(d.rotation);
  if (d.scale) o.scale.fromArray(d.scale);
  return o;
});
j.nodes.forEach((d, i) => d.children?.forEach((c) => nodes[i].add(nodes[c])));
const root = new THREE.Group();
j.scenes[0].nodes.forEach((i) => root.add(nodes[i]));
root.updateMatrixWorld(true);
const joints = j.skins[0].joints.map((i) => nodes[i]);
const inverse = joints.map((o) => o.matrixWorld.clone().invert());
const clips = weirdClips(root);
const mixer = new THREE.AnimationMixer(root);
const poses = {};
for (const [name, clip] of Object.entries(clips)) {
  mixer.stopAllAction();
  mixer.clipAction(clip).play();
  for (const at of [
    0, 0.1, 0.2, 0.25, 0.3, 0.4, 0.5, 0.6, 0.7, 0.75, 0.8, 0.9,
  ]) {
    mixer.setTime(at * clip.duration);
    root.updateMatrixWorld(true);
    poses[`${name}@${at}`] = joints.map((o, i) =>
      o.matrixWorld.clone().multiply(inverse[i]).transpose().elements.slice(),
    );
  }
}
writeFileSync(out, JSON.stringify({ bones: joints.map((o) => o.name), poses }));
console.log(Object.keys(poses).length, "poses,", joints.length, "bones");
