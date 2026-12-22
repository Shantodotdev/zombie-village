"""
Stage 3: retarget CC0 Universal Animation Library clips onto a built character and export the GLB.

  blender -b <work>/<char>.blend --python tools/zombies/animate_humans.py -- <char> <out_dir> [preview_dir]

Every clip is sampled as world-space rotations relative to the source T-pose, aligned to our own rest pose, layered
(e.g. sprinting legs + reaching zombie arms) and written as quaternion keys. The crawl is generated in code.
"""
import bpy, sys, os, math, glob
from mathutils import Vector, Quaternion, Matrix, noise

argv = sys.argv[sys.argv.index("--") + 1:]
NAME, OUT = argv[0], argv[1]
PREVIEW = argv[2] if len(argv) > 2 else None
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


def write(name, frames, inplace=True, keep_xy=False):
    """Delta rotations (world) -> local pose keys on our rig."""
    rig.animation_data_create()
    act = bpy.data.actions.new(name)
    act.use_fake_user = True
    rig.animation_data.action = act
    prev = {}
    x0 = frames[0][1].copy()
    for i, (fr, off) in enumerate(frames):
        world = {}
        for b in BONES:
            pb = rig.pose.bones[b]; pb.rotation_mode = "QUATERNION"
            db = rig.data.bones[b]
            world[b] = (fr.get(b, Quaternion()) @ tgt_rest[b]).normalized()
            par = db.parent
            if par and par.name in world:
                pw, pr = world[par.name], tgt_rest[par.name]
            else:
                pw = pr = rot(rig.matrix_world @ (par.matrix_local if par else Matrix()))
            loc_rest = pr.inverted() @ tgt_rest[b]
            q = (loc_rest.inverted() @ (pw.inverted() @ world[b])).normalized()
            if b in prev and prev[b].dot(q) < 0: q.negate()
            prev[b] = q
            pb.rotation_quaternion = q
            pb.keyframe_insert("rotation_quaternion", frame=i)
        o = off.copy()
        if not keep_xy: o.x = o.y = 0
        else: o.x -= x0.x; o.y -= x0.y
        db = rig.data.bones["pelvis"]
        pb = rig.pose.bones["pelvis"]
        pb.location = (rig.matrix_world.to_3x3() @ db.matrix_local.to_3x3()).inverted() @ o
        pb.keyframe_insert("location", frame=i)
    print("CLIP", name, len(frames))
    return act


UPPER = {b for b in BONES if b.split("_")[0] in ("clavicle", "upperarm", "lowerarm", "hand", "thumb", "index", "middle", "ring", "pinky")}
X = Vector((1, 0, 0)); Y = Vector((0, 1, 0)); Z = Vector((0, 0, 1))


def bend(frames, spec):
    """Extra world rotation per bone group: spec = [(bones, axis, degrees or f(phase))]"""
    n = len(frames) - 1
    res = []
    for i, (fr, o) in enumerate(frames):
        fr = dict(fr)
        for bones, ax, deg in spec:
            a = deg(i / n) if callable(deg) else deg
            q = Quaternion(ax, math.radians(a))
            for b in bones: fr[b] = q @ fr[b]
        res.append((fr, o))
    return res


def layer(base, over, bones, w=1.0):
    """Take `bones` from `over` (resampled to the base length)."""
    n, m = len(base) - 1, len(over) - 1
    res = []
    for i, (fr, o) in enumerate(base):
        g = over[min(m, round(i * m / n))][0]
        fr = dict(fr)
        for b in bones: fr[b] = fr[b].slerp(g[b], w) if fr[b].dot(g[b]) >= 0 else fr[b].slerp(-g[b], w)
        res.append((fr, o))
    return res


SPINE2 = ["spine_02", "spine_03", "neck_01", "head"] + list(UPPER)
SPINE3 = ["spine_03", "neck_01", "head"] + list(UPPER)
HEAD = ["neck_01", "head"]
ARM = {s: [b for b in UPPER if b.endswith("_" + s) and not b.startswith("clavicle")] for s in "lr"}
CLAWS = [b for b in UPPER if b.split("_")[0] in FINGERS]
sinp = lambda a, ph=0.0, k=1: (lambda t: a * math.sin(2 * math.pi * (k * t + ph)))

ACTS = {}
walk = sample(SRC2, "Zombie_Walk_Fwd_Loop")
idle = sample(SRC2, "Zombie_Idle_Loop", speed=0.6)
# lurching sway so the walk is less tidy: head lolls, one shoulder drops (Blender: character faces -Y)
walk = bend(walk, [(SPINE2, Y, sinp(4)), (HEAD, Y, lambda t: 9 + 5 * math.sin(2 * math.pi * t + 1)), (HEAD, X, sinp(4, 0.2, 2)),
                   (SPINE2, X, -14), (["neck_01"] + HEAD[1:], X, -20), (["head"], X, -14), (ARM["l"], X, lambda t: -38 + 6 * math.sin(2 * math.pi * t)), (ARM["r"], X, lambda t: -16 + 8 * math.sin(2 * math.pi * t + 2))])
ACTS["walk"] = write("walk", walk)
ACTS["idle"] = write("idle", bend(idle, [(["spine_01"], X, -8), (SPINE2, X, -22), (HEAD, X, -12), (SPINE2, Y, sinp(3)), (HEAD, Y, lambda t: -10 + 5 * math.sin(2 * math.pi * t))]))
sprint = sample(SRC1, "Sprint_Loop")
run = layer(sprint, walk, UPPER, 0.72)
run = bend(run, [(SPINE2, X, 4), (HEAD, X, -26), (["head"], X, -12), (HEAD, Y, sinp(7)), (ARM["l"], X, lambda t: -14 + 12 * math.sin(2 * math.pi * t)), (ARM["r"], X, lambda t: -30 - 12 * math.sin(2 * math.pi * t))])
ACTS["run"] = write("run", run)
ACTS["attack1"] = write("attack1", sample(SRC2, "Zombie_Scratch", speed=1.3))
hook = sample(SRC2, "Melee_Hook", speed=0.7) + sample(SRC2, "Melee_Hook_Rec", speed=0.9)[1:]
ACTS["attack2"] = write("attack2", bend(hook, [(SPINE2, X, 8)]))
flinch = sample(SRC2, "Zombie_Idle_Loop", t1=0.5)
kick = lambda t: math.exp(-((t - 0.22) / 0.2) ** 2)
hit = bend(flinch, [(["spine_01"] + SPINE2, X, lambda t: -12 - 14 * kick(t)), (SPINE3, Z, lambda t: 24 * kick(t)), (HEAD, X, lambda t: -16 * kick(t)),
                    (ARM["l"], X, lambda t: -20 - 30 * kick(t)), (ARM["r"], Y, lambda t: 26 * kick(t))])
ACTS["hit"] = write("hit", hit)
# scream: from the zombie idle, chest up, arms back, head thrown up, trembling
scream = sample(SRC2, "Zombie_Idle_Loop", speed=0.95)
env = lambda t: min(1, t / 0.22) * min(1, (1 - t) / 0.2)
scream = bend(scream, [(SPINE2, X, -14), (["spine_01"] + SPINE2, X, lambda t: -8 * env(t)), (SPINE3, X, lambda t: -14 * env(t)),
                       (HEAD, X, lambda t: -18 * env(t) + 3 * math.sin(t * 70) * env(t)), (HEAD, Z, lambda t: 6 * math.sin(t * 43) * env(t)),
                       (ARM["l"], Y, lambda t: -22 * env(t)), (ARM["r"], Y, lambda t: 22 * env(t))])
ACTS["scream"] = write("scream", scream)
ACTS["death1"] = write("death1", sample(SRC1, "Death01"), keep_xy=True)
fall = sample(SRC2, "Hit_Knockback", speed=0.85)
ACTS["death2"] = write("death2", bend(fall + [fall[-1]] * 4, [(HEAD, Z, 16)]), keep_xy=True)


def ground_speed(name, frames, tips):
    """How fast the planted foot/hand slides back = natural speed of an in-place clip (m/s)."""
    rig.animation_data.action = ACTS[name]
    pos = []
    for i in range(len(frames)):
        sc.frame_set(i)
        pos.append([rig.matrix_world @ rig.pose.bones[t].tail for t in tips])
    v = []
    for i in range(1, len(frames)):
        k = min(range(len(tips)), key=lambda j: pos[i][j].z + pos[i - 1][j].z)
        v.append((pos[i][k].y - pos[i - 1][k].y) * FPS)
    v.sort()
    print("SPEED", name, round(sum(v[len(v) // 4:3 * len(v) // 4]) / max(1, len(v) // 2), 2))


# ------------------------------------------------------------------ crawl: prone, dragging itself along by the arms
FWD = Vector((0, -1, 0))


def aim_rot(body, b, d, roll=0.0):
    """World delta that carries bone b with the body, then swings its rest direction onto d."""
    cur = body @ tgt_dir[b]
    q = cur.rotation_difference(d) @ body
    return Quaternion(d, math.radians(roll)) @ q if roll else q


def crawl_pose(ph, drag=1.0, lift=1.0):
    """ph in 0..1; arms alternate half a cycle apart."""
    fr = {}
    sw = math.sin(2 * math.pi * ph)
    body = Quaternion(Z, math.radians(7 * sw)) @ Quaternion(Y, math.radians(6 * sw)) @ Quaternion(X, math.radians(83))
    chest = Quaternion(X, math.radians(-13 * lift)) @ body
    fr["pelvis"] = Quaternion(X, math.radians(3)) @ body
    fr["spine_01"] = body
    fr["spine_02"] = Quaternion(X, math.radians(-6 * lift)) @ body
    fr["spine_03"] = chest
    fr["neck_01"] = Quaternion(X, math.radians(-30 * lift)) @ chest
    fr["head"] = Quaternion(Y, math.radians(8 * sw)) @ Quaternion(X, math.radians(-52 * lift)) @ chest
    for s, sg, p in (("l", 1, ph), ("r", -1, ph + 0.5)):
        c = math.cos(2 * math.pi * p); r = math.sin(2 * math.pi * p)      # c: 1 = reached out, -1 = pulled in
        up = max(0.0, -r) * 0.30                                          # hand lifts while swinging forward
        fr[f"clavicle_{s}"] = Quaternion(Z, math.radians(-sg * 10 * c)) @ chest
        ua = (FWD * (0.55 + 0.50 * c) + X * sg * (0.72 - 0.25 * c) + Z * (-0.18 + up)).normalized()
        la = (FWD * (0.95 + 0.1 * c) + X * sg * (-0.25 - 0.10 * c) + Z * (-0.30 + up * 0.8)).normalized()
        fr[f"upperarm_{s}"] = aim_rot(chest, f"upperarm_{s}", ua)
        fr[f"lowerarm_{s}"] = aim_rot(fr[f"upperarm_{s}"], f"lowerarm_{s}", la)
        hd = (FWD * 1.0 + X * sg * -0.05 + Z * (-0.10 + up)).normalized()
        fr[f"hand_{s}"] = aim_rot(fr[f"lowerarm_{s}"], f"hand_{s}", hd)
        # palm down: rotate about the hand axis until the thumb points inwards
        th = (fr[f"hand_{s}"] @ (tgt_head[f"thumb_01_{s}"] - tgt_head[f"hand_{s}"])); th -= hd * th.dot(hd)
        want = X * -sg; want -= hd * want.dot(hd)
        if th.length > 1e-5: fr[f"hand_{s}"] = th.normalized().rotation_difference(want.normalized()) @ fr[f"hand_{s}"]
        curl = 18 + 26 * (0.5 - 0.5 * c)
        for f in FINGERS:
            for i in (1, 2, 3):
                k = 0.4 if f == "thumb" else 1.0
                fr[f"{f}_0{i}_{s}"] = Quaternion(X, math.radians(curl * k * i * 0.8)) @ fr[f"hand_{s}"]
        lg = drag * 0.10 * math.sin(2 * math.pi * (p + 0.15))
        td = (-FWD * 1.0 + X * sg * (0.16 + lg) + Z * -0.04).normalized()
        cd = (-FWD * 1.0 + X * sg * (0.10 - lg * 2) + Z * 0.03).normalized()
        fr[f"thigh_{s}"] = aim_rot(body, f"thigh_{s}", td)
        fr[f"calf_{s}"] = aim_rot(fr[f"thigh_{s}"], f"calf_{s}", cd)
        fr[f"foot_{s}"] = aim_rot(fr[f"calf_{s}"], f"foot_{s}", (-FWD * 0.93 + Z * -0.25 + X * sg * 0.25).normalized())
        fr[f"ball_{s}"] = fr[f"foot_{s}"]
    z = 0.155 + 0.012 * math.cos(4 * math.pi * ph)
    return fr, Vector((0, 0, z - tgt_hip))


crawl = [crawl_pose(i / 40) for i in range(41)]
ACTS["crawl"] = write("crawl", crawl)
ground_speed("walk", walk, ["foot_l", "foot_r"]); ground_speed("run", run, ["foot_l", "foot_r"]); ground_speed("crawl", crawl, ["hand_l", "hand_r"])
cd = [crawl_pose(0.1 + 0.05 * min(1, i / 12), 1, 1 - min(1, i / 14) * (1.0 if i > 0 else 1)) for i in range(28)]
ACTS["crawlDeath"] = write("crawlDeath", cd)

# ------------------------------------------------------------------ clean up + export
for s in (SRC1, SRC2):
    for o in s["objs"]:
        bpy.data.objects.remove(o)
for a in list(bpy.data.actions):
    if a not in ACTS.values(): bpy.data.actions.remove(a)
for im in list(bpy.data.images): bpy.data.images.remove(im)
for ob in ("zombie_skin", "zombie_cloth"):
    o = bpy.data.objects[ob]
    m = o.data.materials[0]; m.name = ob; o.data.name = ob
    while len(o.data.materials) > 1: o.data.materials.pop(index=len(o.data.materials) - 1)   # hair shares the cloth draw call
    for q in o.data.polygons: q.material_index = 0
    nt = m.node_tree; nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial"); b = nt.nodes.new("ShaderNodeBsdfPrincipled"); nt.links.new(b.outputs[0], out.inputs[0])
    for a in list(o.data.attributes):
        if a.name in ("scalp", "lips", "nails", "kind", "garment", "hem", "onx", "ony", "onz", "piece", "over"): o.data.attributes.remove(a)
    # only skinning groups are exported
    keep = {x.name for x in rig.data.bones}
    for g in list(o.vertex_groups):
        if g.name not in keep: o.vertex_groups.remove(g)

if PREVIEW:
    exec(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "anim_preview.py")).read())

rig.animation_data.action = None
for tr in list(rig.animation_data.nla_tracks): rig.animation_data.nla_tracks.remove(tr)
for n, a in ACTS.items():
    tr = rig.animation_data.nla_tracks.new(); tr.name = n
    st = tr.strips.new(n, 0, a); st.name = n
for b in rig.pose.bones:
    b.rotation_quaternion = (1, 0, 0, 0); b.location = (0, 0, 0)
bpy.ops.object.select_all(action="DESELECT")
for o in (rig, bpy.data.objects["zombie_skin"], bpy.data.objects["zombie_cloth"]): o.select_set(True)
bpy.context.view_layer.objects.active = rig
path = os.path.join(OUT, f"human_{NAME}.glb")
bpy.ops.export_scene.gltf(filepath=path, export_format="GLB", use_selection=True, export_animations=True, export_animation_mode="NLA_TRACKS",
                          export_yup=True, export_skins=True, export_materials="EXPORT", export_force_sampling=False, export_optimize_animation_size=True,
                          export_def_bones=False, export_tangents=False)
print("EXPORTED", path, os.path.getsize(path) // 1024, "KB")
