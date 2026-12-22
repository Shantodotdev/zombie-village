import path from "node:path";
import { gitFiles } from "../lib.ts";
import { staleDocs } from "./docs.ts";
import {
  CODE,
  DOCS,
  exists,
  featureOf,
  type Manifest,
  manifests,
  type Rules,
  rules,
  type Source,
  sources,
} from "./repository.ts";

const isTest = (file: string) => file.endsWith(".test.ts");

/** Features and manifests belong together, and what a manifest names is there. */
export function checkManifests(list: Manifest[], code: Source[]): string[] {
  const out: string[] = [];
  const ids = new Set(list.map((m) => m.id));
  for (const id of new Set(code.map((s) => featureOf(s.file))))
    if (id && !ids.has(id))
      out.push(`${CODE}/${id} has no ${DOCS}/${id}/feature.yaml`);
  for (const m of list) {
    const at = `${DOCS}/${m.id}/feature.yaml`;
    if (!exists(at))
      out.push(`${at}: the id "${m.id}" is not its folder's name`);
    if (!exists(`${DOCS}/${m.id}/README.md`))
      out.push(`${DOCS}/${m.id}/README.md is missing`);
    for (const p of [
      ...m.public,
      ...m.assets,
      ...m.tools,
      ...m.bigFiles.map((b) => b.path),
      ...m.playtests.map((t) => `tools/playtest/${t}.mjs`),
    ])
      if (!exists(p)) out.push(`${at}: ${p} does not exist`);
    for (const p of m.public)
      if (featureOf(p) !== m.id)
        out.push(`${at}: ${p} belongs to another feature`);
  }
  return out;
}

/** Who may import whom. */
export function checkBoundaries(list: Manifest[], code: Source[]): string[] {
  const out: string[] = [];
  const open = new Set(list.flatMap((m) => m.public));
  const wanted = new Set<string>();
  const uses = new Map<string, Set<string>>(list.map((m) => [m.id, new Set()]));

  for (const { file, imports } of code) {
    const mine = featureOf(file);
    for (const i of imports) {
      const theirs = featureOf(i.to);
      if (!theirs || theirs === mine) {
        if (mine && i.to === "src/main.ts")
          out.push(`${file} imports src/main.ts`);
        continue;
      }
      wanted.add(i.to);
      if (mine && !isTest(file)) uses.get(mine)?.add(theirs);
      if (file.startsWith("src/core/") && !i.typeOnly)
        out.push(
          `${file} imports ${i.to}: src/core may only import types from features`,
        );
      if (!open.has(i.to))
        out.push(
          `${file} imports ${i.to}, which is private: add it to "public" in ${DOCS}/${theirs}/feature.yaml on purpose, or move what is shared to src/core`,
        );
    }
  }
  for (const m of list) {
    const at = `${DOCS}/${m.id}/feature.yaml`;
    for (const p of m.public)
      if (exists(p) && !wanted.has(p))
        out.push(`${at}: nobody imports ${p}; take it off "public"`);
    const real = uses.get(m.id)!;
    for (const id of real)
      if (!m.dependsOn.includes(id)) out.push(`${at}: "dependsOn" lacks ${id}`);
    for (const id of m.dependsOn)
      if (!real.has(id)) out.push(`${at}: it does not use ${id}`);
  }
  return out;
}

/** Every source file is reached from somewhere; one that is not is dead code. */
export function checkUnused(code: Source[]): string[] {
  const used = new Set(code.flatMap((s) => s.imports.map((i) => i.to)));
  return code
    .map((s) => s.file)
    .filter(
      (f) =>
        !used.has(f) &&
        !isTest(f) &&
        !f.endsWith(".d.ts") &&
        f !== "src/main.ts",
    )
    .map((f) => `${f}: nothing imports it`);
}

export function checkSize(code: Source[], { lines }: Rules): string[] {
  const out: string[] = [];
  for (const s of code) {
    const was = lines.ratchet[s.file];
    if (isTest(s.file) || s.lines <= (was ?? lines.fail)) continue;
    out.push(
      `${s.file} has ${s.lines} lines, ${was ? `more than the ${was} it may keep` : `the limit is ${lines.fail}`}: split it`,
    );
  }
  for (const file of Object.keys(lines.ratchet)) {
    const s = code.find((x) => x.file === file);
    if (!s || s.lines <= lines.fail)
      out.push(
        `docs/architecture/structure.yaml: ${file} needs no exception now`,
      );
  }
  return out;
}

const NAME = /^[a-z0-9]+(-[a-z0-9]+)*(\.(test|d))?\.[a-z]+$/;

function checkFiles(list: Manifest[], r: Rules): string[] {
  const out: string[] = [];
  for (const f of gitFiles("src", "tools/cli"))
    if (!NAME.test(path.posix.basename(f)))
      out.push(`${f}: file names are lower-case with dashes`);

  const known = new Set([
    ...r.generalPlaytests,
    ...list.flatMap((m) => m.playtests),
  ]);
  for (const f of gitFiles("tools/playtest")) {
    const name = path.posix.basename(f, ".mjs");
    if (f.endsWith(".mjs") && name !== "lib" && !known.has(name))
      out.push(`${f}: no feature.yaml lists it under "playtests"`);
  }
  for (const f of gitFiles("public/assets")) {
    if (!f.endsWith(".glb")) continue;
    const blend = f
      .replace("public/assets", "blender")
      .replace(/glb$/, "blend");
    if (!exists(blend)) out.push(`${blend} is missing: ./game models make`);
  }
  return out;
}

/** Everything docs/architecture/structure.md asks for. */
export function checkStructure(): string[] {
  const list = manifests();
  const code = sources();
  const r = rules();
  return [
    ...checkManifests(list, code),
    ...checkBoundaries(list, code),
    ...checkUnused(code),
    ...checkSize(code, r),
    ...checkFiles(list, r),
    ...staleDocs(list),
  ];
}
