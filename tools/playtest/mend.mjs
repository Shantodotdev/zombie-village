// a beaten door is mended with E
import { open, sleep, shot } from "./lib.mjs";
const { browser, page, logs } = await open("debug", [1280, 720]);
const h = () =>
  page.evaluate(() => {
    const d = window.__game.doors.of(1);
    return d.health.toFixed(0) + (d.broken ? " broken" : "");
  });
try {
  await page.mouse.click(640, 360);
  await sleep(1200);
  await page.keyboard.press("F3");
  await sleep(5500);
  await page.evaluate(() => {
    const g = window.__game,
      d = g.doors.of(1),
      P = g.player.position;
    while (!d.hit(60));
    P.x = d.step.x + d.out.x * 0.5;
    P.z = d.step.z + d.out.z * 0.5;
    window.__look(Math.atan2(d.out.x, d.out.z), -0.1);
  });
  await sleep(600);
  await shot(page, "mend1");
  console.log(await h());
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press("KeyE");
    await sleep(1100);
    console.log(await h());
  }
  await shot(page, "mend2");
  console.log(
    logs
      .filter((l) => /^(error|PAGE)/.test(l))
      .slice(0, 5)
      .join("\n"),
  );
} finally {
  await browser.close();
}
