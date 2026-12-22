"""Small helpers shared by the stages of the possessed woman (runs inside Blender)."""
import bpy, os, sys
import numpy as np
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)


def args():
    return sys.argv[sys.argv.index("--") + 1:]


def co(me):
    a = np.zeros(len(me.vertices) * 3, np.float32); me.vertices.foreach_get("co", a)
    return a.reshape(-1, 3).astype(np.float64)


def set_co(me, P):
    me.vertices.foreach_set("co", np.asarray(P, np.float32).ravel()); me.update()


def normals(me):
    a = np.zeros(len(me.vertices) * 3, np.float32); me.vertices.foreach_get("normal", a)
    return a.reshape(-1, 3).astype(np.float64)


def edges(me):
    a = np.zeros(len(me.edges) * 2, np.int32); me.edges.foreach_get("vertices", a)
    return a.reshape(-1, 2)


def smooth(E, n, x, times=1, k=0.5):
    """Average values (or points) over neighbours."""
    x = np.array(x, np.float64); deg = np.bincount(E.ravel(), minlength=n).astype(float); deg = np.maximum(deg, 1)
    for _ in range(times):
        if x.ndim == 1:
            s = np.bincount(E[:, 0], x[E[:, 1]], n) + np.bincount(E[:, 1], x[E[:, 0]], n); x = x + k * (s / deg - x)
        else:
            s = np.stack([np.bincount(E[:, 0], x[E[:, 1], i], n) + np.bincount(E[:, 1], x[E[:, 0], i], n) for i in range(x.shape[1])], 1)
            x = x + k * (s / deg[:, None] - x)
    return x


def weights(ob, names):
    """Matrix (vertices x names) of vertex group weights."""
    idx = {ob.vertex_groups[n].index: i for i, n in enumerate(names) if n in ob.vertex_groups}
    W = np.zeros((len(ob.data.vertices), len(names)), np.float32)
    for v in ob.data.vertices:
        for g in v.groups:
            i = idx.get(g.group)
            if i is not None: W[v.index, i] = g.weight
    return W


def set_weights(ob, names, W, most=4):
    """Give an object these weights: at most four bones for a vertex, adding up to one."""
    ob.vertex_groups.clear()
    W = W.copy(); order = np.argsort(-W, axis=1)
    np.put_along_axis(W, order[:, most:], 0, axis=1); W[W < 0.01] = 0
    W /= np.maximum(W.sum(1, keepdims=True), 1e-9)
    for i, n in enumerate(names):
        g = ob.vertex_groups.new(name=n)
        for w in np.unique(np.round(W[:, i], 3)):
            if w > 0: g.add(np.nonzero(np.round(W[:, i], 3) == w)[0].tolist(), float(w), "REPLACE")


def attr(me, name, x, domain="POINT"):
    a = me.attributes.get(name) or me.attributes.new(name, "FLOAT", domain)
    a.data.foreach_set("value", np.asarray(x, np.float32))


def get_attr(me, name):
    a = np.zeros(len(me.attributes[name].data), np.float32); me.attributes[name].data.foreach_get("value", a)
    return a


def ss(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def select_only(ob):
    for o in bpy.context.view_layer.objects: o.select_set(False)
    ob.select_set(True); bpy.context.view_layer.objects.active = ob


def modifier(ob, kind, **kw):
    select_only(ob); m = ob.modifiers.new("m", kind)
    for k, v in kw.items(): setattr(m, k, v)
    while ob.modifiers[0] != m: bpy.ops.object.modifier_move_up(modifier=m.name)
    bpy.ops.object.modifier_apply(modifier=m.name)


def studio(samples=20, world=(.05, .06, .075), lights=None, look="AgX - Medium High Contrast"):
    sc = bpy.context.scene
    for o in list(bpy.data.objects):
        if o.type in ("LIGHT", "CAMERA"): bpy.data.objects.remove(o)
    for loc, e, col, s in lights or [((1.6, -2.2, 2.6), 90, (1, .95, .87), .6), ((-2.4, -1.0, 1.4), 26, (.65, .78, 1), 1.2), ((-.6, 2.6, 2.6), 70, (.8, .9, 1), 1)]:
        l = bpy.data.lights.new("l", "AREA"); l.energy = e; l.color = col; l.size = s
        o = bpy.data.objects.new("l", l); o.location = loc; sc.collection.objects.link(o)
        o.rotation_euler = (Vector((0, 0, 1.2 if loc[2] > 1.3 else .5)) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    w = sc.world or bpy.data.worlds.new("w"); sc.world = w; w.use_nodes = True
    w.node_tree.nodes["Background"].inputs[0].default_value = (*world, 1)
    sc.camera = bpy.data.objects.new("c", bpy.data.cameras.new("c")); sc.collection.objects.link(sc.camera)
    sc.render.engine = "CYCLES"; sc.cycles.device = "CPU"; sc.cycles.samples = samples; sc.cycles.use_denoising = True
    sc.view_settings.view_transform = "AgX"; sc.view_settings.look = look


def shoot(out, shots):
    """shots: name -> (camera, target, focal length, width, height)"""
    sc = bpy.context.scene
    for n, (loc, tgt, lens, w, h) in shots.items():
        c = sc.camera; c.location = loc; c.data.lens = lens; c.data.clip_start = .01
        c.rotation_euler = (Vector(tgt) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
        sc.render.resolution_x, sc.render.resolution_y = w, h; sc.render.filepath = f"{out}_{n}.png"
        bpy.ops.render.render(write_still=True)


def clay(ob, col=(.55, .5, .47), rough=.55):
    m = bpy.data.materials.new("clay"); m.use_nodes = True; b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*col, 1); b.inputs["Roughness"].default_value = rough
    ob.data.materials.clear(); ob.data.materials.append(m)
    ob.data.polygons.foreach_set("use_smooth", np.ones(len(ob.data.polygons), bool)); ob.data.polygons.foreach_set("material_index", np.zeros(len(ob.data.polygons), np.int32))


# ---------------------------------------------------------------- the poses of the game (poses.mjs)
YUP = np.array([[1, 0, 0, 0], [0, 0, 1, 0], [0, -1, 0, 0], [0, 0, 0, 1.0]])          # blender -> glTF


NEXT = {"thigh": "calf", "upperarm": "lowerarm"}
LIMBS = [k + s for k in ("thigh_", "upperarm_") for s in "lr"]
ABOVE = {"thigh_l": "pelvis", "thigh_r": "pelvis", "upperarm_l": "clavicle_l", "upperarm_r": "clavicle_r"}
# Bones between a limb and the one above it: they swing with the limb, but turn about its length only by this share of its turn
# (in the game: LimbRoot in src/features/zombies/possessed.ts).
ROOTS = [(b.replace("_", f"_root{i}_"), b, f) for b in LIMBS for i, f in ((0, 0.0), (1, 0.5))]


def quat(r):
    from mathutils import Matrix
    m = Matrix(np.asarray(r).tolist()).to_quaternion(); return np.array([m.w, m.x, m.y, m.z])


def axis_turn(d, a):
    c, s, k = np.cos(a), np.sin(a), 1 - np.cos(a); x, y, z = d; return np.array([[c + x * x * k, x * y * k - z * s, x * z * k + y * s], [y * x * k + z * s, c + y * y * k, y * z * k - x * s], [z * x * k - y * s, z * y * k + x * s, c + z * z * k]])


def along(H, b):
    d = H[NEXT[b[:-2]] + b[-2:]] - H[b]; return d / np.linalg.norm(d)


def wring(M, bones, H, b):
    """How far a limb is turned about its own length against the bone above it (radians); far turns always go the same way round."""
    q = quat(M[bones.index(ABOVE[b])][:3, :3].T @ M[bones.index(b)][:3, :3]); a = 2 * np.arctan2(q[1:] @ along(H, b), q[0]); a = (a + np.pi) % (2 * np.pi) - np.pi; way = -1 if b.endswith("l") else 1
    return a + way * 2 * np.pi if abs(a) > 1.7 and np.sign(a) != way else a


def with_roots(M, bones, H):
    """The matrices of a pose with those of the bones in ROOTS behind them."""
    out = list(M)
    for _, b, f in ROOTS:
        m = M[bones.index(b)]; R = np.eye(4); R[:3, :3] = axis_turn(along(H, b), -(1 - f) * wring(M, bones, H, b)); R[:3, 3] = H[b] - R[:3, :3] @ H[b]; out.append(m @ R)
    return np.array(out)


def poses(path, H=None):
    """name -> matrices (bones x 4 x 4) in Blender's axes, and the names of the bones; with the places of the joints: ROOTS too."""
    import json
    d = json.load(open(path)); inv = np.linalg.inv(YUP); P = {k: np.array([inv @ np.array(m).reshape(4, 4) @ YUP for m in v]) for k, v in d["poses"].items()}; b = d["bones"]
    b = [x for x in b if "_root" not in x]
    if H is None: return P, b
    return {k: with_roots(m, b, H) for k, m in P.items()}, b + [r[0] for r in ROOTS]


def blend(W, M):
    """The matrix of every point."""
    W = W / np.maximum(W.sum(1, keepdims=True), 1e-9)
    return np.einsum("vb,bij->vij", W, M)


def pose(P, W, M):
    A = blend(W, M); return np.einsum("vij,vj->vi", A[:, :3, :3], P) + A[:, :3, 3]


def unpose(Q, W, M):
    A = np.linalg.inv(blend(W, M)); return np.einsum("vij,vj->vi", A[:, :3, :3], Q) + A[:, :3, 3]
