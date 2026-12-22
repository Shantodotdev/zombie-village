"""Puts edited Blender files back into the game: blender/<name>.blend -> public/assets/<name>.glb.

    blender -b --factory-startup --python tools/blender/to_game.py -- blender/villagers/tomas.blend ...

Keep the names of objects, bones, materials and clips: the game looks things up by them.
Add --out <folder> to write somewhere else first.
"""

import os
import sys

import bpy

ROOT = os.path.realpath(os.path.join(os.path.dirname(os.path.realpath(__file__)), "../.."))
args = sys.argv[sys.argv.index("--") + 1 :]
out = os.path.join(ROOT, "public/assets")
if "--out" in args:
    i = args.index("--out")
    out = os.path.realpath(args[i + 1])
    del args[i : i + 2]

for path in args:
    path = os.path.realpath(path)
    rel = os.path.relpath(path, os.path.join(ROOT, "blender"))
    if rel.startswith(("..", "source")):
        sys.exit(f"{path}: not one of the models in blender/")
    bpy.ops.wm.open_mainfile(filepath=path)
    # the game brings the pictures that lie beside the models itself
    inside = any(i.packed_file for i in bpy.data.images if i.type == "IMAGE")
    to = os.path.join(out, rel[:-6] + ".glb")
    os.makedirs(os.path.dirname(to), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=to,
        export_format="GLB",
        export_image_format="AUTO" if inside else "NONE",
        export_attributes=True,
        export_extras=True,
        export_morph_normal=True,
        export_animation_mode="ACTIONS",
        export_force_sampling=False,
        export_vertex_color="ACTIVE",
        export_all_vertex_colors=False,
        export_tangents=bool(bpy.context.scene.get("tangents")),
        export_def_bones=False,
    )
    print("WROTE", os.path.relpath(to, out), round(os.path.getsize(to) / 1e6, 2), "MB")
