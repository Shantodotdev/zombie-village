"""
Iris, the flower gatherer. Stage 1: the body and the clothes come from build.py, with her own shawl, her own hair
(iris_hair.py, kept out of the cloth mesh) and the MakeHuman UV layout baked along for the photographic skin.

  blender -b --python tools/villagers/iris.py -- <workdir>
"""
import bpy, sys, os, math
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

HERE = os.path.dirname(os.path.abspath(__file__)); WORK = sys.argv[sys.argv.index("--") + 1]
sys.path.insert(0, HERE); sys.argv = ["iris", "--", "-", WORK]                  # build.py as a library: "-" builds nobody
import build as B
import iris_hair
from people import PEOPLE

ME = PEOPLE["iris"]; SAVED = {}


class Targets:
    """TargetService that keeps a copy of the MakeHuman UV layout before anything is repacked."""

    def __getattr__(self, n): return getattr(REAL, n)

    def bake_targets(self, body):
        REAL.bake_targets(body); act = body.data.uv_layers.active; name = act.name; uv = np.empty(len(body.data.loops) * 2, np.float32); act.data.foreach_get("uv", uv); lay = body.data.uv_layers.new(name="mh"); lay.data.foreach_set("uv", uv); body.data.uv_layers.active = body.data.uv_layers[name]


REAL = B.TargetService; B.TargetService = Targets()
decimate0 = B.decimate
B.decimate = lambda ob, tris: decimate0(ob, {"p_head": 8200, "p_hands": 3000}.get(ob.name, tris))     # the face is what she is for; hands as fine as they need to be


leg_weights0 = B.leg_weights


def leg_weights(K, stiff=0.72, half=0.085):
    """Behind, each half of the skirt goes with its own shin, or the back foot steps through the cloth."""
    front, back = leg_weights0(K, stiff, half), leg_weights0(K, 0.98, min(half, 0.13))

    def W(V):
        k = B.ss(-0.04, 0.07, V[:, 1])[:, None]; w = back(V); knee = K.H["calf_l"][2]; low = B.ss(knee + 0.07, knee - 0.07, V[:, 2])
        for s in "lr": t, c = K.bones.index(f"thigh_{s}"), K.bones.index(f"calf_{s}"); m = w[:, t] * low; w[:, t] -= m; w[:, c] += m
        return front(V) * (1 - k) + w * k
    return W


B.leg_weights = leg_weights
skirt0 = B.skirt


def skirt(K, *a, **k):
    """Room for the heel behind: the hem trails a little."""
    ob = skirt0(K, *a, **k); q = B.co(ob); knee = K.H["calf_l"][2]; q[:, 1] += 0.040 * B.ss(knee + 0.12, knee - 0.22, q[:, 2]) * B.ss(-0.02, 0.09, q[:, 1]); B.set_co(ob, q); return ob


B.skirt = skirt


def shawl(K, parts, waist, rope=False):
    """A light shawl over the shoulders: open at the throat, its ends crossed at the top of the bodice, a point down the back."""
    H = K.H; nk = H["neck_01"]; vest = [bpy.data.objects[n] for n in ("g_vest",) if n in bpy.data.objects]; T = B.bvh_of(parts + vest + [bpy.data.objects["collider"]]); n_, m_ = 72, 15; C0 = np.array([0, nk[1] + 0.005, nk[2] - 0.125]); ph = np.arange(n_) / n_ * 2 * np.pi; af = np.abs((ph + np.pi) % (2 * np.pi) - np.pi); ss = B.ss
    wt = np.radians(-24 + 85 * ss(0.0, 0.80, af) - 13 * ss(2.2, np.pi, af))      # upper edge: open V in front, close to the neck behind
    side = -0.052; wb = side + (-0.105 - side) * np.clip(1 - af / 0.62, 0, 1) ** 0.8; wb = np.where(af > 1.8, side + (-0.215 - side) * np.clip((af - 1.8) / 1.34, 0, 1) ** 1.15, wb); wb = wb / 0.2
    for _ in range(3): wb = (np.roll(wb, 1) + 2 * wb + np.roll(wb, -1)) / 4
    O, D, R = np.zeros((m_, n_, 3)), np.zeros((m_, n_, 3)), np.zeros((m_, n_)); mid_y = H["spine_02"][1]
    for j in range(m_):
        for i in range(n_):
            w = wb[i] + (wt[i] - wb[i]) * j / (m_ - 1); el = max(w, 0.0) if wt[i] > 0 else w * 0.5; O[j, i] = C0 + (0, (mid_y - C0[1]) * float(ss(0, -1.0, w)), min(w, 0) * 0.2); D[j, i] = (math.sin(ph[i]) * math.cos(max(w, 0)), -math.cos(ph[i]) * math.cos(max(w, 0)), math.sin(max(w, 0)))
            hit = T.ray_cast(Vector(O[j, i] + D[j, i] * 0.6), Vector(-D[j, i]), 0.6); R[j, i] = 0.6 - hit[3] if hit[0] else 0.10
    R0 = R + 0.0065; R = R0.copy()
    for _ in range(18): Q = np.vstack([R[:1], R, R[-1:]]); R = np.maximum(R0, (np.roll(R, 1, 1) + np.roll(R, -1, 1) + Q[:-2] + Q[2:]) / 4)
    V = (O + D * R[..., None]).reshape(-1, 3); w_ = K.weights(V, K.is_("spine", "clavicle", "upperarm")); f_ = ss(0.09, 0.15, np.abs(V[:, 0]))
    for s in "lr": a_, b_ = K.bones.index(f"upperarm_{s}"), K.bones.index(f"clavicle_{s}"); lose = w_[:, a_] * (1 - f_); w_[:, a_] -= lose; w_[:, b_] += lose
    w_ = w_.reshape(m_, n_, -1)
    for _ in range(3): Q = np.concatenate([w_[:1], w_, w_[-1:]]); w_ = (np.roll(w_, 1, 1) + np.roll(w_, -1, 1) + Q[:-2] + Q[2:]) / 4
    v = K.grid("g_shawl", V.reshape(m_, n_, 3), B.SHAWL, lambda _: w_.reshape(m_ * n_, -1))
    if (B.vnormals(v) * (B.co(v) - C0)).sum() < 0: v.data.flip_normals()
    q = B.co(v); n = B.vnormals(v); front = ss(nk[1] + 0.02, nk[1] - 0.05, q[:, 1]); u = q[:, 2] - np.abs(q[:, 0]) * 0.8          # soft folds that run towards the crossing
    q += n * (0.0034 * np.sin(u * 2 * np.pi / 0.034 + 2.0 * np.sin(q[:, 0] * 16 + 1)) * (0.25 + 0.75 * front) + 0.0025)[:, None]; B.set_co(v, q); B.push_out(v, T, 0.004); B.set_attr(v, "hem", B.border_dist(v)); B.store_normals(v); out = [v]
    # the knot and its two ends
    q = B.co(v).reshape(m_, n_, 3); k0 = q[m_ // 2 - 1, 0] + (0, -0.004, -0.004); cand = K.is_("spine_03", "spine_02"); rng = np.random.default_rng(3)
    kn = [[k0 + (0.019 * math.cos(b) * math.sin(a), 0.010 * math.sin(b) * math.sin(a), 0.015 * -math.cos(a)) for b in np.linspace(0, 2 * np.pi, 11)[:-1]] for a in (0.25, 0.8, 1.35, 1.8, 2.35, 2.9)]; out.append(K.grid("shawl_knot", kn, B.SHAWL, cand))
    for sx, L, tw in ((-0.35, 0.125, 0.4), (0.30, 0.150, -0.3)):
        rr = []
        for j in range(8):
            k = j / 7; c = k0 + np.array([math.sin(sx) * L * k, 0, -0.006 - L * k * math.cos(sx)]); w = 0.008 + 0.026 * k ** 0.8; row = []
            for x in np.linspace(-1, 1, 7): row.append(c + (x * w, 0.0045 * math.cos(x * 6 + tw + k * 2) * (0.4 + k), -0.012 * (1 - abs(x)) * k))
            rr.append(row)
        rr = np.array(rr)
        for p in rr.reshape(-1, 3):
            loc, nn, _, _ = T.find_nearest(Vector(p), 0.12)
            if loc is not None:
                d = (Vector(p) - loc).dot(nn); p += np.array(nn) * max(0.0, 0.008 - d)
        o = K.grid("shawl_tail", rr[::-1], B.SHAWL, cand, closed=False)
        if B.vnormals(o)[:, 1].mean() > 0: o.data.flip_normals()
        B.set_attr(o, "hem", B.border_dist(o)); out.append(o)
    for o in out[1:]: B.store_normals(o)
    return out


def triangles(ob):
    ob.data.calc_loop_triangles(); f = np.empty(len(ob.data.loop_triangles) * 3, np.int32); ob.data.loop_triangles.foreach_get("vertices", f); return f.reshape(-1, 3)


def cards(K, c, scalp, ears, eyes, mouth, rng, tree, lashes):
    """Only the lashes go into the cloth mesh (blink.py moves them there). The hair itself is made here too, to shade the face."""
    V, F, UV, N = [], [], [], []
    for LP, LF, ec in lashes:
        d = np.linalg.norm(LP - ec, axis=1); up = LP[:, 2].mean() > ec[2]
        if not up: continue
        v = np.clip((d - d.min()) / (np.percentile(d, 96) - d.min()), 0, 1); u = (LP[:, 0] - LP[:, 0].min()) / np.ptp(LP[:, 0]); u = u if ec[0] > 0 else 1 - u; b = len(V)
        r = ec + (LP - ec) * (1 + 0.10 * v[:, None]); r[:, 2] += 0.0011 * v; V += list(r); N += [np.array((0, -0.8, 0.6))] * len(LP); UV += [((14 + 0.03 + 0.94 * a) / 16, B.STRIP * (0.02 + 0.94 * k)) for a, k in zip(u, v)]; F += [tuple(b + i for i in f) for f in LF]
    W = np.zeros((len(V), len(K.bones)), np.float32); W[:, K.bones.index("head")] = 1; UV = np.array(UV); hc = K.make("cards", np.array(V), F, [UV[i] for f in F for i in f], W, B.CARDS, N=np.array(N))
    wear = [bpy.data.objects[n] for n in ("g_shirt", "g_vest", "g_shawl") if n in bpy.data.objects]; col = bpy.data.objects["collider"]; parts = [(B.co(o), triangles(o)) for o in [col] + wear]; o = 0; P, Fw = [], []
    for p, f in parts: P.append(p); Fw.append(f + o); o += len(p)
    T = triangles(col); keep = np.array([d in ("head", "neck_01") for d in K.dom]); ix = np.cumsum(K.isbody) - 1; back = np.nonzero(K.isbody)[0]; T = back[T]; Fh = T[keep[T].any(1)]
    ez = (eyes["l"][2] + eyes["r"][2]) / 2; data = dict(P=K.P, Fh=Fh, scalp=scalp, ears=ears, wearP=np.vstack(P), wearF=np.vstack(Fw), ez=ez, mouth=mouth, bones=np.array(K.bones), heads=np.array([K.H[b] for b in K.bones]))
    np.savez_compressed(os.path.join(WORK, "iris_head.npz"), **data); M = iris_hair.from_head(data); hv, hn, hu, hf, _ = M.get(skip=("fly", "fuzz", "bwisp")); me = bpy.data.meshes.new("hair_shade"); me.from_pydata([tuple(p) for p in hv], [], [tuple(int(i) for i in f) for f in hf]); bpy.context.collection.objects.link(bpy.data.objects.new("hair_shade", me)); return hc


B.belt, B.cards, B.braid = shawl, cards, lambda *a: []
B.build("iris", ME)

# ---- one more bake: where every texel of the skin lies in the MakeHuman layout
sc = bpy.context.scene; body, cloth = bpy.data.objects["villager_skin"], bpy.data.objects["villager_cloth"]; bpy.data.objects.remove(bpy.data.objects["hair_shade"])
nt = body.data.materials[0].node_tree; N = nt.nodes; N.clear(); out = N.new("ShaderNodeOutputMaterial"); em = N.new("ShaderNodeEmission"); nt.links.new(em.outputs[0], out.inputs[0]); um = N.new("ShaderNodeUVMap"); um.uv_map = "mh"; nt.links.new(um.outputs[0], em.inputs[0]); tex = N.new("ShaderNodeTexImage"); img = bpy.data.images.new("mh", B.RES, B.RES, float_buffer=True, alpha=True, is_data=True); tex.image = img; N.active = tex
B.select_only(body); sc.cycles.samples = 1; bpy.ops.object.bake(type="EMIT", use_clear=True); a = np.empty(B.RES * B.RES * 4, np.float32); img.pixels.foreach_get(a)
f = os.path.join(WORK, "iris_maps.npz"); d = dict(np.load(f)); d["skin_mh"] = a.reshape(B.RES, B.RES, 4)[:, :, :2].copy(); np.savez_compressed(f, **d)
for o in (body, cloth):
    l = o.data.uv_layers.get("mh")
    if l: o.data.uv_layers.remove(l)
    B.apply_custom_normals(o)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(WORK, "iris.blend")); print("IRIS", B.tris_of(body), B.tris_of(cloth))
