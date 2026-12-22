// lighting arrows at the fire and burning the dead, in pictures
import { open, sleep, shot } from "./lib.mjs";
const { browser, page, logs } = await open("debug", [1600, 900]);
try {
  await page.mouse.click(640, 360);
  await sleep(1200);
  await page.keyboard.press("F3");
  await sleep(5500);
  await page.evaluate(() => {
    const g = window.__game,
      P = g.player.position;
    P.x = 0;
    P.z = 1.4;
    g.player.health = 100;
    setInterval(() => (g.player.health = 100), 200);
    window.__look(0, -0.15);
  });
  await sleep(700);
  await shot(page, "fire_hint");
  await page.keyboard.press("KeyE");
  await sleep(700);
  await page.evaluate(() => {
    const P = window.__game.player.position;
    P.x = 1;
    P.z = 22;
    window.__look(3.14, 0.02);
  });
  await sleep(500);
  await shot(page, "fire_nock");
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press("F7");
    await sleep(50);
  }
  await sleep(1500);
  await page.evaluate(() => {
    const g = window.__game,
      P = g.player.position;
    const z = [...g.damageables]
      .filter((z) => "prey" in z)
      .sort(
        (a, b) => a.root.position.distanceTo(P) - b.root.position.distanceTo(P),
      )[0];
    const d = z.root.position;
    window.__z = z;
    window.__look(Math.atan2(P.x - d.x, P.z - d.z), 0.0);
  });
  await page.mouse.down({ button: "right" });
  await sleep(1050);
  await page.evaluate(() => {
    const g = window.__game,
      P = g.player.position,
      d = window.__z.root.position;
    window.__look(Math.atan2(P.x - d.x, P.z - d.z), -0.02);
  });
  await sleep(60);
  await page.mouse.down();
  await page.mouse.up();
  await page.mouse.up({ button: "right" });
  await sleep(260);
  await shot(page, "fire_hit");
  await sleep(1100);
  await shot(page, "fire_burn");
  console.log(
    await page.evaluate(
      () =>
        `hp ${window.__z.health.toFixed(0)} alive ${window.__z.alive} fire ${window.__z.fireT?.toFixed(1)}`,
    ),
  );
  await sleep(3500);
  await shot(page, "fire_end");
  console.log(
    await page.evaluate(
      () => `hp ${window.__z.health.toFixed(0)} alive ${window.__z.alive}`,
    ),
  );
  console.log(
    logs
      .filter((l) => /^(error|PAGE)/.test(l))
      .slice(0, 8)
      .join("\n"),
  );
} finally {
  await browser.close();
}
