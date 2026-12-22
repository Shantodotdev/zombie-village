import * as THREE from "three";

export interface Job {
  id: number;
  index: Uint32Array;
  position: Float32Array;
}
export interface Result {
  id: number;
  levels: (Uint16Array | Uint32Array)[];
}

/** Meshes with fewer triangles than this stay as they are. */
const SMALL = 400;

/** The living and all bodies cut the same way share an index, so each is worked out only once. */
const done = new WeakMap<THREE.BufferAttribute, THREE.BufferAttribute[]>();
const asked = new WeakSet<THREE.BufferAttribute>();
const waiting = new Map<number, THREE.BufferAttribute>();
let next = 0;
let worker: Worker | null = null;

function ask(full: THREE.BufferAttribute, position: ArrayLike<number>): void {
  asked.add(full);
  if (!worker) {
    worker = new Worker(new URL("./coarseWorker.ts", import.meta.url), {
      type: "module",
    });
    worker.onmessage = ({ data }: MessageEvent<Result>) => {
      const of = waiting.get(data.id);
      waiting.delete(data.id);
      if (of)
        done.set(
          of,
          data.levels.map((l) => new THREE.BufferAttribute(l, 1)),
        );
    };
  }
  const id = next++;
  waiting.set(id, full);
  const job: Job = {
    id,
    index: new Uint32Array(full.array),
    position: new Float32Array(position),
  };
  worker.postMessage(job, [
    job.index.buffer as ArrayBuffer,
    job.position.buffer as ArrayBuffer,
  ]);
}

/**
 * Fewer triangles over the same vertices, for a body `level` 1 or 2 steps away. Null until they
 * have been worked out, on another thread; without one, bodies simply keep all their triangles.
 */
export function coarse(
  full: THREE.BufferAttribute,
  position: ArrayLike<number>,
  level: number,
): THREE.BufferAttribute | null {
  if (level < 1 || full.count < SMALL * 3) return full;
  const all = done.get(full);
  if (all) return all[level - 1]!;
  if (!asked.has(full)) ask(full, position);
  return null;
}
