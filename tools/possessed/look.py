"""
Pictures of the possessed woman as the game will show her: <work>/<prefix>_*.png
  blender -b --python tools/possessed/look.py -- <blend> <work> <textures> <prefix> <pose> <shots> [day|night] [samples]
Shots: any of face, eyes, side, back, whole, front, hand (or all). Pose: "rest" or one of poses.json, e.g. spiderIdle@0.
"""
import os, sys; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *

src, WORK, TEX, PRE, POSE, SHOTS = args()[:6]; WHEN = args()[6] if len(args()) > 6 else "night"; SAM = int(args()[7]) if len(args()) > 7 else 24
bpy.ops.wm.open_mainfile(filepath=src); rig = bpy.data.objects["Armature"]
over = POSE.startswith("bridge"); M = bones = None
if POSE != "rest": A, bones = poses(f"{WORK}/poses.json", {b.name: np.array(b.head_local) for b in rig.data.bones}); M = A[POSE]


def dress(ob, key, cut, folds=None):
    clay(ob); m = ob.data.materials[0]; nt = m.node_tree; N = nt.nodes; L = nt.links; B = N["Principled BSDF"]

    def T(kind, data):
        for ext in ("webp", "jpg"):
            f = f"{TEX}/possessed_{folds if folds and kind == 'nor' else key}_{kind}.{ext}"
            if os.path.exists(f): break
        t = N.new("ShaderNodeTexImage"); t.image = bpy.data.images.load(f)
        if data: t.image.colorspace_settings.name = "Non-Color"
        return t
    t = T("diff", False); L.new(t.outputs[0], B.inputs["Base Color"])
    if cut: k = N.new("ShaderNodeMath"); k.operation = "GREATER_THAN"; k.inputs[1].default_value = cut; L.new(t.outputs[1], k.inputs[0]); L.new(k.outputs[0], B.inputs["Alpha"])
    t = T("nor", True); nm = N.new("ShaderNodeNormalMap"); L.new(t.outputs[0], nm.inputs["Color"]); L.new(nm.outputs[0], B.inputs["Normal"])
    if ob.data.uv_layers.active: nm.uv_map = ob.data.uv_layers.active.name
    t = T("arm", True); s = N.new("ShaderNodeSeparateColor"); L.new(t.outputs[0], s.inputs[0]); L.new(s.outputs[1], B.inputs["Roughness"])


H = {}
for ob in list(bpy.data.objects):
    if ob.type != "MESH": continue
    n = ob.name
    if not n.startswith(("skin", "cloth", "hair")) or (n.endswith("bridge") and not over) or (n.endswith("spider") and over): bpy.data.objects.remove(ob); continue
    if ob.data.shape_keys:
        k = ob.data.shape_keys.key_blocks; k = k["hang"] if "hang" in k else k["Basis" if M is None else "bridge" if over else "spider"]; a = np.zeros(len(ob.data.vertices) * 3, np.float32); k.data.foreach_get("co", a); ob.shape_key_clear(); set_co(ob.data, a.reshape(-1, 3))
    dress(ob, {"s": "skin", "c": "cloth", "h": "hair"}[n[0]], {"s": 0, "c": .5, "h": .35}[n[0]], "cloth_" + ("bridge" if over else "spider") if n[0] == "c" else None)
    for m in list(ob.modifiers): ob.modifiers.remove(m)
    if M is not None: set_co(ob.data, pose(co(ob.data), weights(ob, bones), M))
def at(b, p):
    p = np.array(p, float)
    if M is None: return p
    m = M[bones.index(b)]; return m[:3, :3] @ p + m[:3, 3]


def way(b, v):
    v = np.array(v, float); return v if M is None else M[bones.index(b)][:3, :3] @ v


rest = {b.name: np.array(b.head_local) for b in rig.data.bones}
c = at("head", (0, -.075, 1.505)); f = way("head", (0, -1, 0)); sd = way("head", (1, 0, 0)); e = at("head", (0, -.1, 1.535)); h = at("hand_l", rest["hand_l"] + [.03, -.08, -.05])
hd = -1 if not over else -1                                                         # she looks towards -y in both
S = {"face": (c + f * .62 + sd * .10 + [0, 0, .05], c, 60, 800, 900), "eyes": (e + f * .34 + sd * .08, e, 70, 900, 520), "side": (c + f * .35 + sd * .55 + [0, 0, .12], c, 60, 800, 900),
     "whole": ((1.35, -2.1, 1.15), (0, -.12, .36), 48, 1100, 850), "front": ((.25, -2.3, .95), (0, -.1, .36), 50, 900, 850), "back": ((-1.1, 1.7, 1.25), (0, -.1, .38), 48, 1100, 850), "top": ((.5, -.3, 2.1), (0, -.2, .3), 45, 800, 900),
     "hand": (h + [.22, -.30, .28], h, 50, 700, 700), "far": ((1.6, -5.2, 1.6), (0, 0, .4), 50, 700, 600)}
g = bpy.data.meshes.new("g"); g.from_pydata([(-6, -6, 0), (6, -6, 0), (6, 6, 0), (-6, 6, 0)], [], [(0, 1, 2, 3)]); go = bpy.data.objects.new("g", g); bpy.context.collection.objects.link(go); clay(go, (.05, .045, .035), .95)
if M is None: go.hide_render = True
night = [((1.3, -1.7, 1.9), 26, (1, .72, .42), .12), ((-2.2, .6, 3.2), 40, (.55, .68, 1), .5), ((-.4, 2.4, 1.6), 14, (.6, .75, 1), .5)]
day = [((3, -2, 5), 900, (1, .95, .86), .3), ((-3, -2, 4), 260, (.65, .8, 1), 5)]
studio(SAM, (.012, .015, .022) if WHEN == "night" else (.28, .33, .42), night if WHEN == "night" else day)
shoot(f"{WORK}/{PRE}", S if SHOTS == "all" else {k: S[k] for k in SHOTS.split(",")})
