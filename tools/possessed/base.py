"""
The possessed woman, stage 1: the body she once had (MakeHuman base mesh, CC0), starved, with long limbs and
fingers and a skeleton, saved as <work>/base.blend. Everything that makes her what she is comes in sculpt.py.

  blender -b --python tools/possessed/base.py -- <work>
"""
import bpy, os, sys
import numpy as np

WORK = sys.argv[sys.argv.index("--") + 1]
os.makedirs(WORK, exist_ok=True)
bpy.ops.preferences.addon_enable(module="bl_ext.user_default.mpfb")
from bl_ext.user_default.mpfb.services.humanservice import HumanService
from bl_ext.user_default.mpfb.services.targetservice import TargetService
from bl_ext.user_default.mpfb.services.locationservice import LocationService

TARGETS = LocationService.get_mpfb_data("targets")
X = "expression/units/caucasian/"


def both(name, w, w2=None):
    """The same on both sides, a little uneven if a second weight is given."""
    return {name.replace("*", "l"): w, name.replace("*", "r"): w if w2 is None else w2}


T = {
    X + "mouth-open": 1.0, X + "mouth-depression": 0.35,
    X + "eyebrows-left-inner-up": 0.5, X + "eyebrows-right-inner-up": 0.35, X + "eyebrows-left-down": 0.3, X + "eyebrows-right-down": 0.5,
    X + "eye-left-opened-up": 0.7, X + "eye-right-opened-up": 0.55, X + "neck-platysma": 0.8,
    "head/head-fat-decr": 1.0, "head/head-age-incr": 0.45, "head/head-oval": 0.5, "head/head-scale-vert-incr": 0.15,
    "forehead/forehead-temple-decr": 0.9, "chin/chin-triangle": 0.4, "chin/chin-width-decr": 0.4,
    "nose/nose-scale-horiz-decr": 0.45, "nose/nose-volume-decr": 0.35, "nose/nose-hump-incr": 0.25,
    "mouth/mouth-upperlip-volume-decr": 0.7, "mouth/mouth-lowerlip-volume-decr": 0.6,
    "neck/neck-scale-horiz-decr": 0.5, "neck/neck-scale-depth-decr": 0.4, "neck/measure-neck-height-incr": 0.35,
    "torso/torso-scale-depth-decr": 0.35, "stomach/stomach-tone-incr": 0.6, "stomach/stomach-pregnant-decr": 0.5,
    "hands/l-hand-fingers-length-incr": 1.15, "hands/r-hand-fingers-length-incr": 1.15,
    "hands/l-hand-fingers-diameter-decr": 0.7, "hands/r-hand-fingers-diameter-decr": 0.7,
    "hands/l-hand-scale-incr": 0.25, "hands/r-hand-scale-incr": 0.25,
    "arms/measure-lowerarm-length-incr": 0.55, "arms/measure-upperarm-length-incr": 0.35,
    "legs/measure-lowerleg-height-incr": 0.3, "breast/breast-volume-vert-down": 0.0,
}
T |= both("eyes/*-eye-push1-in", 1.0) | both("eyes/*-eye-bag-incr", 0.7, 0.5) | both("eyes/*-eye-scale-incr", 0.35)
T |= both("cheek/*-cheek-volume-decr", 1.2, 1.1) | both("cheek/*-cheek-inner-decr", 0.8) | both("cheek/*-cheek-bones-incr", 0.8, 0.7)
T |= both("arms/*-upperarm-fat-decr", 1.0) | both("arms/*-lowerarm-fat-decr", 1.0) | both("arms/*-upperarm-muscle-decr", 0.6)
T |= both("legs/*-upperleg-fat-decr", 1.0) | both("legs/*-lowerleg-fat-decr", 0.8)

for coll in (bpy.data.objects, bpy.data.meshes):
    for x in list(coll): coll.remove(x)
macro = TargetService.get_default_macro_info_dict()
macro.update(gender=0.0, age=0.56, muscle=0.3, weight=0.0, height=0.56, proportions=0.6, race=dict(asian=0.25, caucasian=0.75, african=0), cupsize=0.0, firmness=0.5)
body = HumanService.create_human(macro_detail_dict=macro, scale=0.1, mask_helpers=False, feet_on_ground=True)
for t, w in T.items():
    p = os.path.join(TARGETS, t + ".target.gz")
    if w and os.path.exists(p): TargetService.load_target(body, p, weight=w)
    elif w: print("MISSING", t)
TargetService.bake_targets(body)
rig = HumanService.add_builtin_rig(body, "game_engine")
rig.name = "Armature"; body.name = "body"
for m in list(body.modifiers):
    if m.type != "ARMATURE": body.modifiers.remove(m)
P = np.zeros(len(body.data.vertices) * 3); body.data.vertices.foreach_get("co", P); P = P.reshape(-1, 3)
print("HEIGHT", P[:13380, 2].max(), len(P), [g.name for g in body.vertex_groups if "joint" not in g.name])
for b in rig.data.bones: print(b.name, [round(x, 3) for x in b.head_local], [round(x, 3) for x in b.tail_local])
bpy.ops.wm.save_as_mainfile(filepath=f"{WORK}/base.blend")
