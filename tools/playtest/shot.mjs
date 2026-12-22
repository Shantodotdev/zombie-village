// one picture from anywhere: see ./game help
import { parseArgs } from "node:util";
import { faults, open, OUT, overlay, shot, sleep } from "./lib.mjs";

const { values: o } = parseArgs({
  options: {
    at: { type: "string", default: "2,14" },
    look: { type: "string", default: "0,-0.15" },
    phase: { type: "string", default: "day" },
    spawn: { type: "string", default: "" },
    wait: { type: "string", default: "2" },
    name: { type: "string", default: "shot" },
    hud: { type: "boolean", default: false },
    size: { type: "string", default: "1920x1080" },
  },
});
const [x, z] = o.at.split(",").map(Number);
const [yaw, pitch = 0] = o.look.split(",").map(Number);
const KEYS = { walker: "F7", runner: "F8", crawler: "F9" };

const { browser, page, logs } = await open(
  "debug",
  o.size.split("x").map(Number),
);
try {
  await page.mouse.click(300, 300);
  await sleep(700);
  await page.evaluate(
    (o, x, z, yaw, pitch) => {
      const g = window.__game;
      setInterval(() => (g.player.health = 100), 150);
      if (g.time.phase !== o.phase) g.time.skipTo(o.phase);
      g.player.position.x = x;
      g.player.position.z = z;
      window.__look(yaw, pitch);
      if (!o.hud)
        for (const e of document.body.children)
          if (e.tagName !== "CANVAS") e.style.opacity = "0";
    },
    o,
    x,
    z,
    yaw,
    pitch,
  );
  for (const who of o.spawn.split(",").filter(Boolean)) {
    if (!KEYS[who]) throw new Error(`--spawn: walker, runner or crawler`);
    await page.keyboard.press(KEYS[who]);
  }
  await sleep(Number(o.wait) * 1000);
  await shot(page, o.name);
  console.log(`${OUT}/${o.name}.jpg`);
  console.log((await overlay(page)).replace("\n", ", "));
  const bad = faults(logs);
  if (bad.length) console.log(bad.slice(0, 5).join("\n"));
  process.exitCode = bad.length ? 1 : 0;
} finally {
  await browser.close();
}
