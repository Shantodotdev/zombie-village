// nobody walks through people, cows, beasts or birds
import { open, sleep, shot } from "./lib.mjs";
const { browser, page, logs } = await open();
const ev = (f, ...a) => page.evaluate(f, ...a);
try {
  await page.mouse.click(640, 360);
  await sleep(1200);
  // 1: walk straight at every kind of body for 2.5 s, note the closest approach
  const kinds = await ev(() => {
    const c = {};
    for (const b of window.__game.crowd.bodies)
      c[b.kind] = (c[b.kind] ?? 0) + 1;
    return c;
  });
  console.log("bodies", JSON.stringify(kinds));
  for (const kind of ["person", "cow", "beast", "bird"]) {
    const r = await ev(async (kind) => {
      const g = window.__game,
        P = g.player.position;
      const b = g.crowd.bodies.filter(
        (b) =>
          b.kind === kind &&
          b.firm() > 0 &&
          !(kind === "person" && Math.hypot(b.at.x, b.at.z) > 60),
      )[kind === "person" ? 1 : 0];
      if (!b) return "none";
      const line = (x, z) => {
        const s = Math.sin(b.yaw()),
          c = Math.cos(b.yaw());
        const t = Math.max(
          -b.half,
          Math.min(b.half, (x - b.at.x) * s + (z - b.at.z) * c),
        );
        return (
          Math.hypot(x - b.at.x - s * t, z - b.at.z - c * t) - b.radius - 0.35
        );
      };
      // a free side to come from
      let a = 0;
      for (let i = 0; i < 16; i++) {
        a = i * 0.4;
        if (
          g.collision.isFree(
            b.at.x + Math.sin(a) * 3,
            b.at.z + Math.cos(a) * 3,
            0.5,
          ) &&
          g.collision.isFree(
            b.at.x + Math.sin(a) * 1.5,
            b.at.z + Math.cos(a) * 1.5,
            0.5,
          )
        )
          break;
      }
      P.x = b.at.x + Math.sin(a) * 3;
      P.z = b.at.z + Math.cos(a) * 3;
      const x0 = b.at.x,
        z0 = b.at.z;
      let min = 9;
      window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyW" }));
      document.dispatchEvent(
        new KeyboardEvent("keydown", { code: "KeyW", bubbles: true }),
      );
      const t0 = performance.now();
      while (performance.now() - t0 < 2500) {
        window.__look(Math.atan2(P.x - b.at.x, P.z - b.at.z), -0.2);
        await new Promise(requestAnimationFrame);
        min = Math.min(min, line(P.x, P.z));
      }
      window.dispatchEvent(new KeyboardEvent("keyup", { code: "KeyW" }));
      document.dispatchEvent(
        new KeyboardEvent("keyup", { code: "KeyW", bubbles: true }),
      );
      return `closest gap ${min.toFixed(2)} m (0 = touching), it moved ${Math.hypot(b.at.x - x0, b.at.z - z0).toFixed(2)} m, now ${line(P.x, P.z).toFixed(2)}`;
    }, kind);
    console.log("player ->", kind, r);
    await shot(page, "cr_" + kind);
  }
  // 2: a minute of village life at 6x sampling: deepest overlap of any two bodies
  const life = await ev(async () => {
    const g = window.__game,
      worst = {};
    let frames = 0,
      cost = 0;
    const u = g.crowd.update.bind(g.crowd);
    g.crowd.update = (dt) => {
      const t = performance.now();
      u(dt);
      cost += performance.now() - t;
      frames++;
    };
    const t0 = performance.now();
    while (performance.now() - t0 < 22000) {
      await new Promise((r) => setTimeout(r, 100));
      const L = g.crowd.bodies.filter((b) => b.firm() > 0);
      for (let i = 0; i < L.length; i++)
        for (let j = i + 1; j < L.length; j++) {
          const a = L[i],
            b = L[j];
          if (Math.abs(a.at.x - b.at.x) > 3 || Math.abs(a.at.z - b.at.z) > 3)
            continue;
          let m = 9;
          for (const s of [-1, 0, 1])
            for (const t of [-1, 0, 1])
              m = Math.min(
                m,
                Math.hypot(
                  a.at.x +
                    Math.sin(a.yaw()) * a.half * s -
                    b.at.x -
                    Math.sin(b.yaw()) * b.half * t,
                  a.at.z +
                    Math.cos(a.yaw()) * a.half * s -
                    b.at.z -
                    Math.cos(b.yaw()) * b.half * t,
                ),
              );
          const k = [a.kind, b.kind].sort().join("/"),
            d = a.radius + b.radius - m;
          if (d > 0.02) {
            const w = (worst[k] ??= { deepest: 0, seen: 0 });
            w.deepest = Math.max(w.deepest, +d.toFixed(2));
            w.seen++;
          }
        }
    }
    return { worst, ms: +(cost / frames).toFixed(3) };
  });
  console.log("22 s of village life", JSON.stringify(life));
  console.log(
    logs
      .filter((l) => /^(error|PAGE)/.test(l))
      .slice(0, 5)
      .join("\n") || "no errors",
  );
} finally {
  await browser.close();
}
