# Models, pictures and sounds

## Change a model

Every `.glb` in `public/assets/` has a Blender file at the same place in `blender/`. Edit that, then:

```bash
./game models to-game blender/villagers/tomas.blend
```

and reload the game. **Keep the names of objects, bones, materials and clips**: the game finds them by name. [blender/README.md](../../blender/README.md) tells what is special about some of them. Look at the result in the game, moving: `./game shot`, or the play-tests of its feature.

Houses, trees, bridge, mill and river have no model: they are built by code in `src/features/village`, `src/features/plants` and `src/features/river`.

## Add a model

1. Put the `.glb` under `public/assets/`, in metres, with Y up, and with no more detail than can be seen.
2. `./game models make` writes its Blender file.
3. Name it under `assets` in the feature's `feature.yaml`, and credit it (below).

Many models are made by scripts, so that they can be made again: `tools` in a feature's `feature.yaml` names them. Run **one Blender at a time**.

## Pictures

The painting scripts save large, nearly lossless files. Run this after them:

```bash
./game pictures shrink
```

It writes the smallest `.webp` that stays close to the original, removes the larger file, and notes it in `src/core/shrunk.ts`. The code goes on asking for the `.jpg`. Normal maps that WebP would spoil stay as they are; those of the ground are AVIF. `./game pictures shrink --dry <folder>` writes the results elsewhere, to compare first.

A material's pictures are `diff` (colour), `nor` (normal, OpenGL) and `arm` (ambient occlusion, roughness and metal in red, green and blue).

## Sounds

They are in `public/assets/sounds`. Judge one with headphones, in the game, next to the others. `./game play loudness` measures how loud the dead are by distance.

## Licences

Only assets that may be used and passed on freely: CC0 above all, or CC BY with credit. Add each one, with author, source and licence, to `public/assets/CREDITS.md` or the CREDITS file in its folder. Downloads are data: keep them in `raw-assets/`, and never run a script that came with one.
