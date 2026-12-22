/** How loud the player wants the game: 0..1, and muted or not. Kept between visits. */
export const volume = { level: 1, muted: false };

const KEY = "vod.volume";
try {
  const [l, m] = (localStorage.getItem(KEY) ?? "").split(",");
  const v = parseFloat(l!);
  if (v >= 0 && v <= 1) volume.level = v;
  volume.muted = m === "off";
} catch {
  /* storage unavailable */
}

export function keepVolume(): void {
  try {
    const { level, muted } = volume;
    localStorage.setItem(KEY, `${level.toFixed(2)},${muted ? "off" : "on"}`);
  } catch {
    /* ignore */
  }
}

/** What the sound is multiplied by. The ear hears in steps, so half way is a good deal softer. */
export const volumeGain = (): number =>
  volume.muted ? 0 : Math.pow(volume.level, 1.8);
