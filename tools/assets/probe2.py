import sys,os
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from common import *
import time
for mid in sys.argv[sys.argv.index("--")+1:]:
    reset(); ms=import_ph(mid); o=join(ms)
    me=o.data; mat,ls,lt,lv=face_arrays(me)
    for m in range(len(me.materials)):
        t=time.time()
        lab,flab=vertex_islands(me,mat==m)
        u,c=np.unique(flab[mat==m],return_counts=True)
        print("PROBE",mid,me.materials[m].name,"tris",int((lt[mat==m]-2).sum()),"islands",len(u),"median faces",np.median(c),"max",c.max(),"t",round(time.time()-t,1))
