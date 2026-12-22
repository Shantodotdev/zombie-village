# The `./game` command

One command for everything that is not playing. `./game help` lists it all. `--json` anywhere makes a command print one object with `ok` and its findings, and nothing else. It ends with 0 when all is well, 1 when something was found, and 2 when it was called wrongly.

It needs `npm ci` and nothing else. On Windows run `node tools/cli/game.ts …`.

```bash
./game check                         # structure, types, lint, format
./game check src/features/sky/*.ts   # lint and format only these files
./game format src/main.ts
./game test                          # unit tests
./game test river                    # only the files with "river" in their path

./game shot                          # one picture of the village by day
./game shot --phase night --at 12,30 --look 1.6,-0.1 --spawn crawler --name crawler
./game play                          # list the play-tests
./game play raid                     # run one

./game dev --detach                  # start the server and return
./game dev status
./game dev down                      # stops only a server that ./game started

./game structure docs                # write the generated parts of the docs
./game new feature weather
./game models to-game blender/villagers/tomas.blend
./game models make                   # Blender files for new models
./game pictures shrink
./game build
```

`play` and `shot` start the server when none is running, and leave it running.

## Adding a command

A command is an object in `tools/cli/commands/` with `name`, `usage`, `summary` and `run(args)`, listed in `tools/cli/game.ts`. Print with `say()` so that `--json` stays clean, return what was found, and throw a `Fault` with a sentence for whoever called it wrongly. Node runs these files directly: write only TypeScript that can be stripped (no `enum`, no parameter properties), and import with the `.ts` ending.
