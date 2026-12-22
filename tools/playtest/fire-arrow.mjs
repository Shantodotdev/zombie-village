// an arrow lit at the fire sets the dead alight
import { open, sleep, shot } from "./lib.mjs";
const { browser, page, logs } = await open("debug", [1280, 720]);
const ev = (f, ...a) => page.evaluate(f, ...a);
try {
  await page.mouse.click(640, 360);
  await sleep(700);
  await ev(() => {
    window.g = __game;
    window.hp = [];
    g.time.skipTo("night");
    for (const o of g.villagers.people) {
      o.door = o.own;
      o.goInside();
      o.strays = false;
      o.duty = null;
    }
  });
  await ev(async () => {
    const m = await import("/src/features/village/bonfire.ts");
    const P = g.player.position;
    P.x = m.FIRE.x;
    P.z = m.FIRE.z + 2;
    return m.FIRE;
  });
  await sleep(1500);
  await page.keyboard.press("e");
  await sleep(400);
  await ev(() => {
    const P = g.player.position;
    P.x = 1.5;
    P.z = 11;
  });
  for (const key of ["F7", "F9"]) {
    await page.keyboard.press(key);
    await sleep(150);
    await ev(() => {
      const P = g.player.position;
      window.z = [...g.damageables].filter((z) => "prey" in z && z.alive).pop();
      z.health = 400;
      z.root.position.set(P.x + 0.5, 0, P.z - 7);
      const c = g.camera.position,
        p = z.root.position;
      const h = z.kind === "crawler" ? 0.4 : 1.1;
      __look(Math.atan2(c.x - p.x, c.z - p.z), Math.atan2(p.y + h - c.y, 7));
      z.__u = z.update;
    });
    await page.mouse.down({ button: "right" });
    await sleep(1050);
    await ev(() => {
      const c = g.camera.position;
      z.syncBones();
      const p = z.root
        .getObjectByName("spine_02")
        .getWorldPosition(new c.constructor());
      __look(
        Math.atan2(c.x - p.x, c.z - p.z),
        Math.atan2(p.y + 0.05 - c.y, Math.hypot(p.x - c.x, p.z - c.z)),
      );
    });
    await page.mouse.down();
    await page.mouse.up();
    await page.mouse.up({ button: "right" });
    await sleep(250);
    const lit = await ev(() => ({
      fire: z.fireT > 0,
      hp: Math.round(z.health),
    }));
    console.log(key, JSON.stringify(lit));
    if (!lit.fire) await ev(() => z.ignite(z.root.position));
    for (let i = 0; i < 6; i++) {
      await ev(() => {
        const c = g.camera.position,
          p = z.root.position;
        g.player.health = 100;
        __look(
          Math.atan2(c.x - p.x, c.z - p.z),
          Math.atan2(p.y + 0.7 - c.y, Math.hypot(p.x - c.x, p.z - c.z)),
        );
      });
      await sleep(60);
      await shot(page, `fa_${key}_${i}`);
      await sleep(i < 2 ? 600 : 1300);
    }
    await ev(() => {
      z.health = 0;
      z.release?.();
    });
    await sleep(200);
  }
  console.log(
    logs
      .filter((l) => /^(error|PAGE)/.test(l))
      .slice(0, 5)
      .join("\n") || "no errors",
  );
} catch (e) {
  process.exitCode = 1;
  console.log("FAILED", e.message);
} finally {
  await browser.close();
}
