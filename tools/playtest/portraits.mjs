// portraits of all villagers where they work
import { open, sleep, shot } from "./lib.mjs";
const { browser, page, logs } = await open("debug", [900, 900]);
try {
  await page.mouse.click(450, 450);
  await sleep(1500);
  await page.evaluate(() => {
    const s = document.createElement("style");
    s.textContent = "body > :not(canvas){opacity:0!important}";
    document.head.append(s);
    window.__game.camera.children.forEach((c) => {
      if (!c.isLight) c.visible = false;
    });
  });
  for (const id of ["tomas", "marta", "osric", "elsa", "bram", "wren"]) {
    const put = (once) =>
      page.evaluate(
        (id, once) => {
          const g = window.__game,
            v = g.villagers.people.find((v) => v.who.id === id),
            p = v.position,
            P = g.player.position;
          if (once) {
            const y = v.root.rotation.y;
            P.x = p.x + Math.sin(y + 0.4) * 1.9;
            P.z = p.z + Math.cos(y + 0.4) * 1.9;
          }
          window.__look(Math.atan2(P.x - p.x, P.z - p.z), -0.3);
        },
        id,
        once,
      );
    await put(true);
    await sleep(900);
    await put(false);
    await sleep(150);
    await shot(page, "folk_" + id);
  }
  console.log(
    logs
      .filter((l) => /^(error|PAGE|warn)/.test(l))
      .slice(0, 6)
      .join("\n"),
  );
} finally {
  await browser.close();
}
