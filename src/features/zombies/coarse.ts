import * as THREE from "three";

export interface Job {
  id: number;
  index: Uint32Array;
  position: Float32Array;
}
export interface Result {
  id: number;
  levels: (Uint16Array | Uint32Array)[];
  corners: Uint32Array;
  packed: Uint32Array[];
}

/** The same mesh with fewer triangles, in two steps. */
export interface Coarse {
  /** Over the vertices of the full mesh. */
  levels: THREE.BufferAttribute[];
  /** The vertices that are still in use, and the triangles over those alone. */
  corners: Uint32Array;
  packed: Uint32Array[];
}

/** The living and all bodies cut the same way share an index, so each is worked out only once. */
const done = new WeakMap<THREE.BufferAttribute, Coarse>();
const asked = new WeakSet<THREE.BufferAttribute>();
const waiting = new Map<number, THREE.BufferAttribute>();
let next = 0;
let worker: Worker | null = null;

function ask(full: THREE.BufferAttribute, position: ArrayLike<number>): void {
  asked.add(full);
  if (!worker) {
    worker = new Worker(new URL("./coarse-worker.ts", import.meta.url), {
      type: "module",
    });
    worker.onmessage = ({ data }: MessageEvent<Result>) => {
      const of = waiting.get(data.id);
      waiting.delete(data.id);
      if (of)
        done.set(of, {
          levels: data.levels.map((l) => new THREE.BufferAttribute(l, 1)),
          corners: data.corners,
          packed: data.packed,
        });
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
 * Fewer triangles over the same vertices. Null until they have been worked out, on another thread;
 * without one, bodies simply keep all their triangles.
 */
export function coarse(
  full: THREE.BufferAttribute,
  position: ArrayLike<number>,
): Coarse | null {
  const c = done.get(full);
  if (c) return c;
  if (!asked.has(full)) ask(full, position);
  return null;
}
