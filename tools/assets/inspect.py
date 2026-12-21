import bpy, sys, os, glob
root="raw-assets/polyhaven/models"
for d in sorted(os.listdir(root)):
    f=glob.glob(f"{root}/{d}/*_1k.gltf")+glob.glob(f"{root}/{d}/*.gltf")
    if not f: print(d,"NO GLTF"); continue
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=os.path.abspath(f[0]))
    ms=[o for o in bpy.context.scene.objects if o.type=='MESH']
    tris=sum(sum(len(p.vertices)-2 for p in o.data.polygons) for o in ms)
    import mathutils
    mn=[1e9]*3;mx=[-1e9]*3
    for o in ms:
        for c in o.bound_box:
            w=o.matrix_world@mathutils.Vector(c)
            for i in range(3): mn[i]=min(mn[i],w[i]);mx[i]=max(mx[i],w[i])
    imgs=[(i.name,i.size[0],i.size[1]) for i in bpy.data.images]
    print("INFO",d,"meshes",len(ms),"mats",len(bpy.data.materials),"tris",tris,"bbox",[round(x,2) for x in mn],[round(x,2) for x in mx],imgs[:4],len(imgs))
