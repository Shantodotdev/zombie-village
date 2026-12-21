# usage: blender -b --factory-startup --python render.py -- in.(glb|gltf) out.png W H elev azim [transparent=1] [only_obj_prefix]
import bpy, sys, math, mathutils
a=sys.argv[sys.argv.index("--")+1:]
src,out=a[0],a[1]; W,H=int(a[2]),int(a[3]); elev=float(a[4]); azim=float(a[5])
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
ms=[o for o in bpy.context.scene.objects if o.type=='MESH']
if len(a)>7:
    for o in ms:
        if not o.name.startswith(a[7]): bpy.data.objects.remove(o)
    ms=[o for o in bpy.context.scene.objects if o.type=='MESH']
mn=mathutils.Vector((1e9,)*3);mx=mathutils.Vector((-1e9,)*3)
for o in ms:
    for c in o.bound_box:
        w=o.matrix_world@mathutils.Vector(c)
        for i in range(3): mn[i]=min(mn[i],w[i]);mx[i]=max(mx[i],w[i])
ctr=(mn+mx)/2; size=(mx-mn)
sc=bpy.context.scene
sc.render.engine='BLENDER_EEVEE'
try: sc.render.engine='BLENDER_EEVEE_NEXT'
except Exception: pass
sc.render.resolution_x=W; sc.render.resolution_y=H
sc.render.film_transparent=(len(a)<7 or a[6]=='1')
sc.render.image_settings.file_format='PNG'; sc.render.image_settings.color_mode='RGBA'
sc.render.filepath=out
# world light
w=bpy.data.worlds.new("w"); sc.world=w; w.use_nodes=True
bg=w.node_tree.nodes['Background']; bg.inputs[0].default_value=(0.75,0.8,0.9,1); bg.inputs[1].default_value=1.0
sun=bpy.data.lights.new("s",'SUN'); sun.energy=3.0; so=bpy.data.objects.new("s",sun); sc.collection.objects.link(so)
so.rotation_euler=(math.radians(50),0,math.radians(30+azim))
cam=bpy.data.cameras.new("c"); cam.type='ORTHO'
co=bpy.data.objects.new("c",cam); sc.collection.objects.link(co); sc.camera=co
d=max(size)*3
e=math.radians(elev); az=math.radians(azim)
co.location=ctr+mathutils.Vector((math.sin(az)*math.cos(e)*d*-1*-1*0+(-math.sin(az))*math.cos(e)*d*-1, -math.cos(az)*math.cos(e)*d, math.sin(e)*d))
co.location=ctr+mathutils.Vector((math.sin(az)*math.cos(e)*d, -math.cos(az)*math.cos(e)*d, math.sin(e)*d))
direction=ctr-co.location
co.rotation_euler=direction.to_track_quat('-Z','Y').to_euler()
# fit
asp=W/H
if elev>5: fit_w=math.hypot(size.x,size.y)*1.0; fit_h=size.z*math.cos(e)+fit_w*math.sin(e)
else:
    fit_w=size.x if abs(math.sin(az))<0.7 else size.y; fit_h=size.z
cov_h=max(fit_h*1.06, fit_w*1.06/asp)
cam.ortho_scale=cov_h*max(1.0,asp)
if len(a)>8 and a[8]=="bottom":
    # place base at bottom of image (billboard)
    co.location.z-= (cov_h/2 - size.z/2 - size.z*0.015)*math.cos(e)
bpy.ops.render.render(write_still=True)
print("RENDERED",out,[round(x,2) for x in size])
