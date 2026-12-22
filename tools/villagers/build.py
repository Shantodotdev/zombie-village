"""
Villagers from the MPFB (MakeHuman, CC0) base mesh: healthy bodies, draped period clothes, hair, game_engine rig.

  blender -b --python tools/villagers/build.py -- <id|all> <workdir>

Stage 1 (this file): geometry, cloth drape, UVs and bakes -> <workdir>/<id>.blend + <id>_maps.npz
Stage 2: paint.py (python3 + numpy) turns the maps into textures.
Stage 3: animate.py retargets / keys the clips and exports <id>.glb.
"""
import bpy, bmesh, sys, os, math
import numpy as np
from mathutils import Vector, Matrix, noise
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree
from mathutils.geometry import convex_hull_2d

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from people import PEOPLE

argv = sys.argv[sys.argv.index("--") + 1:]
WHICH, WORK = argv[0], argv[1]
RES = 2048
os.makedirs(WORK, exist_ok=True)

bpy.ops.preferences.addon_enable(module="bl_ext.user_default.mpfb")
from bl_ext.user_default.mpfb.services.humanservice import HumanService
from bl_ext.user_default.mpfb.services.targetservice import TargetService
from bl_ext.user_default.mpfb.services.locationservice import LocationService

TARGETS = LocationService.get_mpfb_data("targets")
STRIP = 0.125  # bottom of the cloth atlas: 16 columns of hair strands
SHIRT, TROUSERS, BOOT, COLLAR, BELT, STRAP, SKIRT, BUCKLE, CARDS, VEST, APRON, SHAWL, SCARF, HAT, CAP, BEARD, BRAID, CUFF, ROPE = range(1, 20)
TRIS = {SHIRT: 2300, TROUSERS: 1300, SKIRT: 1500, VEST: 900, APRON: 520, SHAWL: 750, SCARF: 620, CAP: 620, BEARD: 460, BOOT: 640}


# ------------------------------------------------------------------ small helpers
def wipe():
    for o in list(bpy.data.objects): bpy.data.objects.remove(o)
    for m in list(bpy.data.meshes): bpy.data.meshes.remove(m)


def group_mask(ob, name):
    g = ob.vertex_groups.get(name); out = np.zeros(len(ob.data.vertices), bool)
    if g:
        for v in ob.data.vertices:
            for e in v.groups:
                if e.group == g.index and e.weight > 0.3: out[v.index] = True
    return out


def co(ob):
    a = np.empty(len(ob.data.vertices) * 3, np.float64); ob.data.vertices.foreach_get("co", a); return a.reshape(-1, 3)


def set_co(ob, P): ob.data.vertices.foreach_set("co", np.asarray(P, np.float32).ravel()); ob.data.update()


def vnormals(ob):
    n = np.empty(len(ob.data.vertices) * 3); ob.data.vertices.foreach_get("normal", n); return n.reshape(-1, 3)


def edges_of(ob):
    e = np.empty(len(ob.data.edges) * 2, int); ob.data.edges.foreach_get("vertices", e); return e.reshape(-1, 2)


def set_attr(ob, name, vals):
    at = ob.data.attributes.get(name) or ob.data.attributes.new(name, "FLOAT", "POINT")
    at.data.foreach_set("value", np.asarray(vals, np.float32))


def get_attr(ob, name):
    a = np.empty(len(ob.data.vertices), np.float32); ob.data.attributes[name].data.foreach_get("value", a); return a


def duplicate(ob, name):
    c = ob.copy(); c.data = ob.data.copy(); c.name = name; bpy.context.collection.objects.link(c); return c


def select_only(*obs):
    bpy.ops.object.select_all(action="DESELECT")
    for o in obs: o.select_set(True)
    bpy.context.view_layer.objects.active = obs[0]


def fbm(p, f, seed, oct=3):
    v, a = 0.0, 0.5; q = Vector(p) * f + Vector((seed * 7.13, seed * 3.7, seed * 1.9))
    for _ in range(oct): v += a * noise.noise(q); q *= 2.03; a *= 0.5
    return v


def ss(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)


def tris_of(ob): return sum(len(p.vertices) - 2 for p in ob.data.polygons)


def bvh_of(obs):
    V, F = [], []
    for g in obs:
        o = len(V); V += [v.co.copy() for v in g.data.vertices]; F += [tuple(i + o for i in p.vertices) for p in g.data.polygons]
    return BVHTree.FromPolygons(V, F)


def push_out(ob, tree, gap, tries=1, lim=0.08):
    """Keep a garment at least `gap` outside the layer below."""
    for _ in range(tries):
        for v in ob.data.vertices:
            loc, nn, _, _ = tree.find_nearest(v.co, lim)
            if loc is None: continue
            d = (v.co - loc).dot(nn)
            if d < gap: v.co += nn * (gap - d)
    ob.data.update()


def relax(ob, it, f=0.5, keep_border=True):
    P = co(ob); E = edges_of(ob); n = len(P); deg = np.bincount(E.ravel(), minlength=n).astype(float)
    bd = np.zeros(n, bool)
    if keep_border:
        cnt = {}
        for p in ob.data.polygons:
            for k in p.edge_keys: cnt[k] = cnt.get(k, 0) + 1
        for k, c in cnt.items():
            if c == 1: bd[list(k)] = True
    for _ in range(it):
        s = np.zeros_like(P); np.add.at(s, E[:, 0], P[E[:, 1]]); np.add.at(s, E[:, 1], P[E[:, 0]])
        q = P + (s / np.maximum(deg, 1)[:, None] - P) * f; q[bd] = P[bd]; P = q
    set_co(ob, P)


def decimate(ob, tris):
    n = tris_of(ob)
    if n <= tris: return
    m = ob.modifiers.new("dec", "DECIMATE"); m.ratio = tris / n; m.use_collapse_triangulate = True
    with bpy.context.temp_override(object=ob, active_object=ob, selected_objects=[ob]):
        while ob.modifiers[0].name != "dec": bpy.ops.object.modifier_move_up(modifier="dec")
        bpy.ops.object.modifier_apply(modifier="dec")


def store_normals(ob):
    n = vnormals(ob)
    for i, a in enumerate(("onx", "ony", "onz")): set_attr(ob, a, n[:, i])


def apply_custom_normals(ob):
    n = np.stack([get_attr(ob, a) for a in ("onx", "ony", "onz")], 1); n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-6)
    ob.data.normals_split_custom_set_from_vertices([tuple(v) for v in n])


def border_dist(ob, lim=0.2):
    """Distance along the cloth to the nearest open edge, metres."""
    bm = bmesh.new(); bm.from_mesh(ob.data); front = [v for v in bm.verts if v.is_boundary]; dist = {v: 0.0 for v in front}
    while front:
        nxt = []
        for v in front:
            for e in v.link_edges:
                o = e.other_vert(v); d = dist[v] + e.calc_length()
                if d < lim and d < dist.get(o, 9) - 1e-6: dist[o] = d; nxt.append(o)
        front = nxt
    out = np.array([dist.get(v, lim) for v in bm.verts]); bm.free(); return out


def drape(ob, collider, pin, frames=36, slack=0.05, bend=0.4, mass=0.35, gap=0.004):
    """Real cloth simulation in the rest pose: the slack settles into folds."""
    arm = [m for m in ob.modifiers if m.type == "ARMATURE"]
    for m in arm: ob.modifiers.remove(m)
    g = ob.vertex_groups.new(name="pin")
    for i, w in enumerate(pin):
        if w > 0: g.add([i], float(w), "REPLACE")
    cm = collider.modifiers.get("col") or collider.modifiers.new("col", "COLLISION")
    collider.collision.thickness_outer = 0.003; collider.collision.cloth_friction = 12
    m = ob.modifiers.new("cloth", "CLOTH"); s = m.settings
    s.quality = 5; s.mass = mass; s.tension_stiffness = 18; s.compression_stiffness = 18; s.shear_stiffness = 6; s.bending_stiffness = bend; s.air_damping = 3
    s.tension_damping = 12; s.compression_damping = 12; s.shear_damping = 8; s.vertex_group_mass = "pin"; s.shrink_min = -slack
    m.collision_settings.distance_min = gap; m.collision_settings.collision_quality = 2; m.collision_settings.use_self_collision = False
    sc = bpy.context.scene; m.point_cache.frame_start = 1; m.point_cache.frame_end = frames
    for f in range(1, frames + 1): sc.frame_set(f)
    old = co(ob); ev = ob.evaluated_get(bpy.context.evaluated_depsgraph_get()); q = np.empty(len(old) * 3); ev.data.vertices.foreach_get("co", q); q = q.reshape(-1, 3)
    ob.modifiers.remove(m); ob.vertex_groups.remove(ob.vertex_groups["pin"]); sc.frame_set(1)
    d = np.linalg.norm(q - old, axis=1); bad = d > 0.25
    print("DRAPE", ob.name, len(old), "moved", round(float(d.mean()), 4), round(float(d.max()), 3), "bad", int(bad.sum()))
    q[bad] = old[bad]; set_co(ob, q)


# ------------------------------------------------------------------ made-from-scratch parts
class Kit:
    """What the tailoring needs to know about the undecimated body."""

    def __init__(self, body, rig, P, isbody, dom, H):
        self.P, self.dom, self.H, self.rig, self.body, self.isbody = P, dom, H, rig, body, isbody
        self.uvname = body.data.uv_layers.active.name
        self.bones = [b.name for b in rig.data.bones]; ix = {n: i for i, n in enumerate(self.bones)}
        gi = {g.index: ix[g.name] for g in body.vertex_groups if g.name in ix}
        self.W = np.zeros((len(P), len(self.bones)), np.float32)
        for v in body.data.vertices:
            for e in v.groups:
                if e.group in gi: self.W[v.index, gi[e.group]] = e.weight
        self.W /= np.maximum(self.W.sum(1, keepdims=True), 1e-6)
        self.polys = [p for p in (tuple(p.vertices) for p in body.data.polygons) if isbody[list(p)].all()]
        E = edges_of(body); self.edges = E[isbody[E].all(1)]; self.nrm = vnormals(body)
        self.bvh = BVHTree.FromPolygons([Vector(p) for p in P], self.polys)

    def is_(self, *pre): return np.array([d.startswith(pre) for d in self.dom]) & self.isbody

    def weights(self, V, cand, k=8):
        idx = np.nonzero(cand)[0]; kd = KDTree(len(idx))
        for i in idx: kd.insert(self.P[i], int(i))
        kd.balance(); out = np.zeros((len(V), len(self.bones)), np.float32)
        for j, v in enumerate(V):
            for _, i, d in kd.find_n(v, k): out[j] += self.W[i] / (d + 0.004) ** 2
        return out / out.sum(1, keepdims=True)

    def rigid(self, *bw):
        def f(V):
            w = np.zeros((len(V), len(self.bones)), np.float32)
            for b, x in bw: w[:, self.bones.index(b)] = x
            return w
        return f

    def section(self, z, sel, off, n, start, P=None, edges=None, span=None):
        """Horizontal cut: rounded convex outline, `off` metres larger, n points counted from the `start` direction.
        span = (a, b): only that stretch of arc length (metres) either side of start."""
        P = self.P if P is None else P; E = self.edges if edges is None else edges
        E = E[sel[E].all(1)] if sel is not None else E
        a, b = P[E[:, 0]], P[E[:, 1]]; m = (a[:, 2] - z) * (b[:, 2] - z) < 0
        a, b = a[m], b[m]; t = ((z - a[:, 2]) / (b[:, 2] - a[:, 2]))[:, None]
        q = (a + (b - a) * t)[:, :2]
        ang = np.linspace(0, 2 * np.pi, 16, endpoint=False); c = np.stack([np.cos(ang), np.sin(ang)], 1) * off
        q = (q[:, None] + c[None]).reshape(-1, 2); h = q[convex_hull_2d([Vector(x) for x in q])]
        if np.sum(h[:, 0] * np.roll(h[:, 1], -1) - np.roll(h[:, 0], -1) * h[:, 1]) < 0: h = h[::-1]
        ctr = (h.max(0) + h.min(0)) / 2; d = np.asarray(start, float); d /= np.linalg.norm(d)
        nxt = np.roll(h, -1, 0); best = 0.0; acc = 0.0
        for p0, p1 in zip(h, nxt):
            e = p1 - p0; L = np.linalg.norm(e); den = d[0] * e[1] - d[1] * e[0]
            if abs(den) > 1e-12:
                w = p0 - ctr; r = (w[0] * e[1] - w[1] * e[0]) / den; u = (w[0] * d[1] - w[1] * d[0]) / den
                if r > 0 and -1e-6 <= u <= 1 + 1e-6: best = acc + u * L
            acc += L
        cum = np.concatenate([[0], np.cumsum(np.linalg.norm(nxt - h, axis=1))]); hh = np.vstack([h, h[:1]])
        s = (best + (np.arange(n) / n * acc if span is None else np.clip(np.linspace(span[0], span[1], n), -acc * 0.49, acc * 0.49))) % acc
        return np.column_stack([np.interp(s, cum, hh[:, 0]), np.interp(s, cum, hh[:, 1]), np.full(n, z)])

    def grid(self, name, rings, gid, W, closed=True, cap=False, cuv=None, hem=None):
        """Quad mesh through rings (rows of n points). Closed rings share their seam vertices; UVs live on the loops."""
        R = np.array(rings, float); m, n = R.shape[:2]; V = R.reshape(-1, 3); wrap = n if closed else n - 1
        cl = np.concatenate([R, R[:, :1]], 1) if closed else R
        us = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(cl, axis=1), axis=2).mean(0))]); vs = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(R, axis=0), axis=2).max(1))])
        F, UV = [], []
        for j in range(m - 1):
            for i in range(wrap):
                F.append((j * n + i, j * n + (i + 1) % n, (j + 1) * n + (i + 1) % n, (j + 1) * n + i)); UV += [(us[i], vs[j]), (us[i + 1], vs[j]), (us[i + 1], vs[j + 1]), (us[i], vs[j + 1])]
        if cap: V = np.vstack([V, R[-1].mean(0)]); c = len(V) - 1; F += [((m - 1) * n + i, (m - 1) * n + (i + 1) % n, c) for i in range(n)]; UV += [x for i in range(n) for x in ((us[i], vs[-1]), (us[i + 1], vs[-1]), ((us[i] + us[i + 1]) / 2, vs[-1] + np.linalg.norm(R[-1, i] - V[c])))]
        return self.make(name, V, F, UV, W(V) if callable(W) else self.weights(V, W), gid, hem=None if hem is None else np.repeat(hem, n) if len(hem) == m else hem, cuv=cuv)

    def make(self, name, V, F, UV, W, gid, N=None, hem=None, cuv=None):
        """UV / cuv per loop, metres."""
        me = bpy.data.meshes.new(name); me.from_pydata([tuple(v) for v in V], [], [tuple(int(i) for i in f) for f in F]); me.update()
        ob = bpy.data.objects.new(name, me); bpy.context.collection.objects.link(ob)
        me.uv_layers.new(name=self.uvname).data.foreach_set("uv", np.asarray(UV, np.float32).ravel())
        me.uv_layers.new(name="cuv").data.foreach_set("uv", np.asarray(UV if cuv is None else cuv, np.float32).ravel())
        for j, b in enumerate(self.bones):
            nz = np.nonzero(W[:, j] > 0.01)[0]
            if len(nz):
                g = ob.vertex_groups.new(name=b)
                for i in nz: g.add([int(i)], float(W[i, j]), "REPLACE")
        set_attr(ob, "garment", np.full(len(V), gid)); set_attr(ob, "hem", np.full(len(V), 0.2) if hem is None else hem)
        if N is not None:
            for i, a in enumerate(("onx", "ony", "onz")): set_attr(ob, a, N[:, i])
        for p in me.polygons: p.use_smooth = True
        return ob


def cut(bm, point, normal, where=lambda c: True, eps=1e-6):
    """Clean straight cut: removes what lies on the normal side of the plane, among the faces `where` accepts."""
    p, n = Vector(point), Vector(normal).normalized()
    fs = [f for f in bm.faces if where(f.calc_center_median())]
    geom = list({v for f in fs for v in f.verts}) + list({e for f in fs for e in f.edges}) + fs
    bmesh.ops.bisect_plane(bm, geom=geom, dist=1e-5, plane_co=p, plane_no=n)
    kill = [f for f in bm.faces if where(f.calc_center_median()) and (f.calc_center_median() - p).dot(n) > eps]
    bmesh.ops.delete(bm, geom=kill, context="FACES")


def garment(K, name, gid, sel, cuts, smooth, edge=0.016):
    """Lift a region of the body, cut it with straight hems, melt the anatomy, subdivide to an even density."""
    g = duplicate(K.body, name)
    for m in list(g.modifiers): g.modifiers.remove(m)
    bm = bmesh.new(); bm.from_mesh(g.data); bm.verts.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[bm.verts[i] for i in np.nonzero(~sel)[0]], context="VERTS")
    for c in cuts: cut(bm, *c)
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
    for _ in range(3):
        long = [e for e in bm.edges if e.calc_length() > edge]
        if not long: break
        bmesh.ops.subdivide_edges(bm, edges=long, cuts=1, use_grid_fill=True)
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])
    border = [v for v in bm.verts if v.is_boundary]; free = [v for v in bm.verts if not v.is_boundary]
    for _ in range(smooth):
        bmesh.ops.smooth_vert(bm, verts=free, factor=0.5, use_axis_x=True, use_axis_y=True, use_axis_z=True)
        new = {v: v.co * 0.5 + sum((e.other_vert(v).co for e in v.link_edges if e.is_boundary), Vector()) * 0.25 for v in border if sum(e.is_boundary for e in v.link_edges) == 2}
        if _ % 3 == 0:
            for v, c in new.items(): v.co = c
    bm.to_mesh(g.data); bm.free(); g.data.update()
    lay = g.data.uv_layers.new(name="cuv"); g.data.uv_layers.active = g.data.uv_layers[K.uvname]; lay.data.foreach_set("uv", np.zeros(len(g.data.loops) * 2, np.float32))
    set_attr(g, "garment", np.full(len(g.data.vertices), gid)); set_attr(g, "hem", border_dist(g))
    for p in g.data.polygons: p.use_smooth = True
    return g


def get_weights(K, ob):
    w = np.zeros((len(ob.data.vertices), len(K.bones)), np.float32); ix = {g.index: K.bones.index(g.name) for g in ob.vertex_groups if g.name in K.bones}
    for v in ob.data.vertices:
        for e in v.groups:
            if e.group in ix: w[v.index, ix[e.group]] = e.weight
    return w / np.maximum(w.sum(1, keepdims=True), 1e-6)


def set_weights(K, ob, w):
    ob.vertex_groups.clear()
    for j, b in enumerate(K.bones):
        nz = np.nonzero(w[:, j] > 0.01)[0]
        if len(nz):
            g = ob.vertex_groups.new(name=b)
            for i in nz: g.add([int(i)], float(w[i, j]), "REPLACE")


def follow(K, ob, src):
    """Skin weights of the garment underneath, so both move as one."""
    gw, gp = get_weights(K, src), co(src); kd = KDTree(len(gp)); w = np.zeros((len(ob.data.vertices), len(K.bones)), np.float32)
    for i, x in enumerate(gp): kd.insert(x, i)
    kd.balance()
    for i, x in enumerate(co(ob)):
        for _, k, d in kd.find_n(x, 6): w[i] += gw[k] / (d + 0.004) ** 2
    set_weights(K, ob, w / w.sum(1, keepdims=True)); return ob


def inflate(g, off):
    n = vnormals(g); set_co(g, co(g) + n * (off if np.isscalar(off) else np.asarray(off)[:, None]))


def rim(ob, t=0.004, deep=0.012):
    """Turn the raw edges under, so hems have thickness and no paper edge."""
    bm = bmesh.new(); bm.from_mesh(ob.data); ly = [bm.verts.layers.float[a] for a in ("onx", "ony", "onz")]; uvs = list(bm.loops.layers.uv.values())
    hl = bm.verts.layers.float["hem"]; be = [e for e in bm.edges if e.is_boundary and max(v[hl] for v in e.verts) < 0.012]; inn, src = {}, {}
    for e in be:
        l = e.link_loops[0]; m = l.face.calc_center_median(); src[e] = l
        for v in e.verts: inn[v] = inn.get(v, Vector()) + (m - v.co).normalized()
    A, B = {}, {}
    for v, w in inn.items():
        n = Vector([v[l] for l in ly]).normalized(); w = w - n * w.dot(n); w = w.normalized() if w.length > 1e-6 else Vector()
        A[v] = bm.verts.new(v.co - n * t - w * 0.0008, v); B[v] = bm.verts.new(v.co - n * t * 1.4 + w * deep, v)
        for l, c, d in zip(ly, (-w * 0.9 - n * 0.4).normalized(), -n): A[v][l] = c; B[v][l] = d
    for e, l in src.items():
        v0, v1 = l.vert, l.link_loop_next.vert; u = [(l[x].uv.copy(), l.link_loop_next[x].uv.copy()) for x in uvs]
        for P0, P1 in (({v0: v0, v1: v1}, A), (A, B)):
            f = bm.faces.new((P0[v1], P0[v0], P1[v0], P1[v1])); f.smooth = True
            for x, (a, b) in zip(uvs, u):
                for q, c in zip(f.loops, (b, a, a, b)): q[x].uv = c
    bm.to_mesh(ob.data); bm.free(); ob.data.update()


# ------------------------------------------------------------------ the clothes
def boot(K, s, seed, shaft):
    """Lofted leather shoe / boot with a real sole, welt and heel."""
    H = K.H; sel = np.array([d in (f"calf_{s}", f"foot_{s}", f"ball_{s}", f"thigh_{s}") for d in K.dom])
    f = (H[f"ball_{s}"] - H[f"foot_{s}"])[:2]; f /= np.linalg.norm(f); c = H[f"foot_{s}"][:2]
    P = K.P.copy(); along = (P[:, :2] - c) @ f; P[:, 2] += ss(0.05, 0.13, along) * 0.020 * np.clip(P[:, 2] / 0.02, 0, 1)
    ank = H[f"foot_{s}"][2]; top = ank + shaft; g0 = K.P[sel, 2].min(); n = 20; rings = []
    def ring(z, off, zz=None): r = K.section(z, sel, off, n, -f, P); r[:, 2] = z if zz is None else zz; return r
    sole = ring(g0 + 0.010, 0.0115, g0 - 0.003); fw = (sole[:, :2] - c) @ f; t = (fw - fw.min()) / (fw.max() - fw.min())
    sole[:, 2] += 0.013 * np.exp(-((t - 0.40) / 0.085) ** 2) + 0.010 * ss(0.86, 1.0, t); ctr = np.repeat(sole.mean(0)[None], n, 0)
    rings += [sole * 0.02 + ctr * 0.98, sole * 0.5 + ctr * 0.5, sole, ring(g0 + 0.012, 0.0125, g0 + 0.021), ring(g0 + 0.014, 0.0095, g0 + 0.0235), ring(g0 + 0.016, 0.0055, g0 + 0.0245)]
    for z, o in [(0.036, .0065), (0.048, .007), (0.060, .008), (0.076, .0095), (0.096, .011), (0.120, .0125)]:
        if g0 + z < top - 0.01: rings.append(ring(g0 + z, o))
    z0 = rings[-1][0, 2]
    for k in ((0.36, 0.58, 0.80, 1.0) if shaft > 0.14 else (0.55, 1.0)):
        z = z0 + (top - z0) * k; r = ring(z, 0.0125 + 0.0085 * k); cr = r.mean(0)
        for i in range(n): q = r[i]; r[i, :2] += (q - cr)[:2] * 0.10 * fbm((q[0], q[1], z * 2.5), 26, seed, 2) * (1 if k < 1 else 0.4)
        rings.append(r)
    lip = rings[-1].copy(); lc = lip.mean(0); lip[:, 2] += 0.004; inner = lip.copy(); inner[:, :2] = lc[:2] + (lip - lc)[:, :2] * 0.93; deep = ring(top - 0.05, 0.004)
    ob = K.grid(f"boot_{s}", rings + [lip, inner, deep], BOOT, sel & (K.P[:, 2] < top + 0.03)); store_normals(ob); return ob


def leg_weights(K, stiff=0.72, half=0.085):
    """Skirts, aprons and tunic tails: hips above, both thighs below, a little shin at the hem."""
    H = K.H; ix = K.bones.index; hip = H["thigh_l"][2]; knee = H["calf_l"][2]; left = 1 if H["thigh_l"][0] > 0 else -1

    near = K.is_("pelvis", "thigh", "spine_01", "Root"); tl, tr = ix("thigh_l"), ix("thigh_r")

    def W(V):
        w = np.zeros((len(V), len(K.bones)), np.float32); b = K.weights(V, near); own = np.minimum(1, (b[:, tl] + b[:, tr]) * 1.05) * ss(hip + 0.14, hip + 0.02, V[:, 2]); th = np.maximum(ss(hip + 0.06, hip - 0.16, V[:, 2]), own); ca = ss(knee + 0.10, knee - 0.20, V[:, 2]) * stiff; side = ss(-half, half, V[:, 0] * left)
        up = ss(H["spine_01"][2], H["spine_01"][2] + 0.12, V[:, 2]); w[:, ix("pelvis")] = (1 - th) * (1 - up); w[:, ix("spine_01")] = (1 - th) * up
        for s, q in (("l", side), ("r", 1 - side)): w[:, ix(f"thigh_{s}")] = th * q * (1 - ca); w[:, ix(f"calf_{s}")] = th * q * ca
        return w
    return W


def skirt(K, waist, low, seed, gid, flare=0.105, amp=0.050, n=132, m=34, base=0.013, src=None, half=0.27):
    """Gathered into the waistband: many soft pleats that open towards the hem (then settled by the drape)."""
    sel = np.array([d.startswith(("thigh", "calf", "pelvis", "spine_01", "Root")) for d in K.dom]); sel = None if src else sel; top = waist + 0.018; rings, hem = [], []; hip = K.H["thigh_l"][2]
    for j in range(m):
        k = j / (m - 1); z = low + (top - low) * k; zz = max(z, hip - 0.12) if z < hip - 0.12 else z
        r = K.section(z, sel, base + flare * (1 - k) ** 1.2, n, (0, 1), *(src or (None, None))) if z >= hip - 0.12 else None
        if r is None:                                                     # below the seat: a cone, not two trouser legs
            r = K.section(hip - 0.12, sel, base + flare * (1 - k) ** 1.2, n, (0, 1), *(src or (None, None)))
        c = r.mean(0); a = np.arange(n) / n * 2 * np.pi
        fold = np.sin(a * 17 + 1.4 * np.sin(a * 3 + seed)) * 0.55 + 0.35 * np.sin(a * 11 + seed * 2 + 1.1 * np.sin(a * 2)) + 0.2 * np.sin(a * 29 + seed)
        r[:, :2] = c[:2] + (r - c)[:, :2] * (1 + (amp * (1 - k) ** 0.7 + 0.012 * min(1, (1 - k) * 12)) * fold[:, None]); r[:, 2] = z
        rings.append(r); hem.append(min(0.2, z - low))
    return K.grid("skirt", rings, gid, leg_weights(K, half=half), hem=np.array(hem))


def merged_edges(K, parts, pre=("pelvis", "spine", "thigh")):
    """Body plus the garments already on it, as one edge soup for sections."""
    body = K.edges[np.array([d.startswith(pre) for d in K.dom])[K.edges].all(1)]; pts, ed, o = [K.P], [body], len(K.P)
    for g in parts:
        q = co(g); e = edges_of(g); keep = np.abs(q[:, 0]) < 0.36; pts.append(q); ed.append(e[keep[e].all(1)] + o); o += len(q)
    return np.vstack(pts), np.vstack(ed)


def arm_free(K, P, E):
    """Drop edges that belong to the arms: they would widen the trunk's outline."""
    lim = abs(K.H["upperarm_l"][0]) + 0.02; m = P[E][:, :, 2].mean(1) > K.H["spine_02"][2] - 0.10; far = np.abs(P[E][:, :, 0]).max(1) > lim * 0.93
    return P, E[~(m & far)]


def belt(K, parts, waist, rope=False):
    P, E = arm_free(K, *merged_edges(K, parts)); n = 34; rings = []
    tilt = lambda r: r + np.column_stack([np.zeros((n, 2)), 0.10 * (r[:, 1] - r[:, 1].mean())]); cand = np.array([d in ("pelvis", "spine_01") for d in K.dom])
    if rope:
        for a in np.linspace(0, 2 * np.pi, 7)[:-1]:
            r = K.section(waist, None, 0.007 + 0.0062 * math.cos(a), n, (0, 1), P, E); r[:, 2] += 0.0066 * math.sin(a); rings.append(tilt(r))
        out = [K.grid("rope", rings + [rings[0]], ROPE, cand)]; f = min(rings[0], key=lambda p: p[1] + abs(p[0]) * 0.5)
        for sx, L in ((0.010, 0.15), (0.026, 0.12)):                       # knot tails
            rr = []
            for j in range(6):
                k = j / 5; c = np.array([sx + 0.012 * k * (1 if sx > 0.02 else -1), f[1] - 0.010 - 0.016 * k, f[2] - L * k]); q = 0.0052 * (1.5 if j == 4 else 1)
                rr.append([c + (q * math.cos(b), q * math.sin(b), 0) for b in np.linspace(0, 2 * np.pi, 6)[:-1]])
            out.append(K.grid("tail", rr[::-1], ROPE, leg_weights(K), cap=False))
        kn = [[np.array([0.017, f[1] - 0.006, f[2]]) + (0.013 * math.cos(b) * math.sin(a), 0.011 * math.sin(b) * math.sin(a), 0.012 * -math.cos(a)) for b in np.linspace(0, 2 * np.pi, 8)[:-1]] for a in (0.3, 0.9, 1.57, 2.2, 2.85)]
        out.append(K.grid("knot", kn, ROPE, cand))
    else:
        for z, off in ((waist - 0.030, 0.001), (waist - 0.030, 0.0055), (waist - 0.0295, 0.0056), (waist + 0.0065, 0.0056), (waist + 0.007, 0.0055), (waist + 0.007, 0.001)): rings.append(tilt(K.section(z, None, off, n, (0, 1), P, E)))
        f = min(rings[1], key=lambda p: p[1] + abs(p[0]) * 0.5); w, h, y = 0.027, 0.024, f[1] - 0.0045; zc = waist - 0.012 + 0.10 * (f[1] - rings[1][:, 1].mean())
        g = np.array([[[-w, y + .006, zc - h], [w, y + .006, zc - h]], [[-w, y, zc - h], [w, y, zc - h]], [[-w, y, zc + h], [w, y, zc + h]], [[-w, y + .006, zc + h], [w, y + .006, zc + h]]])
        out = [K.grid("belt", rings, BELT, cand), K.grid("buckle", g, BUCKLE, cand, closed=False)]
    for o in out: store_normals(o)
    return out


def band_over_shoulder(K, tree, waist, x0, x1, a0, a1, width, gid, n=22, lift=0.006, name="strap"):
    """A strip cast onto whatever is worn: from the front waist (a0) over the shoulder to the back (a1)."""
    cand = K.is_("spine", "clavicle", "pelvis", "upperarm", "neck"); yc = K.H["spine_02"][1]; zc = waist + 0.20
    O, D, r = np.zeros((n, 2, 3)), np.zeros((n, 2, 3)), np.full((n, 2), np.nan)
    for i in range(n):
        t = i / (n - 1); a = math.radians(a0 + (a1 - a0) * t); x = x0 + (x1 - x0) * float(ss(0.45, 1.0, t))
        for j, dx in enumerate((-width / 2, width / 2)):
            D[i, j] = (0, -math.cos(a), math.sin(a)); O[i, j] = (x + dx, yc, zc); hit = tree.ray_cast(Vector(O[i, j] + D[i, j] * 0.75), Vector(-D[i, j]))
            if hit[0]: r[i, j] = 0.75 - hit[3]
    for j in (0, 1):                                                          # a ray that fell through the neck opening is no place for a strap
        med = np.array([np.nanmedian(r[max(0, i - 5):i + 6, j]) for i in range(n)]); ok = ~np.isnan(r[:, j]) & (r[:, j] > med - 0.035); r[:, j] = np.interp(np.arange(n), np.nonzero(ok)[0], r[ok, j]); print("STRAP", name, "bridged", int((~ok).sum()))
    rows = O + D * (r + lift)[..., None]
    R = np.array(rows); R[1:-1] = (R[:-2] + 2 * R[1:-1] + R[2:]) / 4
    for q in R.reshape(-1, 3):
        loc, nn, _, _ = tree.find_nearest(Vector(q)); d = (Vector(q) - loc).dot(nn)
        if d < lift: q += np.array(nn) * (lift - d)
    R[:, :, 2] = np.maximum(R[:, :, 2], waist - 0.008); ob = K.grid(name, R, gid, cand, closed=False); store_normals(ob); return ob


def collar(K, shirt, seed):
    H = K.H; ax = H["neck_01"]; bvh2 = bvh_of([shirt]); n = 27; cand = K.is_("spine_03", "clavicle", "neck"); rows = [[] for _ in range(6)]
    for i in range(n):
        th = math.radians(20 + 320 * i / (n - 1)); d = Vector((math.sin(th), -math.cos(th), 0)); fr = max(0.0, math.cos(th))
        def cast(dz, tree=K.bvh):
            y = ax[1]
            for _ in range(3):
                z = ax[2] - 0.012 + 0.10 * (y - ax[1]) + 0.035 * (1 - fr) - 0.012 + dz; hit = tree.ray_cast(Vector((ax[0], ax[1] + 0.005, z)), d, 0.3)
                if hit[0] is None: return None, z
                y = hit[0].y
            return hit[0], z
        base, _ = cast(0.0); up, _ = cast(0.030); fall, z = cast(-0.016 - 0.017 * fr); f2 = cast(-0.016 - 0.017 * fr, bvh2)[0]
        r = lambda p: (p - Vector((ax[0], ax[1] + 0.005, p.z))).length if p else 0.06
        rb, ru = r(base), r(up); rf = max(r(fall), r(f2) if f2 else 0, ru + 0.012); lift = 0.004 * math.sin(i * 1.7 + seed); P0 = Vector((ax[0], ax[1] + 0.005, 0))
        zb = (base.z if base else ax[2]); zu = (up.z if up else ax[2] + 0.03)
        for row, (rad, zz) in zip(rows, ((rb + .004, zb - 0.012), (max(ru, rb) + .011, zu - 0.004), (max(ru, rb) + .013, zu + lift), (max(ru, rb) + .018, zu - 0.001 + lift),
                                         ((ru + rf) / 2 + .012, (zu + z) / 2 + 0.004), (rf + .0065 + 0.002 * fr, z + lift))): row.append(np.array(P0 + d * rad + Vector((0, 0, zz))))
    ob = K.grid("collar", np.array(rows)[::-1], COLLAR, cand, closed=False); store_normals(ob); return ob


def cuff(K, shirt, s, at, roll, seed):
    """Rolled sleeve (three soft turns) or a buttoned wristband round the end of the sleeve."""
    A, B = K.H[f"lowerarm_{s}"], K.H[f"hand_{s}"]; d = (B - A) / np.linalg.norm(B - A); L = np.linalg.norm(B - A); c = A + d * (L * (at - 1))
    x = np.cross(d, (0, 1, 0)); x /= np.linalg.norm(x); M = np.stack([x, np.cross(d, x), d])          # arm axis -> z
    Q = (co(shirt) - c) @ M.T; near = (np.abs(Q[:, 2]) < 0.09) & (np.hypot(Q[:, 0], Q[:, 1]) < 0.11); E = edges_of(shirt); E = E[near[E].all(1)]; n = 18; rows = []
    prof = [(0.004, -0.006), (-0.004, 0.002), (-0.001, 0.008), (0.012, 0.0125), (0.026, 0.0115), (0.031, 0.0085), (0.034, 0.0125), (0.047, 0.0125), (0.053, 0.006), (0.054, -0.002)] if roll else [(0.004, -0.006), (-0.004, -0.001), (-0.004, 0.003), (0.018, 0.0045), (0.038, 0.004), (0.041, 0.001), (0.042, -0.004)]
    zr = -0.030 if roll else -0.020; r0 = K.section(zr, None, 0.0, n, (1, 0), Q, E)
    for z, off in prof:
        cr = r0.mean(0); rad = np.linalg.norm((r0 - cr)[:, :2], axis=1); r = r0.copy(); wob = np.array([0.0022 * fbm((math.cos(2 * math.pi * i / n), math.sin(2 * math.pi * i / n), z * 40), 1.6, seed) for i in range(n)]) * (1 if roll else 0.3)
        r[:, :2] = cr[:2] + (r0 - cr)[:, :2] * (1 + (off + wob) / rad)[:, None]; r[:, 2] = -z; rows.append(r @ M + c)
    R = np.array(rows); ob = K.grid(f"cuff_{s}", R, CUFF, K.is_(f"lowerarm_{s}", f"upperarm_{s}")); m = ob.data
    if (vnormals(ob)[len(R[0]) * 3] @ (R[3, 0] - R[3].mean(0))) < 0: m.flip_normals()
    store_normals(ob); return ob


def panel(K, src, rows, gid, off, n, W, name, seed, ripple=0.004):
    """An apron: hangs from a taut outline round everything already worn. rows = [(z, half width along the arc)]"""
    P, E = src; R = []; hem = []
    for j, (z, hw) in enumerate(rows):
        r = K.section(z, None, off + (0.016 if len(rows) > 42 else 0.034) * float(ss(rows[-1][0] - 0.20, rows[-1][0] - 0.55, z)), n, (0, -1), P, E, span=(-hw, hw)); k = j / (len(rows) - 1)
        for i in range(n):
            a = (i / (n - 1) - 0.5) * 2; r[i, 1] -= ripple * (1 - k) * (math.sin(a * 9 + seed) + 0.6 * math.sin(a * 17 + 2 * seed)); hem.append(min(0.2, (1 - abs(a)) * hw, abs(z - rows[0][0]), abs(rows[-1][0] - z)))
        R.append(r)
    R = np.array(R); R[1:-1] = R[1:-1] * 0.5 + (R[2:] + R[:-2]) * 0.25
    return K.grid(name, R, gid, W, closed=False, hem=np.array(hem))


class Skull:
    """Star-shaped view of the head from a chosen centre: caps, scarves and hats are rings of rays."""

    def __init__(self, K, ears, centre, pole):
        self.K = K; self.c = Vector(centre); self.p = Vector(pole).normalized(); self.x = Vector((1, 0, 0)); self.y = self.p.cross(self.x).normalized()
        polys = [p for p in K.polys if K.dom[p[0]] in ("head", "neck_01") and not ears[list(p)].any()]; self.tree = BVHTree.FromPolygons([Vector(p) for p in K.P], polys)

    def rings(self, thetas, n, off, soft=6):
        """thetas(phi) array per ring; off(theta, phi, dir) metres"""
        T = np.array(thetas); D = np.empty(T.shape + (3,)); r = np.empty(T.shape)
        for j in range(T.shape[0]):
            for i in range(n):
                ph = 2 * math.pi * i / n; d = self.p * math.cos(T[j, i]) + (self.x * math.cos(ph) + self.y * math.sin(ph)) * math.sin(T[j, i]); D[j, i] = d
                hit = self.tree.ray_cast(self.c + d * 0.4, -d); r[j, i] = 0.4 - (hit[3] if hit[0] else 0.4 - np.nan) if hit[0] else np.nan
        for j in range(T.shape[0]):
            bad = np.isnan(r[j])
            if bad.any() and not bad.all(): ii = np.arange(n); r[j][bad] = np.interp(ii[bad], np.concatenate([ii[~bad] - n, ii[~bad], ii[~bad] + n]), np.tile(r[j][~bad], 3))
        for _ in range(soft):
            a = (np.roll(r, 1, 1) + np.roll(r, -1, 1)) / 2; b = r.copy(); b[1:-1] = (r[2:] + r[:-2]) / 2; r = np.maximum(r, (a + b) / 2)
        for _ in range(3): r = r * 0.5 + (np.roll(r, 1, 1) + np.roll(r, -1, 1)) * 0.25
        O = np.array([[off(T[j, i], 2 * math.pi * i / n, D[j, i]) for i in range(n)] for j in range(T.shape[0])])
        return np.array(self.c) + D * (r + O)[..., None]


def head_weights(K, chin):
    """Rigid on the head; what hangs below the jaw follows neck and chest."""
    hb, nb, sb = (K.bones.index(b) for b in ("head", "neck_01", "spine_03"))

    def W(V):
        q = ss(chin, chin - 0.13, V[:, 2]); w = np.zeros((len(V), len(K.bones)), np.float32); w[:, hb] = 1 - q * 0.8; w[:, nb] = q * 0.45; w[:, sb] = q * 0.35; return w
    return W


def headscarf(K, ears, eyez, mouth, scalp, seed):
    """Linen kerchief: tight over the brow, full at the back over the pinned-up hair, knotted at the nape."""
    P = K.P; fy = P[scalp][P[scalp][:, 2] > eyez + 0.05][:, 1].min(); F = np.array([0, fy + 0.018, eyez + 0.080]); by = P[scalp][:, 1].max(); B = np.array([0, by - 0.012, mouth[2] + 0.018]); c = (F + B) / 2 + (0, 0.004, 0.0)
    d = F - B; pole = np.cross((1, 0, 0), d); pole = pole if pole[2] > 0 else -pole; S = Skull(K, ears, c, pole); n = 44; back = Vector((0, 0.80, 0.18)).normalized()
    th = [np.full(n, t) for t in np.linspace(math.radians(93), math.radians(4), 15)]

    def off(t, ph, D):
        D = Vector(D); b = max(0.0, D.dot(back)) ** 3; edge = float(ss(math.radians(93), math.radians(70), t)); fold = math.sin(ph * 9 + 2.2 * math.sin(ph * 2 + seed) + t * 2.5) * 0.6 + 0.5 * math.sin(ph * 15 + seed - t * 3)
        return 0.0065 + 0.024 * b * edge + (0.0008 + 0.0026 * edge) * fold * (0.4 + b) + 0.003 * edge
    g = K.grid("scarf", S.rings(th, n, off), SCARF, head_weights(K, mouth[2] - 0.05), cap=True); out = [g]; k0 = B + (0, 0.020, -0.004)
    for a, L in ((-0.35, 0.115), (0.28, 0.135)):                            # knot tails
        rr = []
        for j in range(7):
            k = j / 6; ctr = k0 + np.array([math.sin(a) * L * k, 0.012 * math.sin(k * 2.6), -L * k * math.cos(a)]); w = (0.007 + 0.022 * math.sin(math.pi * min(1, k * 1.05 + 0.08)) ** 0.8)
            rr.append([ctr + (x * w, 0.006 * math.cos(x * 5 + k * 3), 0) for x in np.linspace(-1, 1, 5)])
        out.append(K.grid("tail", rr[::-1], SCARF, head_weights(K, mouth[2] - 0.02), closed=False))
    kn = [[k0 + (0.017 * math.cos(b) * math.sin(q), 0.012 * math.sin(b) * math.sin(q), 0.013 * -math.cos(q)) for b in np.linspace(0, 2 * np.pi, 9)[:-1]] for q in (0.3, 0.9, 1.57, 2.2, 2.85)]
    out.append(K.grid("knot", kn, SCARF, head_weights(K, mouth[2] - 0.02)))
    for o in out[1:]: store_normals(o)
    return out


def straw_hat(K, eyez, ears, seed):
    n = 36; sel = np.array([d == "head" for d in K.dom]) & ~ears; P = K.P; top = P[sel, 2].max(); zb = eyez + 0.062; base = K.section(zb, sel, 0.006, n, (0, 1)); c = base.mean(0); D = base - c; r0 = np.linalg.norm(D[:, :2], axis=1); D = D / r0[:, None]
    hgt = top - zb + 0.016; rings = []; a = np.arange(n) / n * 2 * np.pi
    def ring(rr, z, wob=0.0): r = c + D * np.asarray(rr)[:, None] if np.ndim(rr) else c + D * rr; r = r.copy(); r[:, 2] = z + wob; return r
    droop = lambda k: -0.020 * k ** 1.6 + k * (0.010 * np.sin(a * 2 + seed) + 0.006 * np.sin(a * 3 + 2 * seed)) + k * 0.004 * np.sin(a * 7)
    rings += [ring(r0 * 0.94, zb + 0.03)]                                    # inside of the band
    rings += [ring(r0 + 0.002, zb + 0.001)]
    for k in (0.33, 0.66, 1.0): rings.append(ring(r0 + 0.115 * k, zb - 0.003, droop(k)))
    rings.append(ring(r0 + 0.1175, zb + 0.0005, droop(1.0)))
    for k in (1.0, 0.8, 0.6, 0.4, 0.2, 0.05): rings.append(ring(r0 + 0.115 * k, zb + 0.004, droop(k)))
    for h, q in ((0.10, 1.03), (0.3, 1.0), (0.55, 0.95), (0.78, 0.86), (0.93, 0.68), (1.0, 0.40), (1.005, 0.14)): rings.append(ring((r0 + 0.004) * q, zb + hgt * h + 0.004, 0.004 * np.sin(a * 3 + seed) * h))
    R = np.array(rings); tilt = Matrix.Rotation(math.radians(-5), 3, "X"); R = (R - c) @ np.array(tilt).T + c
    ob = K.grid("hat", R, HAT, K.rigid(("head", 1.0)), cap=True); store_normals(ob); return ob


# ------------------------------------------------------------------ hair
def flow_uv(ob, S, seam_down=True):
    """Strand space per loop: u = across the strands, v = root -> tip; hair flows towards / away from the pole."""
    P = co(ob); out = []
    for p in ob.data.polygons:
        a = []
        for i in p.vertices:
            d = (Vector(P[i]) - S.c).normalized(); th = math.acos(max(-1, min(1, d.dot(S.p)))); ph = math.atan2(d.dot(S.y), d.dot(S.x)); a.append([ph, th])
        for q in a[1:]:
            if q[0] - a[0][0] > math.pi: q[0] -= 2 * math.pi
            if q[0] - a[0][0] < -math.pi: q[0] += 2 * math.pi
        out += [(q[0] * 0.09, q[1] * 0.10) for q in a]
    ob.data.uv_layers["cuv"].data.foreach_set("uv", np.array(out, np.float32).ravel())


def skin_shell(K, name, gid, sel, thick, seed, lump, smooth=6, edge=0.011, edge_in=0.016):
    """A layer grown out of the skin itself (hair cap, beard): zero at the border, `thick` inside."""
    g = garment(K, name, gid, sel, [], 1, edge); d = get_attr(g, "hem"); relax(g, smooth, keep_border=True); P = co(g); nz = np.array([fbm(p, 1.0, seed, 2) for p in P * (55, 55, 22)])
    t = np.array([thick(p) for p in P]) if callable(thick) else thick
    inflate(g, 0.0006 + ss(0, edge_in, d) * t * (1 + lump * nz)); return g


def cards(K, c, scalp, ears, eyes, mouth, rng, tree, lashes):
    """Alpha-tested strand cards. Rows of the atlas run root -> tip; columns: 0-7 short, 8-12 long, 13 brow, 14 lash, 15 fuzz."""
    P, H = K.P, K.H; top = P[scalp].max(0); mid = P[scalp].mean(0); crown = np.array([0, mid[1] + 0.03, top[2]]); V, F, UV, N, NW = [], [], [], [], []
    hb, nb, sb = (K.bones.index(b) for b in ("head", "neck_01", "spine_03")); tri = [p for p in K.polys if K.dom[p[0]] in ("head", "neck_01")]
    eyez = eyes["l"][2]; onscalp = lambda q, p: scalp[list(p)].all()

    ek = KDTree(int(ears.sum()))
    for i in np.nonzero(ears)[0]: ek.insert(P[i], int(i))
    ek.balance()

    def roots(ok, count, gap):
        fs = [p for p in tri if ok(P[list(p)].mean(0), p)]
        if not fs: return []
        ar = np.array([np.linalg.norm(np.cross(P[p[1]] - P[p[0]], P[p[2]] - P[p[0]])) for p in fs]); ar /= ar.sum(); got = []; tries = 0
        while len(got) < count and tries < count * 60:
            tries += 1; p = fs[rng.choice(len(fs), p=ar)]; w = rng.dirichlet([1] * len(p)); q = (P[list(p)] * w[:, None]).sum(0); g = gap * (0.5 if tries > count * 30 else 1)
            if not got or ((np.asarray(got) - q) ** 2).sum(1).min() > g * g: got.append(q)
        return got

    def card(root, d0, L, w0, segs, clear, grav, cols, wob=0.25, tilt=0.35, wtip=0.7, lift0=0.001, T=None, slack=0.007, probe=0.02):
        T = T or tree; pos = Vector(root); d = Vector(d0).normalized(); col = int(rng.choice(cols)); step = L / (segs * 3); tl = rng.normal(0, tilt); base = len(V); nn = K.bvh.find_nearest(pos)[1]; loc, nn, _, _ = T.find_nearest(pos + nn * probe); pos = loc + nn * lift0; pts = []; sw = Vector(rng.normal(0, 1, 3)) * wob; flip = rng.random() < 0.5
        for j in range(segs * 3 + 1):
            t = j / (segs * 3)
            if j:
                d = (d + Vector((0, 0, -1)) * grav * step * 22 + sw * step * 6).normalized(); loc, nn, _, _ = T.find_nearest(pos); d = (d - nn * min(0, d.dot(nn)) * 0.9).normalized(); pos = pos + d * step
                loc, nn, _, _ = T.find_nearest(pos); need = lift0 + clear * min(1, t * 1.8); sd = (pos - loc).dot(nn)
                if sd < need: pos = loc + nn * need
                elif sd > need + slack: pos = loc + nn * (need + slack)
            if j % 3: continue
            pts.append((pos.copy(), d.copy(), nn.copy(), t))
        if any(ek.find(p)[2] < 0.0065 for p, _, _, _ in pts): return
        for j, (pos, d, nn, t) in enumerate(pts):
            side = d.cross(nn).normalized(); side = (side + nn * math.sin(tl) * 0.8).normalized(); hw = w0 * 0.5 * (1 - (1 - wtip) * t) * (0.75 if j == 0 else 1); r = Vector(pos - Vector(mid)).normalized(); no = (nn * 0.7 + r * 0.5).normalized()
            for sg in (-1, 1):
                V.append(np.array(pos + side * sg * hw)); N.append(np.array((no + side * sg * 0.35).normalized())); UV.append(((col + 0.5 + sg * (0.47 if not flip else -0.47)) / 16, STRIP * (0.015 + 0.955 * t)))
                q = max(0.0, min(1.0, (H["head"][2] - 0.01 - pos.z) / 0.14)); w = np.zeros(len(K.bones), np.float32); w[hb] = 1 - q * 0.75; w[nb] = q * 0.45; w[sb] = q * 0.30; NW.append(w)
        out_ = sum(np.cross(V[a + 1] - V[a], V[a + 2] - V[a]) @ (N[a] + N[a + 1] + N[a + 2]) for a in range(base, base + segs * 2, 2)) > 0
        for j in range(segs): a = base + j * 2; F.append((a, a + 1, a + 3, a + 2) if out_ else (a, a + 2, a + 3, a + 1))

    def away(q, fwd=0.0, down=0.0, frm=None):
        _, nn, _, _ = K.bvh.find_nearest(Vector(q)); d = Vector(q - (crown if frm is None else frm)); d.z *= 0.5; d = d + Vector((0, -fwd, -down)); d = d - nn * d.dot(nn); return d.normalized() if d.length > 1e-4 else Vector((0, -1, 0))

    kind = c["hair"]; J = lambda s: Vector(rng.normal(0, s, 3)); S8, L8 = range(0, 8), range(8, 13)
    if kind == "short":
        swept = lambda q: Vector((0.75, 0.45 if q[1] < mid[1] - 0.02 else 0.9, 0)) if q[2] > eyez + 0.060 else Vector((0, 0.40, -0.8))
        for q in roots(onscalp, 330, 0.0082): hi_ = q[2] > eyez + .06; card(q, swept(q) + away(q) * (0.25 if hi_ else 0.5) + J(.13), rng.uniform(.034, .050) if hi_ else rng.uniform(.020, .032), rng.uniform(.016, .025), 2, .0035 if hi_ else .002, .25, S8, tilt=.16, wtip=.8)
    elif kind == "tousled":
        for q in roots(onscalp, 270, 0.0092):
            f = q[1] < mid[1] - 0.045 and q[2] > eyez + 0.03
            card(q, (Vector((0.55, -0.75, -0.1)) if f else away(q, .10, .05)) + J(.28), rng.uniform(.036, .058) * (.85 if f else 1), rng.uniform(.016, .025), 3, .007, .45, list(S8) + list(L8), wob=.45, tilt=.28, wtip=.6)
    elif kind == "fringe":                                                    # what shows under the hat
        for q in roots(lambda q, p: onscalp(q, p) and q[2] < eyez + 0.075 and q[1] > mid[1] - 0.075, 190, 0.0085): card(q, away(q, 0, 0.5) * 0.5 + Vector((0, .35, -.9)) + J(.2), rng.uniform(.034, .054), rng.uniform(.016, .025), 2, .005, .5, S8, tilt=.22)
    elif kind == "braid":                                                     # combed back to the nape from a centre parting
        nape = np.array([0.03, P[scalp][:, 1].max() - 0.01, mouth[2] + 0.03])
        for q in roots(lambda q, p: onscalp(q, p) and abs(q[0]) > 0.004, 175, 0.0105): d = Vector(nape - q) + Vector((np.sign(q[0]) * 0.05, 0.0, 0.005)); card(q, d.normalized() + J(.07), rng.uniform(.07, .11), rng.uniform(.018, .027), 3, .0035, .15, L8, wob=.10, tilt=.12, wtip=.8, slack=.003)
        for q in roots(lambda q, p: onscalp(q, p) and q[1] < mid[1] - 0.045 and q[2] < eyez + 0.05, 9, 0.006): card(q, Vector((np.sign(q[0]) * .1, .10, -1)) + J(.12), rng.uniform(.045, .075), .0055, 4, .002, .5, L8, wob=.5, tilt=.2, wtip=.4, slack=.003)
    elif kind == "kerchief":                                                  # a combed band shows at the brow and temples
        for q in roots(lambda q, p: onscalp(q, p) and q[1] < mid[1] - 0.030 and (q[2] < eyez + 0.072 and q[2] < eyez + 0.075 - 0.55 * (q[1] - P[scalp][:, 1].min())), 74, 0.0055): card(q, Vector((np.sign(q[0]) * .75, .8, -.15 if q[2] > eyez + .03 else .5)) + J(.10), rng.uniform(.030, .045), rng.uniform(.014, .021), 2, .0008, .1, L8, wob=.10, tilt=.05, wtip=.9, slack=.0005)
        for q in roots(lambda q, p: onscalp(q, p) and q[1] < mid[1] - 0.030 and q[2] < eyez + 0.03, 6, 0.004): card(q, Vector((0, -.1, -1)) + J(.15), rng.uniform(.03, .05), .008, 3, .004, .5, L8, wob=.6, tilt=.3, wtip=.4)
    soft = lambda q, p: 0 < scalp[list(p)].sum() < len(p) and q[1] < H["head"][1] + 0.03 and q[2] > mouth[2] + 0.03
    for q in roots(soft, 150, 0.0034):                                        # sparse short hairs over the edge of the hairline
        d = Vector((np.sign(q[0]) * .35, .75, .25)) if kind != "tousled" else away(q, -.2, .1) if q[2] > eyez + 0.045 else Vector((0, .35, -1)); card(q, -away(q) * 0.15 + d + J(.22), rng.uniform(.013, .022), rng.uniform(.009, .014), 1, .0012, .3, [15], tilt=.10, wtip=.9, lift0=.0005, slack=.0015)
    # beard and moustache
    if c["beard"]:
        full = c["beard"] == "full"; L0 = dict(short=.0105, full_short=.026, full=.046)[c["beard"]]; ctr = Vector((0, mid[1], mouth[2]))
        jaw = lambda q, p: beard_zone(K, q, eyes, mouth) > 0.6 and not K.lips[list(p)].any()
        for q in roots(jaw, 330 if full else 250, 0.0052 if full else 0.0058): card(q, Vector((q[0] * 2.2, -.12, -1)) + J(.16), rng.uniform(.75, 1.2) * L0 * (1.2 if q[2] < mouth[2] - .03 else .85), rng.uniform(.012, .019), 2, .005 if full else .0015, .5, S8, tilt=.2)
        lipz = P[K.lips][:, 2].max(); must = lambda q, p: abs(q[0]) < 0.034 and lipz + 0.0005 < q[2] < lipz + 0.012 and q[1] < mouth[1] + 0.016
        for q in roots(must, 74, 0.0024): card(q, Vector((np.sign(q[0]) * (.5 + abs(q[0]) * 28), -.15, -.65)) + J(.10), rng.uniform(.011, .016) * (1.3 if full else 1), .0085, 2, .0015, .25, S8, tilt=.15, slack=.002, probe=.003)
    # lashes: MakeHuman's own strips, mapped root -> tip
    for LP, LF, ec in lashes:
        if LP[:, 2].mean() < ec[2]: continue                                   # lower lashes are painted: as cards they look like a comb
        d = np.linalg.norm(LP - ec, axis=1); v = np.clip((d - d.min()) / (np.percentile(d, 96) - d.min()), 0, 1); v = v * (0.45 if LP[:, 2].mean() < ec[2] else 1); u = (LP[:, 0] - LP[:, 0].min()) / np.ptp(LP[:, 0]); b = len(V)
        for i, p in enumerate(LP): V.append(p); N.append(np.array((0, -0.8, 0.6))); UV.append(((14 + 0.03 + 0.94 * u[i]) / 16, STRIP * (0.02 + 0.94 * v[i]))); w = np.zeros(len(K.bones), np.float32); w[hb] = 1; NW.append(w)
        F += [tuple(b + i for i in f) for f in LF]
    UV = np.array(UV); lu = [UV[i] for f in F for i in f]; print("CARDS", kind, sum(len(f) - 2 for f in F))
    return K.make("cards", np.array(V), F, lu, np.array(NW), CARDS, N=np.array(N))


def beard_zone(K, q, eyes, mouth):
    """0..1: how firmly a point of the face belongs to the beard."""
    x, y, z = q; ax = abs(x); hy = K.H["head"][1]; line = mouth[2] + 0.012 + max(0.0, ax - 0.040) * 1.15 + max(0.0, ax - 0.060) * 3.0; back = hy - 0.012 + max(0.0, z - mouth[2]) * 0.10
    return float(ss(0.006, -0.006, z - line) * ss(mouth[2] - 0.088, mouth[2] - 0.066, z - 0.30 * max(0, y - mouth[1] - 0.03) * 0) * ss(0.012, -0.006, y - back) * (1 - ss(1.0, 0.72, math.hypot(ax / 0.031, (z - mouth[2]) / 0.0135))) * (0 if (z > mouth[2] and ax < 0.031) else 1))


def braid(K, tree, eyes, mouth, scalp, seed):
    """Three plaited strands from the nape over the left shoulder to the chest."""
    P, H = K.P, K.H; by = P[scalp][:, 1].max(); nk = H["neck_01"]; sh = K.H["upperarm_l"]; sg = 1 if sh[0] > 0 else -1
    pts = [(0.012 * sg, by - 0.006, mouth[2] + 0.030), (0.034 * sg, by - 0.012, mouth[2] - 0.010), (0.062 * sg, nk[1] + 0.045, nk[2] + 0.035), (0.080 * sg, nk[1] - 0.010, nk[2] - 0.010), (0.086 * sg, nk[1] - 0.075, nk[2] - 0.060), (0.084 * sg, nk[1] - 0.12, nk[2] - 0.130), (0.080 * sg, nk[1] - 0.14, nk[2] - 0.205), (0.078 * sg, nk[1] - 0.15, nk[2] - 0.265)]
    pts = np.array(pts); m = 52; t = np.linspace(0, len(pts) - 1, m); C = np.stack([np.interp(t, range(len(pts)), pts[:, k]) for k in range(3)], 1); rad = 0.0165
    for it in range(14):
        C[1:-1] = (C[:-2] + 2 * C[1:-1] + C[2:]) / 4
        for i in range(m):
            loc, nn, _, _ = tree.find_nearest(Vector(C[i])); d = (Vector(C[i]) - loc).dot(nn)
            if d < rad * 0.92 and i > 1: C[i] += np.array(nn) * (rad * 0.92 - d)
    T = np.gradient(C, axis=0); T /= np.linalg.norm(T, axis=1, keepdims=True); Nn = np.array([tree.find_nearest(Vector(c))[1] for c in C]); Nn = np.array([np.mean(Nn[max(0, i - 4):i + 5], 0) for i in range(m)]); Nn -= T * (Nn * T).sum(1, keepdims=True); Nn /= np.linalg.norm(Nn, axis=1, keepdims=True); S = np.cross(T, Nn); out = []
    s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(C, axis=0), axis=1))]); L = s[-1]; tap = 1 - 0.45 * (s / L) ** 1.5; hw = head_weights(K, mouth[2] + 0.01)

    def W(V):
        w = hw(V); k = ss(mouth[2] - 0.05, nk[2] - 0.01, V[:, 2])[:, None]; r = np.zeros_like(w); r[:, K.bones.index("spine_03")] = 0.85; r[:, K.bones.index("clavicle_l")] = 0.15; return w * (1 - k) + r * k
    for q in range(3):
        ph = 2 * math.pi * q / 3 + s / 0.066 * 2 * math.pi; ctr = C + S * (0.0098 * np.sin(ph) * tap)[:, None] + Nn * (0.0052 * np.sin(2 * ph) * tap)[:, None]; D = np.gradient(ctr, axis=0); D /= np.linalg.norm(D, axis=1, keepdims=True); rows = []
        for i in range(m):
            a = S[i] - D[i] * (S[i] @ D[i]); a /= np.linalg.norm(a); b = np.cross(D[i], a); r = 0.0088 * tap[i] * (0.75 + 0.25 * min(1, i / 5)); rows.append([ctr[i] + a * r * 1.12 * math.cos(x) + b * r * 0.9 * math.sin(x) for x in np.linspace(0, 2 * np.pi, 7)[:-1]])
        out.append(K.grid(f"braid{q}", rows, BRAID, W))
    e, d = C[-1], T[-1]; rows = [[e - d * 0.006 + d * z + (S[-1] * math.cos(x) + Nn[-1] * math.sin(x)) * r for x in np.linspace(0, 2 * np.pi, 9)[:-1]] for z, r in ((0, .010), (.001, .0135), (.008, .0142), (.015, .0135), (.016, .009))]
    out.append(K.grid("ribbon", rows, ROPE, W)); rows = [[e + d * z + (S[-1] * math.cos(x) + Nn[-1] * math.sin(x)) * r for x in np.linspace(0, 2 * np.pi, 9)[:-1]] for z, r in ((0.004, .008), (.018, .0125), (.034, .0120), (.050, .006), (.058, .001))]
    out.append(K.grid("tuft", rows, BRAID, W))
    for o in out:
        if (vnormals(o) * (co(o) - co(o).reshape(-1, 3).mean(0))).sum() < 0 and "braid" not in o.name: o.data.flip_normals()
        if "braid" in o.name:
            v = co(o).reshape(m, 6, 3); c0 = v.mean(1, keepdims=True)
            if (vnormals(o).reshape(m, 6, 3) * (v - c0)).sum() < 0: o.data.flip_normals()
        store_normals(o)
    return out


def eyeball(K, c, r, s):
    """Front of an eyeball with a slight cornea, polar UVs (no seam across the iris)."""
    n = 20; V, F, UV = [[0, -r * 1.035, 0]], [], [(0, 0)]; T = [0.10, 0.20, 0.30, 0.40, 0.47, 0.62, 0.85, 1.15, 1.5]
    for t in T:
        rr = r * (1 + 0.035 * (1 - ss(0.25, 0.50, t)))
        for i in range(n): a = 2 * math.pi * i / n; V.append([rr * math.sin(t) * math.cos(a), -rr * math.cos(t), rr * math.sin(t) * math.sin(a)]); UV.append((r * t * math.cos(a), r * t * math.sin(a)))
    F = [(0, 1 + i, 1 + (i + 1) % n) for i in range(n)]
    for j in range(len(T) - 1): F += [(1 + j * n + i, 1 + (j + 1) * n + i, 1 + (j + 1) * n + (i + 1) % n, 1 + j * n + (i + 1) % n) for i in range(n)]
    V = np.array(V); N = V / np.linalg.norm(V, axis=1, keepdims=True); W = np.zeros((len(V), len(K.bones)), np.float32); W[:, K.bones.index("head")] = 1; uv = [UV[i] for f in F for i in f]
    ob = K.make(f"eye_{s}", V + c, F, uv, W, 0, N=N); set_attr(ob, "kind", np.ones(len(V))); set_attr(ob, "piece", np.full(len(V), 4)); return ob


# ------------------------------------------------------------------ one villager
def build(name, c):
    wipe(); L = c["look"]
    macro = TargetService.get_default_macro_info_dict()
    macro.update(gender=c["gender"], age=c["age"], muscle=c["muscle"], weight=c["weight"], height=c["height"], proportions=c["prop"], race=c["race"], cupsize=c.get("cup", 0.5))
    body = HumanService.create_human(macro_detail_dict=macro, scale=0.1, mask_helpers=False, feet_on_ground=True)
    for t, w in c["targets"].items(): TargetService.load_target(body, os.path.join(TARGETS, t + ".target.gz"), weight=w)
    TargetService.bake_targets(body)
    rig = HumanService.add_builtin_rig(body, "game_engine"); rig.name = "Armature"; body.name = "villager_skin"
    for m in list(body.modifiers): body.modifiers.remove(m)
    P = co(body); H = {b.name: np.array(b.head_local) for b in rig.data.bones}; seed = c["seed"]
    isbody = group_mask(body, "body"); print("HEIGHT", name, round(P[isbody, 2].max(), 3))
    lipm = group_mask(body, "lips"); lips = P[lipm]; mouth = lips.mean(0); mouth[0] = 0; scalp = group_mask(body, "scalp") & isbody; ears = group_mask(body, "ears")
    set_attr(body, "scalp", scalp); set_attr(body, "lips", lipm); set_attr(body, "nails", group_mask(body, "fingernails")); set_attr(body, "kind", np.zeros(len(P)))
    store_normals(body); eyes = {}; lashes = []
    for s in "lr":
        q = P[group_mask(body, f"helper-{s}-eye")]; eyes[s] = (q.max(0) + q.min(0)) / 2; eyes[s + "r"] = (q[:, 0].max() - q[:, 0].min()) / 2
        for k in (1, 2):
            m = group_mask(body, f"helper-{s}-eyelashes-{k}"); ix = np.full(len(P), -1); ix[m] = np.arange(m.sum()); lashes.append((P[m], [tuple(int(ix[i]) for i in p.vertices) for p in body.data.polygons if m[list(p.vertices)].all()], eyes[s]))
    names = [g.name for g in body.vertex_groups]; dom = np.full(len(P), "", object); best = np.zeros(len(P))
    for v in body.data.vertices:
        for e in v.groups:
            if names[e.group] in H and e.weight > best[v.index]: best[v.index] = e.weight; dom[v.index] = names[e.group]
    K = Kit(body, rig, P, isbody, dom, H); K.lips = lipm; eyez = eyes["l"][2]; waist = H["spine_01"][2] + 0.03; nk = H["neck_01"]; hi, solid = {}, []

    collider = duplicate(body, "collider"); bm = bmesh.new(); bm.from_mesh(collider.data); bm.verts.ensure_lookup_table(); bmesh.ops.delete(bm, geom=[bm.verts[i] for i in np.nonzero(~isbody)[0]], context="VERTS"); bm.to_mesh(collider.data); bm.free()

    # ---- shirt / chemise: one piece with the sleeves
    sh = c["shirt"]; f = sh["sleeve"]; tor = K.is_("spine", "clavicle", "pelvis", "neck"); arm = K.is_("upperarm", "lowerarm", "hand"); shx = abs(H["upperarm_l"][0]); cuts = []
    fall = 0.10 if c["collar"] else 0.42; drop = -0.006 if c["collar"] else -0.030
    if c.get("vest") == "bodice": fall, drop = 0.75, -0.052
    if c.get("own"): fall, drop = 0.40, -0.036                                  # Iris: a gathered blouse, closed higher
    neckw = shx * (0.75 if c["collar"] else 0.62 if c.get("vest") == "bodice" else 1.15); cuts.append((nk + (0, 0, drop), (0, -fall, 1), lambda q: abs(q.x) < neckw and q.z > nk[2] - 0.20)); cuts.append(((0, 0, waist + (0.015 if c.get("own") else -0.045)), (0, 0, -1), lambda q: abs(q.x) < shx + 0.05 and q.z < waist + 0.1))
    for s in "lr":
        A, B = H[f"lowerarm_{s}"], H[f"hand_{s}"]; sg = 1 if A[0] > 0 else -1; d = (B - A) / np.linalg.norm(B - A); q0 = A + d * np.linalg.norm(B - A) * (f - 1); cuts.append((q0, d, lambda q, sg=sg, A=A: q.x * sg > shx + 0.03 and (q - Vector(A)).length < 0.45 and q.z < A[2] + 0.12 and (q - Vector(A)).dot(Vector(d)) > -0.05))
    sel = (tor & (P[:, 2] > waist - 0.09)) | arm; g = garment(K, "g_shirt", SHIRT, sel, cuts, 11); q = co(g); hem = get_attr(g, "hem"); armv = np.abs(q[:, 0]) > shx * 1.02
    along = np.zeros(len(q))
    for s in "lr":
        A, B, C = H[f"upperarm_{s}"], H[f"lowerarm_{s}"], H[f"hand_{s}"]; side = q[:, 0] * A[0] > 0; la, lb = np.linalg.norm(B - A), np.linalg.norm(C - B); a1 = (q - A) @ (B - A) / la; a2 = (q - B) @ (C - B) / lb; along = np.where(side, np.where(a2 > 0, la + a2, a1), along)
    end = la + lb * (f - 1); taper = ss(0, 0.05, end - along); tuck = ss(waist + 0.06, waist - 0.01, q[:, 2])
    off = np.where(armv, 0.007 + sh["puff"] * taper * ss(0.0, 0.10, along), 0.0085 + (0 if c.get("vest") else 0.006) * ss(waist, waist + 0.10, q[:, 2])) * (1 - tuck) + 0.0035 * tuck
    off *= 1 - 0.55 * (1 - ss(0, 0.05, np.linalg.norm(q - nk, axis=1) - 0.075)); inflate(g, off); cuffd = np.where(armv, end - along, 9)
    pin = np.maximum.reduce([1 - ss(0.0, 0.05, np.where(armv, 9, hem)), 1 - ss(0.01, 0.055, cuffd), np.where(~armv, ss(waist + 0.05, waist + 0.0, q[:, 2]), 0), (0.92 * (~armv) if c.get("vest") else 0) * np.ones(len(q))])
    drape(g, collider, pin, 40, slack=0.075, bend=0.35); relax(g, 4, 0.5); push_out(g, K.bvh, 0.0035); relax(g, 1, 0.4); store_normals(g); hi[SHIRT] = g
    if c["trousers"]:
        leg = K.is_("thigh", "calf", "foot", "pelvis", "spine_01", "Root"); ank = H["foot_l"][2] + c["boots"] - 0.035
        t = garment(K, "g_trousers", TROUSERS, leg & (P[:, 2] < waist + 0.05) & (P[:, 2] > ank - 0.06), [((0, 0, waist + 0.013), (0, 0, 1)), ((0, 0, ank), (0, 0, -1))], 10); q = co(t); inflate(t, 0.0095 + 0.007 * ss(waist - 0.05, waist - 0.25, q[:, 2]) * ss(ank, ank + 0.10, q[:, 2])); push_out(t, bvh_of([g]), 0.0025)
        drape(t, collider, np.maximum(ss(waist - 0.09, waist - 0.03, q[:, 2]), 1 - ss(0.0, 0.05, q[:, 2] - ank)), 40, slack=0.07, bend=0.4); relax(t, 3, 0.5); push_out(t, K.bvh, 0.004); q = co(t); k = ss(ank + 0.052, ank + 0.030, q[:, 2])
        for i in np.nonzero(k > 0)[0]: loc, nn, _, _ = K.bvh.find_nearest(Vector(q[i])); q[i] += (np.array(loc + nn * 0.0045) - q[i]) * k[i]
        set_co(t, q); store_normals(t); hi[TROUSERS] = t
    if c.get("skirt"):
        t = skirt(K, waist, c["skirt"], seed, SKIRT); q = co(t); drape(t, collider, ss(waist - 0.06, waist - 0.015, q[:, 2]), 40, slack=0.0, bend=0.5, mass=0.4); q = co(t); q[:, 2] = np.maximum(q[:, 2], 0.03); set_co(t, q); shoes = bvh_of([boot(K, s, seed, c["boots"]) for s in "lr"])
        for _ in range(3): push_out(t, shoes, 0.016, lim=0.05); relax(t, 2, 0.4)
        for o in [o for o in bpy.data.objects if o.name.startswith("boot_")]: bpy.data.objects.remove(o)
        store_normals(t); hi[SKIRT] = t
    # ---- waistcoat / bodice: stiffer, over the shirt
    if c.get("vest"):
        bod = c["vest"] == "bodice"; vs = tor & (P[:, 2] < nk[2] + 0.02); cuts = []
        lowv = waist - (0.035 if bod else 0.105); vs = (vs & (P[:, 2] > lowv - 0.05)) | (K.is_("thigh") & (P[:, 2] > lowv - 0.05)) | K.is_("upperarm")
        for sg in (1, -1): cuts.append(((sg * (shx - (0.022 if bod else 0.006)), 0, nk[2] - 0.05), (sg, 0, 0.10), lambda q, sg=sg: q.x * sg > 0.05))
        cuts.append(((0, 0, lowv), (0, 0, -1)))
        if bod:
            zt = H["spine_03"][2] + 0.155; bx = 0.088
            for sg in (1, -1): cuts.append(((sg * bx, 0, 0), (-sg, 0, 0), lambda q, sg=sg: q.x * sg >= 0 and q.z > zt and q.y < nk[1]))
            cuts[-2:] = []                                                    # a square neckline: insert the edges first, then drop the window
        else: cuts.append((nk + (0, 0, -0.018), (0, -0.05, 1), lambda q: abs(q.x) < shx * 0.75 and q.z > nk[2] - 0.12))
        v = garment(K, "g_vest", VEST, vs, cuts, 12); bm = bmesh.new(); bm.from_mesh(v.data)
        def window(planes, inside):
            for pt, no in planes: bmesh.ops.bisect_plane(bm, geom=list(bm.verts) + list(bm.edges) + list(bm.faces), dist=1e-5, plane_co=Vector(pt), plane_no=Vector(no))
            bmesh.ops.delete(bm, geom=[f for f in bm.faces if inside(f.calc_center_median())], context="FACES")
        if bod:
            window([((bx, 0, 0), (1, 0, 0)), ((-bx, 0, 0), (1, 0, 0)), ((0, 0, zt), (0, 0, 1))], lambda q: abs(q.x) < bx and q.z > zt and q.y < nk[1] + 0.02); zb = zt + 0.035
            window([((0, 0, zb), (0, 0, 1))], lambda q: abs(q.x) < bx and q.z > zb and q.y > nk[1])
        else:
            z0, x1 = nk[2] - 0.215, 0.062; slope = x1 / (nk[2] - 0.02 - z0)
            window([((0, 0, z0), (1, 0, -slope)), ((0, 0, z0), (-1, 0, -slope))], lambda q: q.y < nk[1] and q.z > z0 and abs(q.x) < (q.z - z0) * slope)
            z2 = waist - 0.045; window([((0, 0, z2), (1, 0, 0.55)), ((0, 0, z2), (-1, 0, 0.55))], lambda q: q.y < nk[1] and q.z < z2 and abs(q.x) < (z2 - q.z) * 0.55)
        bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4]); bm.to_mesh(v.data); bm.free(); v.data.update(); relax(v, 5, keep_border=False); inflate(v, 0.0125)
        under = [g] + ([hi[TROUSERS]] if TROUSERS in hi else []) + ([hi[SKIRT]] if SKIRT in hi else []); T = bvh_of(under)
        for _ in range(3): push_out(v, T, 0.004); relax(v, 3, keep_border=False)
        push_out(v, T, 0.003)
        follow(K, v, g)                                                       # the waistcoat moves with the shirt below it
        if bod:                                                               # hem of the bodice moves with the skirt, and the skirt ends just under it
            q = co(v); k = ss(waist + 0.10, waist + 0.01, q[:, 2])[:, None]; w_ = get_weights(K, v); set_weights(K, v, w_ * (1 - k) + leg_weights(K, half=0.27)(q) * k); t = hi[SKIRT]; bm = bmesh.new(); bm.from_mesh(t.data)
            bmesh.ops.bisect_plane(bm, geom=list(bm.verts) + list(bm.edges) + list(bm.faces), dist=1e-5, plane_co=Vector((0, 0, lowv + 0.028)), plane_no=Vector((0, 0, 1)), clear_outer=True); bm.to_mesh(t.data); bm.free(); t.data.update()
        n = vnormals(v); q = co(v); q += n * np.array([0.0016 * fbm(p, 1.0, seed + 9, 2) for p in q * (16, 16, 34)])[:, None]; set_co(v, q); set_attr(v, "hem", border_dist(v)); set_attr(v, "garment", np.full(len(q), VEST)); store_normals(v); hi[VEST] = v
    top = [hi[k] for k in (SHIRT, VEST) if k in hi]; low = [hi[k] for k in (TROUSERS, SKIRT) if k in hi]
    if c.get("tunic"):                                                        # skirts of the tunic, same cloth, below the rope
        zt = waist - c["tunic"]; src = arm_free(K, *merged_edges(K, [g] + low)); t = skirt(K, waist - 0.004, zt, seed, SHIRT, flare=0.030, amp=0.020, n=108, m=18, base=0.006, src=src, half=0.10); t.name = "g_tail"; q = co(t)
        drape(t, collider, ss(waist - 0.05, waist - 0.02, q[:, 2]), 26, slack=0.0, bend=0.6); push_out(t, bvh_of(low), 0.014); relax(t, 1); store_normals(t); hi[100 + SHIRT] = t; low.append(t)
    if c.get("apron"):
        src = arm_free(K, *merged_edges(K, top + low)); knee = H["calf_l"][2]
        if c["apron"] == "leather":
            zt = H["spine_03"][2] + 0.155; zs = np.linspace(knee - 0.03, zt, 44); hw = [0.112 + 0.10 * ss(zt - 0.10, waist + 0.07, z) - 0.035 * ss(waist - 0.05, knee, z) for z in zs]
        else: zt = waist + 0.012; zs = np.linspace(c["skirt"] + 0.17, zt, 40); hw = [0.17 + 0.07 * ss(waist, waist - 0.4, z) for z in zs]
        lw = leg_weights(K, half=0.085 if c["apron"] == "leather" else 0.27); cand = K.is_("spine", "pelvis", "clavicle"); under_ = SKIRT in hi

        def W(V):
            a = lw(V); b = K.weights(V, cand); k = ss(waist - 0.03, waist + 0.05, V[:, 2])[:, None]; return a * (1 - k) + b * k
        ap = panel(K, src, list(zip(zs, hw)), APRON, 0.0085, 44, W, "g_apron", seed, 0.0035 if c["apron"] == "leather" else 0.007); push_out(ap, bvh_of(top + low), 0.011 if under_ else 0.005); relax(ap, 2, 0.4); store_normals(ap); hi[APRON] = ap
        T = bvh_of(top + low + [ap])
        if c["apron"] == "leather":
            solid += [follow(K, band_over_shoulder(K, T, waist, sg * 0.098, -sg * 0.085, 8, 256, 0.022, STRAP, 44, 0.007), hi[SHIRT]) for sg in (1, -1)] + [tie(K, T, waist + 0.015, 0.012, STRAP)]
        else: solid.append(tie(K, T, waist + 0.004, 0.015, APRON))
        low.append(ap)
    if c.get("shawl"):
        T = bvh_of(top + low + [collider]); n_, m_ = 112, 34; C0 = np.array([0, nk[1] + 0.005, nk[2] - 0.125]); mid_y = H["spine_02"][1]; ph = np.arange(n_) / n_ * 2 * np.pi; af = np.abs((ph + np.pi) % (2 * np.pi) - np.pi)   # 0 = front, pi = back
        wt = np.radians(-10 + 62 * ss(0.0, 1.05, af) - 4 * ss(2.2, np.pi, af)); side = -0.055; wb = side + (waist + 0.035 - C0[2] - side) * np.clip(1 - af / 1.42, 0, 1) ** 1.08; wb = np.where(af > 1.7, side + (waist + 0.10 - C0[2] - side) * np.clip((af - 1.7) / 1.44, 0, 1) ** 1.08, wb); wb = wb / 0.2
        for _ in range(3): wb = (np.roll(wb, 1) + 2 * wb + np.roll(wb, -1)) / 4
        O, D, R = np.zeros((m_, n_, 3)), np.zeros((m_, n_, 3)), np.zeros((m_, n_))
        for j in range(m_):
            for i in range(n_):
                w = wb[i] + (wt[i] - wb[i]) * j / (m_ - 1); el = max(w, 0.0); O[j, i] = C0 + (0, (mid_y - C0[1]) * float(ss(0, -1.0, w)), min(w, 0) * 0.2); D[j, i] = (math.sin(ph[i]) * math.cos(el), -math.cos(ph[i]) * math.cos(el), math.sin(el))
                hit = T.ray_cast(Vector(O[j, i] + D[j, i] * 0.6), Vector(-D[j, i]), 0.6); R[j, i] = 0.6 - hit[3] if hit[0] else 0.10
        R0 = R + 0.007; R = R0.copy()
        for _ in range(26):                                                   # taut over the hollows
            Q = np.vstack([R[:1], R, R[-1:]]); R = np.maximum(R0, (np.roll(R, 1, 1) + np.roll(R, -1, 1) + Q[:-2] + Q[2:]) / 4)
        for _ in range(3): Q = np.vstack([R[:1], R, R[-1:]]); R = (4 * R + np.roll(R, 1, 1) + np.roll(R, -1, 1) + Q[:-2] + Q[2:]) / 8
        V_ = (O + D * R[..., None]).reshape(-1, 3); w_ = K.weights(V_, K.is_("spine", "clavicle", "upperarm")); f_ = ss(0.09, 0.15, np.abs(V_[:, 0]))
        for s in "lr": a_, b_ = K.bones.index(f"upperarm_{s}"), K.bones.index(f"clavicle_{s}"); lose = w_[:, a_] * (1 - f_); w_[:, a_] -= lose; w_[:, b_] += lose
        w_ = w_.reshape(m_, n_, -1)
        for _ in range(3): Q = np.concatenate([w_[:1], w_, w_[-1:]]); w_ = (np.roll(w_, 1, 1) + np.roll(w_, -1, 1) + Q[:-2] + Q[2:]) / 4
        w_ = w_.reshape(m_ * n_, -1); v = K.grid("g_shawl", V_.reshape(m_, n_, 3), SHAWL, lambda _: w_)
        if (vnormals(v) * (co(v) - C0)).sum() < 0: v.data.flip_normals()
        q = co(v); n = vnormals(v); front = ss(nk[1] + 0.02, nk[1] - 0.05, q[:, 1]); u = q[:, 2] - np.abs(q[:, 0]) * 1.1                  # folds run along the shawl, towards the crossing
        q += n * (0.0030 * np.sin(u * 2 * np.pi / 0.040 + 2.0 * np.sin(q[:, 0] * 14 + seed)) * (0.12 + 0.88 * front) + 0.002)[:, None]; set_co(v, q); push_out(v, T, 0.004); set_attr(v, "hem", border_dist(v)); store_normals(v); hi[SHAWL] = v; top.append(v)
    everything = bvh_of(list(hi.values()))
    if c["belt"]: solid += belt(K, top[:1] + low, waist, c["belt"] == "rope")
    if c.get("straps"): solid += [follow(K, band_over_shoulder(K, everything, waist, sg * 0.088, sg * 0.030, -58, 250, 0.034, STRAP, 48, 0.0085), hi[SHIRT]) for sg in (1, -1)]
    if c["collar"]: solid.append(collar(K, hi[SHIRT], seed))
    solid += [cuff(K, hi[SHIRT], s, f, sh["roll"], seed) for s in "lr"]; solid += [boot(K, s, seed, c["boots"]) for s in "lr"]
    # ---- head: hat or scarf, hair cap, beard, cards
    kind = c["hair"]; S = Skull(K, ears, P[scalp].mean(0) + (0, 0.01, -0.02), (0, 0.55, 0.83) if kind != "braid" else (0, 0.96, -0.28))
    thick = dict(short=0.0075, tousled=0.010, fringe=0.004, braid=0.0055, kerchief=0.0030)[kind]; cap = skin_shell(K, "g_cap", CAP, scalp, thick, seed, 0.35); flow_uv(cap, S); store_normals(cap); hi[CAP] = cap; skull = [cap]
    if c["beard"]:
        bz = np.array([beard_zone(K, p, eyes, mouth) if d in ("head", "neck_01") else 0 for p, d in zip(P, dom)]); sel = (bz > 0.02) & isbody & ~ears & ~lipm; nb = np.zeros(len(P)); cnt = np.zeros(len(P)); np.add.at(nb, K.edges[:, 0], sel[K.edges[:, 1]]); np.add.at(nb, K.edges[:, 1], sel[K.edges[:, 0]]); np.add.at(cnt, K.edges.ravel(), 1); sel |= isbody & ~ears & ~lipm & (nb >= cnt - 1) & (cnt > 0) & (P[:, 2] < mouth[2] - 0.01); th = dict(short=0.0020, full_short=0.0085, full=0.017)[c["beard"]]
        b = skin_shell(K, "g_beard", BEARD, sel, lambda p: th * (0.35 + 0.65 * float(ss(mouth[2] + 0.005, mouth[2] - 0.045, p[2]))), seed + 3, 0.3, 8, edge_in=0.034); q = co(b); q[:, 2] -= ss(mouth[2] - 0.02, mouth[2] - 0.06, q[:, 2]) * th * 0.6; set_co(b, q)
        S2 = Skull(K, ears, (0, H["head"][1], mouth[2]), (0, 0, 1)); flow_uv(b, S2); store_normals(b); hi[BEARD] = b; skull.append(b)
    if c.get("hat") == "straw": solid.append(straw_hat(K, eyez, ears, seed))
    if kind == "kerchief":
        a = headscarf(K, ears, eyez, mouth, scalp, seed); set_attr(a[0], "hem", border_dist(a[0])); store_normals(a[0]); hi[SCARF] = a[0]; solid += a[1:]
    grown = scalp | (sel if c["beard"] else False); fV, fF = tree_data(skull); o0 = len(fV); fV += [Vector(p) for p in P]; fF += [tuple(i + o0 for i in p) for p in K.polys if not grown[list(p)].all()]
    hc = cards(K, c, scalp, ears, eyes, mouth, np.random.default_rng(seed), BVHTree.FromPolygons(fV, fF), lashes)
    if kind == "braid": solid += braid(K, bvh_of([collider] + list(hi.values())), eyes, mouth, scalp, seed)

    # ---- low-poly versions of the draped pieces
    lows = []
    for gid, h in hi.items():
        l = duplicate(h, "low")
        for lower, upper, far in ((SKIRT, APRON, 0.07), (SHIRT, SHAWL, 0.045), (TROUSERS, 100 + SHIRT, 0.045)):       # nothing behind the middle of an apron or shawl, so nothing can come through it
            if gid != lower or upper not in hi: continue
            T, hd = bvh_of([hi[upper]]), border_dist(hi[upper]); q = co(l); gone = np.zeros(len(q), bool); polys = [list(p.vertices) for p in hi[upper].data.polygons]
            for i, x in enumerate(q):
                loc, _, k, dist = T.find_nearest(Vector(x)); gone[i] = loc is not None and dist < far and hd[polys[k]].mean() > (0.045 if upper > 100 else 0.009 if upper == APRON else 0.020) and (upper != APRON or x[2] < waist - 0.02)
            bm = bmesh.new(); bm.from_mesh(l.data); bm.faces.ensure_lookup_table(); bmesh.ops.delete(bm, geom=[f for f in bm.faces if all(gone[v.index] for v in f.verts)], context="FACES"); bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS"); bm.to_mesh(l.data); bm.free(); l.data.update()
        decimate(l, TRIS.get(gid % 100, 700) if gid < 100 else 620); push_out(l, K.bvh, 0.0034 if gid == BEARD else 0.0016) if gid in (CAP, BEARD) else None; lows.append(l); h.name = f"hi_{gid}"
    # ---- drop what nobody can ever see: skin under clothes, shirt under waistcoat, scalp under hair
    cloth_tree = bvh_of(lows + solid); dirs = [Vector((math.cos(a) * math.sqrt(1 - z * z), math.sin(a) * math.sqrt(1 - z * z), z)) for z, a in ((1 - 2 * (i + .5) / 46, i * 2.39996) for i in range(46))]

    def visible(Pv, Nv, trees, need=2, reach=0.30, graze=0.12):
        out = np.zeros(len(Pv), bool)
        for i, (p, n) in enumerate(zip(Pv, Nv)):
            p = Vector(p); n = Vector(n); hits = 0; o = p + n * 0.0012
            for d in dirs:
                if d.dot(n) < graze: continue
                if not any(t.ray_cast(o, d, reach)[0] for t in trees): hits += 1
                if hits >= need: out[i] = True; break
        return out

    def trim(ob, trees, rings, need=2, graze=0.12):
        vis = visible(co(ob), vnormals(ob), trees, need, graze=graze); F = [list(p.vertices) for p in ob.data.polygons]
        if ob.name == "p_head": vis |= (np.linalg.norm(co(ob) - mouth, axis=1) < 0.030) & (np.abs(co(ob)[:, 0]) < 0.030)
        if ob.name == "p_head" and c.get("tunic"): q_ = co(ob); vis |= (np.abs(q_[:, 0]) < 0.035) & (q_[:, 2] > nk[2] - 0.20) & (q_[:, 1] < nk[1])      # seen through the slit of the neckline
        for _ in range(rings):
            new = vis.copy()
            for f_ in F:
                if vis[f_].any(): new[f_] = True
            vis = new
        if ob.name == "p_head" and c.get("tunic"): q_ = co(ob); vis &= ~((np.abs(q_[:, 0]) > 0.045) & (q_[:, 2] < nk[2] - 0.085))          # the chest beside the slit is covered: it would only come through
        bm = bmesh.new(); bm.from_mesh(ob.data); bm.faces.ensure_lookup_table(); bmesh.ops.delete(bm, geom=[bm.faces[i] for i, f_ in enumerate(F) if not vis[f_].all()], context="FACES"); bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS"); todo = set(bm.faces); scraps = []
        while todo:                                                           # crumbs left behind by the trimming
            st = [todo.pop()]; isl = [st[0]]
            while st:
                for e in st.pop().edges:
                    for f2 in e.link_faces:
                        if f2 in todo: todo.discard(f2); st.append(f2); isl.append(f2)
            if len(isl) < 14: scraps += isl
        bmesh.ops.delete(bm, geom=scraps, context="FACES"); bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS"); bm.to_mesh(ob.data); bm.free(); ob.data.update()
    under = {SHIRT: [VEST, APRON, SHAWL, TROUSERS, SKIRT], TROUSERS: [APRON, SHIRT, VEST], SKIRT: [APRON, VEST], CAP: [SCARF], VEST: [SHAWL]}
    byid = dict(zip(hi, lows))
    for gid, l in byid.items():
        cov = [byid[k] for k in under.get(gid % 100, []) if k in byid and k != gid] + ([o for o in solid if o.name == "hat"] if gid == CAP else []) + ([byid[100 + SHIRT]] if gid == TROUSERS and 100 + SHIRT in byid else [])
        n0 = tris_of(l)
        if cov: trim(l, [bvh_of(cov)], 2 if gid == TROUSERS or (gid == SHIRT and SHAWL in byid) else 1, 1, 0.76 if gid == SKIRT else 0.62 if gid == TROUSERS and c.get("tunic") else 0.12)
        if gid % 100 not in (CAP, BEARD, SHAWL): rim(l)
        print("LOW", l.name, gid, n0, "->", tris_of(l))

    # ---- skin pieces
    set_attr(body, "piece", np.zeros(len(P))); headp = K.is_("head", "neck_01"); fing = tuple(x + "_0" for x in ("thumb", "index", "middle", "ring", "pinky")); limbs = K.is_("hand_", "lowerarm", *fing); chest = K.is_("spine_03", "clavicle"); pieces = []
    for key, m, t, pid in (("head", headp | chest, 6480, 1), ("hands", limbs, 4600, 2), ("rest", isbody & ~headp & ~chest & ~limbs, 900, 0)):
        ring = m.copy()
        for p in K.polys:
            if m[list(p)].any(): ring[list(p)] = True
        o = duplicate(body, "p_" + key); bm = bmesh.new(); bm.from_mesh(o.data); bm.verts.ensure_lookup_table(); bmesh.ops.delete(bm, geom=[bm.verts[i] for i in np.nonzero(~ring)[0]], context="VERTS"); bm.to_mesh(o.data); bm.free()
        if key == "rest":                                                     # whole foot goes: the shoe is solid
            bm = bmesh.new(); bm.from_mesh(o.data); bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.co.z < H["foot_l"][2] + c["boots"] - 0.045 or (c.get("skirt") and v.co.z > H["calf_l"][2] - 0.075)], context="VERTS"); bm.to_mesh(o.data); bm.free(); o.data.update()
        if key != "rest" or not c.get("skirt"): trim(o, [cloth_tree, K.bvh], 3 if key == "head" else 1)
        n0 = tris_of(o); decimate(o, t); set_attr(o, "piece", np.full(len(o.data.vertices), pid)); print("SKIN", key, n0, "->", tris_of(o)); pieces.append(o) if len(o.data.polygons) else bpy.data.objects.remove(o)
    pieces += [eyeball(K, eyes[s], eyes[s + "r"], s) for s in "lr"]
    y0 = lips[:, 1].min(); R_ = np.array([[(x, y0 + 0.0115 + 33 * x * x, mouth[2] + dz) for x in np.linspace(-0.0235, 0.0235, 9)] for dz in (-0.007, 0.0, 0.007)]); dark = K.grid("mouth_dark", R_, 0, K.rigid(("head", 1.0)), closed=False); store_normals(dark); set_attr(dark, "kind", np.full(len(dark.data.vertices), 5)); set_attr(dark, "piece", np.full(len(dark.data.vertices), 0)); pieces.append(dark)
    for o in pieces:
        if o.data.uv_layers.get("cuv"): o.data.uv_layers.remove(o.data.uv_layers["cuv"])
    bpy.data.objects.remove(body); bpy.data.objects.remove(collider)
    select_only(*pieces); bpy.ops.object.join(); body = pieces[0]; body.name = body.data.name = "villager_skin"
    for o in lows + solid: set_attr(o, "src", np.full(len(o.data.vertices), 0))
    for gid, l in byid.items(): set_attr(l, "src", np.full(len(l.data.vertices), gid))
    allc = lows + solid; select_only(*allc); bpy.ops.object.join(); cloth = allc[0]; cloth.name = cloth.data.name = "villager_cloth"

    for ob in (body, cloth):
        ob.data.uv_layers.active = ob.data.uv_layers[K.uvname]; ob.data.uv_layers[K.uvname].active_render = True
        for p in ob.data.polygons: p.use_smooth = True
        ob.data.materials.clear(); select_only(ob)
        bpy.ops.object.mode_set(mode="EDIT"); bpy.ops.mesh.select_all(action="SELECT"); bpy.ops.object.mode_set(mode="OBJECT"); even_islands(ob, K.uvname)
        uv = ob.data.uv_layers[K.uvname].data; at, scale = ("piece", {0: 0.75, 1: 1.9, 2: 1.3, 4: 4.5}) if ob is body else ("garment", {CAP: 1.5, BEARD: 1.9, COLLAR: 1.3, CUFF: 1.2, BUCKLE: 1.6, BRAID: 1.5, ROPE: 1.4, SCARF: 1.4, SKIRT: 0.8, TROUSERS: 0.85, HAT: 1.0, VEST: 1.15})
        val = [round(x.value) for x in ob.data.attributes[at].data]
        for p in ob.data.polygons:
            k = scale.get(val[p.vertices[0]], 1.0)
            if k != 1.0:
                for li in p.loop_indices: uv[li].uv *= k
        bpy.ops.object.mode_set(mode="EDIT"); bpy.ops.uv.select_all(action="SELECT"); bpy.ops.uv.pack_islands(rotate=True, margin=0.004); bpy.ops.object.mode_set(mode="OBJECT")
        if ob is cloth:
            for l in ob.data.uv_layers[K.uvname].data: l.uv.y = STRIP + 0.006 + l.uv.y * (1 - STRIP - 0.006)
        apply_custom_normals(ob)

    # ---- bakes: position, normal, masks, cloth coordinates, folds from the draped originals, occlusion
    sc = bpy.context.scene; sc.render.engine = "CYCLES"; sc.cycles.device = "CPU"; sc.render.threads_mode = "FIXED"; sc.render.threads = 3; sc.render.bake.margin = 12; sc.render.bake.margin_type = "EXTEND"
    his = {gid: h for gid, h in hi.items()}
    for h in his.values(): h.hide_render = True
    hc.hide_render = True; sc.world = sc.world or bpy.data.worlds.new("w"); sc.world.light_settings.distance = 0.22; maps = {}
    for ob, key in ((body, "skin"), (cloth, "cloth")):
        mat = bpy.data.materials.new(ob.name); mat.use_nodes = True; ob.data.materials.append(mat); nt = mat.node_tree; N = nt.nodes; N.clear(); out = N.new("ShaderNodeOutputMaterial"); em = N.new("ShaderNodeEmission"); nt.links.new(em.outputs[0], out.inputs[0]); tex = N.new("ShaderNodeTexImage")

        def bake(kind, label, samples, ch=3, target=None, **kw):
            img = bpy.data.images.new(f"{key}_{label}", RES, RES, float_buffer=True, alpha=True, is_data=True); img.generated_color = (0, 0, 0, 0); tex.image = img; N.active = tex; tex.select = True; sc.cycles.samples = samples
            if target is None: select_only(ob)
            bpy.ops.object.bake(type=kind, use_clear=kw.pop("clear", True), **kw); a = np.empty(RES * RES * 4, np.float32); img.pixels.foreach_get(a); a = a.reshape(RES, RES, 4)[:, :, :ch].copy(); bpy.data.images.remove(img)
            if target is None: maps[f"{key}_{label}"] = a.astype(np.float32 if label in ("pos", "cuv") else np.float16)
            return a
        geo = N.new("ShaderNodeNewGeometry"); lk = nt.links.new(geo.outputs["Position"], em.inputs[0]); bake("EMIT", "pos", 1); nt.links.remove(lk); lk = nt.links.new(geo.outputs["Normal"], em.inputs[0]); bake("EMIT", "nrm", 1); nt.links.remove(lk); comb = N.new("ShaderNodeCombineXYZ")
        for i, a in enumerate(("scalp", "lips", "nails") if key == "skin" else ("garment", "hem", "src")):
            at = N.new("ShaderNodeAttribute"); at.attribute_name = a; nt.links.new(at.outputs["Fac"], comb.inputs[i])
        lk = nt.links.new(comb.outputs[0], em.inputs[0]); bake("EMIT", "mask", 1); nt.links.remove(lk)
        if key == "skin":
            for i, a in enumerate(("kind", "piece")): at = N.new("ShaderNodeAttribute"); at.attribute_name = a; nt.links.new(at.outputs["Fac"], comb.inputs[i])
            nt.links.new(comb.outputs[0], em.inputs[0]); bake("EMIT", "kind", 1)
        else:
            um = N.new("ShaderNodeUVMap"); um.uv_map = "cuv"; lk = nt.links.new(um.outputs[0], em.inputs[0]); bake("EMIT", "cuv", 1); nt.links.remove(lk)
        ao = N.new("ShaderNodeBsdfDiffuse"); nt.links.new(ao.outputs[0], out.inputs[0])
        if key == "cloth":                                                    # tangent normals: each low piece only sees its own original
            fold = np.zeros((RES, RES, 4), np.float32); src = np.rint(get_attr(cloth, "src")).astype(int); cloth.hide_render = True
            for gid, h in his.items():
                l = duplicate(cloth, "tmp"); l.hide_render = False; bm = bmesh.new(); bm.from_mesh(l.data); bm.verts.ensure_lookup_table(); bmesh.ops.delete(bm, geom=[bm.verts[i] for i in np.nonzero(src != gid)[0]], context="VERTS"); bm.to_mesh(l.data); bm.free(); apply_custom_normals(l); h.hide_render = False; h.data.materials.clear()
                select_only(l, h); a = bake("NORMAL", "n", 1, 4, target=l, use_selected_to_active=True, cage_extrusion=0.010, max_ray_distance=0.030, margin=6); m = a[:, :, 3] > 0.5; fold[m] = a[m]; h.hide_render = True; bpy.data.objects.remove(l)
            cloth.hide_render = False; maps["cloth_fold"] = fold.astype(np.float16)
        bake("AO", "ao", 32, 1); print("BAKED", key)
    for h in his.values(): bpy.data.objects.remove(h)
    select_only(cloth, hc); bpy.ops.object.join(); cloth.data.uv_layers.remove(cloth.data.uv_layers["cuv"]); apply_custom_normals(cloth)
    for ob in (body, cloth): ob.parent = rig; m = ob.modifiers.new("Armature", "ARMATURE"); m.object = rig
    ns = P[isbody & (np.abs(P[:, 0]) < 0.012) & (P[:, 2] < eyez) & (P[:, 2] > mouth[2])]; nose = ns[ns[:, 1].argmin()]
    np.savez_compressed(os.path.join(WORK, name + "_maps.npz"), eye_l=eyes["l"], eye_r=eyes["r"], eye_rad=eyes["lr"], mouth=mouth, nose=nose, lipw=np.abs(lips[:, 0]).max(), liptop=lips[:, 2].max(), lipbot=lips[:, 2].min(), bones=np.array(sorted(H)), heads=np.array([H[b] for b in sorted(H)]),
                        scalptop=P[scalp].max(0), scalpmid=P[scalp].mean(0), waist=waist, seed=seed, strip=STRIP, cuffat=f, **maps)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(WORK, name + ".blend")); print("DONE", name, "skin tris", tris_of(body), "cloth tris", tris_of(cloth), "total", tris_of(body) + tris_of(cloth))


def even_islands(ob, layer):
    """Same texels per metre everywhere; slivers whose UVs have collapsed do not get a say."""
    me = ob.data; uv = np.empty(len(me.loops) * 2, np.float32); lay = me.uv_layers[layer].data; lay.foreach_get("uv", uv); uv = uv.reshape(-1, 2).astype(float); par = list(range(len(me.polygons))); V = co(ob)

    def root(a):
        while par[a] != a: par[a] = par[par[a]]; a = par[a]
        return a
    seen = {}; A3 = np.zeros(len(par)); A2 = np.zeros(len(par))
    for p in me.polygons:
        L = list(p.loop_indices); Q = V[list(p.vertices)]; q = uv[L]; A3[p.index] = p.area; A2[p.index] = 0.5 * abs(np.sum(q[:, 0] * np.roll(q[:, 1], -1) - np.roll(q[:, 0], -1) * q[:, 1]))
        for i in range(len(L)):
            j = (i + 1) % len(L); a, b = p.vertices[i], p.vertices[j]; k = (min(a, b), max(a, b)); u = (uv[L[i]], uv[L[j]]) if a < b else (uv[L[j]], uv[L[i]])
            if k in seen:
                o, ou = seen[k]
                if abs(ou[0] - u[0]).max() < 1e-5 and abs(ou[1] - u[1]).max() < 1e-5: par[root(p.index)] = root(o)
            else: seen[k] = (p.index, u)
    R = np.array([root(i) for i in range(len(par))])
    for r in np.unique(R):
        m = np.nonzero(R == r)[0]; ok = A2[m] > A3[m] * 1e-3 * (A2[m].sum() / max(A3[m].sum(), 1e-12)); a3, a2 = A3[m][ok].sum(), A2[m][ok].sum(); k = math.sqrt(a3 / a2) if a2 > 1e-12 and a3 > 4e-5 else 0.0
        ll = [l for i in m for l in me.polygons[i].loop_indices]; uv[ll] = (uv[ll] - uv[ll].mean(0)) * k
    lay.foreach_set("uv", uv.astype(np.float32).ravel())


def tree_data(obs):
    V, F = [], []
    for g in obs: o = len(V); V += [v.co.copy() for v in g.data.vertices]; F += [tuple(i + o for i in p.vertices) for p in g.data.polygons]
    return V, F


def tie(K, tree, z, h, gid):
    """Apron strings: a flat band drawn tight round the waist, over everything."""
    n = 40; rows = []; ctr = Vector((0, K.H["spine_01"][1], z))
    for dz in (-h, 0, h):
        r = []
        for i in range(n):
            a = 2 * math.pi * i / n; d = Vector((math.cos(a), math.sin(a), 0)); o = ctr + Vector((0, 0, dz)) + d * 0.6; hit = tree.ray_cast(o, -d); rad = 0.6 - hit[3] if hit[0] else 0.15; r.append(rad)
        r = np.array(r); r = np.where(r > np.median(r) * 1.6, np.median(r), r)
        for _ in range(4): r = np.maximum(r, (np.roll(r, 1) + np.roll(r, -1)) / 2)
        rows.append(r)
    m = np.max(rows, 0); R = [np.array([ctr + Vector((math.cos(2 * math.pi * i / n) * (m[i] + o), math.sin(2 * math.pi * i / n) * (m[i] + o), dz)) for i in range(n)]) for dz, o in ((-h, -0.001), (-h * .9, 0.004), (0, 0.005), (h * .9, 0.004), (h, -0.001))]
    ob = K.grid("tie", R, gid, K.is_("spine_01", "spine_02", "pelvis")); store_normals(ob); return ob


for n, c in PEOPLE.items():
    if (WHICH == "all" or n in WHICH.split(",")) and not c.get("own"): build(n, c)
