import bpy, os
from common import *
from glbtools import patch_glb


def export_glb(objs, path, foliage_mats=(), animations=False, fmt="AUTO", cutoff=0.45, blend_mats=()):
    select_only(objs)
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=False,
        export_image_format=fmt,
        export_texcoords=True,
        export_normals=True,
        export_tangents=False,
        export_materials="EXPORT",
        export_cameras=False,
        export_lights=False,
        export_animations=animations,
        export_skins=animations,
    )
    patch_glb(path, foliage_mats, cutoff=cutoff, blend_materials=blend_mats)
    return os.path.getsize(path)


def scale_images(maxpx):
    for im in bpy.data.images:
        if im.size[0] > maxpx or im.size[1] > maxpx:
            w, h = im.size
            s = maxpx / max(w, h)
            im.scale(max(4, int(w * s)), max(4, int(h * s)))


def bake_uv_mapping(o):
    """Bake Mapping-node UV transforms of all materials into the UV layer (single transform per object assumed per material)."""
    me = o.data
    for mi, m in enumerate(me.materials):
        if not m or not m.node_tree:
            continue
        maps = [n for n in m.node_tree.nodes if n.type == "MAPPING"]
        if not maps:
            continue
        mp = maps[0]
        loc = mp.inputs["Location"].default_value
        scl = mp.inputs["Scale"].default_value
        if abs(scl[0] - 1) < 1e-6 and abs(scl[1] - 1) < 1e-6 and abs(loc[0]) < 1e-6 and abs(loc[1]) < 1e-6:
            continue
        mat, ls, lt, lv = face_arrays(me)
        uv = uv_array(me)
        loops = np.concatenate([np.arange(ls[f], ls[f] + lt[f]) for f in np.nonzero(mat == mi)[0]])
        uv[loops, 0] = uv[loops, 0] * scl[0] + loc[0]
        uv[loops, 1] = uv[loops, 1] * scl[1] + loc[1]
        set_uv(me, uv)
        for n in maps:
            n.inputs["Location"].default_value = (0, 0, 0)
            n.inputs["Scale"].default_value = (1, 1, 1)
