// a door goes down and those inside run: burst <house> <prefix> [walkers] [runners] [seconds] [kill]
import { open, sleep, shot } from "./lib.mjs";
const [house = "1", pre = "bu", nw = "4", nr = "1", secs = "26", follow = "1"] =
  process.argv.slice(2);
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
  const names = await ev((H) => {
    window.g = __game;
    setInterval(() => (g.player.health = 100), 150);
    g.time.skipTo("night");
    window.vs = g.villagers.people;
    window.door = g.doors.of(H);
    for (const v of vs) {
      v.door = v.own;
      v.goInside();
      v.strays = false;
      v.duty = null;
    }
    const o = door.out,
      s = door.step,
      P = g.player.position;
    P.x = s.x + o.x * 6.5 + o.z * 2.5;
    P.z = s.z + o.z * 6.5 - o.x * 2.5;
    window.aim = (p, h = 1) => {
      const c = g.camera.position;
      const d = Math.hypot(p.x - c.x, p.z - c.z);
      __look(Math.atan2(c.x - p.x, c.z - p.z), Math.atan2(p.y + h - c.y, d));
    };
    aim(s, 1);
    return vs.filter((v) => v.own === door).map((v) => v.who.name);
  }, +house);
  console.log("inside:", names.join());
  await sleep(500);
  for (let i = 0; i < +nw; i++) {
    await page.keyboard.press("F7");
    await sleep(60);
  }
  for (let i = 0; i < +nr; i++) {
    await page.keyboard.press("F8");
    await sleep(60);
  }
  await sleep(200);
  await ev((H) => {
    let prey;
    for (let i = 0; i < 200 && prey?.door?.house !== H; i++)
      prey = g.villagers.raidTarget();
    window.prey = prey;
    const o = door.out,
      s = door.step;
    window.zs = [...g.damageables].filter((z) => "prey" in z && z.alive);
    zs.forEach((z, i) => {
      const k = (i - zs.length / 2 + 0.5) * 0.7;
      z.root.position.x = s.x + o.x * 0.6 + o.z * k;
      z.root.position.z = s.z + o.z * 0.6 - o.x * k;
      z.hunt(prey);
    });
    door.health = 25;
    for (const z of zs) {
      const h = z.think;
      z.think = function () {
        const P = g.player.position,
          x = P.x;
        P.x += 60;
        const r = h.call(this);
        P.x = x;
        return r;
      };
    }
    window.log = [];
    let last = "";
    window.f = [];
    let t = performance.now();
    const tick = () => {
      const n = performance.now();
      f.push(n - t);
      t = n;
      const k =
        vs.map((v) => v.state + (v.held ? "!" : "")).join() +
        (door.broken ? " BROKEN" : "");
      if (k !== last) {
        last = k;
        log.push(
          ((n - t0) / 1000).toFixed(1) +
            " " +
            k +
            " hp" +
            vs.map((v) => Math.round(v.health)).join(),
        );
      }
      requestAnimationFrame(tick);
    };
    window.t0 = performance.now();
    tick();
  }, +house);
  const T0 = Date.now();
  let n = 0;
  while (Date.now() - T0 < +secs * 1000) {
    await ev((follow) => {
      const mine = vs.filter((v) => v.own === door && v.root.visible);
      const v =
        mine.find((v) => v.held) ?? mine.find((v) => v.alive) ?? mine[0];
      if (!v) return aim(door.step, 1);
      const P = g.player.position,
        p = v.position;
      const d = Math.hypot(P.x - p.x, P.z - p.z);
      if (follow && (d > 6 || d < 2.6)) {
        const k = (v.alive && !v.held ? 5.5 : 3.2) / (d || 1);
        const x = p.x + (P.x - p.x) * k,
          z = p.z + (P.z - p.z) * k;
        if (g.collision.isFree(x, z, 0.4)) {
          P.x = x;
          P.z = z;
        }
      }
      aim(p, v.alive ? 0.9 : 0.25);
    }, +follow);
    await sleep(120);
    await shot(page, `${pre}_${String(n++).padStart(2, "0")}`);
    await sleep(420);
  }
  const r = await ev(() => ({
    log,
    slow: f.filter((x) => x > 40).map(Math.round),
    z: zs.map((z) => z.state + (z.meal ? "eats" : "")),
    meals: vs.map((v) => v.limbs?.lost.join("+") ?? "none"),
  }));
  console.log(r.log.join("\n"));
  console.log(
    "slow frames:",
    r.slow.join() || "none",
    "| zombies",
    r.z.join(),
    "| lost",
    r.meals.join(" / "),
  );
  console.log(errs() || "no errors");
} catch (e) {
  process.exitCode = 1;
  console.log("FAILED", e.message, errs());
} finally {
  await browser.close();
}
