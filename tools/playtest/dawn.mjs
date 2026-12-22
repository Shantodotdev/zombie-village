// the villagers come out at dawn and doors are mended
import { open, sleep } from "./lib.mjs";
const { browser, page, logs } = await open("debug", [960, 540]);
const st = (t) =>
  page
    .evaluate(() => {
      const g = window.__game;
      return (
        `${g.time.phase} ${g.time.phaseTime.toFixed(0)} n${g.time.nightNumber} | ` +
        g.villagers.people.map((v) => `${v.who.id}:${v.state}`).join(" ")
      );
    })
    .then((s) => console.log(t, s));
const end = (d) =>
  page.evaluate((d) => {
    const t = window.__game.time;
    t.phaseTime = t.phaseLength - d;
  }, d);
try {
  await page.mouse.click(480, 270);
  await sleep(1500);
  await page.keyboard.press("F3");
  await sleep(9000);
  await st("night");
  await page.evaluate(() => {
    const g = window.__game,
      [, , , d] = g.villagers.people;
    for (const v of g.villagers.people) if (v.state === "wait") v.follow();
    while (!g.doors.of(d.who.home).hit(60));
  });
  await end(0.2);
  await sleep(1200);
  await end(3);
  await sleep(200);
  // someone still running and someone in a doorway at first light
  await page.evaluate(() => {
    const p = window.__game.villagers.people;
    p[2].goOut();
  });
  await sleep(1700);
  await page.evaluate(() => {
    const p = window.__game.villagers.people;
    p[2].goHome(true);
  });
  await st("dawn");
  await sleep(4000);
  await st("day2 +2");
  await sleep(16000);
  await st("day2 +18");
  await end(23.5);
  await sleep(15000);
  await st("bell+15");
  await end(0.2);
  await sleep(500);
  await end(0.2);
  await sleep(2500);
  await st("night2");
  // every home lost: nobody may freeze in "flee"
  await page.evaluate(() => {
    const g = window.__game;
    for (const d of g.doors.list) while (!d.broken && !d.hit(60));
  });
  await sleep(6000);
  await st("all broken");
  console.log(
    logs
      .filter((l) => /^(error|PAGE)/.test(l))
      .slice(0, 5)
      .join("\n"),
  );
} finally {
  await browser.close();
}
