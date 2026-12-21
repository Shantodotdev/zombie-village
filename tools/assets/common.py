"""Shared helpers for the asset pipeline (run inside Blender)."""
import bpy, bmesh, os, sys, math, glob, json, random, mathutils
import numpy as np
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "pylib"))

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
RAW = os.path.join(ROOT, "raw-assets", "polyhaven", "models")
OUT = os.path.join(ROOT, "public", "assets", "models")


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def import_ph(mid):
    f = glob.glob(f"{RAW}/{mid}/*_1k.gltf")[0]
    bpy.ops.import_scene.gltf(filepath=f)
    # drop non mesh objects
    for o in list(bpy.context.scene.objects):
        if o.type != "MESH":
            bpy.data.objects.remove(o)
    return [o for o in bpy.context.scene.objects if o.type == "MESH"]


def select_only(objs):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]


def apply_all(objs):
    select_only(objs)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)


def join(objs):
    if len(objs) == 1:
        return objs[0]
    select_only(objs)
    bpy.ops.object.join()
    return bpy.context.view_layer.objects.active


def tri_count(o):
    me = o.data
    n = len(me.polygons)
    ls = np.zeros(n, np.int32)
    me.polygons.foreach_get("loop_total", ls)
    return int((ls - 2).sum())


def total_tris(objs):
    return sum(tri_count(o) for o in objs)


def bounds(objs):
    mn = mathutils.Vector((1e9,) * 3)
    mx = mathutils.Vector((-1e9,) * 3)
    for o in objs:
        for c in o.bound_box:
            w = o.matrix_world @ mathutils.Vector(c)
            for i in range(3):
                mn[i] = min(mn[i], w[i])
                mx[i] = max(mx[i], w[i])
    return mn, mx


def ground_origin(objs, mode="base"):
    """Move so that XY centre of bbox (or of the lowest 10% of verts for 'base') is at origin and min Z = 0."""
    mn, mx = bounds(objs)
    cx, cy = (mn.x + mx.x) / 2, (mn.y + mx.y) / 2
    if mode == "base":
        # centre of vertices in the lowest 8% of height
        zlim = mn.z + (mx.z - mn.z) * 0.08
        pts = []
        for o in objs:
            co = np.zeros(len(o.data.vertices) * 3, np.float32)
            o.data.vertices.foreach_get("co", co)
            co = co.reshape(-1, 3)
            m = o.matrix_world
            M = np.array(m)
            w = co @ M[:3, :3].T + M[:3, 3]
            pts.append(w[w[:, 2] < zlim])
        pts = np.concatenate(pts)
        if len(pts):
            cx, cy = float(pts[:, 0].mean()), float(pts[:, 1].mean())
    for o in objs:
        o.location.x -= cx
        o.location.y -= cy
        o.location.z -= mn.z
    apply_all(objs)


def face_arrays(me):
    nf = len(me.polygons)
    mat = np.zeros(nf, np.int32)
    me.polygons.foreach_get("material_index", mat)
    ls = np.zeros(nf, np.int32)
    me.polygons.foreach_get("loop_start", ls)
    lt = np.zeros(nf, np.int32)
    me.polygons.foreach_get("loop_total", lt)
    lv = np.zeros(len(me.loops), np.int32)
    me.loops.foreach_get("vertex_index", lv)
    return mat, ls, lt, lv


def vertex_islands(me, face_mask=None):
    """Connected components over vertices connected via faces (optionally only faces in face_mask).
    Returns (labels per vertex (-1 for unused), per-face label)."""
    mat, ls, lt, lv = face_arrays(me)
    nv = len(me.vertices)
    nf = len(mat)
    if face_mask is None:
        face_mask = np.ones(nf, bool)
    # edges between consecutive loop verts of selected faces
    idx = np.nonzero(face_mask)[0]
    e0 = []
    e1 = []
    maxk = int(lt.max()) if nf else 0
    for k in range(maxk):
        sel = idx[lt[idx] > k]
        a = lv[ls[sel] + k]
        b = lv[ls[sel] + (k + 1) % lt[sel]]
        e0.append(a)
        e1.append(b)
    e0 = np.concatenate(e0)
    e1 = np.concatenate(e1)
    lab = np.arange(nv, dtype=np.int64)
    for _ in range(200):
        m = np.minimum(lab[e0], lab[e1])
        old = lab.copy()
        np.minimum.at(lab, e0, m)
        np.minimum.at(lab, e1, m)
        # pointer jumping
        for _j in range(4):
            lab = lab[lab]
        if np.array_equal(old, lab):
            break
    used = np.zeros(nv, bool)
    used[lv[np.concatenate([ls[idx] + k for k in range(1)])]] = True
    flab = np.full(nf, -1, np.int64)
    flab[idx] = lab[lv[ls[idx]]]
    return lab, flab


def uv_array(me, name=None):
    uvl = me.uv_layers.active if name is None else me.uv_layers[name]
    a = np.zeros(len(me.loops) * 2, np.float32)
    uvl.data.foreach_get("uv", a)
    return a.reshape(-1, 2)


def set_uv(me, arr, name=None):
    uvl = me.uv_layers.active if name is None else me.uv_layers[name]
    uvl.data.foreach_set("uv", arr.astype(np.float32).ravel())


def delete_faces(o, keep_mask):
    """Keep only faces where keep_mask True (rebuild via bmesh)."""
    me = o.data
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.faces.ensure_lookup_table()
    drop = [bm.faces[i] for i in range(len(bm.faces)) if not keep_mask[i]]
    bmesh.ops.delete(bm, geom=drop, context="FACES")
    bm.to_mesh(me)
    bm.free()
    me.update()


def decimate(o, target_tris, protect_uv=True):
    n = tri_count(o)
    if n <= target_tris:
        return
    # triangulate first
    select_only([o])
    mod = o.modifiers.new("tri", "TRIANGULATE")
    bpy.ops.object.modifier_apply(modifier=mod.name)
    n = tri_count(o)
    r = max(0.001, target_tris / n)
    mod = o.modifiers.new("dec", "DECIMATE")
    mod.decimate_type = "COLLAPSE"
    mod.ratio = r
    mod.use_collapse_triangulate = True
    bpy.ops.object.modifier_apply(modifier=mod.name)


def remove_loose(o):
    bm = bmesh.new()
    bm.from_mesh(o.data)
    loose = [v for v in bm.verts if not v.link_faces]
    bmesh.ops.delete(bm, geom=loose, context="VERTS")
    bm.to_mesh(o.data)
    bm.free()
