import sys,os
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from common import *
for mid,mname in [("island_tree_01","island_tree_01"),("island_tree_03","island_tree_03"),("island_tree_02","island_tree_02"),("tree_small_02","tree_small_02_trunk")]:
    reset(); ms=import_ph(mid); o=join(ms); me=o.data
    mat,ls,lt,lv=face_arrays(me); mi=[m.name for m in me.materials].index(mname)
    lab,flab=vertex_islands(me,mat==mi)
    co=np.zeros(len(me.vertices)*3,np.float32); me.vertices.foreach_get("co",co); co=co.reshape(-1,3)
    for l in np.unique(flab[mat==mi]):
        fs=np.nonzero(flab==l)[0]
        vs=np.unique(lv[np.concatenate([np.arange(ls[f],ls[f]+lt[f]) for f in fs])])
        p=co[vs]; mn=p.min(0); mx=p.max(0)
        if len(fs)>150: print("ISL",mid,l,len(fs),[round(float(x),2) for x in mn],[round(float(x),2) for x in mx])
