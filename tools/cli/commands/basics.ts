import {
  type Command,
  Fault,
  flag,
  gitFiles,
  refuseRest,
  run,
  say,
  show,
} from "../lib.ts";

/** What prettier looks after. Python and shell scripts keep their own shape. */
export const FORMATTED = /\.(ts|mjs|css|json|md|ya?ml)$/;
/** Written by tools, or large tables a formatter would only blow up. */
export const UNFORMATTED = /^(public\/|tools\/assets\/|package-lock)/;

export const toFormat = (files: string[]) =>
  files.filter((f) => FORMATTED.test(f) && !UNFORMATTED.test(f));

export const format: Command = {
  name: "format",
  usage: "format <files...> | --all",
  summary: "Format the given files, or every source file.",
  run(args) {
    const all = flag(args, "all");
    if (!all && !args.length) throw new Fault("name the files, or --all");
    const files = toFormat(all ? gitFiles() : args);
    if (!files.length) throw new Fault("none of these files is formatted");
    const r = run("prettier", ["--write", "--log-level", "warn", ...files]);
    say(r.output || `formatted ${files.length} files`);
    return { ok: r.ok, files: files.length };
  },
};

export const test: Command = {
  name: "test",
  usage: "test [files or words...] [-t <name>]",
  summary: "Run the unit tests (they need no browser), or only some of them.",
  run: (args) => ({ ok: show("vitest", ["run", ...args]) }),
};

export const build: Command = {
  name: "build",
  usage: "build",
  summary: "Build the version to host into dist/, as Vercel does.",
  run(args) {
    refuseRest(args);
    return { ok: show("npm", ["run", "--silent", "build"]) };
  },
};
