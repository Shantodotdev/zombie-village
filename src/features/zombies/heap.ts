import * as THREE from "three";
import type { Coarse } from "./coarse";

/** Room for vertices to begin with, and the most in one lot. */
const ROOM = 6000;
const MOST = 200000;

/** What one mesh has in a lot. */
export interface Plot {
  lot: Lot;
  /** Its first vertex. */
  at: number;
  packed: Uint32Array[];
  /** What is drawn of it now: -1 nothing, else the step; and whether it throws a shadow. */
  level: number;
  shade: boolean;
}

/** Bodies of one material, in one mesh that throws shadows and one that does not. */
class Lot {
  private used = 0;
  private room = 0;
  /** Length of each index. */
  private list = ROOM;
  private dirty = false;
  private readonly plots = new Set<Plot>();
  private readonly meshes: THREE.Mesh[];

  constructor(
    readonly material: THREE.Material,
    scene: THREE.Scene,
  ) {
    this.meshes = [false, true].map((shade) => {
      const m = new THREE.Mesh(new THREE.BufferGeometry(), material);
      m.name = "bodies";
      m.castShadow = shade;
      m.receiveShadow = true;
      m.frustumCulled = false; // they lie all over the village
      m.matrixAutoUpdate = false;
      m.visible = false;
      m.raycast = () => {};
      scene.add(m);
      return m;
    });
  }

  fits(n: number): boolean {
    return this.used + n <= MOST;
  }

  /**
   * New, bigger buffers for both meshes. Always all of them together: three frees the shared ones
   * along with either mesh.
   */
  private widen(room: number, list: number): void {
    const old = this.meshes[0]!.geometry.attributes;
    this.room = room;
    this.list = list;
    const attrs = (["position", "normal", "uv"] as const).map((name) => {
      const k = name === "uv" ? 2 : 3;
      const a = new Float32Array(room * k);
      if (old[name]) a.set(old[name].array.subarray(0, this.used * k));
      return [name, new THREE.BufferAttribute(a, k)] as const;
    });
    for (const m of this.meshes) {
      m.geometry.dispose();
      m.geometry = new THREE.BufferGeometry();
      for (const [name, a] of attrs) m.geometry.setAttribute(name, a);
      m.geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(list), 1));
    }
    this.dirty = true;
  }

  /** Copy a mesh in, where it lies. */
  add(mesh: THREE.Mesh, c: Coarse): Plot {
    const count = c.corners.length;
    if (this.used + count > this.room)
      this.widen(Math.max(ROOM, this.room * 2, this.used + count), this.list);
    mesh.updateWorldMatrix(true, false);
    const e = mesh.matrixWorld.elements;
    const src = mesh.geometry.attributes;
    const dst = this.meshes[0]!.geometry.attributes;
    const at = this.used;
    for (const name of ["position", "normal"]) {
      const a = src[name]!.array;
      const out = dst[name]!.array;
      const w = name === "position" ? 1 : 0;
      for (let k = 0; k < count; k++) {
        const i = c.corners[k]! * 3;
        const o = (at + k) * 3;
        for (let r = 0; r < 3; r++)
          out[o + r] =
            e[r]! * a[i]! +
            e[r + 4]! * a[i + 1]! +
            e[r + 8]! * a[i + 2]! +
            e[r + 12]! * w;
      }
    }
    const uv = src.uv!.array;
    const out = dst.uv!.array;
    for (let k = 0; k < count; k++) {
      out[(at + k) * 2] = uv[c.corners[k]! * 2]!;
      out[(at + k) * 2 + 1] = uv[c.corners[k]! * 2 + 1]!;
    }
    for (const name of ["position", "normal", "uv"]) {
      const a = dst[name] as THREE.BufferAttribute;
      a.addUpdateRange(at * a.itemSize, count * a.itemSize);
      a.needsUpdate = true;
    }
    this.used += count;
    const plot: Plot = {
      lot: this,
      at,
      packed: c.packed,
      level: -1,
      shade: false,
    };
    this.plots.add(plot);
    return plot;
  }

  show(p: Plot, level: number, shade: boolean): void {
    if (p.level === level && (level < 0 || p.shade === shade)) return;
    p.level = level;
    p.shade = shade;
    this.dirty = true;
  }

  /** List anew the triangles that are drawn. */
  flush(): void {
    if (!this.dirty) return;
    const parts = [false, true].map((shade) =>
      [...this.plots].filter((p) => p.level >= 0 && p.shade === shade),
    );
    const sizes = parts.map((now) =>
      now.reduce((sum, p) => sum + p.packed[p.level]!.length, 0),
    );
    const most = Math.max(...sizes);
    if (most > this.list) this.widen(this.room, Math.ceil(most * 1.6));
    this.dirty = false;
    this.meshes.forEach((m, k) => {
      const n = sizes[k]!;
      m.visible = n > 0;
      if (!n) return;
      const idx = m.geometry.index!;
      const out = idx.array;
      let o = 0;
      for (const p of parts[k]!)
        for (const i of p.packed[p.level]!) out[o++] = p.at + i;
      idx.clearUpdateRanges();
      idx.addUpdateRange(0, n);
      idx.needsUpdate = true;
      m.geometry.setDrawRange(0, n);
    });
  }

  /** True when nothing is left in it. */
  free(p: Plot): boolean {
    this.plots.delete(p);
    this.dirty = true;
    return !this.plots.size;
  }

  dispose(): void {
    for (const m of this.meshes) {
      m.removeFromParent();
      m.geometry.dispose();
    }
  }
}

/**
 * The dead that lie still, all of one material drawn at once. Each on its own costs a few calls
 * to the graphics card in every frame, and by the end of a night there are close to two hundred.
 */
export class Heap {
  private lots: Lot[] = [];

  constructor(private scene: THREE.Scene) {}

  add(mesh: THREE.Mesh, c: Coarse): Plot {
    const material = mesh.material as THREE.Material;
    let lot = this.lots.find(
      (l) => l.material === material && l.fits(c.corners.length),
    );
    if (!lot) this.lots.push((lot = new Lot(material, this.scene)));
    return lot.add(mesh, c);
  }

  free(p: Plot): void {
    if (!p.lot.free(p)) return;
    p.lot.dispose();
    this.lots.splice(this.lots.indexOf(p.lot), 1);
  }

  /** Once a frame, when all has been said about who is drawn. */
  flush(): void {
    for (const l of this.lots) l.flush();
  }
}
