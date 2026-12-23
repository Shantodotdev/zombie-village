# Horror

What makes the night worse as it goes on: banks of thick fog, figures far out in the fields, a watcher that is gone when approached, crows bursting from the grass, far lightning, and staged sounds and frights.

## How it works

- **Director.** `createHorror` (`src/features/horror/horror.ts`) decides what happens when. `ctx.time.horror` (0 to 1, computed in `src/features/sky/time-of-day.ts`) sets the pace.
- **Turns of the night.** `TURNS` shows notices (and rings the bell) at fixed shares of the night. They are skipped, not made up for, if the clock jumps.
- **Voices and scares.** Two lists of `Event`s with `from` (horror needed) and `weight`. `pick` chooses one that is not the last one; `run` returns false when it cannot happen here. Scares wait while there is a fight (`dread.level`); the figures do not.
- **Lamps.** It writes `unrest` (`src/features/village/unrest.ts`): the level, and a dip that sinks every lamp. The village draws it.
- **Fog.** `fogBank.thick` and `updateFog` (`src/features/horror/fog-bank.ts`). It comes early in the night, stays until dawn and grows denser with the night's progress; over 1 only the air gets denser. `src/features/sky/environment.ts` reads `thick` every frame.
- **Figures in the fog.** `createShades` (`shades.ts`) builds them from the human zombie models with stretched bones, horns and spines. All night in the fog `appear` picks open land in sight of the player; mostly they stand, some walk slowly across, then they fade. The walk clip is slowed to their size (`SHADES.stride`), so the feet do not slide. `update` also removes them when someone comes near or the fog lifts.
- **Watcher.** `createWatcher` (`watcher.ts`): a single dark shape placed outside the view, gone when the player looks away again or comes close.
- **Crows.** `createCrows` (`crows.ts`): one instanced draw, animated entirely in its shader.
- **By day.** The system calms: `reset` clears everything, fog lifts, lamps steady.

## Rules that must hold

- Fear comes from fog, sound, failing lamps and the unexpected, not from loud noises (`docs/GAME.md`).
- The figures appear only in thick fog at night, far out in the fields, never near the houses (`docs/GAME.md`). `LAND`, `SHADES.home` and `good` keep them out there.
- They keep coming all night, fight or no fight (`docs/GAME.md`).
- They tower over people and are almost human, but part monster. They mostly stand, do nothing, are gone before long, and nobody is there when the player arrives (`docs/GAME.md`). Keep `SHADES.shy`, no hit proxies, no damageable entry.
- Neither figures nor watcher may be hit or shown on the map.
- Their materials turn scene fog off so the outline holds; `shades.update` colours them from the fog colour instead.
- Per figure the order is `warp.undo`, `mixer.update`, `warp.bend`. The mixer only rewrites bones whose value changes, so without `undo` the bending piles up. `place` calls `undo` too.
- The figures load `zombies/human/human_<who>.glb` and rely on its bone names and its `walk` and `idle` clips. A change in `tools/zombies` affects them.
- `environment.ts` imports `fog-bank.ts`, and `horror.ts` reaches into sky, village and audio. `fog-bank.ts` is module state: `liftFog` must run on restart.
- Horror is created after doors and villagers (`src/main.ts`) and reads both through `ctx`.
- A scare that cannot happen must return false, so it is retried soon and not counted as the last one.

## Tuning

- What happens, from which point of the night and how often: `voices`, `scares`, `TURNS`, `FOGGY` and the timers in `horror.ts`.
- Fog timing: `FOG` in `fog-bank.ts`. How it looks: `src/features/sky/environment.ts`.
- Figures: `SHADES`, `SHAPES`, `LAND` in `shades.ts`.
- Watcher distances and patience: `NEAR` and `createWatcher` in `watcher.ts`. Crows: `COUNT`, `LIFE` in `crows.ts`.

## Checking a change

- `./game play figures <0..1 of the night> <prefix> x,z,yawDeg ...`: calls the fog and takes pictures of the figures from the given places; prints where each is on screen.
- Nothing else here has a listed play-test. With `?debug`, `window.__horror` has `run(name)`, `bolt`, `turn`, `fog`, `crows`, `watcher` and `shades` to trigger things by hand; `./game shot` takes a picture.

<!-- structure:code-map:start (generated from feature.yaml) -->

## Where the code is

- **Code:** `src/features/horror/`
- **Play-tests:** `./game play figures`

**Other features may import:** `src/features/horror/fog-bank.ts`, `src/features/horror/horror.ts`.

**Uses:** [Audio](../audio/README.md), [Ground](../ground/README.md), [Sky and light](../sky/README.md), [Village](../village/README.md).

**Used by:** [Sky and light](../sky/README.md).

<!-- structure:code-map:end -->
