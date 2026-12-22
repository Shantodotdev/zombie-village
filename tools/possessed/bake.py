"""
The possessed woman, stage 3: the light mesh for the game (the forms of the fine one in few triangles), her teeth, eyes and
nails, one set of UVs, and everything the painter needs baked into maps: <work>/low.blend, <work>/skin_maps.npz.

  blender -b --python tools/possessed/bake.py -- <work> [resolution] [look]
"""
import os, sys; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *
import bmesh, time
import parts as K
from mathutils.bvhtree import BVHTree

A = args(); WORK = A[0]; RES = int(A[1]) if len(A) > 1 else 2048; TRIS = 19000
bpy.ops.wm.open_mainfile(filepath=f"{WORK}/sculpt.blend")
body, mid, hi, rig = bpy.data.objects["body"], bpy.data.objects["mid"], bpy.data.objects["high"], bpy.data.objects["Armature"]
H = {b.name: np.array(b.head_local) for b in rig.data.bones}; Tl = {b.name: np.array(b.tail_local) for b in rig.data.bones}; BONES = [b.name for b in rig.data.bones]
N0 = 13380; P = co(body.data); rng = np.random.default_rng(5); me = body.data; UVN = me.uv_layers[0].name
G = weights(body, ["lips", "fingernails", "toenails"]) > .5
EYE = {"l": np.array([.0293, -.1187 + .0105, 1.5445]), "r": np.array([-.0293, -.1187 + .0105, 1.5445])}

# ---------------------------------------------------------------- teeth, eyes, nails
part = K.Part(); TMJ = np.array([0, -.045, 1.507])


def swing(Q, w=1.0):
    th = np.radians(15) * w; c, s = np.cos(th), np.sin(th); d = Q - TMJ; out = Q.copy()
    out[:, 1] = TMJ[1] + d[:, 1] * c - d[:, 2] * s; out[:, 2] = TMJ[2] + d[:, 1] * s + d[:, 2] * c; out[:, 0] += w * .0055 * np.clip(-d[:, 1] / .08, 0, 1); return out


up, lo = P[15060:15128], P[14992:15060]; print("upper", up.min(0).round(4), up.max(0).round(4), "lower", lo.min(0).round(4), lo.max(0).round(4))
K.teeth(part, lambda q: q, True, rng, -.1335, .0285, .044, 1.4835, missing=(-3, 5), broken=(2,), long=1.12)
K.teeth(part, swing, False, rng, -.1165, .0265, .040, 1.4530, missing=(1,), broken=(-4, 3), long=1.05)
for s, look in (("l", (-.05, -1, .03)), ("r", (.09, -1, .10))): K.eye(part, EYE[s], .0146, look)          # not quite parallel
bvh = BVHTree.FromPolygons(P[:N0].tolist(), [p.vertices[:] for p in me.polygons if max(p.vertices) < N0])
Wb = weights(body, BONES)
for s, sg in (("l", 1), ("r", -1)):
    palm = np.cross(H["index_01_" + s] - H["hand_" + s], H["pinky_01_" + s] - H["hand_" + s]) * sg; palm /= np.linalg.norm(palm)
    nails = np.nonzero(G[:, 1] & (P[:, 0] * sg > 0))[0]
    for f in ("index", "middle", "ring", "pinky", "thumb"):
        b = f"{f}_03_{s}"; own = Wb[:, BONES.index(b)] > .5; q = P[own]; ax = Tl[b] - H[b]; ax /= np.linalg.norm(ax); c = P[nails][np.linalg.norm(P[nails] - Tl[b], axis=1) < .022]
        tip = ((q - H[b]) @ ax).max(); core = H[b] + ax * (tip - .008); up_ = c.mean(0) - core; up_ -= ax * (up_ @ ax); up_ /= np.linalg.norm(up_)
        w = np.ptp(c @ np.cross(ax, up_)) * .98; hit = bvh.ray_cast((core + up_ * .03).tolist(), (-up_).tolist()); root = np.array(hit[0]) - ax * .004 if hit[0] else core
        K.nail(part, root, ax, up_, max(w, .0066), .0125, rng.uniform(.0055, .0125) * (.8 if f == "thumb" else 1), b, rng, .30)
    toes = np.nonzero(G[:, 2] & (P[:, 0] * sg > 0))[0]; left = set(toes.tolist())
    adj = {i: [] for i in toes}
    for a, c in edges(me):
        if a in adj and c in adj: adj[a].append(c); adj[c].append(a)
    while left:
        st = [left.pop()]; comp = list(st)
        while st:
            for u in adj[st.pop()]:
                if u in left: left.remove(u); st.append(u); comp.append(u)
        q = P[comp]
        if len(comp) < 8: continue
        c = q.mean(0); ax = c - (H["ball_" + s] + [0, 0, .012]); ax = np.array([ax[0] * .35, ax[1], 0]); ax /= np.linalg.norm(ax); w = np.ptp(q[:, 0]) * .95; hit = bvh.ray_cast((c + [0, 0, .03] - ax * .004).tolist(), (0, 0, -1))
        root = np.array(hit[0]) if hit[0] else c; n_ = np.array(hit[1]) if hit[0] else np.array([0, 0, 1.]); n_ -= ax * (n_ @ ax); n_ /= np.linalg.norm(n_)
        ax2 = ax + np.array([0, 0, -.35]); ax2 /= np.linalg.norm(ax2); K.nail(part, root, ax2, n_, w, w * .8, rng.uniform(.002, .006), "ball_" + s, rng, .2)
# strings of flesh across the torn corners of the mouth
L = P[:N0][G[:N0, 0]]; cx = (L[:, 0].max() + L[:, 0].min()) / 2; half = np.ptp(L[:, 0]) / 2; mz = (L[:, 2].max() + L[:, 2].min()) / 2
for sg in (1, -1):
    for x in (.93, .84, .76, .66)[:4 if sg > 0 else 3]:
        m = np.abs((L[:, 0] - cx) * sg / half - x) < .10; Q = L[m]
        if len(Q) < 4: continue
        m_ = (Q[:, 2].max() + Q[:, 2].min()) / 2; U_, L_ = Q[Q[:, 2] > m_], Q[Q[:, 2] <= m_]; a, b = U_[U_[:, 2].argmin()] + [0, .0015, .001], L_[L_[:, 2].argmax()] + [0, .0015, -.001]
        K.shred(part, a, b + rng.normal(0, .0015, 3), (a + b) / 2 + [-sg * .002, .003, -.002], rng.uniform(.0008, .0016), rng)
bits = part.mesh("bits", UVN, BONES)

# ---------------------------------------------------------------- the body, light
bm = bmesh.new(); bm.from_mesh(me); bm.verts.ensure_lookup_table(); keep = np.zeros(len(P), bool); keep[13380:13606] = True
bmesh.ops.delete(bm, geom=[v for v in bm.verts if not keep[v.index]], context="VERTS"); bm.to_mesh(me); bm.free()
N0 = len(mid.data.vertices); cav0 = get_attr(mid.data, "cav"); body.name = "tongue"; mid.name = "body"; select_only(mid); body.select_set(True); bpy.ops.object.join(); body = mid; me = body.data
P = co(me); n = len(P); print("MID", n, N0); kind = np.zeros(n); kind[N0:] = K.TONGUE; attr(me, "kind", kind); attr(me, "tone", np.zeros(n))
Wb = weights(body, BONES); dom = np.array(BONES)[Wb.argmax(1)]; cav = np.zeros(n)
cav[:N0] = cav0 > .5
# zones of the texture: the face gets most of it
poly = [list(p.vertices) for p in me.polygons]; C = np.array([P[f].mean(0) for f in poly]); pd = [dom[f[0]] for f in poly]; pc = np.array([cav[f].mean() > .4 for f in poly])
FACE, SCALP, HAND, FOOT, BODY, MOUTH, TNG = range(7); zone = np.full(len(poly), BODY)
for i, (d, c) in enumerate(zip(pd, C)):
    if poly[i][0] >= N0: zone[i] = TNG
    elif pc[i]: zone[i] = MOUTH
    elif d in ("head", "neck_01") and c[2] > 1.365: zone[i] = FACE if c[1] < -.040 - .02 * (c[2] > 1.60) and c[2] < 1.635 else SCALP
    elif d[:4] == "hand" or "_0" in d and d[:4] not in ("neck",) and "spine" not in d: zone[i] = HAND
    elif d[:4] in ("foot", "ball"): zone[i] = FOOT
select_only(body); bpy.context.scene.tool_settings.mesh_select_mode = (False, False, True)
bm = bmesh.new(); bm.from_mesh(me); bm.faces.ensure_lookup_table()
for e in bm.edges:
    if len(e.link_faces) == 2 and zone[e.link_faces[0].index] != zone[e.link_faces[1].index]: e.seam = True
bm.to_mesh(me); bm.free()
for z in (FACE, MOUTH, TNG):
    me.polygons.foreach_set("select", zone == z); bpy.ops.object.mode_set(mode="EDIT"); bpy.ops.uv.unwrap(method="MINIMUM_STRETCH" if z == FACE else "ANGLE_BASED", margin=.01); bpy.ops.object.mode_set(mode="OBJECT")
uv = np.zeros(len(me.loops) * 2, np.float32); me.uv_layers[0].data.foreach_get("uv", uv); uv = uv.reshape(-1, 2)
for i, p in enumerate(me.polygons): uv[list(p.loop_indices)] += [3 * zone[i], 0]
me.uv_layers[0].data.foreach_set("uv", uv.ravel())
za = me.attributes.new("zone", "FLOAT", "FACE"); za.data.foreach_set("value", zone.astype(np.float32)); zb = bits.data.attributes.new("zone", "FLOAT", "FACE"); bk = np.array([part.kind[f[0]] for f in part.F]); zb.data.foreach_set("value", (10 + bk).astype(np.float32))

# fewer triangles where nobody looks
dens = np.where(np.isin(dom, ["head"]), .005, .93); dens[cav > .5] = .9; hand = np.array(["_0" in d and d not in ("neck_01",) and "spine" not in d or d[:4] == "hand" for d in dom]); dens[hand] = .75
dens[(P[:, 2] > 1.585)] = .9; dens[np.isin(dom, ["neck_01", "clavicle_l", "clavicle_r"])] = .6; dens[(P[:, 2] < 1.25) & (P[:, 2] > .85) & (P[:, 1] < -.02) & (np.abs(P[:, 0]) < .14)] = 1; dens[N0:] = .8
dens[(P[:, 1] > .0) & (P[:, 2] > .9) & (P[:, 2] < 1.4) & (np.abs(P[:, 0]) < .15)] = .6
tris = lambda o: sum(len(p.vertices) - 2 for p in o.data.polygons)
# shoulders and hips are bent as far as they go: spread the bones' pull there
E_ = edges(me); joint = np.zeros(n)
for b_, r_ in (("upperarm_l", .10), ("upperarm_r", .10), ("thigh_l", .12), ("thigh_r", .12)): joint = np.maximum(joint, np.exp(-(np.linalg.norm(P - H[b_], axis=1) / r_) ** 2))
joint = np.clip(joint * 1.6, 0, 1) * (np.arange(n) < N0); Ws = smooth(E_, n, Wb, 30, .6); set_weights(body, BONES, Wb + (Ws - Wb) * joint[:, None]); g = body.vertex_groups.new(name="dec")
for w in np.unique(dens): g.add(np.nonzero(dens == w)[0].tolist(), float(w), "REPLACE")
modifier(body, "DECIMATE", ratio=TRIS / tris(body), use_collapse_triangulate=True, vertex_group="dec", vertex_group_factor=2.0)
Q = co(body.data); hd = Q[:, 2] > 1.40; print("LOW", tris(body), "points", len(Q), "in the head", hd.sum(), "bits", tris(bits)); body.vertex_groups.remove(body.vertex_groups["dec"])
body.data.polygons.foreach_set("use_smooth", np.ones(len(body.data.polygons), bool))

if os.environ.get("ONLY_COUNT"): sys.exit()
# ---------------------------------------------------------------- UVs
sys.argv = ["x", "--", "-", WORK]; sys.path.insert(0, os.path.join(HERE, "..", "villagers")); from build import even_islands
select_only(body); bits.select_set(True); bpy.ops.object.join(); me = body.data; body.name = "skin"
even_islands(body, UVN); z = np.zeros(len(me.polygons), np.float32); me.attributes["zone"].data.foreach_get("value", z); z = np.rint(z).astype(int)
scale = {FACE: 3.1, SCALP: .75, HAND: 1.75, FOOT: 1.35, BODY: 1.0, MOUTH: 1.1, TNG: 1.2, 10 + K.EYE: 7.0, 10 + K.TOOTH: 2.3, 10 + K.GUM: 1.6, 10 + K.NAIL: 1.9, 10 + K.SHRED: 1.4}
uv = np.zeros(len(me.loops) * 2, np.float32); lay = me.uv_layers[UVN]; lay.data.foreach_get("uv", uv); uv = uv.reshape(-1, 2)
for i, p in enumerate(me.polygons): uv[list(p.loop_indices)] *= scale[z[i]]
lay.data.foreach_set("uv", uv.ravel()); me.uv_layers.active = lay; lay.active_render = True
bpy.context.scene.tool_settings.use_uv_select_sync = True
bpy.ops.object.mode_set(mode="EDIT"); bpy.ops.mesh.select_all(action="SELECT"); bpy.ops.uv.select_all(action="SELECT"); bpy.ops.uv.pack_islands(rotate=True, margin=.003); bpy.ops.object.mode_set(mode="OBJECT")
for m in list(body.modifiers): body.modifiers.remove(m)

# ---------------------------------------------------------------- bakes
sc = bpy.context.scene; sc.render.engine = "CYCLES"; sc.cycles.device = "CPU"; sc.render.threads_mode = "FIXED"; sc.render.threads = 5; sc.render.bake.margin = 10; sc.render.bake.margin_type = "EXTEND"; sc.cycles.use_denoising = False
sc.world = sc.world or bpy.data.worlds.new("w"); sc.world.light_settings.distance = .06; maps = {}
for o in bpy.data.objects: o.hide_render = o not in (body, hi)
mat = bpy.data.materials.new("low"); mat.use_nodes = True; me.materials.clear(); me.materials.append(mat); nt = mat.node_tree; N = nt.nodes; tex = N.new("ShaderNodeTexImage"); N.active = tex; tex.select = True
out = N["Material Output"]; em = N.new("ShaderNodeEmission")
hm = bpy.data.materials.new("hi"); hm.use_nodes = True; hi.data.materials.clear(); hi.data.materials.append(hm); hn = hm.node_tree; hem = hn.nodes.new("ShaderNodeEmission"); ho = hn.nodes["Material Output"]


def bake(kind, label, samples, target, ch=3, **kw):
    t0 = time.time(); img = bpy.data.images.new(label, RES, RES, float_buffer=True, alpha=True, is_data=True); img.generated_color = (0, 0, 0, 0)
    for m in target.data.materials: m.node_tree.nodes.active.image = img
    sc.cycles.samples = samples; bpy.ops.object.bake(type=kind, use_clear=True, **kw); a = np.empty(RES * RES * 4, np.float32); img.pixels.foreach_get(a); bpy.data.images.remove(img)
    a = a.reshape(RES, RES, 4); print("bake", label, round(time.time() - t0, 1)); maps[label] = a[:, :, :ch].astype(np.float32 if label == "pos" else np.float16).copy(); maps[label + "_on"] = np.abs(a[:, :, :3]).max(2) > 1e-6; return a


def of(tree, dst, *names):
    c = tree.nodes.new("ShaderNodeCombineXYZ")
    for i, a in enumerate(names): at = tree.nodes.new("ShaderNodeAttribute"); at.attribute_name = a; tree.links.new(at.outputs["Fac"], c.inputs[i])
    tree.links.new(c.outputs[0], dst.inputs[0])


nt.links.new(em.outputs[0], out.inputs[0]); select_only(body); hi.hide_render = True
geo = N.new("ShaderNodeNewGeometry"); nt.links.new(geo.outputs["Position"], em.inputs[0]); bake("EMIT", "pos", 1, body); nt.links.new(geo.outputs["Normal"], em.inputs[0]); bake("EMIT", "nrm", 1, body)
of(nt, em, "kind", "tone"); bake("EMIT", "kind", 1, body)
bake("AO", "ao_low", 24, body, 1)
# the skin alone looks at the fine mesh
low = body.copy(); low.data = me.copy(); bpy.context.collection.objects.link(low); low.data.materials.clear(); lm = mat.copy(); low.data.materials.append(lm); lm.node_tree.nodes.active = [x for x in lm.node_tree.nodes if x.type == "TEX_IMAGE"][0]
kd = get_attr(low.data, "kind"); bm = bmesh.new(); bm.from_mesh(low.data); bm.verts.ensure_lookup_table(); bmesh.ops.delete(bm, geom=[bm.verts[i] for i in np.nonzero(kd > .5)[0]], context="VERTS"); bm.to_mesh(low.data); bm.free()
body.hide_render = True; hi.hide_render = False; select_only(low); hi.select_set(True); far = dict(use_selected_to_active=True, cage_extrusion=.006, max_ray_distance=.014)
bake("NORMAL", "normal", 1, low, **far); bake("AO", "ao", 40, low, 1, **far)
hn.links.new(hem.outputs[0], ho.inputs[0])
for lab, names in (("m1", ("bone", "hollow", "hollow")), ("m2", ("tear", "knuckle", "socket")), ("m3", ("cav", "m_lips", "m_scalp"))): of(hn, hem, *names); bake("EMIT", lab, 1, low, **far)
bpy.data.objects.remove(low)
mouth = np.array([cx, L[:, 1].min(), mz]); np.savez(f"{WORK}/skin_maps.npz", eye_l=EYE["l"], eye_r=EYE["r"], mouth=mouth, half=half, tall=np.ptp(L[:, 2]) / 2, bones=np.array(BONES), heads=np.array([H[b] for b in BONES]), tails=np.array([Tl[b] for b in BONES]), **maps)
bpy.data.objects.remove(hi); body.hide_render = False
m = body.modifiers.new("Armature", "ARMATURE"); m.object = rig
bpy.ops.wm.save_as_mainfile(filepath=f"{WORK}/low.blend"); print("DONE", tris(body))
if len(A) > 2:
    clay(body); studio(14); shoot(f"{WORK}/l", {"face": ((.10, -.60, 1.51), (0, -.05, 1.505), 58, 800, 900), "mouth": ((.03, -.36, 1.47), (0, -.09, 1.47), 70, 800, 700), "hand": (H["hand_l"] + [.18, -.14, .32], H["hand_l"] + [.03, -.08, -.05], 50, 700, 800), "foot": (H["foot_l"] + [.25, -.42, .30], H["foot_l"] + [0, -.08, .02], 50, 620, 700)})
