/** The recorded sounds: how many takes of each there are, and how they are mixed. */

export interface Sound {
  /** Number of takes; the files are `<name>1.ogg` … (or `<name>.ogg` when 0). */
  takes: number;
  /** Mix level, 1 = as recorded. */
  gain: number;
  /** Each playback is sped up or slowed down by up to this fraction. */
  vary: number;
  /** 0..3; a full mixer drops the least important sounds first. */
  rank: number;
}

const s = (takes: number, gain: number, vary = 0.06, rank = 1): Sound => ({
  takes,
  gain,
  vary,
  rank,
});

/** In the order they are loaded: what is needed first comes first. */
export const BANK = {
  step_grass: s(8, 0.42, 0.04, 1),
  step_dirt: s(8, 0.42, 0.04, 1),
  run_grass: s(8, 0.5, 0.04, 1),
  run_dirt: s(8, 0.5, 0.04, 1),
  bed_wind1: s(0, 1, 0, 3),
  bed_wind2: s(0, 1, 0, 3),
  bed_birds1: s(0, 1, 0, 3),
  bed_birds2: s(0, 1, 0, 3),
  bed_river1: s(0, 1, 0, 3),
  bed_river2: s(0, 1, 0, 3),
  bow_creak: s(3, 0.5, 0.08, 2),
  bow_loose: s(3, 0.85, 0.05, 3),
  arrow_fly: s(3, 0.5, 0.08, 2),
  hit_wood: s(3, 0.9, 0.07, 2),
  hit_flesh: s(3, 1, 0.09, 3),
  hit_ground: s(3, 0.8, 0.09, 2),
  hit_stone: s(3, 0.6, 0.07, 2),
  knife_swish: s(3, 0.75, 0.09, 2),
  knife_hit: s(2, 1, 0.1, 3),
  land: s(2, 0.8, 0.06, 2),
  splash: s(3, 0.8, 0.08, 2),
  step_water: s(4, 0.7, 0.08, 1),
  step_wood: s(5, 0.6, 0.06, 1),
  knock: s(4, 0.6, 0.12, 0),
  body: s(3, 0.9, 0.1, 1),
  hurt: s(4, 0.8, 0.04, 3),
  breath: s(3, 0.9, 0.05, 1),
  bird: s(5, 1, 0.08, 0),
  crow: s(2, 1, 0.06, 0),
  moo: s(5, 1, 0.07, 1),
  rooster: s(4, 1, 0.03, 1),
  sheep: s(5, 1, 0.08, 1),
  lamb: s(4, 1, 0.07, 1),
  pig: s(5, 1, 0.09, 1),
  dog_bark: s(4, 1, 0.05, 1),
  hen: s(4, 1, 0.09, 0),
  duck: s(4, 1, 0.07, 0),
  dog: s(3, 1, 0.05, 0),
  door_creak: s(2, 0.8, 0.08, 1),
  bell: s(0, 1, 0.003, 3),
  bed_crickets1: s(0, 1, 0, 3),
  bed_crickets2: s(0, 1, 0, 3),
  z_groan: s(7, 1, 0.12, 1),
  z_rasp: s(5, 1, 0.12, 1),
  z_chase: s(5, 1, 0.12, 2),
  z_attack: s(4, 1, 0.1, 3),
  z_scream: s(3, 1, 0.08, 3),
  z_hurt: s(4, 0.9, 0.12, 2),
  z_death: s(4, 1, 0.1, 2),
  croak: s(5, 1, 0.08, 2),
  bones: s(4, 0.85, 0.1, 1),
  shriek: s(3, 0.8, 0.05, 3),
  slap: s(5, 0.5, 0.09, 1),
  door_hit: s(5, 1, 0.09, 3),
  wood_crack: s(4, 0.9, 0.12, 2),
  door_break: s(2, 1, 0.05, 3),
  cry_man: s(5, 0.9, 0.04, 3),
  cry_woman: s(4, 0.75, 0.04, 3),
  owl: s(3, 1, 0.04, 0),
  cricket: s(2, 1, 0.05, 0),
} satisfies Record<string, Sound>;

export type SoundName = keyof typeof BANK;
