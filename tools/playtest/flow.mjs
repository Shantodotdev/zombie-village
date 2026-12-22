// the current carries people and things: flow player | things
import { open, sleep, shot } from "./lib.mjs";
const mode = process.argv[2];
const { browser, page, logs } = await open("debug", [1280, 720]);
const ev = (f, ...a) => page.evaluate(f, ...a);
const at = () =>
  ev(() => {
    const p = g.player.position,
      w = g.terrain.waterAt(p.x, p.z);
    return {
      x: +p.x.toFixed(1),
      z: +p.z.toFixed(1),
      eye: w === null ? null : +(p.y - w).toFixed(2),
      deep: w === null ? null : +(w - g.terrain.heightAt(p.x, p.z)).toFixed(2),
    };
  });
const S = JSON.stringify;
try {
  await page.mouse.click(640, 360);
  await sleep(900);
  await ev(async () => {
    window.g = __game;
    const m = await import("/src/features/ground/river-shape.ts");
    window.L = m.RIVER_LINE;
    const c = await import("/src/features/ground/current.ts");
    window.cur = c.currentAt;
    setInterval(() => (g.player.health = 100), 200);
    window.put = (x, off = 0) => {
      const s = L.reduce((a, b) =>
        Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a,
      );
      g.player.position.x = s.x - s.dz * off;
      g.player.position.z = s.z + s.dx * off;
      return s;
    };
    window.yawTo = (dx, dz) => Math.atan2(-dx, -dz);
  });
  if (mode === "player") {
    console.log(
      "depth along",
      S(
        await ev(() => {
          const o = [];
          for (let x = -140; x <= 140; x += 14) {
            const s = L.reduce((a, b) =>
              Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a,
            );
            const w = g.terrain.waterAt(s.x, s.z);
            o.push([
              x,
              w === null
                ? null
                : +(w - g.terrain.heightAt(s.x, s.z)).toFixed(2),
              +Math.hypot(
                cur(s.x, s.z, { x: 0, z: 0 }).x,
                cur(s.x, s.z, { x: 0, z: 0 }).z,
              ).toFixed(1),
            ]);
          }
          return o;
        }),
      ),
    );
    const start = await ev(() => {
      let best = null;
      for (const s of L)
        if (s.x > -60 && s.x < -15) {
          const d = g.terrain.waterAt(s.x, s.z) - g.terrain.heightAt(s.x, s.z);
          if (!best || d > best.d) best = { d, x: s.x };
        }
      return best;
    });
    console.log("deepest", S(start));
    await ev((x) => {
      const s = put(x);
      __look(yawTo(s.dx, s.dz), -0.12);
    }, start.x);
    for (let i = 0; i < 5; i++) {
      await sleep(2000);
      console.log("drift", S(await at()));
      if (i === 1) await shot(page, "flow_drift");
    }
    // straight against it, plain and with strong strokes
    for (const k of [false, true]) {
      await ev((x) => {
        const s = put(x);
        __look(yawTo(-s.dx, -s.dz), -0.1);
      }, start.x);
      await sleep(1500);
      const a = await at();
      if (k) await page.keyboard.down("Shift");
      await page.keyboard.down("w");
      await sleep(3000);
      const b = await at();
      await page.keyboard.up("w");
      await page.keyboard.up("Shift");
      console.log(
        k ? "strokes upstream" : "upstream",
        S(a),
        S(b),
        ((a.x - b.x) / 3).toFixed(2),
        "m/s",
      );
    }
    await ev((x) => {
      const s = put(x);
      __look(yawTo(s.dz, -s.dx), 0);
    }, start.x);
    await page.keyboard.down("w");
    for (let i = 0; i < 3; i++) {
      await sleep(1300);
      console.log("to the bank", S(await at()));
    }
    await page.keyboard.up("w");
    await sleep(1500);
    const c = await at();
    await sleep(1500);
    console.log("stands on the bank", S(c), S(await at()));
    // jump off the bridge
    await ev(() => {
      g.player.position.x = -2.2;
      g.player.position.z = 64;
      __look(yawTo(1, 0.2), -0.2);
    });
    await sleep(600);
    console.log("bridge", S(await at()));
    // pond stays still
    await ev(() => {
      g.player.position.x = -62;
      g.player.position.z = 42;
    });
    await sleep(1500);
    const p = await at();
    await sleep(2500);
    console.log("pond", S(p), S(await at()));
    await shot(page, "flow_pond");
  } else {
    await page.keyboard.press("F3");
    await sleep(800);
    for (let i = 0; i < 4; i++)
      await page.keyboard.press(i === 3 ? "F9" : "F7");
    await sleep(400);
    await ev(() => {
      put(-22, 6.5);
      g.player.position.y += 0;
      let i = 0;
      for (const z of g.damageables)
        if ("prey" in z && i < 4) {
          const s = L.find((s) => s.x > -34 + i * 4);
          z.root.position.set(s.x, 0, s.z);
          i++;
          z.__i = i;
        }
      window.zs = [...g.damageables].filter((z) => z.__i);
      const s = L.find((s) => s.x > -25);
      __look(yawTo(s.x - g.player.position.x, s.z - g.player.position.z), -0.2);
    });
    await sleep(1500);
    await shot(page, "flow_zwade");
    await ev(() => {
      const V = g.player.position.constructor;
      for (const z of zs) {
        const p = z.root.position;
        z.takeHit(500, new V(p.x, p.y + 1.2, p.z), new V(0, 0, 1), false);
      }
    });
    const where = () =>
      ev(() =>
        zs.map((z) => {
          const b = z.doll;
          const v = new g.player.position.constructor();
          if (b && !b.gone) b.position(v);
          else v.copy(z.root.position);
          const w = g.terrain.waterAt(v.x, v.z);
          return `${v.x.toFixed(1)},${v.z.toFixed(1)} ${w === null ? "land" : (v.y - w).toFixed(2)}${b?.asleep ? " asleep" : ""}`;
        }),
      );
    for (let i = 0; i < 6; i++) {
      await sleep(2000);
      console.log(S(await where()));
      if (i === 1) await shot(page, "flow_bodies");
    }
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
