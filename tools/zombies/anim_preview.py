# exec'd by animate_humans.py: contact sheet of every clip (workbench, 5 poses each)
sc.render.engine = "BLENDER_WORKBENCH"
sc.display.shading.light = "STUDIO"
sc.display.shading.color_type = "SINGLE"
sc.display.shading.show_cavity = True
sc.render.resolution_x = sc.render.resolution_y = 300
cam = bpy.data.objects.new("pc", bpy.data.cameras.new("pc"))
bpy.context.collection.objects.link(cam)
sc.camera = cam
loc, tgt = Vector((2.9, -2.9, 1.5)), Vector((0, 0, 0.8))
cam.location = loc
cam.rotation_euler = (tgt - loc).to_track_quat("-Z", "Y").to_euler()
cam.data.lens = 42
os.makedirs(PREVIEW, exist_ok=True)
gm = bpy.data.meshes.new("ground")
gm.from_pydata([(-3, -3, 0), (3, -3, 0), (3, 3, 0), (-3, 3, 0)], [], [(0, 1, 2, 3)])
go = bpy.data.objects.new("ground", gm)
bpy.context.collection.objects.link(go)
for n, a in ACTS.items():
    rig.animation_data.action = a
    if a.slots: rig.animation_data.action_slot = a.slots[0]
    f0, f1 = a.frame_range
    for i in range(5):
        sc.frame_set(round(f0 + (f1 - f0) * i / (4 if "eath" in n else 5)))
        sc.render.filepath = f"{PREVIEW}/{n}_{i}.png"
        bpy.ops.render.render(write_still=True)
bpy.data.objects.remove(go)
bpy.data.objects.remove(cam)
