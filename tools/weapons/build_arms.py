"""
First-person arms (MPFB / MakeHuman base mesh): three posed forearm+hand meshes.

  blender -b -t 2 --python tools/weapons/build_arms.py -- <workdir> [preview|1024|2048]

"preview" only poses and renders quick workbench views to <workdir>/prev_*.png.

Writes <workdir>/arms.blend, arms_maps.npz and public/assets/models/arms/arms.glb.
paint_arms.py then turns the maps into the shared texture set.

Mesh frame (glTF / game): origin = centre of the grip (or the string point),
+Y = index-finger side of the fist, -Z = wrist -> knuckles.
(In Blender that is +Z and +Y.)
"""
import bpy, bmesh, sys, os, math, json
import numpy as np
from mathutils import Vector, Matrix

argv = sys.argv[sys.argv.index("--") + 1:]
WORK = argv[0]
MODE = argv[1] if len(argv) > 1 else "2048"
os.makedirs(WORK, exist_ok=True)
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
OUT = os.path.join(ROOT, "public", "assets", "models", "arms")
os.makedirs(OUT, exist_ok=True)

bpy.ops.preferences.addon_enable(module="bl_ext.user_default.mpfb")
from bl_ext.user_default.mpfb.services.humanservice import HumanService
from bl_ext.user_default.mpfb.services.targetservice import TargetService

FINGERS = ("index", "middle", "ring", "pinky")
# ulnar deviation (deg): tips the blade forward, away from square to the forearm
KNIFE_DEV = float(os.environ.get("KNIFE_DEV", "28"))


def select_only(*obs):
    bpy.ops.object.select_all(action="DESELECT")
    for o in obs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = obs[0]


def duplicate(ob, name):
    c = ob.copy(); c.data = ob.data.copy(); c.name = name
    bpy.context.collection.objects.link(c)
    return c


def apply_mod(ob, name):
    select_only(ob)
    bpy.ops.object.modifier_apply(modifier=name)


def co(ob):
    a = np.empty(len(ob.data.vertices) * 3, np.float64)
    ob.data.vertices.foreach_get("co", a)
    return a.reshape(-1, 3)


def keep_verts(ob, mask):
    bm = bmesh.new(); bm.from_mesh(ob.data); bm.verts.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[bm.verts[i] for i in np.nonzero(~mask)[0]], context="VERTS")
    bm.to_mesh(ob.data); bm.free()


def group_mask(ob, name, w=0.3):
    g = ob.vertex_groups.get(name)
    out = np.zeros(len(ob.data.vertices), bool)
    if g:
        for v in ob.data.vertices:
            for e in v.groups:
                if e.group == g.index and e.weight > w:
                    out[v.index] = True
    return out


def set_attr(ob, name, vals):
    at = ob.data.attributes.get(name) or ob.data.attributes.new(name, "FLOAT", "POINT")
    at.data.foreach_set("value", np.asarray(vals, np.float32))


def tris(ob):
    return sum(len(p.vertices) - 2 for p in ob.data.polygons)


# ------------------------------------------------------------ human
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)
macro = TargetService.get_default_macro_info_dict()
macro.update(gender=1.0, age=0.56, muscle=0.66, weight=0.46, height=0.55, proportions=0.6,
             race=dict(asian=0.1, caucasian=0.8, african=0.1))
body = HumanService.create_human(macro_detail_dict=macro, scale=0.1, mask_helpers=False, feet_on_ground=True)
TargetService.bake_targets(body)
rig = HumanService.add_builtin_rig(body, "game_engine")
for m in list(body.modifiers):
    body.modifiers.remove(m)
isbody = group_mask(body, "body")
set_attr(body, "nail", group_mask(body, "fingernails"))
keep_verts(body, isbody)

bones = {b.name for b in rig.data.bones}
names = [g.name for g in body.vertex_groups]
P = co(body)
dom = np.full(len(P), "", object); best = np.zeros(len(P))
for v in body.data.vertices:
    for e in v.groups:
        n = names[e.group]
        if n in bones and e.weight > best[v.index]:
            best[v.index] = e.weight; dom[v.index] = n


def rest(n):
    return np.array(rig.data.bones[n].head_local)


arms = {}
for s in "lr":
    E, W = rest(f"lowerarm_{s}"), rest(f"hand_{s}")
    t = ((P - E) @ (W - E)) / ((W - E) @ (W - E))
    hand = np.array([d.endswith("_" + s) and d.split("_")[0] in ("hand", "thumb") + FINGERS for d in dom])
    low = np.array([d in (f"lowerarm_{s}", f"upperarm_{s}") for d in dom])
    side = (P[:, 0] > 0) == (E[0] > 0)
    keep = (hand | (low & (t > 0.23) & (np.linalg.norm(P - (E + np.outer(np.clip(t, 0, 1), W - E)), axis=1) < 0.09))) & side
    a = duplicate(body, "arm_" + s)
    keep_verts(a, keep)
    m = a.modifiers.new("sub", "SUBSURF"); m.levels = 1
    apply_mod(a, "sub")
    arms[s] = a
    print("ARM", s, "tris", tris(a), "forearm", np.linalg.norm(W - E))


# ------------------------------------------------------------ posing
def upd():
    bpy.context.view_layer.update()


def head(n):
    return rig.pose.bones[n].head.copy()


def tail(n):
    return rig.pose.bones[n].tail.copy()


def rotate(n, q):
    """Rotate pose bone n by armature-space quaternion q about its head."""
    pb = rig.pose.bones[n]
    h = pb.head.copy()
    pb.matrix = Matrix.Translation(h) @ q.to_matrix().to_4x4() @ Matrix.Translation(-h) @ pb.matrix
    upd()


def reset_pose():
    for pb in rig.pose.bones:
        pb.matrix_basis = Matrix.Identity(4)
    upd()


def hand_frame(s):
    """(f: wrist->knuckles, up: towards the index side, n: palm normal)."""
    f = (head(f"middle_01_{s}") - head(f"hand_{s}")).normalized()
    up = head(f"index_01_{s}") - head(f"pinky_01_{s}")
    up = (up - f * up.dot(f)).normalized()
    n = f.cross(up).normalized()
    if n.dot(head(f"thumb_03_{s}") - head(f"hand_{s}")) < 0:
        n.negate()
    return f, up, n


# half thickness of the finger at the proximal joint, middle joint, distal joint, tip
THICK = dict(index=(0.0115, 0.0105, 0.009, 0.0075), middle=(0.0115, 0.0105, 0.009, 0.0075),
             ring=(0.011, 0.01, 0.0085, 0.0072), pinky=(0.0095, 0.0085, 0.0075, 0.0065))


def hinge(s, finger, n_palm):
    """Flexion axis, taken once from the straight finger (it stays valid past 90 degrees)."""
    return (tip(s, finger) - head(f"{finger}_01_{s}")).normalized().cross(n_palm).normalized()


def bend(s, finger, j, deg, ax):
    b = f"{finger}_0{j}_{s}"
    rotate(b, Matrix.Rotation(math.radians(deg), 3, ax).to_quaternion())


def tip(s, finger):
    b = f"{finger}_03_{s}"
    return tail(b)


def wrap_finger(s, finger, C, axis, r, n_palm):
    """Curl each joint until its segment rests on the cylinder (C, axis, r)."""
    def dist(p):
        q = p - C
        return (q - axis * q.dot(axis)).length

    out = []
    ax = hinge(s, finger, n_palm)
    for j, mx in ((1, 95), (2, 112), (3, 80)):
        total = 0
        while total < mx:
            b = f"{finger}_0{j}_{s}"
            a0 = head(b)
            a1 = head(f"{finger}_0{j+1}_{s}") if j < 3 else tip(s, finger)
            gap = min(dist(a0.lerp(a1, k)) - r - (THICK[finger][j - 1] * (1 - k) + THICK[finger][j] * k) * 0.82
                      for k in (0.55, 0.75, 1.0))
            if gap <= 0:
                break
            bend(s, finger, j, 1.0, ax)
            total += 1
        out.append(total)
    return out


def aim(bone, child_pt, target):
    """Swing `bone` so that the point child_pt() heads towards target."""
    h = head(bone)
    q = (child_pt() - h).normalized().rotation_difference((target - h).normalized())
    rotate(bone, q)


def pose_fist(s, r, thumb_pts, wrist=(0, 0), pre=None):
    reset_pose()
    f, up, n = hand_frame(s)
    if wrist != (0, 0):
        q = Matrix.Rotation(math.radians(wrist[0]), 3, f.cross(n).normalized()).to_quaternion()
        rotate(f"hand_{s}", q)
        f, up, n = hand_frame(s)
        rotate(f"hand_{s}", Matrix.Rotation(math.radians(wrist[1]), 3, n).to_quaternion())
        f, up, n = hand_frame(s)
    K = sum((head(f"{x}_01_{s}") for x in FINGERS), Vector()) / 4
    C = K + n * (r + 0.0115) - f * 0.01
    # a held handle lies diagonally in the palm, parallel to the knuckle line
    up = (head(f"index_01_{s}") - head(f"pinky_01_{s}")).normalized()
    up = (up - n * up.dot(n)).normalized()
    f = (f - up * f.dot(up)).normalized()
    for x in FINGERS:
        print("WRAP", s, x, wrap_finger(s, x, C, up, r, n))
    hi = (head(f"index_01_{s}") - C).dot(up)

    def pt(phi, rho, h):
        a = math.radians(phi)
        return C + (-n * math.cos(a) + f * math.sin(a)) * rho + up * h

    for k, (phi, extra, dh) in enumerate(thumb_pts):
        b = f"thumb_0{k+1}_{s}"
        child = (lambda kk=k: head(f"thumb_0{kk+2}_{s}")) if k < 2 else (lambda: tail(f"thumb_03_{s}"))
        aim(b, child, pt(phi, r + extra, hi + dh))
    return C, up, f, n


def pose_draw(s):
    reset_pose()
    f, up, n = hand_frame(s)
    for x, angles in (("index", (8, 62, 62)), ("middle", (12, 70, 62)), ("ring", (20, 72, 55)), ("pinky", (40, 75, 45))):
        ax = hinge(s, x, n)
        for j, a in enumerate(angles):
            bend(s, x, j + 1, a, ax)
    ax = hinge(s, "thumb", n)
    bend(s, "thumb", 1, 16, ax)
    bend(s, "thumb", 2, 26, ax)
    bend(s, "thumb", 3, 22, ax)
    # relaxed thumb: lie it in towards the base of the index finger
    for k in (1, 2):
        b = f"thumb_0{k}_{s}"
        child = lambda kk=k: head(f"thumb_0{kk+1}_{s}")
        goal = head(f"index_0{k}_{s}") + n * 0.012 + up * 0.012
        aim(b, child, child().lerp(goal, 0.45))
    # the string runs through the crease of the last joint of the first three fingers
    pts = [head(f"{x}_03_{s}") for x in ("index", "middle", "ring")]
    mean = sum(pts, Vector()) / 3
    d = sum(((tip(s, x) - head(f"{x}_03_{s}")).normalized() for x in ("index", "middle", "ring")), Vector()).normalized()
    # the point inside the hook: back along the last phalanx's inner side
    mid = sum((head(f"{x}_02_{s}") for x in ("index", "middle", "ring")), Vector()) / 3
    inward = (head(f"{'middle'}_01_{s}") - mid).normalized()
    a, b = head(f"index_03_{s}"), head(f"middle_03_{s}")
    nock = (a + b) / 2 + (inward * 0.6 + d * 0.8).normalized() * 0.0095
    return nock, up, f, n


# ------------------------------------------------------------ rolled sleeve / bracer
def profile(P3, E, W, t, ex, ey, nang=28, half=0.06):
    axis = W - E; L = np.linalg.norm(axis); a = axis / L
    q = P3 - E; tt = q @ a / L
    sel = np.abs(tt - t) < half
    q = q[sel] - np.outer(q[sel] @ a, a)
    ang = np.arctan2(q @ ey, q @ ex); rad = np.linalg.norm(q, axis=1)
    out = np.zeros(nang)
    for i in range(nang):
        c = -math.pi + 2 * math.pi * i / nang
        d = np.abs((ang - c + math.pi) % (2 * math.pi) - math.pi)
        m = d < 0.3
        out[i] = rad[m].max() if m.any() else np.median(rad)
    for _ in range(3):
        out = (np.roll(out, 1) + out * 2 + np.roll(out, -1)) / 4
    return out


def tube(name, E, W, rings, part):
    """rings: list of (t, radii(np array), ragged_radius_offset). Returns an object with cylindrical UVs."""
    a = (W - E) / np.linalg.norm(W - E)
    ex = np.cross(a, (0, 0, 1)); ex /= np.linalg.norm(ex); ey = np.cross(a, ex)
    n = len(rings[0][1])
    verts, faces, uvs = [], [], []
    for t, rad in rings:
        c = E + (W - E) * t
        for i in range(n):
            th = -math.pi + 2 * math.pi * i / n
            verts.append(c + (ex * math.cos(th) + ey * math.sin(th)) * rad[i])
    s = [0.0]
    for k in range(1, len(rings)):
        s.append(s[-1] + abs(rings[k][0] - rings[k - 1][0]) * np.linalg.norm(W - E) + 0.004)
    for k in range(len(rings) - 1):
        for i in range(n):
            j = (i + 1) % n
            faces.append((k * n + i, k * n + j, (k + 1) * n + j, (k + 1) * n + i))
            uvs.append([(i / n * 0.28, s[k]), ((i + 1) / n * 0.28, s[k]), ((i + 1) / n * 0.28, s[k + 1]), (i / n * 0.28, s[k + 1])])
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(v) for v in verts], [], faces)
    uvl = me.uv_layers.new(name=body.data.uv_layers[0].name)
    for p in me.polygons:
        p.use_smooth = True
        for k, li in enumerate(p.loop_indices):
            uvl.data[li].uv = uvs[p.index][k]
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    ob_attr = np.full(len(me.vertices), part, np.float32)
    set_attr(ob, "part", ob_attr)
    set_attr(ob, "nail", np.zeros(len(me.vertices)))
    # make sure the normals point outwards
    bm = bmesh.new(); bm.from_mesh(me)
    bm.faces.ensure_lookup_table(); bm.normal_update()
    f0 = bm.faces[0]
    c0 = Vector(E + (W - E) * rings[0][0])
    d = f0.calc_center_median() - c0
    d -= Vector(a) * d.dot(Vector(a))
    if f0.normal.dot(d) < 0:
        bmesh.ops.reverse_faces(bm, faces=bm.faces[:])
    bm.to_mesh(me); bm.free()
    return ob


def clothes(s, bracer):
    E, W = rest(f"lowerarm_{s}"), rest(f"hand_{s}")
    a = (W - E) / np.linalg.norm(W - E)
    ex = np.cross(a, (0, 0, 1)); ex /= np.linalg.norm(ex); ey = np.cross(a, ex)
    reset_pose()
    Q = co(arms[s])
    prof = lambda t: profile(Q, E, W, t, ex, ey)
    obs = []
    base = prof(0.3)
    n = len(base)
    ang = np.linspace(-math.pi, math.pi, n, endpoint=False)
    rings = []
    # upper arm end .. elbow .. rolled cuff
    for k, t in enumerate(np.linspace(-1.05, 0.12, 15)):
        fold = 0.0035 * np.sin(ang * 3 + t * 23) + 0.0025 * np.sin(ang * 5 - t * 41)
        rings.append((t, base * (1.08 + 0.12 * max(0, min(0.6, -t))) + 0.008 + fold))
    for t, off in ((0.135, 0.009), (0.155, 0.017), (0.18, 0.019), (0.20, 0.012), (0.215, 0.019), (0.24, 0.021), (0.262, 0.012), (0.275, 0.017), (0.30, 0.015), (0.315, 0.006), (0.30, 0.0015)):
        wob = 0.0022 * np.sin(ang * 4 + t * 90) + 0.0012 * np.sin(ang * 9 - t * 50)
        rings.append((t + 0.008 * math.sin(t * 40), prof(max(0.24, t)) + off + wob))
    obs.append(tube("sleeve_" + s, E, W, rings, 1.0))
    if bracer:
        rings = [(0.455, prof(0.47) + 0.0005)]
        for t in np.linspace(0.46, 0.9, 16):
            edge = 0.0016 if (t < 0.5 or t > 0.86) else 0.0
            rings.append((t, prof(t) + 0.0042 + edge))
        rings.append((0.905, prof(0.9) + 0.0005))
        obs.append(tube("bracer_" + s, E, W, rings, 2.0))
    return obs


# ------------------------------------------------------------ variants
def build_variant(name, s, mode):
    cl = clothes(s, s == "l")
    if mode == "grip":
        C, up, f, n = pose_fist(s, 0.0158, ((292, 0.022, 0.012), (232, 0.018, 0.006), (172, 0.022, -0.012)), wrist=(4, 0))
    elif mode == "knife":
        C, up, f, n = pose_fist(s, 0.0145, ((290, 0.022, 0.014), (228, 0.018, 0.010), (176, 0.022, -0.006)), wrist=(6, KNIFE_DEV))
    else:
        C, up, f, n = pose_draw(s)
    ob = duplicate(arms[s], name)
    set_attr(ob, "part", np.zeros(len(ob.data.vertices)))
    m = ob.modifiers.new("arm", "ARMATURE"); m.object = rig; m.use_deform_preserve_volume = True
    apply_mod(ob, "arm")
    ob.parent = None
    n_t = tris(ob)
    if n_t > 3600:
        m = ob.modifiers.new("dec", "DECIMATE"); m.ratio = 3600 / n_t; m.use_collapse_triangulate = True
        apply_mod(ob, "dec")
    for p in ob.data.polygons:
        p.use_smooth = True
    E, W = rest(f"lowerarm_{s}"), rest(f"hand_{s}")
    joints = {x: [np.array(head(f"{x}_0{j}_{s}")) for j in (1, 2, 3)] + [np.array(tail(f"{x}_03_{s}"))] for x in ("thumb",) + FINGERS}
    wrist = np.array(head(f"hand_{s}"))
    reset_pose()
    select_only(ob, *cl)
    bpy.ops.object.join()
    ob.vertex_groups.clear()
    # canonical frame: blender X = side, Y = wrist->knuckles, Z = index side
    z = up.normalized()
    y = (f - z * f.dot(z)).normalized()
    x = y.cross(z)
    R = Matrix((x, y, z))
    M = R.to_4x4() @ Matrix.Translation(-C)
    ob.data.transform(M); ob.matrix_world = Matrix.Identity(4)
    tr = lambda p: np.array(M @ Vector(p))
    meta = dict(elbow=tr(E), wrist=tr(wrist), palm=np.array(R @ n),
                joints=np.array([[tr(p) for p in joints[k]] for k in ("thumb",) + FINGERS]))
    e = meta["elbow"]
    print("META", name, "elbow(game xyz)", [round(float(v), 3) for v in (e[0], e[2], -e[1])], "palm x", round(float(meta["palm"][0]), 2), "tris", tris(ob))
    return ob, meta


variants = [build_variant("L_grip", "l", "grip"), build_variant("R_draw", "r", "draw"), build_variant("R_knife", "r", "knife")]
for o in list(bpy.data.objects):
    if o not in [v[0] for v in variants]:
        bpy.data.objects.remove(o)
obs = [v[0] for v in variants]
with open(os.path.join(WORK, "elbows.json"), "w") as fh:
    json.dump({o.name: [float(m["elbow"][0]), float(m["elbow"][2]), float(-m["elbow"][1])] for o, m in variants}, fh)

if MODE == "preview":
    sc = bpy.context.scene
    sc.render.engine = "BLENDER_WORKBENCH"
    sc.render.resolution_x, sc.render.resolution_y = 500, 500
    sc.display.shading.light = "STUDIO"; sc.display.shading.show_cavity = True
    sc.display.shading.color_type = "OBJECT"
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    sc.collection.objects.link(cam); sc.camera = cam
    cam.data.type = "ORTHO"; cam.data.ortho_scale = 0.24
    rad = dict(L_grip=0.0158, R_draw=0.0012, R_knife=0.0145)
    for o in obs:
        for p in obs:
            p.hide_render = p != o
        o.color = (0.6, 0.45, 0.35, 1)
        bpy.ops.mesh.primitive_cylinder_add(radius=rad[o.name], depth=0.2, vertices=24)
        cyl = bpy.context.object; cyl.color = (0.15, 0.25, 0.6, 1)
        for view, d in (("top", (0, 0, 1)), ("side", (-1 if o.name == "L_grip" else 1, 0, 0)), ("palm", (1 if o.name == "L_grip" else -1, 0, 0)), ("front", (0, 1, 0))):
            d = Vector(d)
            cam.location = d * 1.0 + Vector((0, -0.02, 0))
            if view == "top":
                cam.location.z = 1.0; cam.location.y = -0.02
            cam.data.clip_start = 0.9 if view == "top" else 0.01
            cam.rotation_euler = (-d).to_track_quat("-Z", "Y").to_euler()
            sc.render.filepath = os.path.join(WORK, f"prev_{o.name}_{view}.png")
            bpy.ops.render.render(write_still=True)
        bpy.data.objects.remove(cyl)
    sys.exit(0)

# ------------------------------------------------------------ one shared UV atlas
for o in obs:
    select_only(o)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.average_islands_scale()
    bpy.ops.object.mode_set(mode="OBJECT")
select_only(*obs)
bpy.ops.object.mode_set(mode="EDIT")
bpy.ops.mesh.select_all(action="SELECT")
bpy.ops.uv.select_all(action="SELECT")
bpy.ops.uv.average_islands_scale()
bpy.ops.uv.pack_islands(rotate=True, margin=0.004)
bpy.ops.object.mode_set(mode="OBJECT")

# ------------------------------------------------------------ bake
RES = int(MODE)
for i, o in enumerate(obs):
    o.location.x = i * 2.0
sc = bpy.context.scene
sc.render.engine = "CYCLES"; sc.cycles.device = "CPU"; sc.render.threads_mode = "FIXED"; sc.render.threads = 2
sc.render.bake.margin = 8
sc.world = sc.world or bpy.data.worlds.new("w")
mat = bpy.data.materials.new("arms"); mat.use_nodes = True
for o in obs:
    o.data.materials.clear(); o.data.materials.append(mat)
nt = mat.node_tree; N = nt.nodes; N.clear()
out = N.new("ShaderNodeOutputMaterial"); em = N.new("ShaderNodeEmission")
nt.links.new(em.outputs[0], out.inputs[0])
tex = N.new("ShaderNodeTexImage")
maps = {}


def bake(kind, label, samples):
    img = bpy.data.images.new(label, RES, RES, float_buffer=True, alpha=True, is_data=True)
    tex.image = img; N.active = tex; tex.select = True
    sc.cycles.samples = samples
    select_only(*obs)
    bpy.ops.object.bake(type=kind, use_clear=True)
    a = np.empty(RES * RES * 4, np.float32); img.pixels.foreach_get(a)
    maps[label] = a.reshape(RES, RES, 4)[:, :, :3].astype(np.float32)
    bpy.data.images.remove(img)


geo = N.new("ShaderNodeNewGeometry")
lk = nt.links.new(geo.outputs["Position"], em.inputs[0]); bake("EMIT", "pos", 1)
nt.links.remove(lk)
lk = nt.links.new(geo.outputs["Normal"], em.inputs[0]); bake("EMIT", "nrm", 1)
nt.links.remove(lk)
comb = N.new("ShaderNodeCombineXYZ")
for i, a in enumerate(("part", "nail")):
    at = N.new("ShaderNodeAttribute"); at.attribute_name = a
    nt.links.new(at.outputs["Fac"], comb.inputs[i])
lk = nt.links.new(comb.outputs[0], em.inputs[0]); bake("EMIT", "mask", 1)
nt.links.remove(lk)
ao = N.new("ShaderNodeBsdfDiffuse"); nt.links.new(ao.outputs[0], out.inputs[0])
sc.world.light_settings.distance = 0.05
bake("AO", "ao", 24)
for o in obs:
    o.location.x = 0

extra = {}
for i, (o, m) in enumerate(variants):
    for k, v in m.items():
        extra[f"{i}_{k}"] = v
np.savez(os.path.join(WORK, "arms_maps.npz"), **maps, **extra)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(WORK, "arms.blend"))

nt.links.new(em.outputs[0], out.inputs[0])
for o in obs:
    for a in ("part", "nail"):
        if o.data.attributes.get(a):
            o.data.attributes.remove(o.data.attributes[a])
    o.data.materials.clear()
select_only(*obs)
bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, "arms.glb"), use_selection=True, export_materials="NONE",
                          export_animations=False, export_skins=False, export_morph=False)
print("DONE", os.path.getsize(os.path.join(OUT, "arms.glb")))
