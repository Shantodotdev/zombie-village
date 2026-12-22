// how loud the dead are by distance, next to your own steps
import { open, sleep } from "./lib.mjs";
const { browser, page } = await open("debug", [800, 500]);
try {
  await page.mouse.click(400, 250);
  await sleep(4500);
  await page.evaluate(() => void (window.requestAnimationFrame = () => 0));
  await sleep(300);
  console.log(
    await page.evaluate(async () => {
      const E = await import("/src/features/audio/engine.ts");
      const { ZombieAudio } = await import("/src/features/zombies/audio.ts");
      const { sfx } = await import("/src/features/player/audio.ts");
      const M = __game.camera.matrixWorld.constructor;
      const Z = new ZombieAudio(__game.camera);
      const measure = async (make) => {
        let sum = 0;
        for (let n = 0; n < 3; n++) {
          const o = new OfflineAudioContext(2, 44100, 44100);
          Object.defineProperty(o, "state", { value: "running" });
          E.useContext(o);
          const m = new M();
          m.setPosition(0, 1.7, 0);
          E.moveEar(m.elements);
          make();
          const b = await o.startRendering();
          let peak = 0;
          // loudest 50 ms
          for (const c of [0, 1]) {
            const d = b.getChannelData(c);
            for (let i = 0; i + 2205 < d.length; i += 2205) {
              let s = 0;
              for (let k = 0; k < 2205; k++) s += d[i + k] ** 2;
              peak = Math.max(peak, Math.sqrt(s / 2205));
            }
          }
          sum += peak / 3;
          await new Promise((r) => setTimeout(r, 20));
        }
        return (sum * 1000).toFixed(1).padStart(6);
      };
      const rows = [
        "you walking " +
          (await measure(() => sfx.footstep(0.55, false, "grass"))),
        "you running " + (await measure(() => sfx.footstep(1, true, "grass"))),
        "at metres        2      5     10     15     20     30     45",
      ];
      const kinds = {
        "walks  ": (at) => Z.step(at, "walk", "grass", false),
        "runs   ": (at) => Z.step(at, "run", "grass", false),
        "crawls ": (at) => Z.step(at, "bent", "grass", false),
        "groans ": (at) => Z.groan(at.x, 1.5, at.z, "walker", false),
        "chases ": (at) => Z.groan(at.x, 1.5, at.z, "runner", true),
        screams: (at) => Z.scream(at.x, 1.5, at.z, "walker"),
      };
      for (const [n, f] of Object.entries(kinds)) {
        let r = n + "   ";
        for (const d of [2, 5, 10, 15, 20, 30, 45])
          r += " " + (await measure(() => f({ x: 0, y: 0.05, z: -d })));
        rows.push(r);
      }
      return rows.join("\n");
    }),
  );
} catch (e) {
  process.exitCode = 1;
  console.log("FAILED", e.message);
} finally {
  await browser.close();
}
