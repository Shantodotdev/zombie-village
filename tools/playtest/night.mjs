// one whole night in real time with a bot that fights (13 min): speed, load and errors
import os from "os";
import fs from "fs";
const dev = !fs.existsSync("/sys/class/drm")
  ? null
  : fs
      .readdirSync("/sys/class/drm")
      .map((d) => `/sys/class/drm/${d}/device/gpu_busy_percent`)
      .find((f) => fs.existsSync(f));
const gpu = () => (!dev ? "?" : fs.readFileSync(dev, "utf8").trim() + "%");
import { open, sleep, shot } from "./lib.mjs";
// one whole night in real time: dusk -> night (720 s) -> dawn -> day 2, a bot fights with the bow and knife
const { browser, page, logs } = await open("debug", [960, 540]);
try {
  await page.mouse.click(480, 270);
  await sleep(800);
  await sleep(2000);
  await page.keyboard.press("F2");
  await page.evaluate(() => {
    window.__news = [];
    window.__game.events.on("notice", (n) =>
      __news.push(
        Math.round(window.__game.time.phaseTime) +
          "s " +
          n.title +
          ": " +
          n.text,
      ),
    );
  });
  await page.evaluate(() => {
    const raf = window.requestAnimationFrame.bind(window);
    window.js = [];
    window.cl = [];
    window.requestAnimationFrame = (f) =>
      raf((n) => {
        const a = performance.now();
        f(n);
        js.push(performance.now() - a);
        cl.push(window.__game.renderer.info.render.calls);
      });
    const g = window.__game,
      p = g.player;
    p.position.x = 2;
    p.position.z = 10;
    window.__q = 24;
    g.events.on("arrows-changed", (e) => (window.__q = e.inQuiver));
    window.__s = { k: 0, h: 0, f: [], waves: [], survived: 0, dmg: 0 };
    g.events.on("zombie-killed", (e) => {
      __s.k++;
      if (e.headshot) __s.h++;
    });
    g.events.on("wave-started", (e) => __s.waves.push(JSON.stringify(e)));
    g.events.on("night-survived", () => __s.survived++);
    g.events.on("player-damaged", (e) => (__s.dmg += e.amount));
    setInterval(() => {
      p.health = Math.max(p.health, 60);
    }, 250);
    let l = performance.now();
    const f = () => {
      const n = performance.now();
      __s.f.push(n - l);
      l = n;
      requestAnimationFrame(f);
    };
    f();
    const v = p.position.clone();
    const o = { x: 0, z: 0 };
    setInterval(() => {
      const d = g.doors.list
        .filter(
          (d) =>
            !d.broken ||
            g.villagers.people.some(
              (v) => v.alive && v.door === d && v.state === "inside",
            ),
        )
        .filter(
          (d) =>
            d.damage > 0 &&
            [...g.damageables].some(
              (z) =>
                "prey" in z &&
                z.alive &&
                z.root.position.distanceTo(d.step) < 5,
            ),
        )
        .sort((a, b) => b.damage - a.damage)[0];
      const t = d
        ? { x: d.step.x + d.out.x * 7, z: d.step.z + d.out.z * 7 }
        : { x: 2, z: 10 };
      if (Math.hypot(t.x - p.position.x, t.z - p.position.z) < 2) return;
      if (
        g.nav.waypoint(p.position.x, p.position.z, o, g.nav.flowTo(t.x, t.z))
      ) {
        const l = Math.hypot(o.x - p.position.x, o.z - p.position.z) || 1,
          k = Math.min(l, 0.14);
        p.position.x += ((o.x - p.position.x) / l) * k;
        p.position.z += ((o.z - p.position.z) / l) * k;
      }
    }, 30);
    setInterval(() => {
      let b = null,
        bd = 1e9;
      for (const z of g.damageables)
        if (z.alive) {
          const d = Math.hypot(
            z.root.position.x - p.position.x,
            z.root.position.z - p.position.z,
          );
          if (d < bd) {
            bd = d;
            b = z;
          }
        }
      window.__near = bd;
      if (!b || bd > 45) return;
      b.headPosition(v);
      const d = Math.hypot(v.x - p.position.x, v.z - p.position.z);
      window.__look(
        Math.atan2(-(v.x - p.position.x), -(v.z - p.position.z)),
        Math.atan2(v.y - 0.08 - p.position.y + 0.0033 * d * d, d),
      );
    }, 30);
  });
  const t0 = Date.now();
  let last = 0,
    knife = false;
  while (Date.now() - t0 < 790000) {
    const near = await page.evaluate(() => window.__near);
    if (near > 7) await page.keyboard.press("KeyE");
    if (near < 45) {
      const wantKnife =
        near < 2.6 || (await page.evaluate(() => window.__q === 0));
      if (wantKnife !== knife) {
        await page.keyboard.press(wantKnife ? "2" : "1");
        knife = wantKnife;
        await sleep(450);
      }
      if (!knife) {
        await page.mouse.down({ button: "right" });
        await sleep(1100);
      }
      await page.mouse.down();
      await sleep(knife ? 120 : 40);
      await page.mouse.up();
      if (!knife) await page.mouse.up({ button: "right" });
      await sleep(knife ? 330 : 520);
    } else await sleep(400);
    if (Date.now() - t0 - last > 45000) {
      last = Date.now() - t0;
      const r = await page.evaluate(() => {
        const f = __s.f.splice(0).sort((a, b) => a - b),
          t = window.__game.time;
        return `${t.phase} ${t.phaseTime.toFixed(0)}s night${t.nightNumber} | fps ${((1000 * f.length) / f.reduce((a, b) => a + b, 0)).toFixed(0)} p99 ${f[Math.floor(f.length * 0.99)].toFixed(0)}ms | zombies ${window.__game.damageables.size} kills ${__s.k} (${__s.h} head) dmg ${__s.dmg.toFixed(0)} survived ${__s.survived} | villagers ${window.__game.villagers.people.map((v) => v.state).join(",")} | heap ${(performance.memory.usedJSHeapSize / 1e6).toFixed(0)}MB geo ${window.__game.renderer.info.memory.geometries} tex ${window.__game.renderer.info.memory.textures} calls ${window.__game.renderer.info.render.calls} husks ${window.__game.scene.children.filter((o) => o.isGroup && !o.name && o.children.length <= 3 && o.children[0]?.isMesh).length}`;
      });
      const x = await page.evaluate(() => {
        const m = (a) => a.reduce((p, q) => p + q, 0) / a.length;
        const o = `js ${m(js).toFixed(1)} calls ${m(cl).toFixed(0)} frames ${js.length}`;
        js.length = cl.length = 0;
        return o;
      });
      console.log(
        Math.round(last / 1000) + "s",
        r,
        "|",
        x,
        "| load",
        os.loadavg()[0].toFixed(1),
        "gpu",
        gpu(),
      );
      await shot(page, "soakc_" + Math.round(last / 45000));
    }
  }
  console.log(
    "news",
    (await page.evaluate(() => window.__news)).join("\n     "),
  );
  console.log("waves", (await page.evaluate(() => __s.waves)).join(" "));
  console.log(
    "errors",
    logs.filter((l) => /PAGE|^error/.test(l)).length,
    logs
      .filter((l) => /PAGE|^error/.test(l))
      .slice(0, 5)
      .join(" | "),
  );
} finally {
  await browser.close();
}
