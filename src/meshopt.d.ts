declare module "three/examples/jsm/libs/meshopt_simplifier.module.js" {
  export const MeshoptSimplifier: {
    supported: boolean;
    ready: Promise<void>;
    /** The new index, and how far the surface moved. */
    simplify(
      indices: Uint32Array,
      positions: Float32Array,
      stride: number,
      targetIndexCount: number,
      targetError: number,
      flags?: ("LockBorder" | "Prune" | "Regularize" | "Permissive")[],
    ): [Uint32Array, number];
  };
}
