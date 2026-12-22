// Tomas gives arrows; a late villager is led home
import { open, sleep, shot } from "./lib.mjs";
const { browser, page, logs } = await open("debug", [1280, 720]);
const g = (f, ...a) => page.evaluate(f, ...a);
/** Puts the player next to someone: dx, dz from them, and as high as they stand. */
const near = (id, dx = 1.4, dz = 1) =>
  g(
    (id, dx, dz) => {
      const g = window.__game,
        v = g.villagers.people.find((v) => v.who.id === id),
        p = v.position,
        P = g.player.position;
      P.x = p.x + dx;
      P.y = p.y + 1.9;
      P.z = p.z + dz;
      window.__look(Math.atan2(P.x - p.x, P.z - p.z), -0.1);
    },
    id,
    dx,
    dz,
  );
try {
  await page.mouse.click(640, 360);
  await sleep(1500);
  await near("tomas");
  await sleep(900);
  await shot(page, "esc_gift");
  await g(() =>
    window.__game.events.on(
      "arrows-changed",
      (e) => (window.__arr = e.inQuiver),
    ),
  );
  await g(() => window.__game.events.emit("arrows-given", { count: -8 }));
  await page.keyboard.press("KeyE");
  await sleep(300);
  console.log("arrows after -8 and gift", await g(() => window.__arr));
  await g(() => {
    const g = window.__game;
    g.player.health = 40;
    const v = g.villagers.people[1];
    if (v.state === "walk") v.position.set(v.spot.x, 0, v.spot.z);
  });
  await sleep(300);
  await near("marta");
  await sleep(500);
  await page.keyboard.press("KeyE");
  await sleep(200);
  console.log("health after Marta", await g(() => window.__game.player.health));
  await g(() => {
    const t = window.__game.time;
    t.phaseTime = t.phaseLength * 0.5;
  });
  await sleep(1500);
  const who = await g(() => {
    const v = window.__game.villagers.people.find((v) => v.strays);
    v.position.set(v.who.far.x, 0, v.who.far.z);
    return v.who.id;
  });
  await sleep(700);
  await g(() => {
    const t = window.__game.time;
    t.phaseTime = t.phaseLength - 23.8;
  });
  await sleep(800);
  // on their way home: Tomas may wait on the bridge, and beside it is water
  await near(who, 0.3, -1.5);
  await sleep(600);
  await shot(page, "esc_wait");
  await page.keyboard.press("KeyE");
  await sleep(300);
  const s = () =>
    g((w) => {
      const v = window.__game.villagers.people.find((v) => v.who.id === w);
      const P = window.__game.player.position;
      return `${v.who.id} ${v.state} at ${v.position.x.toFixed(0)},${v.position.z.toFixed(0)} home ${v.own.step.distanceTo(v.position).toFixed(0)} m, gap ${Math.hypot(P.x - v.position.x, P.z - v.position.z).toFixed(1)}`;
    }, who);
  console.log(await s());
  // walk the player home with the W key, looking along the route that Tomas would take
  await g((w) => {
    const g = window.__game,
      v = g.villagers.people.find((v) => v.who.id === w),
      f = g.nav.flowTo(v.own.step.x, v.own.step.z),
      o = { x: 0, z: 0 };
    const P = g.player.position;
    setInterval(() => {
      if (g.nav.waypoint(P.x, P.z, o, f))
        window.__look(Math.atan2(P.x - o.x, P.z - o.z), -0.1);
    }, 50);
  }, who);
  await page.keyboard.down("KeyW");
  for (let i = 0; i < 6; i++) {
    await sleep(5000);
    const t = await s();
    console.log(t);
    if (/inside/.test(t)) break;
  }
  console.log(
    logs
      .filter((l) => /^(error|PAGE)/.test(l))
      .slice(0, 8)
      .join("\n"),
  );
} finally {
  await browser.close();
}
