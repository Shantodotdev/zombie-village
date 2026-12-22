# Trees and grass

The trees, bushes and grass. This feature builds them and controls their detail; where the trees stand is decided by the village feature (`src/features/village/scatter.ts`).

## How it works

- **Tree species** are generated at load by `buildFoliage` (`src/features/plants/trees.ts`): `broadleaf` (skeleton from `growSkeleton`) and `spruce` give leaf sprays and branch meshes. `bakeCard` renders each species into a picture for far away.
- **Levels of detail.** A `TreeField` holds all trees of one kind as instanced meshes: four leaf meshes, three wood meshes and the cards. `assign` hands each tree to the meshes its distance needs, nearest first. `TreeDetail.update` does this one field per frame, or all at once after a jump.
- **No popping.** Sprays shrink one by one in the vertex shader (`SPRAY_VS`), branches and cards dissolve into each other per pixel (`DISSOLVE_FS`). Distances are "seen" metres, scaled by how crowded the forest is and by zoom (`treeEye`).
- **Shared helpers** used by the village scatter: `foliageMaterial` for leaf models and `shrinkAway` to fade instanced plants and stones out with distance.
- **Grass** (`createGrass`, `grass.ts`) has no placement on the CPU. Each blade is an instance whose position, size, colour and wind come from a hash of its grid cell. Height comes from the terrain height texture, the places without grass from the splat maps.
- **Grass packing.** `surveyCells` marks once which cells can grow grass. `pack`, a `ctx.beforeRender` callback, sorts the visible cells into the distance `BANDS` when the camera has moved or turned. A last layer draws flowers.
- **Wind** in the trees uses `applySway` and `windTime` from `src/features/village/util.ts`; the village advances `windTime`. Grass uses `WIND_GLSL` from `src/features/ground/glsl.ts`.

## Rules that must hold

- Nothing about a tree or the grass may jump as the player walks. Keep the sprays ranked, the bands morphing and the dissolve thresholds complementary. Nothing may visibly repeat.
- 60 frames a second at 1080p on the owner's graphics card, without making the picture worse. Grass and trees are a large part of the frame.
- All leaf levels share one set of vertex attributes and differ only in index. Changing an attribute changes every level.
- The shadow pass of the leaves narrows the draw range (`onBeforeShadow`) and restores it after. It relies on the sprays being sorted by rank.
- `TreeField.assign` must add `spare` for how far the player moves before the next assignment (`DETAIL.step`), or trees vanish briefly.
- Only wood meshes go into `solidMeshes`: arrows pass between leaves and stick in trunks.
- Species come from fixed seeds (`mulberry32`). An extra random draw reshapes the tree.
- `crownLights` and the material patches replace text in three's shader chunks. A failed replace is silent; check the crowns after upgrading three.
- Each patched material needs its own `customProgramCacheKey`, or three reuses the wrong program.
- The grass mask is written twice: `groundMask` in the shader and `mask` in `surveyCells`. Change both, or cells are dropped or drawn empty.
- Blade colours and straw noise are matched by the far ground in `src/features/ground/terrain.ts` (`GRASS_FAR_GAIN`, `straw`). Change them together, or a ring shows where blades end.
- `createGrass` runs after the terrain, and puts its callback first in `beforeRender` so a quick turn already has its grass.
- `pack` and `assign` run during play and do not allocate. Keep it that way.
- Grass meshes are in a group named `grass`, which the water mirror skips.

## Tuning

- Tree detail distances and shadows: `DETAIL` in `src/features/plants/trees.ts`; thick-forest saving: `CROWD`.
- Tree shapes: the `oak`, `beech`, `birch`, bush settings in `buildFoliage`, and `spruce()`.
- Grass density and reach: `FULL`, `HALF_AT`, `COVER`, `REACH`, `BANDS`, `FLOWER` in `grass.ts`. `grassDensity` per quality level is in `pickQuality` in `src/main.ts`.
- Leaf pictures: `public/assets/textures/foliage`, built by `tools/trees/build_foliage.py`.
- Numbers and places of trees: `src/features/village/scatter.ts`.

## Checking a change

- `./game play views <tag> [day|night]`: the same ten pictures of the village and its surroundings each time, to compare before and after.
- `./game shot` for one view from anywhere, with the frame rate.

<!-- structure:code-map:start (generated from feature.yaml) -->

## Where the code is

- **Code:** `src/features/plants/`
- **Assets:** `public/assets/textures/foliage`
- **Made by:** `tools/trees`
- **Play-tests:** `./game play views`

**Other features may import:** `src/features/plants/grass.ts`, `src/features/plants/trees.ts`.

**Uses:** [Ground](../ground/README.md), [Village](../village/README.md).

**Used by:** [Village](../village/README.md).

**Big files (search them, don't read them whole):**

- `src/features/plants/trees.ts`: Tree shapes, materials, cards and detail by distance; search DETAIL, foliageMaterial, shrinkAway, buildFoliage, growSkeleton, spruce, bakeCard, TreeField, TreeDetail
- `src/features/plants/grass.ts`: The GPU grass and flowers; search BANDS, COMMON_VS, BLADE_VS, FLOWER_VS, surveyCells, createGrass, pack

<!-- structure:code-map:end -->
