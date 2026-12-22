"""
The possessed woman, last stage: everything that is there so far into one GLB.
  blender -b --python tools/possessed/export.py -- <blend> <out.glb>
"""
import os, sys; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *

src, out = args()[:2]; bpy.ops.wm.open_mainfile(filepath=src)
rig = bpy.data.objects["Armature"]
for o in list(bpy.data.objects):
    if o is not rig and not (o.type == "MESH" and o.name.startswith(("skin", "cloth", "hair"))): bpy.data.objects.remove(o)
for o in bpy.context.view_layer.objects: o.select_set(True); o.hide_render = False
for o in bpy.data.objects:
    if o.type != "MESH": continue
    if not o.name.startswith("possessed"): o.name = "possessed_" + o.name
    o.parent = rig
    if not any(m.type == "ARMATURE" for m in o.modifiers): o.modifiers.new("Armature", "ARMATURE").object = rig
    for a in list(o.data.attributes):
        if a.name in ("kind", "tone", "zone") or a.name.startswith(("m_", "g_")): o.data.attributes.remove(a)
    m = bpy.data.materials.new(o.name); o.data.materials.clear(); o.data.materials.append(m)
bpy.context.view_layer.objects.active = rig
bpy.ops.export_scene.gltf(filepath=out, export_format="GLB", use_selection=True, export_animations=False, export_yup=True, export_skins=True, export_materials="EXPORT",
                          export_def_bones=False, export_tangents=False, export_morph=True, export_morph_normal=True, export_attributes=False)
print("EXPORTED", out, os.path.getsize(out) // 1024, "KB")
