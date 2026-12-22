# Rules all code keeps to

What only one feature must know is in [its README](../features/README.md).

## How modules meet

- `GameContext` (`src/core/types.ts`) is handed to every `create…(ctx)`. A module fills the field it owns (terrain, time, player, villagers, …) and reads the others.
- `src/main.ts` loads modules **in an order that matters**: ground, then sky and time, water, grass and houses, bridge and mill, physics, animals, player, weapons, zombies, villagers, horror. What you need from `ctx` must be loaded before you, or be read later, inside `update`. Optional fields (`physics?`, `doors?`, `villagers?`) stay empty when their module failed: always allow for that.
- A module returns a `System` whose `update(dt, time)` runs once a frame, in loading order. While the game is paused only the HUD is updated.
- News goes through `ctx.events`; `src/core/events.ts` lists all of it. Use an event when the sender should not care who listens.
- People, zombies and animals that take up room register with `ctx.crowd`, which keeps them and the player from walking through each other. Walls, trees and fences are colliders in `ctx.collision`.
- What arrows and the knife can hit is in `ctx.damageables`; what stops an arrow is in `ctx.solidMeshes`.

## Space and time

- Units are metres and seconds. Y is up, the ground lies in XZ, north is -Z. Yaw 0 looks to -Z.
- `src/features/ground/layout.ts` is the map: houses, paths, pond, river, bridge, clearings. Everything that must line up reads it.
- Ask `ctx.terrain.heightAt(x, z, y)` for the height, with the height of the feet as `y` near the bridge: it has a deck above and water below.
- `dt` is at most 0.05 s and is 0 while paused. Move things by speed times `dt`, never by a fixed step per frame.
- Chance that shapes the world is seeded, so that every start builds the same village. `Math.random()` is only for what may differ each time.

## Making and showing things

- **Make it while loading.** A material, light or shader variant that first appears during play is compiled then, and the game stalls. What is not in the scene at the start (pooled bodies, effects) goes into `ctx.warm`; `src/core/warmup.ts` draws it once behind the loading screen.
- **Never change how many lights are on.** Three.js builds the number of lights into every shader. Dim a lamp instead of removing it; `src/core/draw-tuning.ts` skips lights that are dark.
- **Do not change a shared material for one object.** Clone it while loading if an object must differ.
- Anything repeated is an `InstancedMesh` or merged. Small things throw no shadow; far things are hidden or simpler.
- Dispose of what no pool takes back. A night is long, and `renderer.info.memory` must not climb.
- Colour pictures are sRGB; normal and roughness maps are not (`ctx.assets.texture(path, srgb)`).

## Loading

- Load through `ctx.assets`: it caches, tries again, compresses pictures for the graphics card, and knows which `.jpg` is a smaller `.webp` by now (`src/core/shrunk.ts`). Always ask for the `.jpg`.
- Every new player downloads every megabyte. Run `./game pictures shrink` on new pictures, and give models only the detail that can be seen.

## Faults

- While loading, `load()` in `src/main.ts` logs a module that throws and goes on without it.
- While playing, each `update` and the whole frame are guarded. The console shows the first twenty errors. A play-test fails on any error on the page.
