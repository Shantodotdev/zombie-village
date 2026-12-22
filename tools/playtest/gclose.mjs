// raw ends from close by: node gclose.mjs <cuts,comma> <prefix> [night]
import { open, sleep, shot } from "./lib.mjs";
const [cuts = "head", pre = "gc", night] = process.argv.slice(2);
const { browser, page, logs } = await open("debug", [1280, 720]);
const ev = (f, ...a) => page.evaluate(f, ...a);
try {
  await page.mouse.click(640, 360);
  await sleep(900);
  await ev((night) => {
    window.g = __game;
    setInterval(() => (g.player.health = 100), 150);
    if (night) g.time.skipTo("night");
    g.player.position.x = 2;
    g.player.position.z = 8;
    __look(0, -0.1);
  }, night);
  await sleep(600);
  for (const cut of cuts.split(",")) {
    await page.keyboard.press("F7");
    await sleep(250);
    await ev((cut) => {
      const P = g.player.position,
        V = P.constructor;
      const z = (window.z = [...g.damageables].find(
        (z) => "prey" in z && z.alive,
      ));
      z.root.position.set(P.x, 0, P.z - 2.3);
      z.root.position.y = g.terrain.heightAt(P.x, P.z - 2.3);
      z.yaw = 0.35;
      z.root.rotation.y = 0.35;
      z.update(0.016);
      z.root.updateMatrixWorld(true);
      const a = z.root
        .getObjectByName(
          {
            head: "head",
            fore: "lowerarm_l",
            arm: "upperarm_l",
            shin: "calf_l",
          }[cut],
        )
        .getWorldPosition(new V());
      const eye = g.camera.position;
      const d = a.clone().sub(eye).normalize();
      __look(0, Math.asin(d.y));
      if (cut === "head") z.takeHit;
      z.sever(cut === "head" ? cut : cut + "_l", d, 1);
      if (cut === "head") z.die(true, d, false, a, 150);
    }, cut);
    await sleep(70);
    await shot(page, `${pre}_${cut}_0`);
    await sleep(120);
    await shot(page, `${pre}_${cut}_1`);
    if (cut !== "head")
      await ev(() => {
        z.health = 1;
        z.takeHit(
          60,
          z.root.position.clone().setY(z.root.position.y + 1.1),
          new z.root.position.constructor(0, 0, -1),
          false,
          "arrow",
        );
      });
    await sleep(7000);
    // stand over the part that came off, then over the body
    const near = await ev(() => {
      const V = g.player.position.constructor;
      const hs = [];
      g.scene.children.forEach((o) => {
        if (
          o.isGroup &&
          o.children[0]?.isMesh &&
          !o.name &&
          o.children.length <= 3 &&
          o.children.some((c) => c.material?.name === "flesh")
        )
          hs.push(o);
      });
      window.hs = hs;
      return hs.length;
    });
    for (let i = 0; i < Math.min(2, near); i++) {
      await ev((i) => {
        const h = hs[hs.length - 1 - i];
        const p = h.position,
          P = g.player.position;
        P.x = p.x;
        P.z = p.z + 0.8;
        __look(0, -1.08);
      }, i);
      await sleep(500);
      await shot(page, `${pre}_${cut}_${2 + i}`);
    }
    await ev(() => {
      g.player.position.x += 4;
    });
    await sleep(100);
  }
  console.log(
    logs
      .filter((l) => /^(error|PAGE)/.test(l))
      .slice(0, 5)
      .join("\n") || "no errors",
  );
} catch (e) {
  console.log(
    "FAILED",
    e.message,
    logs
      .filter((l) => /^(error|PAGE)/.test(l))
      .slice(0, 5)
      .join("\n"),
  );
} finally {
  await browser.close();
}
