"""blender -b --factory-startup --python billboards.py -- <tree ids>  -> public/assets/models/<id>_billboard.png (+work/billboard_<id>.json)"""
import sys, os, json
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from renderlib import render
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
ids = sys.argv[sys.argv.index("--") + 1 :]
for tid in ids:
    meta = json.load(open(os.path.join(ROOT, "tools/assets/work", f"meta_{tid}.json")))
    h = meta["height"]
    w = meta["size"][0]
    if h / w > 1.45:
        pw, ph = 512, 1024
    else:
        pw, ph = 512, 512
    Wq = max(w * 1.06, h * 1.03 * pw / ph)
    Hq = Wq * ph / pw
    out = os.path.join(ROOT, "public/assets/models", f"{tid}_billboard.png")
    render(os.path.join(ROOT, "public/assets/models", f"{tid}.glb"), out, pw, ph, 0.0, 0.0, True, None, True, ortho_h=Hq,
           sun=2.2, ambient=1.3, light_az=-25.0)
    json.dump(dict(px=[pw, ph], size_m=[round(Wq, 3), round(Hq, 3)]), open(os.path.join(ROOT, "tools/assets/work", f"billboard_{tid}.json"), "w"))
    print("BILLBOARD", tid, pw, ph, round(Wq, 2), round(Hq, 2))
