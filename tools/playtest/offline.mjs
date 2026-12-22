// the server goes away by day: at night the villagers' figures, roofs and crosses still show
import { open, sleep, shot } from "./lib.mjs";
const { browser, page } = await open("debug", [1280, 720]);
try {
  await page.mouse.click(640, 360);
  await sleep(4000);
  const lost = new Set();
  page.on("requestfailed", (r) => lost.add(new URL(r.url()).pathname));
  await page.setOfflineMode(true);
  await page.evaluate(() => {
    const g = __game;
    setInterval(() => (g.player.health = 100), 150);
    g.time.skipTo("night");
  });
  await sleep(3000);
  await page.evaluate(() => {
    const states = [
      "attacked",
      "dead",
      "straggler",
      "home",
      "home",
      "attacked",
    ];
    const list = __game.villagers.people.map((v, i) => ({
      name: v.who.name,
      job: v.who.job,
      state: states[i] ?? "home",
    }));
    setInterval(() => __game.events.emit("villagers-changed", { list }), 50);
  });
  await sleep(1500);
  await shot(page, "offline");
  const pictures = [...lost].filter((u) => u.startsWith("/assets/ui/"));
  console.log("pictures that did not come:", pictures.join(" ") || "none");
  if (pictures.length) process.exitCode = 1;
} finally {
  await browser.close();
}
