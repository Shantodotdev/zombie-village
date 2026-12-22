// every piece a body can come apart into can be simplified
import { open, sleep } from "./lib.mjs";
const { browser, page, logs } = await open("debug", [640, 360]);
const ev = (f, ...a) => page.evaluate(f, ...a);
try {
  await page.mouse.click(320, 180);
  await sleep(800);
  await ev(() => {
    window.g = __game;
    setInterval(() => (g.player.health = 100), 150);
    g.time.skipTo("night");
  });
  for (let r = 0; r < 4; r++) {
    for (const k of ["F7", "F8", "F9"])
      for (let i = 0; i < 4; i++) await page.keyboard.press(k);
    await sleep(500);
  }
  const n = await ev(async () => {
    const { coarse } = await import("/src/features/zombies/coarse.ts");
    window.coarse = coarse;
    window.G = new Map();
    const T = new Set();
    for (const z of g.damageables) if (z.tpl) T.add(z.tpl);
    for (const v of g.villagers.people)
      for (const k of Object.values(v)) if (k?.anatomy) T.add(k);
    const names = new Set();
    window.bad = [];
    for (const t of T) {
      const a = t.anatomy;
      if (!a?.ok) continue;
      const C = [...a.inside.keys()];
      const put = (s, w) => {
        for (const [k, x] of [...s.meshes, ["wound", s.wound]])
          if (x.index?.count) G.set(x.index, [t.id + " " + w + " " + k, x]);
      };
      for (const c of C) {
        put(a.part(c), "part " + c);
        put(a.body([c]), "body " + c);
        for (const d of C)
          if (d > c)
            try {
              put(a.body([c, d]), "body " + c + d);
            } catch {}
      }
      put(
        {
          meshes: a.sources.map((s) => [s.name, s.geo]),
          wound: { index: null },
        },
        "whole",
      );
      names.add(t.id);
    }
    for (const [i, [, x]] of G) coarse(i, x.attributes.position.array);
    return [G.size, [...names].join(" ")];
  });
  console.log("pieces", n);
  let left = -1;
  for (let i = 0; i < 60; i++) {
    await sleep(1000);
    const l = await ev(
      () =>
        [...G].filter(([i, [, x]]) => !coarse(i, x.attributes.position.array))
          .length,
    );
    if (l === left && i > 5) break;
    left = l;
    if (!l) break;
  }
  console.log("without an answer", left);
  console.log(
    JSON.stringify(
      await ev(() => {
        const r = [...G]
          .map(([i, [n, x]]) => {
            const c = coarse(i, x.attributes.position.array);
            return (
              c && [
                n,
                i.count / 3,
                c.packed[0].length / 3,
                c.packed[1].length / 3,
              ]
            );
          })
          .filter(Boolean);
        const big = r.filter((x) => x[1] >= 400);
        return {
          empty: r.filter((x) => !x[2] || !x[3]).length,
          worst1: big.sort((a, b) => b[2] / b[1] - a[2] / a[1]).slice(0, 4),
          most: big.sort((a, b) => b[2] - a[2]).slice(0, 3),
          least: big.sort((a, b) => a[3] / a[1] - b[3] / b[1]).slice(0, 4),
        };
      }),
    ),
  );
  const e = logs.filter((l) => /^(error|PAGE)/.test(l));
  console.log("errors", e.length, e[0] ?? "");
} catch (e) {
  process.exitCode = 1;
  console.log("FAILED", e.message, logs.slice(-3));
} finally {
  await browser.close();
}
