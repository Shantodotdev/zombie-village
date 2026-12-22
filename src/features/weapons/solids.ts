import * as THREE from "three";
import { acceleratedRaycast, MeshBVH } from "three-mesh-bvh";
import type { GameContext } from "../../core/types";

export interface SolidHit {
  dist: number;
  point: THREE.Vector3;
  /** Surface normal, facing the ray. */
  normal: THREE.Vector3;
  object: THREE.Object3D;
}

// The buildings are merged meshes of 100k+ triangles: testing each one per ray would
// stall the frame, so rays go through a bounding volume tree. Meshes without a tree
// keep three's own test.
THREE.Mesh.prototype.raycast = acceleratedRaycast;
const TREE_FROM = 300; // triangles

function plantTree(g: THREE.BufferGeometry): void {
  const has = g as THREE.BufferGeometry & { boundsTree?: MeshBVH };
  if (has.boundsTree) return;
  const n = (g.index ?? g.getAttribute("position")).count / 3;
  // `indirect` leaves the index buffer, which is already on the GPU, alone
  if (n >= TREE_FROM) has.boundsTree = new MeshBVH(g, { indirect: true });
}

const CELL = 16;
const key = (ix: number, iz: number) => ix * 4096 + iz;

/**
 * Fast segment raycasts against ctx.solidMeshes. Meshes are bucketed into a coarse
 * grid by world AABB so a short ray only tests a handful of meshes (static world assumed).
 * The terrain mesh is skipped: use terrain.heightAt for ground hits.
 */
export class SolidIndex {
  private meshes: THREE.Mesh[] = [];
  private boxes: THREE.Box3[] = [];
  private grid = new Map<number, number[]>();
  private big: number[] = [];
  private stamp: number[] = [];
  private stampId = 0;
  private lastCount = -1;
  private lastRefresh = -100;
  private raycaster = new THREE.Raycaster();
  private ray = new THREE.Ray();
  private tmp = new THREE.Vector3();
  private box = new THREE.Box3();
  private mat = new THREE.Matrix4();

  constructor(private ctx: GameContext) {
    this.raycaster.layers.enableAll();
  }

  /** Build everything now rather than on the first shot. */
  warm(): void {
    const t = performance.now();
    this.refresh(0);
    console.info(
      `[solids] ${this.meshes.length} meshes ready in ${(performance.now() - t).toFixed(0)} ms`,
    );
  }

  private refresh(now: number) {
    const list = this.ctx.solidMeshes;
    if (list.length === this.lastCount && now - this.lastRefresh < 4) return;
    this.lastCount = list.length;
    this.lastRefresh = now;
    this.meshes.length = 0;
    this.boxes.length = 0;
    this.grid.clear();
    this.big.length = 0;
    const skip = new Set<THREE.Object3D>();
    this.ctx.terrain?.mesh?.traverse((o) => skip.add(o));
    for (const root of list) {
      root.updateWorldMatrix(true, true);
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh || skip.has(o) || !m.geometry) return;
        plantTree(m.geometry);
        const box = new THREE.Box3();
        const im = m as unknown as THREE.InstancedMesh;
        if (im.isInstancedMesh) {
          im.computeBoundingBox();
          if (!im.boundingBox) return;
          box.copy(im.boundingBox).applyMatrix4(m.matrixWorld);
        } else {
          if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
          if (!m.geometry.boundingBox) return;
          box.copy(m.geometry.boundingBox).applyMatrix4(m.matrixWorld);
        }
        if (box.isEmpty()) return;
        const idx = this.meshes.length;
        this.meshes.push(m);
        this.boxes.push(box);
        const x0 = Math.floor(box.min.x / CELL);
        const x1 = Math.floor(box.max.x / CELL);
        const z0 = Math.floor(box.min.z / CELL);
        const z1 = Math.floor(box.max.z / CELL);
        if ((x1 - x0 + 1) * (z1 - z0 + 1) > 16) {
          this.big.push(idx);
          return;
        }
        for (let i = x0; i <= x1; i++)
          for (let j = z0; j <= z1; j++) {
            const k = key(i, j);
            let a = this.grid.get(k);
            if (!a) this.grid.set(k, (a = []));
            a.push(idx);
          }
      });
    }
    this.stamp = new Array(this.meshes.length).fill(0);
  }

  /** Nearest solid hit along origin + dir * [0, len]. `dir` must be normalised. */
  raycast(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    len: number,
    now: number,
  ): SolidHit | null {
    this.refresh(now);
    if (!this.meshes.length) return null;
    this.stampId++;
    const ex = origin.x + dir.x * len;
    const ez = origin.z + dir.z * len;
    const x0 = Math.floor(Math.min(origin.x, ex) / CELL);
    const x1 = Math.floor(Math.max(origin.x, ex) / CELL);
    const z0 = Math.floor(Math.min(origin.z, ez) / CELL);
    const z1 = Math.floor(Math.max(origin.z, ez) / CELL);
    this.ray.set(origin, dir);
    this.raycaster.set(origin, dir);
    this.raycaster.near = 0;
    this.raycaster.far = len;
    let best: SolidHit | null = null;
    const test = (idx: number) => {
      if (this.stamp[idx] === this.stampId) return;
      this.stamp[idx] = this.stampId;
      const box = this.boxes[idx];
      this.box.copy(box).expandByScalar(0.02);
      if (!this.box.containsPoint(origin)) {
        const p = this.ray.intersectBox(this.box, this.tmp);
        if (!p || p.distanceTo(origin) > len + 0.05) return;
      }
      const hits = this.raycaster.intersectObject(this.meshes[idx], false);
      if (hits.length && (!best || hits[0].distance < best.dist)) {
        const h = hits[0];
        const mesh = this.meshes[idx];
        const normal = new THREE.Vector3();
        if (h.face) {
          normal.copy(h.face.normal);
          const im = mesh as unknown as THREE.InstancedMesh;
          if (im.isInstancedMesh && h.instanceId !== undefined) {
            im.getMatrixAt(h.instanceId, this.mat);
            normal.transformDirection(this.mat);
          }
          normal.transformDirection(mesh.matrixWorld);
          if (normal.dot(dir) > 0) normal.negate();
        } else normal.copy(dir).negate();
        best = {
          dist: h.distance,
          point: h.point.clone(),
          normal,
          object: mesh,
        };
      }
    };
    for (const i of this.big) test(i);
    for (let i = x0; i <= x1; i++)
      for (let j = z0; j <= z1; j++) {
        const a = this.grid.get(key(i, j));
        if (a) for (const idx of a) test(idx);
      }
    return best;
  }
}
