"""Plain python: cow.glb (Quaternius, CC0) -> public/assets/models/cow.glb with scale, wrapper node and renamed clips."""
import json, struct, os, sys
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
src = os.path.join(ROOT, "raw-assets/extra/polypizza/cow_quaternius/cow.glb")
dst = os.path.join(ROOT, "public/assets/models/cow.glb")
b = open(src, "rb").read()
jl = struct.unpack("<I", b[12:16])[0]
g = json.loads(b[20 : 20 + jl])
rest = b[20 + jl :]
RENAME = {
    "Idle": "Idle", "Idle_2": "Idle2", "Idle_Headlow": "IdleHeadLow", "Eating": "Eat", "Walk": "Walk", "Gallop": "Run",
    "Death": "Death", "Attack_Headbutt": "Headbutt", "Attack_Kick": "Kick",
}
anims = []
for a in g["animations"]:
    n = a.get("name", "")
    if n in RENAME:
        a["name"] = RENAME[n]
        anims.append(a)
g["animations"] = anims
S = 0.33
scene = g["scenes"][g.get("scene", 0)]
roots = scene["nodes"]
g["nodes"].append({"name": "cow", "children": roots, "scale": [S, S, S], "translation": [0, 0.055 * S, -1.05 * S]})
scene["nodes"] = [len(g["nodes"]) - 1]
for m in g.get("materials", []):
    m["doubleSided"] = m.get("doubleSided", False)
js = json.dumps(g, separators=(",", ":")).encode()
js += b" " * ((4 - len(js) % 4) % 4)
out = b"glTF" + struct.pack("<II", 2, 12 + 8 + len(js) + len(rest)) + struct.pack("<I", len(js)) + b"JSON" + js + rest
open(dst, "wb").write(out)
print("cow written", len(out) // 1024, "KB", [a["name"] for a in anims])
