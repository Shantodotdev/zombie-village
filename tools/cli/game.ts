import { build, format, test } from "./commands/basics.ts";
import { check } from "./commands/check.ts";
import { dev } from "./commands/dev.ts";
import { models, pictures } from "./commands/assets.ts";
import { newFeature, structure } from "./commands/structure.ts";
import { play, shot } from "./commands/play.ts";
import { type Command, Fault, flag, hush } from "./lib.ts";

const commands: Command[] = [
  dev,
  check,
  test,
  play,
  shot,
  format,
  structure,
  newFeature,
  models,
  pictures,
  build,
];

function help(json: boolean): void {
  if (json) {
    const list = commands.map(({ name, usage, summary }) => ({
      name,
      usage: `./game ${usage}`,
      summary,
    }));
    return console.log(JSON.stringify({ ok: true, commands: list }));
  }
  console.log("Usage: ./game <command> [--json]\n");
  for (const c of commands) console.log(`  ${c.usage}\n      ${c.summary}`);
  console.log("\ndocs/guides/cli.md has examples.");
}

const args = process.argv.slice(2);
const json = flag(args, "json");
if (json) hush();
const name = args.shift() ?? "help";

try {
  if (name === "help" || name === "--help") help(json);
  else {
    const command = commands.find((c) => c.name === name);
    if (!command) throw new Fault(`no command "${name}"; see ./game help`);
    const result = await command.run(args);
    if (json) console.log(JSON.stringify(result));
    process.exitCode = result.ok ? 0 : 1;
  }
} catch (err) {
  if (!(err instanceof Fault)) throw err;
  if (json) console.log(JSON.stringify({ ok: false, error: err.message }));
  else console.error(err.message);
  process.exitCode = 2;
}
