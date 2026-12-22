import type { GameContext } from "./types";

/** The overlay and keys of `?debug`. F7 to F9 (more zombies) belong to the zombies. */
export function installDebug(ctx: GameContext) {
  const el = document.createElement("div");
  el.style.cssText =
    "position:fixed;left:8px;top:8px;font:12px monospace;color:#fff;background:#0008;padding:4px 6px;z-index:99;pointer-events:none;white-space:pre";
  document.body.appendChild(el);
  let frames = 0;
  let last = performance.now();
  const tick = () => {
    frames++;
    const now = performance.now();
    if (now - last > 500) {
      const info = ctx.renderer.info;
      const t = ctx.time;
      el.textContent =
        `${Math.round((frames * 1000) / (now - last))} fps  calls ${info.render.calls}  tris ${(info.render.triangles / 1e6).toFixed(2)}M\n` +
        (t
          ? `${t.phase} ${t.phaseTime.toFixed(0)}/${t.phaseLength}s night ${t.nightFactor.toFixed(2)} x${t.timeScale}`
          : "");
      frames = 0;
      last = now;
    }
    requestAnimationFrame(tick);
  };
  tick();
  addEventListener("keydown", (e) => {
    const t = ctx.time;
    if (!t) return;
    if (e.code === "F1") t.skipTo("day");
    if (e.code === "F2") t.skipTo("dusk");
    if (e.code === "F3") t.skipTo("night");
    if (e.code === "F4") t.skipTo("dawn");
    if (e.code === "F6") t.timeScale = t.timeScale === 1 ? 10 : 1;
  });
}
