import { open, sleep, shot } from "./lib.mjs";
const pre = process.argv[2];
const views = JSON.parse(process.argv[3]);
const key = process.argv[4];
const { browser, page, logs } = await open("debug", [1600, 900]);
try {
  await page.mouse.click(640, 360);
  await sleep(900);
  if (key) {
    await page.keyboard.press(key);
    await sleep(5000);
  }
  for (const [n, a] of Object.entries(views)) {
    await page.evaluate(
      (x, z, y, p) => {
        const g = window.__game;
        g.player.position.x = x;
        g.player.position.z = z;
        g.camera.visible = false;
        g.player.health = 100;
        window.__look(y, p);
      },
      ...a,
    );
    await sleep(1300);
    await shot(page, pre + "_" + n);
  }
  console.log(
    logs
      .filter((l) => /^(error|PAGE)/.test(l))
      .slice(0, 5)
      .join("\n"),
  );
} finally {
  await browser.close();
}
