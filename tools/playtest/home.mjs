// at the evening bell everybody finds the way home around the animals
import { open, sleep } from "./lib.mjs";
const { browser, page, logs } = await open();
page.on("framenavigated", (f) => console.log("NAVIGATED", f.url()));
page.on("error", (e) => console.log("CRASH", e.message));
browser.on("disconnected", () => console.log("BROWSER GONE"));
const ev = (f, ...a) => page.evaluate(f, ...a);
try {
  await page.mouse.click(640, 360);
  await sleep(1000);
  await ev(() => {
    const g = window.__game;
    setInterval(() => (g.player.health = 100), 200);
    window.__n = [];
    g.events.on(
      "villagers-changed",
      (p) =>
        (window.__last = p.list
          .map((l) => (l.name ?? l.id) + ":" + l.state)
          .join(" ")),
    );
    g.time.phaseTime = g.time.phaseLength - 30;
  });
  // a cow and two sheep stand on the way home of the villagers
  for (let i = 0; i < 6; i++) {
    await sleep(9000);
    console.log(
      i * 9 + 9,
      "s",
      await ev(() => {
        const g = window.__game;
        const p = g.crowd.bodies.filter((b) => b.kind === "person");
        return `${g.time.phase} outside ${p.filter((b) => b.firm() > 0).length} | ${window.__last ?? ""}`;
      }),
    );
  }
  console.log(
    logs
      .filter((l) => /^(error|PAGE)/.test(l))
      .slice(0, 5)
      .join("\n") || "no errors",
  );
} finally {
  await browser.close();
}
