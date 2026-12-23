// Villagers where they work, or "portraits iris" for Owalis in daylight and by lantern.
import { open, sleep, shot } from "./lib.mjs";
const { browser, page, logs } = await open("debug", [900, 900]);
try {
  await page.mouse.click(450, 450);
  await sleep(1500);
  await page.evaluate(() => {
    const s = document.createElement("style");
    s.textContent = "body > :not(canvas){opacity:0!important}";
    document.head.append(s);
    window.__game.camera.children.forEach((c) => {
      if (!c.isLight) c.visible = false;
    });
  });
  if (process.argv[2] === "iris") await owalis();
  else await villagers();
  console.log(
    logs
      .filter((l) => /^(error|PAGE|warn)/.test(l))
      .slice(0, 6)
      .join("\n"),
  );
} finally {
  await browser.close();
}

async function villagers() {
  for (const id of ["tomas", "marta", "osric", "elsa", "bram", "wren"]) {
    const put = (once) =>
      page.evaluate(
        (id, once) => {
          const g = window.__game,
            v = g.villagers.people.find((v) => v.who.id === id),
            p = v.position,
            P = g.player.position;
          if (once) {
            const y = v.root.rotation.y;
            P.x = p.x + Math.sin(y + 0.4) * 1.9;
            P.z = p.z + Math.cos(y + 0.4) * 1.9;
          }
          window.__look(Math.atan2(P.x - p.x, P.z - p.z), -0.3);
        },
        id,
        once,
      );
    await put(true);
    await sleep(900);
    await put(false);
    await sleep(150);
    await shot(page, "folk_" + id);
  }
}

// Keep her feet still while the head, expression and lantern animate as usual.
async function owalis() {
  for (const phase of ["day", "night"]) {
    if (phase === "night") {
      await page.evaluate(() => window.__game.time.skipTo("night"));
      await sleep(500); // let the bell send the villagers home first
    }
    await page.evaluate((phase) => {
      const g = window.__game;
      const v = g.villagers.people.find((v) => v.who.id === "iris");
      v.position.set(2, g.terrain.heightAt(2, 14), 14);
      v.strays = true; // stay outside after the bell
      v.greeted = true;
      v.spot = {
        x: 2,
        z: 14,
        yaw: 0.8,
        act: "idle",
        stay: 30,
        tool: phase === "night" ? "lantern" : null,
      };
      v.arrive();
      v.yaw = 0.8;
      v.lookAtPlayer = () => {}; // turn only the head towards the viewer
      v.blinkT = 10;
      const yaw = 0.87;
      g.player.position.x = v.position.x + Math.sin(yaw) * 1.6;
      g.player.position.z = v.position.z + Math.cos(yaw) * 1.6;
      window.__look(yaw, -0.29);
      g.camera.zoom = 1;
      g.camera.updateProjectionMatrix();
    }, phase);
    await sleep(1600);
    await shot(page, "folk_iris_" + phase);
    await page.evaluate(() => {
      const g = window.__game;
      window.__look(0.87, -0.13);
      g.camera.zoom = 5;
      g.camera.updateProjectionMatrix();
    });
    await sleep(400);
    await shot(page, "folk_iris_" + phase + "_face");
  }
}
