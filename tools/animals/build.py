"""Sheep, pig and dog: modelled, rigged and painted from the tables in species.py.

COW_RES=1024 blender -b --factory-startup --python tools/animals/build.py -- sheep

Primitives -> voxel remesh -> sculpted dents -> decimate, skin weights by distance to the bones,
fur or wool as shells (copies of the skin pushed outwards; second UV = height 0..1, length in m).
Writes public/assets/models/<name>.glb and public/assets/textures/<name>/{skin,nor,arm,coat,fur}.jpg.
All own work, no outside sources.
"""

import os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path += [HERE, os.path.join(HERE, "..", "cows")]
sys.dont_write_bytecode = True
import common
from common import *
from species import ALL

NAME = sys.argv[-1]
S = ALL[NAME]
OUT = os.environ.get("ANIMAL_OUT", os.path.join(ROOT, "public/assets"))
TEX = os.path.join(OUT, "textures", NAME)
DST = os.path.join(OUT, "models", NAME + ".glb")
os.makedirs(os.path.dirname(DST), exist_ok=True)
common.HEAD_O = S["head_o"]
common.HEAD_D = S["head_d"].normalized()
common.HEAD_U = Vector((0, common.HEAD_D.z, -common.HEAD_D.y))
D, U = common.HEAD_D, common.HEAD_U
HEAD_M = Matrix((Vector((-1, 0, 0)), D, U)).transposed().to_4x4()
EYES = []
ET, EH, ER = S["eye"]
J = {k: Vector(v) for k, v in S["joints"].items()}


def mouth_h(t):
    a = np.array(S["mouth"])
    return np.interp(t, a[:, 0], a[:, 1])


def build_body():
    parts = [trunk("barrel", S["trunk"], ex=0.9, ridge=0.15, pear=0.06), trunk("neck", S["neck"], ex=0.95, ridge=0.1)]
    rings = []
    for t, hw, hi, lo in spline(S["head"], 5):
        s = np.sin(ANG)
        x = hw * sup(np.cos(ANG), 0.9)
        h = np.where(s > 0, hi * sup(s, 0.85), lo * s)
        x *= np.where(s < 0, 1 + (0.05 if NAME == "pig" else 0.32) * s, 1)
        rings.append([head_pt(float(a), t, float(b)) for a, b in zip(x, h)])
    parts.append(loft("head", rings))
    for sx in (-1, 1):
        for x, rows in (S["fleg"], S["bleg"]):
            parts.append(leg("leg", x * sx, rows))
    for (c, r), head in [(b, 0) for b in S["blobs"]] + [(b, 1) for b in S["head_blobs"]]:
        for sx in (-1, 1) if c[0] else (1,):
            p = (c[0] * sx, c[1], c[2])
            parts.append(ellipsoid("blob", head_pt(*p), r, HEAD_M, seg=14) if head else ellipsoid("blob", p, r, seg=14))
    o = join(parts)
    apply_mod(o, "REMESH", mode="VOXEL", voxel_size=S["voxel"])
    me = o.data
    P = coords(me)
    H = head_coords(P)
    top = J["FUp"].z
    fine = np.maximum(smooth(0.0, 0.05, H[:, 1]) * (P[:, 1] < J["Neck2"].y), smooth(top * 0.95, top * 0.7, P[:, 2]))
    e = np.array([ed.vertices for ed in me.edges])
    deg = np.maximum(np.bincount(e.ravel(), minlength=len(P)), 1)[:, None]

    def relax(P, w):
        acc = np.stack([np.bincount(e[:, 0], P[e[:, 1], k], len(P)) + np.bincount(e[:, 1], P[e[:, 0], k], len(P)) for k in range(3)], 1)
        return P + (acc / deg - P) * w[:, None]

    for i in range(40):
        w = 0.6 * (1 - fine) + fine * (0.5 if i < 7 else 0)
        P = relax(P, w)
        if i % 2:
            P = relax(P, -0.42 * w)

    def store():
        me.vertices.foreach_set("co", P.astype(np.float32).ravel())
        me.update()
        return np.array([v.normal for v in me.vertices])

    N = store()

    def hdent(c, r, depth, along=None):
        H = head_coords(P)
        w = np.clip(1 - np.linalg.norm((H - np.array(c)) / r, axis=1), 0, 1)
        d = N if along is None else np.where(P[:, :1] < 0, along * np.array((-1, 1, 1)), along)
        P[:] -= d * (w * w * (3 - 2 * w) * depth)[:, None]

    hdent((np.interp(ET, *np.array(S["head"])[:, :2].T), ET, EH), (ER * 1.9, ER * 1.7, ER * 1.25), ER * 0.55)
    c, r, depth = S["nostril"]
    hdent(c, np.array(r) * 1.35, depth * 1.5, np.array((0.3, *(D * 0.9 + U * 0.2)[1:])))
    m0 = S["mouth"][0][0]
    v = S["voxel"]
    H = head_coords(P)
    m = np.clip(1 - np.abs(H[:, 2] - mouth_h(H[:, 1])) / (v * 1.9), 0, 1) * smooth(m0, m0 + 0.03, H[:, 1]) * (P[:, 1] < J["Head"].y)
    P -= N * (m * m * (3 - 2 * m) * v * 1.4)[:, None]
    if NAME == "sheep":  # lumpy fleece
        wool = thickness(P, N, BODY) / 0.03
        P += N * ((0.020 + (fbm(P * 15, 2, 5) - 0.45) * 0.042) * np.clip(wool, 0, 1))[:, None]
    if NAME == "pig":  # rolls of skin behind the jowl
        q = np.clip(1 - ell(P, (0.10, J["Neck1"].y, 0.46), (0.14, 0.12, 0.2)), 0, 1)
        P += N * (np.sin((P[:, 1] + 0.3 * P[:, 2]) * 2 * math.pi / 0.062) * 0.0045 * q)[:, None]
    store()
    H = head_coords(P)
    keep = 0.85 * smooth(0.0, 0.03, H[:, 1]) * (P[:, 1] < J["Head"].y + 0.03)
    keep = np.maximum(keep, 0.45 * smooth(top * 0.95, top * 0.75, P[:, 2]))
    g = o.vertex_groups.new(name="dec")
    q = np.round((1 - keep) * 20) / 20
    for val in np.unique(q):
        g.add([int(i) for i in np.nonzero(q == val)[0]], float(val), "REPLACE")
    apply_mod(o, "DECIMATE", ratio=S["tris"] / tris(me), vertex_group="dec", vertex_group_factor=1.5)
    o.vertex_groups.clear()
    if S["layers"]:  # the woolly part is stacked into shells, so it must be coarse
        me = o.data
        P, N = coords(me), np.array([v.normal for v in me.vertices])
        long = thickness(P, N, BODY) > 0.008
        n = sum(1 for p in me.polygons if any(long[v] for v in p.vertices))
        g = o.vertex_groups.new(name="wool")
        g.add([int(i) for i in np.nonzero(long)[0]], 1.0, "REPLACE")
        g.add([int(i) for i in np.nonzero(~long)[0]], 0.0, "REPLACE")
        apply_mod(o, "DECIMATE", ratio=1 - (n - S["wool_tris"]) / len(me.polygons), vertex_group="wool", vertex_group_factor=1000)
        o.vertex_groups.clear()
    return o


def thickness(P, N, part):
    """Length of the wool or fur (m)."""
    if not S["layers"] or part in (EYE, LID, HOOF, EAR):
        return np.zeros(len(P))
    H = head_coords(P)
    z, y, ax = P[:, 2], P[:, 1], np.abs(P[:, 0])
    face = smooth(J["Head"].y - 0.03, J["Head"].y + 0.03, y)  # 0 on the face
    if NAME == "sheep":
        if part == TAIL:
            return np.full(len(P), 0.018)
        cap = smooth(0.035, 0.0, H[:, 1]) * smooth(-0.05, 0.02, H[:, 2]) * 0.024
        th = 0.030 * smooth(0.33, 0.42, z + 0.10 * (1 - smooth(0.07, 0.10, ax))) * face
        th *= 0.75 + 0.25 * smooth(J["Head"].y, J["Neck1"].y, y)
        return np.maximum(th, cap * (1 - face))
    if part == TAIL:
        s = smooth(0.30, 0.40, y) * smooth(0.60, 0.50, y)
        return 0.016 + 0.056 * s * (0.55 + 0.45 * smooth(0.3, -0.6, N[:, 2]))
    th = 0.026 + 0.008 * smooth(0.0, 0.8, N[:, 2])
    th = np.maximum(th, 0.056 * np.clip(1.35 - ell(P, (0, -0.24, 0.47), (0.12, 0.14, 0.18)), 0, 1) ** 0.7)  # ruff
    th = np.maximum(th, 0.036 * smooth(0.36, 0.30, z) * smooth(0.25, 0.27, z))  # belly
    th = np.maximum(th, 0.048 * smooth(0.25, 0.32, y) * smooth(0.22, 0.32, z))  # breeches
    th *= smooth(0.20, 0.31, z)
    th = np.maximum(th, 0.026 * smooth(0.10, 0.17, z) * smooth(0.2, 0.8, N[:, 1]) * (y < 0) * (z < 0.33))  # feathers
    cheek = 0.018 * smooth(0.080, 0.03, H[:, 1]) * smooth(0.02, -0.01, H[:, 2])
    return th * face + cheek * (1 - face)


def build_ear(sx, side):
    E = S["ear"]
    root = head_pt(E["root"][0] * sx, *E["root"][1:])
    axis = Vector((E["axis"][0] * sx, *E["axis"][1:])).normalized()
    front = Vector((E["front"][0] * sx, *E["front"][1:]))
    front = (front - axis * front.dot(axis)).normalized()
    wide = axis.cross(front).normalized()
    if wide.z < 0:
        wide = -wide
    L, W, k = E["L"], E["w"], E["arc"]
    rows = spline([(0, 0.55, 250 * k), (0.15, 0.68, 215 * k), (0.35, 0.92, 170 * k), (0.55, 1.0, 130 * k), (0.77, 0.78, 105 * k), (0.93, 0.36, 90 * k), (1.0, 0.05, 80 * k)], 1 if NAME == "sheep" else 2)
    if NAME == "dog":
        w3 = np.interp(rows[:, 0], [0, 0.15, 0.35, 0.55, 0.77, 0.93, 1.0], [0.80, 0.98, 1.0, 0.84, 0.54, 0.24, 0.03])
        rows[:, 1] = w3
    nu, verts, faces = 7, [], []
    fold = E.get("fold")
    for thick in (0, 1):
        for t, w, arc in rows:
            w *= W
            arc = math.radians(arc)
            R = w / max(math.sin(min(arc, math.pi) / 2), 0.3)
            c = root + axis * (L * t) + front * (E["droop"] * t * t)
            if E["droop"]:
                c += Vector((0, 0, -1)) * (E["droop"] * 0.75 * t * t * t)
            if fold:  # the tip tips over forwards
                b = max(0, t - 0.25)
                c = root + axis * (L * (t - 0.55 * b * b)) + (front * 0.62 - Vector((0, 0, 0.42))) * (L * fold * 1.9 * b * b)
            for u in np.linspace(-1, 1, nu):
                a = u * arc / 2
                r = R - thick * 0.10 * W * (1 - 0.85 * abs(u) ** 3) * (1 - 0.5 * t)
                verts.append(c + wide * (math.sin(a) * r) + front * ((R - math.cos(a) * r) * 0.85 - R * 0.35))
    n = len(rows)
    for q in range(2):
        for i in range(n - 1):
            for j in range(nu - 1):
                a = q * n * nu + i * nu + j
                f = (a, a + 1, a + nu + 1, a + nu)
                faces.append(f if q else f[::-1])
    for i in range(n - 1):
        for j in (0, nu - 1):
            a, b = i * nu + j, (i + 1) * nu + j
            faces.append((a, b, b + n * nu, a + n * nu))
    return new_obj("ear" + side, verts, faces)


def build_extras(body):
    out, eyes = [], {}
    bvh = BVHTree.FromObject(body, bpy.context.evaluated_depsgraph_get())
    for sx, side in ((1, "L"), (-1, "R")):
        out.append((build_ear(sx, side), EAR, "Ear" + side))
        look = Vector((S["look"][0] * sx, *S["look"][1:])).normalized()
        o0 = head_pt(np.interp(ET, *np.array(S["head"])[:, :2].T) * 0.9 * sx, ET, EH)
        p, _ = surface_hit(bvh, o0 + look * 0.2, -look)
        c = p - look * (ER * 0.36)
        eyes[side] = c
        fwd = (D - look * D.dot(look)).normalized()
        up = look.cross(fwd).normalized()
        if up.dot(U) < 0:
            up = -up
        EYES.append((np.array(c), np.array(look), np.array(fwd), np.array(up)))
        ball = ellipsoid("eye" + side, c, (ER,) * 3, look.to_track_quat("Z", "Y").to_matrix().to_4x4(), seg=10)
        bm = bmesh.new()
        bm.from_mesh(ball.data)
        bmesh.ops.delete(bm, geom=[v for v in bm.verts if (v.co - c).dot(look) < -ER * 0.2], context="VERTS")
        bm.to_mesh(ball.data)
        bm.free()
        out.append((ball, EYE, "Head"))
        for name, e0, e1, bone in (("lidu", 22 if NAME == "dog" else 32, 100, "Lid" + side), ("lidl", -32, -100, "Head")):
            nu, nr, v, f = 9, 4, [], []
            for i in range(nr):
                k = i / (nr - 1)
                for a in np.linspace(-1, 1, nu):
                    el, az = math.radians(e0 + (e1 - e0) * k), math.radians(84 * a)
                    if i == 0:
                        el *= max(math.cos(a * math.pi / 2) ** 0.8, 0.02)
                    r = ER * (1.05 + 0.24 * k + (0.05 if i == 1 else 0))
                    d = (look * math.cos(az) + fwd * math.sin(az)) * math.cos(el) + up * math.sin(el)
                    v.append(c + d.normalized() * r)
            for i in range(nr - 1):
                for j in range(nu - 1):
                    a = i * nu + j
                    f.append((a, a + 1, a + nu + 1, a + nu))
            o = new_obj(name, v, f)
            if sum((p.center - c).dot(p.normal) for p in o.data.polygons) < 0:
                o.data.flip_normals()
            out.append((o, LID, bone))
    H = S["hoof"]
    if H:
        for (x, y), bone in ((H["f"], "FPas"), (H["b"], "BPas")):
            for sx, side in ((1, "L"), (-1, "R")):
                for s in (-1, 1):
                    rings = []
                    h, r, ry = H["h"], H["r"], H["ry"]
                    for z, rx, k, dy in ((0, 1, 1, -0.3), (0.12, 1.03, 1, -0.29), (0.55, 0.92, 0.82, -0.08), (1, 0.78, 0.62, 0.10)):
                        ring = []
                        for a in np.linspace(0, 2 * math.pi, 8, endpoint=False):
                            cx, cy = math.cos(a) * r * rx, math.sin(a) * ry * k
                            if cx * s < 0:
                                cx *= 0.45
                            if cy < 0:
                                cx *= 1 - 0.4 * (cy / (ry * k)) ** 2
                            ring.append((x * sx + s * H["gap"] + cx, y + dy * ry + cy, z * h))
                        rings.append(np.array(ring))
                    out.append((loft("hoof", rings), HOOF, bone + side))
                    out.append((ellipsoid("dew", (x * sx + s * H["gap"], y + ry * 1.25, h * 1.35), (r * 0.5, r * 0.5, r * 0.8), seg=5), HOOF, bone + side))
    if S["tail"]:
        out.append((tube("tail", S["tail"], 8, 2), TAIL, None))
    else:  # curly
        pts = [(0, 0.555, 0.565, 0.017), (0, 0.585, 0.560, 0.012)]
        for i in range(9):
            a = i / 8 * 2 * math.pi * 1.35
            pts.append((0.030 * math.sin(a), 0.592 + 0.0055 * i, 0.532 + 0.030 * math.cos(a), 0.0095 - 0.0008 * i))
        out.append((tube("tail", pts, 7, 2), TAIL, None))
    return out, eyes


# ---------------------------------------------------------------- rig
def skeleton(eyes):
    tail = np.array(S["tail"] or [(0, 0.555, 0.565, 0), (0, 0.59, 0.56, 0), (0, 0.61, 0.53, 0), (0, 0.63, 0.53, 0)])[:, :3]
    f = np.linspace(0, len(tail) - 1, 5)
    tp = [Vector([np.interp(k, range(len(tail)), tail[:, i]) for i in range(3)]) for k in f]
    B = {}  # name: (head, tail, parent)
    muzzle = head_pt(0, S["head"][-1][0], -0.01)
    B["Root"] = (Vector((0, 0, 0)), Vector((0, 0, 0.1)), None)
    B["Spine"] = (J["Spine"], J["Chest"], "Root")
    B["Hips"] = (J["Hips"], J["Hips"] + Vector((0, 0.12, 0)), "Spine")
    B["Chest"] = (J["Chest"], J["Neck1"], "Spine")
    B["Neck1"] = (J["Neck1"], J["Neck2"], "Chest")
    B["Neck2"] = (J["Neck2"], J["Head"], "Neck1")
    B["Head"] = (J["Head"], muzzle, "Neck2")
    B["Muzzle"] = (muzzle, muzzle + D * 0.02, "Head")
    j = head_pt(0, 0.03, -0.02)
    B["Jaw"] = (j, j + D * 0.08, "Head")
    for i in range(4):
        B[f"Tail{i+1}"] = (tp[i], tp[i + 1], f"Tail{i}" if i else "Hips")
    for sx, s in ((1, "L"), (-1, "R")):
        r = head_pt(S["ear"]["root"][0] * sx, *S["ear"]["root"][1:])
        B["Ear" + s] = (r, r + Vector((0.05 * sx, 0, 0.01)), "Head")
        B["Lid" + s] = (eyes[s], eyes[s] + Vector((0.02 * sx, 0, 0)), "Head")
        m = lambda n: Vector((J[n].x * sx, J[n].y, J[n].z))
        B["FUp" + s] = (m("FUp"), m("FLow"), "Chest")
        B["FLow" + s] = (m("FLow"), m("FPas"), "FUp" + s)
        B["FPas" + s] = (m("FPas"), m("FPas") + Vector((0, -0.02, -0.03)), "Root")
        B["BUp" + s] = (m("BUp"), m("BLow"), "Hips")
        B["BLow" + s] = (m("BLow"), m("BCan"), "BUp" + s)
        B["BCan" + s] = (m("BCan"), m("BPas"), "BLow" + s)
        B["BPas" + s] = (m("BPas"), m("BPas") + Vector((0, -0.02, -0.03)), "Root")
    data = bpy.data.armatures.new("rig")
    arm = bpy.data.objects.new(NAME, data)
    bpy.context.scene.collection.objects.link(arm)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="EDIT")
    for n, (a, b, p) in B.items():
        e = data.edit_bones.new(n)
        e.head, e.tail = a, b
        if p:
            e.parent = data.edit_bones[p]
    bpy.ops.object.mode_set(mode="OBJECT")
    return arm, B


def seg_dist(P, a, b):
    a, b = np.array(a), np.array(b)
    d = b - a
    t = np.clip((P - a) @ d / (d @ d), 0, 1)
    return np.linalg.norm(P - a - t[:, None] * d, axis=1)


def weigh(o, part, bone, B):
    names = list(B)
    P = coords(o.data)
    W = np.zeros((len(P), len(names)))
    ix = names.index
    if bone:
        W[:, ix(bone)] = 1
    elif part == TAIL:
        d = np.stack([seg_dist(P, *B[f"Tail{i}"][:2]) for i in range(1, 5)], 1) + 0.004
        W[:, [ix(f"Tail{i}") for i in range(1, 5)]] = d**-4.0
    else:
        for n in ("Spine", "Hips", "Chest", "Neck1", "Neck2", "Head", "FUpL", "FUpR", "BUpL", "BUpR", "BLowL", "BLowR"):
            r = S["radius"][n if n in S["radius"] else n[:-1]]
            W[:, ix(n)] = (seg_dist(P, *B[n][:2]) / r + 0.08) ** -5.0
            if n[-1] in "LR" and n[0] in "FB":
                W[:, ix(n)] *= smooth(-0.01, 0.03, P[:, 0] * (1 if n[-1] == "L" else -1))
                W[:, ix(n)] *= smooth(r * 1.9, r * 1.1, seg_dist(P, *B[n][:2]))
        W /= W.sum(1, keepdims=True)
        e = np.array([ed.vertices for ed in o.data.edges])
        deg = np.bincount(e.ravel(), minlength=len(P))[:, None]
        for _ in range(6):
            acc = np.zeros_like(W)
            np.add.at(acc, e[:, 0], W[e[:, 1]])
            np.add.at(acc, e[:, 1], W[e[:, 0]])
            W = 0.5 * W + 0.5 * acc / np.maximum(deg, 1)
        # lower legs by joint height
        z, y, x = P[:, 2], P[:, 1], P[:, 0]
        mid = (J["FUp"].y + J["BUp"].y) / 2
        for f, ch in (("F", ("FUp", "FLow", "FPas")), ("B", ("BLow", "BCan", "BPas"))):
            top = J[ch[0]].z
            for s, sx in (("L", 1), ("R", -1)):
                m = (x * sx > J[ch[0]].x * 0.35) & ((y < mid) if f == "F" else (y > mid)) & (y > J["Head"].y + 0.05)
                z1, z2 = J[ch[1]].z, J[ch[2]].z
                a = smooth(z1 + top * 0.10, z1 - top * 0.10, z)
                b = smooth(z2 + top * 0.07, z2 - top * 0.05, z)
                # only the leg itself, not the belly hanging beside it
                pts = [B[c + s][0] for c in ch] + [B[ch[2] + s][1]]
                rr = S["radius"][ch[0]]
                away = np.min([seg_dist(P, p, q) for p, q in zip(pts, pts[1:])], 0)
                m = m * smooth(rr * 1.75, rr * 1.15, away)
                L = np.zeros_like(W)
                L[:, ix(ch[0] + s)] = 1 - a
                L[:, ix(ch[1] + s)] = a * (1 - b)
                L[:, ix(ch[2] + s)] = a * b
                hi = (top + z1) / 2 + (top - z1) * 0.22
                k = (smooth(hi, hi - (top - z1) * 0.35, z) * m)[:, None]
                W = W * (1 - k) + L * k
        H = head_coords(P)
        chin = max(r[3] for r in S["head"])
        hd = smooth(-0.02, 0.03, H[:, 1]) * smooth(J["Neck2"].y, J["Neck2"].y - 0.03, y) * smooth(-chin * 1.45, -chin * 1.15, H[:, 2])
        W = W * (1 - hd[:, None])
        W[:, ix("Head")] += hd
        # no single vertex may run off with a leg or the head
        soft = (z > J["FLow"].z * 1.25) & ~((H[:, 1] > 0.045) & (y < J["Head"].y))
        for _ in range(4):
            acc = np.zeros_like(W)
            np.add.at(acc, e[:, 0], W[e[:, 1]])
            np.add.at(acc, e[:, 1], W[e[:, 0]])
            W[soft] = (0.5 * W + 0.5 * acc / np.maximum(deg, 1))[soft]
        lo = mouth_h(H[:, 1]) - H[:, 2]
        jw = smooth(-0.002, 0.006, lo) * smooth(0.04, S["mouth"][0][0] + 0.02, H[:, 1]) * hd
        W *= 1 - jw[:, None]
        W[:, ix("Jaw")] += jw
    np.put_along_axis(W, np.argsort(W, axis=1)[:, :-4], 0, 1)
    W /= np.maximum(W.sum(1, keepdims=True), 1e-9)
    gs = [o.vertex_groups.new(name=n) for n in names]
    for i, j in zip(*np.nonzero(W > 0.002)):
        gs[j].add([int(i)], float(W[i, j]), "REPLACE")


def unwrap(mesh):
    me = mesh.data
    bpy.context.view_layer.objects.active = mesh
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.0)
    bpy.ops.object.mode_set(mode="OBJECT")
    part = np.array([d.value for d in me.attributes["part"].data])
    uv = me.uv_layers[0].data
    a = np.zeros(len(uv) * 2, np.float32)
    uv.foreach_get("uv", a)
    a = a.reshape(-1, 2)
    parent = list(range(len(me.polygons)))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    seen, comp = {}, {}
    for p in me.polygons:
        for li in p.loop_indices:
            k = (me.loops[li].vertex_index, round(float(a[li, 0]), 5), round(float(a[li, 1]), 5))
            if k in seen:
                parent[find(p.index)] = find(seen[k])
            else:
                seen[k] = p.index
    for p in me.polygons:
        comp.setdefault(find(p.index), []).append(p)
    for ps in comp.values():
        vi = [v for p in ps for v in p.vertices]
        pt = part[vi[0]]
        c = np.mean([me.vertices[v].co[:] for v in vi], 0)
        s = 4.0 if pt == EYE else 2.2 if pt == LID else 1.7 if c[1] < J["Head"].y - 0.01 else 1.0
        for p in ps:
            for li in p.loop_indices:
                a[li] *= s
    uv.foreach_set("uv", a.ravel())
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.pack_islands(rotate=True, scale=True, margin=0.003, shape_method="CONCAVE")
    bpy.ops.object.mode_set(mode="OBJECT")


def add_shells(mesh):
    """Stack copies of the woolly faces; uv2.x = height in the coat 0..1, uv2.y = 10 x its length."""
    me = mesh.data
    bm = bmesh.new()
    bm.from_mesh(me)
    th = bm.verts.layers.float["th"]
    uv2 = bm.loops.layers.uv.new("shell")
    for f in bm.faces:
        for lp in f.loops:
            lp[uv2].uv = (0, lp.vert[th] * 10)
    bm.normal_update()
    base = [f for f in bm.faces if max(v[th] for v in f.verts) > 0.008]
    normal = {v: v.normal.copy() for f in base for v in f.verts}
    n = S["layers"]
    for i in range(1, n + 1):
        k = i / n
        geo = bmesh.ops.duplicate(bm, geom=base)
        vm = {a: b for a, b in geo["vert_map"].items() if isinstance(a, bmesh.types.BMVert) and a in normal}
        for a, b in vm.items():
            nr = normal[a]
            ln = a[th] * k
            comb = Vector((0, 0.02, -0.15))
            if NAME == "dog":
                comb = Vector((0, 0.8, -0.6)) if a.co.y > 0.33 and a[th] > 0.012 else Vector((0, 0.55, -0.75))
            comb = comb - nr * comb.dot(nr)
            b.co = a.co + nr * (ln * (0.72 if NAME == "dog" else 1)) + comb * (ln * k * (1.0 if NAME == "dog" else 0.4))
        for f in (g for g in geo["geom"] if isinstance(g, bmesh.types.BMFace)):
            for lp in f.loops:
                lp[uv2].uv = (k, lp[uv2].uv[1])
    bm.to_mesh(me)
    bm.free()


import skin as paint


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    body = build_body()
    extras, eyes = build_extras(body)
    arm, B = skeleton(eyes)
    items = [(body, BODY, None)] + extras
    for o, part, bone in items:
        n = len(o.data.vertices)
        o.data.attributes.new("part", "INT", "POINT").data.foreach_set("value", np.full(n, part, np.int32))
        N = np.array([v.normal for v in o.data.vertices])
        o.data.attributes.new("th", "FLOAT", "POINT").data.foreach_set("value", thickness(coords(o.data), N, part).astype(np.float32))
        o.data.shade_smooth()
    occlusion([i[0] for i in items])
    for o, part, bone in items:
        weigh(o, part, bone, B)
    mesh = join([i[0] for i in items])
    mesh.name = mesh.data.name = NAME + "_body"
    unwrap(mesh)
    print("COW base tris", tris(mesh.data))
    if not os.environ.get("COW_NOPAINT"):
        paint.run(mesh, NAME, S, TEX, EYES, mouth_h)
    mesh.data.materials.append(bpy.data.materials.new(NAME))
    if S["layers"]:
        add_shells(mesh)
    for n in ("part", "ao", "th"):
        mesh.data.attributes.remove(mesh.data.attributes[n])
    mesh.parent = arm
    mesh.modifiers.new("Armature", "ARMATURE").object = arm
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.export_scene.gltf(filepath=DST, export_format="GLB", use_selection=True, export_animations=False, export_skins=True, export_image_format="NONE")
    print("COW", NAME, "tris", tris(mesh.data), "bytes", os.path.getsize(DST))


main()
