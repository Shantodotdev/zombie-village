import { spawnSync } from "node:child_process";
import path from "node:path";

export const ROOT = path.resolve(import.meta.dirname, "../..");
/** Everything the tools leave behind; not in git. */
export const SANDBOX = path.join(ROOT, ".sandbox");

/** What went wrong, in words meant for whoever ran the command. */
export class Fault extends Error {}

/** What a command found: `ok` decides the exit status, the rest is printed with --json. */
export interface Result {
  ok: boolean;
  [detail: string]: unknown;
}

export interface Command {
  name: string;
  /** How to call it, after `./game`. */
  usage: string;
  summary: string;
  run(args: string[]): Promise<Result> | Result;
}

/** Text for people; silent while --json is on. */
let quiet = false;
export const hush = () => (quiet = true);
export const say = (text: string) => {
  if (!quiet) console.log(text);
};

/** Takes `--name value` (or `--name`) out of the arguments. */
export function option(args: string[], name: string): string | undefined {
  const at = args.indexOf(`--${name}`);
  if (at < 0) return undefined;
  const value = args[at + 1];
  if (value === undefined || value.startsWith("--"))
    throw new Fault(`--${name} needs a value`);
  args.splice(at, 2);
  return value;
}
export function flag(args: string[], name: string): boolean {
  const at = args.indexOf(`--${name}`);
  if (at >= 0) args.splice(at, 1);
  return at >= 0;
}
export function refuseRest(args: string[]): void {
  if (args.length) throw new Fault(`not understood: ${args.join(" ")}`);
}

export interface Ran {
  ok: boolean;
  output: string;
}

/** Runs a program of node_modules/.bin, or any other, and keeps what it printed. */
export function run(program: string, args: string[]): Ran {
  const bin = path.join(ROOT, "node_modules/.bin");
  const r = spawnSync(program, args, {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 1 << 28,
    env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` },
  });
  if (r.error) throw new Fault(`${program}: ${r.error.message}`);
  return { ok: r.status === 0, output: (r.stdout + r.stderr).trim() };
}

/** The same with its output going straight to the terminal. */
export function show(program: string, args: string[]): boolean {
  const bin = path.join(ROOT, "node_modules/.bin");
  const r = spawnSync(program, args, {
    cwd: ROOT,
    stdio: quiet ? "ignore" : "inherit",
    env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` },
  });
  if (r.error) throw new Fault(`${program}: ${r.error.message}`);
  return r.status === 0;
}

/** Files git knows or would add, relative to the root, that still exist. */
export function gitFiles(...where: string[]): string[] {
  const r = run("git", [
    ...["ls-files", "--cached", "--others", "--exclude-standard", "--"],
    ...where,
  ]);
  if (!r.ok) throw new Fault(r.output);
  const gone = run("git", ["ls-files", "--deleted", "--", ...where]).output;
  const missing = new Set(gone.split("\n"));
  return [...new Set(r.output.split("\n"))].filter((f) => f && !missing.has(f));
}
