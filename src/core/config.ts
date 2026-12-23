/** Game tuning constants. Seconds unless noted. */
export const DAY_LENGTH = 180;
export const DUSK_LENGTH = 20;
export const NIGHT_LENGTH = 720;
export const DAWN_LENGTH = 20;

export const PLAYER = {
  height: 1.7,
  radius: 0.35,
  walkSpeed: 3.2,
  sprintSpeed: 6.0,
  crouchSpeed: 1.6,
  jumpVelocity: 4.6,
  gravity: 9.81,
  maxHealth: 100,
  /** health regen per second after 6 s without damage */
  regen: 2,
};

export const BOW = {
  maxDrawTime: 1.0,
  minSpeed: 18,
  maxSpeed: 62,
  damage: 55,
  headshotMultiplier: 3,
  startArrows: 24,
  maxArrows: 40,
};

export const KNIFE = {
  range: 1.7,
  damage: 26,
  cooldown: 0.75,
  backstabMultiplier: 2.2,
  headMultiplier: 1.6,
};

export const ZOMBIE_KINDS = {
  walker: {
    health: 100,
    speed: 1.1,
    chaseSpeed: 1.5,
    damage: 25,
    attackRange: 1.4,
    attackCooldown: 1.6,
  },
  runner: {
    health: 60,
    speed: 2.0,
    chaseSpeed: 5.2,
    damage: 17,
    attackRange: 1.3,
    attackCooldown: 1.0,
  },
  crawler: {
    health: 70,
    speed: 0.6,
    chaseSpeed: 0.9,
    damage: 32,
    attackRange: 1.1,
    attackCooldown: 1.8,
  },
} as const;
export type ZombieKind = keyof typeof ZOMBIE_KINDS;
