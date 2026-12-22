"""One Blender file for every model of the game, in blender/, with its pictures, skeleton and clips.

    blender -b --factory-startup --python tools/blender/make_blends.py -- [part of a name ...]

Files that are there already are left alone (they may have been edited): delete one to make it anew.
Pictures the game keeps beside its models are linked, not copied: paint over them in public/assets.
"""

import glob
import json
import os
import struct
import sys

import bpy

ROOT = os.path.realpath(os.path.join(os.path.dirname(os.path.realpath(__file__)), "../.."))
ASSETS = os.path.join(ROOT, "public/assets")
want = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []


def pictures(rel, name):
    """The files of a material that has none inside the model: colour, bumps, AO/rough/metal."""
    folder, model = os.path.split(rel[:-4])
    n = name.lower()
    if folder == "models/arms":
        return [f"{folder}/{'cloth' if 'cloth' in n else 'skin'}_{k}" for k in ("diff", "nor", "arm")]
    if model in ("cow", "sheep", "pig", "dog"):
        return [f"textures/{model}/{k}" for k in ("skin", "nor", "arm")]
    if model in ("hen", "rooster", "duck"):
        return {
            "hen": ["textures/hen/brown", "textures/hen/nor", None],
            "rooster": ["textures/hen/rooster", "textures/hen/nor_rooster", None],
            "duck": ["textures/duck/drake", "textures/duck/nor", None],
        }[model]
    if model == "possessed":
        part = "skin" if "skin" in n else "hair" if "hair" in n else "cloth"
        bumps = part + ("_bridge" if "bridge" in n else "_spider") if part == "cloth" else part
        return [f"{folder}/possessed_{x}" for x in (f"{part}_diff", f"{bumps}_nor", f"{part}_arm")]
    who = {"iris_props": "iris"}.get(model, model.replace("human_", ""))
    part = "skin" if "skin" in n else "hair" if "hair" in n or "props" in n else "cloth"
    return [f"{folder}/{who}_{part}_{k}" for k in ("diff", "nor", "arm")]


def load(name, colour):
    for ext in (".webp", ".jpg", ".png"):
        path = os.path.join(ASSETS, (name or "") + ext)
        if name and os.path.exists(path):
            image = bpy.data.images.load(path, check_existing=True)
            image.colorspace_settings.name = "sRGB" if colour else "Non-Color"
            return image
    return None


def dress(mat, files):
    tree = mat.node_tree
    shader = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")

    def picture(image, y):
        node = tree.nodes.new("ShaderNodeTexImage")
        node.image = image
        node.location = (-700, y)
        return node

    diff, nor, arm = (load(f, i == 0) for i, f in enumerate(files))
    if diff:
        node = picture(diff, 300)
        tree.links.new(node.outputs["Color"], shader.inputs["Base Color"])
        if diff.channels == 4 and diff.depth == 32:
            tree.links.new(node.outputs["Alpha"], shader.inputs["Alpha"])
    if arm:
        node = picture(arm, 0)
        split = tree.nodes.new("ShaderNodeSeparateColor")
        split.location = (-350, 0)
        tree.links.new(node.outputs["Color"], split.inputs[0])
        tree.links.new(split.outputs["Green"], shader.inputs["Roughness"])
        tree.links.new(split.outputs["Blue"], shader.inputs["Metallic"])
    if nor:
        node = picture(nor, -300)
        bump = tree.nodes.new("ShaderNodeNormalMap")
        bump.location = (-350, -300)
        tree.links.new(node.outputs["Color"], bump.inputs["Color"])
        tree.links.new(bump.outputs["Normal"], shader.inputs["Normal"])
    return bool(diff)


def make(rel):
    out = os.path.join(ROOT, "blender", rel[:-4] + ".blend")
    if os.path.exists(out):
        return print("KEPT", rel)
    bpy.ops.wm.read_factory_settings(use_empty=False)
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o)
    before = set(bpy.data.actions)
    # bones the way the exporter wrote them, so that the model can go back into the game
    bpy.ops.import_scene.gltf(
        filepath=os.path.join(ASSETS, rel), bone_heuristic="BLENDER", disable_bone_shape=True
    )
    for a in set(bpy.data.actions) - before:
        a.use_fake_user = True  # clips nobody uses would be dropped on saving
    with open(os.path.join(ASSETS, rel), "rb") as f:
        size = struct.unpack("<5I", f.read(20))[3]
        model = json.loads(f.read(size))
    parts = [p for m in model["meshes"] for p in m["primitives"]]
    # to_game.py writes them again only for those that had them
    bpy.context.scene["tangents"] = any("TANGENT" in p["attributes"] for p in parts)
    bare = 0
    meshes = [o for o in bpy.data.objects if o.type == "MESH" and o.users_scene]
    for o in meshes:
        if not o.material_slots or not o.material_slots[0].material:
            mat = bpy.data.materials.new(o.name)
            mat.use_nodes = True
            o.data.materials.clear()
            o.data.materials.append(mat)
    for mat in {s.material for o in meshes for s in o.material_slots if s.material}:
        if any(n.type == "TEX_IMAGE" for n in mat.node_tree.nodes):
            continue
        if not dress(mat, pictures(rel, mat.name)):
            bare += 1
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == "VIEW_3D":
                area.spaces[0].shading.type = "MATERIAL"  # show the pictures at once
    os.makedirs(os.path.dirname(out), exist_ok=True)
    bpy.ops.outliner.orphans_purge(do_recursive=True)
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=out, compress=True, relative_remap=True)
    bpy.ops.file.make_paths_relative()
    bpy.ops.wm.save_mainfile(compress=True)
    print(
        "MADE", rel, "meshes", len(meshes), "clips", len(bpy.data.actions),
        "pictures", len([i for i in bpy.data.images if i.type == "IMAGE"]), "bare", bare,
    )


for path in sorted(glob.glob(os.path.join(ASSETS, "**/*.glb"), recursive=True)):
    rel = os.path.relpath(path, ASSETS)
    if not want or any(w in rel for w in want):
        make(rel)
