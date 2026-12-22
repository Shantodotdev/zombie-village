import * as THREE from "three";
import type { GameContext } from "../core/types";
import { noSkyShine } from "./flesh";

function softSprite(): THREE.Texture {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  const grd = g.createRadialGradient(32, 32, 2, 32, 32, 31);
  grd.addColorStop(0, "rgba(255,255,255,1)");
  grd.addColorStop(0.5, "rgba(255,255,255,0.55)");
  grd.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Splats of blood in a 2 x 2 sheet; the last one is a round pool. White, tinted per use. */
function splatSheet(): THREE.Texture {
  const S = 512;
  const H = S / 2;
  const c = document.createElement("canvas");
  c.width = c.height = S;
  const g = c.getContext("2d")!;
  const R = Math.random;
  const blob = (x: number, y: number, r: number, k: number) => {
    g.beginPath();
    const n = 26;
    const w1 = R() * 6.28;
    const w2 = R() * 6.28;
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * 6.283;
      const q =
        r *
        (1 + k * (Math.sin(a * 3 + w1) * 0.5 + Math.sin(a * 7 + w2) * 0.35));
      g.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q);
    }
    g.fill();
  };
  g.fillStyle = "#fff";
  for (let q = 0; q < 4; q++) {
    const cx = (q % 2) * H + H / 2;
    const cy = Math.floor(q / 2) * H + H / 2;
    if (q === 3) {
      blob(cx, cy, 92, 0.13);
      for (let i = 0; i < 7; i++) {
        const a = R() * 6.28;
        blob(cx + Math.cos(a) * 78, cy + Math.sin(a) * 78, 22 + R() * 14, 0.15);
      }
      continue;
    }
    blob(cx, cy, 34 + R() * 16, 0.3);
    for (let i = 0; i < 46; i++) {
      const a = R() * 6.28;
      const d = 30 + R() ** 1.4 * 82;
      const r = (1.5 + R() * 9) * (1.15 - d / 125);
      // drops fly outwards and leave tails
      for (let k = 0; k < 4; k++)
        blob(
          cx + Math.cos(a) * (d - k * r * 0.9),
          cy + Math.sin(a) * (d - k * r * 0.9),
          Math.max(0.8, r * (1 - k * 0.24)),
          0.12,
        );
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.anisotropy = 4;
  return t;
}

/** A wound that goes on bleeding: a place on something that moves. */
interface Leak {
  on: THREE.Object3D;
  at: THREE.Vector3;
  dir: THREE.Vector3;
  left: number;
  span: number;
  power: number;
  due: number;
  beat: number;
}

const _p = new THREE.Vector3();
const _d = new THREE.Vector3();
const _n = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _r = new THREE.Quaternion();
const _s = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

/**
 * Blood in the air (streaks and mist, one draw call), blood on the ground, smoke of what burns.
 * Pools are fixed size; nothing allocates per frame.
 */
export class ZombieFx {
  private readonly nB = 900;
  private bPos = new Float32Array(this.nB * 3);
  private bVel = new Float32Array(this.nB * 3);
  /** size, alpha, mist (0 or 1), shade */
  private bLook = new Float32Array(this.nB * 4);
  private bLife = new Float32Array(this.nB);
  private bGeo = new THREE.InstancedBufferGeometry();
  private bMesh: THREE.Mesh;
  private bLight = { value: 1 };
  private bHead = 0;
  private bActive = 0;
  private leaks: Leak[] = [];

  private readonly nS = 140;
  private sPos: Float32Array;
  private sVel: Float32Array;
  private sLife: Float32Array;
  private sMax: Float32Array;
  private sCol: Float32Array;
  private sGeo = new THREE.BufferGeometry();
  private sPts: THREE.Points;
  private sHead = 0;
  private sActive = 0;

  private readonly nT = 420;
  private stains: THREE.InstancedMesh;
  private tLife = new Float32Array(this.nT);
  /** Size now, size in the end, metres per second. */
  private tSize = new Float32Array(this.nT * 3);
  private tPos = new Float32Array(this.nT * 3);
  private tTurn = new Float32Array(this.nT * 4);
  private tCell: THREE.InstancedBufferAttribute;
  private tHead = 0;
  private tBusy = 0;

  constructor(private ctx: GameContext) {
    const tex = softSprite();
    // blood: quads drawn out along their flight
    {
      const g = this.bGeo;
      g.setAttribute(
        "position",
        new THREE.Float32BufferAttribute(
          [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0],
          3,
        ),
      );
      g.setIndex([0, 1, 2, 0, 2, 3]);
      const inst = (n: string, a: Float32Array, k: number) =>
        g.setAttribute(
          n,
          new THREE.InstancedBufferAttribute(a, k).setUsage(
            THREE.DynamicDrawUsage,
          ),
        );
      inst("aPos", this.bPos, 3);
      inst("aVel", this.bVel, 3);
      inst("aLook", this.bLook, 4);
      g.instanceCount = this.nB;
      const mat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: { uLight: this.bLight },
        vertexShader: /* glsl */ `
          attribute vec3 aPos; attribute vec3 aVel; attribute vec4 aLook;
          varying vec2 vP; varying vec4 vLook;
          void main() {
            vP = position.xy; vLook = aLook;
            vec4 mv = viewMatrix * vec4(aPos, 1.0);
            vec2 v = (viewMatrix * vec4(aVel, 0.0)).xy;
            float sp = length(v);
            vec2 y = sp > 0.05 ? v / sp : vec2(0.0, 1.0);
            // a drop is as long as the way it goes in a sixtieth of a second and a bit
            float len = aLook.x + (1.0 - aLook.z) * min(0.13, sp * 0.02);
            mv.xy += vec2(y.y, -y.x) * position.x * aLook.x * (1.0 - 0.55 * (1.0 - aLook.z) * step(position.y, 0.0)) + y * position.y * len;
            gl_Position = projectionMatrix * mv;
          }`,
        fragmentShader: /* glsl */ `
          uniform float uLight; varying vec2 vP; varying vec4 vLook;
          void main() {
            float d = dot(vP, vP);
            if (d > 1.0) discard;
            float a = mix(smoothstep(1.0, 0.55, d), (1.0 - d) * (1.0 - d), vLook.z);
            // drops are round and wet: a spark of light on one side
            float hi = (1.0 - vLook.z) * smoothstep(0.35, 0.0, length(vP - vec2(-0.35, 0.3)));
            vec3 c = mix(vec3(0.3, 0.008, 0.006), vec3(0.13, 0.004, 0.003), vLook.w);
            gl_FragColor = vec4((c + hi * vec3(0.35, 0.2, 0.2)) * uLight, a * vLook.y);
          }`,
      });
      this.bMesh = new THREE.Mesh(g, mat);
      this.bMesh.name = "blood";
      this.bMesh.frustumCulled = false;
      this.bMesh.visible = false;
      this.bMesh.renderOrder = 6;
      ctx.scene.add(this.bMesh);
      for (let i = 0; i < this.nB; i++) this.bPos[i * 3 + 1] = -1000;
    }
    // smoke
    this.sPos = new Float32Array(this.nS * 3);
    this.sVel = new Float32Array(this.nS * 3);
    this.sLife = new Float32Array(this.nS);
    this.sMax = new Float32Array(this.nS);
    this.sCol = new Float32Array(this.nS * 4);
    this.sGeo.setAttribute(
      "position",
      new THREE.BufferAttribute(this.sPos, 3).setUsage(THREE.DynamicDrawUsage),
    );
    this.sGeo.setAttribute(
      "color",
      new THREE.BufferAttribute(this.sCol, 4).setUsage(THREE.DynamicDrawUsage),
    );
    this.sPts = new THREE.Points(
      this.sGeo,
      new THREE.PointsMaterial({
        // soot: the night exposure turns anything lighter into steam
        color: 0x2c2a2a,
        size: 0.9,
        map: tex,
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        sizeAttenuation: true,
      }),
    );
    this.sPts.frustumCulled = false;
    this.sPts.visible = false;
    ctx.scene.add(this.sPts);
    // blood on the ground
    const geo = new THREE.PlaneGeometry(1, 1);
    geo.rotateX(-Math.PI / 2);
    this.tCell = new THREE.InstancedBufferAttribute(
      new Float32Array(this.nT * 2),
      2,
    ).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute("aCell", this.tCell);
    const mat = new THREE.MeshStandardMaterial({
      map: splatSheet(),
      transparent: true,
      opacity: 0.93,
      depthWrite: false,
      roughness: 0.42, // stays wet
      metalness: 0,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    mat.onBeforeCompile = (sh) => {
      noSkyShine(sh);
      sh.vertexShader = sh.vertexShader
        .replace(
          "#include <common>",
          "#include <common>\nattribute vec2 aCell;",
        )
        .replace(
          "#include <uv_vertex>",
          "#include <uv_vertex>\nvMapUv = uv * 0.5 + aCell;",
        );
    };
    this.stains = new THREE.InstancedMesh(geo, mat, this.nT);
    this.stains.name = "blood_ground";
    this.stains.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.stains.instanceColor = new THREE.InstancedBufferAttribute(
      new Float32Array(this.nT * 3).fill(1),
      3,
    );
    this.stains.receiveShadow = true;
    this.stains.frustumCulled = false;
    // one of no size, so that the warm-up has something to draw
    this.stains.setMatrixAt(0, _m.makeScale(0, 0, 0));
    this.stains.count = 1;
    ctx.scene.add(this.stains);
    for (let i = 0; i < this.nS; i++) this.sPos[i * 3 + 1] = -1000;
  }

  private drop(
    p: THREE.Vector3,
    vx: number,
    vy: number,
    vz: number,
    size: number,
    alpha: number,
    mist: 0 | 1,
    life: number,
  ): void {
    const i = this.bHead;
    this.bHead = (i + 1) % this.nB;
    const j = i * 3;
    this.bPos[j] = p.x + (Math.random() - 0.5) * 0.05;
    this.bPos[j + 1] = p.y + (Math.random() - 0.5) * 0.05;
    this.bPos[j + 2] = p.z + (Math.random() - 0.5) * 0.05;
    this.bVel[j] = vx;
    this.bVel[j + 1] = vy;
    this.bVel[j + 2] = vz;
    const k = i * 4;
    this.bLook[k] = size;
    this.bLook[k + 1] = alpha;
    this.bLook[k + 2] = mist;
    this.bLook[k + 3] = Math.random();
    this.bLife[i] = life;
    this.bActive++;
    this.bMesh.visible = true;
  }

  /** Blood spray from `p` mostly along `dir` (unit), with a fine mist. */
  burst(p: THREE.Vector3, dir: THREE.Vector3, count: number, power = 1): void {
    const r = Math.random;
    for (let n = 0; n < count * 1.5; n++) {
      const sp = (0.8 + r() ** 1.5 * 4.6) * power;
      const w = 0.42 + r() * 0.4;
      this.drop(
        p,
        (dir.x + (r() - 0.5) * 2 * w) * sp,
        (dir.y + (r() - 0.35) * 2 * w) * sp,
        (dir.z + (r() - 0.5) * 2 * w) * sp,
        0.0025 + r() ** 3 * 0.011,
        0.95,
        0,
        2.5,
      );
    }
    for (let n = 0; n < count / 9; n++) {
      const sp = (0.3 + r() * 1.1) * power;
      this.drop(
        p,
        (dir.x + (r() - 0.5) * 0.7) * sp,
        (dir.y + (r() - 0.3) * 0.7) * sp,
        (dir.z + (r() - 0.5) * 0.7) * sp,
        0.05 + r() * 0.08 * power,
        0.34,
        1,
        0.35 + r() * 0.35,
      );
    }
  }

  /** A wound that bleeds in beats for `seconds`; it follows `on`. Place and way in the world. */
  leak(
    on: THREE.Object3D,
    at: THREE.Vector3,
    dir: THREE.Vector3,
    seconds: number,
    power: number,
  ): void {
    if (this.leaks.length > 24) this.leaks.shift();
    _m.copy(on.matrixWorld).invert();
    this.leaks.push({
      on,
      at: at.clone().applyMatrix4(_m),
      dir: dir.clone().transformDirection(_m),
      left: seconds,
      span: seconds,
      power,
      due: 0,
      beat: 0,
    });
  }

  /** It is gone, or something else now. */
  stopLeaks(on: THREE.Object3D): void {
    for (let i = this.leaks.length - 1; i >= 0; i--) {
      let o: THREE.Object3D | null = this.leaks[i]!.on;
      while (o && o !== on) o = o.parent;
      if (o) this.leaks.splice(i, 1);
    }
  }

  private runLeaks(dt: number): void {
    for (let i = this.leaks.length - 1; i >= 0; i--) {
      const l = this.leaks[i]!;
      l.left -= dt;
      if (l.left <= 0) {
        this.leaks.splice(i, 1);
        continue;
      }
      const k = l.left / l.span;
      l.beat += dt * (5.5 + 3 * k);
      const beat = Math.max(0, Math.sin(l.beat)) ** 2;
      const push = l.power * k * (0.25 + 0.75 * beat);
      l.due += dt * (10 + 150 * push);
      if (l.due < 1) continue;
      _p.copy(l.at).applyMatrix4(l.on.matrixWorld);
      _d.copy(l.dir).transformDirection(l.on.matrixWorld);
      const r = Math.random;
      while (l.due >= 1) {
        l.due -= 1;
        const sp = (0.25 + 3.1 * push) * (0.7 + r() * 0.5);
        const w = 0.16 + 0.2 * r();
        this.drop(
          _p,
          (_d.x + (r() - 0.5) * w) * sp,
          (_d.y + (r() - 0.5) * w) * sp,
          (_d.z + (r() - 0.5) * w) * sp,
          0.003 + r() ** 2.5 * 0.01,
          0.95,
          0,
          2.5,
        );
      }
    }
  }

  /** A splash on the ground. */
  stain(x: number, y: number, z: number, size: number): void {
    const i = this.lay(
      x,
      y,
      z,
      Math.floor(Math.random() * 3),
      0.55,
      0.028,
      0.022,
    );
    this.tSize.set([size, size, 0], i * 3);
    this.writeStain(i, 1);
  }

  /** A pool that spreads to `size` over `seconds`. */
  pool(x: number, y: number, z: number, size: number, seconds: number): void {
    const i = this.lay(x, y, z, 3, 0.4, 0.016, 0.013);
    this.tSize.set([size * 0.15, size, (size * 0.85) / seconds], i * 3);
    this.writeStain(i, 1);
  }

  /** What the sun leaves of a body. */
  ash(x: number, y: number, z: number, size: number): void {
    const i = this.lay(
      x,
      y,
      z,
      Math.floor(Math.random() * 4),
      0.75,
      0.66,
      0.58,
    );
    this.tSize.set([size * 0.3, size, (size * 0.7) / 3], i * 3);
    this.tLife[i] = 60;
    this.writeStain(i, 1);
  }

  /** Daylight: what is on the ground dries up within a minute. */
  dryUp(): void {
    this.tBusy = 1;
    for (let i = 0; i < this.stains.count; i++)
      this.tLife[i] = Math.min(this.tLife[i]!, 25 + Math.random() * 35);
  }

  private lay(
    x: number,
    y: number,
    z: number,
    cell: number,
    r: number,
    g: number,
    b: number,
  ): number {
    const i = this.tHead;
    this.tHead = (i + 1) % this.nT;
    const j = i * 3;
    this.tPos[j] = x;
    // each a little above the last, so that they do not flicker through each other
    this.tPos[j + 1] = y + 0.018 + (i % 8) * 0.0012;
    this.tPos[j + 2] = z;
    this.ctx.terrain.normalAt(x, z, _n);
    _q.setFromUnitVectors(UP, _n).multiply(
      _r.setFromAxisAngle(UP, Math.random() * 6.28),
    );
    _q.toArray(this.tTurn, i * 4);
    this.tLife[i] = 1e9;
    this.tCell.setXY(i, (cell % 2) * 0.5, cell < 2 ? 0.5 : 0);
    this.tCell.needsUpdate = true;
    const k = 0.11 + Math.random() * 0.05; // dark, venous
    this.stains.instanceColor!.setXYZ(i, r * k, g * k, b * k);
    this.stains.instanceColor!.needsUpdate = true;
    this.stains.count = Math.max(this.stains.count, i + 1);
    return i;
  }

  private writeStain(i: number, k: number): void {
    _p.fromArray(this.tPos, i * 3);
    _q.fromArray(this.tTurn, i * 4);
    _m.compose(_p, _q, _s.setScalar(this.tSize[i * 3]! * k));
    this.stains.setMatrixAt(i, _m);
    this.stains.instanceMatrix.needsUpdate = true;
    this.tBusy = Math.max(this.tBusy, 1);
  }

  smoke(x: number, y: number, z: number): void {
    const i = this.sHead;
    this.sHead = (this.sHead + 1) % this.nS;
    this.sPos[i * 3] = x + (Math.random() - 0.5) * 0.4;
    this.sPos[i * 3 + 1] = y;
    this.sPos[i * 3 + 2] = z + (Math.random() - 0.5) * 0.4;
    this.sVel[i * 3] = (Math.random() - 0.5) * 0.3 + 0.2;
    this.sVel[i * 3 + 1] = 0.7 + Math.random() * 0.8;
    this.sVel[i * 3 + 2] = (Math.random() - 0.5) * 0.3;
    this.sMax[i] = this.sLife[i] = 1.8 + Math.random() * 1.4;
    this.sActive = Math.min(this.nS, this.sActive + 1);
    this.sPts.visible = true;
  }

  clearAll(): void {
    this.bLife.fill(0);
    this.sLife.fill(0);
    this.tLife.fill(0);
    this.leaks.length = 0;
    for (let i = 0; i < this.nB; i++) this.bPos[i * 3 + 1] = -1000;
    for (let i = 0; i < this.nS; i++) this.sPos[i * 3 + 1] = -1000;
    this.stains.count = 0;
    this.tHead = 0;
    this.bActive = this.sActive = 0;
    this.bMesh.visible = this.sPts.visible = false;
    this.sGeo.attributes.position!.needsUpdate = true;
  }

  update(dt: number): void {
    const ter = this.ctx.terrain;
    if (this.leaks.length && dt > 0) this.runLeaks(dt);
    if (this.bActive > 0) {
      let alive = 0;
      const { bPos, bVel, bLook, bLife } = this;
      // the night exposure is five times that of the day
      this.bLight.value = 0.55 - 0.27 * (this.ctx.time?.nightFactor ?? 0);
      for (let i = 0; i < this.nB; i++) {
        let l = bLife[i]!;
        if (l <= 0) continue;
        l -= dt;
        const j = i * 3;
        const mist = bLook[i * 4 + 2]! > 0;
        if (mist) {
          const k = Math.exp(-5 * dt);
          bVel[j]! *= k;
          bVel[j + 1] = bVel[j + 1]! * k - 1.2 * dt;
          bVel[j + 2]! *= k;
          bLook[i * 4]! += dt * 0.28;
          bLook[i * 4 + 1]! *= Math.exp(-4.5 * dt);
        } else bVel[j + 1]! -= 9.8 * dt;
        bPos[j]! += bVel[j]! * dt;
        bPos[j + 1]! += bVel[j + 1]! * dt;
        bPos[j + 2]! += bVel[j + 2]! * dt;
        if (!mist) {
          const x = bPos[j]!;
          const z = bPos[j + 2]!;
          const gy = ter.heightAt(x, z);
          if (bPos[j + 1]! < gy + 0.01) {
            const big = bLook[i * 4]! / 0.012;
            if (Math.random() < 0.1 + 0.5 * big && ter.waterAt(x, z) === null)
              this.stain(x, gy, z, 0.07 + (0.1 + 0.28 * big) * Math.random());
            l = 0;
          }
        }
        bLife[i] = l;
        if (l <= 0) {
          bPos[j + 1] = -1000;
          bLook[i * 4 + 1] = 0;
        } else alive++;
      }
      this.bActive = alive;
      for (const n of ["aPos", "aVel", "aLook"])
        this.bGeo.attributes[n]!.needsUpdate = true;
      if (!alive) this.bMesh.visible = false;
    }
    if (this.sActive > 0) {
      let alive = 0;
      for (let i = 0; i < this.nS; i++) {
        let l = this.sLife[i]!;
        if (l <= 0) continue;
        l -= dt;
        this.sLife[i] = l;
        if (l <= 0) {
          this.sPos[i * 3 + 1] = -1000;
          this.sCol[i * 4 + 3] = 0;
          continue;
        }
        alive++;
        this.sPos[i * 3]! += this.sVel[i * 3]! * dt;
        this.sPos[i * 3 + 1]! += this.sVel[i * 3 + 1]! * dt;
        this.sPos[i * 3 + 2]! += this.sVel[i * 3 + 2]! * dt;
        const k = l / this.sMax[i]!;
        const g = 0.25 + (1 - k) * 0.2;
        this.sCol[i * 4] = g;
        this.sCol[i * 4 + 1] = g;
        this.sCol[i * 4 + 2] = g * 0.95;
        this.sCol[i * 4 + 3] =
          Math.min(1, k * 2.2) * Math.min(1, (1 - k) * 6) * 0.55;
      }
      this.sActive = alive;
      this.sGeo.attributes.position!.needsUpdate = true;
      this.sGeo.attributes.color!.needsUpdate = true;
      if (!alive) this.sPts.visible = false;
    }
    if (this.tBusy > 0) {
      this.tBusy = 0;
      for (let i = 0; i < this.stains.count; i++) {
        const l = this.tLife[i]!;
        if (l <= 0) continue;
        const grow = this.tSize[i * 3 + 2]!;
        if (l < 1e8) this.tLife[i] = l - dt;
        if (grow > 0) {
          const s = this.tSize[i * 3]! + grow * dt;
          const end = this.tSize[i * 3 + 1]!;
          this.tSize[i * 3] = Math.min(end, s);
          if (s >= end) this.tSize[i * 3 + 2] = 0;
        }
        if (grow > 0 || l - dt < 4)
          this.writeStain(i, Math.max(0, Math.min(1, (l - dt) / 4)));
        if (l < 1e8) this.tBusy = 1;
      }
    }
  }

  dispose(): void {
    for (const o of [this.bMesh, this.sPts, this.stains]) {
      this.ctx.scene.remove(o);
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
  }
}
