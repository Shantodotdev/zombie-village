import fs from "node:fs";
import path from "node:path";
import { type Command, Fault, flag, ROOT, refuseRest, show } from "../lib.ts";

const blender = (script: string, args: string[]) =>
  show(process.env.BLENDER ?? "blender", [
    ...["-b", "--factory-startup", "--python-exit-code", "1"],
    ...["--python", `tools/blender/${script}`, "--", ...args],
  ]);

export const models: Command = {
  name: "models",
  usage: "models to-game <blend files...> | make [words...]",
  summary:
    "Put edited Blender files back into the game, or make one for each model that has none.",
  run(args) {
    const [what, ...rest] = args;
    if (what === "make") return { ok: blender("make_blends.py", rest) };
    if (what !== "to-game") throw new Fault(`usage: ./game ${this.usage}`);
    if (!rest.length) throw new Fault("name the .blend files");
    for (const f of rest)
      if (!fs.existsSync(path.resolve(ROOT, f)))
        throw new Fault(`${f}: no such file`);
    return { ok: blender("to_game.py", rest) };
  },
};

export const pictures: Command = {
  name: "pictures",
  usage: "pictures shrink [--dry <folder>]",
  summary:
    "Make new pictures small enough for the web without a visible loss. Run it after painting.",
  run(args) {
    if (args.shift() !== "shrink")
      throw new Fault(`usage: ./game ${this.usage}`);
    const dry = flag(args, "dry");
    const out = dry ? args.shift() : undefined;
    if (dry && !out) throw new Fault("--dry needs a folder");
    refuseRest(args);
    // large, and wanted by nothing else: not among the dependencies
    if (!fs.existsSync(path.join(ROOT, "node_modules/sharp")))
      if (!show("npm", ["i", "--no-save", "sharp"]))
        throw new Fault("could not install sharp");
    const more = out ? ["--dry", out] : [];
    return { ok: show("node", ["tools/shrink/shrink.mjs", ...more]) };
  },
};
