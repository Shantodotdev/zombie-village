// the possessed woman killed, beheaded, armless, legless and burning
import { open, sleep, shot } from "./lib.mjs";
const [pre = "pd"] = process.argv.slice(2);
const { browser, page, logs } = await open("debug", [1280, 720]);
const ev = (f, ...a) => page.evaluate(f, ...a);
const see = () =>
  ev(() => {
    const c = g.camera.position;
    const p = window.at;
    __look(
      Math.atan2(c.x - p.x, c.z - p.z),
      Math.atan2(p.y + 0.3 - c.y, Math.hypot(p.x - c.x, p.z - c.z)),
    );
  });
try {
  await page.mouse.click(640, 360);
  await sleep(700);
  await ev(() => {
    window.g = __game;
    setInterval(() => (g.player.health = 100), 150);
    g.time.skipTo("night");
    const P = g.player.position;
    P.x = 1.5;
    P.z = 10.2;
    for (const o of g.villagers.people) {
      o.door = o.own;
      o.goInside();
      o.strays = false;
      o.duty = null;
    }
  });
  await sleep(4200);
  const make = async (i) => {
    await ev(() => (window.old = new Set([...g.damageables])));
    await page.keyboard.press("F9");
    await sleep(80);
    return ev((i) => {
      const all = [...g.damageables].filter(
        (z) => "prey" in z && z.alive && !old.has(z),
      );
      const z = all[all.length - 1];
      window.Z = z;
      const P = g.player.position;
      z.root.position.set(P.x + (i - 2) * 1.1, 0, P.z - 3.4);
      z.root.position.y = g.terrain.heightAt(
        z.root.position.x,
        z.root.position.z,
      );
      z.yaw = 0;
      z.aggro = true;
      window.at = z.root.position;
      return z.tpl.id;
    }, i);
  };
  let n = 0;
  const jobs = ["body", "head", "arm", "leg", "fire"];
  for (const [i, j] of jobs.entries()) {
    const id = await make(i);
    await see();
    await sleep(250);
    const r = await ev((j) => {
      const z = Z;
      const V = z.root.position.constructor;
      const D = new V(0.2, 0, -1).normalize();
      z.root.updateMatrixWorld(true);
      const bone = (b) => z.model.getObjectByName(b).getWorldPosition(new V());
      try {
        if (j === "fire") z.ignite(z.root.position);
        else
          z.takeHit(
            j === "leg" ? 45 : 900,
            bone(
              j === "head"
                ? "head"
                : j === "arm"
                  ? "lowerarm_l"
                  : j === "leg"
                    ? "calf_l"
                    : "spine_02",
            ),
            D,
            j === "head",
            j === "arm" || j === "leg" ? "blade" : "arrow",
          );
        if (j === "arm" && z.limbs && !z.limbs.lost.length)
          z.limbs.tear("armL", g.gore, {
            dir: D,
            force: 1,
            vx: 0,
            vz: 0,
            head: bone("head"),
            far: 3,
          });
        if (j === "leg" && !z.limbs.lost.length) {
          z.limbs.tear("shin_l", g.gore, {
            dir: D,
            force: 1,
            vx: 0,
            vz: 0,
            head: bone("head"),
            far: 3,
          });
          z.dropDown?.();
        }
      } catch (e) {
        return "ERR " + e.message;
      }
      return (z.limbs?.lost ?? []).join() + " alive " + z.alive;
    }, j);
    console.log(j, id, r);
    for (const w of j === "fire" ? [600, 1500, 3000] : [350, 2600]) {
      await sleep(w);
      await see();
      await sleep(80);
      await shot(page, `${pre}_${n++}`);
    }
  }
  for (let i = 0; i < 2; i++) {
    await sleep(1500);
  }
  await ev(
    () =>
      (window.at = g.player.position
        .clone()
        .setZ(g.player.position.z - 3.5)
        .setY(0)),
  );
  await see();
  await sleep(150);
  await shot(page, `${pre}_${n++}`);
  console.log(
    n,
    logs
      .filter((l) => /^(error|PAGE|warn)/.test(l))
      .slice(0, 6)
      .join("\n") || "no errors",
  );
} catch (e) {
  process.exitCode = 1;
  console.log("FAILED", e.message, logs.slice(-4).join("\n"));
} finally {
  await browser.close();
}
