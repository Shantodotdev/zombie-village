// what many bodies cost, drawn together and alone: bodies [count]
import { open, sleep, shot } from "./lib.mjs";
const want = +(process.argv[2] ?? 120);
const { browser, page, logs } = await open("debug", [1280, 720]);
const ev = (f, ...a) => page.evaluate(f, ...a);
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
  const n = Math.ceil(want / 12);
  for (let r = 0; r < n; r++) {
    for (let k = 0; k < 12; k++)
      await page.keyboard.press((k + r) % 2 ? "F7" : "F9");
    await sleep(120);
    await ev(() => {
      const V = g.player.position.constructor;
      const zs = [...g.damageables].filter((z) => "prey" in z && z.alive);
      zs.forEach((z) => {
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
    });
    await sleep(2300);
  }
  await sleep(6000);
  await ev(async () => {
    window.R = await import("/src/features/zombies/remains.ts");

    window.js = [];
    window.cl = [];
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame0 = raf;
    window.requestAnimationFrame = (f) =>
      raf((n) => {
        const a = performance.now();
        f(n);
        js.push(performance.now() - a);
        cl.push([
          g.renderer.info.render.calls,
          g.renderer.info.render.triangles,
        ]);
      });
  });
  await ev(() => {
    window.nf = 0;
    const c = () => {
      nf++;
      requestAnimationFrame0(c);
    };
    c();
  });
  await sleep(500);
  const m = async (name) => {
    await sleep(900);
    await ev(() => {
      js.length = 0;
      cl.length = 0;
      window.nf = 0;
      window.t0 = performance.now();
    });
    await sleep(2500);
    console.log(
      name,
      JSON.stringify(
        await ev(() => {
          const s = [...js].sort((a, b) => a - b);
          const mean = (x) => x.reduce((a, b) => a + b, 0) / x.length;
          return {
            fps: +((nf / (performance.now() - t0)) * 1000).toFixed(1),
            js: +(js.reduce((a, b) => a + b, 0) / nf).toFixed(1),
            p95: +s[Math.floor(s.length * 0.95)].toFixed(1),
            calls: Math.round(mean(cl.map((c) => c[0]))),
            M: +(mean(cl.map((c) => c[1])) / 1e6).toFixed(2),
          };
        }),
      ),
    );
  };
  await ev(() => {
    window.hs = g.scene.children.filter(
      (o) =>
        o.isGroup &&
        !o.name &&
        o.children.length &&
        o.children[0].isMesh &&
        Math.hypot(o.position.x - 2, o.position.z + 4) < 40,
    );
  });
  console.log(
    "husk meshes",
    JSON.stringify(
      await ev(() => {
        const h = {};
        for (const o of hs) {
          const k = o.children
            .map(
              (c) =>
                (c.name || c.material.name || c.material.type) +
                ":" +
                Math.round((c.geometry.index?.count ?? 0) / 3),
            )
            .join(" ");
          h[k] = (h[k] ?? 0) + 1;
        }
        return Object.entries(h)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 14);
      }),
    ),
  );
  for (let i = 0; i < 3; i++) {
    await m("all");
    if (!i) await shot(page, "heap_on");
    await ev(() => {
      window.st = R.STEPS[0];
      R.STEPS[0] = 1e9;
    });
    await m("each alone");
    if (!i) await shot(page, "heap_off");
    await ev(() => (R.STEPS[0] = st));
    await ev(() => (R.REACH.seen = 0));
    await m("no husks");
    await ev(() => (R.REACH.seen = 95));
  }
  // look the other way, walk off and come back: are all still there?
  await ev(() => {
    g.player.position.z = 50;
  });
  await sleep(1500);
  await ev(() => {
    g.player.position.z = -22;
    g.player.position.x = 2;
    __look(Math.PI, -0.2);
  });
  await sleep(2000);
  await shot(page, "heap_back");
  await ev(() => {
    R.STEPS[0] = 1e9;
  });
  await sleep(1500);
  await shot(page, "heap_back_off");
  await ev(() => {
    R.STEPS[0] = 7;
  });
  console.log(
    logs
      .filter((l) => /^(error|PAGE)/.test(l))
      .slice(0, 5)
      .join("\n") || "no errors",
  );
} catch (e) {
  process.exitCode = 1;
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
