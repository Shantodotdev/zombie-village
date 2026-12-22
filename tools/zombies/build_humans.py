"""
Realistic zombies from the MPFB (MakeHuman) base mesh, dressed, decimated, UV-packed and rigged.

  blender -b --python tools/zombies/build_humans.py -- <char|all> <workdir>

Stage 1 (this file): geometry + rig -> <workdir>/<char>.blend and <char>_maps.npz (position / AO / mask maps).
Stage 2: paint_humans.py turns the maps into textures (plain numpy).
Stage 3: animate_humans.py retargets the CC0 Universal Animation Library clips and exports the GLB.
"""
import bpy, bmesh, sys, os, math, glob
import numpy as np
from mathutils import Vector, noise
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree
from mathutils.geometry import convex_hull_2d

argv = sys.argv[sys.argv.index("--") + 1:]
WHICH, WORK = argv[0], argv[1]
RES = int(argv[2]) if len(argv) > 2 else 2048
os.makedirs(WORK, exist_ok=True)

bpy.ops.preferences.addon_enable(module="bl_ext.user_default.mpfb")
from bl_ext.user_default.mpfb.services.humanservice import HumanService
from bl_ext.user_default.mpfb.services.targetservice import TargetService
from bl_ext.user_default.mpfb.services.locationservice import LocationService

TARGETS = LocationService.get_mpfb_data("targets")

GAUNT = {  # starved and slack: shared by everyone, on top of it each person has their own bones (CHARS targets)
    "eyes/l-eye-push1-in": 0.9, "eyes/r-eye-push1-in": 0.9,
    "eyes/l-eye-bag-incr": 0.6, "eyes/r-eye-bag-incr": 0.45,
    "cheek/l-cheek-volume-decr": 1.15, "cheek/r-cheek-volume-decr": 1.0,
    "cheek/l-cheek-inner-decr": 0.6, "cheek/r-cheek-inner-decr": 0.7,
    "cheek/l-cheek-bones-incr": 0.6, "cheek/r-cheek-bones-incr": 0.5,
    "head/head-fat-decr": 0.8, "head/head-age-incr": 0.6,
    "forehead/forehead-temple-decr": 0.8,
    "expression/units/caucasian/nose-compression": 0.3,
}
X = "expression/units/caucasian/"

CHARS = {
    # sleeve = fraction of the arm covered (0 none .. 2 = to the wrist); legs likewise for the trousers
    "farmer": dict(gender=1.0, age=0.72, muscle=0.45, weight=0.42, height=0.55, prop=0.5,
                   race=dict(asian=0, caucasian=1, african=0),
                   targets={X + "mouth-open": 0.55, X + "mouth-retraction": 0.3, X + "eyebrows-left-down": 0.7, X + "eyebrows-right-down": 0.4,
                            "nose/nose-hump-incr": 0.8, "nose/nose-scale-vert-incr": 0.25, "nose/nose-point-down": 0.35, "nose/nose-volume-decr": 0.3,
                            "head/head-rectangular": 0.6, "chin/chin-height-incr": 0.4, "chin/chin-width-incr": 0.4,
                            "ears/l-ear-scale-incr": 0.7, "ears/r-ear-scale-incr": 0.6, "ears/l-ear-wing-incr": 0.5,
                            "mouth/mouth-upperlip-volume-decr": 0.8, "mouth/mouth-lowerlip-volume-decr": 0.6},
                   sleeve=1.75, shirt=True, tuck=True, legs=1.72, boots=True, belt=True, straps=True, collar=True, seed=3,
                   hair="balding", beard="full"),
    "woman": dict(gender=0.0, age=0.58, muscle=0.35, weight=0.33, height=0.52, prop=0.5,
                  race=dict(asian=0.2, caucasian=0.8, african=0),
                  targets={X + "mouth-open": 0.8, X + "mouth-depression": 0.4, X + "eyebrows-left-inner-up": 0.7, X + "eyebrows-right-inner-up": 0.6,
                           "nose/nose-scale-horiz-decr": 0.4, "nose/nose-curve-concave": 0.3, "head/head-oval": 0.7, "chin/chin-triangle": 0.6,
                           "chin/chin-width-decr": 0.5, "eyes/l-eye-scale-incr": 0.4, "eyes/r-eye-scale-incr": 0.4, "mouth/mouth-scale-horiz-decr": 0.2},
                  sleeve=1.1, shirt=True, tuck=True, legs=1.25, skirt=True, boots=True, belt=False, straps=False, collar=False, seed=11,
                  hair="long", beard=None),
    "heavy": dict(gender=1.0, age=0.66, muscle=0.5, weight=0.88, height=0.6, prop=0.4,
                  race=dict(asian=0, caucasian=0.7, african=0.3),
                  targets={X + "mouth-open": 0.35, X + "mouth-depression-retraction": 0.5, X + "eyebrows-left-down": 0.9, X + "eyebrows-right-down": 0.9,
                           "cheek/l-cheek-volume-decr": 0.5, "cheek/r-cheek-volume-decr": 0.35, "head/head-fat-decr": 0.15, "head/head-round": 0.6,
                           "head/head-square": 0.4, "neck/neck-double-incr": 0.9, "chin/chin-jaw-drop-incr": 0.7, "chin/chin-width-incr": 0.7,
                           "nose/nose-volume-incr": 0.7, "nose/nose-scale-horiz-incr": 0.7, "nose/nose-flaring-incr": 0.5, "nose/nose-point-up": 0.3,
                           "cheek/l-cheek-trans-down": 0.6, "cheek/r-cheek-trans-down": 0.6},
                  sleeve=0.85, shirt=True, tuck=False, legs=1.72, boots=True, belt=False, straps=False, collar=True, seed=23,
                  hair="short", beard="moustache"),
    "lean": dict(gender=1.0, age=0.5, muscle=0.62, weight=0.2, height=0.5, prop=0.6,
                 race=dict(asian=0.3, caucasian=0.7, african=0),
                 targets={X + "mouth-open": 1.0, X + "mouth-retraction": 0.6, X + "eyebrows-left-up": 0.3, X + "eyebrows-right-down": 0.9,
                          X + "eye-right-closure": 0.45, X + "nose-left-elevation": 0.7, "torso/torso-scale-depth-decr": 0.3,
                          "head/head-invertedtriangular": 0.7, "nose/nose-scale-horiz-decr": 0.3, "nose/nose-hump-incr": 0.4, "nose/nose-base-up": 0.4,
                          "chin/chin-prominent-incr": 0.5, "chin/chin-cleft-incr": 0.6, "cheek/l-cheek-bones-incr": 1.0, "cheek/r-cheek-bones-incr": 0.9},
                 sleeve=0, shirt=False, legs=1.3, boots=False, belt=True, straps=False, collar=False, seed=37,
                 hair="shaggy", beard=None),
}
STRIP = 0.125   # bottom of the cloth atlas: 16 columns of hair strands (painted by paint_humans.py)


def wipe():
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o)


def group_mask(ob, name):
    g = ob.vertex_groups.get(name)
    out = np.zeros(len(ob.data.vertices), bool)
    if g:
        for v in ob.data.vertices:
            for e in v.groups:
                if e.group == g.index and e.weight > 0.3:
                    out[v.index] = True
    return out


def co(ob):
    a = np.empty(len(ob.data.vertices) * 3, np.float64)
    ob.data.vertices.foreach_get("co", a)
    return a.reshape(-1, 3)


def set_attr(ob, name, vals):
    at = ob.data.attributes.get(name) or ob.data.attributes.new(name, "FLOAT", "POINT")
    at.data.foreach_set("value", np.asarray(vals, np.float32))


def keep_verts(ob, mask):
    bm = bmesh.new(); bm.from_mesh(ob.data); bm.verts.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[bm.verts[i] for i in np.nonzero(~mask)[0]], context="VERTS")
    bm.to_mesh(ob.data); bm.free()


def duplicate(ob, name):
    c = ob.copy(); c.data = ob.data.copy(); c.name = name
    bpy.context.collection.objects.link(c)
    return c


def select_only(*obs):
    bpy.ops.object.select_all(action="DESELECT")
    for o in obs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = obs[0]


def fbm(p, f, seed, oct=3):
    v, a = 0.0, 0.5
    q = Vector(p) * f + Vector((seed * 7.13, seed * 3.7, seed * 1.9))
    for _ in range(oct):
        v += a * noise.noise(q); q *= 2.03; a *= 0.5
    return v


def garment(body, name, facesel, offset, smooth, wrinkle, seed, tear, drape=0.0, zdrape=9.0):
    """Lift a region of the body into a separate, smoothed, ragged-edged garment."""
    g = duplicate(body, name)
    keep_verts(g, facesel)
    bm = bmesh.new(); bm.from_mesh(g.data)
    border = {v for e in bm.edges if e.is_boundary for v in e.verts}
    # melt anatomy (navel, muscles, toes) before inflating
    free = [v for v in bm.verts if v not in border]
    for _ in range(smooth):
        bmesh.ops.smooth_vert(bm, verts=free, factor=0.5, use_axis_x=True, use_axis_y=True, use_axis_z=True)
    bm.normal_update()
    nrm = {v: v.normal.copy() for v in bm.verts}
    base = {v: v.co.copy() for v in bm.verts}
    for v in bm.verts:
        p = base[v]
        w = fbm((p.x * 1.0, p.y * 1.0, p.z * 2.2), 9.0, seed) * wrinkle
        w += fbm((p.x * 2, p.y * 2, p.z * 0.9), 22.0, seed + 5, 2) * wrinkle * 0.5
        v.co = p + nrm[v] * (offset + w)
    # distance (m) to the nearest open edge: paint_humans.py frays the hems with an alpha mask
    dist = {v: 0.0 for v in border}; front = list(border)
    while front:
        nxt = []
        for v in front:
            for e in v.link_edges:
                o = e.other_vert(v); d = dist[v] + e.calc_length()
                if d < 0.2 and d < dist.get(o, 9): dist[o] = d; nxt.append(o)
        front = nxt
    for v in bm.verts:  # cloth hangs a little away from the body towards the hem
        v.co += nrm[v] * drape * max(0.0, 1 - dist.get(v, 0.2) / 0.2) * (1 if v.co.z < zdrape else 0)
    bm.verts.index_update(); hem = [min(dist.get(v, 0.2), 0.2) / 0.2 for v in bm.verts]
    bm.to_mesh(g.data); bm.free()
    set_attr(g, "hem", hem if tear > 0 else np.ones(len(g.data.vertices)))
    return g


def store_normals(ob):
    """Remember the smooth full-resolution normals: they survive decimation as attributes and become custom normals."""
    n = np.empty(len(ob.data.vertices) * 3); ob.data.vertices.foreach_get("normal", n); n = n.reshape(-1, 3)
    for i, a in enumerate(("onx", "ony", "onz")): set_attr(ob, a, n[:, i])


def decimate(ob, tris):
    n = sum(len(p.vertices) - 2 for p in ob.data.polygons)
    if n <= tris: return
    m = ob.modifiers.new("dec", "DECIMATE"); m.ratio = tris / n; m.use_collapse_triangulate = True
    with bpy.context.temp_override(object=ob, active_object=ob, selected_objects=[ob]):
        while ob.modifiers[0].name != "dec":
            bpy.ops.object.modifier_move_up(modifier="dec")
        bpy.ops.object.modifier_apply(modifier="dec")


# ------------------------------------------------------------------ parts made from scratch: boots, skirt, collar, belt, braces, hair
class Kit:
    """Everything the made-from-scratch parts need to know about the undecimated body."""

    def __init__(self, body, rig, P, isbody, dom, H):
        self.P, self.dom, self.H, self.rig, self.body = P, dom, H, rig, body
        self.uvname = body.data.uv_layers.active.name
        self.bones = [b.name for b in rig.data.bones]; ix = {n: i for i, n in enumerate(self.bones)}
        gi = {g.index: ix[g.name] for g in body.vertex_groups if g.name in ix}
        self.W = np.zeros((len(P), len(self.bones)), np.float32)
        for v in body.data.vertices:
            for e in v.groups:
                if e.group in gi: self.W[v.index, gi[e.group]] = e.weight
        self.W /= np.maximum(self.W.sum(1, keepdims=True), 1e-6)
        polys = [tuple(p.vertices) for p in body.data.polygons]
        self.polys = [p for p in polys if isbody[list(p)].all()]
        self.edges = np.array([e.vertices[:] for e in body.data.edges]); self.edges = self.edges[isbody[self.edges].all(1)]
        n = np.empty(len(P) * 3); body.data.vertices.foreach_get("normal", n); self.nrm = n.reshape(-1, 3)
        self.bvh = BVHTree.FromPolygons([Vector(p) for p in P], self.polys)

    def weights(self, V, cand, k=8):
        idx = np.nonzero(cand)[0]; kd = KDTree(len(idx))
        for i in idx: kd.insert(self.P[i], int(i))
        kd.balance(); out = np.zeros((len(V), len(self.bones)), np.float32)
        for j, v in enumerate(V):
            for _, i, d in kd.find_n(v, k): out[j] += self.W[i] / (d + 0.004) ** 2
        return out / out.sum(1, keepdims=True)

    def section(self, z, sel, off, n, start, P=None, edges=None):
        """Horizontal cut of the selected body part: rounded convex outline, `off` metres larger, n points counted from `start` direction."""
        P = self.P if P is None else P; E = self.edges if edges is None else edges
        E = E[sel[E].all(1)] if sel is not None else E
        a, b = P[E[:, 0]], P[E[:, 1]]
        m = (a[:, 2] - z) * (b[:, 2] - z) < 0
        a, b = a[m], b[m]; t = ((z - a[:, 2]) / (b[:, 2] - a[:, 2]))[:, None]
        q = (a + (b - a) * t)[:, :2]
        ang = np.linspace(0, 2 * np.pi, 16, endpoint=False); c = np.stack([np.cos(ang), np.sin(ang)], 1) * off
        q = (q[:, None] + c[None]).reshape(-1, 2)
        h = q[convex_hull_2d([Vector(x) for x in q])]
        area = np.sum(h[:, 0] * np.roll(h[:, 1], -1) - np.roll(h[:, 0], -1) * h[:, 1])
        if area < 0: h = h[::-1]
        ctr = (h.max(0) + h.min(0)) / 2; d = np.asarray(start, float); d /= np.linalg.norm(d)
        # start where the ray from the centre leaves the outline
        nxt = np.roll(h, -1, 0); s0, best = 0.0, None; acc = 0.0
        for p0, p1 in zip(h, nxt):
            e = p1 - p0; L = np.linalg.norm(e); den = d[0] * e[1] - d[1] * e[0]
            if abs(den) > 1e-12:
                w = p0 - ctr; r = (w[0] * e[1] - w[1] * e[0]) / den; u = (w[0] * d[1] - w[1] * d[0]) / den
                if r > 0 and -1e-6 <= u <= 1 + 1e-6: best = acc + u * L
            acc += L
        cum = np.concatenate([[0], np.cumsum(np.linalg.norm(nxt - h, axis=1))]); hh = np.vstack([h, h[:1]])
        s = (best + np.arange(n) / n * acc) % acc
        xy = np.stack([np.interp(s, cum, hh[:, 0]), np.interp(s, cum, hh[:, 1])], 1)
        return np.column_stack([xy, np.full(n, z)])

    def loft(self, name, rings, cand, garment_id, hem=None, closed=True, W=None, flat_rows=()):
        """Quad grid through the rings (rows of n points); the seam column is doubled so that it can be unwrapped."""
        R = np.array(rings, float); m, n = R.shape[:2]
        ext = np.concatenate([R[:, -1:], R, R[:, :1]], 1) if closed else np.concatenate([2 * R[:, :1] - R[:, 1:2], R, 2 * R[:, -1:] - R[:, -2:-1]], 1)
        du = ext[:, 2:] - ext[:, :-2]
        dv = np.empty_like(R); dv[1:-1] = R[2:] - R[:-2]; dv[0] = R[1] - R[0]; dv[-1] = R[-1] - R[-2]
        N = np.cross(du, dv); N /= np.maximum(np.linalg.norm(N, axis=2, keepdims=True), 1e-9)
        if closed: R = np.concatenate([R, R[:, :1]], 1); N = np.concatenate([N, N[:, :1]], 1); n += 1
        V = R.reshape(-1, 3); idx = np.arange(m * n).reshape(m, n)
        F = np.stack([idx[:-1, :-1], idx[:-1, 1:], idx[1:, 1:], idx[1:, :-1]], -1).reshape(-1, 4)
        us = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(R, axis=1), axis=2).mean(0))])
        vs = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(R, axis=0), axis=2).max(1))])
        UV = np.stack(np.meshgrid(us, vs), -1).reshape(-1, 2)
        if hem is not None: hem = np.repeat(np.asarray(hem)[:, None], n, 1).ravel()
        return self.make(name, V, F, UV, N.reshape(-1, 3), self.weights(V, cand) if W is None else W(V), garment_id, hem)

    def make(self, name, V, F, UV, N, W, garment_id, hem=None):
        me = bpy.data.meshes.new(name); me.from_pydata([tuple(v) for v in V], [], [tuple(int(i) for i in f) for f in F]); me.update()
        ob = bpy.data.objects.new(name, me); bpy.context.collection.objects.link(ob)
        uv = me.uv_layers.new(name=self.uvname)
        li = np.empty(len(me.loops), int); me.loops.foreach_get("vertex_index", li)
        uv.data.foreach_set("uv", np.asarray(UV, np.float32)[li].ravel())
        for j, b in enumerate(self.bones):
            nz = np.nonzero(W[:, j] > 0.01)[0]
            if len(nz):
                g = ob.vertex_groups.new(name=b)
                for i in nz: g.add([int(i)], float(W[i, j]), "REPLACE")
        for i, a in enumerate(("onx", "ony", "onz")): set_attr(ob, a, N[:, i])
        set_attr(ob, "garment", np.full(len(V), garment_id)); set_attr(ob, "hem", np.ones(len(V)) if hem is None else hem)
        ob.parent = self.rig; md = ob.modifiers.new("Armature", "ARMATURE"); md.object = self.rig
        for p in me.polygons: p.use_smooth = True
        return ob


def smooth01(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)


def boot(K, s, seed):
    H = K.H; sel = np.array([d in (f"calf_{s}", f"foot_{s}", f"ball_{s}", f"thigh_{s}") for d in K.dom])
    f = (H[f"ball_{s}"] - H[f"foot_{s}"])[:2]; f /= np.linalg.norm(f); c = H[f"foot_{s}"][:2]
    P = K.P.copy(); along = (P[:, :2] - c) @ f
    toe = smooth01(0.05, 0.13, along)
    P[:, 2] += toe * 0.020 * np.clip(P[:, 2] / 0.02, 0, 1)            # room above the toes
    ank = H[f"foot_{s}"][2]; top = ank + 0.175; g0 = K.P[sel, 2].min()
    n = 20; rings = []
    def ring(z, off, zz=None):
        r = K.section(z, sel, off, n, -f, P); r[:, 2] = z if zz is None else zz; return r
    sole = ring(g0 + 0.010, 0.0115, g0 - 0.003); fw = (sole[:, :2] - c) @ f; t = (fw - fw.min()) / (fw.max() - fw.min())
    arch = np.exp(-((t - 0.40) / 0.085) ** 2)
    sole[:, 2] += 0.013 * arch + 0.010 * smooth01(0.86, 1.0, t)        # gap in front of the heel block, toe spring
    ctr = np.repeat(sole.mean(0)[None], n, 0)
    welt = ring(g0 + 0.012, 0.0125, g0 + 0.021); welt2 = ring(g0 + 0.014, 0.0095, g0 + 0.0235)
    rings += [sole * 0.5 + ctr * 0.5, sole, welt, welt2, ring(g0 + 0.016, 0.0055, g0 + 0.0245)]
    lev = [(0.036, .0065), (0.048, .007), (0.060, .008), (0.076, .0095), (0.096, .011), (0.120, .0125)]
    for z, o in lev: rings.append(ring(g0 + z, o))
    for k in (0.36, 0.58, 0.80, 1.0):
        z = g0 + 0.12 + (top - g0 - 0.12) * k; r = ring(z, 0.0125 + 0.0085 * k)
        ctrr = r.mean(0)
        for i in range(n):                                            # slouched leather
            q = r[i]; r[i, :2] += (q - ctrr)[:2] * 0.10 * fbm((q[0], q[1], z * 2.5), 26, seed, 2) * (1 if k < 1 else 0.4)
        rings.append(r)
    lip = rings[-1].copy(); lc = lip.mean(0); lip[:, 2] += 0.004; inner = lip.copy(); inner[:, :2] = lc[:2] + (lip - lc)[:, :2] * 0.93
    deep = inner.copy(); deep[:, 2] -= 0.05
    rings += [lip, inner, deep]
    return K.loft(f"boot_{s}", rings, sel & (K.P[:, 2] < top + 0.03), 3)


def skirt(K, waist, seed):
    H = K.H; sel = np.array([d.startswith(("thigh", "calf", "pelvis", "spine_01", "Root")) for d in K.dom])
    knee = H["calf_l"][2]; low = knee - 0.17; top = waist + 0.02; m, n = 12, 44; rings, hem = [], []
    for j in range(m):
        k = j / (m - 1); z = low + (top - low) * k; r = K.section(z, sel, 0.016 + 0.040 * (1 - k) ** 1.5, n, (0, 1))
        c = r.mean(0); a = np.arange(n) / n * 2 * np.pi
        amp = (1 - k) ** 0.8 * 0.052
        fold = np.sin(a * 11 + 1.6 * np.sin(a * 3 + seed)) * 0.6 + 0.4 * np.sin(a * 7 + seed)
        r[:, :2] = c[:2] + (r - c)[:, :2] * (1 + amp * fold[:, None])
        r[:, 2] += (0.020 * np.sin(a * 3 + 1) + 0.012 * np.sin(a * 7)) * (1 - k) ** 2
        rings.append(r); hem.append(min(0.2, z - low) / 0.2)

    def W(V):
        w = np.zeros((len(V), len(K.bones)), np.float32); ix = K.bones.index
        hip = H["thigh_l"][2]; th = smooth01(hip + 0.03, hip - 0.20, V[:, 2]); ca = smooth01(knee + 0.10, knee - 0.16, V[:, 2]) * 0.55
        side = smooth01(-0.11, 0.11, V[:, 0] * (1 if H["thigh_l"][0] > 0 else -1))
        w[:, ix("pelvis")] = 1 - th
        for s, q in (("l", side), ("r", 1 - side)): w[:, ix(f"thigh_{s}")] = th * q * (1 - ca); w[:, ix(f"calf_{s}")] = th * q * ca
        return w
    return K.loft("skirt", rings, None, 7, hem, W=W)


def belt(K, parts, waist):
    """Runs round whatever is worn at the waist."""
    pts, ed, o = [K.P], [K.edges[np.array([d.startswith(("pelvis", "spine", "thigh")) for d in K.dom])[K.edges].all(1)]], len(K.P)
    for g in parts:
        q = co(g); e = np.array([x.vertices[:] for x in g.data.edges]); keep = np.abs(q[:, 0]) < 0.30; e = e[keep[e].all(1)]
        nrms = np.empty(len(q) * 3); g.data.vertices.foreach_get("normal", nrms)
        pts.append(q); ed.append(e + o); o += len(q)
    P = np.vstack(pts); E = np.vstack(ed); n = 30; rings = []
    tilt = lambda r: r + np.column_stack([np.zeros((n, 2)), 0.10 * (r[:, 1] - r[:, 1].mean())])
    for z, off in ((waist - 0.030, 0.001), (waist - 0.030, 0.0055), (waist + 0.007, 0.0055), (waist + 0.007, 0.001)):
        rings.append(tilt(K.section(z, None, off, n, (0, 1), P, E)))
    rings.insert(2, rings[1] + (0, 0, 0.0005)); rings.insert(3, rings[3] - (0, 0, 0.0005))
    ob = K.loft("belt", rings, np.array([d in ("pelvis", "spine_01") for d in K.dom]), 5)
    f = min(rings[1], key=lambda p: p[1] + abs(p[0]) * 0.5); w, h, y = 0.027, 0.024, f[1] - 0.0045; zc = waist - 0.012 + 0.10 * (f[1] - rings[1][:, 1].mean())
    g = np.array([[[-w, y + .006, zc - h], [w, y + .006, zc - h]], [[-w, y, zc - h], [w, y, zc - h]], [[-w, y, zc + h], [w, y, zc + h]], [[-w, y + .006, zc + h], [w, y + .006, zc + h]]])
    return [ob, K.loft("buckle", g, np.array([d in ("pelvis", "spine_01") for d in K.dom]), 8, closed=False)]


def bvh_of(obs):
    V, F = [], []
    for g in obs:
        o = len(V); V += [v.co.copy() for v in g.data.vertices]; F += [tuple(i + o for i in p.vertices) for p in g.data.polygons]
    return BVHTree.FromPolygons(V, F)


def straps(K, shirt, waist):
    bvh = bvh_of([shirt]); out = []; cand = np.array([d.startswith(("spine", "clavicle", "pelvis")) for d in K.dom])
    yc = K.H["spine_02"][1]; zc = waist + 0.20
    for sg in (1, -1):
        rows = []
        for i in range(31):
            t = i / 30; a = math.radians(-54 + 288 * t); x = sg * (0.085 + 0.012 * math.sin(math.pi * min(1, t * 1.6)) - 0.075 * smooth01(0.62, 1.0, t))
            row = []
            for dx in (-0.017, 0.017):
                d = Vector((0, -math.cos(a), math.sin(a))); o = Vector((x + dx, yc, zc)) + d * 0.75
                hit = bvh.ray_cast(o, -d)
                loc = hit[0] if hit[0] else Vector((x + dx, yc, zc)) + d * 0.15
                row.append(np.array(loc + d * 0.008))
            m = (row[0] + row[1]) / 2; h = max(np.dot(r - m, np.array(d)) for r in row)
            rows.append([row[0] * 0.5 + m * 0.5 + (row[0] - m) * 0.5, row[1]])
        R = np.array(rows); R[1:-1] = (R[:-2] + 2 * R[1:-1] + R[2:]) / 4
        for q in R.reshape(-1, 3):      # smoothing may have sunk it into the shirt
            loc, nn, _, _ = bvh.find_nearest(Vector(q)); d = (Vector(q) - loc).dot(nn)
            if d < 0.009: q += np.array(nn) * (0.009 - d)
        out.append(K.loft(f"strap{sg}", R, cand, 6, closed=False))
    return out


def collar(K, shirt, seed):
    H = K.H; ax = H["neck_01"]; bvh2 = bvh_of([shirt]); n = 27
    cand = np.array([d.startswith(("spine_03", "clavicle", "neck")) for d in K.dom])
    rows = [[] for _ in range(6)]
    for i in range(n):
        th = math.radians(20 + 320 * i / (n - 1)); d = Vector((math.sin(th), -math.cos(th), 0)); fr = max(0.0, math.cos(th))
        def cast(dz, tree=K.bvh):
            y = ax[1]
            for _ in range(3):
                z = ax[2] - 0.012 + 0.10 * (y - ax[1]) + 0.035 * (1 - fr) - 0.012 + dz
                hit = tree.ray_cast(Vector((ax[0], ax[1] + 0.005, z)), d, 0.3)
                if hit[0] is None: return None, z
                y = hit[0].y
            return hit[0], z
        base, _ = cast(0.0); up, _ = cast(0.030); fall, z = cast(-0.022 - 0.022 * fr); f2 = cast(-0.022 - 0.022 * fr, bvh2)[0]
        r = lambda p: (p - Vector((ax[0], ax[1] + 0.005, p.z))).length if p else 0.06
        rb, ru = r(base), r(up); rf = max(r(fall), r(f2) if f2 else 0, ru + 0.012)
        lift = 0.004 * math.sin(i * 1.7 + seed)
        P0 = Vector((ax[0], ax[1] + 0.005, 0))
        zb = (base.z if base else ax[2]); zu = (up.z if up else ax[2] + 0.03)
        for row, (rad, zz) in zip(rows, ((rb + .004, zb - 0.012), (max(ru, rb) + .011, zu - 0.004), (max(ru, rb) + .013, zu + lift), (max(ru, rb) + .018, zu - 0.001 + lift),
                                         ((ru + rf) / 2 + .016, (zu + z) / 2 + 0.004), (rf + .011 + 0.004 * fr, z + lift))):
            row.append(np.array(P0 + d * rad + Vector((0, 0, zz))))
    return K.loft("collar", np.array(rows)[::-1], cand, 4, closed=False)


def teeth(K, mouth):
    """Two arcs of teeth just inside the lips; their ragged outline is cut out by the alpha mask."""
    def depth(x, z):
        hit = K.bvh.ray_cast(Vector((x, mouth[1] - 0.3, z)), Vector((0, 1, 0)), 1.0)[0]; return hit.y if hit else 9.0
    zs = np.arange(mouth[2] - 0.045, mouth[2] + 0.030, 0.0005); dep = np.array([depth(0.0, z) for z in zs]); front = np.min(dep)
    open_ = dep > np.median(dep[np.abs(zs - mouth[2]) > 0.02]) + 0.010
    zz = zs[open_ & (np.abs(zs - mouth[2]) < 0.03)]
    lo, hi = (zz.min(), zz.max()) if len(zz) else (mouth[2] - 0.004, mouth[2] + 0.004)
    h = max(hi - lo, 0.004); up = min(0.0062, h * 0.46); dn = min(0.0050, h * 0.36); out = []; W = lambda V: np.eye(len(K.bones), dtype=np.float32)[np.full(len(V), K.bones.index("head"))]
    xs = np.linspace(-0.0235, 0.0235, 13)
    for name, z0, z1, y0 in (("upper", hi + 0.006, hi - up, depth(0, hi + 0.003) + 0.0065), ("lower", lo - 0.005, lo + dn, depth(0, lo - 0.003) + 0.0075)):
        rows = [[(x, y0 + 21 * x * x + 0.0012 * k, z0 + (z1 - z0) * k) for x in xs] for k in (0.0, 0.5, 1.0)]
        out.append(K.loft("teeth_" + name, rows if name == "lower" else rows[::-1], None, 10, closed=False, W=W))
    print("MOUTH", round(h, 4), round(y0 - front, 4))
    return out, np.array([hi + 0.006, hi - up, lo - 0.005, lo + dn])


def hair(K, c, scalp, eyes, mouth, rng):
    """Alpha-tested strand cards combed over the skull. Rows of the atlas run root -> tip."""
    P, H = K.P, K.H; top = P[scalp].max(0); mid = P[scalp].mean(0); crown = np.array([0, mid[1] + 0.03, top[2]])
    V, F, UV, N, NW = [], [], [], [], []
    hb, nb, sb = (K.bones.index(b) for b in ("head", "neck_01", "spine_03"))
    tri = [p for p in K.polys if K.dom[p[0]] in ("head", "neck_01")]

    def roots(ok, count, gap):
        fs = [p for p in tri if ok(P[list(p)].mean(0), p)]
        ar = np.array([np.linalg.norm(np.cross(P[p[1]] - P[p[0]], P[p[2]] - P[p[0]])) for p in fs]); ar /= ar.sum()
        got = []; tries = 0
        while len(got) < count and tries < count * 60:
            tries += 1; p = fs[rng.choice(len(fs), p=ar)]; w = rng.dirichlet([1] * len(p)); q = (P[list(p)] * w[:, None]).sum(0)
            g = gap * (0.5 if tries > count * 30 else 1)
            if all(np.sum((q - o) ** 2) > g * g for o in got): got.append(q)
        return got

    def card(root, d0, L, w0, segs, clear, grav, cols, wob=0.25, tilt=0.35, wtip=0.7, tint=0):
        pos = Vector(root); d = Vector(d0).normalized(); col = int(rng.choice(cols)); step = L / (segs * 3); tl = rng.normal(0, tilt); base = len(V)
        loc, nn, _, _ = K.bvh.find_nearest(pos); pos = loc + nn * 0.001; sw = Vector(rng.normal(0, 1, 3)) * wob
        flip = rng.random() < 0.5
        for j in range(segs * 3 + 1):
            t = j / (segs * 3)
            if j:
                d = (d + Vector((0, 0, -1)) * grav * step * 22 + sw * step * 6).normalized()
                loc, nn, _, _ = K.bvh.find_nearest(pos)
                d = (d - nn * min(0, d.dot(nn)) * 0.9).normalized()
                pos = pos + d * step
                loc, nn, _, _ = K.bvh.find_nearest(pos)
                need = 0.0015 + clear * min(1, t * 1.8) + (0.026 if pos.z < H["neck_01"][2] + 0.03 else 0)
                sd = (pos - loc).dot(nn)
                if sd < need or (pos - loc).length > 0.10: pos = loc + nn * need if sd < need else pos
            if j % 3: continue
            side = d.cross(nn).normalized(); side = (side + nn * math.sin(tl) * 0.8).normalized()
            hw = w0 * 0.5 * (1 - (1 - wtip) * t) * (0.75 if j == 0 else 1); r = Vector(pos - Vector(mid)).normalized(); no = (nn * 0.6 + r * 0.6 + d * -0.1).normalized()
            for sg in (-1, 1):
                V.append(np.array(pos + side * sg * hw)); N.append(np.array((no + side * sg * 0.35).normalized()))
                u = (col + 0.5 + sg * (0.47 if not flip else -0.47)) / 16; UV.append((u, STRIP * (0.015 + 0.955 * t)))
                q = max(0.0, min(1.0, (H["head"][2] - 0.01 - pos.z) / 0.14)); w = np.zeros(len(K.bones), np.float32); w[hb] = 1 - q * 0.75; w[nb] = q * 0.45; w[sb] = q * 0.30; NW.append(w)
        for j in range(segs):
            a = base + j * 2; F.append((a, a + 1, a + 3, a + 2))

    def away(q, fwd=0.0, down=0.0):
        _, nn, _, _ = K.bvh.find_nearest(Vector(q)); d = Vector(q - crown); d.z *= 0.5; d = d + Vector((0, -fwd, -down)); d = d - nn * d.dot(nn); return d.normalized() if d.length > 1e-4 else Vector((0, -1, 0))

    onscalp = lambda q, p: scalp[list(p)].all()
    eyez = eyes["l"][2]; kind = c["hair"]
    if kind == "balding":      # horseshoe of grey hair and a few long wisps over the top
        low = lambda q, p: onscalp(q, p) and (q[2] < top[2] - 0.050 - 0.02 * rng.random()) and q[1] > mid[1] - 0.045
        for q in roots(low, 135, 0.009): card(q, away(q, 0, 0.12) + Vector(rng.normal(0, .25, 3)), rng.uniform(.035, .06), rng.uniform(.020, .030), 2, .007, .5, range(0, 8))
        for q in roots(lambda q, p: onscalp(q, p) and q[2] > top[2] - 0.05, 16, 0.016): card(q, away(q, .3) + Vector(rng.normal(0, .4, 3)), rng.uniform(.05, .09), .016, 3, .006, .5, range(12, 16))
    elif kind == "short":
        for q in roots(lambda q, p: onscalp(q, p) and not (q[1] < mid[1] - 0.055 and q[2] > top[2] - 0.035 and abs(q[0]) > 0.02 and rng.random() < 0.8), 265, 0.0085):
            card(q, away(q, .06) + Vector(rng.normal(0, .3, 3)), rng.uniform(.020, .034), rng.uniform(.020, .028), 2, .006, .15, range(0, 8), tilt=.5)
    elif kind == "shaggy":
        for q in roots(onscalp, 200, 0.0095):
            f = q[1] < mid[1] - 0.03
            card(q, away(q, .07 if f else 0, .02) + Vector(rng.normal(0, .35, 3)), rng.uniform(.06, .10) * (.75 if f else 1), rng.uniform(.018, .028), 3, .013, .42, range(4, 16), wob=.5, tilt=.6, wtip=.55)
    elif kind == "long":
        for q in roots(onscalp, 158, 0.0105):
            face = q[1] < mid[1] - 0.02; sd = 1 if q[0] > 0.012 else -1      # parted: falls to both sides of the face
            d = Vector((sd * (0.9 if face else 0.35), 0.25 if face else 0.5, -0.15)) if q[2] > eyez + 0.03 else away(q, 0, .3)
            short = face and rng.random() < .12
            card(q, d + Vector(rng.normal(0, .16, 3)), rng.uniform(.10, .16) if short else rng.uniform(.24, .36), rng.uniform(.022, .034), 5, rng.uniform(.006, .020), .75, range(8, 16), wob=.35, tilt=.35, wtip=.6)
    if c["beard"] == "full":
        jaw = lambda q, p: K.dom[p[0]] in ("head", "neck_01") and q[2] < mouth[2] + 0.018 - 0.0 and q[2] > mouth[2] - 0.062 and q[1] < eyes["l"][1] + 0.055 and np.hypot(q[0], (q[2] - mouth[2]) * 1.5) > 0.033 and not scalp[list(p)].any() and q[1] > -9
        outer = lambda q, p: jaw(q, p) and K.bvh.ray_cast(Vector(q) + (Vector(q) - Vector((0, mid[1], mouth[2]))).normalized() * 0.002, (Vector(q) - Vector((0, mid[1], mouth[2]))).normalized(), 0.05)[0] is None
        for q in roots(outer, 95, 0.008): card(q, Vector((q[0] * 2.5, -.25, -1)) + Vector(rng.normal(0, .25, 3)), rng.uniform(.028, .050), rng.uniform(.018, .026), 2, .008, .4, range(0, 12), tilt=.5)
    if c["beard"]:
        lipz = P[K.lips][:, 2].max(); must = lambda q, p: abs(q[0]) < 0.031 and lipz + 0.001 < q[2] < lipz + 0.011 and q[1] < mouth[1] + 0.012
        for q in roots(must, 40, 0.003): card(q, Vector((np.sign(q[0]) * (.5 + abs(q[0]) * 25), -.3, -.8)) + Vector(rng.normal(0, .15, 3)), rng.uniform(.011, .017), .010, 2, .003, .3, range(0, 8), tilt=.3)
    if not c["shirt"] or kind != "long": pass
    print("HAIR", kind, len(F) * 2, "tris")
    return K.make("hair", np.array(V), F, np.array(UV), np.array(N), np.array(NW), 9)


def cut_garment(body, K, key, sel, spec, seed, waist, tris, tuck):
    off, sm, wr, tear, drape = spec
    g = garment(body, "g_" + key, sel, off, sm, wr, seed, tear, drape, waist + 0.2 if key == "shirt" else 9.0)
    if key == "shirt" and tuck:      # pulled in under the waistband, bloused just above it
        for v in g.data.vertices:
            k = smooth01(waist + 0.07, waist - 0.005, v.co.z)
            if k > 0:
                loc, nn, _, _ = K.bvh.find_nearest(v.co)
                v.co = v.co.lerp(loc + nn * 0.006, float(k)) + nn * 0.014 * float(math.exp(-((v.co.z - waist - 0.055) / 0.025) ** 2))
        at = g.data.attributes["hem"].data
        for v in g.data.vertices:
            if v.co.z < waist + 0.10: at[v.index].value = 1.0
        g.data.update()
    if key == "trousers":            # waistband sits firmly, no fray there
        at = g.data.attributes["hem"].data
        for v in g.data.vertices:
            if v.co.z > waist - 0.14 or v.co.z < K.shaft + 0.035: at[v.index].value = 1.0
    if key == "shirt":               # the neckline is worn, not shredded
        at = g.data.attributes["hem"].data; nk = K.H["neck_01"]
        for v in g.data.vertices:
            if (v.co.xy - Vector(nk[:2])).length < 0.16 and v.co.z > nk[2] - 0.20: at[v.index].value = min(1.0, at[v.index].value * 0.8 + 0.45)
    store_normals(g)
    set_attr(g, "garment", np.full(len(g.data.vertices), {"shirt": 1, "trousers": 2}[key]))
    decimate(g, tris)
    return g


def apply_custom_normals(ob):
    n = np.stack([np.array([x.value for x in ob.data.attributes[a].data]) for a in ("onx", "ony", "onz")], 1)
    n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-6)
    ob.data.normals_split_custom_set_from_vertices([tuple(v) for v in n])


def tris_of(ob): return sum(len(p.vertices) - 2 for p in ob.data.polygons)


def build(name, c):
    wipe()
    macro = TargetService.get_default_macro_info_dict()
    macro.update(gender=c["gender"], age=c["age"], muscle=c["muscle"], weight=c["weight"], height=c["height"], proportions=c["prop"], race=c["race"])
    body = HumanService.create_human(macro_detail_dict=macro, scale=0.1, mask_helpers=False, feet_on_ground=True)
    tg = dict(GAUNT); tg.update(c["targets"])
    for t, w in tg.items():
        TargetService.load_target(body, os.path.join(TARGETS, t + ".target.gz"), weight=w)
    TargetService.bake_targets(body)
    rig = HumanService.add_builtin_rig(body, "game_engine")
    rig.name = "Armature"; body.name = "zombie_skin"
    for m in list(body.modifiers):
        if m.type != "ARMATURE": body.modifiers.remove(m)
    P = co(body)
    H = {b.name: np.array(b.head_local) for b in rig.data.bones}
    print("HEIGHT", name, P[:13380, 2].max())

    kinds = np.zeros(len(P), np.float32)                 # 0 skin 1 eye 2 upper teeth 3 tongue 4 lower teeth
    for g, k in (("helper-l-eye", 1), ("helper-r-eye", 1), ("helper-upper-teeth", 2), ("helper-lower-teeth", 4), ("helper-tongue", 3)):
        kinds[group_mask(body, g)] = k
    isbody = group_mask(body, "body")
    for g, a in (("scalp", "scalp"), ("lips", "lips"), ("fingernails", "nails"), ("toenails", "nails")):
        m = group_mask(body, g)
        old = np.zeros(len(P), np.float32)
        if body.data.attributes.get(a): body.data.attributes[a].data.foreach_get("value", old)
        set_attr(body, a, np.maximum(old, m))
    set_attr(body, "kind", kinds)
    store_normals(body)
    eyes = {}
    for s in "lr":
        q = P[group_mask(body, f"helper-{s}-eye")]
        eyes[s] = (q.max(0) + q.min(0)) / 2
        eyes[s + "r"] = (q[:, 0].max() - q[:, 0].min()) / 2
    lipm = group_mask(body, "lips"); lips = P[lipm]
    mouth = lips.mean(0)
    scalp = group_mask(body, "scalp") & isbody

    # dominant-bone regions
    names = [g.name for g in body.vertex_groups]
    dom = np.full(len(P), "", object); best = np.zeros(len(P))
    bones = set(H)
    for v in body.data.vertices:
        for e in v.groups:
            n = names[e.group]
            if n in bones and e.weight > best[v.index]:
                best[v.index] = e.weight; dom[v.index] = n
    K = Kit(body, rig, P, isbody, dom, H); K.lips = lipm; K.shaft = H["foot_l"][2] + 0.175 if c["boots"] and not c.get("skirt") else -1

    def along(v, a, b):
        d = b - a
        return ((v - a) @ d) / (d @ d)

    nz = np.array([fbm(p, 14.0, c["seed"], 2) for p in P])
    region = {}
    waist = H["spine_01"][2] + 0.03
    legf = np.zeros(len(P))
    for s in "lr":
        thigh = np.array([d == f"thigh_{s}" for d in dom]); calf = np.array([d in (f"calf_{s}", f"foot_{s}", f"ball_{s}") for d in dom])
        legf[thigh] = np.clip(along(P[thigh], H[f"thigh_{s}"], H[f"calf_{s}"]), 0, 1)
        legf[calf] = 1 + np.clip(along(P[calf], H[f"calf_{s}"], H[f"foot_{s}"]), 0, 1.3)
    leg = np.array([d[:5] in ("thigh", "calf_", "foot_", "ball_") for d in dom])
    pel = np.array([d in ("pelvis", "spine_01", "Root") for d in dom])
    legcover = isbody & ((leg & (legf < c["legs"] + nz * (0.12 if not c["boots"] or c.get("skirt") else 0))) | (pel & (P[:, 2] < waist + 0.015)))
    if not c.get("skirt"): region["trousers"] = legcover
    armf = np.zeros(len(P))
    for s in "lr":
        ua = np.array([d == f"upperarm_{s}" for d in dom]); la = np.array([d == f"lowerarm_{s}" for d in dom])
        armf[ua] = np.clip(along(P[ua], H[f"upperarm_{s}"], H[f"lowerarm_{s}"]), 0, 1)
        armf[la] = 1 + np.clip(along(P[la], H[f"lowerarm_{s}"], H[f"hand_{s}"]), 0, 1)
    arm = np.array([d.startswith(("upperarm", "lowerarm")) for d in dom])
    tor = np.array([d.startswith(("spine", "clavicle", "pelvis")) for d in dom])
    neckz = H["neck_01"][2] - 0.012 + 0.10 * (P[:, 1] - H["neck_01"][1])
    if not c["collar"]: neckz = neckz - 0.035 * smooth01(0.0, -0.08, P[:, 1] - H["neck_01"][1])
    if c["shirt"]:
        lo = waist - 0.045 if c["tuck"] else waist - 0.10 + nz * 0.05
        region["shirt"] = isbody & ((tor & (P[:, 2] > lo) & (P[:, 2] < neckz)) | (arm & (armf < c["sleeve"] + nz * 0.15)))

    spec = dict(trousers=(0.013, 8, 0.012, 0.6, 0.008), shirt=(0.017, 9, 0.014, 0.7, 0.012))
    cover = legcover.copy(); parts, by = [], {}
    for k, sel in region.items():
        g = cut_garment(body, K, k, sel, spec[k], c["seed"] + len(parts), waist, {"shirt": 1500, "trousers": 1150 if c["shirt"] else 1700}[k], c.get("tuck"))
        parts.append(g); by[k] = g; cover |= sel
        print("GARMENT", k, len(g.data.polygons))
    if c.get("skirt"): parts.append(skirt(K, waist, c["seed"]))
    if c["straps"]: parts += straps(K, by["shirt"], waist)
    if c["belt"]: parts += belt(K, list(by.values()), waist)
    if c["collar"]: parts.append(collar(K, by["shirt"], c["seed"]))
    if c["boots"]:
        parts += [boot(K, s, c["seed"]) for s in "lr"]
        for s in "lr": print("BOOT", s, H[f"foot_{s}"][2], P[isbody, 2].min())
    tt, teethz = teeth(K, mouth); parts += tt
    hcards = hair(K, c, scalp, eyes, mouth, np.random.default_rng(c["seed"]))

    # skin: head and hands keep the detail; what clothes hide stays (it shows through tears) but very coarse. Pieces overlap by one ring of faces.
    headp = np.array([d in ("head", "neck_01") for d in dom]) & isbody
    fing = tuple(f + "_0" for f in ("thumb", "index", "middle", "ring", "pinky"))
    handp = np.array([d.startswith(("hand_",) + fing) for d in dom]) & isbody
    inboot = isbody & leg & (legf > (1.70 if c["boots"] else 99))
    hidden = cover & isbody & ~headp & ~handp & ~inboot
    rest = isbody & ~headp & ~handp & ~hidden & ~inboot
    faces = [list(f.vertices) for f in body.data.polygons]
    pieces = []
    n_rest = 560 if c["shirt"] else 2500
    for key, m, t in (("head", headp, 3150), ("hands", handp, 1250), ("rest", rest, n_rest), ("under", hidden, 420 if c["shirt"] else 300)):
        ring = m.copy()
        for f in faces:
            if m[f].any() and isbody[f].all(): ring[f] = True
        if key == "head": ring |= (kinds == 1) | (kinds == 3)
        o = duplicate(body, "p_" + key); over = ring & ~m & isbody
        set_attr(o, "over", over)
        for i in np.nonzero(over)[0]: o.data.vertices[i].co -= Vector(K.nrm[i]) * 0.0012      # tuck the shared ring under the neighbour
        if key == "under":
            for i in np.nonzero(m)[0]: o.data.vertices[i].co -= Vector(K.nrm[i]) * 0.006          # coarse: must not poke through the cloth
        keep_verts(o, ring); decimate(o, t)
        set_attr(o, "piece", np.full(len(o.data.vertices), ("rest", "head", "hands", "under").index(key)))
        if len(o.data.polygons): pieces.append(o)
        else: bpy.data.objects.remove(o)
    bpy.data.objects.remove(body)
    select_only(*pieces); bpy.ops.object.join(); body = pieces[0]; body.name = "zombie_skin"; body.data.name = "zombie_skin"
    select_only(parts[0], *parts[1:]); bpy.ops.object.join()
    cloth = parts[0]; cloth.name = "zombie_cloth"

    for ob in (body, cloth):
        for p in ob.data.polygons: p.use_smooth = True
        ob.data.materials.clear()
        select_only(ob)
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.uv.select_all(action="SELECT")
        bpy.ops.uv.average_islands_scale()
        bpy.ops.object.mode_set(mode="OBJECT")
        uv = ob.data.uv_layers.active.data
        if ob is body: at, scale = "piece", {0: 0.9, 1: 1.9, 2: 1.35, 3: 0.55}
        else: at, scale = "garment", {3: 1.25, 4: 1.2, 5: 1.2, 8: 1.6, 10: 3.0}
        val = [round(x.value) for x in ob.data.attributes[at].data]
        for p in ob.data.polygons:
            s = scale.get(val[p.vertices[0]], 1.0)
            if s != 1.0:
                for li in p.loop_indices: uv[li].uv *= s
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.uv.select_all(action="SELECT")
        bpy.ops.uv.pack_islands(rotate=True, margin=0.004)
        bpy.ops.object.mode_set(mode="OBJECT")
        if ob is cloth:
            for l in ob.data.uv_layers.active.data: l.uv.y = STRIP + 0.006 + l.uv.y * (1 - STRIP - 0.006)

    # -------- bake position, AO and masks
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"; sc.cycles.device = "CPU"; sc.render.threads_mode = "FIXED"; sc.render.threads = 3
    sc.render.bake.margin = 12
    hcards.hide_render = True
    maps = {}
    for ob, key, res in ((body, "skin", RES), (cloth, "cloth", RES)):
        mat = bpy.data.materials.new(ob.name); mat.use_nodes = True
        ob.data.materials.append(mat)
        nt = mat.node_tree; N = nt.nodes; N.clear()
        out = N.new("ShaderNodeOutputMaterial"); em = N.new("ShaderNodeEmission")
        nt.links.new(em.outputs[0], out.inputs[0])
        tex = N.new("ShaderNodeTexImage")

        def bake(kind, label, samples):
            img = bpy.data.images.new(f"{key}_{label}", res, res, float_buffer=True, alpha=True, is_data=True)
            tex.image = img; N.active = tex; tex.select = True
            sc.cycles.samples = samples
            select_only(ob)
            bpy.ops.object.bake(type=kind, use_clear=True)
            a = np.empty(res * res * 4, np.float32); img.pixels.foreach_get(a)
            a = a.reshape(res, res, 4)[:, :, :1 if label == "ao" else 3]
            maps[f"{key}_{label}"] = a.astype(np.float32 if label == "pos" else np.float16)
            bpy.data.images.remove(img)

        geo = N.new("ShaderNodeNewGeometry")
        lk = nt.links.new(geo.outputs["Position"], em.inputs[0]); bake("EMIT", "pos", 1)
        nt.links.remove(lk)
        lk = nt.links.new(geo.outputs["Normal"], em.inputs[0]); bake("EMIT", "nrm", 1)
        nt.links.remove(lk)
        comb = N.new("ShaderNodeCombineXYZ")
        for i, a in enumerate(("scalp", "lips", "nails") if key == "skin" else ("garment", "hem")):
            at = N.new("ShaderNodeAttribute"); at.attribute_name = a
            nt.links.new(at.outputs["Fac"], comb.inputs[i])
        lk = nt.links.new(comb.outputs[0], em.inputs[0]); bake("EMIT", "mask", 1)
        nt.links.remove(lk)
        if key == "skin":
            for i, a in enumerate(("kind", "over", "piece")):
                at = N.new("ShaderNodeAttribute"); at.attribute_name = a; nt.links.new(at.outputs["Fac"], comb.inputs[i])
            nt.links.new(comb.outputs[0], em.inputs[0]); bake("EMIT", "kind", 1)
        ao = N.new("ShaderNodeBsdfDiffuse"); nt.links.new(ao.outputs[0], out.inputs[0])
        bpy.context.scene.world = bpy.context.scene.world or bpy.data.worlds.new("w")
        bake("AO", "ao", 24)
        print("BAKED", key)
    select_only(cloth, hcards); bpy.ops.object.join()
    for ob in (body, cloth): apply_custom_normals(ob)
    nose = P[isbody & (np.abs(P[:, 0]) < 0.012) & (P[:, 2] < eyes["l"][2]) & (P[:, 2] > mouth[2])]; nose = nose[nose[:, 1].argmin()]
    np.savez_compressed(os.path.join(WORK, name + "_maps.npz"), eye_l=eyes["l"], eye_r=eyes["r"], eye_rad=eyes["lr"], mouth=mouth, nose=nose, lipw=np.abs(lips[:, 0]).max(), liptop=lips[:, 2].max(), lipbot=lips[:, 2].min(),
             bones=np.array(sorted(H)), heads=np.array([H[b] for b in sorted(H)]), scalptop=P[scalp].max(0), scalpmid=P[scalp].mean(0),
             head=H["head"], neck=H["neck_01"], hand_l=H["hand_l"], hand_r=H["hand_r"], waist=waist, teethz=teethz, seed=c["seed"], strip=STRIP, **maps)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(WORK, name + ".blend"))
    print("DONE", name, "skin tris", tris_of(body), "cloth tris", tris_of(cloth))


for n, c in CHARS.items():
    if WHICH in ("all", n): build(n, c)
