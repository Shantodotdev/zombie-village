import fs from "node:fs";
import path from "node:path";
import { type Command, Fault, ROOT, say, show } from "../lib.ts";
import { manifests } from "../structure/repository.ts";
import { ensureServer } from "./dev.ts";

const DIR = "tools/playtest";

/** Every play-test with the first line of its script, which says what it is for. */
function list() {
  const features = manifests();
  return fs
    .readdirSync(path.join(ROOT, DIR))
    .filter((f) => f.endsWith(".mjs") && f !== "lib.mjs" && f !== "shot.mjs")
    .map((f) => {
      const name = f.slice(0, -4);
      const [first] = fs
        .readFileSync(path.join(ROOT, DIR, f), "utf8")
        .split("\n");
      return {
        name,
        summary: first!.replace(/^\/\/\s*/, ""),
        features: features
          .filter((m) => m.playtests.includes(name))
          .map((m) => m.id),
      };
    });
}

export const play: Command = {
  name: "play",
  usage: "play [<name> [arguments...]]",
  summary:
    "Run a play-test: a bot in a real browser. Without a name, list them. Pictures go to .sandbox/shots/.",
  async run([name, ...rest]) {
    const tests = list();
    if (!name) {
      for (const t of tests)
        say(
          `${t.name.padEnd(10)} ${t.summary}  [${t.features.join(", ") || "all"}]`,
        );
      return { ok: true, playtests: tests };
    }
    if (!tests.some((t) => t.name === name))
      throw new Fault(`no play-test "${name}"; ./game play lists them`);
    await ensureServer();
    return { ok: show("node", [`${DIR}/${name}.mjs`, ...rest]) };
  },
};

export const shot: Command = {
  name: "shot",
  usage:
    "shot [--at x,z] [--look yaw,pitch] [--phase day|dusk|night|dawn] [--spawn walker,crawler] [--wait s] [--name n] [--hud]",
  summary:
    "Take one picture of the game from anywhere, with frame rate and errors. Yaw 0 looks north (-Z).",
  async run(args) {
    await ensureServer();
    const at = args.indexOf("--name");
    const name = at < 0 ? "shot" : args[at + 1];
    return {
      // `--look -1,0` would read as two options
      ok: show("node", [`${DIR}/shot.mjs`, ...joined(args)]),
      picture: `.sandbox/shots/${name}.jpg`,
    };
  },
};

function joined(args: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++)
    if (args[i] === "--hud") out.push("--hud");
    else out.push(`${args[i]}=${args[++i] ?? ""}`);
  return out;
}
