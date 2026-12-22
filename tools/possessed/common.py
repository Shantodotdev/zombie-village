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


def poses(path):
    """name -> matrices (bones x 4 x 4) in Blender's axes, and the names of the bones."""
    import json
    d = json.load(open(path)); inv = np.linalg.inv(YUP)
    return {k: np.array([inv @ np.array(m).reshape(4, 4) @ YUP for m in v]) for k, v in d["poses"].items()}, d["bones"]


def blend(W, M):
    """The matrix of every point."""
    W = W / np.maximum(W.sum(1, keepdims=True), 1e-9)
    return np.einsum("vb,bij->vij", W, M)


def pose(P, W, M):
    A = blend(W, M); return np.einsum("vij,vj->vi", A[:, :3, :3], P) + A[:, :3, 3]


def full(P, W, M, bones, heads, parent, k=.85):
    """The pose as `pose` gives it, but joints keep their girth: what the blend of two bones has drawn in towards the joint
    is set back to its distance from it."""
    Q = pose(P, W, M); W = W / np.maximum(W.sum(1, keepdims=True), 1e-9)
    for i, b in enumerate(bones):
        j = bones.index(parent[b]) if parent.get(b) in bones else -1
        if j < 0 or not b.startswith(("upperarm", "lowerarm", "thigh", "calf", "neck", "head", "spine")): continue
        s = W[:, i] * W[:, j] * 4 * ss(.5, .9, W[:, i] + W[:, j]); m = s > .02
        if not m.any(): continue
        J = np.array(heads[b]); Jp = M[i][:3, :3] @ J + M[i][:3, 3]; d0 = np.linalg.norm(P[m] - J, axis=1); v = Q[m] - Jp; d1 = np.maximum(np.linalg.norm(v, axis=1), 1e-4)
        Q[m] = Jp + v * (1 + (np.clip(d0 / d1, 1, 2.2) - 1) * np.minimum(s[m] * 1.6, 1) * k)[:, None]
    return Q


def unpose(Q, W, M):
    A = np.linalg.inv(blend(W, M)); return np.einsum("vij,vj->vi", A[:, :3, :3], Q) + A[:, :3, 3]
