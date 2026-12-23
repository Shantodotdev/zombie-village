import * as THREE from "three";
import type RAPIER from "@dimforge/rapier3d-compat";
import type { GameContext } from "../../core/types";
import { sfx } from "../player/audio";
import { flames, type Flame } from "../effects/flames";
import { impact } from "../effects/impact";
import { coarse } from "./coarse";
import type { ZombieFx } from "./fx";
import { Heap, type Plot } from "./heap";
import { smoke } from "../effects/smoke";
import { burningMaterial, newBurn, stillMaterial, type Burn } from "./flesh";

const _v = new THREE.Vector3();

export interface Shape {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
}

/** Seconds a body takes to burn away in the sun. */
const BURN = 8;
/** More than a long night leaves; the oldest go first. */
const MAX = 240;

/** Beyond these distances (m) a body is drawn with fewer triangles; even at 3 m it hardly shows. */
export const STEPS = [7, 22];
/** How near (m) a body throws a shadow, how near a part of one does, and how near they are drawn. */
export const REACH = { shade: 16, crumb: 8, seen: 95 };

/** A dead body or a part of one: plain meshes that lie where they fell until the sun comes. */
export class Husk {
  /** For arrows that stick in it. */
  readonly alive = false;
  readonly root = new THREE.Group();
  readonly meshes: THREE.Mesh[] = [];
  body: RAPIER.RigidBody | null = null;
  age = 0;
  speed = 0;
  knocks = 0;
  /** Seconds until it catches fire, once the sun is up. */
  fuse = -1;
  burnt = -1;
  smoke = 0;
  burn: Burn | null = null;
  fires: Flame[] = [];
  own: THREE.Material[] = [];
  /** Of a villager: the sun does nothing to it, it is buried with the rest. */
  mortal = false;

  constructor(
    shapes: Shape[],
    at: THREE.Vector3,
    /** Where flames sit, relative to the middle; the first is also where blood gathers. */
    readonly spots: THREE.Vector3[],
    /** About as wide as this (m). */
    readonly size: number,
  ) {
    this.root.position.copy(at);
    for (const s of shapes) {
      if (s.geometry.index?.count === 0) continue; // cut away whole
      const m = new THREE.Mesh(s.geometry, stillMaterial(s.material));
      m.receiveShadow = true;
      m.castShadow = true;
      this.meshes.push(m);
      this.full.push(s.geometry.index);
      this.root.add(m);
    }
  }

  /** It will not move any more. */
  still = false;
  private level = 0;
  private readonly full: (THREE.BufferAttribute | null)[] = [];
  private plots: Plot[] | null = null;

  /**
   * Fewer triangles the further away it is; a little slack so that it does not flicker. Once it
   * lies still and is not right in front of one, it is drawn together with the others in `heap`.
   * True when it was put there just now.
   */
  detail(far: number, shade: boolean, heap: Heap | null): boolean {
    let l = 0;
    while (l < STEPS.length && far > STEPS[l]! + (this.level > l ? -1 : 1)) l++;
    if (this.plots || (heap && l > 0 && this.still && !this.burn)) {
      const fresh = !this.plots;
      if (this.pile(heap)) {
        this.level = l;
        const seen = far < REACH.seen;
        for (const p of this.plots!) p.lot.show(p, seen ? l - 1 : -1, shade);
        const own = l === 0;
        for (const m of this.meshes) m.visible = own;
        return fresh;
      }
    }
    if (l === this.level) return false;
    let all = true;
    this.meshes.forEach((m, i) => {
      const full = this.full[i];
      if (!full) return;
      if (l === 0) m.geometry.setIndex(full);
      else {
        const c = coarse(full, m.geometry.attributes.position!.array);
        if (c) m.geometry.setIndex(c.levels[l - 1]!);
        else all = false;
      }
    });
    if (all) this.level = l;
    return false;
  }

  private pile(heap: Heap | null): boolean {
    if (this.plots) return true;
    const c = this.meshes.map((m, i) => {
      const full = this.full[i];
      return full && coarse(full, m.geometry.attributes.position!.array);
    });
    // a mesh without all that the heap holds stays drawn on its own
    const whole = this.meshes.every((m) =>
      ["position", "normal", "uv"].every((n) => m.geometry.attributes[n]),
    );
    if (!heap || !whole || !c.every((x) => !!x)) return false;
    this.meshes.forEach((m, i) => m.geometry.setIndex(this.full[i]!));
    this.plots = this.meshes.map((m, i) => heap.add(m, c[i]!));
    return true;
  }

  /** Drawn on its own again. */
  unpile(heap: Heap): void {
    if (!this.plots) return;
    for (const p of this.plots) heap.free(p);
    this.plots = null;
    this.level = 0;
    for (const m of this.meshes) m.visible = true;
  }

  /** Seconds of flames, then of thin smoke, that it brought along from when it stood. */
  afire = 0;
  smoulder = 0;
  /** Size of each flame at its height. */
  private sizes: number[] = [];

  ignite(): void {
    this.burnt = 0;
    this.coat().glow.value = 1;
  }

  /** A material of its own that can turn black and to ash. */
  private coat(): Burn {
    if (this.burn) return this.burn;
    this.burn = newBurn();
    for (const m of this.meshes) {
      m.material = burningMaterial(m.material as THREE.Material, this.burn);
      this.own.push(m.material);
    }
    return this.burn;
  }

  /** Black already, and perhaps still burning for `seconds`. */
  scorch(from: Burn, seconds = 0, fires: Flame[] = []): void {
    const b = this.coat();
    b.char.value = from.char.value;
    b.glow.value = from.glow.value;
    this.afire = Math.max(0, seconds);
    this.smoulder = 14;
    this.fires = fires;
    for (const f of fires) f.body = this;
    this.sizes = fires.map((f) => f.size);
  }

  /** The fire it was left with goes on, dies down, and smokes. */
  simmer(dt: number, far: number): void {
    const b = this.burn!;
    if (this.afire > 0) {
      this.afire -= dt;
      b.char.value = Math.min(1, b.char.value + dt / 5);
      const k = Math.min(1, 0.25 + this.afire / 3);
      this.fires.forEach((f, i) => {
        f.size = this.sizes[i]! * k;
        f.vx = f.vz = 0;
        f.left = Math.min(0.8, this.afire + 0.05);
      });
    } else {
      this.smoulder -= dt;
      b.glow.value *= Math.exp(-dt * 0.22);
    }
    this.fume(dt, far, this.afire > 0 ? 1 : 0, this.smoulder / 6);
  }

  /** Smoke from somewhere on it: thick from flames, thin from coals. */
  fume(dt: number, far: number, flame: number, rest: number): void {
    this.smoke -= dt;
    if (this.smoke > 0 || far > 85) return;
    const crowd = 1 + Math.max(0, smoke.busy - 260) / 110;
    const big = this.size > 0.8;
    this.smoke =
      (flame ? (big ? 0.11 : 0.3) : 0.24) * crowd * (0.7 + Math.random() * 0.6);
    const s = this.spots[Math.floor(Math.random() * this.spots.length)]!;
    _v.copy(s).applyMatrix4(this.root.matrixWorld);
    smoke.puff(
      _v.x + (Math.random() - 0.5) * 0.3,
      _v.y + (flame ? 0.35 : 0.08),
      _v.z + (Math.random() - 0.5) * 0.3,
      flame
        ? { size: big ? 0.24 : 0.13, thick: 0.75, heat: 0.9, life: 4.2 }
        : { size: 0.13, thick: 0.6 * Math.min(1, rest), heat: 0.1 },
    );
  }

  dispose(): void {
    for (const f of this.fires) f.left = 0;
    this.root.removeFromParent();
    for (const m of this.meshes) {
      // these two belong to the living as well
      m.geometry.deleteAttribute("uv");
      m.geometry.setIndex(null);
      m.geometry.dispose();
    }
    for (const m of this.own) m.dispose();
  }
}

export class Remains {
  private list: Husk[] = [];
  private readonly heap: Heap;

  constructor(
    private ctx: GameContext,
    private fx: ZombieFx,
  ) {
    this.heap = new Heap(ctx.scene);
  }

  get count(): number {
    return this.list.length;
  }

  add(h: Husk): void {
    this.ctx.scene.add(h.root);
    h.root.updateMatrixWorld(true);
    this.list.push(h);
    if (this.list.length > MAX) this.remove(0);
    if (!h.body) this.rest(h);
  }

  /** Burn those that come in from now on at once: they caught fire while they stood. */
  hurry(h: Husk): void {
    h.fuse = 0.5 + Math.random() * 1.5;
  }

  /** Carried away. */
  take(h: Husk): void {
    const i = this.list.indexOf(h);
    if (i >= 0) this.remove(i);
  }

  private remove(i: number): void {
    const h = this.list[i]!;
    this.list.splice(i, 1);
    if (h.body) this.ctx.physics?.remove(h.body);
    h.body = null;
    this.fx.stopLeaks(h.root);
    h.unpile(this.heap);
    h.dispose();
  }

  /** It lies still: from here on it costs next to nothing. */
  private rest(h: Husk): void {
    if (h.body) this.ctx.physics?.remove(h.body);
    h.body = null;
    h.root.updateMatrixWorld(true);
    const p = _v.copy(h.spots[0]!).applyMatrix4(h.root.matrixWorld);
    const ter = this.ctx.terrain;
    if (ter.waterAt(p.x, p.z, p.y) === null)
      this.fx.pool(
        p.x,
        ter.heightAt(p.x, p.z),
        p.z,
        h.size * (0.85 + Math.random() * 0.5),
        9 + Math.random() * 8,
      );
  }

  update(dt: number, sun: boolean, eye: THREE.Vector3): void {
    if (dt <= 0) return;
    let room = 2; // copying a body takes a moment
    for (let i = this.list.length - 1; i >= 0; i--) {
      const h = this.list[i]!;
      const p = h.root.position;
      const far = Math.hypot(p.x - eye.x, p.z - eye.z);
      h.age += dt;
      if (h.body) this.tumble(h, far);
      else this.sink(h, dt);
      if (h.burnt >= 0) {
        if (this.burn(h, dt, far)) {
          this.remove(i);
          continue;
        }
      } else {
        if (h.afire > 0 || h.smoulder > 0) h.simmer(dt, far);
        const shade = far < (h.size > 0.8 ? REACH.shade : REACH.crumb);
        for (const m of h.meshes)
          if (m.castShadow !== shade) m.castShadow = shade;
        if (h.detail(far, shade, room > 0 ? this.heap : null)) room--;
        if (sun && !h.body && !h.mortal) {
          if (h.fuse < 0) h.fuse = 2 + Math.random() * 16;
          h.fuse -= dt;
          if (h.fuse <= 0) {
            h.unpile(this.heap);
            h.ignite();
            for (const m of h.meshes) m.castShadow = false;
            if (far < 60)
              for (const s of h.spots)
                for (let n = h.size > 0.8 ? 2 : 1; n > 0; n--) {
                  _v.copy(s).applyMatrix4(h.root.matrixWorld);
                  _v.x += (Math.random() - 0.5) * 0.35 * h.size;
                  _v.z += (Math.random() - 0.5) * 0.35 * h.size;
                  const f = flames.light(
                    _v,
                    (0.3 + h.size * 0.3) * (0.7 + Math.random() * 0.5),
                    BURN * (0.6 + Math.random() * 0.3),
                  );
                  f.body = h;
                  h.fires.push(f);
                }
          }
        }
      }
      // beyond this the grass and the fog have it
      h.root.visible = far < REACH.seen;
      if (h.burnt >= 0 && h.root.visible) h.detail(far, false, null);
    }
    this.heap.flush();
  }

  private tumble(h: Husk, far: number): void {
    const b = h.body!;
    const t = b.translation();
    const r = b.rotation();
    h.root.position.set(t.x, t.y, t.z);
    h.root.quaternion.set(r.x, r.y, r.z, r.w);
    const v = b.linvel();
    const sp = Math.hypot(v.x, v.y, v.z);
    const lost = h.speed - sp;
    h.speed = sp;
    if (lost > 1.2 && h.knocks < 3) {
      h.knocks++;
      const w = this.ctx.terrain.waterAt(t.x, t.z, t.y);
      if (w !== null && t.y < w + 0.1)
        impact.splash(_v.set(t.x, w, t.z), 0.6, 0.5 / (1 + far * 0.1));
      else {
        sfx.bodyFall(Math.min(0.7, lost / 7) / (1 + far * 0.09), t);
        this.fx.stain(
          t.x,
          this.ctx.terrain.heightAt(t.x, t.z),
          t.z,
          0.25 + Math.random() * 0.3,
        );
      }
    }
    if ((h.age > 1 && b.isSleeping()) || h.age > 20 || t.y < -40) this.rest(h);
  }

  /** What came to rest in the water goes down to the bed. */
  private sink(h: Husk, dt: number): void {
    if (h.still) return;
    const p = h.root.position;
    const ter = this.ctx.terrain;
    const w = ter.waterAt(p.x, p.z, p.y);
    if (w === null || h.age > 40) {
      h.still = true;
      return;
    }
    const bed = ter.heightAt(p.x, p.z, p.y) + 0.12;
    if (p.y > bed) p.y = Math.max(bed, p.y - 0.16 * dt);
  }

  /** True when nothing is left. */
  private burn(h: Husk, dt: number, far: number): boolean {
    h.burnt += dt;
    const k = h.burnt / BURN;
    // black first, then it falls to ash
    h.burn!.char.value = Math.max(h.burn!.char.value, Math.min(1, k * 2.4));
    h.burn!.value = Math.max(0, Math.min(1, (k - 0.25) / 0.75));
    h.fume(dt, far, k < 0.8 ? 1 : 0, 6);
    if (k < 1) return false;
    const p = _v.copy(h.spots[0]!).applyMatrix4(h.root.matrixWorld);
    if (this.ctx.terrain.waterAt(p.x, p.z) === null)
      this.fx.ash(p.x, this.ctx.terrain.heightAt(p.x, p.z), p.z, h.size * 1.1);
    return true;
  }

  clear(): void {
    while (this.list.length) this.remove(this.list.length - 1);
  }
}
