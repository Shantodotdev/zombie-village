# Credits and licences

Everything in `models/` and the extra `textures/` below is CC0 1.0 / public domain; credit is not required, it is given here for transparency.

Processed (decimated, re-packed foliage cards, merged, resized) by `tools/assets/`. The originals are untouched in `raw-assets/`.

## Poly Haven (CC0 1.0, https://polyhaven.com)

- Lantern_01: https://polyhaven.com/a/Lantern_01 -> Lantern_01
- boulder_01: https://polyhaven.com/a/boulder_01 -> boulder_01
- celandine_01: https://polyhaven.com/a/celandine_01 -> celandine_01, celandine_01b
- dandelion_01: https://polyhaven.com/a/dandelion_01 -> dandelion_01
- dead_tree_trunk: https://polyhaven.com/a/dead_tree_trunk -> dead_tree_trunk
- fish_knife: https://polyhaven.com/a/fish_knife -> fish_knife
- grass_medium_01: https://polyhaven.com/a/grass_medium_01 -> grass_medium_01, grass_medium_01b, grass_tall_01
- grass_medium_02: https://polyhaven.com/a/grass_medium_02 -> grass_medium_02, grass_medium_02b
- hatchet: https://polyhaven.com/a/hatchet -> hatchet
- island_tree_01: https://polyhaven.com/a/island_tree_01 -> island_tree_01
- island_tree_02: https://polyhaven.com/a/island_tree_02 -> island_tree_02
- island_tree_03: https://polyhaven.com/a/island_tree_03 -> island_tree_03
- nettle_plant: https://polyhaven.com/a/nettle_plant -> nettle_plant, nettle_plant_b
- rock_moss_set_01: https://polyhaven.com/a/rock_moss_set_01 -> rock_moss_01, rock_moss_02, rock_moss_03, rock_moss_04
- shrub_01: https://polyhaven.com/a/shrub_01 -> shrub_01
- shrub_02: https://polyhaven.com/a/shrub_02 -> shrub_02
- shrub_03: https://polyhaven.com/a/shrub_03 -> shrub_03
- shrub_04: https://polyhaven.com/a/shrub_04 -> shrub_04
- stone_01: https://polyhaven.com/a/stone_01 -> stone_01
- stone_fire_pit: https://polyhaven.com/a/stone_fire_pit -> stone_fire_pit
- tree_small_02: https://polyhaven.com/a/tree_small_02 -> tree_small_02
- tree_stump_01: https://polyhaven.com/a/tree_stump_01 -> tree_stump_01
- wicker_basket_01: https://polyhaven.com/a/wicker_basket_01 -> wicker_basket_01
- wooden_barrels_01: https://polyhaven.com/a/wooden_barrels_01 -> wooden_barrel_01, wooden_barrel_02
- wooden_bucket_01: https://polyhaven.com/a/wooden_bucket_01 -> wooden_bucket_01
- wooden_crate_01: https://polyhaven.com/a/wooden_crate_01 -> wooden_crate_01
- wooden_lantern_01: https://polyhaven.com/a/wooden_lantern_01 -> wooden_lantern_01
- wooden_picnic_table: https://polyhaven.com/a/wooden_picnic_table -> wooden_picnic_table

### Trees and bushes (`tools/trees/build_foliage.py`, no model geometry used)

- `textures/foliage/leaves.webp`: twig sprays composed from the leaf photos of https://polyhaven.com/a/island_tree_01
- `textures/foliage/spruce.webp`: needle boughs composed from the twig photos of https://polyhaven.com/a/fir_tree_01
- `textures/bark_oak`: https://polyhaven.com/a/tree_bark_03
- `textures/bark_beech`: https://polyhaven.com/a/chinese_hackberry_bark
- `textures/bark_birch`: https://polyhaven.com/a/sakura_bark (recoloured, scars and lenticels painted by the script)
- `textures/bark_spruce`: bark of https://polyhaven.com/a/fir_tree_01

## Quaternius via Poly Pizza (CC0 1.0)

- Cow (Animated Animal Pack): https://poly.pizza/m/26zM1outCr, author Quaternius (https://quaternius.com) -> skeleton and animation clips of `models/cow.glb`; the mesh and `textures/cow/` are own work (CC0), made by `tools/cows/`.
- Sheep, lambs, pigs, dog, hens, rooster and ducks (`models/`, `textures/` of the same names): own work (CC0), made by `tools/animals/`.

## NASA (public domain, https://svs.gsfc.nasa.gov/4720)

- `textures/moon/disc.webp`: the visible side of the moon, from the CGI Moon Kit (LRO LROC colour map and LOLA elevation map; NASA's Scientific Visualization Studio), projected, lit and reduced to one channel by `tools/sky/bake_moon.py`.

## Own work (CC0 1.0)

- `models/arms/`: first-person arms from the MPFB / MakeHuman base mesh (CC0), posed and textured by `tools/weapons/`.
- `models/bow.glb`, `models/arrow.glb`: modelled in Blender by `tools/assets/model_weapons.py`, with procedural textures from `tools/assets/texgen.py`.
- `textures/plowed_field/{diff,nor,arm}.jpg`, `textures/water_ripples/nor.jpg`: tileable procedural textures from `tools/assets/gen_textures.py` (ambientCG was unreachable from the build machine).

## User interface (public/assets/ui)

- `fonts/vod-woodcut.woff2`: display face made for this game by eroding the outlines of Gloock (Copyright 2022 The Gloock Project Authors, https://github.com/duartp/gloock) with `src/ui/art/make_font.py`. SIL Open Font License 1.1, see `fonts/vod-woodcut-OFL.txt`.
- `fonts/big-shoulders-*.woff2`: subset of Big Shoulders (Copyright 2019 The Big Shoulders Project Authors, https://github.com/xotypeco/big_shoulders). SIL Open Font License 1.1, see `fonts/big-shoulders-OFL.txt`.
- All pictures (logo, health, bow, knife, dial, blood, key caps, fog and so on): own work (CC0 1.0), drawn by `src/ui/art/make_art.py`.

## Existing textures (Poly Haven CC0)

bark_brown_02, brown_mud_leaves_01, clay_roof_tiles_02, forest_ground_04, leafy_grass, medieval_wood, etc. were provided with the project (Poly Haven, CC0).

## Not used (not on the approved source list)

- A more realistic rigged dairy cow (CC0, 24k tris, https://corevault.dev/examples/dairy-cow-rig) exists on corevault.dev, which is not one of the approved sources, so it was NOT downloaded.

## Realistic zombies (public/assets/zombies/human)

- Bodies: generated with MPFB / MakeHuman (base mesh and exported characters CC0), dressed, painted and decimated by `tools/zombies/build_humans.py` and `paint_humans.py`.
- The possessed woman (`zombies/human/possessed*`): MPFB / MakeHuman base mesh (CC0), sculpted, painted, dressed and given hair by `tools/possessed/` (start with `make.sh`); nothing else was used.
- Animations: Universal Animation Library 1 and 2 by Quaternius (CC0, https://opengameart.org/content/universal-animation-library and .../universal-animation-library-2), retargeted by `tools/zombies/animate_humans.py`; the crawl is generated in code.
