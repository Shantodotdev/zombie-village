# HUD, menus and map

Everything drawn over the game: health, stamina, quiver, sun and moon, villagers, messages, the small and full map, and the loading, start, pause and death screens with their settings.

## How it works

- `createHud` in `src/features/hud/hud.ts` builds the HTML into `ctx.uiRoot`. It is created before all other systems, so that it sees their first events.
- It learns the game through events (`arrows-changed`, `weapon-changed`, `phase-changed`, `night-survived`, `wave-started`, `villagers-changed`, `notice`, `zombie-hit`, `zombie-killed`, `player-damaged`, `player-died`) and by reading `ctx.player`, `ctx.time`, `playerStatus` and `weaponStatus` in `update`.
- `update` keeps running while the game is paused. `setScreen` chooses loading, start, pause, death or HUD from the pointer lock and the player's life.
- `src/features/hud/menu.ts` (`createMenu`) holds the screens, controls page, settings and keyboard navigation. An entry with `data-act="play"` lets its click reach `document`, where the player takes the pointer.
- While the start menu is up, `stage` in `hud.ts` sets the time to dusk and a `beforeRender` hook poses the camera. `strike` undoes it on the first play. `?debug` skips this.
- `holdPictures` in `src/features/hud/pictures.ts` loads every picture the style sheet names at the start and keeps it. The browser alone asks for one when it is first shown, and by then the server or the network may be gone (`./game play offline`).
- `src/features/hud/folk.ts` shows the seven villagers and queues news lines; `bad` notices go first.
- `src/features/hud/map.ts` (`createMap`): the ground of both maps is painted once at `game-start` by `paintGround` in `src/features/hud/map-art.ts`. Each frame only draws that picture and stamps marks on it. `learn` refreshes homes and water a few times a second.
- The full map (T) sets `ctx.playing` to false. `covers` tells `src/main.ts` not to render the world behind it. After Esc the map is in `waiting` until a key or click takes the pointer back.
- `src/features/hud/map-route.ts` (`Route`) lays dots to the player's mark, preferring lanes.

## Rules that must hold

- It must look painted, carved or written: no cards, pills, default fonts or dashboard layouts (owner's decision). Shapes are pictures from `public/assets/ui`, made by `tools/ui`.
- The map shows homes in danger and never shows the dead (owner's decision).
- Sound volume can be changed and muted (owner's decision): the settings page and the M key.
- Sizes are in `rem`; the root font size follows the window (`src/features/hud/style.css`). Canvases are sized from it in `fit` (map) and `drawQuiver`.
- `update` runs every frame. Write styles only through `styler`, `fader` and `lamp`, which skip unchanged values. Keep allocations out of `layMarks` and `place`.
- The small map is drawn up to the rate `RATE`; a slower one stutters while turning.
- `Route.aim` computes a whole field and stalls the frame briefly. Call it only when the mark is set.
- The map's `keydown` listener is in the capture phase and stops every key except function keys while the map is open. New key handlers will not hear them.
- Clicks on the settings and controls pages stop propagation, or they would start play.
- `map.ts` reads names from the villager roster, and `GIVES` keys on the job names. `folk.ts` picks a bust by the job name (`TRADES` order matches `folk.webp`).
- `GRAVES` in `map-art.ts` repeats the plot used by the villagers' graves. Move both together.
- `prefers-reduced-motion` turns off shakes and drifting (`REDUCED` and the media query in `style.css`).
- `#vod-*` ids are read by play-tests as well as by the code.

## Tuning

- `RANGE`, `RANGE_RUN`, `LEAD`, `SMALL`, `LARGE`, `LEGEND`, `NAMES` in `map.ts`.
- Colours at the top of `map-art.ts`; `COST` and `GAP` in `map-route.ts`.
- `NAMES_FOR`, `NEWS_FOR` in `folk.ts`.
- `TIPS` and the controls list in `menu.ts`. Keep the controls list true to the key handlers in player and weapons.
- `STAGE` (title view) and the announcement texts in `hud.ts`.
- Layout and colour variables in `style.css`.

## Checking a change

- `./game play volume`: the volume slider, mute and M, and that they are remembered, with pictures of the settings page.
- No play-test covers the HUD in play, the maps or the other screens. Use `./game shot --hud`, or play.

<!-- structure:code-map:start (generated from feature.yaml) -->

## Where the code is

- **Code:** `src/features/hud/`
- **Assets:** `public/assets/ui`
- **Made by:** `tools/ui`
- **Play-tests:** `./game play offline`, `./game play volume`

**Other features may import:** `src/features/hud/hud.ts`.

**Uses:** [Audio](../audio/README.md), [Ground](../ground/README.md), [Player](../player/README.md), [Villagers](../villagers/README.md).

**Big files (search them, don't read them whole):**

- `src/features/hud/map-art.ts`: Canvas painting of the map ground and marks; search paintGround, makeMarks, makeRim, riverPath, GRAVES
- `src/features/hud/map.ts`: Small map and full chart, legend, names, mark placing and map input; search createMap, learn, layMarks, drawSmall, drawChart, NAMES
- `src/features/hud/hud.ts`: HUD markup, event handlers, screens and the per-frame update; search createHud, drawHealth, drawQuiver, setScreen, stage, updateDial

<!-- structure:code-map:end -->
