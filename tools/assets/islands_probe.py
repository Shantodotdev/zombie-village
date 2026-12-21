import bpy,sys,os,numpy as np,time
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=os.path.abspath(sys.argv[-1]))
o=[o for o in bpy.context.scene.objects if o.type=='MESH'][0]
me=o.data
t=time.time()
nf=len(me.polygons)
mat=np.zeros(nf,np.int32); me.polygons.foreach_get('material_index',mat)
ls=np.zeros(nf,np.int32); me.polygons.foreach_get('loop_start',ls)
tot=np.zeros(nf,np.int32); me.polygons.foreach_get('loop_total',tot)
lv=np.zeros(len(me.loops),np.int32); me.loops.foreach_get('vertex_index',lv)
nv=len(me.vertices)
parent=np.arange(nv)
# label propagation via numpy: edges
edges=np.zeros(len(me.edges)*2,np.int32); me.edges.foreach_get('vertices',edges); edges=edges.reshape(-1,2)
import scipy
