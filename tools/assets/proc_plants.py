"""blender -b --factory-startup --python proc_plants.py -- <out_id> ... | all"""
import sys, os, json, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *
from foliage import *
from exporter import *
from proc_tree import weld

# out_id: src model, object name suffix (None: single object), cluster gap (multi-plant meshes), cards budget
P = {
    "grass_medium_01": dict(src="grass_medium_01", obj="large_c", keep=120, seg=2, atlas=512, cap=1.3, anchor="bottom", wp=0.5, cat="groundcover"),
    "grass_medium_01b": dict(src="grass_medium_01", obj="mid_a", keep=100, seg=2, atlas=512, cap=1.3, anchor="bottom", wp=0.5, cat="groundcover"),
    "grass_tall_01": dict(src="grass_medium_01", obj="tall_c", keep=None, seg=3, atlas=512, cap=1.0, anchor="bottom", wp=0, cat="groundcover"),
    "grass_medium_02": dict(src="grass_medium_02", obj="_d", keep=None, seg=3, atlas=512, cap=1.0, anchor="bottom", wp=0, cat="groundcover"),
    "grass_medium_02b": dict(src="grass_medium_02", obj="_b", keep=None, seg=3, atlas=512, cap=1.0, anchor="bottom", wp=0, cat="groundcover"),
    "dandelion_01": dict(src="dandelion_01", obj="_a_", keep=170, seg=1, atlas=512, cap=1.6, anchor="bottom", wp=1.5, cat="groundcover"),
    "celandine_01": dict(src="celandine_01", obj="_c_", keep=150, seg=1, atlas=512, cap=1.5, anchor="bottom", wp=1.0, cat="groundcover"),
    "celandine_01b": dict(src="celandine_01", obj="_d_", keep=120, seg=1, atlas=512, cap=1.5, anchor="bottom", wp=1.0, cat="groundcover"),
    "nettle_plant": dict(src="nettle_plant", obj="tall_b", keep=None, seg=3, atlas=512, cap=1.0, anchor="bottom", wp=0, cat="groundcover"),
    "nettle_plant_b": dict(src="nettle_plant", obj="medium_a", keep=None, seg=3, atlas=512, cap=1.0, anchor="bottom", wp=0, cat="groundcover"),
    "shrub_01": dict(src="shrub_01", obj=None, gap=0.14, keep=None, seg=2, atlas=1024, cap=1.3, anchor="bottom", wp=0.5, cat="shrub", lod1=dict(keep=70, seg=1, atlas=512, cap=1.8)),
    "shrub_02": dict(src="shrub_02", obj="_c", keep=None, seg=3, atlas=1024, cap=1.3, anchor="centroid", wp=0.5, cat="shrub", lod1=dict(keep=60, seg=1, atlas=512, cap=2.0)),
    "shrub_03": dict(src="shrub_03", obj="_a", keep=None, seg=3, atlas=1024, cap=1.0, anchor="bottom", wp=0, cat="shrub", lod1=dict(keep=22, seg=1, atlas=512, cap=1.6)),
    "shrub_04": dict(src="shrub_04", obj=None, gap=0.035, keep=None, seg=2, atlas=1024, cap=1.3, anchor="bottom", wp=0.5, cat="shrub", lod1=dict(keep=45, seg=1, atlas=512, cap=1.8)),
}


def isolate_cluster(o, gap):
    """Keep only the largest group of islands separated along X by > gap."""
    me = o.data
    lab, flab = vertex_islands(me)
    co = np.zeros(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get("co", co)
    co = co.reshape(-1, 3)
    ul, vi = np.unique(lab, return_inverse=True)
    cx = np.zeros(len(ul))
    cnt = np.bincount(vi)
    np.add.at(cx, vi, co[:, 0])
    cx /= cnt
    mat, ls, lt, lv = face_arrays(me)
    used = np.unique(vi[lv])
    order = used[np.argsort(cx[used])]
    xs = cx[order]
    cuts = np.nonzero(np.diff(xs) > gap)[0]
    groups = np.split(order, cuts + 1)
    # tris per group
    tri_per_label = np.zeros(len(ul))
    fl = np.searchsorted(ul, flab)
    np.add.at(tri_per_label, fl, lt - 2)
    best = max(groups, key=lambda g: tri_per_label[g].sum())
    best_set = set(ul[best].tolist())
    keep = np.array([int(l) in best_set for l in flab])
    print("CLUSTERS", [int(tri_per_label[g].sum()) for g in groups])
    delete_faces(o, keep)
    remove_loose(o)


def process(oid, lod):
    c = dict(P[oid])
    if lod == 1:
        if "lod1" not in c:
            return
        c.update(c["lod1"])
    reset()
    ms = import_ph(c["src"])
    if c.get("obj"):
        ms = [o for o in ms if c["obj"] in o.name]
        for o in list(bpy.context.scene.objects):
            if o.type == "MESH" and o not in ms:
                bpy.data.objects.remove(o)
        ms = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    assert len(ms) == 1, (oid, [o.name for o in ms])
    o = ms[0]
    apply_all([o])
    if c.get("gap"):
        isolate_cluster(o, c["gap"])
    texname = c["src"]
    cards, paths, info = build_cards(
        o, 0, c["src"], texname, atlas_px=c["atlas"], n_keep=c["keep"], seg=c["seg"], scale_cap=c["cap"], anchor=c["anchor"],
        seed=11, tag=f"{oid}_l{lod}", tint=0.95, weight_pow=c["wp"], pad=3, black_cut=c.get("black", c["cat"] == "groundcover"),
    )
    print("CARDS", oid, lod, info)
    mat = make_material(f"{oid}_foliage", paths, alpha=True)
    cards.data.materials.append(mat)
    me_ = o.data
    co_ = np.zeros(len(me_.vertices) * 3, np.float32)
    me_.vertices.foreach_get("co", co_)
    co_ = co_.reshape(-1, 3)
    omn = mathutils.Vector(co_.min(0).tolist())
    omx = mathutils.Vector(co_.max(0).tolist())
    bpy.data.objects.remove(o)
    cards.name = oid
    ground_origin([cards], "base")
    tris = tri_count(cards)
    su = info["s_up"]
    mn = mathutils.Vector((0, 0, 0))
    sf = 1 + 0.4 * (su - 1)
    mx = mathutils.Vector(((omx.x - omn.x) * sf, (omx.y - omn.y) * sf, (omx.z - omn.z) * sf))
    suffix = "" if lod == 0 else "_lod1"
    out = os.path.join(OUT, f"{oid}{suffix}.glb")
    size = export_glb([cards], out, foliage_mats=("foliage",), cutoff=0.4)
    meta = dict(id=oid, lod=lod, tris=tris, height=round(mx.z - mn.z, 3), size=[round(mx.x - mn.x, 3), round(mx.y - mn.y, 3)],
                bytes=size, radius=round(max(mx.x - mn.x, mx.y - mn.y) / 2, 3))
    print("META", json.dumps(meta))
    json.dump(meta, open(os.path.join(ROOT, "tools", "assets", "work", f"meta_{oid}{suffix}.json"), "w"))


if __name__ == "__main__":
    args = sys.argv[sys.argv.index("--") + 1 :]
    if args == ["all"]:
        args = list(P)
    for oid in args:
        for lod in (0, 1):
            try:
                process(oid, lod)
            except Exception as ex:
                import traceback
                traceback.print_exc()
                print("FAILED", oid, lod, ex)
