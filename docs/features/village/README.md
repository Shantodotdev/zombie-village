# Village

The houses, barn and sheds with their front doors, fences, well, square fire, lamps, gardens, loose yard things, and the trees, shrubs and rocks around them.

## How it works

- **Build order** (`createVillage`, `src/features/village/village.ts`): `loadMats`, `buildHouses`, `buildFences`, `buildProps`, `buildScatter`, `createNightLights`, `createBonfire`. Each step is wrapped, so one failure does not stop the rest. Only scatter, lights and fire update per frame.
- **Houses are code, not models** (`houses.ts`, `house-parts.ts`, `house-roofs.ts`, `house-mesh.ts`, all in `src/features/village/`): geometry from every building is merged into one mesh per material (`KEYS`). Positions come from `HOUSES` in the ground layout.
- **Front doors** are separate. The builder pushes a `DoorSpec` into `doorSpecs`; `createDoors` (`doors.ts`) later turns each into a `HouseDoor`. `door-wood.ts` (`buildLeaf`) makes the leaf as breakable pieces in one geometry.
- **Door damage** (`HouseDoor.hit`): at the thresholds in `DOOR.stages` boards crack, get stove in or the upper hinge tears out; at zero health `smash`. `write` rebuilds the index and vertices from the pieces still there. Thrown pieces are rigid bodies until `freeze` merges them. `mend` nails boards on, `repair` restores it.
- **Arrows and fire** (`HouseDoor.arrow`, called by the arrows): an arrow takes `DOOR.arrow`; a burning one sets the door alight (`DOOR.burn`), which spreads flames, chars the wood and eats health. `mend` and `repair` put it out.
- **Lamps** (`lights.ts`): a fixed pool of point lights moves to the lamps nearest the camera; halos and cores show all lamps. `tend` marks a lamp as seen to.
- **Failing lamps** (`unrest.ts`): the horror code sets `unrest.level`, `dip` and `night`; `lampMood` turns them into brightness for lamps and windows.
- **Scatter** (`scatter.ts`): `buildScatter` places trees, bushes, pebbles, rocks and ground cover from seeded streams; `NearField` and `buildCover` redraw only what is near the player.
- **Loose things** (`props.ts`): `StaticProps` draws each model id instanced. Ids listed in `MOVABLE` (`src/features/physics/movables.ts`) are handed to physics.
- **Square fire** (`bonfire.ts`): lit at dusk. `fireHeat` tells other features how high it burns.
- **Stand-ins** (`fallback.ts`): procedural models when a file is missing.

## Rules that must hold

- About half of the lamps go out in the night, but the player never sees nothing: decided by the owner (`alive` in `unrest.ts`).
- Never add or remove a light while playing: that recompiles every shader. Set intensity to zero instead (`lights.ts`, `bonfire.ts`).
- Arrows never hang in the air. When door pieces or boards go, `letArrowsGo` emits `solid-gone`, and `write` drops the geometry's `boundsTree`. Keep both.
- Every Blender or picture asset needs a licence that allows its use, listed in the CREDITS files; every model has a Blender file.
- Random streams are seeded and ordered. Adding or removing a draw in a stream moves everything placed after it. New things get their own seed, as scatter does. The river test (`onRiver`) is asked only after a plant has drawn its numbers.
- House colliders, fences, trees and rocks are registered in `ctx.collision`, and walking routes are built from them. A solid thing without a collider is walked through.
- Keep the space in front of doors clear (`doorway` in `scatter.ts`): people and zombies must get through.
- `ctx.solidMeshes` is what arrows stop on. Ivy and movable props are left out on purpose.
- `houseMats` is cached and shared by all buildings. A change to one material shows on every house.
- Window shaders tell houses apart by position and read `houseLit` by index in `HOUSES`. The villagers darken a home through it.
- The order of `HOUSES` is used by villager homes, doors (`Doors.of`), house seeds and `houseLit`.
- `props.ts`, `house-mats.ts` and others build shader patches with `onBeforeCompile`; keep `customProgramCacheKey` distinct for distinct shader code.
- Glass in loaded models is made plain blended glass (`cheapGlass`): transmission would render the scene twice.
- `unrest` changes only brightness.
- `lights.ts` patches `THREE.ShaderChunk` at import time, which changes the falloff of every point light in the game.

## Tuning

- `DOOR` and `SLAM_AT` in `src/features/village/doors.ts`: door health, damage stages, swing.
- `NIGHT` in `src/features/village/lights.ts`: light count, strength, window glow, the player's night fill.
- `SCATTER` in `src/features/village/scatter.ts`: plant and rock counts, draw distances.
- `FIRE` in `src/features/village/bonfire.ts`: the square fire.
- `buildProps` in `src/features/village/props.ts`: what stands where.
- `HOUSES`, `GARDENS`, `PATHS`, `SQUARE` live in `src/features/ground/layout.ts`.

## Checking a change

- `./game play burst`: a door goes down and those inside run.
- `./game play mend`: a beaten door is mended with `E`.
- `./game play raid`: the dead beat on a home until a door gives way.
- There is no play-test for scatter, props or lamps; use `./game shot`.

<!-- structure:code-map:start (generated from feature.yaml) -->

## Where the code is

- **Code:** `src/features/village/`
- **Play-tests:** `./game play burst`, `./game play mend`, `./game play raid`

**Other features may import:** `src/features/village/bonfire.ts`, `src/features/village/doors.ts`, `src/features/village/house-mats.ts`, `src/features/village/house-mesh.ts`, `src/features/village/house-parts.ts`, `src/features/village/house-roofs.ts`, `src/features/village/lights.ts`, `src/features/village/unrest.ts`, `src/features/village/util.ts`, `src/features/village/village.ts`.

**Uses:** [Fire, smoke and impacts](../effects/README.md), [Ground](../ground/README.md), [Physics](../physics/README.md), [Trees and grass](../plants/README.md), [Player](../player/README.md), [River, pond, bridge and mill](../river/README.md).

**Used by:** [Horror](../horror/README.md), [Trees and grass](../plants/README.md), [River, pond, bridge and mill](../river/README.md), [Villagers](../villagers/README.md), [Bow and knife](../weapons/README.md).

**Big files (search them, don't read them whole):**

- `src/features/village/props.ts`: Instanced yard things, well, woodpiles, lamp posts, vegetable gardens. Search StaticProps, wellMesh, woodpile, lampPost, buildProps, buildGardens.
- `src/features/village/scatter.ts`: Seeded placement of trees, bushes, pebbles, rocks, ground cover. Search SCATTER, NearField, blocked, doorway, buildScatter, buildCover.
- `src/features/village/house-parts.ts`: Parts shared by buildings. Search wallShell, windowUnit, doorUnit, timberFrame, plinth, chimney, boardWall, ivy.
- `src/features/village/houses.ts`: Assembles each building, colliders, merged meshes, door specs, hay bales. Search buildCottage, buildShed, buildBarn, buildHouses, addLantern.
- `src/features/village/doors.ts`: Front door behaviour and breaking. Search DOOR, HouseDoor, hit, mend, repair, smash, letArrowsGo, write, createDoors.
- `src/features/village/house-roofs.ts`: Roofs and porch. Search tilePlane, tiledRoof, thatchedRoof, boardedRoof, porch.
- `src/features/village/util.ts`: Seeded random, MeshBuilder, shared village materials, model loading, wind sway. Search mulberry32, MeshBuilder, loadMats, loadModelFile, applySway, getModel.
- `src/features/village/house-mesh.ts`: Geometry builder for buildings. Search class HouseMesh, beam, quad, tube, blade, noise3.

<!-- structure:code-map:end -->
