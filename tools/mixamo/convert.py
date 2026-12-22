"""
Convert Mixamo FBX downloads to runtime GLBs + manifest.json (Blender, headless).

  blender -b --factory-startup --python tools/mixamo/convert.py -- raw-assets/mixamo public/assets/mixamo

Input
  raw-assets/mixamo/characters/*.fbx   characters in T-pose WITH skin (keep their texture folders next to them)
  raw-assets/mixamo/animations/*.fbx   animations WITHOUT skin, in place where offered, 30 fps (mixamorig skeleton)

Output (public/assets/mixamo/)
  char_<name>.glb       one per character (mesh + skeleton + textures, no animation)
  anim_<name>.glb       one per animation (skeleton + a single clip)
  manifest.json         { characters: [...glb names], animations: { idle, walk, run, crawl, ... : glb name } }

At runtime src/features/zombies/models.ts fetches /assets/mixamo/manifest.json; when it exists the Mixamo characters and
clips replace the CC0 ones.
"""
import bpy, sys, os, re, json, glob

argv = sys.argv[sys.argv.index("--") + 1:]
SRC = argv[0] if len(argv) > 0 else "raw-assets/mixamo"
DST = argv[1] if len(argv) > 1 else "public/assets/mixamo"
os.makedirs(DST, exist_ok=True)

# (key, regex on the lower-cased file name) - first match wins. A file named exactly like a key also matches it.
RULES = [
    ("crawlDeath", r"crawl.*(death|dying|die)|(death|dying|die).*crawl"),
    ("crawlRun", r"running.*crawl|crawl.*run"),
    ("crawl", r"crawl"),
    ("scream", r"scream|roar"),
    ("hit", r"reaction|hit"),
    ("death1", r"dying"),
    ("death2", r"death"),
    ("attack2", r"punch"),
    ("attack1", r"attack"),
    ("run", r"run"),
    ("walk", r"walk"),
    ("idle", r"idle"),
]
KEYS = [k for k, _ in RULES]


def safe(name):
    return re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_")


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.render.fps = 30
    bpy.context.scene.render.fps_base = 1


def wire_textures(folder):
    """Mixamo FBX often loses its textures: link diffuse / normal images found near the file."""
    imgs = []
    for root, _, files in os.walk(folder):
        for f in files:
            if f.lower().endswith((".png", ".jpg", ".jpeg", ".tga")):
                imgs.append(os.path.join(root, f))
    if not imgs:
        return
    for mat in bpy.data.materials:
        if not mat.use_nodes:
            continue
        bsdf = next((n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
        if not bsdf:
            continue
        base = mat.name.lower().split(".")[0]

        def find(*words):
            cands = [p for p in imgs if any(w in os.path.basename(p).lower() for w in words)]
            exact = [p for p in cands if base in os.path.basename(p).lower()]
            return (exact or cands or [None])[0]

        if not bsdf.inputs["Base Color"].is_linked:
            p = find("diffuse", "albedo", "basecolor", "base_color", "_col")
            if p:
                t = mat.node_tree.nodes.new("ShaderNodeTexImage")
                t.image = bpy.data.images.load(p)
                mat.node_tree.links.new(t.outputs["Color"], bsdf.inputs["Base Color"])
        if not bsdf.inputs["Normal"].is_linked:
            p = find("normal", "_nrm")
            if p:
                t = mat.node_tree.nodes.new("ShaderNodeTexImage")
                t.image = bpy.data.images.load(p)
                t.image.colorspace_settings.name = "Non-Color"
                n = mat.node_tree.nodes.new("ShaderNodeNormalMap")
                mat.node_tree.links.new(t.outputs["Color"], n.inputs["Color"])
                mat.node_tree.links.new(n.outputs["Normal"], bsdf.inputs["Normal"])
        bsdf.inputs["Roughness"].default_value = 0.9
        bsdf.inputs["Metallic"].default_value = 0.0


def export(path, animations):
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        export_animations=animations,
        export_animation_mode="ACTIVE_ACTIONS" if animations else "ACTIONS",
        export_force_sampling=True,
        export_optimize_animation_size=True,
        export_apply=False,
        export_image_format="AUTO",
        export_yup=True,
        export_lights=False,
        export_cameras=False,
    )
    print("wrote", path, os.path.getsize(path))


manifest = {"characters": [], "animations": {}}

# ---------------------------------------------------------------- characters
for fbx in sorted(glob.glob(os.path.join(SRC, "characters", "*.fbx"))):
    stem = os.path.splitext(os.path.basename(fbx))[0]
    reset()
    bpy.ops.import_scene.fbx(filepath=fbx, use_anim=False, automatic_bone_orientation=False)
    wire_textures(os.path.dirname(fbx))
    for o in list(bpy.data.objects):
        if o.type in {"LIGHT", "CAMERA"}:
            bpy.data.objects.remove(o, do_unlink=True)
    out = f"char_{safe(stem)}.glb"
    export(os.path.join(DST, out), False)
    manifest["characters"].append(out)

# ---------------------------------------------------------------- animations
used = {}
for fbx in sorted(glob.glob(os.path.join(SRC, "animations", "*.fbx"))):
    stem = os.path.splitext(os.path.basename(fbx))[0]
    low = stem.lower()
    key = None
    for k in KEYS:
        if safe(stem) == safe(k):
            key = k
            break
    if key is None:
        for k, rx in RULES:
            if re.search(rx, low):
                key = k
                break
    if key is None or key in used:
        print(f"[skip] {stem}: {'no rule' if key is None else 'duplicate of ' + used[key]}")
        continue
    reset()
    bpy.ops.import_scene.fbx(filepath=fbx, use_anim=True, automatic_bone_orientation=False)
    for o in list(bpy.data.objects):
        if o.type in {"MESH", "LIGHT", "CAMERA"}:
            bpy.data.objects.remove(o, do_unlink=True)
    arm = next((o for o in bpy.data.objects if o.type == "ARMATURE"), None)
    if not arm or not arm.animation_data or not arm.animation_data.action:
        print(f"[skip] {stem}: no animation found")
        continue
    arm.animation_data.action.name = key
    out = f"anim_{safe(stem)}.glb"
    export(os.path.join(DST, out), True)
    manifest["animations"][key] = out
    used[key] = stem

if manifest["characters"]:
    with open(os.path.join(DST, "manifest.json"), "w") as f:
        json.dump(manifest, f, indent=2)
else:
    print("[warn] no characters found in", os.path.join(SRC, "characters"), "- manifest.json NOT written (CC0 zombies stay active)")
missing = [k for k in ["idle", "walk", "run", "crawl", "attack1", "scream", "hit", "death1", "crawlDeath"] if k not in manifest["animations"]]
print("manifest:", json.dumps(manifest))
if missing:
    print("[warn] missing animations (fallbacks will be used):", missing)
