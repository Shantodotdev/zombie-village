import bpy, math, mathutils, os


def render(src, out, W=500, H=500, elev=10.0, azim=20.0, transparent=True, only_prefix=None, bottom=False,
           ortho_w=None, ortho_h=None, sun=3.0, ambient=1.0, light_az=30.0, bg=(0.75, 0.8, 0.9)):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=src)
    ms = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    if only_prefix:
        for o in ms:
            if not o.name.startswith(only_prefix):
                bpy.data.objects.remove(o)
        ms = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    mn = mathutils.Vector((1e9,) * 3)
    mx = mathutils.Vector((-1e9,) * 3)
    for o in ms:
        for c in o.bound_box:
            w = o.matrix_world @ mathutils.Vector(c)
            for i in range(3):
                mn[i] = min(mn[i], w[i])
                mx[i] = max(mx[i], w[i])
    ctr = (mn + mx) / 2
    size = mx - mn
    sc = bpy.context.scene
    try:
        sc.render.engine = "BLENDER_EEVEE_NEXT"
    except Exception:
        sc.render.engine = "BLENDER_EEVEE"
    sc.render.resolution_x = W
    sc.render.resolution_y = H
    sc.render.film_transparent = transparent
    sc.render.image_settings.file_format = "PNG"
    sc.render.image_settings.color_mode = "RGBA"
    sc.render.filepath = out
    w = bpy.data.worlds.new("w")
    sc.world = w
    w.use_nodes = True
    b = w.node_tree.nodes["Background"]
    b.inputs[0].default_value = (bg[0], bg[1], bg[2], 1)
    b.inputs[1].default_value = ambient
    sd = bpy.data.lights.new("s", "SUN")
    sd.energy = sun
    so = bpy.data.objects.new("s", sd)
    sc.collection.objects.link(so)
    so.rotation_euler = (math.radians(50), 0, math.radians(light_az + azim))
    cam = bpy.data.cameras.new("c")
    cam.type = "ORTHO"
    co = bpy.data.objects.new("c", cam)
    sc.collection.objects.link(co)
    sc.camera = co
    d = max(size) * 3 + 1
    e = math.radians(elev)
    az = math.radians(azim)
    co.location = ctr + mathutils.Vector((math.sin(az) * math.cos(e) * d, -math.cos(az) * math.cos(e) * d, math.sin(e) * d))
    co.rotation_euler = (ctr - co.location).to_track_quat("-Z", "Y").to_euler()
    asp = W / H
    if ortho_h:
        cov_h = ortho_h
    else:
        if elev > 5:
            fit_w = math.hypot(size.x, size.y)
            fit_h = size.z * math.cos(e) + fit_w * math.sin(e)
        else:
            fit_w = size.x if abs(math.sin(az)) < 0.7 else size.y
            fit_h = size.z
        cov_h = max(fit_h * 1.06, fit_w * 1.06 / asp)
    cam.ortho_scale = cov_h * max(1.0, asp)
    if bottom:
        co.location.z += (mn.z + cov_h / 2 - cov_h * 0.01) - ctr.z
    bpy.ops.render.render(write_still=True)
    return [round(x, 3) for x in size]
