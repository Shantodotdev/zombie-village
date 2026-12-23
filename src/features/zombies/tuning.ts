/** All zombie tuning knobs in one place (gameplay numbers live in core/config.ts ZOMBIE_KINDS). */
export const TUNE = {
  /** Player visibility. */
  sightRange: 26, // m, standing, at night
  sightCrouchMul: 0.55,
  sightConeCos: 0.25, // cos of half view angle (~75 deg)
  closeSenseRange: 3.5, // anything closer than this is always noticed
  noiseBase: 3, // m of hearing when standing still
  noiseScale: 24, // + noise(0..1) * this
  arrowShotNoise: 30, // m, after the player looses an arrow
  loseRange: 80, // aggro dropped beyond this
  loseTime: 12, // s without seeing the player (and far) before giving up
  alertRadius: 20, // a spotting zombie's scream alerts neighbours within this
  alertChance: 0.6,
  screamChance: { walker: 0.6, runner: 0.35, crawler: 0.2 } as Record<
    string,
    number
  >,

  /** Waves (night n, wave w, both 0-based for w and 1-based for n). */
  waveFirstDelay: 6,
  waveIntervalBase: 82,
  waveIntervalPerNight: 3, // shorter each night
  waveIntervalMin: 55,
  waveCountBase: 3,
  waveCountPerNight: 2,
  waveCountPerWave: 1.3,
  waveCountMax: 30,
  runnerFromWave: 1, // 0-based wave index (= "wave 2")
  groupSize: 6,
  spawnMinPlayerDist: 55,

  /** Part of each wave that heads for a home instead of roaming: first wave, per wave, at most. */
  raidShare: { base: 0.35, perWave: 0.04, max: 0.6 },
  /** Villagers out in the open are seen from here (m); lit homes are noticed within `homeRange`. */
  villagerRange: 24,
  homeRange: 11,
  homeChance: 0.004, // per think
  /** A zombie busy with a villager or a door turns on the player inside this distance (m). */
  preyDropRange: 7,
  /** The same while it runs after a villager: it sees little else. */
  runawayDropRange: 3,
  /**
   * The bent ones: they scuttle, stop dead, and scuttle on. Speed of a dash and while they look
   * for someone (m/s), seconds of dashing and of lying in wait, and from how far they leap (m).
   */
  bent: {
    dash: 4.7,
    roam: 1.3,
    go: [0.5, 1.4],
    still: [0.25, 1],
    leap: 2.8,
    gap: 1.3, // how close it stays, so that one looks it in the face
    accel: 15,
    turn: 9,
    bridge: 0.4, // share of those that walk bent over backwards
  },
  /** Eating: how many at one body, for how long (s), how often a mouthful (s). */
  feast: { most: 4, time: [11, 20], bite: [0.9, 2.1], range: 7 },
  /** Speed of even the slow ones after a villager who runs (m/s). */
  frenzy: 2.75,
  raidPace: 2.4, // m/s at most while still far from the home

  /** A cut lighter than this does not stop a blow that is already coming. */
  cutStops: 40,

  /** On fire: seconds, health lost per second, chance per second to pass it on by touch. */
  fire: { time: 5, damage: 17, spread: 0.35, reach: 0.95 },

  /** Chances that a blow takes something off (0..1). */
  gore: {
    head: 0.8, // deadly hits to the head
    chestHead: 0.3, // deadly arrows high in the chest
    limbDead: 0.9, // deadly arrows to a limb
    limb: 0.5, // arrows to a limb of one that lives on
    minBlow: 36, // from arrows drawn less than half nothing comes off
    bladeHead: 0.45, // deadly cuts
    bladeArm: 0.22, // other cuts
  },
  /** By the end of a night the dead are this much faster, and come this much sooner. */
  lateHaste: 0.18,
  lateWaves: 0.2,
  /** Dawn: zombies burn at a random moment within this window (s after dawn starts). */
  dawnBurnMin: 1.5,
  dawnBurnMax: 13.5,
  burnDuration: 4.8,
  /** The last of that time, or of its health, is spent on its knees (s). */
  burnKneel: 1.5,
  /** A fire goes on for so long on a body that has fallen (s): at least, and up to this much more. */
  burnDown: [6, 4],
  /** Running mad with pain (m/s). */
  burnRun: 2.7,

  /** Level of detail (distances from camera in m, then the update interval in frames). */
  lod: [
    [32, 1],
    [55, 2],
    [95, 3],
    [1e9, 4],
  ] as [number, number][],
  shadowDist: 30,

  /** Reference speed each locomotion clip was authored for (timeScale = speed / ref). */
  clipRef: { walk: 1.25, run: 4.2, crawl: 0.8 },
  /** Per-kind attack timing: clip timescale, hit fraction of the clip. */
  attack: {
    walker: { ts: 0.8, hit: 0.55 },
    runner: { ts: 1.1, hit: 0.5 },
    crawler: { ts: 0.9, hit: 0.55 },
  } as Record<string, { ts: number; hit: number }>,
  turnRate: { walker: 3.2, runner: 7, crawler: 4 } as Record<string, number>,
  accel: { walker: 5, runner: 10, crawler: 5 } as Record<string, number>,
  bodyRadius: 0.33,
  /** How far below the surface the feet hang in deep water (m), upright and on all fours. */
  sink: { tall: 1.02, low: 0.36 },
  /** Share of the river's speed that takes hold of one who is up to the chest in it. */
  swept: 0.5,
  /** Closest a zombie's centre may get to the player (m). */
  playerGap: 1.05,
  playerGapCrawler: 0.92, // must stay below the crawler's attack range (1.1)

  /** Flow field towards the player. */
  navRadius: 0.4, // clearance used to mark grid cells
  navRefresh: 0.5, // min s between rebuilds
  navSlice: 5000, // cells expanded per frame
  navHugCost: 5, // extra step cost beside obstacles (straight step = 10)
  navLookAhead: 8, // cells traced ahead for a smooth heading
  laneWidth: 1.0, // max sideways offset so a group fans out (m)
};

/** Give of the upper body when hit: how much each bone takes. */
export const FLINCH: [string, number][] = [
  ["spine_01", 0.35],
  ["spine_02", 0.45],
  ["neck_01", 0.5],
];
