import * as THREE from "three";
import type { GameContext } from "../core/types";
import { MeshBuilder } from "../world/village/util";

/** Where the dead of the village are buried: a quiet corner beside the south lane. */
const PLOT = { x: 13, z: 43, step: 2.1 };

/** Name cut into a weathered board. */
function carved(name: string): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 64;
  const g = c.getContext("2d")!;
  g.fillStyle = "#6e5a44";
  g.fillRect(0, 0, 256, 64);
  for (let i = 0; i < 70; i++) {
    g.fillStyle = `rgba(${Math.random() < 0.5 ? "30,20,12" : "160,140,110"},${0.05 + Math.random() * 0.12})`;
    g.fillRect(0, Math.random() * 64, 256, 0.6 + Math.random() * 1.6);
  }
  g.font = "bold 40px Georgia, serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  // a lit lower edge makes the letters sit in the wood
  g.fillStyle = "rgba(190,165,130,0.55)";
  g.fillText(name, 128, 36);
  g.fillStyle = "#1c130b";
  g.fillText(name, 128, 34);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

const wood = new THREE.MeshStandardMaterial({
  color: 0x5b4834,
  roughness: 0.95,
});
const soil = new THREE.MeshStandardMaterial({ color: 0x5c4634, roughness: 1 });

function mound(): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(1, 26, 12, 0, Math.PI * 2, 0, Math.PI / 2);
  g.scale(0.46, 0.27, 1.02);
  const p = g.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const n =
      Math.sin(p.getX(i) * 19 + p.getZ(i) * 7) *
      Math.sin(p.getZ(i) * 15 - p.getX(i) * 5);
    p.setY(i, p.getY(i) * (1 + n * 0.14) - 0.03);
  }
  g.computeVertexNormals();
  return g;
}

/** Digs one grave per name; the places are found once, clear of trees and walls. */
export class Graveyard {
  private spots: { x: number; z: number }[] = [];
  private buried: THREE.Group[] = [];

  constructor(private ctx: GameContext) {}

  private place(n: number): { x: number; z: number } {
    for (let r = 0; r < 14 && this.spots.length <= n; r++)
      for (let k = 0; k <= r && this.spots.length <= n; k++) {
        const s = {
          x: PLOT.x + k * PLOT.step,
          z: PLOT.z + (r - k) * (PLOT.step + 0.6),
        };
        if (this.spots.some((o) => o.x === s.x && o.z === s.z)) continue;
        if (this.ctx.collision.isFree(s.x, s.z, 1.15)) this.spots.push(s);
      }
    return this.spots[n] ?? { x: PLOT.x + n * PLOT.step, z: PLOT.z };
  }

  /** The newest grave. */
  get last(): { x: number; z: number } | null {
    return this.buried.at(-1)?.position ?? null;
  }

  bury(name: string): void {
    const { terrain, scene } = this.ctx;
    const { x, z } = this.place(this.buried.length);
    const g = new THREE.Group();
    g.position.set(x, terrain.heightAt(x, z), z);
    g.rotation.y = Math.PI + (Math.random() - 0.5) * 0.16; // towards the lane and the village
    const earth = new THREE.Mesh(mound(), soil);
    earth.position.z = 0.3;
    const b = new MeshBuilder();
    const v = (a: number, c: number, d: number) => new THREE.Vector3(a, c, d);
    b.beam(v(0, -0.25, -0.85), v(0.015, 1.02, -0.87), 0.085, 0.055);
    b.beam(v(-0.31, 0.7, -0.82), v(0.31, 0.72, -0.82), 0.05, 0.13);
    const cross = new THREE.Mesh(b.build(), wood);
    const plate = new THREE.Mesh(
      new THREE.PlaneGeometry(0.52, 0.12),
      new THREE.MeshStandardMaterial({ map: carved(name), roughness: 0.9 }),
    );
    plate.position.set(0, 0.71, -0.785);
    plate.rotation.z = 0.032;
    g.add(earth, cross, plate);
    g.traverse((o) => (o.castShadow = o.receiveShadow = true));
    scene.add(g);
    this.buried.push(g);
  }
}
