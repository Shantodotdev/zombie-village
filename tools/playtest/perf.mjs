// uncapped frame rate at night with 0, 15 and 35 zombies
import { faults, open, shot, sleep } from "./lib.mjs";
// two browsers at once spoil the number: run it alone, on a computer with nothing else to do
const { browser, page, logs } = await open(
  "debug",
  [1600, 900],
  ["--disable-frame-rate-limit", "--disable-gpu-vsync"],
);
try {
  await page.mouse.click(800, 450);
  await sleep(800);
  await page.keyboard.press("F3");
  await sleep(1500);
  await page.evaluate(() => {
    const p = window.__game.player.position;
    p.x = 2;
    p.z = 10;
    setInterval(() => (window.__game.player.health = 100), 200);
  });
  let have = 0;
  for (const want of [0, 15, 35]) {
    for (; have < want; have++) {
      await page.keyboard.press(["F7", "F8", "F9"][have % 3]);
      await sleep(25);
    }
    await sleep(2500);
    const cdp = await page.createCDPSession();
    await cdp.send("Profiler.enable");
    await cdp.send("Profiler.start");
    const r = await page.evaluate(
      () =>
        new Promise((q) => {
          const t = [];
          let l = performance.now(),
            n = l;
          const f = () => {
            const x = performance.now();
            t.push(x - l);
            l = x;
            x - n < 5000 ? requestAnimationFrame(f) : q(t);
          };
          requestAnimationFrame(f);
        }),
    );
    const { profile } = await cdp.send("Profiler.stop");
    const self = new Map(),
      dts = profile.timeDeltas,
      id = new Map(profile.nodes.map((n) => [n.id, n]));
    let tot = 0;
    profile.samples.forEach((sid, i) => {
      const n = id.get(sid).callFrame;
      const k =
        n.functionName +
        " " +
        n.url.split("/").pop().split("?")[0] +
        ":" +
        n.lineNumber;
      self.set(k, (self.get(k) ?? 0) + dts[i]);
      tot += dts[i];
    });
    console.log(
      [...self]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 18)
        .map(([k, v]) => ((v / tot) * 100).toFixed(1).padStart(5) + "% " + k)
        .join("\n"),
    );
    r.sort((a, b) => a - b);
    const at = (k) => r[Math.floor(r.length * k)].toFixed(1);
    const z = await page.evaluate(() => [
      window.__game.damageables.size,
      window.__game.renderer.info.render.triangles,
      window.__game.renderer.info.render.calls,
      window.__game.renderer.getPixelRatio(),
    ]);
    console.log(
      `want ${want}: fps ${(1000 / (r.reduce((a, b) => a + b) / r.length)).toFixed(0)}  median ${at(0.5)}ms p99 ${at(0.99)}ms max ${at(0.9999)}ms  zombies ${z[0]} tris ${(z[1] / 1e6).toFixed(2)}M calls ${z[2]} pr ${z[3]}`,
    );
  }
  // ten die at once: ragdolls on top of the crowd
  const r2 = await page.evaluate(
    () =>
      new Promise((q) => {
        const g = window.__game,
          P = g.player.position,
          V = P.constructor;
        const zs = [...g.damageables]
          .filter((d) => d.kind && "prey" in d)
          .sort(
            (a, b) =>
              a.root.position.distanceTo(P) - b.root.position.distanceTo(P),
          )
          .slice(0, 10);
        zs.forEach((z) =>
          z.takeHit(
            500,
            z.root.position.clone().add(new V(0, 1.2, 0)),
            new V(0, 0, -1),
            false,
          ),
        );
        const t = [];
        let l = performance.now(),
          n = l;
        const f = () => {
          const x = performance.now();
          t.push(x - l);
          l = x;
          x - n < 2000 ? requestAnimationFrame(f) : q(t);
        };
        requestAnimationFrame(f);
      }),
  );
  r2.sort((a, b) => a - b);
  console.log(
    `10 ragdolls: fps ${(1000 / (r2.reduce((a, b) => a + b) / r2.length)).toFixed(0)} p99 ${r2[Math.floor(r2.length * 0.99)].toFixed(1)}ms`,
  );
  await shot(page, "perf");
  console.log("errors", faults(logs).length, faults(logs).slice(0, 4));
} finally {
  await browser.close();
}
