import { MeshoptSimplifier as simplifier } from "three/examples/jsm/libs/meshopt_simplifier.module.js";
import type { Job, Result } from "./coarse";

/** Share of the triangles kept, and how far the surface may move (of the body's size). */
const LEVELS = [
  { keep: 0.3, error: 0.012 },
  { keep: 0.08, error: 0.04 },
] as const;
/** Meshes with fewer triangles than this stay as they are. */
const SMALL = 400;

const port = self as unknown as {
  onmessage: (e: MessageEvent<Job>) => void;
  postMessage(r: Result, transfer: Transferable[]): void;
};

/** The same triangles, with one vertex for each place. */
function weld(index: Uint32Array, position: Float32Array): Uint32Array {
  const first = simplifier.generatePositionRemap(position, 3);
  return index.map((i) => first[i]!);
}

port.onmessage = async ({ data: { id, index, position } }) => {
  await simplifier.ready;
  // each step is made from the one before, so the first has all the corners the second needs
  let from = index;
  let welded = false;
  const steps = LEVELS.map(({ keep, error }) => {
    const target = Math.floor((index.length * keep) / 3) * 3;
    // the step before may have gone further than this one asks for
    if (index.length < SMALL * 3 || from.length <= target) return from;
    const fewer = () =>
      simplifier.simplify(from, position, 3, target, error, ["Prune"])[0];
    let to = fewer();
    if (to.length > target * 1.4 && !welded) {
      // flesh is full of edges that do not hang together: join them, whatever their picture says
      welded = true;
      from = weld(from, position);
      to = fewer();
    }
    if (to.length > target * 1.4)
      to = simplifier.simplifySloppy(from, position, 3, null, target, 0.08)[0];
    return (from = to.slice());
  });
  // the corners in use, and the same triangles counted in those alone
  const at = new Map<number, number>();
  for (const i of steps[0]!) if (!at.has(i)) at.set(i, at.size);
  const corners = Uint32Array.from(at.keys());
  const packed = steps.map((s) => s.map((i) => at.get(i)!));
  const levels = steps.map((s) =>
    position.length / 3 > 65535 ? s.slice() : new Uint16Array(s),
  );
  port.postMessage({ id, levels, corners, packed }, [
    corners.buffer as ArrayBuffer,
    ...levels.map((l) => l.buffer as ArrayBuffer),
    ...packed.map((l) => l.buffer as ArrayBuffer),
  ]);
};
