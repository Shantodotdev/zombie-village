"""blender -b --factory-startup --python proc_tree.py -- <id> [<id>...]"""
import sys, os, json, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *
from foliage import *
from exporter import *
import importlib

# per-tree config: material roles
CFG = {
    "island_tree_01": dict(trunk="island_tree_01", branches="island_tree_01_branches", leaves="island_tree_01_leaves"),
    "island_tree_02": dict(trunk="island_tree_02", branches="island_tree_02_branches", leaves="island_tree_02_leaves"),
    "island_tree_03": dict(trunk="island_tree_03", branches="island_tree_03_branches", leaves="island_tree_03_leaves"),
    "tree_small_02": dict(trunk="tree_small_02_trunk", branches="tree_small_02_branches", leaves="tree_small_02_leaves"),
}
LOD = {
    0: dict(trunk=6500, branch_keep=260, branch=3500, leaves_quads=6800, atlas=1024, tex=1024, cap=3.2),
    1: dict(trunk=1100, branch_keep=70, branch=500, leaves_quads=1400, atlas=512, tex=512, cap=4.5),
}


def weld(o, dist=1e-5):
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=dist)
    bm.to_mesh(o.data)
    bm.free()
    o.data.update()


def keep_top_islands(o, n, key="length"):
    me = o.data
    lab, flab = vertex_islands(me)
    co = np.zeros(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get("co", co)
    co = co.reshape(-1, 3)
    mat, ls, lt, lv = face_arrays(me)
    ids = np.unique(flab)
    lens = {}
    for i in ids:
        pass
    # bbox diag per island via vertex labels
    vl = lab
    uniq, inv = np.unique(vl, return_inverse=True)
    mn = np.full((len(uniq), 3), 1e9)
    mx = np.full((len(uniq), 3), -1e9)
    np.minimum.at(mn, inv, co)
    np.maximum.at(mx, inv, co)
    diag = np.linalg.norm(mx - mn, axis=1)
    order = np.argsort(-diag)
    keep_labels = set(uniq[order[:n]].tolist())
    keep_mask = np.array([int(l) in keep_labels for l in flab])
    delete_faces(o, keep_mask)
    remove_loose(o)


def remove_flat_islands(o, zext=0.14, xyext=0.3):
    me = o.data
    lab, flab = vertex_islands(me)
    co = np.zeros(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get("co", co)
    co = co.reshape(-1, 3)
    uniq, inv = np.unique(lab, return_inverse=True)
    mn = np.full((len(uniq), 3), 1e9)
    mx = np.full((len(uniq), 3), -1e9)
    np.minimum.at(mn, inv, co)
    np.maximum.at(mx, inv, co)
    ext = mx - mn
    flat = (ext[:, 2] < zext) & (np.maximum(ext[:, 0], ext[:, 1]) > xyext)
    flat_labels = set(uniq[flat].tolist())
    if not flat_labels:
        return
    keep = np.array([int(l) not in flat_labels for l in flab])
    delete_faces(o, keep)
    remove_loose(o)


def process(mid, lod):
    cfg = CFG[mid]
    L = LOD[lod]
    reset()
    ms = import_ph(mid)
    o = join(ms)
    apply_all([o])
    me = o.data
    names = [m.name for m in me.materials]
    idx = {r: names.index(n) for r, n in cfg.items()}
    # separate by material
    select_only([o])
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.separate(type="MATERIAL")
    bpy.ops.object.mode_set(mode="OBJECT")
    parts = {}
    for ob in [x for x in bpy.context.scene.objects if x.type == "MESH"]:
        mname = ob.data.materials[0].name
        for r, n in cfg.items():
            if n == mname:
                parts[r] = ob
    # trunk
    t = parts["trunk"]
    remove_flat_islands(t)
    bake_uv_mapping(t)
    weld(t)
    decimate(t, L["trunk"])
    t.name = f"{mid}_trunk"
    # branches
    b = parts["branches"]
    bake_uv_mapping(b)
    keep_top_islands(b, L["branch_keep"])
    weld(b)
    decimate(b, L["branch"])
    b.name = f"{mid}_branches"
    # leaves
    lv_ = parts["leaves"]
    bpy.context.view_layer.objects.active = lv_
    cards, paths, info = build_cards(
        lv_, 0, mid, cfg["leaves"], atlas_px=L["atlas"], n_keep=L["leaves_quads"], seg=1, scale_cap=L["cap"], seed=7, tag=f"leaf{lod}", tint=0.9
    )
    print("CARDS", mid, lod, info)
    mat = make_material(f"{mid}_leaves", paths, alpha=True)
    cards.data.materials.append(mat)
    bpy.data.objects.remove(lv_)
    # shade
    for ob in (t, b):
        select_only([ob])
        bpy.ops.object.shade_smooth()
    scale_images(L["tex"])
    objs = [t, b, cards]
    j = join(objs)
    j.name = mid
    ground_origin([j], "base")
    tris = tri_count(j)
    mn, mx = bounds([j])
    suffix = "" if lod == 0 else "_lod1"
    out = os.path.join(OUT, f"{mid}{suffix}.glb")
    size = export_glb([j], out, foliage_mats=("leaves",))
    meta = dict(id=mid, lod=lod, tris=tris, height=round(mx.z - mn.z, 3), size=[round(mx.x - mn.x, 3), round(mx.y - mn.y, 3)], bytes=size,
                radius=round(max(mx.x - mn.x, mx.y - mn.y) / 2, 3))
    print("META", json.dumps(meta))
    json.dump(meta, open(os.path.join(ROOT, "tools", "assets", "work", f"meta_{mid}{suffix}.json"), "w"))


if __name__ == "__main__":
    args = sys.argv[sys.argv.index("--") + 1 :]
    for mid in args:
        for lod in (0, 1):
            t0 = time.time()
            process(mid, lod)
            print("TIME", mid, lod, round(time.time() - t0, 1))
