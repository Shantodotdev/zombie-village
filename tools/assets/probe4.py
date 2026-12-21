import sys,os
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from common import *
for mid in ["shrub_01","shrub_04","shrub_03","shrub_02","grass_medium_02","nettle_plant","grass_medium_01","dandelion_01","celandine_01"]:
    reset(); ms=import_ph(mid)
    for o in ms:
        me=o.data
        mat,ls,lt,lv=face_arrays(me)
        lab,flab=vertex_islands(me)
        co=np.zeros(len(me.vertices)*3,np.float32); me.vertices.foreach_get("co",co); co=co.reshape(-1,3)
        uniq,inv=np.unique(lab[lv[ls]],return_inverse=True)
        # centroid per island: use vertices
        ul,vi=np.unique(lab,return_inverse=True)
        cx=np.zeros(len(ul)); cnt=np.bincount(vi)
        np.add.at(cx,vi,co[:,0]); cx/=cnt
        cy=np.zeros(len(ul)); np.add.at(cy,vi,co[:,1]); cy/=cnt
        used=np.zeros(len(ul),bool); used[np.unique(vi[lv])]=True
        xs=np.sort(cx[used]); gaps=np.diff(xs)
        big=np.nonzero(gaps>0.08)[0]
        print("PR",mid,o.name,"tris",tri_count(o),"islands",int(used.sum()),"xrange",round(xs[0],2),round(xs[-1],2),"biggaps",[(round(xs[i],2),round(gaps[i],2)) for i in big][:12], "yrange",round(cy[used].min(),2),round(cy[used].max(),2))
