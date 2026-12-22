// real arrows through the game's own shooting: what comes off, and where the arrows end up
import { open, sleep, shot } from "./lib.mjs";
const { browser, page, logs } = await open("debug", [1280, 720]);
const ev = (f, ...a) => page.evaluate(f, ...a);
try {
  await page.mouse.click(640, 360);
  await sleep(900);
  await ev(() => {
    window.g = __game;
    setInterval(() => (g.player.health = 100), 150);
    g.time.skipTo("night");
    g.time.phaseTime = 560;
    g.player.position.x = 2;
    g.player.position.z = 9;
    __look(0, -0.15);
    window.zs = 0;
    window.tally = {
      head: 0,
      arm: 0,
      fore: 0,
      shin: 0,
      shots: 0,
      kills: 0,
      crawl: 0,
    };
    g.events.on("zombie-killed", () => tally.kills++);
  });
  const bones = [
    "head",
    "lowerarm_l",
    "calf_l",
    "upperarm_r",
    "head",
    "calf_r",
    "spine_03",
    "lowerarm_r",
    "head",
    "calf_l",
  ];
  await ev(() => {
    window.seen = new Map();
    setInterval(() => {
      for (const z of [...g.damageables])
        if ("prey" in z && z.lost.length) {
          const s = seen.get(z) ?? new Set();
          seen.set(z, s);
          z.lost.forEach((c) => {
            if (!s.has(c)) {
              s.add(c);
              tally[c.split("_")[0]]++;
              if (c.startsWith("shin") && z.alive && z.kind === "crawler")
                tally.crawl++;
            }
          });
        }
    }, 5);
  });
  for (const [r, bone] of bones.entries()) {
    await page.keyboard.press("F7");
    await sleep(120);
    await ev((bone) => {
      const P = g.player.position,
        V = P.constructor;
      const z = (window.z = [...g.damageables]
        .filter((z) => "prey" in z && z.alive)
        .at(-1));
      const x = 2,
        zz = P.z - 6;
      z.root.position.set(x, g.terrain.heightAt(x, zz), zz);
      const tip = {
        lowerarm_l: "hand_l",
        lowerarm_r: "hand_r",
        upperarm_r: "lowerarm_r",
        calf_l: "foot_l",
        calf_r: "foot_r",
        spine_03: "spine_02",
      }[bone];
      clearInterval(window.aim);
      window.aim = setInterval(() => {
        if (!z.alive) return;
        z.root.position.x = x;
        z.root.position.z = zz;
        const p =
          bone === "head"
            ? z.headPosition(new V())
            : z.root
                .getObjectByName(bone)
                .getWorldPosition(new V())
                .lerp(
                  z.root.getObjectByName(tip).getWorldPosition(new V()),
                  0.5,
                );
        const e = g.camera.position,
          h = Math.hypot(p.x - e.x, p.z - e.z);
        __look(
          Math.atan2(-(p.x - e.x), -(p.z - e.z)),
          Math.atan2(p.y - e.y + 0.0013 * h * h, h),
        );
      }, 8);
      tally.shots++;
    }, bone);
    await page.mouse.down({ button: "right" });
    await sleep(1080);
    await page.mouse.down();
    await page.mouse.up();
    await page.mouse.up({ button: "right" });
    await sleep(190);
    await shot(page, "rh_" + r);
    await sleep(330);
    if (r < 2) {
      await sleep(700);
    }
  }
  await sleep(5500);
  console.log(
    JSON.stringify(
      await ev(() => {
        let inHusk = 0;
        g.scene.children.forEach((o) => {
          if (
            o.isGroup &&
            !o.name &&
            o.children[0]?.isMesh &&
            o.children.some((c) => c.material?.name === "flesh" || c.isMesh)
          )
            inHusk += o.children.filter((c) => !c.isMesh).length;
        });
        return { ...tally, inHusk };
      }),
    ),
  );
  await ev(() => clearInterval(aim));
  // the knife: all that are left
  await page.keyboard.press("2");
  await sleep(600);
  for (let k = 0; k < 3; k++) await page.keyboard.press("F7");
  await sleep(300);
  await ev(() => {
    setInterval(() => {
      const P = g.player.position;
      const z = [...g.damageables]
        .filter((z) => "prey" in z && z.alive)
        .sort(
          (a, b) =>
            a.root.position.distanceTo(P) - b.root.position.distanceTo(P),
        )[0];
      if (!z) return;
      const r = z.root.position,
        a = Math.atan2(P.x - r.x, P.z - r.z);
      P.x = r.x + Math.sin(a) * 1.4;
      P.z = r.z + Math.cos(a) * 1.4;
      __look(a, -0.12);
    }, 16);
  });
  for (let k = 0; k < 10; k++) {
    await page.mouse.click(640, 360);
    await sleep(240);
    if (k < 9) await shot(page, "rk_" + k);
    await sleep(280);
  }
  console.log(JSON.stringify(await ev(() => tally)));
  console.log(
    logs
      .filter((l) => /^(error|PAGE)/.test(l))
      .slice(0, 5)
      .join("\n") || "no errors",
  );
} catch (e) {
  console.log("FAILED", e.message);
} finally {
  await browser.close();
}
