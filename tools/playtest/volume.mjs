// the volume slider, mute and M, and that they are remembered
import { launch, shot, sleep, URL_GAME } from "./lib.mjs";
const { browser, page } = await launch();
const st = () =>
  page.evaluate(async () => {
    const v = await import("/src/features/audio/volume.ts");
    return JSON.stringify([
      v.volume,
      +v.volumeGain().toFixed(2),
      document.getElementById("vod-volval").textContent,
      document.querySelector("#vod-mute b").textContent,
      localStorage.getItem("vod.volume"),
      !!document.pointerLockElement,
    ]);
  });
const load = async () => {
  await page.goto(URL_GAME, { waitUntil: "load" });
  await page.waitForSelector("#vod-start.show", { timeout: 80000 });
  await sleep(900);
};
try {
  await load();
  await page.evaluate(() => localStorage.removeItem("vod.volume"));
  await load();
  await page.click('#vod-start [data-act="settings"]');
  await sleep(500);
  console.log("fresh", await st());
  await shot(page, "vol0");
  const b = await (await page.$("#vod-vol")).boundingBox();
  await page.mouse.click(b.x + b.width * 0.4, b.y + b.height * 0.85);
  await sleep(300);
  console.log("slider at 40%", await st());
  await shot(page, "vol1");
  await page.click("#vod-mute");
  await sleep(200);
  console.log("mute clicked", await st());
  await shot(page, "vol2");
  await page.click("#vod-mute");
  await sleep(200);
  console.log("again", await st());
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await sleep(200);
  console.log("arrow left", await st());
  await page.keyboard.press("m");
  await sleep(200);
  console.log("M", await st());
  await load();
  console.log("after reload", await st());
  await page.click('#vod-start [data-act="play"]');
  await sleep(2500);
  await page.keyboard.press("m");
  await sleep(900);
  console.log("M in the game", await st());
  await shot(page, "vol3");
} catch (e) {
  process.exitCode = 1;
  console.log("FAILED", e.message);
} finally {
  await browser.close();
}
