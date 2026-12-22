/**
 * Raised floors over the ground, such as the bridge. While a deck covers a spot, the terrain query
 * (heightAt, waterAt) answers with the deck there, so everything that walks can walk on it.
 */
export interface Deck {
  /** World height of the floor at (x, z), or null beside it. */
  at(x: number, z: number): number | null;
}

export const decks: Deck[] = [];

export function deckAt(x: number, z: number): number | null {
  for (const d of decks) {
    const y = d.at(x, z);
    if (y !== null) return y;
  }
  return null;
}
