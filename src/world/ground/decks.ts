/**
 * Raised floors over the ground, such as the bridge. While a deck covers a spot, the terrain query
 * (heightAt, waterAt) answers with the deck there, so everything that walks can walk on it.
 */
export interface Slab {
  x: number;
  y: number;
  z: number;
  /** Half sizes: across, up, along. */
  hx: number;
  hy: number;
  hz: number;
  yaw: number;
  pitch: number;
}

export interface Deck {
  /** The same floor as plain boxes, for the 3D physics. */
  slabs: Slab[];
  /** World height of the floor at (x, z), or null beside it. */
  at(x: number, z: number): number | null;
}

export const decks: Deck[] = [];

/** Headroom: whoever's feet are further below the floor than this is under it, not on it. */
const UNDER = 0.9;

/** Height of the deck at (x, z). With `y`, the height of the feet, only if they are not below it. */
export function deckAt(x: number, z: number, y = Infinity): number | null {
  for (const d of decks) {
    const h = d.at(x, z);
    if (h !== null) return y >= h - UNDER ? h : null;
  }
  return null;
}
