"""
Convert the CC0 Quaternius zombie / survivor GLBs (downloaded from Poly Pizza into
raw-assets/zombies/polypizza) into clean runtime GLBs in public/assets/zombies.

  blender -b --factory-startup --python tools/zombies/convert.py -- raw-assets/zombies/polypizza public/assets/zombies

- zombie.glb  -> zombie_base.glb : the zombie mesh + all (unprefixed) animation clips.
- sam/matt/shaun/lis.glb -> zombie_<name>.glb : skin only (weapons removed, no clips); they share the
  zombie skeleton so the runtime plays the zombie clips on them (infected survivors).
"""
import bpy, sys, os

argv = sys.argv[sys.argv.index("--") + 1:]
src, dst = argv[0], argv[1]
os.makedirs(dst, exist_ok=True)

KEEP_CLIPS = {"Crawl", "Death", "HitReact", "Idle", "Idle_Attack", "Punch", "Run", "Run_Arms", "Run_Attack", "Walk"}


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    for a in list(bpy.data.actions):
        bpy.data.actions.remove(a)


def prune(keep_mesh_names, clips):
    arm = next(o for o in bpy.data.objects if o.type == "ARMATURE")
    for o in list(bpy.data.objects):
        if o == arm or o.parent is None and o.type == "EMPTY" and o.name == "RootNode":
            continue
        if o.type == "MESH" and o.name in keep_mesh_names:
            continue
        if o.type == "EMPTY" and o.parent == arm:
            continue  # bone end markers (harmless, tiny)
        if o.type in {"MESH", "LIGHT", "CAMERA"} or (o.type == "EMPTY" and o.parent != arm and o.name != "RootNode"):
            bpy.data.objects.remove(o, do_unlink=True)
    for a in list(bpy.data.actions):
        if a.name not in clips:
            bpy.data.actions.remove(a)
    if arm.animation_data and clips:
        arm.animation_data.action = None
    return arm


def export(path, animations):
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        export_animations=animations,
        export_animation_mode="ACTIONS" if animations else "ACTIVE_ACTIONS",
        export_force_sampling=True,
        export_optimize_animation_size=True,
        export_apply=False,
        export_image_format="AUTO",
        export_yup=True,
        export_lights=False,
        export_cameras=False,
    )
    print("wrote", path, os.path.getsize(path))


reset()
bpy.ops.import_scene.gltf(filepath=os.path.join(src, "zombie.glb"))
prune({"Zombie", "Eyelid"}, KEEP_CLIPS)
export(os.path.join(dst, "zombie_base.glb"), True)

for name, mesh in (("sam", "Sam"), ("matt", "Matt"), ("shaun", "Shaun"), ("lis", "Lis")):
    reset()
    bpy.ops.import_scene.gltf(filepath=os.path.join(src, name + ".glb"))
    prune({mesh}, set())
    export(os.path.join(dst, f"zombie_{name}.glb"), False)
