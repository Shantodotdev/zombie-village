import { describe, expect, test } from "vitest";
import { checkBoundaries, checkSize, checkUnused } from "./check.ts";
import {
  importsOf,
  type Manifest,
  parseManifest,
  type Source,
} from "./repository.ts";

const manifest = (id: string, more: Partial<Manifest> = {}): Manifest => ({
  id,
  name: id,
  summary: id,
  public: [],
  dependsOn: [],
  assets: [],
  tools: [],
  playtests: [],
  bigFiles: [],
  ...more,
});
const source = (file: string, text = "", lines = 1): Source => ({
  file,
  text,
  lines,
  imports: importsOf(file, text),
});

test("finds every kind of relative import, over several lines too", () => {
  const text = `
import * as THREE from "three";
import type { A } from "../sky/a";
import {
  b,
  c,
} from "./b";
export { d } from "../../core/d";
const e = await import("./e");
new Worker(new URL("./worker.ts", import.meta.url));`;
  const found = importsOf("src/features/river/x.ts", text);

  expect(found.map((i) => [i.to, i.typeOnly])).toEqual([
    ["src/features/sky/a.ts", true],
    ["src/features/river/b.ts", false],
    ["src/core/d.ts", false],
    ["src/features/river/e.ts", false],
    ["src/features/river/worker.ts", false],
  ]);
});

describe("boundaries", () => {
  const sky = "src/features/sky/sky.ts";
  const user = source(
    "src/features/river/river.ts",
    `import { x } from "../sky/sky";`,
  );

  test("a feature may import what another one made public and it depends on", () => {
    const list = [
      manifest("river", { dependsOn: ["sky"] }),
      manifest("sky", { public: [sky] }),
    ];
    expect(checkBoundaries(list, [user, source(sky)])).toEqual([]);
  });

  test("a private import and a dependency left out are both reported", () => {
    const list = [manifest("river"), manifest("sky")];
    const out = checkBoundaries(list, [user, source(sky)]).join("\n");
    expect(out).toContain("which is private");
    expect(out).toContain(`"dependsOn" lacks sky`);
  });

  test("the core takes types from features, never code", () => {
    const list = [manifest("sky", { public: [sky] })];
    const core = (text: string) =>
      checkBoundaries(list, [source("src/core/a.ts", text)]);
    expect(core(`import type { S } from "../features/sky/sky";`)).toEqual([]);
    expect(core(`import { s } from "../features/sky/sky";`)).toHaveLength(1);
  });
});

test("a file nobody imports is dead, a worker is not", () => {
  const code = [
    source(
      "src/main.ts",
      `new Worker(new URL("./core/work.ts", import.meta.url));`,
    ),
    source("src/core/work.ts"),
    source("src/core/old.ts"),
    source("src/core/work.test.ts"),
  ];
  expect(checkUnused(code)).toEqual(["src/core/old.ts: nothing imports it"]);
});

test("a file on the ratchet may shrink but not grow, and leaves it when small enough", () => {
  const check = (lines: number) =>
    checkSize([source("src/big.ts", "", lines)], {
      lines: { fail: 100, ratchet: { "src/big.ts": 150 } },
      generalPlaytests: [],
    });
  expect(check(150)).toEqual([]);
  expect(check(151)[0]).toContain("split it");
  expect(check(90)[0]).toContain("needs no exception");
});

test("a manifest with a missing list is refused by name", () => {
  expect(() => parseManifest("id: a\nname: A\nsummary: s", "f.yaml")).toThrow(
    'f.yaml: "public" has to be a list',
  );
});
