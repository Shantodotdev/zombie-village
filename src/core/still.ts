import * as THREE from "three";

/**
 * A body of fifty bones costs fifty matrix products and an upload every frame, whether it has been
 * posed since the last one or not. Many have not: those far off or behind the player are posed
 * every second or third frame, and the dead lie still. This keeps three from doing it over again.
 */
export interface Still {
  /** The bones have been posed: work them out before the next picture. */
  touch(): void;
  /** The bones were just worked out by hand; nothing is left to do unless the body is moved. */
  settle(): void;
}

export function keepStill(root: THREE.Object3D): Still {
  const full = root.updateMatrixWorld;
  const at = new THREE.Vector3(NaN, 0, 0);
  const turn = new THREE.Quaternion();
  const size = new THREE.Vector3();
  let clean = false;
  let version = 0;

  const remember = () => {
    at.copy(root.position);
    turn.copy(root.quaternion);
    size.copy(root.scale);
  };
  root.updateMatrixWorld = function (force?: boolean) {
    // three itself asks without force; whoever wants it now gets it, but may pose the bones after
    if (!force) {
      if (
        clean &&
        !root.matrixWorldNeedsUpdate &&
        at.equals(root.position) &&
        turn.equals(root.quaternion) &&
        size.equals(root.scale)
      )
        return;
      remember();
      clean = true;
    }
    version++;
    full.call(root, force);
  };

  const skeletons = new Set<THREE.Skeleton>();
  root.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (m.isSkinnedMesh) skeletons.add(m.skeleton);
  });
  for (const s of skeletons) {
    const update = s.update;
    let done = -1;
    s.update = () => {
      if (done === version) return;
      done = version;
      update.call(s);
    };
  }

  return {
    touch() {
      clean = false;
    },
    settle() {
      remember();
      clean = true;
    },
  };
}
