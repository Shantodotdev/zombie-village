// which ear hears a step, from where, and through a wall
import { open, sleep } from "./lib.mjs";
const { browser, page, logs } = await open("debug", [800, 500]);
const ev = (f, ...a) => page.evaluate(f, ...a);
try {
  await page.mouse.click(400, 250);
  await sleep(3500);
  await ev(() => {
    window.requestAnimationFrame = () => 0;
  });
  await sleep(400);
  console.log(
    await ev(async () => {
      const E = await import("/src/features/audio/engine.ts");
      const M = __game.camera.matrixWorld.constructor;
      const rows = [];
      for (const [who, x, z, dull] of [
        ["left 8m", -8, 0, 0],
        ["right 8m", 8, 0, 0],
        ["ahead 8m", 0, -8, 0],
        ["behind 8m", 0, 8, 0],
        ["ahead 25m", 0, -25, 0],
        ["left 25m", -25, 0, 0],
        ["left 8m, wall between", -8, 0, 0.8],
      ]) {
        let L = 0,
          R = 0,
          H = 0;
        for (let n = 0, stalls = 0; n < 6; n++) {
          const o = new OfflineAudioContext(2, 44100, 44100);
          Object.defineProperty(o, "state", { value: "running" });
          E.useContext(o);
          const m = new M();
          m.setPosition(0, 1.7, 0);
          E.moveEar(m.elements);
          E.play("run_dirt", {
            at: { x, y: 0.05, z },
            gain: 2.1,
            ref: 6,
            dull,
            crisp: 13,
          });
          // Chrome now and then never finishes a rendering: then take a new one
          const b = await Promise.race([
            o.startRendering(),
            new Promise((r) => setTimeout(r, 4000)),
          ]);
          if (!b) {
            if (++stalls > 5) throw new Error("the sound was never rendered");
            n--;
            continue;
          }
          const e = (c, hi) => {
            const d = b.getChannelData(c);
            let s = 0;
            for (let i = 1; i < d.length; i++) {
              const v = hi ? d[i] - d[i - 1] : d[i];
              s += v * v;
            }
            return Math.sqrt(s / d.length);
          };
          L += e(0);
          R += e(1);
          H += e(0, 1) + e(1, 1);
          await new Promise((r) => setTimeout(r, 30));
        }
        rows.push(
          `${who}: left ear ${((L * 1000) / 6).toFixed(1)}, right ear ${((R * 1000) / 6).toFixed(1)}, brightness ${(H / (L + R)).toFixed(3)}`,
        );
      }
      return rows.join("\n");
    }),
  );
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
