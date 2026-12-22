// the river: river swim | cross | look
import { open, sleep, shot } from "./lib.mjs";
const mode = process.argv[2];
const { browser, page, logs } = await open("debug", [1280, 720]);
const ev = (f, ...a) => page.evaluate(f, ...a);
const S = JSON.stringify;
const at = () =>
  ev(() => {
    const p = g.player.position;
    const w = g.terrain.waterAt(p.x, p.z, p.y - 1.7);
    return [
      +p.x.toFixed(1),
      +p.z.toFixed(1),
      w === null ? "dry" : +(p.y - w).toFixed(2),
    ];
  });
try {
  await page.mouse.click(640, 360);
  await sleep(700);
  await ev(async () => {
    window.g = __game;
    window.L = (await import("/src/features/ground/river-shape.ts")).RIVER_LINE;
    window.cur = (await import("/src/features/ground/current.ts")).currentAt;
    setInterval(() => (g.player.health = 100), 200);
    window.near = (x) =>
      L.reduce((a, b) => (Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a));
    window.put = (x, off = 0) => {
      const s = near(x);
      g.player.position.x = s.x - s.dz * off;
      g.player.position.z = s.z + s.dx * off;
      return s;
    };
    window.yawTo = (dx, dz) => Math.atan2(-dx, -dz);
  });
  if (mode === "swim") {
    console.log(
      "x depth current width",
      S(
        await ev(() =>
          Array.from({ length: 15 }, (_, i) => {
            const s = near(-140 + i * 20);
            const w = g.terrain.waterAt(s.x, s.z, -99);
            const c = cur(s.x, s.z, { x: 0, z: 0 });
            return [
              -140 + i * 20,
              +(w - g.terrain.heightAt(s.x, s.z, -99)).toFixed(1),
              +Math.hypot(c.x, c.z).toFixed(1),
              +(2 * s.half).toFixed(0),
            ];
          }),
        ),
      ),
    );
    // carried down to the bridge and through it, once between the piers and once onto one
    for (const off of [3, 0.4, 0.15]) {
      await ev((o) => {
        const s = put(-24, o);
        __look(yawTo(s.dx, s.dz), -0.08);
      }, off);
      const track = [];
      for (let i = 0; i < 11; i++) {
        await sleep(1000);
        track.push(await at());
        if (i === 6) await shot(page, "river_under" + off);
      }
      console.log("drift", off, S(track));
    }
    // across, from the south bank
    await ev(() => {
      const s = put(55, 6);
      __look(yawTo(s.dz, -s.dx), 0);
    });
    await sleep(500);
    await page.keyboard.down("w");
    const t = [];
    for (let i = 0; i < 14; i++) {
      await sleep(1000);
      t.push(await at());
    }
    await page.keyboard.up("w");
    console.log("across", S(t));
    // over the bridge on foot
    await ev(() => {
      g.player.position.set(1.3, 60, 0);
      g.player.position.set(0.9, g.player.position.y, 55);
      __look(yawTo(-0.197, 0.98), 0);
    });
    await sleep(600);
    await page.keyboard.down("w");
    await page.keyboard.down("Shift");
    const o = [];
    for (let i = 0; i < 8; i++) {
      await sleep(900);
      o.push(await at());
    }
    await page.keyboard.up("Shift");
    await page.keyboard.up("w");
    console.log("over", S(o));
  } else if (mode === "cross") {
    await page.keyboard.press("F3");
    await sleep(800);
    for (let i = 0; i < 8; i++)
      await page.keyboard.press(i % 4 === 3 ? "F9" : "F7");
    await sleep(500);
    // they come from the south, some by the bridge, some far from it
    await ev(() => {
      const s = put(58, -(near(58).half + 1.5));
      window.zs = [...g.damageables].filter((z) => "prey" in z).slice(0, 8);
      zs.forEach((z, i) => {
        const q = near(30 + i * 6);
        const off = q.half + 6;
        z.root.position.set(q.x - q.dz * off, 0, q.z + q.dx * off);
      });
      __look(yawTo(-s.dz, s.dx), -0.12);
    });
    const where = () =>
      ev(() =>
        zs.map((z) => {
          const p = z.root.position;
          const w = g.terrain.waterAt(p.x, p.z, p.y);
          const d = Math.hypot(
            p.x - g.player.position.x,
            p.z - g.player.position.z,
          );
          return `${z.kind[0]} ${p.x.toFixed(0)},${p.z.toFixed(0)} ${w === null ? "land" : (p.y - w).toFixed(1)} d${d.toFixed(0)}`;
        }),
      );
    for (let i = 0; i < 6; i++) {
      await sleep(3500);
      console.log(S(await where()));
      if (i === 2 || i === 4 || i === 5) await shot(page, "river_cross" + i);
    }
    await ev(() => {
      const V = g.player.position.constructor;
      for (const z of zs) {
        const q = near(-22);
        z.root.position.set(q.x, 0, q.z);
        const p = z.root.position;
        z.takeHit(900, new V(p.x, p.y + 1.2, p.z), new V(0, 0, 1), false);
      }
      put(-12, -(near(-12).half + 1));
      __look(yawTo(-0.5, 1), -0.2);
    });
    const body = () =>
      ev(() =>
        zs.map((z) => {
          const v = new g.player.position.constructor();
          if (z.doll && !z.doll.gone) z.doll.position(v);
          else v.copy(z.root.position);
          return `${v.x.toFixed(0)},${v.z.toFixed(0)} ${v.y.toFixed(1)}`;
        }),
      );
    for (let i = 0; i < 4; i++) {
      await sleep(3000);
      console.log("dead", S(await body()));
      if (i === 0) await shot(page, "river_dead");
    }
  } else {
    const rapids = await ev(() => {
      let best = null;
      for (const s of L)
        if (Math.abs(s.x) < 110 && Math.abs(s.x + 2) > 25) {
          const d =
            g.terrain.waterAt(s.x, s.z, -99) -
            g.terrain.heightAt(s.x, s.z, -99);
          if (!best || d < best.d) best = { d, x: s.x };
        }
      return best;
    });
    console.log("rapids", S(rapids));
    await sleep(3500);
    const go = async (name, x, off, dx, dz, pitch) => {
      await ev(
        (x, off, dx, dz, pitch) => {
          const s = put(
            x,
            off < 0
              ? -(near(x).half - off - 1)
              : off > 0
                ? near(x).half + off - 1
                : 0,
          );
          __look(yawTo(s.dx * dx - s.dz * dz, s.dz * dx + s.dx * dz), pitch);
        },
        x,
        off,
        dx,
        dz,
        pitch,
      );
      await sleep(900);
      await shot(page, name);
    };
    await go("rl_rapids", rapids.x - 14, -2, 1, 0.7, -0.15);
    await go("rl_rapids2", rapids.x + 12, 2, -1, -0.6, -0.12);
    await go("rl_west", -100, -3, 1, 0.45, -0.1);
    await go("rl_east", 78, -3, 1, 0.5, -0.1);
    await ev(() => {
      g.player.position.set(-2.1, g.player.position.y, 70.5);
    });
    await page.keyboard.press("F3");
    await sleep(3500);
    await go("rl_night", -20, -2, 1, 0.5, -0.05);
    await page.keyboard.press("t");
    await sleep(900);
    await shot(page, "rl_map");
  }
  console.log(
    logs
      .filter((l) => /^(error|PAGE)/.test(l))
      .slice(0, 5)
      .join("\n") || "no errors",
  );
} catch (e) {
  process.exitCode = 1;
  console.log("FAILED", e.stack);
} finally {
  await browser.close();
}
