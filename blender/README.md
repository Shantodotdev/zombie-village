# Blender files

One for every model of the game, laid out like `public/assets`: `blender/villagers/tomas.blend` is `public/assets/villagers/tomas.glb`. Made for Blender 5.2.

`source/` holds the originals of some of them, from before they were simplified and rigged for the game: `possessed/sculpt.blend` is the full sculpture of the possessed woman, `villagers/` the villagers without their clips.

## Edit a model

1. Open its file, change it and save. Keep the names of objects, bones, materials and clips: the game looks things up by them.
2. Put it into the game:

   ```bash
   blender -b --factory-startup --python tools/blender/to_game.py -- blender/villagers/tomas.blend
   ```

3. Reload the game.

People, zombies, animals and the player's arms take their pictures from `public/assets`; the Blender files only point there, so paint over those files. All other models carry their pictures inside. The patterns of cows, sheep, pigs and the dog are mixed by the game, so they look plain white in Blender.

The houses, the trees, the bridge and the river have no Blender file: they are built by code, in `src/world`.

`tools/blender/make_blends.py` makes a file for each new model that has none yet.
