/** Collision groups: membership in the high 16 bits, filter in the low 16. */
const G = {
  world: 1,
  prop: 2,
  limb: 4,
  torso: 8,
  arrow: 16,
  ground: 32,
  wreck: 64,
};
const groups = (member: number, filter: number) =>
  ((member << 16) | filter) >>> 0;

export const GROUP = {
  world: groups(G.world, 0xffff),
  /** The earth: also carries what must not mind the houses. */
  ground: groups(G.world | G.ground, 0xffff),
  /** Pieces of a door: they fly into the house, whose walls are solid to all others. */
  wreck: groups(G.wreck, G.ground | G.wreck),
  prop: groups(G.prop, G.world | G.prop | G.limb | G.torso | G.arrow),
  limb: groups(G.limb, G.world | G.prop),
  /** Bodies pile up on each other by their trunks. */
  torso: groups(G.torso, G.world | G.prop | G.torso),
  arrow: groups(G.arrow, G.world | G.prop),
  /** Ray filter: movable props only. */
  propRay: groups(0xffff, G.prop),
};
