"""Render a character: blender -b <blend> --python preview.py -- <char> <texdir> <out.png>"""
import bpy, sys, math, os
from mathutils import Vector
name, tex, out = sys.argv[sys.argv.index("--") + 1:][:3]
sc = bpy.context.scene
for ob, k in ((bpy.data.objects["zombie_skin"], "skin"), (bpy.data.objects["zombie_cloth"], "cloth")):
    m = ob.data.materials[0]; nt = m.node_tree; N = nt.nodes; N.clear()
    o = N.new("ShaderNodeOutputMaterial"); b = N.new("ShaderNodeBsdfPrincipled"); nt.links.new(b.outputs[0], o.inputs[0])
    t = N.new("ShaderNodeTexImage"); t.image = bpy.data.images.load(f"{tex}/{name}_{k}_diff." + ("jpg" if k == "skin" else "webp")); nt.links.new(t.outputs[0], b.inputs["Base Color"])
    if k == "cloth": nt.links.new(t.outputs[1], b.inputs["Alpha"])
    t = N.new("ShaderNodeTexImage"); t.image = bpy.data.images.load(f"{tex}/{name}_{k}_nor.jpg"); t.image.colorspace_settings.name = "Non-Color"
    nm = N.new("ShaderNodeNormalMap"); nt.links.new(t.outputs[0], nm.inputs["Color"]); nt.links.new(nm.outputs[0], b.inputs["Normal"])
    b.inputs["Roughness"].default_value = 0.6 if k == "skin" else 0.92
def light(loc, e, col, s=2):
    l = bpy.data.lights.new("l", "AREA"); l.energy = e; l.color = col; l.size = s
    o = bpy.data.objects.new("l", l); o.location = loc; bpy.context.collection.objects.link(o)
    o.rotation_euler = (Vector((0, 0, 1.2)) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
light((2, -3, 3), 260, (1, .95, .85)); light((-3, -1.5, 2), 90, (.7, .8, 1)); light((0, 3, 3), 160, (.8, .9, 1))
w = sc.world or bpy.data.worlds.new("w"); sc.world = w; w.use_nodes = True
w.node_tree.nodes["Background"].inputs[0].default_value = (.16, .18, .2, 1) if "Background" in w.node_tree.nodes else (0, 0, 0, 1)
cam = bpy.data.objects.new("c", bpy.data.cameras.new("c")); bpy.context.collection.objects.link(cam); sc.camera = cam
sc.render.engine = "CYCLES"; sc.cycles.device = "CPU"; sc.cycles.samples = 24; sc.cycles.use_denoising = True
sc.view_settings.view_transform = "AgX"
H = max(v.co.z for v in bpy.data.objects["zombie_skin"].data.vertices)
shots = [((1.1, -3.4, 1.25), (0, 0, H * .53), 40, 520, 900), ((0.16, -0.75, H - .13), (0, 0, H - .16), 50, 700, 900), ((-1.6, 3.0, 1.4), (0, 0, H * .53), 40, 520, 900)]
fs = []
for i, (loc, tgt, lens, rx, ry) in enumerate(shots):
    cam.location = loc; cam.rotation_euler = (Vector(tgt) - Vector(loc)).to_track_quat("-Z", "Y").to_euler(); cam.data.lens = lens
    sc.render.resolution_x, sc.render.resolution_y = rx, ry
    sc.render.filepath = f"{out}_{i}.png"; bpy.ops.render.render(write_still=True)
