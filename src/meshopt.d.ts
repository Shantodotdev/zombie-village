declare module "three/examples/jsm/libs/meshopt_simplifier.module.js" {
  export const MeshoptSimplifier: {
    supported: boolean;
    ready: Promise<void>;
    /** For each vertex, the first one in the same place. */
    generatePositionRemap(positions: Float32Array, stride: number): Uint32Array;
    /** The new index, and how far the surface moved. */
    simplify(
      indices: Uint32Array,
      positions: Float32Array,
      stride: number,
      targetIndexCount: number,
      targetError: number,
      flags?: ("LockBorder" | "Prune" | "Regularize" | "Permissive")[],
    ): [Uint32Array, number];
    /** Reaches the target whatever it takes. */
    simplifySloppy(
      indices: Uint32Array,
      positions: Float32Array,
      stride: number,
      lock: Uint8Array | null,
      targetIndexCount: number,
      targetError: number,
    ): [Uint32Array, number];
  };
}
