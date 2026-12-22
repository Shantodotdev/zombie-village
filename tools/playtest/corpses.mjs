// many dead lie in the square through the night, then the sun comes. node corpses.mjs <count>
import { open, sleep, shot } from "./lib.mjs";
const want = +(process.argv[2] ?? 120);
const { browser, page, logs } = await open("debug", [1280, 720]);
const ev = (f, ...a) => page.evaluate(f, ...a);
const fps = (s) =>
  ev(
    (s) =>
      new Promise((done) => {
        const t = [];
        let l = performance.now();
        const e = l + s * 1000;
        const f = (n) => {
          t.push(n - l);
          l = n;
          n < e
            ? requestAnimationFrame(f)
            : done(
                (t.shift(),
                t.sort((a, b) => a - b),
                {
                  fps: +(
                    1000 /
                    (t.reduce((a, b) => a + b, 0) / t.length)
                  ).toFixed(1),
                  p99: +t[Math.floor(t.length * 0.99)].toFixed(1),
                  calls: g.renderer.info.render.calls,
                  tris: +(g.renderer.info.render.triangles / 1e6).toFixed(2),
                  geo: g.renderer.info.memory.geometries,
                  tex: g.renderer.info.memory.textures,
                  heap: Math.round(performance.memory.usedJSHeapSize / 1e6),
                }),
              );
        };
        requestAnimationFrame(f);
      }),
    s,
  );
try {
  await page.mouse.click(640, 360);
  await sleep(900);
  await ev(() => {
    window.g = __game;
    setInterval(() => (g.player.health = 100), 150);
    g.time.skipTo("night");
    g.player.position.x = 2;
    g.player.position.z = 14;
    __look(0, -0.22);
  });
  await sleep(1500);
  console.log("before", JSON.stringify(await fps(3)));
  const n = Math.ceil(want / 12);
  for (let r = 0; r < n; r++) {
    for (let k = 0; k < 12; k++)
      await page.keyboard.press(k % 4 === 3 ? "F9" : "F7");
    await sleep(120);
    await ev((r) => {
      const V = g.player.position.constructor;
      const zs = [...g.damageables].filter((z) => "prey" in z && z.alive);
      zs.forEach((z, i) => {
        const x = 2 + (Math.random() - 0.5) * 26,
          zz = 10 - Math.random() * 28;
        z.root.position.set(x, g.terrain.heightAt(x, zz), zz);
      });
      setTimeout(
        () =>
          zs.forEach((z, i) => {
            z.root.updateMatrixWorld(true);
            const head = i % 2 === 0;
            const p = head
              ? z.headPosition(new V())
              : z.root.position.clone().setY(z.root.position.y + 1.2);
            z.takeHit(400, p, new V(0, 0, -1), head, "arrow");
          }),
        150,
      );
    }, r);
    await sleep(2300);
  }
  await sleep(9000);
  const count = await ev(
    () =>
      g.scene.children.filter(
        (o) =>
          o.isGroup &&
          o.children[0]?.isMesh &&
          !o.name &&
          o.children.length <= 3 &&
          o.position.lengthSq() > 0 &&
          o.children.every((c) => c.isMesh),
      ).length,
  );
  console.log("lying", count);
  await shot(page, "corp_night");
  console.log("after", JSON.stringify(await fps(4)));
  await ev(() => g.time.skipTo("dawn"));
  for (let i = 0; i < 5; i++) {
    await sleep(i ? 5000 : 9000);
    await shot(page, "corp_dawn" + i);
    if (i === 1) console.log("burning", JSON.stringify(await fps(2)));
  }
  await sleep(6000);
  console.log(
    "morning",
    JSON.stringify(await fps(2)),
    await ev(() => g.time.phase),
  );
  await shot(page, "corp_day");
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
