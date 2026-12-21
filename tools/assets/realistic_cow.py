"""Realistic dairy cow on the Quaternius (CC0) rig.

blender -b --factory-startup --python tools/assets/realistic_cow.py

Reads raw-assets/extra/cow_original.glb, keeps its armature and clips, replaces the toy mesh with a
procedurally modelled one (lofted anatomy -> voxel remesh -> decimate), transfers the skin weights
from the original, and paints 2k textures from 3D position so there are no UV seams.
Writes public/assets/models/cow.glb and public/assets/textures/cow/{diff,diff_b,nor,arm}.jpg.
Coordinates: Blender, head towards -Y (= +Z in glTF), Z up, metres.
"""

import bpy, bmesh, math, os
import numpy as np
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SRC = os.path.join(ROOT, "raw-assets/extra/cow_original.glb")
DST = os.path.join(ROOT, "public/assets/models/cow.glb")
TEX = os.path.join(ROOT, "public/assets/textures/cow")
RES = int(os.environ.get("COW_RES", "2048"))
BODY_TRIS = 8500
BODY, HOOF, EAR, EYE, TAIL, SWITCH = range(6)
rng = np.random.default_rng(7)


# ---------------------------------------------------------------- geometry helpers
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


def tube(name, path, n=8):
    """path: (x, y, z, radius) points."""
    p = spline(path, 6)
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


# ---------------------------------------------------------------- anatomy
def build_body():
    parts = [
        trunk(
            "barrel",
            [
                (-0.50, 1.20, 0.84, 0.10),
                (-0.40, 1.37, 0.66, 0.22),
                (-0.22, 1.455, 0.615, 0.275),
                (0.02, 1.415, 0.595, 0.31),
                (0.28, 1.39, 0.545, 0.36),
                (0.55, 1.395, 0.56, 0.36),
                (0.78, 1.405, 0.70, 0.305),
                (0.98, 1.43, 0.87, 0.275),
                (1.14, 1.41, 0.95, 0.22),
                (1.26, 1.375, 1.05, 0.14),
                (1.31, 1.33, 1.15, 0.07),
            ],
            ex=0.82,
            ridge=0.38,
            pear=0.10,
        ),
        trunk(
            "neck",
            [
                (-0.22, 1.43, 0.74, 0.21),
                (-0.45, 1.395, 0.72, 0.150),
                (-0.66, 1.39, 0.87, 0.115),
                (-0.84, 1.41, 1.06, 0.100),
                (-1.00, 1.42, 1.13, 0.10),
            ],
            ex=0.9,
            ridge=0.2,
        ),
    ]
    # head: lofted along the face axis, from poll to nose
    a, b = Vector((0, -0.96, 1.335)), Vector((0, -1.305, 0.975))
    d = (b - a).normalized()
    up = Vector((0, -d.z, d.y))
    up = up if up.z > 0 else -up
    rings = []
    # (t along axis, halfwidth, depth above axis, depth below axis)
    for t, hw, hi, lo in spline(
        [
            (-0.09, 0.07, 0.06, 0.09),
            (0.00, 0.118, 0.095, 0.155),
            (0.20, 0.138, 0.098, 0.170),
            (0.40, 0.108, 0.082, 0.140),
            (0.62, 0.076, 0.072, 0.096),
            (0.82, 0.078, 0.070, 0.082),
            (0.96, 0.087, 0.068, 0.076),
            (1.04, 0.070, 0.050, 0.055),
        ],
        5,
    ):
        c = a.lerp(b, t)
        s = np.sin(ANG)
        x = hw * sup(np.cos(ANG), 0.8)
        h = np.where(s > 0, hi, lo) * sup(s, 0.8)
        x *= np.where(s < 0, 1 + 0.25 * s, 1)  # narrow chin
        rings.append([Vector((float(xx), 0, 0)) + c + up * float(hh) for xx, hh in zip(x, h)])
    parts.append(loft("head", rings))
    for sx in (-1, 1):
        parts += [
            leg(
                "fl",
                0.19 * sx,
                [
                    (1.12, -0.25, 0.055, 0.14, -0.04),
                    (0.92, -0.27, 0.085, 0.145, -0.02),
                    (0.74, -0.29, 0.072, 0.103),
                    (0.56, -0.31, 0.049, 0.064),
                    (0.43, -0.318, 0.056, 0.064),  # knee
                    (0.35, -0.31, 0.042, 0.049),
                    (0.19, -0.302, 0.039, 0.047),
                    (0.12, -0.31, 0.047, 0.057),  # fetlock
                    (0.055, -0.33, 0.042, 0.047),
                ],
            ),
            leg(
                "bl",
                0.18 * sx,
                [
                    (1.20, 1.00, 0.075, 0.17, -0.03),
                    (0.96, 0.96, 0.100, 0.215),
                    (0.76, 0.985, 0.075, 0.160),
                    (0.58, 1.105, 0.046, 0.090),
                    (0.47, 1.18, 0.047, 0.082),  # hock
                    (0.37, 1.165, 0.041, 0.054),
                    (0.19, 1.125, 0.039, 0.048),
                    (0.12, 1.115, 0.047, 0.056),
                    (0.055, 1.085, 0.042, 0.047),
                ],
            ),
        ]
        parts += [
            ellipsoid("hook", (0.185 * sx, 0.93, 1.335), (0.070, 0.13, 0.050)),
            ellipsoid("pin", (0.095 * sx, 1.265, 1.31), (0.055, 0.075, 0.05)),
            ellipsoid("shoulder", (0.19 * sx, -0.27, 1.10), (0.085, 0.13, 0.22), Matrix.Rotation(math.radians(-25), 4, "X")),
            ellipsoid("brow", (0.10 * sx, -1.055, 1.335), (0.042, 0.055, 0.032), Matrix.Rotation(math.radians(45), 4, "X")),
            ellipsoid("jaw", (0.055 * sx, -1.02, 1.17), (0.065, 0.11, 0.10), Matrix.Rotation(math.radians(40), 4, "X")),
            ellipsoid("nostril", (0.055 * sx, -1.315, 1.00), (0.036, 0.034, 0.030)),
            ellipsoid("earroot", (0.115 * sx, -0.975, 1.345), (0.05, 0.04, 0.038)),
        ]
    parts += [
        ellipsoid("poll", (0, -0.975, 1.405), (0.085, 0.06, 0.045)),
        ellipsoid("tailhead", (0, 1.21, 1.385), (0.05, 0.12, 0.04)),
        ellipsoid("udder", (0, 0.80, 0.70), (0.17, 0.23, 0.15)),
        ellipsoid("udderf", (0, 0.66, 0.70), (0.15, 0.17, 0.11)),
    ]
    for sx in (-1, 1):
        for y in (0.69, 0.87):
            parts.append(tube("teat", [(0.08 * sx, y, 0.62, 0.027), (0.09 * sx, y, 0.55, 0.021), (0.095 * sx, y, 0.50, 0.016)]))
    o = join(parts)
    o.name = "CowBody"
    apply_mod(o, "REMESH", mode="VOXEL", voxel_size=0.011)
    apply_mod(o, "SMOOTH", factor=0.55, iterations=14)
    apply_mod(o, "DECIMATE", ratio=BODY_TRIS / tris(o.data))

    # sculpt the fine forms that primitives can't give
    me = o.data
    P = coords(me)
    N = np.array([v.normal for v in me.vertices])

    def dent(c, r, depth):
        w = np.clip(1 - np.linalg.norm((P - c) / r, axis=1), 0, 1)
        P[:] -= N * (w * w * (3 - 2 * w) * depth)[:, None]

    for sx in (-1, 1):
        dent((0.24 * sx, 1.06, 1.24), (0.16, 0.17, 0.13), 0.035)  # hollow between hook and pin
        dent((0.27 * sx, 0.72, 1.22), (0.15, 0.20, 0.16), 0.040)  # paralumbar fossa
        dent((0.27 * sx, -0.04, 1.00), (0.13, 0.09, 0.30), 0.022)  # behind the shoulder
        dent((0.05 * sx, -1.345, 1.00), (0.028, 0.035, 0.030), 0.022)  # nostrils
    me.vertices.foreach_set("co", P.astype(np.float32).ravel())
    me.update()
    return o


def surface_hit(bvh, origin, direction):
    hit = bvh.ray_cast(Vector(origin), Vector(direction))
    return hit[0], hit[1]


def build_extras(body):
    """Returns [(object, part id, bone name or None)]."""
    out = []
    bvh = BVHTree.FromObject(body, bpy.context.evaluated_depsgraph_get())
    for sx, side in ((1, "L"), (-1, "R")):
        # ears: cupped leaf, out to the side and a little down
        root = Vector((0.115 * sx, -0.975, 1.345))
        axis = Vector((0.96 * sx, 0.12, -0.06)).normalized()
        wide = Vector((0, -0.25, 1)).normalized()
        wide = (wide - axis * wide.dot(axis)).normalized()
        front = axis.cross(wide).normalized()
        if front.y > 0:
            front = -front
        rings = []
        for t, w in spline([(0, 0.032), (0.2, 0.036), (0.5, 0.058), (0.75, 0.048), (0.93, 0.024), (1.0, 0.004)], 3):
            c = root + axis * (0.215 * t) + wide * (-0.025 * t * t)
            ring = []
            for a in ANG[::2]:
                u = math.cos(a)
                cup = (u * u - 0.5) * w * 0.65
                th = 0.010 * (1 - 0.6 * t) * math.sin(a)
                ring.append(c + wide * (u * w) + front * (cup + th))
            rings.append(ring)
        out.append((loft("ear" + side, rings), EAR, "Head"))
        # eyes, set into the side of the head
        p, n = surface_hit(bvh, (0.5 * sx, -1.085, 1.272), (-sx, 0, 0))
        c = p - n * 0.007
        out.append((ellipsoid("eye" + side, c, (0.022, 0.026, 0.019), seg=12), EYE, "Head"))
        look = (n + Vector((0, -0.2, 0))).normalized()
        fwd = Vector((0, -0.72, -0.70))
        fwd = (fwd - look * fwd.dot(look)).normalized()
        sideways = look.cross(fwd).normalized()
        if sideways.z < 0:
            sideways = -sideways
        for s, name in ((1, "lidu"), (-0.8, "lidl")):
            pts = []
            for t in np.linspace(-1, 1, 7):
                q = c + fwd * (0.031 * t) + sideways * (s * 0.019 * (1 - t * t)) + look * (0.012 + 0.008 * (1 - t * t))
                pts.append((*q, 0.0045 + 0.004 * (1 - t * t)))
            out.append((tube(name + side, pts, 6), BODY, "Head"))
    # cloven hooves
    for x, y, bone in ((0.19, -0.335, "FF"), (-0.19, -0.335, "FF"), (0.18, 1.075, "FFB"), (-0.18, 1.075, "FFB")):
        for s in (-1, 1):
            rings = []
            for z, rx, ry, dy in ((0.0, 0.030, 0.072, -0.018), (0.012, 0.031, 0.073, -0.018), (0.05, 0.028, 0.058, -0.004), (0.092, 0.024, 0.043, 0.008)):
                ring = []
                for a in ANG[::2]:
                    cx = math.cos(a) * rx
                    if cx * s < 0:
                        cx *= 0.45  # flat inner wall of the claw
                    ring.append((x + s * 0.024 + cx, y + dy + math.sin(a) * ry, z))
                rings.append(np.array(ring))
            out.append((loft("hoof", rings), HOOF, bone + (".L" if x > 0 else ".R")))
    out.append(
        (
            tube(
                "tail",
                [
                    (0, 1.20, 1.40, 0.045),
                    (0, 1.31, 1.365, 0.042),
                    (0, 1.365, 1.24, 0.033),
                    (0, 1.37, 1.00, 0.025),
                    (0, 1.36, 0.76, 0.020),
                    (0, 1.355, 0.62, 0.016),
                ],
                10,
            ),
            TAIL,
            None,
        )
    )
    # switch: a bunch of tapering hair locks
    for i in range(22):
        a, r = rng.uniform(0, 6.283), rng.uniform(0.1, 1) ** 0.5
        dx, dy = math.cos(a) * r * 0.036, math.sin(a) * r * 0.032
        z0 = rng.uniform(0.66, 0.80)
        z2 = rng.uniform(0.30, 0.48)
        out.append(
            (
                tube(
                    "lock",
                    [
                        (dx * 0.25, 1.36 + dy * 0.25, z0, 0.010),
                        (dx * 0.9, 1.36 + dy * 0.9, (z0 + z2) / 2, 0.015),
                        (dx, 1.362 + dy, z2, 0.0015),
                    ],
                    5,
                ),
                SWITCH,
                "Tail7",
            )
        )
    return out


# ---------------------------------------------------------------- skin weights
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


def transfer(obj, src_data, bone):
    V, T, W, bvh, names = src_data
    me = obj.data
    P = coords(me)
    out = np.zeros((len(P), len(names)))
    if bone:
        out[:, names.index(bone)] = 1
    elif obj.name.startswith("tail"):
        z = [1.40, 1.37, 1.30, 1.19, 1.09, 0.98, 0.81]  # Tail1..Tail7 joints
        for i, p in enumerate(P):
            f = np.interp(-p[2], [-v for v in z], range(7))
            lo = int(f)
            hi = min(lo + 1, 6)
            out[i, names.index(f"Tail{lo+1}")] += 1 - (f - lo)
            out[i, names.index(f"Tail{hi+1}")] += f - lo
    else:
        tail = [i for i, n in enumerate(names) if n.startswith("Tail")]
        for i, p in enumerate(P):
            co, _, fi, _ = bvh.find_nearest(Vector(p))
            a, b, c = (V[k] for k in T[fi])
            v0, v1, v2 = b - a, c - a, co - a
            d00, d01, d11, d20, d21 = v0 @ v0, v0 @ v1, v1 @ v1, v2 @ v0, v2 @ v1
            den = d00 * d11 - d01 * d01
            if den < 1e-14:
                bc = np.array([1, 0, 0.0])
            else:
                v = (d11 * d20 - d01 * d21) / den
                w = (d00 * d21 - d01 * d20) / den
                bc = np.clip([1 - v - w, v, w], 0, 1)
            out[i] = bc @ W[list(T[fi])] / max(bc.sum(), 1e-6)
            out[i, tail] = 0  # the rump must not swing with the tail
        ud = smooth(1.35, 0.9, ell(P, (0, 0.78, 0.60), (0.20, 0.27, 0.19)))
        out *= 1 - ud[:, None]
        out[:, names.index("Back")] += ud
        e = np.array([ed.vertices for ed in me.edges])
        deg = np.bincount(e.ravel(), minlength=len(P))[:, None]
        for _ in range(8):  # smooth creases at joints
            acc = np.zeros_like(out)
            np.add.at(acc, e[:, 0], out[e[:, 1]])
            np.add.at(acc, e[:, 1], out[e[:, 0]])
            out = 0.5 * out + 0.5 * acc / np.maximum(deg, 1)
        for i in np.nonzero(out.sum(1) < 1e-4)[0]:
            out[i, names.index("Back")] = 1
    order = np.argsort(out, axis=1)[:, :-4]
    np.put_along_axis(out, order, 0, 1)
    out /= np.maximum(out.sum(1, keepdims=True), 1e-9)
    groups = [obj.vertex_groups.new(name=n) for n in names]
    for i, j in zip(*np.nonzero(out > 0.002)):
        groups[j].add([int(i)], float(out[i, j]), "REPLACE")


# ---------------------------------------------------------------- textures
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


def dilate(img, mask, steps=12):
    mask = mask.copy()
    for _ in range(steps):
        for ax, s in ((0, 1), (0, -1), (1, 1), (1, -1)):
            m2 = np.roll(mask, s, ax) & ~mask
            img[m2] = np.roll(img, s, ax)[m2]
            mask |= m2
    img[~mask] = img[mask].mean(0)
    return img


def save(name, arr, quality=88, size=RES):
    a = np.ones((RES, RES, 4), np.float32)
    a[..., :3] = np.clip(arr, 0, 1)
    im = bpy.data.images.new(name, RES, RES, alpha=True)
    im.pixels.foreach_set(a.ravel())
    if size != RES:
        im.scale(size, size)
    im.filepath_raw = os.path.join(TEX, name + ".jpg")
    im.file_format = "JPEG"
    im.save(quality=quality)
    bpy.data.images.remove(im)


def markings(P, N, part, breed):
    """Base hide colour (sRGB 0..1)."""
    n = len(P)
    ax = np.abs(P[:, 0])
    z, y = P[:, 2], P[:, 1]
    fine = noise(P * np.array([70, 70, 30]), 40)
    jitter = (fbm(P * 26, 3, 30) - 0.5) + (fine - 0.5) * 0.5
    headm = smooth(-0.80, -0.92, y)
    if breed == "holstein":
        warp = np.stack([fbm(P * 3.1, 3, s) for s in (11, 12, 13)], 1) - 0.5
        f = fbm((P + warp * 0.55) * np.array([2.3, 1.9, 2.1]) + 4.2, 4, 3)
        black = f - 0.485
        black = black + 0.20 * np.clip(1 - ell(P, (0, -0.70, 1.25), (0.5, 0.45, 0.5)), 0, 1)  # dark neck
        black -= 0.6 * smooth(0.62, 0.40, z + (fbm(P * 7, 3, 5) - 0.5) * 0.25)  # white socks and legs
        black -= 0.10 * smooth(0.85, 0.62, z)  # pale belly and udder
        black -= 0.5 * (ell(P, (0, 0.78, 0.62), (0.3, 0.35, 0.22)) < 1)
        # head: black with a white blaze
        blaze_w = 0.022 + 0.05 * smooth(-1.18, -1.0, y) * smooth(1.40, 1.30, z) + 0.03 * smooth(-1.18, -1.28, y)
        blaze = smooth(blaze_w + 0.012, blaze_w - 0.012, ax + jitter * 0.04 + (fbm(P * 11, 3, 8) - 0.5) * 0.05)
        blaze *= smooth(-0.3, 0.2, -N[:, 1] + N[:, 2])
        black = black * (1 - headm) + (0.2 - blaze * 0.5) * headm
        k = smooth(-0.012, 0.012, black + jitter * 0.045)
        white = np.array([0.75, 0.725, 0.67], np.float32)
        col = np.tile(white, (n, 1))
        col = mix(col, (0.72, 0.66, 0.56), smooth(0.45, 0.75, fbm(P * 5, 4, 21)) * 0.6)  # off-white mottling
        dark = np.tile(np.array([0.105, 0.09, 0.08], np.float32), (n, 1))
        dark = mix(dark, (0.19, 0.135, 0.095), smooth(0.45, 0.75, fbm(P * 3.5, 4, 22)) * 0.7)
        col = col + (dark - col) * k[:, None]
    else:  # jersey
        col = np.tile(np.array([0.53, 0.34, 0.185], np.float32), (n, 1))
        col = mix(col, (0.63, 0.45, 0.27), smooth(0.35, 0.7, fbm(P * 2.6, 4, 51)))
        shade = np.clip(1.2 - ell(P, (0, -0.35, 1.05), (0.45, 0.6, 0.6)), 0, 1) * 0.6
        shade = np.maximum(shade, headm * 0.75)
        shade = np.maximum(shade, smooth(0.55, 0.25, z) * 0.8)
        col = mix(col, (0.22, 0.14, 0.085), shade * (0.7 + 0.6 * fbm(P * 6, 3, 52)))
        belly = smooth(0.82, 0.62, z) * smooth(0.30, 0.12, ax) * (y > -0.45)
        col = mix(col, (0.72, 0.62, 0.47), belly * 0.85)
        col = mix(col, (0.73, 0.65, 0.53), smooth(1.45, 0.9, ell(P, (0, -1.235, 1.04), (0.14, 0.085, 0.10))))
        k = np.zeros(n)
    return col, k


def paint(M, breed):
    part = M["part"].ravel()
    idx = np.nonzero(part >= 0)[0]
    part = part[idx]
    out_c = np.zeros((RES * RES, 3), np.float32)
    out_r = np.zeros((RES * RES, 3), np.float32)
    out_n = np.zeros((RES * RES, 3), np.float32)
    for s in range(0, len(idx), 400000):
        ii = idx[s : s + 400000]
        pt = part[s : s + 400000]
        P = M["P"].reshape(-1, 3)[ii].astype(float)
        N = M["N"].reshape(-1, 3)[ii].astype(float)
        N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-9)
        z, y = P[:, 2], P[:, 1]
        ax = np.abs(P[:, 0])
        col, black = markings(P, N, pt, breed)
        n = len(P)
        rough = np.full(n, 0.82, np.float32)

        # short fur: streaks running down and back
        def flow(Q):
            q = np.stack([Q[:, 0] * 260, (Q[:, 1] - Q[:, 2] * 0.55) * 230, (Q[:, 2] + Q[:, 1] * 0.55) * 52], 1)
            swirl = noise(Q * 18, 60)[:, None] * 2.2
            return noise(q + swirl, 61) * 0.65 + noise(q * 2.1, 62) * 0.35

        hair = flow(P)
        col = col * (1 + (hair - 0.5) * 0.30)[:, None] * (0.93 + 0.14 * fbm(P * 14, 3, 63))[:, None]

        body = pt == BODY
        # bare pink skin: muzzle, udder, teats
        muzzle = smooth(1.12, 0.88, ell(P, (0, -1.325, 0.985), (0.13, 0.075, 0.095)) + (fbm(P * 40, 2, 70) - 0.5) * 0.25) * body
        mz_col = (0.56, 0.40, 0.37) if breed == "holstein" else (0.17, 0.13, 0.12)
        spots = smooth(0.52, 0.66, fbm(P * 24, 3, 71))
        col = mix(col, mz_col, muzzle)
        col = mix(col, (0.20, 0.14, 0.135), muzzle * spots * 0.75)
        rough = rough + (0.45 - rough) * muzzle
        udder = smooth(1.15, 0.85, ell(P, (0, 0.77, 0.62), (0.24, 0.30, 0.17))) * body
        col = mix(col, (0.69, 0.52, 0.46), udder * 0.9)
        rough = rough + (0.6 - rough) * udder
        # nostrils, mouth, inner ear, eye surround
        nostril = smooth(1.15, 0.7, ell(P, (0.052, -1.338, 1.003), (0.020, 0.032, 0.026))) * body
        col = mix(col, (0.08, 0.05, 0.05), nostril)
        mouth = smooth(0.007, 0.002, np.abs(z - (0.925 + 0.55 * (y + 1.33)))) * smooth(-1.19, -1.23, y) * body * (N[:, 2] < 0.55)
        col = mix(col, (0.13, 0.085, 0.08), mouth * 0.85)
        eyes = smooth(1.3, 0.8, ell(P, (0.128, -1.085, 1.272), (0.038, 0.055, 0.040))) * body
        col = mix(col, (0.11, 0.08, 0.065), eyes * 0.85)

        ear = pt == EAR
        inner = ear & (N[:, 1] < -0.45)
        ear_dark = (0.10, 0.085, 0.075) if breed == "holstein" else (0.24, 0.15, 0.09)
        col[ear] = np.array(ear_dark) * (1 + (hair[ear] - 0.5) * 0.4)[:, None]
        t = smooth(0.45, 0.8, -N[inner, 1])
        col[inner] = mix(col[inner], (0.50, 0.36, 0.32), t * smooth(0.24, 0.17, ax[inner]) * 0.8)

        tail = pt == TAIL
        if breed == "holstein":
            col[tail] = mix(col[tail], (0.79, 0.76, 0.70), smooth(1.12, 0.92, z[tail]))
        sw = pt == SWITCH
        base = (0.76, 0.72, 0.64) if breed == "holstein" else (0.16, 0.11, 0.07)
        strands = noise(P[sw] * np.array([420, 420, 14]), 80)
        col[sw] = np.array(base) * (0.65 + 0.7 * strands)[:, None]

        hoof = pt == HOOF
        rings = noise(P[hoof] * np.array([30, 30, 190]), 81)
        col[hoof] = np.array((0.20, 0.165, 0.13)) * (0.75 + 0.5 * rings)[:, None]
        rough[hoof] = 0.5
        eye = pt == EYE
        col[eye] = (0.085, 0.045, 0.028)
        rough[eye] = 0.08

        # dirt: caked on the lower legs, splashed on belly and haunches
        d = fbm(P * 13, 4, 90)
        dirt = smooth(0.55, 0.05, z) * smooth(0.25, 0.62, d)
        dirt = np.maximum(dirt, smooth(0.95, 0.6, z) * smooth(0.52, 0.72, d) * 0.55)
        dirt = np.maximum(dirt, smooth(0.6, 0.75, fbm(P * 6, 4, 91)) * smooth(0.6, 1.1, y) * 0.35)
        dirt[eye] = 0
        col = mix(col, (0.30, 0.235, 0.155), dirt * 0.8)
        rough = np.clip(rough + dirt * 0.1 + (hair - 0.5) * 0.08, 0.05, 1)

        ao = M["ao"].ravel()[ii]
        col = col * np.where(eye, 1.0, 0.55 + 0.45 * ao)[:, None]
        out_c[ii] = col
        out_r[ii] = np.stack([ao, rough, np.zeros(n)], 1)

        # normal map from a 3D height field, so seams match
        furry = (1 - muzzle - udder * 0.7) * ~(eye | hoof)

        def height(Q):
            h = flow(Q) * 0.0016 * furry
            h += fbm(Q * 22, 3, 95) * 0.0035 * furry  # lumps of coat
            h += noise(Q * 130, 96) * 0.0016 * muzzle  # pebbled skin
            h += noise(Q * np.array([30, 30, 190]), 81) * 0.0012 * hoof
            # skin folds on the neck
            fold = np.sin((Q[:, 1] * 1.0 + Q[:, 2] * 0.35 + noise(Q * 6, 97) * 0.07) * 2 * math.pi / 0.062)
            h += fold * 0.0022 * np.clip(1 - ell(Q, (0, -0.55, 1.02), (0.3, 0.28, 0.3)), 0, 1) * 1.6
            # ribs
            rib = np.sin((Q[:, 1] + Q[:, 2] * 0.45) * 2 * math.pi / 0.115)
            h += rib * 0.004 * np.clip(1 - ell(Q, (0.33, 0.20, 1.02), (0.2, 0.36, 0.30)), 0, 1)
            return h

        h0 = height(P)
        e = 0.0015
        g = np.stack([(height(P + np.eye(3)[k] * e) - h0) / e for k in range(3)], 1)
        g -= N * (g * N).sum(1, keepdims=True)
        nn = N - g
        nn /= np.linalg.norm(nn, axis=1, keepdims=True)
        T = M["T"].reshape(-1, 3)[ii].astype(float)
        B = M["B"].reshape(-1, 3)[ii].astype(float)
        T -= N * (T * N).sum(1, keepdims=True)
        T /= np.maximum(np.linalg.norm(T, axis=1, keepdims=True), 1e-9)
        B2 = np.cross(N, T)
        B2 *= np.sign((B2 * B).sum(1, keepdims=True) + 1e-12)
        ts = np.stack([(nn * T).sum(1), (nn * B2).sum(1), (nn * N).sum(1)], 1)
        out_n[ii] = ts * 0.5 + 0.5
    mask = M["part"] >= 0
    return [dilate(a.reshape(RES, RES, 3), mask) for a in (out_c, out_r, out_n)]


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


def material():
    m = bpy.data.materials.new("cow_hide")
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes["Principled BSDF"]

    def tex(name, data):
        n = nt.nodes.new("ShaderNodeTexImage")
        n.image = bpy.data.images.load(os.path.join(TEX, name + ".jpg"))
        if data:
            n.image.colorspace_settings.name = "Non-Color"
        return n

    nt.links.new(tex("diff", False).outputs["Color"], bsdf.inputs["Base Color"])
    sep = nt.nodes.new("ShaderNodeSeparateColor")
    nt.links.new(tex("arm", True).outputs["Color"], sep.inputs[0])
    nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
    nt.links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])
    nm = nt.nodes.new("ShaderNodeNormalMap")
    nt.links.new(tex("nor", True).outputs["Color"], nm.inputs["Color"])
    nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])
    return m


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=SRC)
    os.makedirs(TEX, exist_ok=True)
    scene = bpy.context.scene
    arm = next(o for o in scene.objects if o.type == "ARMATURE")
    src = next(o for o in scene.objects if o.type == "MESH" and o.find_armature() is arm)
    for o in [o for o in scene.objects if o.type == "MESH" and o is not src]:
        o.hide_set(True)
    arm.data.pose_position = "REST"
    bpy.context.view_layer.update()
    sw = source_weights(src)

    body = build_body()
    items = [(body, BODY, None)] + build_extras(body)
    for o, part, bone in items:
        a = o.data.attributes.new("part", "INT", "POINT")
        a.data.foreach_set("value", np.full(len(o.data.vertices), part, np.int32))
    occlusion([i[0] for i in items])
    for o, part, bone in items:
        transfer(o, sw, bone)
    bpy.data.objects.remove(src)
    mesh = join([i[0] for i in items])
    mesh.name = mesh.data.name = "Cow"
    for p in mesh.data.polygons:
        p.use_smooth = True
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.004)
    bpy.ops.object.mode_set(mode="OBJECT")

    M = rasterize(mesh)
    c, r, n = paint(M, "holstein")
    save("diff", c)
    save("nor", n, 86)
    save("arm", r, 85, RES // 2)
    save("diff_b", paint(M, "jersey")[0])

    mesh.data.materials.clear()
    mesh.data.materials.append(material())
    mesh.data.attributes.remove(mesh.data.attributes["part"])
    mesh.data.attributes.remove(mesh.data.attributes["ao"])

    mw = mesh.matrix_world.copy()
    mesh.data.transform(arm.matrix_world.inverted() @ mw)
    mesh.parent = arm
    mesh.matrix_parent_inverse = Matrix()
    mesh.matrix_basis = Matrix()
    mesh.modifiers.new("Armature", "ARMATURE").object = arm
    arm.data.pose_position = "POSE"

    bpy.ops.object.select_all(action="DESELECT")
    o = mesh
    while o:
        o.select_set(True)
        o = o.parent
    bpy.ops.export_scene.gltf(
        filepath=DST,
        export_format="GLB",
        use_selection=True,
        export_animations=True,
        export_animation_mode="ACTIONS",
        export_skins=True,
        export_image_format="AUTO",
        export_cameras=False,
        export_lights=False,
    )
    print("COW tris", tris(mesh.data), "bytes", os.path.getsize(DST), [a.name for a in bpy.data.actions])


main()
