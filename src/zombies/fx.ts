import * as THREE from "three";
import type { GameContext } from "../core/types";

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

/**
 * Blood droplets (Points, gravity, stick to the ground as stains), smoke puffs (dawn burning).
 * Pools are fixed size; nothing allocates per frame.
 */
export class ZombieFx {
  private readonly nB = 220;
  private bPos: Float32Array;
  private bVel: Float32Array;
  private bLife: Float32Array;
  private bCol: Float32Array;
  private bGeo = new THREE.BufferGeometry();
  private bPts: THREE.Points;
  private bHead = 0;
  private bActive = 0;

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

  private readonly nT = 90;
  private stains: THREE.InstancedMesh;
  private tLife = new Float32Array(this.nT);
  private tMat = new Float32Array(this.nT * 5); // x y z size rot
  private tHead = 0;
  private dummy = new THREE.Object3D();
  private tActive = 0;

  constructor(private ctx: GameContext) {
    const tex = softSprite();
    // blood
    this.bPos = new Float32Array(this.nB * 3);
    this.bVel = new Float32Array(this.nB * 3);
    this.bLife = new Float32Array(this.nB);
    this.bCol = new Float32Array(this.nB * 4);
    this.bGeo.setAttribute(
      "position",
      new THREE.BufferAttribute(this.bPos, 3).setUsage(THREE.DynamicDrawUsage),
    );
    this.bGeo.setAttribute(
      "color",
      new THREE.BufferAttribute(this.bCol, 4).setUsage(THREE.DynamicDrawUsage),
    );
    this.bPts = new THREE.Points(
      this.bGeo,
      new THREE.PointsMaterial({
        size: 0.055,
        map: tex,
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        sizeAttenuation: true,
      }),
    );
    this.bPts.frustumCulled = false;
    this.bPts.visible = false;
    ctx.scene.add(this.bPts);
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
    // ground stains
    const geo = new THREE.CircleGeometry(0.5, 10);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: 0x2a0505,
      map: tex,
      transparent: true,
      opacity: 0.8,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.stains = new THREE.InstancedMesh(geo, mat, this.nT);
    this.stains.frustumCulled = false;
    this.stains.count = 0;
    ctx.scene.add(this.stains);
    for (let i = 0; i < this.nB; i++) this.bPos[i * 3 + 1] = -1000;
    for (let i = 0; i < this.nS; i++) this.sPos[i * 3 + 1] = -1000;
  }

  /** Blood spray from `p` mostly along `dir` (unit), with a fine mist. */
  burst(p: THREE.Vector3, dir: THREE.Vector3, count: number, power = 1): void {
    for (let n = 0; n < count; n++) {
      const i = this.bHead;
      this.bHead = (this.bHead + 1) % this.nB;
      const spread = 0.9;
      const sp = (1.2 + Math.random() * 2.8) * power;
      this.bPos[i * 3] = p.x + (Math.random() - 0.5) * 0.04;
      this.bPos[i * 3 + 1] = p.y + (Math.random() - 0.5) * 0.04;
      this.bPos[i * 3 + 2] = p.z + (Math.random() - 0.5) * 0.04;
      this.bVel[i * 3] = dir.x * sp + (Math.random() - 0.5) * spread * sp;
      this.bVel[i * 3 + 1] = dir.y * sp + Math.random() * 1.6 * power;
      this.bVel[i * 3 + 2] = dir.z * sp + (Math.random() - 0.5) * spread * sp;
      this.bLife[i] = 1.2 + Math.random() * 0.8;
      const d = 0.35 + Math.random() * 0.25;
      this.bCol[i * 4] = 0.28 * d * 2;
      this.bCol[i * 4 + 1] = 0.02;
      this.bCol[i * 4 + 2] = 0.02;
      this.bCol[i * 4 + 3] = 0.9;
    }
    this.bActive = Math.min(this.nB, this.bActive + count);
    this.bPts.visible = true;
  }

  /** Flat stain on the ground. */
  stain(x: number, y: number, z: number, size: number): void {
    const i = this.tHead;
    this.tHead = (this.tHead + 1) % this.nT;
    this.tMat[i * 5] = x;
    this.tMat[i * 5 + 1] = y + 0.025;
    this.tMat[i * 5 + 2] = z;
    this.tMat[i * 5 + 3] = size;
    this.tMat[i * 5 + 4] = Math.random() * 6.28;
    this.tLife[i] = 30 + Math.random() * 20;
    this.tActive = this.nT;
    this.stains.count = Math.max(this.stains.count, Math.min(this.nT, i + 1));
    this.writeStain(i, 1);
    this.stains.instanceMatrix.needsUpdate = true;
  }

  private writeStain(i: number, k: number): void {
    const d = this.dummy;
    d.position.set(
      this.tMat[i * 5]!,
      this.tMat[i * 5 + 1]!,
      this.tMat[i * 5 + 2]!,
    );
    d.rotation.set(0, this.tMat[i * 5 + 4]!, 0);
    d.scale.setScalar(this.tMat[i * 5 + 3]! * k);
    d.updateMatrix();
    this.stains.setMatrixAt(i, d.matrix);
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
    for (let i = 0; i < this.nB; i++) this.bPos[i * 3 + 1] = -1000;
    for (let i = 0; i < this.nS; i++) this.sPos[i * 3 + 1] = -1000;
    this.stains.count = 0;
    this.bActive = this.sActive = 0;
    this.bPts.visible = this.sPts.visible = false;
    this.bGeo.attributes.position!.needsUpdate = true;
    this.sGeo.attributes.position!.needsUpdate = true;
  }

  update(dt: number): void {
    const ter = this.ctx.terrain;
    if (this.bActive > 0) {
      let alive = 0;
      for (let i = 0; i < this.nB; i++) {
        let l = this.bLife[i]!;
        if (l <= 0) continue;
        l -= dt;
        this.bLife[i] = l;
        if (l <= 0) {
          this.bPos[i * 3 + 1] = -1000;
          this.bCol[i * 4 + 3] = 0;
          continue;
        }
        alive++;
        this.bVel[i * 3 + 1]! -= 9.8 * dt;
        this.bPos[i * 3]! += this.bVel[i * 3]! * dt;
        this.bPos[i * 3 + 1]! += this.bVel[i * 3 + 1]! * dt;
        this.bPos[i * 3 + 2]! += this.bVel[i * 3 + 2]! * dt;
        const gy = ter.heightAt(this.bPos[i * 3]!, this.bPos[i * 3 + 2]!);
        if (this.bPos[i * 3 + 1]! < gy + 0.01) {
          if (Math.random() < 0.25)
            this.stain(
              this.bPos[i * 3]!,
              gy,
              this.bPos[i * 3 + 2]!,
              0.06 + Math.random() * 0.1,
            );
          this.bLife[i] = 0;
          this.bPos[i * 3 + 1] = -1000;
          this.bCol[i * 4 + 3] = 0;
        } else if (l < 0.3) this.bCol[i * 4 + 3] = (l / 0.3) * 0.9;
      }
      this.bActive = alive;
      this.bGeo.attributes.position!.needsUpdate = true;
      this.bGeo.attributes.color!.needsUpdate = true;
      if (!alive) this.bPts.visible = false;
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
    if (this.stains.count > 0) {
      let changed = false;
      for (let i = 0; i < this.stains.count; i++) {
        const l = this.tLife[i]!;
        if (l <= 0) continue;
        this.tLife[i] = l - dt;
        if (l - dt < 4) {
          this.writeStain(i, Math.max(0.001, (l - dt) / 4));
          changed = true;
        }
      }
      if (changed) this.stains.instanceMatrix.needsUpdate = true;
    }
  }

  dispose(): void {
    for (const o of [this.bPts, this.sPts, this.stains]) {
      this.ctx.scene.remove(o);
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
  }
}
