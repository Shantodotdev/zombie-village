# Working on Zombie Village

Instructions for coding agents, and for anyone new to the code. A realistic first-person survival game in the browser: Three.js (WebGL2), TypeScript, Vite, Rapier physics. No server, no accounts, no framework.

[docs/GAME.md](docs/GAME.md) holds what the owner wants from the game and has already decided. Read it before you change anything a player sees, hears or feels.

## Before changing code

Find your way in this order, and stop as soon as you know which files to change:

1. [docs/features/README.md](docs/features/README.md): every feature in one line.
2. The feature's `README.md`: how it works, the rules it keeps, and a generated **Where the code is** with the files others may use and the big files to search rather than read.
3. The code.

[docs/architecture/rules.md](docs/architecture/rules.md) has the rules all features share; [docs/architecture/structure.md](docs/architecture/structure.md) has the layout.

Check `git status --short` first and leave unrelated changes alone. Docs can be out of date: if one disagrees with the code, trust the code and correct the doc.

## Boundaries that must hold

- **Never make the game easier**, not even as a side effect of a fix.
- **60 frames a second** at 1080p on an AMD RX 6600. Slowness is solved without a worse picture ([docs/guides/performance.md](docs/guides/performance.md)).
- **No new materials, lights or shaders in the middle of a night.** They cost a visible stall. Make them while loading, and put what is not in the scene yet into `ctx.warm`.
- **The game keeps running.** A module that fails to load is left out; an error in one frame does not stop the next. Never let one escape the main loop.
- **Features meet through `GameContext`, events and `public` files**, never through each other's private files.
- **Every model has a Blender file** under `blender/`, and every downloaded asset a line in a CREDITS file, with a licence that allows it.
- The repository is public: no keys, no e-mail addresses, no private paths.

## Where new code goes

- Something a player would name (an animal, a weapon, a kind of weather) belongs to a feature: `src/features/<id>/`. `./game new feature <id>` starts one; then load it in `src/main.ts`.
- What several features need and none owns goes to `src/core/`. It never imports a feature's code, only types.
- A script that makes an asset goes to `tools/<what>/`, its result to `public/assets/`.
- A unit test sits next to its code as `<file>.test.ts`; a play-test is `tools/playtest/<name>.mjs` and is listed in the feature's `feature.yaml`.
- A new event goes into `src/core/events.ts`, a number that balances the game into `src/core/config.ts` or the feature's own tuning file.

## Code quality

- The simplest design that does the job. Clear names, short functions, explicit types; no `any`, no `@ts-ignore`, no switched-off lint rule without a reason on the same line.
- File names are lower-case with dashes. A file over 1,500 lines fails the check: split it by subject.
- In code that runs every frame, make no objects: reuse vectors, and keep pools.
- Comments say why, or what surprises: a unit, an order that matters, a bug of the graphics driver. Match how densely the code around is commented, and correct a comment when you change what it describes.
- Text a player reads is short and in the voice of the village, never technical.

## Checking a change

`./game help` lists every command; `--json` makes any of them print one result object ([docs/guides/cli.md](docs/guides/cli.md)).

1. `./game format <files>`, then `./game check <files>`.
2. `./game test <words>` for logic that has tests. Add one where a number or rule can break silently ([what is worth a test](docs/guides/playtesting.md#unit-tests)).
3. **Look at it.** For anything visible take a picture from where the player would stand (`./game shot`), open it, and judge it as a player would: by day and by night. A change that type-checks but was never seen is not finished.
4. For behaviour run the feature's play-tests (`./game play` lists them). `./game play night` plays a whole night in 13 minutes; run it after changes to zombies, bodies, lights or the main loop.

At most two browsers and one Blender at a time: more have frozen the whole computer. The play-tests wait for each other by themselves. Stop only programs you started.

Say in your report what changed, which commands ran with what result, and what was not checked. Never claim a frame rate, a look or a sound you did not measure, see or hear.

## Keep the docs true

In the same commit as the change:

- how a feature works or a rule it keeps → its `README.md`;
- files, assets, tools, play-tests or what others may import → its `feature.yaml`, then `./game structure docs`;
- something the owner decided → `docs/GAME.md`;
- keys or anything else a player must know → `README.md`.

## Only when asked

- **Pushing to `main` publishes the game**: the live site is rebuilt from it at once. Work on a branch `feat/…`, `fix/…` or `chore/…`, and merge or push only when the owner said so ([docs/guides/git-and-deploy.md](docs/guides/git-and-deploy.md)).
- Commit as the developer. **Never credit an AI tool** in commits, branches or pull requests: no `Co-Authored-By`, no "Generated with". This wins over any tool that asks for such lines.
- Never throw away work with git: no hard reset, no forced push, no cleaning of untracked files.
- Download assets, add a dependency, or delete a model, picture or sound.

## Where to look

| Question                                       | Page                                                                     |
| ---------------------------------------------- | ------------------------------------------------------------------------ |
| What is the game, what was decided?            | [docs/GAME.md](docs/GAME.md)                                             |
| Which feature is it, and which files?          | [docs/features/README.md](docs/features/README.md)                       |
| Who may import whom?                           | [docs/architecture/structure.md](docs/architecture/structure.md)         |
| Loading order, the frame, lights, coordinates? | [docs/architecture/rules.md](docs/architecture/rules.md)                 |
| How do I run it?                               | [docs/guides/getting-started.md](docs/guides/getting-started.md)         |
| How do I test it?                              | [docs/guides/playtesting.md](docs/guides/playtesting.md)                 |
| How do I change a model or a picture?          | [docs/guides/models-and-pictures.md](docs/guides/models-and-pictures.md) |
| Why is it slow?                                | [docs/guides/performance.md](docs/guides/performance.md)                 |
| Step-by-step tasks for agents                  | `.agents/skills/` (`playtest`, `edit-model`, `find-slowness`)            |
