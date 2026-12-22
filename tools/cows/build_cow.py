"""Realistic dairy cow on the Quaternius (CC0) rig.

blender -b --factory-startup --python tools/cows/build_cow.py

Reads raw-assets/extra/cow_original.glb, keeps its armature and clips (ears, eyelids and a jaw are
added as bones), models the animal from anatomy primitives (voxel remesh -> sculpted dents ->
decimate), transfers the skin weights and paints the textures from 3D position (see paint.py).
Writes public/assets/models/cow.glb (untextured) and public/assets/textures/cow/*.jpg.
Coordinates: Blender, head towards -Y (= +Z in glTF), Z up, metres.
COW_RES=1024 for a quick texture pass, COW_NOPAINT=1 for geometry only.
"""

import os, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *
import paint

SRC = os.path.join(ROOT, "raw-assets/extra/cow_original.glb")
DST = os.path.join(ROOT, "public/assets/models/cow.glb")
BODY_TRIS = 10200
EYE_R = 0.0235


def rot(axis, deg):
    return Matrix.Rotation(math.radians(deg), 4, axis)


# matrix whose columns are the head frame axes, to orient head ellipsoids: local y = t, z = h
HEAD_M = Matrix((Vector((-1, 0, 0)), HEAD_D, HEAD_U)).transposed().to_4x4()


def hell(x, t, h, r, spin=None):
    return ellipsoid("he", head_pt(x, t, h), r, HEAD_M @ spin if spin else HEAD_M)


# ---------------------------------------------------------------- body
def build_body():
    parts = [
        trunk(
            "barrel",
            [
                (-0.50, 1.20, 0.84, 0.10),
                (-0.40, 1.37, 0.66, 0.205),
                (-0.22, 1.435, 0.605, 0.265),
                (0.02, 1.415, 0.585, 0.315),
                (0.28, 1.39, 0.535, 0.365),
                (0.55, 1.395, 0.55, 0.365),
                (0.78, 1.405, 0.69, 0.305),
                (0.98, 1.43, 0.87, 0.265),
                (1.14, 1.405, 0.95, 0.205),
                (1.25, 1.365, 1.05, 0.13),
                (1.30, 1.32, 1.15, 0.065),
            ],
            ex=0.84,
            ridge=0.42,
            pear=0.12,
        ),
        trunk(
            "neck",
            [
                (-0.20, 1.43, 0.72, 0.20),
                (-0.45, 1.395, 0.73, 0.140),
                (-0.66, 1.39, 0.885, 0.104),
                (-0.84, 1.405, 1.05, 0.092),
                (-1.00, 1.405, 1.13, 0.085),
            ],
            ex=0.9,
            ridge=0.25,
        ),
        # dewlap: thin fold from the throat to the brisket
        trunk(
            "dewlap",
            [
                (-0.93, 1.22, 1.075, 0.020),
                (-0.80, 1.18, 0.955, 0.022),
                (-0.64, 1.08, 0.800, 0.026),
                (-0.50, 1.00, 0.695, 0.036),
                (-0.38, 0.92, 0.625, 0.050),
                (-0.22, 0.86, 0.610, 0.050),
            ],
            ex=0.9,
        ),
    ]
    rings = []
    # head: (t, halfwidth, height above the axis, depth below)
    for t, hw, hi, lo in spline(
        [
            (-0.070, 0.060, 0.028, 0.085),
            (-0.03, 0.095, 0.052, 0.130),
            (0.04, 0.118, 0.066, 0.160),
            (0.11, 0.130, 0.068, 0.176),
            (0.17, 0.124, 0.066, 0.172),
            (0.24, 0.106, 0.064, 0.150),
            (0.31, 0.092, 0.062, 0.122),
            (0.37, 0.085, 0.060, 0.102),
            (0.42, 0.086, 0.060, 0.094),
            (0.465, 0.087, 0.055, 0.086),
            (0.495, 0.070, 0.036, 0.064),
            (0.51, 0.034, 0.012, 0.032),
        ],
        5,
    ):
        s = np.sin(ANG)
        x = hw * sup(np.cos(ANG), 0.84)
        h = np.where(s > 0, hi * sup(s, 0.72), lo * s)  # flat face, V-shaped jaw
        x *= np.where(s < 0, 1 + 0.36 * s, 1)
        rings.append([head_pt(float(a), t, float(b)) for a, b in zip(x, h)])
    parts.append(loft("head", rings))
    for sx in (-1, 1):
        parts += [
            leg(
                "fl",
                0.195 * sx,
                [
                    (1.12, -0.25, 0.055, 0.14, -0.04),
                    (0.92, -0.27, 0.082, 0.145, -0.02),
                    (0.76, -0.285, 0.073, 0.108),
                    (0.60, -0.305, 0.052, 0.072),
                    (0.50, -0.314, 0.047, 0.058),
                    (0.425, -0.322, 0.055, 0.062),  # knee
                    (0.35, -0.312, 0.043, 0.050),
                    (0.24, -0.300, 0.036, 0.047),
                    (0.17, -0.302, 0.041, 0.052),
                    (0.125, -0.306, 0.047, 0.056),  # fetlock
                    (0.055, -0.332, 0.043, 0.048),
                ],
            ),
            leg(
                "bl",
                0.18 * sx,
                [
                    (1.20, 1.00, 0.075, 0.17, -0.03),
                    (0.96, 0.955, 0.100, 0.215),
                    (0.78, 0.975, 0.080, 0.170),
                    (0.66, 1.040, 0.056, 0.112),
                    (0.56, 1.115, 0.043, 0.072),
                    (0.47, 1.172, 0.047, 0.062),  # hock
                    (0.38, 1.168, 0.042, 0.054),
                    (0.26, 1.145, 0.036, 0.047),
                    (0.17, 1.130, 0.041, 0.052),
                    (0.125, 1.118, 0.047, 0.056),
                    (0.055, 1.085, 0.043, 0.048),
                ],
            ),
            # Achilles tendon and the point of the hock
            tube("achilles", [(0.18 * sx, 1.13, 0.80, 0.045), (0.18 * sx, 1.185, 0.66, 0.026), (0.18 * sx, 1.222, 0.545, 0.024), (0.18 * sx, 1.212, 0.46, 0.022)], 10),
            ellipsoid("hockpt", (0.18 * sx, 1.226, 0.535), (0.024, 0.026, 0.036)),
            ellipsoid("kneecap", (0.195 * sx, -0.365, 0.43), (0.040, 0.026, 0.050)),
            ellipsoid("hook", (0.178 * sx, 0.93, 1.315), (0.066, 0.135, 0.050), rot("Z", 18 * sx)),
            ellipsoid("pin", (0.090 * sx, 1.255, 1.300), (0.050, 0.070, 0.05)),
            ellipsoid("thigh", (0.205 * sx, 0.90, 0.90), (0.085, 0.17, 0.20), rot("X", -12)),
            ellipsoid("shoulder", (0.185 * sx, -0.30, 1.08), (0.082, 0.12, 0.25), rot("X", -22)),
            ellipsoid("shoulderpt", (0.165 * sx, -0.43, 0.93), (0.070, 0.075, 0.09)),
            ellipsoid("elbow", (0.215 * sx, -0.205, 0.80), (0.045, 0.055, 0.07)),
            hell(0.100 * sx, 0.120, 0.036, (0.040, 0.054, 0.030)),  # brow
            hell(0.080 * sx, 0.105, -0.080, (0.048, 0.090, 0.084)),  # cheek
            hell(0.074 * sx, 0.225, -0.014, (0.038, 0.090, 0.022)),  # facial crest
            hell(0.056 * sx, 0.462, 0.014, (0.040, 0.040, 0.036)),  # nostril wing
            hell(0.044 * sx, 0.465, -0.032, (0.050, 0.040, 0.030)),  # upper lip
            hell(0.106 * sx, 0.012, 0.010, (0.034, 0.034, 0.034)),  # ear root
        ]
    parts += [
        hell(0, 0.440, -0.074, (0.056, 0.060, 0.028)),  # chin
        hell(0, -0.020, 0.046, (0.085, 0.045, 0.036)),  # poll
        hell(0, 0.300, 0.040, (0.050, 0.140, 0.026)),  # nasal bones
        ellipsoid("tailhead", (0, 1.20, 1.375), (0.045, 0.12, 0.040)),
        ellipsoid("withers", (0, -0.14, 1.385), (0.075, 0.30, 0.050)),
        ellipsoid("udder", (0, 0.80, 0.685), (0.180, 0.235, 0.165)),
        ellipsoid("udderf", (0, 0.65, 0.685), (0.150, 0.18, 0.125)),
    ]
    for sx in (-1, 1):
        for y in (0.68, 0.87):
            parts.append(tube("teat", [(0.080 * sx, y, 0.60, 0.024), (0.090 * sx, y, 0.535, 0.017), (0.095 * sx, y, 0.485, 0.012)]))
    # belly (milk) vein
    for sx in (-1, 1):
        parts.append(tube("vein", [(0.13 * sx, 0.60, 0.585, 0.014), (0.16 * sx, 0.42, 0.565, 0.013), (0.13 * sx, 0.25, 0.555, 0.012), (0.15 * sx, 0.08, 0.60, 0.008)], 8))
    o = join(parts)
    o.name = "CowBody"
    apply_mod(o, "REMESH", mode="VOXEL", voxel_size=0.0068)

    # smooth the union creases: strongly on the trunk, lightly on head and lower legs
    me = o.data
    P = coords(me)
    H = head_coords(P)
    fine = np.maximum(smooth(-0.86, -1.0, P[:, 1]), smooth(0.66, 0.50, P[:, 2]) * (np.abs(P[:, 0]) > 0.12) * ~((P[:, 1] > 0.5) & (P[:, 1] < 0.93)))
    e = np.array([ed.vertices for ed in me.edges])
    deg = np.maximum(np.bincount(e.ravel(), minlength=len(P)), 1)[:, None]

    def relax(P, w):
        acc = np.stack([np.bincount(e[:, 0], P[e[:, 1], k], len(P)) + np.bincount(e[:, 1], P[e[:, 0], k], len(P)) for k in range(3)], 1)
        return P + (acc / deg - P) * w[:, None]

    for i in range(44):
        w = 0.6 * (1 - fine) + fine * (0.55 if i < 10 else 0)
        P = relax(P, w)
        if i % 2:  # Taubin step, keeps the volume
            P = relax(P, -0.42 * w)

    def store():
        me.vertices.foreach_set("co", P.astype(np.float32).ravel())
        me.update()
        return np.array([v.normal for v in me.vertices])

    N = store()

    def dent(c, r, depth):
        w = np.clip(1 - np.linalg.norm((P - np.array(c)) / r, axis=1), 0, 1)
        P[:] -= N * (w * w * (3 - 2 * w) * depth)[:, None]

    def hdent(x, t, h, r, depth, along=None):
        H = head_coords(P)
        side = np.sign(P[:, 0]) == np.sign(x) if x else True
        w = np.clip(1 - np.linalg.norm((H - np.array([abs(x), t, h])) / r, axis=1), 0, 1) * side
        d = N if along is None else np.array(along)[None]
        P[:] -= d * (w * w * (3 - 2 * w) * depth)[:, None]

    for sx in (-1, 1):
        dent((0.22 * sx, 1.09, 1.23), (0.15, 0.15, 0.12), 0.022)  # hollow between hook and pin
        dent((0.27 * sx, 0.72, 1.23), (0.17, 0.22, 0.17), 0.030)  # paralumbar fossa
        dent((0.27 * sx, -0.06, 0.98), (0.14, 0.09, 0.30), 0.018)  # behind the shoulder
        dent((0.17 * sx, -0.46, 1.18), (0.12, 0.10, 0.20), 0.016)  # front of the shoulder blade
        dent((0.10 * sx, -0.62, 1.04), (0.09, 0.26, 0.05), 0.014)  # jugular groove
        hdent(0.128 * sx, EYE_T, EYE_H, (0.044, 0.038, 0.028), 0.011)  # eye socket
        hdent(0.092 * sx, 0.31, 0.000, (0.05, 0.075, 0.032), 0.007)  # beside the nasal bone
        hdent(0.098 * sx, 0.29, -0.060, (0.05, 0.080, 0.040), 0.008)  # in front of the cheek muscle
        nx = Vector((0.55 * sx, 0, 0)) + HEAD_D * 0.75 + HEAD_U * 0.25
        hdent(0.055 * sx, 0.491, 0.017, (0.021, 0.030, 0.020), 0.030, nx.normalized())  # nostril
        hdent(0.076 * sx, 0.478, 0.002, (0.016, 0.022, 0.014), 0.010)  # its comma-shaped tail
    H = head_coords(P)
    m = np.clip(1 - np.abs(H[:, 2] - paint.mouth_h(H[:, 1])) / 0.013, 0, 1) * smooth(0.32, 0.36, H[:, 1]) * (P[:, 1] < -0.9)
    P -= N * (m * m * (3 - 2 * m) * 0.011)[:, None]
    w = np.clip(1 - np.abs(P[:, 0]) / 0.020, 0, 1) * smooth(0.45, 0.49, H[:, 1]) * (H[:, 2] < 0.008) * (H[:, 2] > -0.045)
    P -= N * (w * 0.004)[:, None]  # philtrum
    store()

    # keep more triangles on the head and the lower legs
    H = head_coords(P)
    keep = 0.0 + 0.75 * smooth(-0.90, -1.0, P[:, 1]) + 0.25 * smooth(0.25, 0.42, H[:, 1]) * (P[:, 1] < -0.9)
    keep = np.maximum(keep, 0.35 * smooth(0.62, 0.52, P[:, 2]))
    keep = np.maximum(keep, 0.35 * (np.abs(P[:, 0]) < 0.12) * smooth(-0.15, -0.30, P[:, 1]) * smooth(1.05, 0.95, P[:, 2]))
    g = o.vertex_groups.new(name="dec")
    q = np.round(np.clip(1 - keep, 0, 1) * 20) / 20
    for v in np.unique(q):
        g.add([int(i) for i in np.nonzero(q == v)[0]], float(v), "REPLACE")
    apply_mod(o, "DECIMATE", ratio=BODY_TRIS / tris(me), vertex_group="dec", vertex_group_factor=1.6)
    o.vertex_groups.clear()
    hc = sum(1 for v in o.data.vertices if v.co.y < -0.92)
    print("COW body tris", tris(o.data), "head verts", hc)
    return o


EYE_T, EYE_H = 0.150, 0.012


# ---------------------------------------------------------------- separate parts
def strip_lock(name, path, side, w0, taper=(1, 0.8, 0.0)):
    """Flat two-sided hair lock: path of 3 points, `side` the width direction."""
    v, f = [], []
    for p, k in zip(path, taper):
        v += [Vector(p) - side * (w0 * k / 2), Vector(p) + side * (w0 * k / 2)]
    for i in range(len(path) - 1):
        f.append((2 * i, 2 * i + 1, 2 * i + 3, 2 * i + 2))
    return new_obj(name, v, f)


def build_ear(sx, side):
    out = []
    root = head_pt(0.116 * sx, 0.010, 0.012)
    axis = Vector((0.93 * sx, 0.26, 0.10)).normalized()
    front = Vector((0.12 * sx, -0.86, -0.42))  # the opening faces forwards and a little down
    front = (front - axis * front.dot(axis)).normalized()
    wide = axis.cross(front).normalized()
    if wide.z < 0:
        wide = -wide
    L = 0.205
    rows = spline([(0, 0.030, 260), (0.12, 0.034, 230), (0.30, 0.049, 175), (0.52, 0.056, 135), (0.74, 0.045, 115), (0.92, 0.022, 100), (1.0, 0.003, 90)], 2)
    nu = 9
    verts, faces = [], []
    for thick in (0, 1):
        for t, w, arc in rows:
            arc = math.radians(arc)
            R = w / max(math.sin(min(arc, math.pi) / 2), 0.3)
            c = root + axis * (L * t) + wide * (0.012 * math.sin(t * 3.1) - 0.030 * t * t) - front * (0.012 * math.sin(t * 3.1))
            for u in np.linspace(-1, 1, nu):
                a = u * arc / 2
                r = R - thick * 0.0055 * (1 - 0.85 * abs(u) ** 3) * (1 - 0.6 * t)
                # lower edge rolls a little more than the upper one
                verts.append(c + wide * (math.sin(a) * r) + front * ((R - math.cos(a) * r) * 0.85 - R * 0.35))
    n = len(rows)
    for k in range(2):
        for i in range(n - 1):
            for j in range(nu - 1):
                a = k * n * nu + i * nu + j
                q = (a, a + 1, a + nu + 1, a + nu)
                faces.append(q if k else q[::-1])
    for i in range(n - 1):
        for j in (0, nu - 1):
            a, b = i * nu + j, (i + 1) * nu + j
            faces.append((a, b, b + n * nu, a + n * nu))
    out.append((new_obj("ear" + side, verts, faces), EAR, "Ear." + side))
    # hair fringe hanging from the lower rim and across the opening
    for i in range(24):
        t = rng.uniform(0.10, 0.74)
        w = np.interp(t, [0, 0.3, 0.52, 0.74], [0.03, 0.049, 0.056, 0.045])
        s = -1 if i % 4 else 0.55
        p = root + axis * (L * t) + wide * (s * w * 0.80 - 0.030 * t * t) + front * 0.012
        d = (axis * rng.uniform(0.4, 0.9) - wide * s * rng.uniform(0.1, 0.8) + front * 0.35).normalized()
        ln = rng.uniform(0.035, 0.06)
        out.append((strip_lock("earhair", [p, p + d * ln * 0.55, p + d * ln - wide * 0.008], wide.lerp(axis, 0.3).normalized(), rng.uniform(0.0025, 0.005)), TUFT, "Ear." + side))
    return out


def build_extras(body):
    """Returns ([(object, part id, bone name or None)], eye centres)."""
    out, eyes = [], {}
    bvh = BVHTree.FromObject(body, bpy.context.evaluated_depsgraph_get())
    for sx, side in ((1, "L"), (-1, "R")):
        out += build_ear(sx, side)
        o0 = head_pt(0, EYE_T, EYE_H)
        p, n = surface_hit(bvh, (0.5 * sx, o0.y, o0.z), (-sx, 0, 0))
        look = Vector((0.90 * sx, -0.42, 0.10)).normalized()
        c = Vector((p.x - 0.0100 * sx, o0.y, o0.z))
        eyes[side] = c
        fwd = (HEAD_D - look * HEAD_D.dot(look)).normalized()
        up = look.cross(fwd).normalized()
        if up.dot(HEAD_U) < 0:
            up = -up
        paint.EYES.append((np.array(c), np.array(look), np.array(fwd), np.array(up)))
        ball = ellipsoid("eye" + side, c, (EYE_R,) * 3, look.to_track_quat("Z", "Y").to_matrix().to_4x4(), seg=16)
        bm = bmesh.new()
        bm.from_mesh(ball.data)
        bmesh.ops.delete(bm, geom=[v for v in bm.verts if (v.co - c).dot(look) < -0.004], context="VERTS")
        bm.to_mesh(ball.data)
        bm.free()
        out.append((ball, EYE, "Head"))

        def shell(name, e0, e1, r0, r1, bone, half):
            """Patch of a sphere round the eye; elevation e (deg) from the look axis, e0 = free rim."""
            nu, rows = 11, 5
            v, f = [], []
            for i in range(rows):
                k = i / (rows - 1)
                for a in np.linspace(-1, 1, nu):
                    el = math.radians((e0 + (e1 - e0) * k) if i else e0)
                    az = math.radians(half * a)
                    rim = math.cos(a * math.pi / 2) ** 0.8  # almond-shaped opening
                    if i == 0:
                        el *= max(rim, 0.02)
                    r = r0 + (r1 - r0) * k + (0.0012 if i == 1 else 0)
                    # along the lid: great circle around `up`; then tilt up by the elevation
                    d = (look * math.cos(az) + fwd * math.sin(az)) * math.cos(el) + up * math.sin(el)
                    v.append(c + d.normalized() * r)
            for i in range(rows - 1):
                for j in range(nu - 1):
                    a = i * nu + j
                    f.append((a, a + 1, a + nu + 1, a + nu))
            o = new_obj(name, v, f)
            # make sure it faces outwards
            me = o.data
            if sum((p.center - c).dot(p.normal) for p in me.polygons) < 0:
                me.flip_normals()
            out.append((o, LID, bone))
            return v[:nu]

        rim = shell("lidu" + side, 30, 100, EYE_R * 1.045, EYE_R * 1.30, "Lid." + side, 84)
        shell("lidl" + side, -30, -100, EYE_R * 1.045, EYE_R * 1.28, "Head", 84)
        for i in range(1, 10):  # lashes
            q = rim[i]
            d = ((q - c).normalized() + up * 0.10 + fwd * (i - 5) * 0.09).normalized()
            out.append((strip_lock("lash", [q - d * 0.002, q + d * 0.010 - up * 0.002, q + d * 0.019 + up * 0.002], fwd, 0.0042), LASH, "Lid." + side))
        # horns
        path = [(0.062, -0.040, 0.045, 0.027), (0.112, -0.050, 0.066, 0.026), (0.165, -0.050, 0.110, 0.022), (0.205, -0.015, 0.155, 0.012), (0.212, 0.030, 0.190, 0.002)]
        pts = [(*head_pt(x * sx, t, h), r) for x, t, h, r in path]
        out.append((tube("horn" + side, pts, 10, 3), HORN, "Head"))
    # poll tuft
    for i in range(70):
        x = rng.uniform(-0.066, 0.066)
        t0 = rng.uniform(-0.045, 0.02)
        p = head_pt(x, t0, 0.076 - 0.35 * abs(x) - 0.25 * abs(t0))
        ln = rng.uniform(0.045, 0.085)
        dx = x * 0.35 + rng.uniform(-0.01, 0.01)
        q1 = head_pt(x + dx * 0.4, t0 + ln * 0.55, 0.082 - 0.35 * abs(x))
        q2 = head_pt(x + dx, t0 + ln, 0.068 - 0.35 * abs(x))
        side = (Vector((1, 0, 0)) + HEAD_U * rng.uniform(-0.5, 0.5)).normalized()
        out.append((strip_lock("tuft", [p, q1, q2], side, rng.uniform(0.003, 0.006), (0.5, 1, 0.1)), TUFT, "Head"))
    # cloven hooves and dewclaws
    for x, y, bone in ((0.195, -0.338, "FF"), (-0.195, -0.338, "FF"), (0.18, 1.078, "FFB"), (-0.18, 1.078, "FFB")):
        b = bone + (".L" if x > 0 else ".R")
        for s in (-1, 1):
            rings = []
            for z, rx, ry, dy in ((0.0, 0.031, 0.066, -0.022), (0.010, 0.032, 0.066, -0.021), (0.045, 0.029, 0.054, -0.006), (0.088, 0.025, 0.043, 0.006)):
                ring = []
                for a in np.linspace(0, 2 * math.pi, 12, endpoint=False):
                    cx, cy = math.cos(a) * rx, math.sin(a) * ry
                    if cx * s < 0:
                        cx *= 0.42  # flat inner wall of the claw
                    if cy < 0:
                        cx *= 1 - 0.45 * (cy / ry) ** 2  # pointed toe
                    ring.append((x + s * 0.0235 + cx, y + dy + cy, z))
                rings.append(np.array(ring))
            out.append((loft("hoof", rings), HOOF, b))
            out.append((ellipsoid("dewclaw", (x + s * 0.024, y + 0.076, 0.108), (0.012, 0.012, 0.018), rot("X", 25), seg=7), HOOF, "IK" + ("Front" if bone == "FF" else "Back") + "Leg" + b[-2:]))
    out.append(
        (
            tube(
                "tail",
                [
                    (0, 1.14, 1.345, 0.040),
                    (0, 1.265, 1.345, 0.040),
                    (0, 1.332, 1.265, 0.033),
                    (0, 1.345, 1.05, 0.023),
                    (0, 1.337, 0.80, 0.017),
                    (0, 1.335, 0.66, 0.013),
                ],
                10,
                4,
            ),
            TAIL,
            None,
        )
    )
    for i in range(20):  # switch: tapering hair locks
        a, r = rng.uniform(0, 6.283), rng.uniform(0.1, 1) ** 0.5
        dx, dy = math.cos(a) * r * 0.034, math.sin(a) * r * 0.030
        z0, z2 = rng.uniform(0.66, 0.80), rng.uniform(0.27, 0.46)
        y0 = 1.337
        out.append((tube("lock", [(dx * 0.25, y0 + dy * 0.25, z0, 0.009), (dx * 0.9, y0 + dy * 0.9, (z0 + z2) / 2, 0.014), (dx, y0 + dy, z2, 0.0015)], 5, 2), SWITCH, "Tail7"))
    return out, eyes


# ---------------------------------------------------------------- rig and skin
def add_bones(arm, eyes):
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="EDIT")
    inv = arm.matrix_world.inverted()
    eb = arm.data.edit_bones

    def add(name, p, tail):
        b = eb.new(name)
        b.head, b.tail = inv @ Vector(p), inv @ Vector(tail)
        b.parent = eb["Head"]

    for sx, s in ((1, "L"), (-1, "R")):
        r = head_pt(0.100 * sx, 0.012, 0.018)
        add("Ear." + s, r, r + Vector((0.1 * sx, 0.02, 0)))
        add("Lid." + s, eyes[s], eyes[s] + Vector((0.03 * sx, 0, 0)))
    j = head_pt(0, 0.06, -0.06)
    add("Jaw", j, j + HEAD_D * 0.1)
    bpy.ops.object.mode_set(mode="OBJECT")


def limb_weights(P, names):
    """Clean weights by joint height for the lower limbs. Returns (weights, blend 0..1)."""
    W = np.zeros((len(P), len(names)))
    k = np.zeros(len(P))
    z, y, x = P[:, 2], P[:, 1], P[:, 0]
    for front in (True, False):
        for s, sx in (("L", 1), ("R", -1)):
            m = (x * sx > 0.10) & ((y < 0.0) if front else (y > 0.88 + 0.35 * np.clip(z - 0.5, 0, 1)))
            if front:
                m &= y > -0.7
            f = "Front" if front else "Back"
            chain = [(f + "UpperLeg." + s, None), (f + "LowerLeg." + s, 0.415 if front else 0.462), ("IK" + f + "Leg." + s, 0.150), (("FF." if front else "FFB.") + s, 0.082)]
            half = [0, 0.050, 0.028, 0.014]
            w = [np.ones(len(P))]
            for (_, zj), h in list(zip(chain, half))[1:]:
                t = smooth(zj + h, zj - h, z)
                w.append(w[-1] * t)
                w[-2] = w[-2] * (1 - t)
            for (n, _), v in zip(chain, w):
                W[m, names.index(n)] = v[m]
            hi = 0.72 if front else 0.66
            k[m] = smooth(hi, hi - 0.14, z[m])
    return W, k


def transfer(obj, src_data, bone, names):
    V, T, W, bvh, srcn = src_data
    me = obj.data
    P = coords(me)
    out = np.zeros((len(P), len(names)))
    col = [names.index(n) for n in srcn]
    if bone:
        out[:, names.index(bone)] = 1
    elif obj.name.startswith("tail"):
        z = [1.40, 1.37, 1.30, 1.19, 1.09, 0.98, 0.81]  # Tail1..Tail7 joints
        f = np.interp(-P[:, 2], [-v for v in z], range(7))
        lo = f.astype(int)
        hi = np.minimum(lo + 1, 6)
        for i in range(len(P)):
            out[i, names.index(f"Tail{lo[i]+1}")] += 1 - (f[i] - lo[i])
            out[i, names.index(f"Tail{hi[i]+1}")] += f[i] - lo[i]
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
            out[i, col] = bc @ W[list(T[fi])] / max(bc.sum(), 1e-6)
        out[:, tail] = 0  # the rump must not swing with the tail
        for n in ("IKFrontLeg", "IKBackLeg", "FF", "FFB"):  # only from the analytic weights
            for s in (".L", ".R"):
                out[:, names.index(n + s)] = 0
        ud = smooth(1.35, 0.9, ell(P, (0, 0.78, 0.60), (0.21, 0.28, 0.20)))
        out *= 1 - ud[:, None]
        out[:, names.index("Back")] += ud
        e = np.array([ed.vertices for ed in me.edges])
        deg = np.bincount(e.ravel(), minlength=len(P))[:, None]
        for _ in range(10):  # smooth creases at joints
            acc = np.zeros_like(out)
            np.add.at(acc, e[:, 0], out[e[:, 1]])
            np.add.at(acc, e[:, 1], out[e[:, 0]])
            out = 0.5 * out + 0.5 * acc / np.maximum(deg, 1)
        lw, k = limb_weights(P, names)
        out = out * (1 - k[:, None]) + lw * k[:, None]
        # head: rigid skull, the jaw takes everything below the mouth line
        H = head_coords(P)
        hd = smooth(-0.90, -1.02, P[:, 1])
        out *= 1 - hd[:, None]
        out[:, names.index("Head")] += hd
        below = paint.mouth_h(H[:, 1]) - H[:, 2]
        jw = smooth(-0.004, 0.010, below) * smooth(0.08, 0.30, H[:, 1]) * hd
        out *= 1 - jw[:, None]
        out[:, names.index("Jaw")] += jw
        for i in np.nonzero(out.sum(1) < 1e-4)[0]:
            out[i, names.index("Back")] = 1
    order = np.argsort(out, axis=1)[:, :-4]
    np.put_along_axis(out, order, 0, 1)
    out /= np.maximum(out.sum(1, keepdims=True), 1e-9)
    groups = [obj.vertex_groups.new(name=n) for n in names]
    for i, j in zip(*np.nonzero(out > 0.002)):
        groups[j].add([int(i)], float(out[i, j]), "REPLACE")


def unwrap(mesh):
    """Smart UVs with extra texels on the head and far more on the eyes."""
    me = mesh.data
    bpy.context.view_layer.objects.active = mesh
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.0)
    bpy.ops.object.mode_set(mode="OBJECT")
    part = np.array([d.value for d in me.attributes["part"].data])
    uv = me.uv_layers.active.data
    a = np.zeros(len(uv) * 2, np.float32)
    uv.foreach_get("uv", a)
    a = a.reshape(-1, 2)
    # scale whole islands: union-find over faces that share a uv edge would be exact; parts and the
    # head box are separate islands closely enough, so scale per connected uv component
    parent = list(range(len(me.polygons)))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    seen = {}
    for p in me.polygons:
        for li in p.loop_indices:
            k = (me.loops[li].vertex_index, round(float(a[li, 0]), 5), round(float(a[li, 1]), 5))
            if k in seen:
                parent[find(p.index)] = find(seen[k])
            else:
                seen[k] = p.index
    comp = {}
    for p in me.polygons:
        comp.setdefault(find(p.index), []).append(p)
    for ps in comp.values():
        vi = [v for p in ps for v in p.vertices]
        pt = part[vi[0]]
        y = np.mean([me.vertices[v].co.y for v in vi])
        s = 4.5 if pt == EYE else 2.2 if pt == LID else 1.5 if y < -0.93 else 1.0
        if s != 1:
            for p in ps:
                for li in p.loop_indices:
                    a[li] *= s
    uv.foreach_set("uv", a.ravel())
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.pack_islands(rotate=True, scale=True, margin=0.0025, shape_method="CONCAVE")
    bpy.ops.object.mode_set(mode="OBJECT")


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=SRC)
    scene = bpy.context.scene
    arm = next(o for o in scene.objects if o.type == "ARMATURE")
    src = next(o for o in scene.objects if o.type == "MESH" and o.find_armature() is arm)
    for o in [o for o in scene.objects if o.type == "MESH" and o is not src]:
        o.hide_set(True)
    arm.data.pose_position = "REST"
    bpy.context.view_layer.update()
    sw = source_weights(src)

    body = build_body()
    extras, eyes = build_extras(body)
    add_bones(arm, eyes)
    names = [b.name for b in arm.data.bones]
    items = [(body, BODY, None)] + extras
    for o, part, bone in items:
        a = o.data.attributes.new("part", "INT", "POINT")
        a.data.foreach_set("value", np.full(len(o.data.vertices), part, np.int32))
    occlusion([i[0] for i in items])
    for o, part, bone in items:
        transfer(o, sw, bone, names)
    bpy.data.objects.remove(src)
    count = {}
    for o, part, _ in items:
        count[part] = count.get(part, 0) + tris(o.data)
    print("COW parts", count)
    mesh = join([i[0] for i in items])
    mesh.name = mesh.data.name = "Cow"
    for p in mesh.data.polygons:
        p.use_smooth = True
    unwrap(mesh)
    if not os.environ.get("COW_NOPAINT"):
        paint.run(mesh)
    mat = bpy.data.materials.new("cow_hide")
    mesh.data.materials.clear()
    mesh.data.materials.append(mat)

    # horns and the tuft between them become their own mesh, so polled cows can hide them
    px = np.abs(coords(mesh.data)[:, 0])
    part = np.array([d.value for d in mesh.data.attributes["part"].data])
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.context.tool_settings.mesh_select_mode = (False, False, True)
    bpy.ops.mesh.select_all(action="DESELECT")
    bpy.ops.object.mode_set(mode="OBJECT")
    for p in mesh.data.polygons:
        v = p.vertices[0]
        p.select = bool(part[v] == HORN or (part[v] == TUFT and px[v] < 0.095))
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.separate(type="SELECTED")
    bpy.ops.object.mode_set(mode="OBJECT")
    horns = next(o for o in scene.objects if o.type == "MESH" and o is not mesh and o.name.startswith("Cow"))
    horns.name = horns.data.name = "CowHorns"

    for o in (mesh, horns):
        for n in ("part", "ao"):
            o.data.attributes.remove(o.data.attributes[n])
        mw = o.matrix_world.copy()
        o.data.transform(arm.matrix_world.inverted() @ mw)
        o.parent = arm
        o.matrix_parent_inverse = Matrix()
        o.matrix_basis = Matrix()
        o.modifiers.new("Armature", "ARMATURE").object = arm
    arm.data.pose_position = "POSE"

    bpy.ops.object.select_all(action="DESELECT")
    for o in (mesh, horns):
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
        export_image_format="NONE",
        export_cameras=False,
        export_lights=False,
    )
    print("COW tris", tris(mesh.data), "+ horns", tris(horns.data), "bytes", os.path.getsize(DST))


main()
