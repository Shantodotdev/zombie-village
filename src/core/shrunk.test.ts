import fs from "node:fs";
import { expect, test } from "vitest";
import { SHRUNK } from "./shrunk";

test("every picture the game asks for as .webp is there, and only once", () => {
  const wrong = [...SHRUNK].filter(
    (name) =>
      !fs.existsSync(`public/assets/${name}.webp`) ||
      fs.existsSync(`public/assets/${name}.jpg`),
  );
  expect(wrong).toEqual([]);
});
