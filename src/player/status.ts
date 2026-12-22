/**
 * Shared, mutable runtime state between the player, weapons and HUD modules.
 * Plain objects (no per-frame allocation); other systems may read it freely.
 */
export const playerStatus = {
  stamina: 100,
  maxStamina: 100,
  sprinting: false,
  crouching: false,
  grounded: true,
  wading: false,
  /** Horizontal speed in m/s. */
  speed: 0,
  /** Radians; advances with each footstep (PI per step). */
  bobPhase: 0,
  /** 0..1, how strongly the head bob is currently applied. */
  bobAmp: 0,
  /** Smoothed mouse deltas in px/frame, used for weapon sway. */
  lookDX: 0,
  lookDY: 0,
  /** Mouse sensitivity multiplier (1 = default). Persisted in localStorage. */
  sensitivity: 1,
  /** World y of the player's feet. */
  feetY: 0,
  /**
   * 0..1 how loud the player currently is (sprint 1, walk ~0.5, crouch ~0.15, still 0).
   * Zombies may read this for hearing; decays smoothly.
   */
  noise: 0,
};

/**
 * Angular speed given to the view by a blow (rad/s); the player's camera springs back from it.
 * Positive pitch looks up, positive yaw left, positive roll tips the view to the left.
 */
export const cameraKick = { pitch: 0, yaw: 0, roll: 0 };

export function kickCamera(pitch: number, yaw: number, roll: number): void {
  cameraKick.pitch += pitch;
  cameraKick.yaw += yaw;
  cameraKick.roll += roll;
}

export const weaponStatus = {
  weapon: "bow" as "bow" | "knife",
  /** Bow draw progress 0..1. */
  drawT: 0,
  drawing: false,
  zoomed: false,
  /** Interaction hint shown by the HUD ("" = none). */
  hint: "",
};

try {
  const s = parseFloat(localStorage.getItem("vod.sens") ?? "");
  if (isFinite(s) && s > 0.1 && s < 5) playerStatus.sensitivity = s;
} catch {
  /* storage unavailable */
}

export function setSensitivity(v: number): void {
  playerStatus.sensitivity = v;
  try {
    localStorage.setItem("vod.sens", String(v));
  } catch {
    /* ignore */
  }
}
