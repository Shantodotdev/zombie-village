---
name: edit-model
description: Change, repair or add a 3D model, its pictures or its animation clips (villagers, zombies, animals, weapons, props), from the Blender file to the finished game. Use when a model looks wrong, or a new one is wanted.
---

# Change a model

Read `docs/guides/models-and-pictures.md` and `blender/README.md` first.

1. Find the model: `assets` in the feature's `feature.yaml` names the `.glb`; its Blender file has the same path under `blender/`. If a script in `tools/` makes the model, change the script. Otherwise the next run undoes your edit.
2. Take "before" pictures in the game: from the distance it is seen from, and from close by, day and night.
3. Edit the file with a Python script run by Blender (`blender -b <file> --python <script> -- …`), one Blender at a time. Keep the names of objects, bones, materials and clips.
4. Put it into the game:

   ```bash
   ./game models to-game blender/<path>.blend
   ./game pictures shrink     # only if pictures changed
   ```

5. Take the same pictures again, with the model **moving**: a pose that looks right at rest can break in a stride. For zombies run `./game play possessed` or `./game play wounds` (heads and limbs still come off cleanly) and `./game play pieces` (every piece can be simplified).
6. For a new model run `./game models make`, name it in `feature.yaml` and credit it.

Commit the `.glb`, the `.blend` and the changed pictures together, once they are finished: every version stays in the public history.
