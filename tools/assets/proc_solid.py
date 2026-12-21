"""blender -b --factory-startup --python proc_solid.py -- <out_id> ... | all"""
import sys, os, json, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *
from exporter import *
from proc_tree import weld

# out_id: src model, object name suffix filter (None = all), tri budgets, texture px, ground mode, glass material substrings
S = {
    "boulder_01": dict(src="boulder_01", t0=3000, t1=800, tex=1024),
    "rock_moss_01": dict(src="rock_moss_set_01", objs=["rock01"], t0=2800, t1=700, tex=1024),
    "rock_moss_02": dict(src="rock_moss_set_01", objs=["rock02"], t0=2800, t1=700, tex=1024),
    "rock_moss_03": dict(src="rock_moss_set_01", objs=["rock04"], t0=2800, t1=700, tex=1024),
    "rock_moss_04": dict(src="rock_moss_set_01", objs=["rock05"], t0=2800, t1=700, tex=1024),
    "stone_01": dict(src="stone_01", t0=2000, t1=500, tex=512),
    "tree_stump_01": dict(src="tree_stump_01", t0=3000, t1=800, tex=1024),
    "dead_tree_trunk": dict(src="dead_tree_trunk", t0=3000, t1=800, tex=1024),
    "wooden_bucket_01": dict(src="wooden_bucket_01", t0=3000, tex=1024),
    "wooden_barrel_01": dict(src="wooden_barrels_01", objs=["barrel01"], t0=3000, tex=1024),
    "wooden_barrel_02": dict(src="wooden_barrels_01", objs=["barrel02"], t0=3000, tex=1024),
    "wooden_crate_01": dict(src="wooden_crate_01", t0=3000, tex=1024),
    "wooden_lantern_01": dict(src="wooden_lantern_01", t0=3000, tex=512, glass=("glass",)),
    "Lantern_01": dict(src="Lantern_01", t0=3000, tex=512, glass=("glass",)),
    "stone_fire_pit": dict(src="stone_fire_pit", t0=3000, tex=1024),
    "wooden_picnic_table": dict(src="wooden_picnic_table", t0=3000, tex=1024),
    "wicker_basket_01": dict(src="wicker_basket_01", t0=3000, tex=1024),
    "hatchet": dict(src="hatchet", t0=6000, tex=1024),
    "fish_knife": dict(src="fish_knife", t0=6000, tex=1024),
}


def process(oid, lod):
    c = S[oid]
    budget = c["t0"] if lod == 0 else c.get("t1")
    if budget is None:
        return None
    reset()
    ms = import_ph(c["src"])
    if c.get("objs"):
        for o in list(ms):
            if not any(o.name.endswith(s) or s in o.name for s in c["objs"]):
                bpy.data.objects.remove(o)
        ms = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    o = join(ms)
    apply_all([o])
    bake_uv_mapping(o)
    weld(o)
    remove_loose(o)
    decimate(o, budget)
    select_only([o])
    try:
        bpy.ops.object.shade_smooth_by_angle(angle=math.radians(55))
    except Exception:
        bpy.ops.object.shade_smooth()
    scale_images(c["tex"] if lod == 0 else min(512, c["tex"]))
    o.name = oid
    ground_origin([o], "bbox")
    tris = tri_count(o)
    mn, mx = bounds([o])
    suffix = "" if lod == 0 else "_lod1"
    out = os.path.join(OUT, f"{oid}{suffix}.glb")
    size = export_glb([o], out, blend_mats=c.get("glass", ()))
    meta = dict(id=oid, lod=lod, tris=tris, height=round(mx.z - mn.z, 3), size=[round(mx.x - mn.x, 3), round(mx.y - mn.y, 3)],
                bytes=size, radius=round(max(mx.x - mn.x, mx.y - mn.y) / 2, 3))
    print("META", json.dumps(meta))
    json.dump(meta, open(os.path.join(ROOT, "tools", "assets", "work", f"meta_{oid}{suffix}.json"), "w"))


if __name__ == "__main__":
    args = sys.argv[sys.argv.index("--") + 1 :]
    if args == ["all"]:
        args = list(S)
    for oid in args:
        for lod in (0, 1):
            try:
                process(oid, lod)
            except Exception as ex:
                import traceback
                traceback.print_exc()
                print("FAILED", oid, lod, ex)
