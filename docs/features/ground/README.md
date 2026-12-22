# Ground

The map itself: where everything stands, the shaped and painted terrain, the river's course, bed and current, and what carries a body.

## How it works

- **Layout** (`src/features/ground/layout.ts`) is the single list of places: houses, pasture, gardens, field, pond, river, bridge, mill, paths, square, spawns, clearings. Units are metres, +x east, -z north.
- **Height** is analytic: `groundHeightBase` (`ground.ts`) makes noise hills, flattens fields, houses and square, digs the pond and sinks the paths, then `carveRiver` (`river-bed.ts`) cuts the river valley.
- **Baked once.** `buildGround` samples it into a 1 m grid and makes the normals, height texture, two splat maps (`bakeSplats`) and a tiling noise texture. Everyone reads these through `getGround()`.
- **Mesh and query.** `createTerrain` (`terrain.ts`) builds culled chunks with one splat-blended material and sets `ctx.terrain`: `heightAt`, `normalAt`, `waterAt`.
- **Splat channels.** A: dirt, mud, forest, tilled soil. B: pasture, river gravel, furrow. The terrain shader and the grass read them.
- **River shape.** `RIVER_LINE` (`river-shape.ts`) is a spline sampled about every metre; `riverAt` finds where a point lies relative to it. `bankAt` adds the wandering shore line and whether it is an inner or outer bank.
- **Current and floating.** `currentAt` (`current.ts`) gives the water's velocity. `footing` (`afloat.ts`) gives the height a body stands or floats at. Player, zombies, villagers and physics use these.
- **Decks** (`decks.ts`) are raised floors such as the bridge. `heightAt(x, z, y)` answers with the deck unless the feet at `y` are below it.

## Rules that must hold

- Real scale in metres, physically based materials, no pure black, nothing that visibly repeats. The terrain shader mixes rotated samples and noise for this.
- The river stays wide, deep and strong enough to carry the player away.
- `createTerrain` runs first. `getGround()` throws before it.
- `layout.ts` is shared by nearly every feature. Moving a place changes the terrain, the splat maps, the scatter, the map and routes at once.
- The `x` values of `RIVER.pts` must keep growing, and the course must not turn steeper than about 45 degrees. `riverAt` and `courseZ` search by `x`.
- `riverAt` returns `null` beyond its reach (`REACH`). Handle it.
- Heights of the pond, fields and houses are computed when the modules load (`WATER_Y`, `HOUSE_H` and others). The river uses the pond's water level.
- The order of the steps in `groundHeightBase` matters: later ones override earlier ones.
- `heightAt` adds the furrows on top of the grid. The mesh and the GLSL `groundH` do not; the furrows there are only shading.
- `GROUND_GLSL` in `glsl.ts` must sample the height grid the same way as `heightAt`, or grass and water edges float.
- The pool noise in `carveRiver` (seed 23) is repeated in `src/features/river/river-stones.ts` to put stones at the riffles. Change both.
- All noise is hashed from fixed seeds, so the map is the same every time. Keep `Math.random` out of it.
- `currentAt` writes into the object passed in and says nothing about whether there is water; ask `waterAt` first. `riverAt` creates an object on each call.
- Shader patches check their chunks with `chunksPresent`. If one is missing, the material stays unpatched and only a warning is logged.
- The terrain mesh group is named `terrain`; the water mirror skips it by name and draws its own coarse land.

## Tuning

- Places and sizes: `src/features/ground/layout.ts`.
- Hills: `rawBase` in `ground.ts`. Furrows: `FURROW_PERIOD`, `FURROW_AMP`.
- River banks, bed and gravel: `carveRiver` and `riverCover` in `river-bed.ts`. Width variation: `build` in `river-shape.ts`.
- Current: `MEAN` in `current.ts`.
- Ground colours and textures: `FRAG_MAP` and `LAYERS` in `terrain.ts`; pebbles in `pebbles.ts`.
- Deck headroom: `UNDER` in `decks.ts`.

## Checking a change

- `./game play flow player`: depth and current along the river, being carried, swimming, reaching the bank, the bridge, the pond.
- `./game play flow things`: zombies wading and bodies carried off.
- For the look of the terrain use `./game shot --at x,z --look yaw,pitch`.

<!-- structure:code-map:start (generated from feature.yaml) -->

## Where the code is

- **Code:** `src/features/ground/`
- **Play-tests:** `./game play flow`

**Other features may import:** `src/features/ground/afloat.ts`, `src/features/ground/current.ts`, `src/features/ground/decks.ts`, `src/features/ground/glsl.ts`, `src/features/ground/ground.ts`, `src/features/ground/layout.ts`, `src/features/ground/noise.ts`, `src/features/ground/river-bed.ts`, `src/features/ground/river-shape.ts`, `src/features/ground/terrain.ts`.

**Used by:** [Animals](../animals/README.md), [Horror](../horror/README.md), [HUD, menus and map](../hud/README.md), [Physics](../physics/README.md), [Trees and grass](../plants/README.md), [Player](../player/README.md), [River, pond, bridge and mill](../river/README.md), [Sky and light](../sky/README.md), [Village](../village/README.md), [Villagers](../villagers/README.md), [Zombies](../zombies/README.md).

<!-- structure:code-map:end -->
