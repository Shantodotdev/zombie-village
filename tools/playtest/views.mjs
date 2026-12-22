// the same ten pictures each time, to compare before and after: views <tag> [day|night]
import { open, sleep, shot } from "./lib.mjs";
const [tag, when = "day"] = process.argv.slice(2);
const { browser, page, logs } = await open("debug", [1920, 1080]);
try {
  await page.mouse.click(900, 500);
  await sleep(500);
  await page.evaluate((when) => {
    window.g = __game;
    setInterval(() => (g.player.health = 100), 150);
    if (when === "night") g.time.skipTo("night");
    g.time.timeScale = 0.0001;
    for (const o of document.body.children)
      if (o.tagName !== "CANVAS" && !o.querySelector?.("canvas"))
        o.style.opacity = 0;
  }, when);
  const V = [
    [2, 14, 0, -0.15],
    [2, 9, 0.6, -0.9],
    [-14, 6, 1.4, -0.05],
    [16, -12, -0.7, 0],
    [-12, -14, 2.4, -0.1],
    [2, 58, 3.1, -0.25],
    [30, 30, 0.8, -0.3],
    [9, 4, -1.57, -0.35],
    [-3, 22, 2.2, -0.6],
    [22, 10, 1.2, 0.05],
  ];
  for (let i = 0; i < V.length; i++) {
    await page.evaluate(([x, z, a, b]) => {
      g.player.position.x = x;
      g.player.position.z = z;
      __look(a, b);
    }, V[i]);
    await sleep(1500);
    await page.evaluate(([x, z, a, b]) => {
      g.player.position.x = x;
      g.player.position.z = z;
      __look(a, b);
    }, V[i]);
    await sleep(150);
    await shot(page, `lk_${tag}_${when}_${i}`);
  }
  console.log(
    logs
      .filter((l) => /^(error|PAGE)|check|wrong|textures/i.test(l))
      .slice(0, 5)
      .join("\n") || "no errors",
  );
} catch (e) {
  process.exitCode = 1;
  console.log("FAILED", e.message);
} finally {
  await browser.close();
}
