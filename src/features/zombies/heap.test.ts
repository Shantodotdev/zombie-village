import * as THREE from "three";
import { expect, test } from "vitest";
import type { Coarse } from "./coarse";
import { Heap } from "./heap";

/** A square of four corners; seen from afar it is a single triangle. */
const coarse = {
  corners: new Uint32Array([0, 1, 2, 3]),
  packed: [new Uint32Array([0, 1, 2, 0, 2, 3]), new Uint32Array([0, 1, 2])],
} as unknown as Coarse;

function body(material: THREE.Material, x: number): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
  m.position.x = x;
  return m;
}
/** What is drawn: the triangles' corners, and whether they throw a shadow. */
const drawn = (scene: THREE.Scene) =>
  scene.children
    .filter((c): c is THREE.Mesh => c instanceof THREE.Mesh && c.visible)
    .map((m) => ({
      shade: m.castShadow,
      index: [...m.geometry.index!.array.slice(0, m.geometry.drawRange.count)],
      x: m.geometry.attributes.position!.array[0],
    }));

test("bodies of one material are drawn together, each as finely as asked", () => {
  const scene = new THREE.Scene();
  const heap = new Heap(scene);
  const skin = new THREE.MeshBasicMaterial();
  const a = heap.add(body(skin, 10), coarse);
  const b = heap.add(body(skin, 20), coarse);

  heap.flush();
  expect(drawn(scene)).toEqual([]);

  a.lot.show(a, 0, false);
  b.lot.show(b, 1, false);
  heap.flush();
  expect(drawn(scene)).toEqual([
    { shade: false, index: [0, 1, 2, 0, 2, 3, 4, 5, 6], x: 9.5 },
  ]);

  b.lot.show(b, 1, true);
  heap.flush();
  expect(drawn(scene).map((d) => [d.shade, d.index])).toEqual([
    [false, [0, 1, 2, 0, 2, 3]],
    [true, [4, 5, 6]],
  ]);
});

test("the meshes leave the scene with their last body", () => {
  const scene = new THREE.Scene();
  const heap = new Heap(scene);
  const skin = new THREE.MeshBasicMaterial();
  const a = heap.add(body(skin, 0), coarse);
  const b = heap.add(body(skin, 1), coarse);
  heap.free(a);
  expect(scene.children.length).toBe(2);
  heap.free(b);
  expect(scene.children.length).toBe(0);
});

test("growing keeps what was copied before", () => {
  const scene = new THREE.Scene();
  const heap = new Heap(scene);
  const skin = new THREE.MeshBasicMaterial();
  const first = heap.add(body(skin, 7), coarse);
  first.lot.show(first, 1, false);
  for (let i = 0; i < 2000; i++) heap.add(body(skin, i), coarse);
  heap.flush();
  expect(drawn(scene)).toEqual([{ shade: false, index: [0, 1, 2], x: 6.5 }]);
});
