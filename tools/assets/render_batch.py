# blender -b --factory-startup --python render_batch.py -- W H elev azim in1.glb:out1.png in2.glb:out2.png ...
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from renderlib import render
a = sys.argv[sys.argv.index("--") + 1 :]
W, H, elev, azim = int(a[0]), int(a[1]), float(a[2]), float(a[3])
for pair in a[4:]:
    s, o = pair.split("::")
    print("RENDERED", o, render(s, o, W, H, elev, azim))
