/**
 * Lowers the resolution of the 3D scene in small, unnoticeable steps when the graphics card cannot
 * keep up, and raises it again once there is room. Nothing is reallocated, so a step costs nothing.
 * When the time goes into the game's own work instead, fewer pixels would not help: left alone.
 * A level that proved too slow after a step up is not tried again, so it cannot oscillate.
 */
export function createQualityGuard(apply: (scale: number) => void) {
  const FLOOR = 0.8;
  const STEP = 0.05;
  let scale = 1;
  let ceiling = 1;
  let steppedUp = false;
  let time = 0;
  let busy = 0;
  let frames = 0;
  let slow = 0;
  let fast = 0;
  let settle = 3;

  const set = (next: number) => {
    scale = Math.min(ceiling, Math.max(FLOOR, next));
    slow = fast = 0;
    settle = 1;
    apply(scale);
    console.info(`[quality] resolution ${Math.round(scale * 100)}%`);
  };
  const reset = () => {
    time = frames = busy = slow = fast = 0;
    settle = Math.max(settle, 1);
  };

  return {
    reset,
    /** `dt`: seconds since the last frame; `work`: seconds of it spent in scripts. */
    frame(dt: number, work: number) {
      // a long stall (tab switch, debugger, window drag) says nothing about speed
      if (dt > 0.5) return reset();
      time += dt;
      busy += work;
      frames++;
      if (time < 1) return;
      const fps = frames / time;
      const cpuBound = busy / time > 0.7;
      const span = time;
      time = frames = busy = 0;
      if (settle > 0) {
        settle -= span;
        return;
      }
      slow = fps < 50 && !cpuBound ? slow + span : 0;
      fast = fps > 57 ? fast + span : 0;
      if (slow >= 3 && scale > FLOOR + 1e-3) {
        if (steppedUp) ceiling = Math.max(FLOOR, scale - STEP);
        steppedUp = false;
        set(scale - STEP);
      } else if (fast >= 15 && scale < ceiling - 1e-3) {
        steppedUp = true;
        set(scale + STEP);
      }
    },
  };
}
