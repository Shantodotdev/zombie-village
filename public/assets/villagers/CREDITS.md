# Villagers: credits

Everything in this folder is CC0 (public domain dedication) or was made for this project.

- **Bodies, faces, skeleton**: [MPFB / MakeHuman](https://github.com/makehumancommunity/mpfb2) base mesh, targets and game_engine rig. Exported characters are CC0.
- **Walk, run and seated idle**: Universal Animation Library [1](https://opengameart.org/content/universal-animation-library) and [2](https://opengameart.org/content/universal-animation-library-2) by Quaternius, CC0, retargeted. All other clips are keyed in `tools/villagers/animate.py`.
- **Clothes, hair, hats, textures and hand tools** (`tools.glb`): procedural, made for this project by the scripts in `tools/villagers/`.
- **Owalis** (files `iris*`): skin colour based on "young lightskinned female 2" from the [MakeHuman system assets](https://files.makehumancommunity.org/asset_packs/makehuman_system_assets/), CC0; freckles, brows, lips, eyes, hair, wreath, basket and embroidery are made by the `tools/villagers/iris*.py` scripts. Her lantern is the Poly Haven `Lantern_01` that the village uses (CC0).

Rebuild: `build.py` (geometry, Blender 5.2 + MPFB), `paint.py` (textures, numpy), `animate.py` (clips and GLB), `tools_glb.py` (axe, hoe, bucket). Each file's docstring has the command. Owalis: `iris.py` (Blender), `iris_strands.py`, `iris_paint.py`, `animate.py` with `iris_clips.py` (Blender), `iris_glb.py`, `iris_props.py`, in this order.
