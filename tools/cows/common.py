"""Shared helpers for the cow build scripts (run inside Blender)."""

import bpy, bmesh, math, os
import numpy as np
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
RES = int(os.environ.get("COW_RES", "2048"))
BODY, HOOF, EAR, EYE, TAIL, SWITCH, HORN, LID, TUFT, LASH = range(10)
rng = np.random.default_rng(7)

# Head frame: t along the face from the poll to the nose, h towards the forehead side, x lateral.
HEAD_O = Vector((0, -0.975, 1.345))
HEAD_D = Vector((0, -0.70, -0.714)).normalized()
HEAD_U = Vector((0, HEAD_D.z, -HEAD_D.y))


def head_pt(x, t, h):
    return HEAD_O + HEAD_D * t + HEAD_U * h + Vector((x, 0, 0))


def head_coords(P):
    """(|x|, t, h) of world points."""
    q = P - np.array(HEAD_O)
    return np.stack([np.abs(P[:, 0]), q @ np.array(HEAD_D), q @ np.array(HEAD_U)], 1)


def new_obj(name, verts, faces):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(v) for v in verts], [], faces)
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    return o


def spline(rows, n):
    """Catmull-Rom resampling of a list of equal-length tuples."""
    p = np.array(rows, float)
    p = np.vstack([2 * p[0] - p[1], p, 2 * p[-1] - p[-2]])
    out = []
    segs = len(p) - 3
    for i in range(segs):
        a, b, c, d = p[i : i + 4]
        for t in np.linspace(0, 1, n, endpoint=(i == segs - 1)):
            out.append(0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t**3))
    return np.array(out)


def loft(name, rings, cap=True):
    """rings: list of (N,3) arrays. Closed tube with flat end caps."""
    n = len(rings[0])
    verts = [v for r in rings for v in r]
    faces = []
    for i in range(len(rings) - 1):
        for j in range(n):
            a, b = i * n + j, i * n + (j + 1) % n
            faces.append((a, b, b + n, a + n))
    if cap:
        faces.append(tuple(range(n))[::-1])
        faces.append(tuple(range((len(rings) - 1) * n, len(rings) * n)))
    return new_obj(name, verts, faces)


ANG = np.linspace(0, 2 * math.pi, 32, endpoint=False)


def sup(v, e):
    return np.sign(v) * np.abs(v) ** e


def trunk(name, rows, ex=0.85, ridge=0.0, pear=0.0):
    """rows: (y, ztop, zbottom, halfwidth) cross sections along the body axis."""
    rings = []
    for y, zt, zb, hw in spline(rows, 5):
        c, h = (zt + zb) / 2, (zt - zb) / 2
        s = np.sin(ANG)
        x = hw * sup(np.cos(ANG), ex)
        x *= 1 - ridge * np.clip(s, 0, 1) ** 2  # bony, narrow topline
        x *= 1 - pear * s * (1 - np.abs(s) * 0.3)  # belly hangs wider than the back
        rings.append(np.stack([x, np.full_like(x, y), c + h * sup(s, ex)], 1))
    return loft(name, rings)


def leg(name, x, rows):
    """rows: (z, y, rx, ry) from top to bottom."""
    rings = []
    for z, y, rx, ry, dx in spline([(r[0], r[1], r[2], r[3], r[4] if len(r) > 4 else 0) for r in rows], 4):
        rings.append(np.stack([x + np.sign(x) * dx + rx * np.cos(ANG), y + ry * np.sin(ANG), np.full_like(ANG, z)], 1))
    return loft(name, rings)


def ellipsoid(name, c, r, rot=None, seg=20):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=seg * 2 // 3, radius=1)
    m = Matrix.Translation(c) @ (rot or Matrix()) @ Matrix.Diagonal((*r, 1))
    bm.transform(m)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    return o


def tube(name, path, n=8, seg=6):
    """path: (x, y, z, radius) points."""
    p = spline(path, seg)
    ang = np.linspace(0, 2 * math.pi, n, endpoint=False)
    rings = []
    for i, (x, y, z, r) in enumerate(p):
        d = Vector(p[min(i + 1, len(p) - 1)][:3]) - Vector(p[max(i - 1, 0)][:3])
        d.normalize()
        u = d.orthogonal() if i == 0 else (u - d * u.dot(d))
        u.normalize()
        w = d.cross(u)
        rings.append([Vector((x, y, z)) + (u * math.cos(a) + w * math.sin(a)) * r for a in ang])
    return loft(name, rings)


def join(objs):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    return objs[0]


def apply_mod(o, kind, **kw):
    bpy.context.view_layer.objects.active = o
    m = o.modifiers.new(kind, kind)
    for k, v in kw.items():
        setattr(m, k, v)
    bpy.ops.object.modifier_apply(modifier=m.name)


def coords(me):
    a = np.zeros(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get("co", a)
    return a.reshape(-1, 3).astype(float)


def tris(me):
    return sum(len(p.vertices) - 2 for p in me.polygons)


def source_weights(src):
    me = src.data
    me.calc_loop_triangles()
    mw = src.matrix_world
    V = [mw @ v.co for v in me.vertices]
    T = [tuple(t.vertices) for t in me.loop_triangles]
    W = np.zeros((len(V), len(src.vertex_groups)))
    for v in me.vertices:
        for g in v.groups:
            W[v.index, g.group] = g.weight
    return V, T, W, BVHTree.FromPolygons(V, T), [g.name for g in src.vertex_groups]


def hash3(ix, iy, iz, seed):
    h = (ix * 374761393 + iy * 668265263 + iz * 2147483647 + seed * 1442695041) & 0xFFFFFFFF
    h = ((h ^ (h >> 13)) * 1274126177) & 0xFFFFFFFF
    return ((h ^ (h >> 16)) & 0xFFFF).astype(np.float32) / 65535.0


def noise(p, seed=0):
    i = np.floor(p).astype(np.int64)
    f = (p - i).astype(np.float32)
    f = f * f * (3 - 2 * f)
    r = 0
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                w = (f[:, 0] if dx else 1 - f[:, 0]) * (f[:, 1] if dy else 1 - f[:, 1]) * (f[:, 2] if dz else 1 - f[:, 2])
                r = r + w * hash3(i[:, 0] + dx, i[:, 1] + dy, i[:, 2] + dz, seed)
    return r


def fbm(p, octaves, seed=0):
    r, amp, tot = 0, 1.0, 0
    for o in range(octaves):
        r = r + amp * noise(p * 2**o + o * 17.3, seed + o)
        tot += amp
        amp *= 0.55
    return r / tot


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def mix(c, color, t):
    return c + (np.array(color, np.float32) - c) * t[:, None]


def ell(P, c, r):
    """Normalised distance to an ellipsoid region, mirrored in x."""
    q = P.copy()
    q[:, 0] = np.abs(q[:, 0])
    return np.linalg.norm((q - c) / r, axis=1)


def surface_hit(bvh, origin, direction):
    hit = bvh.ray_cast(Vector(origin), Vector(direction))
    return hit[0], hit[1]


def dilate(img, mask, steps=12):
    mask = mask.copy()
    for _ in range(steps):
        for ax, s in ((0, 1), (0, -1), (1, 1), (1, -1)):
            m2 = np.roll(mask, s, ax) & ~mask
            img[m2] = np.roll(img, s, ax)[m2]
            mask |= m2
    img[~mask] = img[mask].mean(0)
    return img


def rasterize(obj):
    me = obj.data
    me.calc_loop_triangles()
    uv = np.array([d.uv[:] for d in me.uv_layers.active.data])
    P = coords(me)
    N = np.array([v.normal for v in me.vertices])
    part = np.array([d.value for d in me.attributes["part"].data])
    ao = np.array([d.value for d in me.attributes["ao"].data])
    M = {k: np.zeros((RES, RES, 3), np.float32) for k in ("P", "N", "T", "B")}
    M["part"] = np.full((RES, RES), -1, np.int8)
    M["ao"] = np.ones((RES, RES), np.float32)
    for t in me.loop_triangles:
        vi = list(t.vertices)
        u = uv[list(t.loops)] * RES - 0.5
        lo = np.maximum(np.floor(u.min(0)).astype(int) - 1, 0)
        hi = np.minimum(np.ceil(u.max(0)).astype(int) + 2, RES)
        xs, ys = np.meshgrid(np.arange(lo[0], hi[0]), np.arange(lo[1], hi[1]))
        d1, d2 = u[1] - u[0], u[2] - u[0]
        den = d1[0] * d2[1] - d1[1] * d2[0]
        if abs(den) < 1e-9:
            continue
        qx, qy = xs - u[0, 0], ys - u[0, 1]
        b = (qx * d2[1] - qy * d2[0]) / den
        c = (d1[0] * qy - d1[1] * qx) / den
        a = 1 - b - c
        m = (a >= -0.02) & (b >= -0.02) & (c >= -0.02)
        if not m.any():
            continue
        y, x = ys[m], xs[m]
        bc = np.stack([a[m], b[m], c[m]], 1)
        M["P"][y, x] = bc @ P[vi]
        M["N"][y, x] = bc @ N[vi]
        e1, e2 = P[vi[1]] - P[vi[0]], P[vi[2]] - P[vi[0]]
        M["T"][y, x] = (e1 * d2[1] - e2 * d1[1]) / den
        M["B"][y, x] = (e2 * d1[0] - e1 * d2[0]) / den
        M["part"][y, x] = part[vi[0]]
        M["ao"][y, x] = bc @ ao[vi]
    return M


def occlusion(objs):
    """Per-vertex ambient occlusion against all parts and the ground."""
    V, T = [], []
    for o in objs:
        base = len(V)
        V += [v.co.copy() for v in o.data.vertices]
        T += [[base + i for i in p.vertices] for p in o.data.polygons]
    base = len(V)
    V += [Vector((-5, -5, 0)), Vector((5, -5, 0)), Vector((5, 5, 0)), Vector((-5, 5, 0))]
    T.append([base, base + 1, base + 2, base + 3])
    bvh = BVHTree.FromPolygons(V, T)
    dirs = rng.normal(size=(48, 3))
    dirs /= np.linalg.norm(dirs, axis=1, keepdims=True)
    for o in objs:
        attr = o.data.attributes.new("ao", "FLOAT", "POINT")
        vals = []
        for v in o.data.vertices:
            n = v.normal
            p = v.co + n * 0.006
            hit = 0.0
            for d in dirs:
                d = Vector(d)
                if d @ n < 0:
                    d = -d
                h = bvh.ray_cast(p, d, 0.45)
                if h[0] is not None:
                    hit += 1 - 0.6 * h[3] / 0.45
            vals.append(max(0.15, 1 - hit / len(dirs) * 1.1))
        attr.data.foreach_set("value", np.array(vals, np.float32))
