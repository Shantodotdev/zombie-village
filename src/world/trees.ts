/**
 * Procedural tree species (leaf-card crowns), the leaf textures they use, and camera-facing
 * impostors baked at load time from the very same meshes, so near and far trees match.
 */
import * as THREE from "three";
import type { GameContext } from "../core/types";
import {
  mulberry32,
  type Model,
  type ModelPart,
  type Rng,
} from "./village/util";

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = new THREE.Vector3(0, 1, 0);

/* ---------------- geometry ---------------- */

class Geo {
  pos: number[] = [];
  nor: number[] = [];
  uv: number[] = [];
  col: number[] = [];
  idx: number[] = [];

  vert(p: THREE.Vector3, n: THREE.Vector3, u: number, v: number, c: number) {
    this.pos.push(p.x, p.y, p.z);
    this.nor.push(n.x, n.y, n.z);
    this.uv.push(u, v);
    this.col.push(c, c, c);
    return this.pos.length / 3 - 1;
  }

  /** Tapered tube along `pts`. */
  tube(pts: THREE.Vector3[], radii: number[], sides: number) {
    const base = this.pos.length / 3;
    const p = V();
    const n = V();
    let len = 0;
    for (let i = 0; i < pts.length; i++) {
      const dir = V()
        .subVectors(
          pts[Math.min(pts.length - 1, i + 1)],
          pts[Math.max(0, i - 1)],
        )
        .normalize();
      const u = V().crossVectors(dir, Math.abs(dir.y) > 0.9 ? V(1, 0, 0) : UP);
      u.normalize();
      const w = V().crossVectors(dir, u);
      if (i) len += pts[i].distanceTo(pts[i - 1]);
      for (let s = 0; s <= sides; s++) {
        const a = (s / sides) * Math.PI * 2;
        n.copy(u).multiplyScalar(Math.cos(a)).addScaledVector(w, Math.sin(a));
        p.copy(pts[i]).addScaledVector(n, radii[i]);
        // darker towards the ground
        this.vert(
          p,
          n,
          (s / sides) * 2,
          len / 1.6,
          0.6 + 0.4 * Math.min(1, pts[i].y / 2),
        );
      }
    }
    for (let i = 0; i < pts.length - 1; i++)
      for (let s = 0; s < sides; s++) {
        const a = base + i * (sides + 1) + s;
        const b = a + sides + 1;
        this.idx.push(a, b, a + 1, a + 1, b, b + 1);
      }
  }

  /** Square leaf card with a random in-plane rotation, facing `face`. */
  card(
    c: THREE.Vector3,
    face: THREE.Vector3,
    nrm: THREE.Vector3,
    size: number,
    roll: number,
    shade: number,
  ) {
    const u = V().crossVectors(face, Math.abs(face.y) > 0.9 ? V(1, 0, 0) : UP);
    u.normalize().applyAxisAngle(face, roll);
    const w = V().crossVectors(face, u);
    const h = size / 2;
    const q = (su: number, sv: number) =>
      this.vert(
        V()
          .copy(c)
          .addScaledVector(u, su * h)
          .addScaledVector(w, sv * h),
        nrm,
        (su + 1) / 2,
        (sv + 1) / 2,
        shade,
      );
    const a = q(-1, -1);
    const b = q(1, -1);
    const d = q(1, 1);
    const e = q(-1, 1);
    this.idx.push(a, b, d, a, d, e);
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

/* ---------------- textures ---------------- */

function canvasTex(c: HTMLCanvasElement): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** A round clump of real leaves, composed from a single-leaf atlas. */
function leafCluster(atlas: CanvasImageSource | null): THREE.CanvasTexture {
  const S = 512;
  const c = document.createElement("canvas");
  c.width = c.height = S;
  const g = c.getContext("2d")!;
  const r = mulberry32(41);
  // leaf cells inside the 1024 px atlas (top row)
  const cells = [8, 164, 308, 468, 632, 824];
  const widths = [128, 132, 140, 148, 192, 172];
  const count = 150;
  for (let i = 0; i < count; i++) {
    const a = r() * Math.PI * 2;
    const rad = Math.sqrt(r()) * 200;
    const k = Math.floor(r() * 6);
    const h = 62 + r() * 34;
    const w = (h * widths[k]) / 412;
    g.save();
    g.translate(S / 2 + Math.cos(a) * rad, S / 2 + Math.sin(a) * rad);
    g.rotate(a + Math.PI / 2 + (r() - 0.5) * 1.8);
    // back leaves darker than front ones
    const light = 0.75 + 0.75 * (i / count) + (r() - 0.5) * 0.35;
    g.filter = `brightness(${light.toFixed(2)}) saturate(1.1)`;
    if (atlas)
      g.drawImage(
        atlas,
        cells[k],
        4,
        widths[k],
        412,
        -w / 2,
        -h / 2,
        w * 1.25,
        h,
      );
    else {
      g.fillStyle = "#4a5a22";
      g.beginPath();
      g.ellipse(0, 0, w / 2, h / 2, 0, 0, 7);
      g.fill();
    }
    g.restore();
  }
  return canvasTex(c);
}

/** A spruce bough seen from above: stem along +x with drooping side twigs full of needles. */
function needleBough(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 256;
  const g = c.getContext("2d")!;
  const r = mulberry32(9);
  g.lineCap = "round";
  const needles = (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    len: number,
  ) => {
    const n = Math.floor(Math.hypot(x1 - x0, y1 - y0) / 3);
    const a = Math.atan2(y1 - y0, x1 - x0);
    for (let i = 0; i <= n; i++) {
      const t = i / Math.max(1, n);
      const x = x0 + (x1 - x0) * t;
      const y = y0 + (y1 - y0) * t;
      for (const s of [-1, 1]) {
        const d = a + s * (0.7 + r() * 0.5);
        const l = len * (0.7 + r() * 0.6) * (1 - 0.4 * t);
        const v = r();
        g.strokeStyle = `rgb(${34 + v * 34},${56 + v * 44},${30 + v * 18})`;
        g.lineWidth = 3.2;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + Math.cos(d) * l, y + Math.sin(d) * l);
        g.stroke();
      }
    }
  };
  for (let i = 0; i < 17; i++) {
    const x = 20 + i * 27;
    const reach = 118 * (1 - (x / 560) ** 1.6) * (0.75 + r() * 0.35);
    for (const s of [-1, 1]) {
      const ex = x + reach * 0.55;
      const ey = 128 + s * reach;
      needles(x, 128, ex, ey, 22);
    }
  }
  needles(0, 128, 500, 128, 24);
  return canvasTex(c);
}

/* ---------------- materials ---------------- */

const MIP_ALPHA = /* glsl */ `
#include <map_fragment>
#ifdef USE_MAP
{
  vec2 px = vMapUv * vec2(textureSize(map, 0));
  float lod = 0.5 * log2(max(dot(dFdx(px), dFdx(px)), dot(dFdy(px), dFdy(px))));
  diffuseColor.a *= 1.0 + max(0.0, lod) * 0.22;
}
#endif
`;

/** Alpha-tested foliage that lights like a soft volume (no back-face flipping). */
export function foliageMaterial(
  map: THREE.Texture,
  color: THREE.Color,
  vertexColors = true,
): THREE.MeshPhysicalMaterial {
  // no specular: leaf cards seen at grazing angles would turn white
  const m = new THREE.MeshPhysicalMaterial({
    map,
    color,
    alphaTest: 0.45,
    side: THREE.DoubleSide,
    vertexColors,
    roughness: 1,
    metalness: 0,
    specularIntensity: 0,
    envMapIntensity: 0.35,
  });
  m.name = "card_leaves";
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <map_fragment>", MIP_ALPHA)
      .replace(
        "#include <normal_fragment_begin>",
        "float faceDirection = 1.0;\nvec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;",
      );
  };
  return m;
}

/* ---------------- species ---------------- */

export interface Species {
  lod0: Model;
  lod1: Model;
}

function toModel(parts: ModelPart[]): Model {
  const box = new THREE.Box3();
  for (const p of parts) box.union(p.geometry.boundingBox!);
  return {
    parts,
    height: box.max.y,
    width: 2 * Math.max(-box.min.x, box.max.x, -box.min.z, box.max.z),
    fallback: false,
  };
}

interface Broad {
  seed: number;
  trunkR: number;
  trunkTop: number;
  centre: number;
  rx: number;
  ry: number;
  clumps: number;
  cards: number;
  size: number;
}

function broadleaf(
  o: Broad,
  lod: 0 | 1,
  bark: THREE.Material | null,
  leaves: THREE.Material,
): Model {
  const r: Rng = mulberry32(o.seed);
  const wood = new Geo();
  const leaf = new Geo();
  const sides = lod ? 5 : 8;
  const lean = V((r() - 0.5) * 0.5, 0, (r() - 0.5) * 0.5);
  const top = V(lean.x, o.trunkTop, lean.z);
  if (bark)
    wood.tube(
      [
        V(0, -0.2, 0),
        V(0, 0.5, 0),
        V(lean.x * 0.4, o.trunkTop * 0.5, lean.z * 0.4),
        top,
        V(lean.x * 1.3, o.centre + o.ry * 0.5, lean.z * 1.3),
      ],
      [o.trunkR * 1.5, o.trunkR, o.trunkR * 0.82, o.trunkR * 0.62, 0.05],
      sides,
    );
  const centre = V(lean.x, o.centre, lean.z);
  for (let i = 0; i < o.clumps; i++) {
    // golden-spiral spread over the ellipsoid, pulled in and jittered for a lumpy outline
    const y = 1 - (2 * (i + 0.5)) / o.clumps;
    const a = i * 2.39996 + r();
    const s = Math.sqrt(1 - y * y);
    const d = i % 4 === 3 ? 0.35 : 0.68 + r() * 0.34;
    const p = V(
      centre.x + Math.cos(a) * s * o.rx * d,
      centre.y + y * o.ry * d,
      centre.z + Math.sin(a) * s * o.rx * d,
    );
    if (bark && i % (lod ? 6 : 3) === 0) {
      const from = V().lerpVectors(V(0, o.trunkTop * 0.7, 0), top, r() * 1.2);
      const mid = V().lerpVectors(from, p, 0.5);
      mid.y += 0.5;
      wood.tube(
        [from, mid, p],
        [o.trunkR * 0.42, o.trunkR * 0.22, 0.03],
        lod ? 3 : 5,
      );
    }
    const out = V().subVectors(p, centre).normalize();
    const n = lod ? Math.max(2, Math.round(o.cards / 3)) : o.cards;
    const size = o.size * (lod ? 1.55 : 1);
    for (let k = 0; k < n; k++) {
      const jit = V(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(size);
      const c = V().copy(p).add(jit);
      const face = V(r() - 0.5, r() - 0.2, r() - 0.5)
        .addScaledVector(out, 0.4)
        .normalize();
      const nrm = V()
        .subVectors(c, centre)
        .normalize()
        .addScaledVector(out, 0.3)
        .add(V(0, 0.45, 0))
        .normalize();
      const hn = (c.y - centre.y) / o.ry;
      const shade = THREE.MathUtils.clamp(
        0.62 + 0.3 * hn + 0.25 * (d - 0.6) + (r() - 0.5) * 0.25,
        0.32,
        1.1,
      );
      leaf.card(c, face, nrm, size * (0.8 + r() * 0.45), r() * 6.283, shade);
    }
  }
  const parts: ModelPart[] = [{ geometry: leaf.build(), material: leaves }];
  if (bark) parts.push({ geometry: wood.build(), material: bark });
  return toModel(parts);
}

function spruce(
  lod: 0 | 1,
  bark: THREE.Material,
  needles: THREE.Material,
): Model {
  const r = mulberry32(512);
  const wood = new Geo();
  const leaf = new Geo();
  const H = 13;
  wood.tube(
    [V(0, -0.2, 0), V(0, 0.5, 0), V(0, H * 0.55, 0), V(0, H - 0.3, 0)],
    [0.5, 0.3, 0.17, 0.03],
    lod ? 5 : 8,
  );
  const whorls = lod ? 10 : 22;
  const per = lod ? 5 : 8;
  for (let i = 0; i < whorls; i++) {
    const t = i / whorls;
    const y = 1.3 + t * (H - 2);
    const len = 3.2 * (1 - t) ** 0.85 + 0.7;
    for (let k = 0; k < per; k++) {
      const a = ((k + r() * 0.6) / per) * Math.PI * 2 + i * 1.7;
      const L = len * (0.75 + r() * 0.45);
      const dir = V(Math.cos(a), 0, Math.sin(a));
      const side = V(-dir.z, 0, dir.x);
      const wid = L * 0.34 * (lod ? 1.5 : 1.05);
      const base = y + (r() - 0.5) * 0.4;
      const droop = L * (0.24 + 0.2 * (1 - t));
      const shade = 0.55 + 0.5 * t + (r() - 0.5) * 0.2;
      const rows = lod ? 2 : 3;
      let prev: number[] = [];
      for (let j = 0; j < rows; j++) {
        const u = j / (rows - 1);
        const mid = V(
          dir.x * L * u,
          base - droop * u + droop * 0.55 * u * u * u,
          dir.z * L * u,
        );
        const nrm = V(dir.x * 0.6, 0.8, dir.z * 0.6).normalize();
        const row = [-1, 0, 1].map((s) => {
          const p = V()
            .copy(mid)
            .addScaledVector(side, s * wid);
          p.y -= Math.abs(s) * wid * 0.45;
          return leaf.vert(p, nrm, u, 0.5 + s * 0.5, shade);
        });
        if (j)
          for (let s = 0; s < 2; s++)
            leaf.idx.push(
              prev[s],
              row[s],
              row[s + 1],
              prev[s],
              row[s + 1],
              prev[s + 1],
            );
        prev = row;
      }
    }
    // dark inner fill so the trunk never shows through
    for (let k = 0; k < 2; k++) {
      const a = k * 1.571 + i;
      leaf.card(
        V(0, y + 0.2, 0),
        V(Math.cos(a), 0, Math.sin(a)),
        V(Math.cos(a), 0.6, Math.sin(a)).normalize(),
        len * 0.9,
        r() * 0.6 - 0.3,
        0.45,
      );
    }
  }
  // leader
  for (let k = 0; k < 2; k++) {
    const a = k * 1.571;
    leaf.card(
      V(0, H - 0.7, 0),
      V(Math.cos(a), 0, Math.sin(a)),
      UP,
      1.4,
      Math.PI / 2,
      1,
    );
  }
  return toModel([
    { geometry: leaf.build(), material: needles },
    { geometry: wood.build(), material: bark },
  ]);
}

/** Leaf-card filler added inside a scanned crown (sampled from its own leaf vertices). */
export function thickenCrown(
  leafGeo: THREE.BufferGeometry,
  count: number,
  size: number,
  material: THREE.Material,
): ModelPart {
  const r = mulberry32(count * 31);
  const g = new Geo();
  const p = leafGeo.getAttribute("position");
  leafGeo.computeBoundingBox();
  const box = leafGeo.boundingBox!;
  const centre = box.getCenter(V());
  const half = box.getSize(V()).multiplyScalar(0.5);
  for (let i = 0; i < count; i++) {
    const c = V().fromBufferAttribute(p, Math.floor(r() * p.count));
    c.lerp(centre, 0.12);
    const out = V().subVectors(c, centre).normalize();
    const face = V(r() - 0.5, r() - 0.2, r() - 0.5)
      .addScaledVector(out, 0.4)
      .normalize();
    const nrm = V()
      .copy(out)
      .add(V(0, 0.45, 0))
      .normalize();
    const shade = 0.66 + 0.3 * ((c.y - centre.y) / half.y) + (r() - 0.5) * 0.2;
    g.card(c, face, nrm, size * (0.8 + r() * 0.4), r() * 6.283, shade);
  }
  return { geometry: g.build(), material };
}

export interface Foliage {
  cluster: THREE.Texture;
  oakLeaves: THREE.MeshPhysicalMaterial;
  beech: Species;
  birch: Species;
  spruce: Species;
  bush: Species;
}

function birchBark(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const g = c.getContext("2d")!;
  const r = mulberry32(5);
  g.fillStyle = "#a59f91";
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 900; i++) {
    const v = 90 + r() * 110;
    g.fillStyle = `rgba(${v},${v - 6},${v - 20},0.45)`;
    g.fillRect(r() * 256, r() * 256, 4 + r() * 24, 1 + r() * 3);
  }
  for (let i = 0; i < 46; i++) {
    g.fillStyle = `rgba(34,30,26,${0.55 + r() * 0.4})`;
    g.beginPath();
    g.ellipse(r() * 256, r() * 256, 5 + r() * 22, 1.5 + r() * 4, 0, 0, 7);
    g.fill();
  }
  const t = canvasTex(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

export async function buildFoliage(
  ctx: GameContext,
  atlas: CanvasImageSource | null,
): Promise<Foliage> {
  const cluster = leafCluster(atlas);
  const bough = needleBough();
  let barkMap: THREE.Texture | null = null;
  let barkNor: THREE.Texture | null = null;
  try {
    const s = await ctx.assets.pbr("bark_brown_02");
    barkMap = s.map;
    barkNor = s.normalMap;
  } catch {
    /* plain colour bark */
  }
  const mkBark = (
    map: THREE.Texture | null,
    nor: THREE.Texture | null,
    color: THREE.Color,
  ) =>
    new THREE.MeshStandardMaterial({
      map,
      normalMap: nor,
      color,
      vertexColors: true,
      roughness: 1,
      metalness: 0,
      envMapIntensity: 0.3,
    });
  const bark = mkBark(barkMap, barkNor, new THREE.Color(0.3, 0.25, 0.19));
  const pale = mkBark(birchBark(), null, new THREE.Color(0.28, 0.26, 0.21));

  const C = (r: number, g: number, b: number) => new THREE.Color(r, g, b);
  const oakLeaves = foliageMaterial(cluster, C(0.82, 0.82, 0.62));
  const beechL = foliageMaterial(cluster, C(0.66, 0.78, 0.56));
  const birchL = foliageMaterial(cluster, C(1.05, 1.0, 0.56));
  const bushL = foliageMaterial(cluster, C(0.55, 0.66, 0.46));
  const spruceL = foliageMaterial(bough, C(0.66, 0.74, 0.7));

  const two = (o: Broad, b: THREE.Material | null, l: THREE.Material) => ({
    lod0: broadleaf(o, 0, b, l),
    lod1: broadleaf(o, 1, b, l),
  });
  return {
    cluster,
    oakLeaves,
    beech: two(
      {
        seed: 11,
        trunkR: 0.46,
        trunkTop: 3.6,
        centre: 6.8,
        rx: 3.9,
        ry: 3.9,
        clumps: 46,
        cards: 8,
        size: 1.35,
      },
      bark,
      beechL,
    ),
    birch: two(
      {
        seed: 23,
        trunkR: 0.27,
        trunkTop: 5,
        centre: 8,
        rx: 2.2,
        ry: 4.4,
        clumps: 36,
        cards: 7,
        size: 1.05,
      },
      pale,
      birchL,
    ),
    spruce: {
      lod0: spruce(0, bark, spruceL),
      lod1: spruce(1, bark, spruceL),
    },
    bush: two(
      {
        seed: 37,
        trunkR: 0.1,
        trunkTop: 0.4,
        centre: 1.15,
        rx: 1.7,
        ry: 1.25,
        clumps: 16,
        cards: 6,
        size: 0.95,
      },
      null,
      bushL,
    ),
  };
}

/* ---------------- impostors ---------------- */

export interface Impostor {
  part: ModelPart;
  height: number;
}

/** Render the model once (albedo with baked self-shading) and return a camera-facing card. */
export function bakeImpostor(
  renderer: THREE.WebGLRenderer,
  model: Model,
): Impostor {
  const H = model.height * 1.02;
  const W = model.width;
  const th = 512;
  const tw = Math.min(512, Math.max(128, Math.round((th * W) / H)));
  const rt = new THREE.WebGLRenderTarget(tw, th, {
    samples: 4,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
  });
  rt.texture.colorSpace = THREE.SRGBColorSpace;
  rt.texture.anisotropy = 4;
  const scene = new THREE.Scene();
  const temp: THREE.Material[] = [];
  for (const part of model.parts) {
    const src = part.material as THREE.MeshStandardMaterial;
    const m = new THREE.MeshBasicMaterial({
      map: src.map,
      color: src.color,
      alphaTest: src.alphaTest > 0 ? 0.4 : 0,
      side: THREE.DoubleSide,
      vertexColors: src.vertexColors,
    });
    m.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace(
          "#include <common>",
          "#include <common>\nvarying float vShade;",
        )
        .replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
          vShade = (0.72 + 0.4 * clamp(normal.y, -0.4, 1.0)) *
            (0.6 + 0.5 * clamp(position.y / ${model.height.toFixed(2)}, 0.0, 1.0));`,
        );
      sh.fragmentShader = sh.fragmentShader
        .replace(
          "#include <common>",
          "#include <common>\nvarying float vShade;",
        )
        .replace(
          "#include <color_fragment>",
          "#include <color_fragment>\ndiffuseColor.rgb *= vShade;",
        );
    };
    m.customProgramCacheKey = () => "impostor-bake" + model.height.toFixed(2);
    temp.push(m);
    scene.add(new THREE.Mesh(part.geometry, m));
  }
  const cam = new THREE.OrthographicCamera(-W / 2, W / 2, H, 0, 0.1, 100);
  cam.position.set(0, 0, 50);
  const prevTarget = renderer.getRenderTarget();
  const prevColor = renderer.getClearColor(new THREE.Color());
  const prevAlpha = renderer.getClearAlpha();
  // transparent texels carry a leaf-green so mipmaps do not fringe black
  renderer.setClearColor(new THREE.Color(0.035, 0.055, 0.018), 0);
  renderer.setRenderTarget(rt);
  renderer.clear();
  renderer.render(scene, cam);
  renderer.setRenderTarget(prevTarget);
  renderer.setClearColor(prevColor, prevAlpha);
  for (const m of temp) m.dispose();

  const geo = new THREE.PlaneGeometry(W, H);
  geo.translate(0, H / 2, 0);
  const mat = new THREE.MeshPhysicalMaterial({
    specularIntensity: 0,
    map: rt.texture,
    alphaTest: 0.45,
    roughness: 1,
    metalness: 0,
    envMapIntensity: 0.35,
  });
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace(
        "#include <beginnormal_vertex>",
        `mat3 iR = mat3(instanceMatrix);
        float iS = length(iR[0]);
        vec3 toC = cameraPosition - instanceMatrix[3].xyz;
        toC.y = 0.0;
        toC = normalize(toC);
        vec3 rt_ = vec3(toC.z, 0.0, -toC.x);
        vec3 nW = normalize(rt_ * (uv.x - 0.5) * 1.5 + vec3(0.0, 0.35 + uv.y * 0.8, 0.0) + toC * 0.55);
        vec3 objectNormal = (nW * iR) / iS;`,
      )
      .replace(
        "#include <begin_vertex>",
        // mirror every other tree so the same picture does not repeat
        `float flip = fract(instanceMatrix[3].x * 0.731 + instanceMatrix[3].z * 0.377) > 0.5 ? -1.0 : 1.0;
        vec3 transformed = (rt_ * position.x * flip * iR) / iS + vec3(0.0, position.y, 0.0);`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <map_fragment>", MIP_ALPHA)
      .replace(
        "#include <normal_fragment_begin>",
        "float faceDirection = 1.0;\nvec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;",
      );
  };
  // flipped cards wind backwards
  mat.side = THREE.DoubleSide;
  mat.customProgramCacheKey = () => "tree-impostor";
  return { part: { geometry: geo, material: mat }, height: model.height };
}
