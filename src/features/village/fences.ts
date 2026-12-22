import * as THREE from "three";
import type { GameContext } from "../../core/types";
import { GARDENS, PASTURE } from "../ground/layout";
import { houseMats } from "./house-mats";
import { HouseMesh } from "./house-mesh";
import { hash2, mulberry32, type Mats } from "./util";

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

interface Post {
  x: number;
  z: number;
  y: number;
  h: number;
  w: number;
  lx: number;
  lz: number;
  rot: number;
}

interface RunOpts {
  postH: number;
  rails: number[];
  spacing: number;
  /** segment index (0-based) whose rails/collider are omitted (opening) */
  gapSeg?: number;
}

const TONES = [0x615446, 0x564939, 0x6b5e4e, 0x4d4134, 0x736755];
const pickTone = (r: () => number) => TONES[Math.floor(r() * 4.999)];

class FenceBuilder {
  posts = new Map<string, Post>();
  constructor(
    private ctx: GameContext,
    private b: HouseMesh,
  ) {}

  key(x: number, z: number): string {
    return x.toFixed(2) + "," + z.toFixed(2);
  }

  post(x: number, z: number, h: number, w = 0.15): Post {
    const k = this.key(x, z);
    let p = this.posts.get(k);
    if (p) return p;
    const r = mulberry32(
      Math.floor(hash2(Math.round(x * 10), Math.round(z * 10)) * 1e9),
    );
    p = {
      x,
      z,
      y: this.ctx.terrain.heightAt(x, z),
      h: h * (0.94 + r() * 0.12),
      w: w * (0.9 + r() * 0.2),
      lx: (r() - 0.5) * 0.09,
      lz: (r() - 0.5) * 0.09,
      rot: r() * Math.PI,
    };
    this.posts.set(k, p);
    return p;
  }

  emitPost(p: Post): void {
    const b = this.b;
    const r = mulberry32(
      Math.floor(hash2(Math.round(p.x * 7), Math.round(p.z * 7), 3) * 1e9),
    );
    // cleft oak post, weathered silver, its top cut to shed the rain
    b.tint(pickTone(r), 0.12, r);
    b.ax = [2, 0.15 + r() * 0.5, 0];
    const dir = V(Math.cos(p.rot), 0, -Math.sin(p.rot));
    const o = { up: dir, rng: r, chamfer: p.w * 0.2, foot: p.y - 0.05 };
    const neck = p.y + p.h - 0.09;
    b.beam(
      V(p.x - p.lx * 0.3, p.y - 0.4, p.z - p.lz * 0.3),
      V(p.x + p.lx, neck, p.z + p.lz),
      p.w,
      p.w,
      { ...o, wob: p.w * 0.12, seg: 2, caps: false },
    );
    b.beam(
      V(p.x + p.lx, neck - 0.01, p.z + p.lz),
      V(p.x + p.lx * 1.3, p.y + p.h, p.z + p.lz * 1.3),
      p.w * 1.01,
      p.w * 1.01,
      { ...o, taper: 0.55 },
    );
  }

  run(ax: number, az: number, bx: number, bz: number, o: RunOpts): void {
    const len = Math.hypot(bx - ax, bz - az);
    const n = Math.max(1, Math.round(len / o.spacing));
    const ps: Post[] = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      ps.push(this.post(ax + (bx - ax) * t, az + (bz - az) * t, o.postH));
    }
    const b = this.b;
    const rr = mulberry32(
      Math.floor(hash2(Math.round(ax), Math.round(az), 9) * 1e9),
    );
    for (let i = 0; i < n; i++) {
      if (o.gapSeg === i) continue;
      const A = ps[i];
      const B = ps[i + 1];
      // rails alternate sides of the posts a little
      const side = i % 2 === 0 ? 0.075 : -0.075;
      const dx = B.x - A.x;
      const dz = B.z - A.z;
      const l = Math.hypot(dx, dz) || 1;
      const nx = (-dz / l) * side;
      const nz = (dx / l) * side;
      for (const rh of o.rails) {
        b.tint(pickTone(rr), 0.14, rr);
        b.ax = [2, 0.15 + rr() * 0.5, 0];
        const sag = (rr() - 0.5) * 0.06;
        b.beam(
          V(
            A.x + nx + A.lx * (rh / A.h),
            A.y + rh,
            A.z + nz + A.lz * (rh / A.h),
          ),
          V(
            B.x + nx + B.lx * (rh / B.h),
            B.y + rh + sag,
            B.z + nz + B.lz * (rh / B.h),
          ),
          0.055 + rr() * 0.03,
          0.1 + rr() * 0.045,
          {
            rng: rr,
            wob: 0.03,
            seg: 2,
            taper: 0.75 + rr() * 0.5,
            chamfer: 0.02,
            foot: Math.min(A.y, B.y),
          },
        );
      }
      this.ctx.collision.addBox(
        (A.x + B.x) / 2,
        (A.z + B.z) / 2,
        l / 2 + 0.05,
        0.1,
        Math.atan2(-dz, dx),
        1.15,
      );
    }
    b.endPart();
  }
}

export async function buildFences(
  ctx: GameContext,
  mats: Mats,
): Promise<THREE.Group> {
  const group = new THREE.Group();
  group.name = "fences";
  const wood = houseMats(mats).timber;
  const { x0, x1, z0, z1, gateZ, gateWidth } = PASTURE;
  const gz0 = gateZ - gateWidth / 2;
  const gz1 = gateZ + gateWidth / 2;

  // ---- pasture ----
  const pb = new HouseMesh();
  const fb = new FenceBuilder(ctx, pb);
  const opts: RunOpts = { postH: 1.25, rails: [0.4, 0.78, 1.12], spacing: 2.5 };
  // gate posts first (heavier)
  const gpA = fb.post(x0, gz0, 1.6, 0.26);
  const gpB = fb.post(x0, gz1, 1.6, 0.26);
  fb.run(x0, z0, x0, gz0, opts);
  fb.run(x0, gz1, x0, z1, opts);
  fb.run(x0, z1, x1, z1, opts);
  fb.run(x1, z1, x1, z0, opts);
  fb.run(x1, z0, x0, z0, opts);
  for (const p of fb.posts.values()) fb.emitPost(p);
  // weathered caps on the gate posts
  pb.tint(0x5b4d3e);
  pb.ax = [2, 0.6, 0];
  for (const g of [gpA, gpB])
    pb.bar(g.x + g.lx, g.y + 1.62, g.z + g.lz, 0.36, 0.06, 0.34);
  const pm = pb.mesh(wood);
  if (pm) {
    pm.castShadow = pm.receiveShadow = true;
    pm.name = "fence_pasture";
    group.add(pm);
    ctx.solidMeshes.push(pm);
  }

  // ---- open gate (hinged on the south gate post, swung into the pasture) ----
  const gb = new HouseMesh();
  const hx = x0 + 0.05;
  const hz = gz1 - 0.15;
  const ang = -0.3; // swing angle: leaf points mostly east, slightly north
  const dxg = Math.cos(ang);
  const dzg = Math.sin(ang);
  const glen = gateWidth - 0.35;
  const ex = hx + dxg * glen;
  const ez = hz + dzg * glen;
  const hy = ctx.terrain.heightAt(hx, hz);
  const ey = ctx.terrain.heightAt(ex, ez);
  const gr = mulberry32(31);
  for (const rh of [0.2, 0.55, 0.9, 1.25]) {
    gb.tint(0x75644f, 0.12, gr);
    gb.ax = [1, 0.6, 0];
    gb.beam(V(hx, hy + rh, hz), V(ex, ey + rh, ez), 0.05, 0.12, {
      rng: gr,
      wob: 0.01,
    });
  }
  for (const t of [0.02, 0.5, 0.98]) {
    const sx = hx + dxg * glen * t;
    const sz = hz + dzg * glen * t;
    const sy = ctx.terrain.heightAt(sx, sz);
    gb.tint(0x75644f, 0.1, gr);
    gb.ax = [1, 0.6, 0];
    gb.beam(V(sx, sy + 0.1, sz), V(sx, sy + 1.33, sz), 0.09, 0.1, { rng: gr });
  }
  gb.beam(V(hx, hy + 0.2, hz), V(ex, ey + 1.25, ez), 0.05, 0.1, { rng: gr });
  const gm = gb.mesh(wood);
  if (gm) {
    gm.castShadow = gm.receiveShadow = true;
    gm.name = "fence_gate";
    group.add(gm);
    ctx.solidMeshes.push(gm);
  }
  ctx.collision.addBox(
    (hx + ex) / 2,
    (hz + ez) / 2,
    glen / 2,
    0.08,
    Math.atan2(-dzg, dxg),
    1.25,
  );

  // ---- gardens ----
  const gdb = new HouseMesh();
  const fg = new FenceBuilder(ctx, gdb);
  const go: RunOpts = { postH: 0.95, rails: [0.35, 0.75], spacing: 2.2 };
  for (const g of GARDENS) {
    const cx = (g.x0 + g.x1) / 2;
    const cz = (g.z0 + g.z1) / 2;
    // opening on the side nearest the village centre
    const sides = [
      { a: [g.x0, g.z0], b: [g.x1, g.z0], d: Math.hypot(cx, g.z0) },
      { a: [g.x1, g.z0], b: [g.x1, g.z1], d: Math.hypot(g.x1, cz) },
      { a: [g.x1, g.z1], b: [g.x0, g.z1], d: Math.hypot(cx, g.z1) },
      { a: [g.x0, g.z1], b: [g.x0, g.z0], d: Math.hypot(g.x0, cz) },
    ];
    let best = 0;
    sides.forEach((s, i) => {
      if (s.d < sides[best].d) best = i;
    });
    sides.forEach((s, i) => {
      const len = Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]);
      const nseg = Math.max(1, Math.round(len / go.spacing));
      fg.run(s.a[0], s.a[1], s.b[0], s.b[1], {
        ...go,
        gapSeg: i === best ? Math.floor(nseg / 2) : undefined,
      });
    });
  }
  for (const p of fg.posts.values()) fg.emitPost(p);
  const gdm = gdb.mesh(wood);
  if (gdm) {
    gdm.castShadow = gdm.receiveShadow = true;
    gdm.name = "fence_gardens";
    group.add(gdm);
    ctx.solidMeshes.push(gdm);
  }

  ctx.scene.add(group);
  return group;
}
