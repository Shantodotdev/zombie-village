import { type Command, flag, gitFiles, run, say } from "../lib.ts";
import { checkStructure } from "../structure/check.ts";
import { toFormat } from "./basics.ts";

interface Step {
  name: string;
  problems: () => string;
}

const failed = (r: { ok: boolean; output: string }) =>
  r.ok ? "" : r.output || "failed without a word";

export const check: Command = {
  name: "check",
  usage: "check [files...]",
  summary:
    "Structure, types, lint and formatting. With files, lint and formatting look only at those.",
  run(args) {
    flag(args, "all");
    const files = args.length ? args : gitFiles();
    const code = files.filter((f) => /\.(ts|mjs)$/.test(f));
    const steps: Step[] = [
      { name: "structure", problems: () => checkStructure().join("\n") },
      { name: "types", problems: () => failed(run("tsc", ["-p", "."])) },
      {
        name: "types of the tests",
        problems: () => failed(run("tsc", ["-p", "tsconfig.test.json"])),
      },
      {
        name: "types of the tools",
        problems: () => failed(run("tsc", ["-p", "tools/cli"])),
      },
      {
        name: "lint",
        problems: () => (code.length ? failed(run("oxlint", code)) : ""),
      },
      {
        name: "format",
        problems: () => {
          const list = toFormat(files);
          if (!list.length) return "";
          const r = run("prettier", ["--list-different", ...list]);
          return r.ok ? "" : `run ./game format on:\n${r.output}`;
        },
      },
    ];
    const problems: Record<string, string> = {};
    for (const s of steps) {
      const found = s.problems();
      say(found ? `FAIL ${s.name}\n${found}\n` : `ok   ${s.name}`);
      if (found) problems[s.name] = found;
    }
    return { ok: !Object.keys(problems).length, problems };
  },
};
