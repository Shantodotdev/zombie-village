import { MeshoptSimplifier as simplifier } from "three/examples/jsm/libs/meshopt_simplifier.module.js";
import type { Job, Result } from "./coarse";

/** Share of the triangles kept, and how far the surface may move (of the body's size). */
const LEVELS = [
  { keep: 0.3, error: 0.012 },
  { keep: 0.08, error: 0.04 },
] as const;

const port = self as unknown as {
  onmessage: (e: MessageEvent<Job>) => void;
  postMessage(r: Result, transfer: Transferable[]): void;
};

port.onmessage = async ({ data: { id, index, position } }) => {
  await simplifier.ready;
  const levels = LEVELS.map(({ keep, error }) => {
    const [idx] = simplifier.simplify(
      index,
      position,
      3,
      Math.floor((index.length * keep) / 3) * 3,
      error,
      ["Prune"],
    );
    return position.length / 3 > 65535 ? idx.slice() : new Uint16Array(idx);
  });
  port.postMessage(
    { id, levels },
    levels.map((l) => l.buffer as ArrayBuffer),
  );
};
