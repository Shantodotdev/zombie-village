// node owl.mjs mill   -> she strays to the mill, the player leads her home, then the page is reloaded
// node owl.mjs lamps  -> zombies come at her during the lamp round
import { open, sleep, shot } from "./lib.mjs";
const mode = process.argv[2];
const { browser, page, logs } = await open("debug", [1280, 720]);
const ev = (f, ...a) => page.evaluate(f, ...a);
const info = () =>
  ev(() => {
    const v = window.iris,
      P = g.player.position,
      p = v.position;
    let z = 1e9;
    for (const d of g.damageables)
      if ("prey" in d && d.alive)
        z = Math.min(z, d.root.position.distanceTo(p));
    return `${g.time.phase} ${g.time.phaseTime.toFixed(0)}s | ${v.state} alive ${v.alive} act ${v.spot?.act} at ${p.x.toFixed(0)},${p.z.toFixed(0)} home ${v.own.step.distanceTo(p).toFixed(0)}m gap ${Math.hypot(P.x - p.x, P.z - p.z).toFixed(1)} zombie ${z < 999 ? z.toFixed(1) : "-"} duty ${v.duty?.length} | ${news.splice(0).join(" / ")}`;
  });
try {
  await page.mouse.click(640, 360);
  await sleep(1000);
  await ev(() => {
    window.g = window.__game;
    window.news = [];
    window.iris = g.villagers.people.find((v) => v.who.id === "iris");
    g.events.on("notice", (n) => news.push(n.title + ": " + n.text));
    setInterval(() => (g.player.health = 100), 200);
    window.pick = (r) => {
      const o = Math.random;
      Math.random = () => r;
      g.events.emit("game-restart", {});
      Math.random = o;
    };
  });
  if (mode === "mill") {
    await ev(() => pick(0.9999));
    console.log(
      "strays",
      await ev(() =>
        g.villagers.people
          .filter((v) => v.strays)
          .map((v) => v.who.id)
          .join(),
      ),
    );
    await ev(() => (g.time.phaseTime = g.time.phaseLength * 0.55));
    await sleep(1500);
    console.log(await info());
    await ev(() => {
      const F = iris.who.far;
      iris.pastNoon = true;
      iris.goTo(F);
    });
    await sleep(1500);
    await ev(() => {
      const F = iris.who.far;
      iris.position.set(F.x - 2, g.terrain.heightAt(F.x - 2, F.z - 1), F.z - 1);
    });
    await sleep(4000);
    console.log(await info());
    await ev(() => (g.time.phaseTime = g.time.phaseLength - 24));
    await sleep(2500);
    console.log(await info());
    await ev(() => {
      const p = iris.position,
        P = g.player.position;
      P.x = p.x - 1.5;
      P.z = p.z - 0.8;
      window.__look(Math.atan2(P.x - p.x, P.z - p.z), -0.1);
    });
    await sleep(700);
    await shot(page, "owl_mill");
    await page.keyboard.press("KeyE");
    await sleep(400);
    console.log(await info());
    await ev(() => {
      const f = g.nav.flowTo(iris.own.step.x, iris.own.step.z),
        o = { x: 0, z: 0 },
        P = g.player.position;
      setInterval(() => {
        if (g.nav.waypoint(P.x, P.z, o, f)) {
          const dx = o.x - P.x,
            dz = o.z - P.z,
            d = Math.hypot(dx, dz) || 1,
            k = Math.min(d, 0.07);
          P.x += (dx / d) * k;
          P.z += (dz / d) * k;
        }
      }, 20);
    });
    for (let i = 0; i < 11; i++) {
      await sleep(3500);
      const t = await info();
      console.log(t);
      if (i === 3) await shot(page, "owl_lead");
      if (/\| inside/.test(t)) break;
    }
    await page.reload({ waitUntil: "load" });
    await page.waitForFunction(
      () =>
        window.__game?.player &&
        [...document.body.children].some((e) => /\d fps/.test(e.textContent)),
      { timeout: 60000, polling: 300 },
    );
    console.log(
      "after reload",
      await ev(
        () =>
          `${__game.time.phase} ${__game.time.phaseTime.toFixed(0)}s people ${__game.villagers.people.length}`,
      ),
    );
  } else {
    await ev(() => pick(0));
    await sleep(500);
    await ev(() => {
      const L = iris.who.evening[0];
      iris.position.set(L.x + 2, 0, L.z + 3);
      g.time.phaseTime = g.time.phaseLength - 24;
    });
    await sleep(4000);
    console.log(await info());
    for (let i = 0; i < 3; i++) await page.keyboard.press("F7");
    await sleep(400);
    await ev(() => {
      let k = 0;
      for (const z of g.damageables)
        if ("prey" in z) {
          z.root.position.set(
            iris.position.x + 9 + k,
            0,
            iris.position.z + 6 - k * 2,
          );
          k++;
        }
      const P = g.player.position;
      P.x = iris.position.x - 14;
      P.z = iris.position.z - 3;
      const p = iris.position;
      window.__look(Math.atan2(P.x - p.x, P.z - p.z), -0.05);
    });
    for (let i = 0; i < 14; i++) {
      await sleep(2000);
      const t = await info();
      console.log(t);
      if (i === 0) await shot(page, "owl_flee");
      if (/\| inside/.test(t)) break;
    }
  }
  console.log(
    logs
      .filter((l) => /^(error|PAGE)/.test(l))
      .slice(0, 6)
      .join("\n") || "no errors",
  );
} catch (e) {
  console.log("FAILED", e.message);
} finally {
  await browser.close();
}
