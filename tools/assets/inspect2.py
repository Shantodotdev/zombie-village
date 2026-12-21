import bpy, sys, os, glob, mathutils
ids=sys.argv[sys.argv.index("--")+1:]
for d in ids:
    f=glob.glob(f"raw-assets/polyhaven/models/{d}/*_1k.gltf")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=os.path.abspath(f[0]))
    for o in bpy.context.scene.objects:
        if o.type!='MESH': continue
        mn=[1e9]*3;mx=[-1e9]*3
        for c in o.bound_box:
            w=o.matrix_world@mathutils.Vector(c)
            for i in range(3): mn[i]=min(mn[i],w[i]);mx[i]=max(mx[i],w[i])
        per={}
        for p in o.data.polygons: per[p.material_index]=per.get(p.material_index,0)+len(p.vertices)-2
        print("INFO",d,o.name,[m.name for m in o.data.materials],per,[round(x,2) for x in mn],[round(x,2) for x in mx], "scale",tuple(round(x,2) for x in o.scale),"par",o.parent.name if o.parent else None)
    for m in bpy.data.materials:
        print("MAT",d,m.name,m.blend_method if hasattr(m,'blend_method') else '', getattr(m,'surface_render_method',''), m.use_backface_culling)
