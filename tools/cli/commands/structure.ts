import fs from "node:fs";
import path from "node:path";
import { type Command, Fault, ROOT, refuseRest, say } from "../lib.ts";
import { checkStructure } from "../structure/check.ts";
import { writeDocs } from "../structure/docs.ts";
import { CODE, DOCS, exists, manifests } from "../structure/repository.ts";

export const structure: Command = {
  name: "structure",
  usage: "structure check | docs",
  summary:
    "Check who imports whom, file sizes and manifests; or write the generated feature docs.",
  async run([what, ...rest]) {
    refuseRest(rest);
    if (what === "docs") {
      const written = await writeDocs(manifests());
      say(written.length ? `wrote ${written.join(", ")}` : "all up to date");
      return { ok: true, written };
    }
    if (what !== "check") throw new Fault(`usage: ./game ${this.usage}`);
    const problems = checkStructure();
    say(problems.join("\n") || "ok");
    return { ok: !problems.length, problems };
  },
};

/** `fire-flies` -> `FireFlies`. */
const pascal = (id: string) =>
  id.replace(/(^|-)([a-z0-9])/g, (_, __, c: string) => c.toUpperCase());

export const newFeature: Command = {
  name: "new",
  usage: "new feature <id>",
  summary: "Start a feature: its folder, manifest and README.",
  async run([what, id, ...rest]) {
    refuseRest(rest);
    if (what !== "feature" || !id)
      throw new Fault(`usage: ./game ${this.usage}`);
    if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(id))
      throw new Fault(`"${id}": lower-case words with dashes, please`);
    if (exists(`${CODE}/${id}`) || exists(`${DOCS}/${id}`))
      throw new Fault(`there is a feature ${id} already`);
    const name = id[0]!.toUpperCase() + id.slice(1).replaceAll("-", " ");
    const files = {
      [`${CODE}/${id}/${id}.ts`]: `import type { GameContext, System } from "../../core/types";

/** Called once by src/main.ts while the loading screen is up. */
export async function create${pascal(id)}(ctx: GameContext): Promise<System> {
  return {
    update(dt) {},
  };
}
`,
      [`${DOCS}/${id}/feature.yaml`]: `id: ${id}
name: ${name}
summary: "TODO: what it is to the player, in one line."
public: []
dependsOn: []
assets: []
tools: []
playtests: []
bigFiles: []
`,
      [`${DOCS}/${id}/README.md`]: `# ${name}

TODO: what it does, and the rules it keeps.
`,
    };
    for (const [file, text] of Object.entries(files)) {
      const to = path.join(ROOT, file);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.writeFileSync(to, text);
    }
    await writeDocs(manifests());
    say(
      `made ${Object.keys(files).join(", ")}\nNow load it in src/main.ts and list what that needs under "public".`,
    );
    return { ok: true, files: Object.keys(files) };
  },
};
