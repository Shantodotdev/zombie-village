// node moonv.mjs prefix u '{"name":[x,z,yaw,pitch,(u)],...}'   (u = place in the night 0..1)
import { open, sleep, shot } from "./lib.mjs";
const pre = process.argv[2],
  u0 = +process.argv[3],
  views = JSON.parse(process.argv[4]);
const { browser, page, logs } = await open(
  "debug",
  (process.argv[5] ?? "1280x720").split("x").map(Number),
);
try {
  await page.mouse.click(640, 360);
  await sleep(600);
  await page.evaluate((u) => {
    const t = window.__game.time;
    t.skipTo("night");
    t.phaseTime = u * t.phaseLength;
    t.timeScale = 0;
  }, u0);
  await sleep(3500);
  for (const [n, a] of Object.entries(views)) {
    const info = await page.evaluate(
      (x, z, y, p, u, aim) => {
        const g = window.__game,
          t = g.time;
        t.timeScale = 0;
        if (t.phase !== "night") t.skipTo("night");
        t.phaseTime = u * t.phaseLength;
        g.player.position.x = x;
        g.player.position.z = z;
        g.camera.visible = false;
        g.player.health = 100;
        return new Promise((r) =>
          setTimeout(() => {
            const m = t.moonDir;
            let yaw = y,
              pit = p;
            if (aim) {
              yaw = Math.atan2(-m.x, -m.z) + (typeof y === "number" ? y : 0);
              pit = Math.asin(m.y) + p;
            }
            window.__look(yaw, pit);
            r(
              [
                yaw.toFixed(2),
                pit.toFixed(2),
                "moon el",
                (Math.asin(m.y) * 57.3).toFixed(1),
                "yaw",
                Math.atan2(-m.x, -m.z).toFixed(2),
              ].join(" "),
            );
          }, 120),
        );
      },
      a[0],
      a[1],
      a[2],
      a[3],
      a[4] ?? u0,
      a[5] ?? 0,
    );
    await sleep(1300);
    await shot(page, pre + "_" + n);
    console.log(n, info);
  }
  await page.evaluate(() => {
    for (const e of document.querySelectorAll("body > div"))
      e.style.visibility = "hidden";
  });
  console.log(
    logs
      .filter((l) => /^(error|PAGE)|THREE.WebGLProgram|warn.*env/.test(l))
      .slice(0, 5)
      .join("\n"),
  );
} finally {
  await browser.close();
}
