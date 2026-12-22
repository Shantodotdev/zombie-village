// the figures in the fog: figures <0..1 of the night> <prefix> x,z,yawDeg ...
import { open, sleep, shot } from "./lib.mjs";
const [u, pre, ...spots] = process.argv.slice(2);
const { browser, page, logs } = await open("debug", [1280, 720]);
try {
  await page.mouse.click(640, 360);
  await sleep(600);
  await page.keyboard.press("F3");
  await sleep(1500);
  await page.evaluate((u) => {
    const t = __game.time;
    t.phaseTime = t.phaseLength * u;
    __game.camera.visible = true;
    setInterval(() => (__game.player.health = 100), 200);
    __horror.fog(90);
  }, +u);
  await sleep(10500);
  await sleep(2500);
  for (const [i, sp] of spots.entries()) {
    const [x, z, y] = sp.split(",").map(Number);
    await page.evaluate(
      (x, z, y) => {
        const g = __game;
        g.player.position.x = x;
        g.player.position.z = z;
        __look((y * Math.PI) / 180, 0.0);
      },
      x,
      z,
      y,
    );
    await sleep(500);
    const ok = await page.evaluate(() => {
      __horror.shades.clear();
      return __horror.shades.appear(5);
    });
    await sleep(2600);
    const at = await page.evaluate(() =>
      __horror.shades.shades
        .filter((s) => s.root.visible)
        .map((s) => {
          const p = s.root.position.clone();
          const d = p.distanceTo(__game.camera.position);
          p.y += 1;
          p.project(__game.camera);
          return [
            Math.round((p.x + 1) * 640),
            Math.round((1 - p.y) * 360),
            +d.toFixed(0),
            +s.shown.toFixed(2),
            s.vx || s.vz ? "walk" : "stand",
          ];
        }),
    );
    console.log(i, ok, JSON.stringify(at));
    await shot(page, `${pre}${i}`);
  }
  console.log(
    logs
      .filter((l) => /^(error|PAGE)/.test(l))
      .slice(0, 5)
      .join("\n") || "no errors",
  );
} catch (e) {
  process.exitCode = 1;
  console.log("FAILED", e.message);
} finally {
  await browser.close();
}
