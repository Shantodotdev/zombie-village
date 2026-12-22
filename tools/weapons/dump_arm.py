"""
Right arm of the MPFB / MakeHuman (CC0) base mesh -> <workdir>/arm.npz: subdivided mesh, UVs,
skin weights of the "default" rig (finger, metacarpal and forearm twist bones) and joint positions.
Everything after this (shape, skeleton, poses, textures) is done by build_arms.py without Blender.

  blender -b -t 2 --python tools/weapons/dump_arm.py -- <workdir>
"""
import bpy, bmesh, sys, os
import numpy as np

WORK = sys.argv[sys.argv.index("--") + 1]
os.makedirs(WORK, exist_ok=True)
bpy.ops.preferences.addon_enable(module="bl_ext.user_default.mpfb")
from bl_ext.user_default.mpfb.services.humanservice import HumanService
from bl_ext.user_default.mpfb.services.targetservice import TargetService

for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)
macro = TargetService.get_default_macro_info_dict()
macro.update(gender=1.0, age=0.56, muscle=0.7, weight=0.45, height=0.55, proportions=0.6,
             race=dict(asian=0.1, caucasian=0.8, african=0.1))
body = HumanService.create_human(macro_detail_dict=macro, scale=0.1, mask_helpers=False, feet_on_ground=True)
TargetService.bake_targets(body)
rig = HumanService.add_builtin_rig(body, "default")
for m in list(body.modifiers):
    body.modifiers.remove(m)
bones = [b for b in rig.data.bones if b.name.endswith(".R")]
keep_b = [b.name for b in bones if b.name.split("0")[0] in ("upperarm", "lowerarm") or b.name.startswith(("wrist", "metacarpal", "finger"))]
names = [g.name for g in body.vertex_groups]
sel = {"body", "fingernails"}
print("GROUPS", [n for n in names if "nail" in n or "hand" in n.lower()][:20], keep_b)
isbody = np.zeros(len(body.data.vertices), bool)
armw = np.zeros(len(body.data.vertices))
for v in body.data.vertices:
    for e in v.groups:
        n = names[e.group]
        if n == "body" and e.weight > 0.5:
            isbody[v.index] = True
        if n in keep_b:
            armw[v.index] += e.weight
        if n == "upperarm01.R":
            armw[v.index] -= e.weight
bm = bmesh.new(); bm.from_mesh(body.data); bm.verts.ensure_lookup_table()
bmesh.ops.delete(bm, geom=[bm.verts[i] for i in np.nonzero(~(isbody & (armw > 0.35)))[0]], context="VERTS")
bm.to_mesh(body.data); bm.free()
bpy.ops.object.select_all(action="DESELECT"); body.select_set(True); bpy.context.view_layer.objects.active = body
out = {}
for level in (0, 1, 2):
    if level:
        m = body.modifiers.new("s", "SUBSURF"); m.levels = 1
        bpy.ops.object.modifier_apply(modifier="s")
    me = body.data
    n = len(me.vertices)
    co = np.empty(n * 3); me.vertices.foreach_get("co", co)
    quads = np.array([list(p.vertices) + ([p.vertices[-1]] if len(p.vertices) == 3 else []) for p in me.polygons], np.int32)
    uvl = me.uv_layers[0].data
    uv = np.array([[tuple(uvl[li].uv) for li in (list(p.loop_indices) + ([p.loop_indices[-1]] if len(p.vertices) == 3 else []))] for p in me.polygons], np.float32)
    W = np.zeros((n, len(keep_b)), np.float32); nail = np.zeros(n, np.float32)
    ix = {k: i for i, k in enumerate(keep_b)}
    for v in me.vertices:
        for e in v.groups:
            g = names[e.group]
            if g in ix:
                W[v.index, ix[g]] = e.weight
            elif g == "fingernails":
                nail[v.index] = e.weight
    out.update({f"co{level}": co.reshape(-1, 3), f"quads{level}": quads, f"uv{level}": uv, f"w{level}": W, f"nail{level}": nail})
    print("LEVEL", level, n, len(quads), "nails", int((nail > 0.5).sum()))
out["bones"] = np.array(keep_b)
out["head"] = np.array([rig.data.bones[b].head_local[:] for b in keep_b])
out["tail"] = np.array([rig.data.bones[b].tail_local[:] for b in keep_b])
np.savez(os.path.join(WORK, "arm.npz"), **out)
print("DUMPED")
