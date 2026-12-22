// the dead beat on a home and a door gives way
import { open, sleep, shot } from "./lib.mjs";
const { browser, page, logs } = await open("debug", [1600, 900]);
try {
  await page.mouse.click(640, 360);
  await sleep(1500);
  await page.evaluate(() => {
    const g = window.__game;
    window.__n = [];
    for (const e of ["notice", "villagers-changed"])
      g.events.on(e, (p) =>
        window.__n.push(
          e === "notice"
            ? p.title + ": " + p.text
            : p.list.map((l) => l.state).join(),
        ),
      );
    setInterval(() => (g.player.health = 100), 200);
  });
  await page.keyboard.press("F3");
  await sleep(6000);
  // five walkers near Marta's house, sent at the door
  await page.evaluate(() => {
    const g = window.__game,
      P = g.player.position;
    P.x = 2;
    P.z = 10;
    window.__look(3.1, 0);
  });
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press(i === 3 ? "F8" : "F7");
    await sleep(60);
  }
  await page.evaluate(() => {
    const g = window.__game;
    const d = g.doors.of(1);
    let k = 0;
    for (const z of g.damageables)
      if ("prey" in z) {
        z.root.position.set(
          d.step.x + d.out.x * (6 + k),
          0,
          d.step.z + d.out.z * (6 + k),
        );
        k += 0.8;
        for (let i = 0; i < 60; i++) {
          const t = g.villagers.raidTarget();
          if (t?.door === d) {
            z.hunt(t);
            break;
          }
        }
      }
  });
  for (let i = 0; i < 7; i++) {
    await sleep(5000);
    console.log(
      await page.evaluate(() => {
        const g = window.__game;
        const d = g.doors.of(1);
        return (
          `door ${d.health.toFixed(0)} broken ${d.broken} | marta ${g.villagers.people[1].state} hp ${g.villagers.people[1].health} | ` +
          [...g.damageables]
            .filter((z) => "prey" in z)
            .map(
              (z) =>
                `${z.kind[0]}${z.state}${z.prey ? (z.prey.isDoor ? "D" : "V") : "-"}${z.root.position.distanceTo(d.step).toFixed(1)}`,
            )
            .join(" ")
        );
      }),
    );
    if (i % 2 === 0) {
      await page.evaluate(() => {
        const g = window.__game,
          d = g.doors.of(1),
          P = g.player.position;
        P.x = d.step.x + d.out.x * 9 + 2;
        P.z = d.step.z + d.out.z * 9;
        window.__look(Math.atan2(P.x - d.step.x, P.z - d.step.z), 0.02);
      });
      await sleep(350);
      await shot(page, "raid" + i);
      await page.evaluate(() => {
        const P = window.__game.player.position;
        P.x = 2;
        P.z = 10;
        window.__look(3.1, 0);
      });
    }
  }
  console.log((await page.evaluate(() => window.__n)).join("\n"));
  console.log(
    logs
      .filter((l) => /^(error|PAGE)/.test(l))
      .slice(0, 8)
      .join("\n"),
  );
} finally {
  await browser.close();
}
