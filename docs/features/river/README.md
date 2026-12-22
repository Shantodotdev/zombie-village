# River, pond, bridge and mill

The wide river south of the village, the pond, the timber bridge on stone piers and the water mill, with the plants, stones, wildlife and sound of the water.

## How it works

- **Ground first.** The course, width, bed, banks and current are not here. They belong to [Ground](../ground/README.md) (`RIVER` in `src/features/ground/layout.ts`, `river-shape.ts`, `river-bed.ts`, `current.ts`). This feature draws water over that shape and builds things on it.
- **One water level.** `createWater` in `src/features/river/water.ts` builds the pond mesh, then the river from `createRiverSurface` (`river-surface.ts`). Both lie at `ground.waterY` and share uniforms, light model and mirror. Their meshes are wider than the water: each fragment shader reads the height texture and discards where the bed is above the level.
- **Water shaders** are patches of `MeshStandardMaterial`. `water-surface.ts` holds the shared `COMMON` and `LIGHTS` chunks and the pond. `river-surface.ts` adds flow, rapids, stone wakes and foam, using per-vertex `course` and `flow` attributes. Rings from feet and arrows come from `rings` in `src/features/effects/impact.ts`.
- **Mirror.** `createPondMirror` (`water-mirror.ts`) registers a `ctx.beforeRender` callback that renders the scene from below the water, cropped to the screen area the water covers. It replaces the terrain with a coarse stand-in, leaves out objects whose names match `SKIP`, and keeps an image for one extra frame while the camera is still.
- **Stones** are computed once by `riverStones()` (`river-stones.ts`). The village scatter places the rock models there, and `createRiverSurface` sends the nearest ones to the shader so the water flows round them.
- **Bridge** (`createBridge`, `bridge.ts`) generates its geometry in code and pushes a `Deck` into `decks` (`src/features/ground/decks.ts`), so that the terrain query and the physics see a floor. Its colliders carry a `span`: piers and abutments block only what is low, rails only what is on the deck.
- **Mill** (`createMill`, `mill.ts`) finds where the wheel clears the bed, then builds the house around that. `mill-wheel.ts` is the turning wheel, `mill-water.ts` the drips and foam, `mill-props.ts` the yard.
- **Lanterns.** Bridge and mill push positions into `riverLamps` (`bridge-lamp.ts`). All of them share one point light, which fades out and moves to the lamp nearest the camera.
- **River life** (`createRiverLife`, `riverlife.ts`) runs mist, trout, heron, drifting leaves, dragonflies and the water sound. It looks up the nearest river point ten times a second. `Threats` (`riverlife-course.ts`) lists who is near, for fish and heron to flee from.

## Rules that must hold

- The river stays wide, deep and strong enough to carry the player away. The owner asked for a real river.
- Start-up order in `src/main.ts`: terrain before water (`getGround` throws otherwise), village before the mill (the mill borrows the `house_glass1` material), bridge before physics (physics reads `decks`).
- Water meshes keep names that match `SKIP` in `water-mirror.ts` (`pond`, `pond_river`, `mill_pond_foam`). Otherwise the water is drawn into its own mirror.
- A group that holds a light must not match `SKIP`. Hiding a light changes the light count and three rebuilds every shader.
- Keep the single shared lantern light. One light per lamp costs the same shader rebuild if the count changes, and frame time.
- The pond mesh named `pads` is read by `src/features/animals/poultry.ts`, so renaming it breaks the ducks' lily pads.
- `uReflK` is replaced for the river (`mirror.riverStrength`). A new uniform added to `uniforms` in `createWater` reaches both surfaces, and must also be added to `WaterUniforms`.
- The ripple speed in the `river-surface.ts` shader mirrors `src/features/ground/current.ts`. Change both, or the water looks faster or slower than it pushes.
- `riverStones()` leaves the bridge and the mill wheel free, and `openBank` (`river-plants.ts`) keeps reeds off both. The village scatter uses `openBank` too.
- The plants and stones use seeded random numbers (`mulberry32`, `hash2`). An extra draw in a loop moves everything placed after it.
- `nearest`, `placeAt` and `Threats` write into given objects and fixed arrays. They run during play, so do not add allocations there.
- Parts of river life are wrapped in `try`, so a broken one is only logged (`[river life] ... left out`). Read the console after a change.

## Tuning

- Course, width, depth, pond, bridge and mill position: `RIVER`, `POND`, `BRIDGE`, `MILL` in `src/features/ground/layout.ts`.
- Strength of the current: `MEAN` in `src/features/ground/current.ts`.
- Wheel size and speed: `WHEEL` in `src/features/river/mill-wheel.ts`.
- Bridge height and piers: `CROWN`, `SPANS` in `bridge.ts`.
- Mirror range: `FAR`, `RIVER_FAR` in `water-mirror.ts`.
- Water colour and foam: `COMPOSE` and `SURFACE` in `water-surface.ts` and `river-surface.ts`.
- Trout and heron: `SHOALS`, `SCARE` in `riverlife-fish.ts`; `SHY` in `riverlife-heron.ts`.

## Checking a change

- `./game play river swim`: depth, current and width along the river, drifting under the bridge, swimming across, walking over the bridge.
- `./game play river cross`: the dead crossing the water, then their bodies in it.
- `./game play river look`: pictures of rapids, both ends of the river and the surroundings.
- `./game play flow player`: how the current carries the player, swimming upstream, reaching the bank, the still pond.
- `./game play flow things`: zombies wading, then their bodies carried off.

<!-- structure:code-map:start (generated from feature.yaml) -->

## Where the code is

- **Code:** `src/features/river/`
- **Play-tests:** `./game play river`, `./game play flow`

**Other features may import:** `src/features/river/bridge.ts`, `src/features/river/mill.ts`, `src/features/river/river-plants.ts`, `src/features/river/river-stones.ts`, `src/features/river/riverlife.ts`, `src/features/river/water.ts`.

**Uses:** [Audio](../audio/README.md), [Fire, smoke and impacts](../effects/README.md), [Ground](../ground/README.md), [Player](../player/README.md), [Village](../village/README.md).

**Used by:** [Village](../village/README.md).

**Big files (search them, don't read them whole):**

- `src/features/river/mill.ts`: The mill building, wheel mount, yard and colliders in createMill; search for heights, openings, stone ground floor, half-timbered, sack hoist, wheel, miller's yard, colliders
- `src/features/river/bridge.ts`: The bridge, its deck and colliders in createBridge; search for decks.push, planks, frame underneath, rails, stonework, piers, lantern post

<!-- structure:code-map:end -->
