import type { GameContext } from "../../core/types";

/** What birds run from: a player in a hurry, the dead, and the feet of cows. */
export class Dangers {
  /** The danger `look` found. */
  x = 0;
  z = 0;
  private zx: number[] = [];
  private zz: number[] = [];
  private n = 0;
  private px = 0;
  private pz = 0;
  private speed = 0;
  private seen = false;
  private wait = 0;

  constructor(private ctx: GameContext) {}

  /** Once a frame, before the birds think. */
  update(dt: number): void {
    const q = this.ctx.player?.position;
    if (q && dt > 0) {
      const v = Math.hypot(q.x - this.px, q.z - this.pz) / dt;
      const k = Math.min(1, dt * 8);
      this.speed += ((this.seen && v < 12 ? v : 0) - this.speed) * k;
      this.px = q.x;
      this.pz = q.z;
      this.seen = true;
    }
    if ((this.wait -= dt) > 0) return;
    this.wait = 0.2;
    this.n = 0;
    for (const d of this.ctx.damageables) {
      if (!d.alive || !("prey" in d)) continue;
      this.zx[this.n] = d.root.position.x;
      this.zz[this.n++] = d.root.position.z;
    }
  }

  private best = 0;
  private test(x: number, z: number, dx: number, dz: number, r: number): void {
    const d = (dx - x) * (dx - x) + (dz - z) * (dz - z);
    if (d >= r * r || d >= this.best) return;
    this.best = d;
    this.x = dx;
    this.z = dz;
  }

  /** The nearest thing to run from; `nerve` below 1 lets it come closer. */
  look(x: number, z: number, nerve = 1, shy = 1): boolean {
    this.best = Infinity;
    for (let i = 0; i < this.n; i++)
      this.test(x, z, this.zx[i]!, this.zz[i]!, 5.5 * nerve * shy);
    if (this.speed > 3) this.test(x, z, this.px, this.pz, 4.2 * nerve * shy);
    const herd = this.ctx.herd;
    if (herd)
      for (const c of herd)
        this.test(x, z, c.position.x, c.position.z, 1.5 * nerve);
    return this.best < Infinity;
  }
}
