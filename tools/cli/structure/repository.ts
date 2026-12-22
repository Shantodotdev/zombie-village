import fs from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { Fault, gitFiles, ROOT } from "../lib.ts";

export const DOCS = "docs/features";
export const CODE = "src/features";

/** docs/features/<id>/feature.yaml. Paths are relative to the root of the repository. */
export interface Manifest {
  id: string;
  name: string;
  /** One line for the index: what it is to the player. */
  summary: string;
  /** Files other features may import. Everything else is private. */
  public: string[];
  /** Features whose public files this one imports. */
  dependsOn: string[];
  /** Models, pictures and sounds it shows or plays. */
  assets: string[];
  /** Scripts that make those assets. */
  tools: string[];
  /** Names of play-tests (tools/playtest/<name>.mjs) that exercise it. */
  playtests: string[];
  /** Files to search rather than read whole. */
  bigFiles: { path: string; note: string }[];
}

export interface Rules {
  lines: { fail: number; ratchet: Record<string, number> };
  /** Play-tests that belong to no single feature. */
  generalPlaytests: string[];
}

const LISTS = ["public", "dependsOn", "assets", "tools", "playtests"] as const;

const read = (file: string) => fs.readFileSync(path.join(ROOT, file), "utf8");
export const exists = (file: string) => fs.existsSync(path.join(ROOT, file));

/** Throws with what is wrong, so that a half-written manifest is noticed at once. */
export function parseManifest(text: string, file: string): Manifest {
  const m = (parse(text) ?? {}) as Partial<Manifest>;
  for (const k of ["id", "name", "summary"] as const)
    if (typeof m[k] !== "string" || !m[k])
      throw new Fault(`${file}: "${k}" is missing`);
  for (const k of LISTS)
    if (!Array.isArray(m[k]) || m[k].some((x) => typeof x !== "string"))
      throw new Fault(`${file}: "${k}" has to be a list (it may be empty)`);
  if (!Array.isArray(m.bigFiles) || m.bigFiles.some((b) => !b?.path || !b.note))
    throw new Fault(`${file}: "bigFiles" has to be a list of path and note`);
  return m as Manifest;
}

export function manifests(): Manifest[] {
  return fs
    .readdirSync(path.join(ROOT, DOCS), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => {
      const file = `${DOCS}/${d.name}/feature.yaml`;
      if (!exists(file)) throw new Fault(`${file} is missing`);
      return parseManifest(read(file), file);
    });
}

export const rules = (): Rules =>
  parse(read("docs/architecture/structure.yaml")) as Rules;

export interface Import {
  from: string;
  to: string;
  /** `import type`: gone once compiled. */
  typeOnly: boolean;
}

const IMPORT =
  /\b(import|export)\s+(type\s+)?[^"';]*?\bfrom\s*"(\.[^"]+)"|\bimport\s*\(?\s*"(\.[^"]+)"|\bURL\(\s*"(\.[^"]+)"/g;

/** The relative imports of one source file. */
export function importsOf(file: string, text: string): Import[] {
  return [...text.matchAll(IMPORT)].map((m) => {
    const target = m[3] ?? m[4] ?? m[5]!;
    const to = path.posix.join(path.posix.dirname(file), target);
    return {
      from: file,
      to: /\.[a-z]+$/.test(to) ? to : `${to}.ts`,
      typeOnly: !!m[2],
    };
  });
}

export interface Source {
  file: string;
  text: string;
  lines: number;
  imports: Import[];
}

export const sources = (): Source[] =>
  gitFiles("src")
    .filter((f) => f.endsWith(".ts"))
    .map((file) => {
      const text = read(file);
      return {
        file,
        text,
        lines: text.split("\n").length - 1,
        imports: importsOf(file, text),
      };
    });

/** The feature a file belongs to, or null for src/core and src/main.ts. */
export const featureOf = (file: string): string | null =>
  file.startsWith(`${CODE}/`) ? file.split("/")[2]! : null;
