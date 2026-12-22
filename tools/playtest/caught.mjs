// someone is caught near a lamp and eaten, or saved: caught <name> <prefix> [zombies] [rescue]
import { open, sleep, shot } from "./lib.mjs";
const [name = "Bram", pre = "ca", nz = "3", rescue] = process.argv.slice(2);
const { browser, page, logs } = await open("debug", [1280, 720]);
const ev = (f, ...a) => page.evaluate(f, ...a);
const errs = () =>
  logs
    .filter((l) => /^(error|PAGE)/.test(l))
    .slice(0, 6)
    .join("\n");
try {
  await page.mouse.click(640, 360);
  await sleep(900);
  await ev(
    (name, NEAR) => {
      window.g = __game;
      setInterval(() => (g.player.health = 100), 150);
      g.time.skipTo("night");
      const vs = g.villagers.people;
      for (const o of vs) {
        o.door = o.own;
        o.goInside();
        o.strays = false;
        o.duty = null;
      }
      window.near = !!NEAR;
      window.v = vs.find((o) => o.who.name === name);
      const P = g.player.position;
      P.x = -2.5;
      P.z = 7.5;
      v.position.set(-2.6, 0, 3.4);
      v.root.visible = true;
      v.state = "wait";
      v.t = 0;
      v.position.y = g.terrain.heightAt(-2.6, 3.4);
      window.aim = (p, h = 1) => {
        const c = g.camera.position;
        const d = Math.hypot(p.x - c.x, p.z - c.z);
        __look(Math.atan2(c.x - p.x, c.z - p.z), Math.atan2(p.y + h - c.y, d));
      };
      aim(v.position, 1);
    },
    name,
    process.env.NEAR,
  );
  for (let i = 0; i < +nz; i++) {
    await page.keyboard.press("F7");
    await sleep(60);
  }
  await sleep(150);
  await ev(() => {
    window.zs = [...g.damageables].filter((z) => "prey" in z && z.alive);
    zs.forEach((z, i) => {
      const a = Math.PI + (i - zs.length / 2 + 0.5) * 1.1;
      z.root.position.x = v.position.x + Math.sin(a) * 1.5;
      z.root.position.z = v.position.z + Math.cos(a) * 1.5;
      z.hunt(v);
    });
    // the player is not here for them
    g.player.position.__n = 0;
    for (const z of zs) {
      const h = z.think;
      z.think = function () {
        const P = g.player.position,
          x = P.x,
          zz = P.z;
        P.x += 60;
        const r = h.call(this);
        P.x = x;
        P.z = zz;
        return r;
      };
    }
    if (window.near) v.hurt(999, zs[0].root.position);
    window.t0 = performance.now();
    window.tm = [];
    const tme = (o, k) => {
      const f = o[k];
      o[k] = function (...a) {
        const t = performance.now();
        const r = f.apply(this, a);
        const d = performance.now() - t;
        if (d > 4)
          tm.push(k + " " + d.toFixed(0) + "@" + ((t - t0) / 1000).toFixed(1));
        return r;
      };
    };
    tme(v, "die");
    tme(v, "tear");
    tme(v.body.anatomy, "part");
    tme(v.body.anatomy, "body");
    tme(g.gore.remains, "add");
    tme(g.physics, "ragdoll");
    tme(g.renderer, "render");
    window.log = [];
    let last = "";
    window.t0 = performance.now();
    window.f = [];
    let t = t0;
    const tick = () => {
      const n = performance.now();
      f.push([Math.round(n - t), ((n - t0) / 1000).toFixed(1)]);
      t = n;
      const k =
        v.state +
        " lost:" +
        (v.limbs?.lost.join("+") ?? "?") +
        " z:" +
        zs.map((z) => z.state + (z.meal ? "e" : ""));
      if (k !== last) {
        last = k;
        log.push(((n - t0) / 1000).toFixed(1) + " " + k);
      }
      requestAnimationFrame(tick);
    };
    tick();
  });
  let n = 0;
  const T0 = Date.now();
  let saved = false;
  while (Date.now() - T0 < +(process.env.SECS ?? 24) * 1000) {
    if (rescue && !saved && (await ev(() => v.held && v.t > 0.8))) {
      saved = true;
      await ev(() => {
        for (const z of zs)
          z.takeHit(
            400,
            z.root.position.clone().setY(z.root.position.y + 1.2),
            new z.root.position.constructor(0, 0, -1),
            false,
            "arrow",
          );
      });
    }
    await ev(() => {
      const p = v.position,
        P = g.player.position;
      const dead = !v.alive;
      const R = dead ? 2.5 : 3.4;
      const d = Math.hypot(P.x - p.x, P.z - p.z) || 1;
      if (Math.abs(d - R) > 0.5) {
        const x = p.x + ((P.x - p.x) / d) * R,
          z = p.z + ((P.z - p.z) / d) * R;
        if (g.collision.isFree(x, z, 0.35)) {
          P.x = x;
          P.z = z;
        }
      }
      aim(p, dead ? 0.3 : 1);
    });
    await sleep(60);
    await shot(page, `${pre}_${String(n++).padStart(2, "0")}`);
    await sleep(n < 14 ? 160 : 900);
  }
  const r = await ev(() => ({
    log,
    slow: f.filter((x) => x[0] > 40).map((x) => x.join("@")),
  }));
  console.log(r.log.join("\n"));
  console.log(
    "timed",
    await ev(
      () => tm.join(" ") + " programs " + g.renderer.info.programs.length,
    ),
  );
  console.log("slow", r.slow.join(" ") || "none", "| shots", n);
  console.log(errs() || "no errors");
} catch (e) {
  process.exitCode = 1;
  console.log("FAILED", e.message, errs());
} finally {
  await browser.close();
}
