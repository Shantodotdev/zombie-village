// crawlers come for you at night, on all fours: bent <prefix>
import { open, sleep, shot } from "./lib.mjs";
const [pre = "be"] = process.argv.slice(2);
const { browser, page, logs } = await open("debug", [1280, 720]);
const ev = (f, ...a) => page.evaluate(f, ...a);
try {
  await page.mouse.click(640, 360);
  await sleep(900);
  await ev(async () => {
    window.g = __game;
    setInterval(() => (g.player.health = 100), 150);
    g.time.skipTo("night");
    const P = g.player.position;
    P.x = 0;
    P.z = 9;
    for (const o of g.villagers.people) {
      o.door = o.own;
      o.goInside();
      o.strays = false;
      o.duty = null;
    }
    __look(0, -0.12);
    window.st = (await import("/src/features/audio/engine.ts")).audioStats;
  });
  await sleep(5200);
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press("F9");
    await sleep(50);
  }
  await ev(() => {
    window.zs = [...g.damageables].filter((z) => "prey" in z && z.alive);
    zs.forEach((z, i) => {
      z.root.position.set(-3 + i * 2, 0, -5 - (i % 2) * 2);
      z.aggro = true;
      z.state = 2;
      z.lastSeen = 1e9;
    });
    window.tr = [];
    window.t0 = performance.now();
    const tick = () => {
      tr.push([
        ((performance.now() - t0) / 1000).toFixed(2),
        ...zs.map((z) => Math.hypot(z.vx, z.vz).toFixed(1)),
      ]);
      requestAnimationFrame(tick);
    };
    tick();
  });
  for (let n = 0; n < 24; n++) {
    await ev(() => {
      const c = g.camera.position;
      const near = zs
        .filter((z) => z.alive)
        .sort(
          (a, b) =>
            a.root.position.distanceTo(c) - b.root.position.distanceTo(c),
        )[0];
      const p = near.root.position;
      __look(
        Math.atan2(c.x - p.x, c.z - p.z),
        Math.atan2(p.y + 0.45 - c.y, Math.hypot(p.x - c.x, p.z - c.z)),
      );
    });
    await sleep(40);
    await shot(page, `${pre}_${String(n).padStart(2, "0")}`);
    await sleep(130);
  }
  console.log(
    await ev(
      () =>
        "kinds " +
        zs.map((z) => z.tpl.id + ":" + z.bent) +
        "\nspeed " +
        tr
          .filter((_, i) => i % 18 === 0)
          .slice(0, 22)
          .map((r) => r.join(" "))
          .join(" | ") +
        "\nsounds " +
        JSON.stringify(st),
    ),
  );
  console.log(
    logs
      .filter((l) => /^(error|PAGE)/.test(l))
      .slice(0, 5)
      .join("\n") || "no errors",
  );
} catch (e) {
  process.exitCode = 1;
  console.log("FAILED", e.message, logs.slice(-4).join("\n"));
} finally {
  await browser.close();
}
