"""
Stage 3: clips for the villagers, and the GLB.

  blender -b <work>/<id>.blend --python tools/villagers/animate.py -- <id> <outdir>

Everyday motion comes from the CC0 Universal Animation Library (retargeted as world-space rotations relative to the
rest pose); work, petting, hauling, cowering are posed here with two-bone IK. Feet are pinned or walk at constant speed.
"""
import bpy, sys, os, math, glob, json
import numpy as np
from mathutils import Vector, Quaternion, Matrix, noise

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from people import PEOPLE

argv = sys.argv[sys.argv.index("--") + 1:]
NAME, OUT = argv[0], argv[1]
ME = PEOPLE[NAME]
os.makedirs(OUT, exist_ok=True)
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
UAL1 = glob.glob(ROOT + "/raw-assets/zombies/ual1/x/*/Godot/*.glb")[0]
UAL2 = glob.glob(ROOT + "/raw-assets/zombies/ual2/x/*/Unreal-Godot/UAL2_Standard.glb")[0]
FPS = 30
sc = bpy.context.scene
sc.render.fps = FPS

rig = bpy.data.objects["Armature"]
FINGERS = ["thumb", "index", "middle", "ring", "pinky"]
BONES = ["pelvis", "spine_01", "spine_02", "spine_03", "neck_01", "head"]
for s in "lr":
    BONES += [f"clavicle_{s}", f"upperarm_{s}", f"lowerarm_{s}", f"hand_{s}"]
    BONES += [f"{f}_0{i}_{s}" for f in FINGERS for i in (1, 2, 3)]
    BONES += [f"thigh_{s}", f"calf_{s}", f"foot_{s}", f"ball_{s}"]
# which bone (or point) each bone points at: defines its rest direction in both skeletons
AIM = {"pelvis": "spine_01", "spine_01": "spine_02", "spine_02": "spine_03", "spine_03": "neck_01", "neck_01": "head"}
for s in "lr":
    AIM.update({f"clavicle_{s}": f"upperarm_{s}", f"upperarm_{s}": f"lowerarm_{s}", f"lowerarm_{s}": f"hand_{s}", f"hand_{s}": f"middle_01_{s}",
                f"thigh_{s}": f"calf_{s}", f"calf_{s}": f"foot_{s}", f"foot_{s}": f"ball_{s}"})
    for f in FINGERS:
        AIM[f"{f}_01_{s}"] = f"{f}_02_{s}"; AIM[f"{f}_02_{s}"] = f"{f}_03_{s}"


def ual1_name(b):
    if b in ("pelvis",): return "DEF-hips"
    if b.startswith("spine_0"): return f"DEF-spine.00{b[-1]}"
    if b == "neck_01": return "DEF-neck"
    if b == "head": return "DEF-head"
    base, s = b.rsplit("_", 1); S = "." + s.upper()
    m = {"clavicle": "shoulder", "upperarm": "upper_arm", "lowerarm": "forearm", "hand": "hand", "thigh": "thigh", "calf": "shin", "foot": "foot", "ball": "toe"}
    if base in m: return "DEF-" + m[base] + S
    f, i = base.split("_")
    return f"DEF-{'thumb' if f == 'thumb' else 'f_' + f}.{i}{S}"


def load(path, namer):
    before = set(bpy.data.objects); acts = set(bpy.data.actions)
    bpy.ops.import_scene.gltf(filepath=path)
    new = set(bpy.data.objects) - before
    arm = next(o for o in new if o.type == "ARMATURE")
    names = {b.name.lower(): b.name for b in arm.data.bones}
    mp = {}
    for b in BONES:
        n = namer(b).lower()
        if n in names: mp[b] = names[n]
    clips = {}
    for a in set(bpy.data.actions) - acts:
        clips[a.name.split(".")[0]] = a
    print("SRC", os.path.basename(path), len(mp), "bones mapped; missing", [b for b in BONES if b not in mp][:12])
    for t in arm.animation_data.nla_tracks if arm.animation_data else []: t.mute = True
    return dict(arm=arm, map=mp, clips=clips, objs=new)


def head_of(arm, name, posed=False):
    return arm.matrix_world @ (arm.pose.bones[name].head if posed else arm.data.bones[name].head_local)


def rot(m): return m.to_quaternion().normalized()


SRC1, SRC2 = load(UAL1, ual1_name), load(UAL2, lambda b: b)
tgt_rest = {b: rot(rig.matrix_world @ rig.data.bones[b].matrix_local) for b in BONES}
tgt_head = {b: rig.matrix_world @ rig.data.bones[b].head_local for b in BONES}
tgt_dir = {b: (tgt_head[AIM[b]] - tgt_head[b]).normalized() for b in AIM}
tgt_hip = tgt_head["pelvis"].z
tgt_leg = (tgt_head["thigh_l"] - tgt_head["calf_l"]).length + (tgt_head["calf_l"] - tgt_head["foot_l"]).length


def set_action(arm, act):
    arm.animation_data_create()
    arm.animation_data.action = act
    if hasattr(arm.animation_data, "action_slot") and act.slots:
        arm.animation_data.action_slot = act.slots[0]


def tilt_twist(a, b):
    return a.rotation_difference(b)


def prep(src):
    """Alignment from our rest pose to the source rest pose, per bone (world space)."""
    arm, mp = src["arm"], src["map"]
    src["rest"] = {b: rot(arm.matrix_world @ arm.data.bones[mp[b]].matrix_local) for b in mp}
    src["align"] = {}
    H = {b: head_of(arm, mp[b]) for b in mp}
    for b in mp:
        if b in AIM and AIM[b] in H and b not in ("pelvis", "spine_01", "spine_02", "spine_03", "neck_01"):
            d = (H[AIM[b]] - H[b]).normalized()
            src["align"][b] = tilt_twist(tgt_dir[b], d)
        else: src["align"][b] = Quaternion()
    # leaf bones inherit their parent's alignment
    for b in mp:
        if b not in AIM and b != "head":
            par = {"ball": "foot"}.get(b.split("_")[0])
            p = f"{par}_{b[-1]}" if par else b.replace("_03_", "_02_")
            src["align"][b] = src["align"].get(p, Quaternion())
    src["hip"] = H["pelvis"].z
    src["leg"] = (H["thigh_l"] - H["calf_l"]).length + (H["calf_l"] - H["foot_l"]).length


prep(SRC1); prep(SRC2)


def sample(src, clip, t0=0.0, t1=None, speed=1.0, loop=True):
    """-> list of frames: ({bone: world delta rotation}, pelvis offset)"""
    arm, mp = src["arm"], src["map"]
    act = src["clips"][clip]
    set_action(arm, act)
    f0, f1 = act.frame_range
    dur = (f1 - f0) / FPS
    t1 = dur if t1 is None else min(t1, dur)
    n = max(2, round((t1 - t0) / speed * FPS))
    k = tgt_leg / src["leg"]
    out = []
    p0 = None
    for i in range(n + 1):
        f = f0 + (t0 + (t1 - t0) * i / n) * FPS
        sc.frame_set(int(f), subframe=f - int(f))
        pb = arm.pose.bones
        fr = {b: (rot(arm.matrix_world @ pb[mp[b]].matrix) @ src["rest"][b].inverted()) @ src["align"][b] for b in mp}
        p = head_of(arm, mp["pelvis"], True)
        out.append((fr, Vector((p.x * k, p.y * k, (p.z - src["hip"]) * k))))
    if loop:  # in place
        for fr, p in out: pass
    set_action(arm, act)
    return out


X = Vector((1, 0, 0)); Y = Vector((0, 1, 0)); Z = Vector((0, 0, 1)); FWD = Vector((0, -1, 0))
PARENT = {b: rig.data.bones[b].parent.name for b in BONES if rig.data.bones[b].parent}
RH = tgt_head
UPPER = {b for b in BONES if b.split("_")[0] in ("clavicle", "upperarm", "lowerarm", "hand", *FINGERS)}
SPINE = ["spine_01", "spine_02", "spine_03", "neck_01", "head"]
HEAD = ["neck_01", "head"]
ARM = {s: [b for b in BONES if b in UPPER and b.endswith("_" + s) and not b.startswith("clavicle")] for s in "lr"}
SG = {s: 1 if RH[f"hand_{s}"].x > 0 else -1 for s in "lr"}
rad = math.radians
tau = 2 * math.pi
R = lambda ax, deg: Quaternion(ax, rad(deg))
ease = lambda a, b, t: (lambda u: u * u * (3 - 2 * u))(max(0.0, min(1.0, (t - a) / (b - a))))
env = lambda t, a, b, c, d: ease(a, b, t) * (1 - ease(c, d, t))          # up between a..b, down between c..d

# ------------------------------------------------------------------ hands: which way they close, where a handle sits
HF = {}
for s in "lr":
    ax_ = Vector()
    for f in ("index", "middle", "ring", "pinky"):
        d1 = (RH[f"{f}_02_{s}"] - RH[f"{f}_01_{s}"]).normalized(); d2 = (RH[f"{f}_03_{s}"] - RH[f"{f}_02_{s}"]).normalized(); ax_ += d1.cross(d2).normalized()
    d = (RH[f"middle_01_{s}"] - RH[f"hand_{s}"]).normalized(); k = (RH[f"index_01_{s}"] - RH[f"pinky_01_{s}"]); k = (k - d * k.dot(d)).normalized(); a = (ax_ - d * ax_.dot(d)).normalized()
    if a.dot(k) < 0: flex = -1
    else: flex = 1
    palm = (k * flex).cross(d).normalized(); L = (RH[f"middle_01_{s}"] - RH[f"hand_{s}"]).length
    HF[s] = dict(k=k, d=d, palm=palm, flex=flex, L=L, grip=d * L * 0.93 + palm * 0.034)


def frame_q(s, K, P):
    """Hand rotation that lays the thumb-side axis on K and turns the palm towards P."""
    h = HF[s]; K = K.normalized(); P = (P - K * P.dot(K)).normalized(); D = K.cross(P) * (1 if h["k"].cross(h["palm"]).dot(h["d"]) > 0 else -1)
    a = Matrix((h["k"], h["palm"], h["d"])).transposed(); b = Matrix((K, P, D)).transposed(); a.col[2] = h["d"]; p2 = h["k"].cross(h["palm"]); a.col[2] = p2 * (1 if p2.dot(h["d"]) > 0 else -1)
    return (b @ a.inverted()).to_quaternion().normalized()


def fingers(fr, s, curl, thumb=None, spread=0.0, adduct=1.0):
    """curl 0 = flat hand, 1 = fist; thumb separately."""
    q = fr[f"hand_{s}"]; h = HF[s]; ax = h["k"] * h["flex"]
    for n, f in enumerate(("index", "middle", "ring", "pinky")):
        c = curl if not isinstance(curl, (list, tuple)) else curl[n]; tot = 0
        for i, a in ((1, 62), (2, 88), (3, 55)):
            tot += a * c - (8 if i == 1 else 14) * (1 - c); fr[f"{f}_0{i}_{s}"] = q @ Quaternion(ax, rad(tot)) @ Quaternion(h["palm"], rad((n - 1.4) * spread * h["flex"] * SG[s]))
    t = curl if thumb is None else thumb; t = t if not isinstance(t, (list, tuple)) else t[0]
    d = (RH[f"thumb_03_{s}"] - RH[f"thumb_02_{s}"]).normalized(); ta = d.cross(h["palm"]).normalized(); tot = 0
    ix = (RH[f"index_02_{s}"] - RH[f"thumb_01_{s}"]).normalized(); t1 = (RH[f"thumb_02_{s}"] - RH[f"thumb_01_{s}"]).normalized(); close = Quaternion(t1.cross(ix).normalized(), rad(24 * adduct))
    for i, a in ((1, 14), (2, 22), (3, 34)): tot += a * t; fr[f"thumb_0{i}_{s}"] = q @ close @ Quaternion(ta, rad(tot))


# ------------------------------------------------------------------ kinematics on frames ({bone: world delta}, pelvis offset)
def full(fr):
    for b in BONES:
        if b not in fr: fr[b] = fr[PARENT[b]].copy() if PARENT.get(b) in fr else Quaternion()
    return fr


def fk(fr, off, want=None):
    P = {"pelvis": RH["pelvis"] + off}
    for b in BONES[1:]:
        p = PARENT[b]; P[b] = P[p] + fr[p] @ (RH[b] - RH[p])
    return P


def turn(fr, bones, q):
    for b in bones: fr[b] = q @ fr[b]


def two_bone(fr, off, a, b, c, T, pole):
    P = fk(fr, off); A = P[a]; L1 = (RH[b] - RH[a]).length; L2 = (RH[c] - RH[b]).length; d = T - A; D = min(max(d.length, abs(L1 - L2) + 0.01), (L1 + L2) * 0.9985); u = d.normalized(); x = (L1 * L1 - L2 * L2 + D * D) / (2 * D); hgt = math.sqrt(max(0, L1 * L1 - x * x)); pl = pole - u * pole.dot(u); pl = pl.normalized(); E = A + u * x + pl * hgt; T2 = A + u * D
    for bone, src, dst, nx in ((a, A, E, b), (b, E, T2, c)):
        cur = (fr[bone] @ (RH[nx] - RH[bone])).normalized(); fr[bone] = (cur.rotation_difference((dst - src).normalized()) @ fr[bone]).normalized()


def leg(fr, off, s, T, q, knee=None):
    """Ankle to T with foot rotation q; the knee follows the toes."""
    toe = q @ (RH[f"ball_{s}"] - RH[f"foot_{s}"]); toe.z = 0; two_bone(fr, off, f"thigh_{s}", f"calf_{s}", f"foot_{s}", T, knee or (toe.normalized() + X * SG[s] * 0.12)); fr[f"foot_{s}"] = q.copy(); fr[f"ball_{s}"] = q.copy()


def arm(fr, off, s, T, q, elbow=None):
    """Wrist to T, hand rotation q; the twist of the wrist is shared with the forearm."""
    el = elbow or (X * SG[s] * 0.55 + Z * -0.8 + Y * 0.35); two_bone(fr, off, f"upperarm_{s}", f"lowerarm_{s}", f"hand_{s}", T, el)
    f = fr[f"lowerarm_{s}"]; axis = (f @ (RH[f"hand_{s}"] - RH[f"lowerarm_{s}"])).normalized(); rel = q @ f.inverted(); v = Vector((rel.x, rel.y, rel.z)); tw = 2 * math.atan2(v.dot(axis), rel.w)
    tw = (tw + math.pi) % tau - math.pi; fr[f"lowerarm_{s}"] = Quaternion(axis, tw * 0.55) @ f; u = fr[f"upperarm_{s}"]; ua = (u @ (RH[f"lowerarm_{s}"] - RH[f"upperarm_{s}"])).normalized(); fr[f"upperarm_{s}"] = Quaternion(ua, tw * 0.12) @ u; fr[f"hand_{s}"] = q.copy()


def hold(fr, off, s, G, K, P, elbow=None, curl=0.80):
    """Hand closed round a handle: G = centre of the grip, K = towards the thumb side, P = where the palm faces."""
    q = frame_q(s, K, P); arm(fr, off, s, G - q @ HF[s]["grip"], q, elbow); fingers(fr, s, curl, 0.7, 0.0, 0.0)


def lay(fr, off, s, C, D, P, elbow=None, curl=0.10, spread=2.0):
    """Open hand: palm centre at C, fingers along D, palm facing P."""
    h = HF[s]; sg = 1 if h["k"].cross(h["palm"]).dot(h["d"]) > 0 else -1; D = D.normalized(); P = (P - D * P.dot(D)).normalized(); K = P.cross(D) * sg; q = frame_q(s, K, P); arm(fr, off, s, C - q @ (h["d"] * h["L"] * 0.8 + h["palm"] * 0.018), q, elbow); fingers(fr, s, curl, curl * 0.6, spread)


def yaw_of(q, s): d = q @ (RH[f"ball_{s}"] - RH[f"foot_{s}"]); r = RH[f"ball_{s}"] - RH[f"foot_{s}"]; return math.atan2(d.y, d.x) - math.atan2(r.y, r.x)


SOLE = {}
for s in "lr":
    a, b = RH[f"foot_{s}"], RH[f"ball_{s}"]; f = Vector((b.x - a.x, b.y - a.y, 0)).normalized(); SOLE[s] = [(f"foot_{s}", Vector((a.x, a.y, 0)) - f * 0.045), (f"foot_{s}", Vector((b.x, b.y, 0))), (f"ball_{s}", Vector((b.x, b.y, 0)) + f * 0.055)]


def lowest(fr, off):
    P = fk(fr, off); return min((P[b] + fr[b] @ (p - RH[b])).z for s in "lr" for b, p in SOLE[s])


class Clip:
    """A library clip as a periodic function of phase."""

    def __init__(self, src, clip, **kw): self.fr = [(full(dict(f)), o) for f, o in sample(src, clip, **kw)]; self.n = len(self.fr) - 1

    def at(self, t):
        u = (t % 1.0) * self.n; i = int(u); w = u - i; f0, o0 = self.fr[i]; f1, o1 = self.fr[min(i + 1, self.n)]; return {b: (f0[b].slerp(f1[b] if f0[b].dot(f1[b]) >= 0 else -f1[b], w)) for b in BONES}, o0.lerp(o1, w)


class Stand:
    """An easy upright stance of our own: weight on straight legs, arms hanging, hands half open."""

    def __init__(self, half, turnout): self.foot = {s: (Vector((SG[s] * half, RH[f"foot_{s}"].y + ((0.030 if s == "l" else -0.030) * (0.4 if FEM else 1)), RH[f"foot_{s}"].z)), Quaternion(Z, yaw0[s] + rad(SG[s] * (turnout + (6 if s == "r" else -3))))) for s in "lr"}

    def at(self, t):
        fr = {b: Quaternion() for b in BONES}; off = Vector((SG["l"] * 0.020, 0.006, -0.012)); turn(fr, ["pelvis", *SPINE, *UPPER], R(Y, SG["l"] * 1.8)); turn(fr, [*SPINE, *UPPER], R(Y, -SG["l"] * 2.6)); turn(fr, ["spine_02", "spine_03", *HEAD, *UPPER], R(X, -2)); turn(fr, HEAD, R(X, 3))
        for s in "lr":
            sg = SG[s]; A = RH[f"upperarm_{s}"]; Lh = (RH[f"lowerarm_{s}"] - A).length + (RH[f"hand_{s}"] - RH[f"lowerarm_{s}"]).length; out = SIDE
            turn(fr, [f"clavicle_{s}"], R(Y, sg * 4)); W = A + Vector((sg * out, -0.055 - (0.02 if s == "r" else 0), -Lh * 0.972)); D = Vector((sg * 0.03, -0.20, -1)).normalized(); P = Vector((-sg, 0.42, 0)); h = HF[s]; k = P.normalized().cross(D) * (1 if h["k"].cross(h["palm"]).dot(h["d"]) > 0 else -1); arm(fr, off, s, W, frame_q(s, k, P), X * sg * 0.55 + Y * 0.9); fingers(fr, s, [0.20, 0.25, 0.30, 0.35], 0.25, 1.0)
        return fr, off

    def plant(self, fr, off, foot=None):
        for s in "lr": T, q = (foot or self.foot)[s]; leg(fr, off, s, T, q)
        return fr, off


yaw0 = {s: (lambda d: -math.pi / 2 - math.atan2(d.y, d.x))(RH[f"ball_{s}"] - RH[f"foot_{s}"]) for s in "lr"}                                                                              # brings a rest foot to point straight ahead
FEM = NAME in ("marta", "elsa", "iris"); HALF = dict(tomas=0.112, marta=0.125, osric=0.120, elsa=0.122, bram=0.135, wren=0.098, iris=0.115)[NAME]; SIDE = dict(tomas=0.055, marta=0.085, osric=0.075, elsa=0.085, bram=0.085, wren=0.055, iris=0.085)[NAME]
stand = Stand(HALF, 7 if FEM else 11); SC = tgt_leg / 0.86; HT = RH["head"].z / 1.515; SHO = (RH["upperarm_l"] - RH["upperarm_r"]).length
# how each of them carries themselves
STOOP = dict(tomas=3, marta=2, osric=9, elsa=-1, bram=2, wren=1, iris=-2)[NAME]; ARMS = dict(tomas=0, marta=5, osric=3, elsa=6, bram=9, wren=1, iris=6)[NAME] + (3 if ME["weight"] > 0.55 else 0)


def character(fr, k=1.0):
    turn(fr, ["spine_02", "spine_03", *HEAD, *UPPER], R(X, STOOP * 0.5 * k)); turn(fr, ["spine_03", *HEAD, *UPPER], R(X, STOOP * 0.5 * k)); turn(fr, HEAD, R(X, -STOOP * 0.8 * k))
    return fr


def spread_arms(fr, k=1.0):
    for s in "lr": turn(fr, ARM[s], R(Y, -SG[s] * ARMS * k))


UP2 = ["spine_02", "spine_03", *HEAD, *UPPER]; UP3 = ["spine_03", *HEAD, *UPPER]; UP1 = ["spine_01", *UP2]
ACTS, META = {}, {}


def write(name, frames, tol=0.12, loop=True):
    """World deltas -> local keys; keys that a straight slerp would reproduce anyway are left out."""
    if loop: frames = frames[:-1] + [({b: q.copy() for b, q in frames[0][0].items()}, frames[0][1].copy())]
    n = len(frames); rig.animation_data_create(); act = bpy.data.actions.new(name); act.use_fake_user = True; rig.animation_data.action = act; Q = {b: np.zeros((n, 4)) for b in BONES}
    for i, (fr, off) in enumerate(frames):
        W = {}
        for b in BONES:
            W[b] = (fr[b] @ tgt_rest[b]).normalized(); p = PARENT.get(b); pw, pr = (W[p], tgt_rest[p]) if p in W else ((rot(rig.matrix_world @ rig.data.bones[p].matrix_local),) * 2 if p else (Quaternion(),) * 2)
            q = ((pr.inverted() @ tgt_rest[b]).inverted() @ (pw.inverted() @ W[b])).normalized(); q = np.array(q); Q[b][i] = -q if i and Q[b][i - 1] @ q < 0 else q
    lim = math.cos(rad(tol) / 2); inv = (rig.matrix_world.to_3x3() @ rig.data.bones["pelvis"].matrix_local.to_3x3()).inverted(); L = np.array([inv @ o for _, o in frames])

    def thin(A, ok):
        keep = [0]; i = 0
        while i < n - 1:
            j = i + 1
            while j + 1 < n and j + 1 - i <= 12:
                t = (np.arange(i + 1, j + 1) - i)[:, None] / (j + 1 - i); m = A[i] * (1 - t) + A[j + 1] * t
                if not ok(m, A[i + 1:j + 1]): break
                j += 1
            keep.append(j); i = j
        return keep
    for b in BONES:
        pb = rig.pose.bones[b]; pb.rotation_mode = "QUATERNION"; A = Q[b]
        ks = [0, n - 1] if (np.abs(A @ A[0]) > 1 - 1e-7).all() else thin(A, lambda m, a: ((m / np.linalg.norm(m, axis=1, keepdims=True) * a).sum(1) > lim).all())
        for i in ks: pb.rotation_quaternion = A[i]; pb.keyframe_insert("rotation_quaternion", frame=i)
    pb = rig.pose.bones["pelvis"]
    for i in thin(L, lambda m, a: np.abs(m - a).max() < 0.0006): pb.location = L[i]; pb.keyframe_insert("location", frame=i)
    for cb in act.layers[0].strips[0].channelbags:
        for fc in cb.fcurves:
            for kp in fc.keyframe_points: kp.interpolation = "LINEAR"
    ACTS[name] = act; print("CLIP", name, n, "frames", round((n - 1) / FPS, 2), "s"); return act


def clip(name, dur, fn, loop=True):
    n = round(dur * FPS); fs = []
    for i in range(n + 1):
        fr, off = fn(i / n); fs.append((full(fr), off))
    write(name, fs, loop=loop); return fs


def keyed(t, keys):
    """Periodic smooth interpolation through [(time, tuple of numbers / Vectors)]"""
    n = len(keys)
    for i in range(n):
        t0, v0 = keys[i]; t1, v1 = keys[(i + 1) % n]; t1 = t1 + (1 if i == n - 1 else 0)
        for tt in (t, t + 1):
            if t0 <= tt <= t1:
                u = (tt - t0) / (t1 - t0); tp, vp = keys[i - 1]; tn, vn = keys[(i + 2) % n]; tp -= 1 if tp > t0 else 0; tn += 1 if tn < t1 else 0; h = t1 - t0; out = []
                for a, b, p, q in zip(v0, v1, vp, vn):
                    sl = lambda d0, d1: 0 if d0 * d1 <= 0 else 2 * d0 * d1 / (d0 + d1); dm = (b - a) / h; m0 = sl((a - p) / (t0 - tp), dm); m1 = sl(dm, (q - b) / (tn - t1)); out.append(a * (2 * u ** 3 - 3 * u ** 2 + 1) + m0 * h * (u ** 3 - 2 * u ** 2 + u) + b * (-2 * u ** 3 + 3 * u ** 2) + m1 * h * (u ** 3 - u ** 2))
                return out
    return list(keys[0][1])


# ------------------------------------------------------------------ standing about
def sway(fr, off, t, amt=1.0, breaths=2):
    a = math.sin(tau * t); off = off + Vector((0.026 * amt * a, 0.004 * math.sin(tau * t * 2), -0.006 * amt * abs(a) ** 2)); turn(fr, ["pelvis", *UP1], R(Y, 1.6 * amt * a)); turn(fr, UP1, R(Y, -2.6 * amt * a)); turn(fr, UP3, R(Y, 0.8 * amt * a)); br = math.sin(tau * t * breaths); turn(fr, UP3, R(X, -1.1 * br)); turn(fr, HEAD, R(X, 0.9 * br))
    for s in "lr": turn(fr, [f"clavicle_{s}", *ARM[s]], R(Y, -SG[s] * 0.9 * br))
    return fr, off


def idle(t):
    fr, off = stand.at(t * 3); character(fr); fr, off = sway(fr, off, t, 1.0, 2); turn(fr, HEAD, R(Z, 9 * math.sin(tau * t + 0.7) + 4 * math.sin(tau * 2 * t))); turn(fr, ["head"], R(X, 2 * math.sin(tau * 2 * t + 1))); return stand.plant(fr, off)


def head_pt(fr, off, v): P = fk(fr, off); return P["head"] + fr["head"] @ (Vector(v) * HT)


def idle2(t):
    fr, off = stand.at(t * 3); character(fr); fr, off = sway(fr, off, t, 0.8, 2); look = 38 * env(t, .03, .12, .20, .28) - 40 * env(t, .26, .36, .44, .53); turn(fr, UP3, R(Z, look * 0.22)); turn(fr, ["neck_01", "head"], R(Z, look * 0.40)); turn(fr, ["head"], R(Z, look * 0.38)); k = env(t, .53, .64, .84, .95)
    if k > 0:                                                                 # scratches the back of the head
        turn(fr, HEAD, R(X, 10 * k)); turn(fr, ["head"], R(Y, -8 * k * SG["r"] * -1)); g = {b: q.copy() for b, q in fr.items()}; rub = math.sin(tau * t * 22) * env(t, .63, .66, .82, .85); C = head_pt(g, off, (SG["r"] * (0.062 + 0.004 * rub), 0.066, 0.045 + 0.014 * rub)); lay(g, off, "r", C, Vector((-SG["r"] * 0.55, 0.30, 0.55)), Vector((-SG["r"] * 0.75, -0.6, 0)), X * SG["r"] * 0.9 + Z * 0.1 - Y * 0.35, 0.36, 3)
        for b in [f"clavicle_r", *ARM["r"]]: fr[b] = fr[b].slerp(g[b] if fr[b].dot(g[b]) >= 0 else -g[b], k)
    return stand.plant(fr, off)


clip("idle", 7.5, idle); clip("idle2", 7.5, idle2)


# ------------------------------------------------------------------ walking and running
def gait(name, src, clipname, want, shape, width=0.9):
    base = [(full(dict(f)), o) for f, o in sample(src, clipname)]; n = len(base) - 1; base = [(shape({b: q.copy() for b, q in f.items()}, i / n), Vector((o.x, 0, o.z))) for i, (f, o) in enumerate(base[:n])]

    def slip(fs):
        v = []; P = [fk(*f) for f in fs]
        for i in range(n):
            j = (i + 1) % n
            for s in "lr":
                a, b = P[i], P[j]; lo = lambda q, k: min((q[bb] + fs[k][0][bb] @ (p - RH[bb])).z for bb, p in SOLE[s])
                if lo(a, i) < 0.018 + gz[i] and lo(b, j) < 0.018 + gz[j]: v.append(b[f"ball_{s}"].y - a[f"ball_{s}"].y)
        v.sort(); return sum(v[len(v) // 5:-(len(v) // 5) or None]) / max(1, len(v) - 2 * (len(v) // 5))
    gz = [lowest(*f) for f in base]; step = slip(base); dist = step * n; dur = dist / want; m = max(8, round(dur * FPS)); real = dist / (m / FPS)
    # resample to the new length, planted feet held to one constant speed, soles on the ground
    P = [fk(*f) for f in base]; flight = sorted(gz)[len(gz) // 2]; con = {s: [] for s in "lr"}
    for s in "lr":
        for i in range(n): con[s].append(1 - ease(0.012, 0.040, min((P[i][b] + base[i][0][b] @ (p - RH[b])).z for b, p in SOLE[s]) - min(gz[i], flight)))
    fix = {s: [Vector() for _ in range(n)] for s in "lr"}
    for s in "lr":
        idx = [i for i in range(n) if con[s][i] > 0.5]
        if not idx: continue
        st = next((i for i in idx if con[s][i - 1] <= 0.5), idx[0]); run = []; i = st
        while con[s][i % n] > 0.5 and len(run) < n: run.append(i); i += 1
        mid = sum(P[i % n][f"ball_{s}"].y - step * (i - st) for i in run) / len(run); mx = sum(P[i % n][f"ball_{s}"].x for i in run) / len(run)
        for i in run: fix[s][i % n] = Vector((mx * 1 - P[i % n][f"ball_{s}"].x, mid + step * (i - st) - P[i % n][f"ball_{s}"].y, 0))
        for i in range(1, 6):                                                 # ease the correction out during the swing
            for a, e in ((run[0] - i, run[0]), (run[-1] + i, run[-1])):
                if con[s][a % n] <= 0.5: fix[s][a % n] = fix[s][e % n] * (1 - ease(0, 6, i))
    out = []
    for i in range(n):
        fr, off = base[i]; fr = {b: q.copy() for b, q in fr.items()}; low = gz[i]; off = off - Z * (low if low > 0 and name == "walk" else min(low, 0) if low < 0 else 0)
        for s in "lr":
            T = fk(fr, off)[f"foot_{s}"] + fix[s][i]; T.x = T.x * width; pt = min((fk(fr, off)[b] + fr[b] @ (p - RH[b])).z for b, p in SOLE[s]); T.z += max(0, -pt); q, bq = fr[f"foot_{s}"].copy(), fr[f"ball_{s}"].copy(); P1 = fk(fr, off); hp, kn, an = P1[f"thigh_{s}"], P1[f"calf_{s}"], P1[f"foot_{s}"]; u = (an - hp).normalized(); kd = kn - hp; kd = kd - u * kd.dot(u); leg(fr, off, s, T, q, kd.normalized() * min(1, kd.length * 30) + FWD * 0.6); fr[f"ball_{s}"] = bq
        out.append((fr, off))
    out.append(out[0]); fs = []
    for i in range(m + 1):
        u = i * n / m; a = min(int(u), n - 1); w = u - a; f0, o0 = out[a]; f1, o1 = out[a + 1]; fs.append(({b: f0[b].slerp(f1[b] if f0[b].dot(f1[b]) >= 0 else -f1[b], w) for b in BONES}, o0.lerp(o1, w)))
    write(name, fs); META[name + "Speed"] = round(real, 2); print("SPEED", name, round(real, 3)); return fs


def neutral_hand(fr, s, inward=0.35, droop=0.0):
    """Library arms arrive with odd wrist twists: lay the hand along the forearm, palm towards the body."""
    f = fr[f"lowerarm_{s}"]; ax = (f @ (RH[f"hand_{s}"] - RH[f"lowerarm_{s}"])).normalized(); D = (ax + Vector((0, 0, -droop))).normalized(); P = Vector((-SG[s], inward, 0)); P = (P - D * P.dot(D)).normalized(); h = HF[s]; q = frame_q(s, P.cross(D) * (1 if h["k"].cross(h["palm"]).dot(h["d"]) > 0 else -1), P); rel = q @ f.inverted(); v = Vector((rel.x, rel.y, rel.z)); tw = (2 * math.atan2(v.dot(ax), rel.w) + math.pi) % tau - math.pi; fr[f"lowerarm_{s}"] = Quaternion(ax, tw * 0.55) @ f; fr[f"hand_{s}"] = q


def relaxed(fr):
    for s in "lr": neutral_hand(fr, s, 0.35, 0.25)
    for s in "lr": fingers(fr, s, [0.24, 0.29, 0.34, 0.39], 0.28, 1.0)


def walk_shape(fr, t):
    character(fr); spread_arms(fr); relaxed(fr); lift = dict(tomas=0, marta=0, osric=-0.3, elsa=0.1, bram=0.15, wren=0.2, iris=0)[NAME]
    for s in "lr":
        ph = 0 if s == "l" else 0.5; turn(fr, ARM[s], R(X, 6 * lift * math.sin(tau * (t + ph))))
    turn(fr, HEAD, R(X, -2)); return fr


def run_shape(fr, t):
    character(fr, 0.6); spread_arms(fr, 0.5); turn(fr, UP2, R(X, 4)); turn(fr, HEAD, R(X, -8)); turn(fr, HEAD, R(Z, 10 * math.sin(tau * t))); turn(fr, UP3, R(Z, 3 * math.sin(tau * t)))
    for s in "lr": turn(fr, ARM[s], R(Y, -SG[s] * 9)); neutral_hand(fr, s, 0.1); fingers(fr, s, [0.55, 0.60, 0.65, 0.70], 0.4)
    return fr


WALKED = gait("walk", SRC1, "Walk_Loop", dict(osric=1.2, marta=1.25, bram=1.35, wren=1.35).get(NAME, 1.3), walk_shape, 0.72 if FEM else 0.88); gait("run", SRC1, "Sprint_Loop" if NAME in ("wren", "tomas", "elsa", "bram") else "Jog_Fwd_Loop", dict(osric=3.6, marta=3.7, wren=4.3).get(NAME, 4.0), run_shape, 0.85)


# ------------------------------------------------------------------ work
def base_pose(t, cycles, hips=0.0, back=0.0, bend=0.0, hipbend=0.0, twist=0.0, feet=None, neck=None, breath=1.0):
    """Quiet stance, then: pelvis down `hips` and back `back` (m), trunk forward `bend` (deg), feet offsets."""
    fr, off = stand.at(t * cycles); character(fr, 0.4); off = off + Vector((0, back, -hips)); turn(fr, ["pelvis", *UP1], R(X, hipbend)); turn(fr, UP1, R(X, bend * 0.40)); turn(fr, UP2, R(X, bend * 0.33)); turn(fr, UP3, R(X, bend * 0.27)); turn(fr, UP1, R(Z, twist * 0.5)); turn(fr, UP3, R(Z, twist * 0.5)); turn(fr, HEAD, R(X, -(bend + hipbend) * 0.45 if neck is None else neck)); foot = {}
    for s in "lr":
        T, q = stand.foot[s]; dx, dy, yw = (feet or {}).get(s, (0, 0, 0)); foot[s] = (T + Vector((SG[s] * dx, dy, 0)), Quaternion(Z, rad(yw * SG[s])) @ q)
    return fr, off, foot


def sho(z): return z * HT                                                      # heights given for a 1.70 m person


SR = SG["r"]


LOWZ = 0.745 * min(HT, 1.05); BITE = math.degrees(math.asin((0.45 + 0.088 - LOWZ) / 0.455))                  # the bit just enters a 0.45 m block


def chop(t):
    # hands: forward, height; handle angle above the horizontal; hips, bend, twist
    y, z, a, hips, bend, slide = keyed(t, [(0.0, (-0.47, LOWZ / HT, BITE, 0.12, 38, 0.24)), (0.10, (-0.47, LOWZ / HT + 0.004, BITE + 1, 0.12, 37, 0.24)), (0.30, (-0.44, 1.12, 48, 0.03, 12, 0.36)), (0.50, (-0.12, 1.66, 128, 0.0, -9, 0.33)), (0.60, (-0.10, 1.70, 142, 0.01, -12, 0.28)), (0.71, (-0.42, 1.50, 78, 0.05, 8, 0.25)), (0.80, (-0.50, 0.88, -2, 0.11, 34, 0.24)), (0.83, (-0.47, LOWZ / HT - 0.004, BITE - 1, 0.125, 39, 0.24))])
    fr, off, foot = base_pose(t, 1, hips * HT, 0.05 * ease(0, 40, bend), bend * 0.62, bend * 0.38, 0, {"l": (0.04, -0.05, 6), "r": (0.05, 0.08, 10)}, neck=-bend * 0.35 + 6); K = Vector((0, -math.cos(rad(a)), math.sin(rad(a)))); G = Vector((0.0, y, sho(z))); up = Vector((0, -math.sin(rad(a)), -math.cos(rad(a))))
    for s, c in (("r", G), ("l", G - K * slide)): hold(fr, off, s, c, K, Vector((-SG[s], 0, 0)) + up * 0.25, X * SG[s] * 0.8 - Z * 0.5 + Y * 0.1)
    return stand.plant(fr, off, foot)


HOE = 0.98


def hoe(t):
    y, z, tipz, hips, bend = keyed(t, [(0.0, (-0.48, 0.70, 0.02, 0.09, 34)), (0.22, (-0.36, 0.72, 0.025, 0.07, 29)), (0.34, (-0.37, 0.80, 0.18, 0.05, 23)), (0.58, (-0.42, 1.02, 1.00, 0.0, 8)), (0.70, (-0.43, 1.04, 1.08, 0.0, 8)), (0.86, (-0.49, 0.84, 0.40, 0.06, 26)), (0.94, (-0.49, 0.71, 0.02, 0.09, 34))])
    fr, off, foot = base_pose(t, 1, hips * HT, 0.05, bend * 0.6, bend * 0.4, -8 * SR, {"l": (0.05, -0.16, 6), "r": (0.05, 0.12, 14)}, neck=-bend * 0.15 + 8); G = Vector((SR * 0.03, y, sho(z))); sn = max(-0.98, min(0.98, (tipz - G.z) / HOE)); K = Vector((-SR * 0.05, -math.sqrt(1 - sn * sn), sn)).normalized(); up = Vector((0, sn, math.sqrt(1 - sn * sn)))
    hold(fr, off, "r", G, K, Vector((-SR, 0, 0)) - up * 0.25, X * SR * 0.8 - Z * 0.7 + Y * 0.2); hold(fr, off, "l", G - K * 0.34, K, Vector((SR, 0, 0)) - up * 0.25, X * SG["l"] * 0.7 - Z * 0.8 + Y * 0.5); return stand.plant(fr, off, foot)


def draw(t):
    s_ = math.sin(tau * t); fr, off, foot = base_pose(t, 1, (0.035 + 0.030 * math.sin(tau * 2 * t - 0.6)) * HT, 0.035, 7 + 5 * math.sin(tau * 2 * t - 0.6), 4, 0, {"l": (0.03, -0.10, 6), "r": (0.04, 0.06, 10)}, neck=2); turn(fr, UP2, R(Z, 9 * s_ * SR)); turn(fr, HEAD, R(Z, -9 * s_ * SR))
    for s, ph in (("r", 0.0), ("l", 0.5)):
        y, z, x, c = keyed((t + ph) % 1, [(0.0, (-0.40, 1.50, 0.0, 0.8)), (0.10, (-0.40, 1.47, 0.0, 0.85)), (0.52, (-0.36, 0.98, 0.0, 0.85)), (0.60, (-0.35, 0.97, 0.015, 0.6)), (0.78, (-0.33, 1.22, 0.075, 0.35)), (0.93, (-0.38, 1.49, 0.025, 0.45))]); hold(fr, off, s, Vector((SG[s] * x, y - 0.02, sho(z))), Z + X * SG[s] * -0.05, Vector((-SG[s] * 0.8, -0.55, 0)), X * SG[s] * 0.9 - Z * 0.6 + Y * 0.2, c)
    return stand.plant(fr, off, foot)


def work(t):
    fr, off, foot = base_pose(t, 1, 0.012, 0.01, 15 + 1.5 * math.sin(tau * 2 * t), 6, 3 * math.sin(tau * t), {"l": (0.0, -0.05, 3), "r": (0.0, 0.05, 6)}, neck=11); turn(fr, HEAD, R(Z, 6 * math.sin(tau * t + 1))); tz = 0.955; k = env(t, .60, .68, .86, .95); w = math.sin(tau * 5 * t) * (1 - k)
    CR = Vector((SR * (0.075 + 0.03 * w), -0.40 - 0.045 * w - 0.05 * k, tz + 0.025 + 0.016 * max(0, math.cos(tau * 5 * t)) * (1 - k) + 0.05 * math.sin(math.pi * k))); CL = Vector((-SR * (0.095 + 0.012 * math.sin(tau * t)), -0.405 - 0.012 * math.sin(tau * 2 * t), tz + 0.018))
    hold(fr, off, "r", CR, Vector((-SR * 0.75, -0.55, 0.12)), Vector((-SR * 0.10, 0.1, -1)), X * SR * 0.9 - Z * 0.4 + Y * 0.3, 0.66); lay(fr, off, "l", CL, Vector((SR * 0.55, -0.80, -0.10)), Vector((SR * 0.15, 0, -1)), X * -SR * 0.9 - Z * 0.4 + Y * 0.3, 0.26 + 0.05 * math.sin(tau * 2 * t), 3); return stand.plant(fr, off, foot)


def pet(t):
    s_ = math.sin(tau * t); fr, off, foot = base_pose(t, 1, 0.02, 0.0, 17 + 1.5 * s_, 9, 4 * s_ * SR, {"l": (0.0, -0.10, 4), "r": (0.0, 0.07, 8)}, neck=-2); turn(fr, HEAD, R(Z, 9 * SR + 5 * math.sin(tau * t + .5))); turn(fr, ["head"], R(Y, 5 * SR)); lift = max(0.0, -math.cos(tau * t)) ** 2; yw = -0.60
    lay(fr, off, "r", Vector((SR * (0.10 + 0.17 * s_), yw + 0.03 * lift, 1.12 - 0.05 * s_ + 0.02 * lift)), Vector((-SR * 0.55, -0.05, 0.75)), Vector((0, -1, -0.05)), X * SR * 0.7 - Z * 0.8, 0.07, 3); lay(fr, off, "l", Vector((-SR * 0.19, yw + 0.005, 1.00)), Vector((SR * 0.25, -0.05, 0.95)), Vector((0, -1, 0)), X * -SR * 0.7 - Z * 0.8, 0.06, 3); return stand.plant(fr, off, foot)


clip("chop", 1.7, chop); clip("hoe", 2.0, hoe); clip("draw", 1.8, draw); clip("work", 3.2, work); clip("pet", 3.4, pet)

# ------------------------------------------------------------------ sitting on a 0.45 m bench
SEAT = 0.45; seat_src = Clip(SRC1, "Sitting_Idle_Loop"); TH = (RH["thigh_l"] - RH["calf_l"]).length


def sit(t):
    fr, off = seat_src.at(t * 3); off = Vector((0, 0, SEAT + 0.100 + 0.012 * (ME["weight"] - 0.4) / 0.3 - RH["pelvis"].z)); lean = Quaternion()
    p = (fr["spine_02"] @ Z); turn(fr, BONES, R(X, 0)); a = math.sin(tau * t); br = math.sin(tau * t * 2); turn(fr, UP1, R(Y, 1.6 * a)); turn(fr, UP3, R(X, -1.2 * br + STOOP * 0.7)); turn(fr, HEAD, R(X, 1 * br - STOOP * 0.6)); turn(fr, HEAD, R(Z, 16 * math.sin(tau * t + .4) * abs(math.sin(math.pi * t)) ** 0.5))
    for s in "lr":
        w = 0.095 if FEM else 0.135; T = Vector((SG[s] * w, RH["thigh_l"].y - TH * 0.93 + (0.05 if s == "l" else -0.03), RH[f"foot_{s}"].z)); leg(fr, off, s, T, Quaternion(Z, rad((3 if FEM else 9) * SG[s])), FWD + Z * 0.8 + X * SG[s] * (0.0 if FEM else 0.12))
    P = fk(fr, off)
    for s in "lr":
        kn, hp = P[f"calf_{s}"], P[f"thigh_{s}"]; d = (kn - hp).normalized(); n = (Z - d * Z.dot(d)).normalized(); C = hp.lerp(kn, 0.70 + (0.02 * br if s == "l" else -0.015 * a)) + n * (0.088 + 0.02 * (ME["weight"] - 0.4)) + X * SG[s] * -0.012; lay(fr, off, s, C, d + X * -SG[s] * 0.42 - n * 0.16, -n, X * SG[s] * 0.9 + Y * 0.55 - Z * 0.25, 0.20 + 0.04 * math.sin(tau * t + (s == "l")), 3)
    return fr, off


clip("sit", 5.0, sit)


# ------------------------------------------------------------------ fear, greeting, flinch
def cower(t):
    shake = lambda k, a: a * (math.sin(tau * k * t) + 0.6 * math.sin(tau * (k * 2 - 3) * t + 1.3)); fr, off = stand.at(t); br = math.sin(tau * 3 * t); pz = 0.415 * SC; off = Vector((shake(23, 0.0011), 0.17, pz - RH["pelvis"].z + 0.004 * br)); turn(fr, ["pelvis", *UP1], R(X, 6)); turn(fr, UP1, R(X, 22)); turn(fr, UP2, R(X, 17 + br)); turn(fr, UP3, R(X, 14)); turn(fr, HEAD, R(X, 16)); turn(fr, UP3, R(Y, shake(19, 0.35))); turn(fr, HEAD, R(Z, shake(21, 0.7))); foot = {}
    for s in "lr":
        T, q = stand.foot[s]; fw = -0.05 if s == "l" else 0.10; heel = R(X, 0) if s == "l" else R(X, 34); q2 = Quaternion(Z, rad(8 * SG[s])); T = Vector((SG[s] * 0.125, fw, RH[f"foot_{s}"].z))
        if s == "r": b = RH["ball_r"] - RH["foot_r"]; ball = Vector((T.x, T.y, 0)) + q2 @ Vector((b.x, b.y, 0)); fq = q2 @ heel; T = ball + Z * RH["ball_r"].z - fq @ b; leg(fr, off, s, T, fq, FWD + X * SG[s] * 0.25); fr["ball_r"] = q2.copy()
        else: leg(fr, off, s, T, q2, FWD + X * SG[s] * 0.25)
    for s in "lr":
        sg = SG[s]; C = head_pt(fr, off, (sg * 0.042, 0.095 if s == "l" else 0.070, 0.105 + (0.018 if s == "r" else 0))) + Vector((shake(27, .0016), 0, shake(25, .0016))); up = fr["head"]; turn(fr, [f"clavicle_{s}"], R(Y, -sg * 12)); lay(fr, off, s, C + (up @ Vector((sg * 0.02, 0.0, 0.024))), up @ Vector((-sg * 0.60, 0.72, -0.30)), up @ Vector((-sg * 0.25, -0.75, -0.6)), X * sg * 0.75 + FWD * 0.7 - Z * 0.45, 0.30, 3)
    return fr, off


def wave(t):
    fr, off = stand.at(t); character(fr); fr, off = sway(fr, off, 0, 0); k = env(t, .02, .24, .74, .98); turn(fr, HEAD, R(X, -3 * k)); turn(fr, UP3, R(Z, -4 * k * SR)); turn(fr, ["head"], R(Y, 5 * k * SR)); g = {b: q.copy() for b, q in fr.items()}; w = math.sin(tau * 3.5 * (t - .22)) * env(t, .20, .28, .70, .78); P = fk(g, off); C = P["upperarm_r"] + Vector((SR * (0.21 + 0.055 * w), -0.20, 0.30 * HT)); lay(g, off, "r", C, Vector((SR * (0.12 + 0.42 * w), -0.10, 1)), Vector((-SR * 0.10, -1, 0)), X * SR * 0.8 - Z * 0.8 + Y * 0.2, 0.05, 5)
    for b in ["clavicle_r", *ARM["r"]]: fr[b] = fr[b].slerp(g[b] if fr[b].dot(g[b]) >= 0 else -g[b], k)
    return stand.plant(fr, off)


def beckon(t):
    fr, off = stand.at(t); character(fr); k = env(t, .02, .20, .78, .98); turn(fr, UP3, R(X, 4 * k)); g = {b: q.copy() for b, q in fr.items()}; c = (0.5 - 0.5 * math.cos(tau * 3 * max(0, min(1, (t - .18) / .62)))) ; P = fk(g, off); C = P["upperarm_r"] + Vector((SR * 0.05, -0.44 + 0.17 * c, -0.02 + 0.16 * c)); lay(g, off, "r", C, Vector((-SR * 0.10, -1 + 0.9 * c, 0.15 + 1.0 * c)), Vector((-SR * 0.35, 0.7 * c, 1 - c * 0.7)), X * SR * 0.6 - Z * 0.9, 0.12 + 0.35 * c, 2)
    for b in ["clavicle_r", *ARM["r"]]: fr[b] = fr[b].slerp(g[b] if fr[b].dot(g[b]) >= 0 else -g[b], k)
    return stand.plant(fr, off)


def hit(t):
    fr, off = stand.at(t * 0.28 * (1 - ease(.6, 1, t))); character(fr); k = math.exp(-((t - 0.20) / 0.17) ** 2) * ease(0, .08, t) if t < .2 else math.exp(-((t - 0.20) / 0.27) ** 2) * (1 - ease(.85, 1, t)); off = off + Vector((0, 0.045 * k, -0.035 * k)); turn(fr, UP1, R(X, 13 * k)); turn(fr, UP3, R(Z, 20 * k * SR)); turn(fr, UP3, R(X, 9 * k)); turn(fr, HEAD, R(X, 12 * k)); turn(fr, HEAD, R(Z, -14 * k * SR))
    for s in "lr": turn(fr, [f"upperarm_{s}", *[b for b in ARM[s] if b != f"upperarm_{s}"]], R(X, -26 * k)); turn(fr, [b for b in ARM[s] if b != f"upperarm_{s}"], R(X, -46 * k)); turn(fr, ARM[s], R(Y, -SG[s] * 10 * k)); turn(fr, [f"clavicle_{s}", *ARM[s]], R(Y, -SG[s] * 8 * k))
    return stand.plant(fr, off)


if NAME == "iris": exec(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "iris_clips.py")).read())
clip("cower", 3.0, cower); clip("wave", 2.4, wave, False); clip("beckon", 2.4, beckon, False); clip("hit", 0.7, hit, False)

# ------------------------------------------------------------------ where a tool goes: grip frame in hand_r space (glTF axes)
G2 = Matrix(((1, 0, 0), (0, 0, 1), (0, -1, 0)))                                # Blender Z-up -> glTF Y-up
h = HF["r"]; KQ = h["k"].normalized(); PQ = (h["palm"] - KQ * h["palm"].dot(KQ)).normalized(); prop = Matrix((G2 @ KQ.cross(PQ), G2 @ KQ, G2 @ PQ)).transposed()   # columns: x, y = handle towards the thumb, z = palm side
prop.col[0] = prop.col[1].cross(prop.col[2]); bone = rig.data.bones["hand_r"]; BR = (rig.matrix_world @ bone.matrix_local).to_3x3().normalized(); BG = G2 @ BR; lq = (BG.inverted() @ prop).to_quaternion().normalized(); lp = BG.inverted() @ (G2 @ h["grip"])
META["prop"] = dict(pos=[round(v, 4) for v in lp], quat=[round(v, 4) for v in (lq.x, lq.y, lq.z, lq.w)]); META["height"] = round(max(v.co.z for v in bpy.data.objects["villager_skin"].data.vertices), 3)

# ------------------------------------------------------------------ clean up + export
for s in (SRC1, SRC2):
    for o in s["objs"]: bpy.data.objects.remove(o)
for a in list(bpy.data.actions):
    if a not in ACTS.values(): bpy.data.actions.remove(a)
for im in list(bpy.data.images): bpy.data.images.remove(im)
for ob in ("villager_skin", "villager_cloth"):
    o = bpy.data.objects[ob]; m = bpy.data.materials.new(ob); o.data.materials.clear(); o.data.materials.append(m)
    for q in o.data.polygons: q.material_index = 0
    for a in list(o.data.attributes):
        if a.name in ("scalp", "lips", "nails", "kind", "garment", "hem", "onx", "ony", "onz", "piece", "src", "pin"): o.data.attributes.remove(a)
    keep = {x.name for x in rig.data.bones}
    for g in list(o.vertex_groups):
        if g.name not in keep: o.vertex_groups.remove(g)
    META[ob.split("_")[1] + "Tris"] = sum(len(p.vertices) - 2 for p in o.data.polygons)
rig.animation_data.action = None
for tr in list(rig.animation_data.nla_tracks): rig.animation_data.nla_tracks.remove(tr)
for n, a in ACTS.items(): tr = rig.animation_data.nla_tracks.new(); tr.name = n; st = tr.strips.new(n, 0, a); st.name = n
for b in rig.pose.bones: b.rotation_quaternion = (1, 0, 0, 0); b.location = (0, 0, 0)
bpy.ops.object.select_all(action="DESELECT")
for o in (rig, bpy.data.objects["villager_skin"], bpy.data.objects["villager_cloth"]): o.select_set(True)
bpy.context.view_layer.objects.active = rig; path = os.path.join(OUT, f"{NAME}.glb")
bpy.ops.export_scene.gltf(filepath=path, export_format="GLB", use_selection=True, export_animations=True, export_animation_mode="NLA_TRACKS", export_yup=True, export_skins=True, export_materials="EXPORT", export_force_sampling=False, export_optimize_animation_size=True, export_def_bones=False, export_tangents=False)
from pack_glb import pack
from blink import blink
pack(path); blink(path, bpy.data.filepath.replace(".blend", "_maps.npz")); META["kb"] = os.path.getsize(path) // 1024; print("META", NAME, json.dumps(META))
