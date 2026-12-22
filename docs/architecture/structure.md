# Structure

| Folder               | What is in it                                                                  |
| -------------------- | ------------------------------------------------------------------------------ |
| `src/main.ts`        | Loads everything in order and runs the frame loop                              |
| `src/core/`          | What every feature shares: context, events, collisions, asset loading, warm-up |
| `src/features/<id>/` | One feature each, described in `docs/features/<id>/`                           |
| `public/assets/`     | Models, pictures and sounds as the game loads them                             |
| `blender/`           | The Blender file of every model, laid out like `public/assets/`                |
| `tools/<what>/`      | Scripts that make assets                                                       |
| `tools/playtest/`    | Play-tests: bots in a real browser                                             |
| `tools/cli/`         | The `./game` command                                                           |
| `docs/`              | [Everything written down](../README.md)                                        |
| `.sandbox/`          | What the tools leave behind: pictures, logs, browser profiles. Not in git      |
| `raw-assets/`        | Untouched downloads, on the owner's computer only. Not in git                  |

## Manifests

`docs/features/<id>/feature.yaml` says what belongs to a feature:

| Field       | Meaning                                                                  |
| ----------- | ------------------------------------------------------------------------ |
| `id`        | Name of its folder under `src/features/` and `docs/features/`            |
| `name`      | Its title in the docs                                                    |
| `summary`   | One line for the index: what it is to the player                         |
| `public`    | Files that other features, `src/core` and `src/main.ts` may import       |
| `dependsOn` | Features whose public files it imports                                   |
| `assets`    | What it shows or plays, under `public/assets/`                           |
| `tools`     | The scripts that make those assets                                       |
| `playtests` | Play-tests that exercise it, by name                                     |
| `bigFiles`  | Files to search rather than read, each with a note on what to search for |

`./game structure docs` writes the **Where the code is** part of each feature's README and the index from these files. Never edit those parts by hand.

## What the check enforces

`./game structure check` is part of `./game check` and of the checks on GitHub. It fails when:

- a feature has no manifest or README, or a manifest names something that is not there;
- code imports a file of another feature that is not under its `public`, or a file is `public` and nobody imports it;
- `dependsOn` is not exactly what the code imports;
- `src/core` imports code from a feature (types are fine);
- nothing imports a source file;
- a source file is longer than the limit in `structure.yaml`. Files that were longer when the rule began are listed there with their length: they may shrink, never grow;
- a file in `src/` or `tools/cli/` is not named in lower case with dashes;
- a play-test is listed nowhere;
- a `.glb` in `public/assets/` has no `.blend` in `blender/`;
- the generated docs are out of date.

When a private file is needed elsewhere, first ask whether an event or a field of `GameContext` would do. If not, add it to `public` on purpose.
