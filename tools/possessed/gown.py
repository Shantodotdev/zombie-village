"""
The possessed woman, stage 5: what is left of her nightgown. A shell of the body with a skirt sewn on, ripped into strips at
the hem and open down the back, is really hung (cloth simulation) while the skeleton goes from standing into each of her two
poses. The result is taken back to the rest pose: the basis is the gown clinging to her, the shape key "hang" the gown as it
falls in that pose. Saves <work>/gown.blend and <work>/cloth_maps.npz.

  blender -b --python tools/possessed/gown.py -- <work> [resolution]
"""
import os, sys; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *
import bmesh, time
from mathutils import Matrix, Quaternion
from mathutils.bvhtree import BVHTree
sys.path.insert(0, os.path.join(HERE, "..", "villagers"))
import noise3

A = args(); WORK = A[0]; RES = int(A[1]) if len(A) > 1 else 2048; TRIS = 5600
bpy.ops.wm.open_mainfile(filepath=f"{WORK}/low.blend")
skin, rig = bpy.data.objects["skin"], bpy.data.objects["Armature"]
with bpy.data.libraries.load(f"{WORK}/sculpt.blend") as (a, b): b.objects = ["mid"]
src = b.objects[0]; bpy.context.collection.objects.link(src)
for m in list(src.modifiers): src.modifiers.remove(m)
src.parent = None
MATS, BONES = poses(f"{WORK}/poses.json"); H = {b.name: np.array(b.head_local) for b in rig.data.bones}
fb = lambda P, f, s=0, o=3: noise3.fbm(P.astype(np.float32), (f,) * 3, s, o)

# ---------------------------------------------------------------- the pattern: a shell of the trunk
P = co(src.data); N = normals(src.data); Wb = weights(src, BONES); n = len(P); E = edges(src.data)
armw = Wb[:, [BONES.index(b) for b in BONES if b.startswith(("upperarm", "lowerarm", "hand"))]].sum(1); ax = np.abs(P[:, 0]); z = P[:, 2]; ragged = (fb(P, 60, 3) - .5)
ZC = .895                                                                            # where shell and skirt meet
front = P[:, 1] < -.035
top = np.where(front, 1.262 + .085 * ss(.045, .095, ax), 1.40) + ragged * .020
gap = np.where(front, 0, .105 * ss(1.02, 1.20, z) * ss(1.45, 1.30, z) + .0)           # open down the back, from the neck to the waist
keep = (z > ZC - .02) & (z < top) & (armw < .30 + ragged * .3) & (ax < .150) & (ax > gap + ragged * .05 * (gap > 0)) & (z < 1.42) & (np.isin(Wb.argmax(1), [BONES.index(b) for b in ("pelvis", "spine_01", "spine_02", "spine_03", "clavicle_l", "clavicle_r", "thigh_l", "thigh_r", "neck_01", "upperarm_l", "upperarm_r")]))
bm = bmesh.new(); bm.from_mesh(src.data); bm.verts.ensure_lookup_table(); bmesh.ops.delete(bm, geom=[v for v in bm.verts if not keep[v.index]], context="VERTS")
bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(0, 0, ZC), plane_no=(0, 0, -1), clear_outer=True)
seen, best = set(), []
for v in bm.verts:                                                                    # the biggest piece only
    if v in seen: continue
    st, comp = [v], [v]; seen.add(v)
    while st:
        for e in st.pop().link_edges:
            for u in e.verts:
                if u not in seen: seen.add(u); st.append(u); comp.append(u)
    if len(comp) > len(best): best = comp
bmesh.ops.delete(bm, geom=[v for v in bm.verts if v not in set(best)], context="VERTS")
for v in bm.verts: v.co += v.normal * .0065
# the skirt: the lower edge drawn down and out
low = [e for e in bm.edges if e.is_boundary and all(abs(v.co.z - ZC) < .012 for v in e.verts)]; print("waist edges", len(low))
c = np.array([0, -.03]); ROWS, DROP = 50, .50; ring = low
wide = lambda t: 1.0 + .42 * t ** .8
base = {}
for r in range(1, ROWS + 1):
    g = bmesh.ops.extrude_edge_only(bm, edges=ring); vs = [v for v in g["geom"] if isinstance(v, bmesh.types.BMVert)]; ring = [e for e in g["geom"] if isinstance(e, bmesh.types.BMEdge)]
    t = r / ROWS
    for v in vs:
        o = [e.other_vert(v) for e in v.link_edges if e.other_vert(v) not in vs][0]; b0 = base.get(o, (o.co.x, o.co.y)); base[v] = b0; d = np.array(b0) - c; k = wide(t); hull = d / (np.linalg.norm(d) + 1e-9); q = c + d * k + hull * .012 * t
        v.co = (q[0], q[1], ZC - DROP * t)
bm.normal_update(); bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
gm = bpy.data.meshes.new("gown"); bm.to_mesh(gm); bm.free(); gown = bpy.data.objects.new("gown", gm); bpy.context.collection.objects.link(gown)
for u in list(gm.uv_layers): gm.uv_layers.remove(u)
# even the shell out: cloth does not follow every rib
P = co(gm); E = edges(gm); n = len(P); edge = np.zeros(n); cnt = {}
for p in gm.polygons:
    for k in p.edge_keys: cnt[k] = cnt.get(k, 0) + 1
bd = np.array([k for k, v in cnt.items() if v == 1]); edge[bd.ravel()] = 1; Q = smooth(E, n, P, 14, .5); P = np.where(edge[:, None] > 0, P, Q); P = P + normals(gm) * .002 * (1 - edge)[:, None]; set_co(gm, P)
# rips: up from the hem between columns, some long
rng = np.random.default_rng(4); th = np.arctan2(P[:, 0], -(P[:, 1] + .03)); cut = [(a, h) for a, h in zip(np.linspace(-np.pi, np.pi, 17)[:-1] + rng.uniform(-.12, .12, 16), rng.choice([.05, .08, .12, .17, .23, .30], 16))] + [(1.50, .60), (-1.62, .60)]      # and open to the hip at both sides, where the legs come out
bm = bmesh.new(); bm.from_mesh(gm); bm.verts.ensure_lookup_table(); sel = []
for a, h in cut:
    h = min(h, .24) if abs(a) < 1.0 or abs(a) > 2.4 else h                             # never as high as the hips in front and behind
    for e in bm.edges:
        v0, v1 = e.verts
        if v0.is_boundary and v1.is_boundary and False: continue
        zz = max(v0.co.z, v1.co.z); t0, t1 = (np.arctan2(v.co.x, -(v.co.y + .03)) for v in e.verts)
        if zz < ZC - DROP + h and abs(v0.co.z - v1.co.z) > .5 * e.calc_length():
            wob = a + .05 * np.sin(zz * 40 + a * 7); d0 = (t0 - wob + np.pi) % (2 * np.pi) - np.pi
            if abs(d0) < .024 and e not in sel: sel.append(e)
bmesh.ops.split_edges(bm, edges=sel); bm.to_mesh(gm); bm.free()
P = co(gm); n = len(P); print("GOWN", n, "ripped", len(sel))
# UVs: front and back, from the pattern
E = edges(gm); me = gm; select_only(gown); fr = np.array([np.mean([P[i][1] for i in p.vertices]) < -.030 + .0 for p in me.polygons])
bm = bmesh.new(); bm.from_mesh(me); bm.faces.ensure_lookup_table()
for e in bm.edges:
    if len(e.link_faces) == 2 and fr[e.link_faces[0].index] != fr[e.link_faces[1].index]: e.seam = True
bm.to_mesh(me); bm.free(); me.uv_layers.new(name=skin.data.uv_layers[0].name); bpy.context.scene.tool_settings.mesh_select_mode = (False, False, True)
bpy.ops.object.mode_set(mode="EDIT"); bpy.ops.mesh.select_all(action="SELECT"); bpy.ops.uv.unwrap(method="CONFORMAL", margin=.01); bpy.ops.uv.select_all(action="SELECT"); bpy.ops.uv.average_islands_scale(); bpy.ops.uv.pack_islands(rotate=False, margin=.012); bpy.ops.object.mode_set(mode="OBJECT")
RESTP = P.copy(); tri = [p.vertices[:] for p in me.polygons]
bk = BVHTree.FromPolygons(co(skin.data).tolist(), [p.vertices[:] for p in skin.data.polygons]); skw = weights(skin, BONES); sk0 = co(skin.data); skf = [p.vertices[:] for p in skin.data.polygons]; skk = get_attr(skin.data, "kind") < .5
noarm = np.array([0. if b.startswith(("upperarm", "lowerarm", "hand", "head", "neck", "calf", "foot", "ball", "index", "middle", "ring", "pinky", "thumb", "Root")) else 1. for b in BONES])


parent = {b.name: b.parent.name for b in rig.data.bones if b.parent}; girth = lambda M: full(sk0, skw, M, BONES, H, parent)


def near_weights(Q, S):
    """Weights of the nearest skin for the points Q, for skin at S; arms and head do not pull on the gown."""
    t = BVHTree.FromPolygons(S.tolist(), skf); W = np.zeros((len(Q), len(BONES)), np.float32); D = np.zeros(len(Q))
    w2 = skw.copy()
    for s in "lr":                                                                    # the shoulder strap goes with the collar bone, the knee with the thigh
        w2[:, BONES.index("clavicle_" + s)] += w2[:, BONES.index("upperarm_" + s)]; w2[:, BONES.index("thigh_" + s)] += w2[:, BONES.index("calf_" + s)]
    w2 *= noarm; w2 /= np.maximum(w2.sum(1, keepdims=True), 1e-6)
    for i, q in enumerate(Q.tolist()):
        _, _, f, d = t.find_nearest(q); W[i] = w2[list(skf[f])].mean(0); D[i] = d
    return W, D


import heapq
cnt = {}
for p in gm.polygons:
    for k in p.edge_keys: cnt[k] = cnt.get(k, 0) + 1
far = np.full(n, .3); heap = []
for k, v in cnt.items():
    if v == 1:
        for i in k: far[i] = 0; heap.append((0., i))
near_ = [[] for _ in range(n)]
for a, c_ in E.tolist(): l = float(np.linalg.norm(RESTP[a] - RESTP[c_])); near_[a].append((c_, l)); near_[c_].append((a, l))
heapq.heapify(heap)
while heap:
    d, v = heapq.heappop(heap)
    if d > far[v]: continue
    for u, l in near_[v]:
        if d + l < far[u]: far[u] = d + l; heapq.heappush(heap, (d + l, u))
attr(gm, "border", far)

W0, _ = near_weights(RESTP, sk0); W0 = smooth(E, n, W0, 20, .6); zz = RESTP[:, 2]
hang = ss(ZC + .02, ZC - .10, zz)                                                    # the skirt is carried by the hips
pel = np.zeros(len(BONES)); pel[BONES.index("pelvis")] = 1; W0 = W0 * (1 - hang[:, None]) + pel * hang[:, None]

# ---------------------------------------------------------------- hung in each pose
bpy.context.view_layer.objects.active = rig; bpy.ops.object.mode_set(mode="POSE"); sc = bpy.context.scene; F0, F1, F2 = 1, 52, 92


def key(mats):
    """The rig goes from rest at F0 to the pose at F1."""
    rig.animation_data_clear()
    for b in rig.pose.bones: b.rotation_mode = "QUATERNION"; b.matrix_basis = Matrix(); b.keyframe_insert("rotation_quaternion", frame=F0); b.keyframe_insert("location", frame=F0)
    want = {b: mats[i] @ np.array(rig.data.bones[b].matrix_local) for i, b in enumerate(BONES)}
    done = {}
    for b in rig.data.bones:                                                         # parents come first
        m = want[b.name] if b.name in want else np.array(b.matrix_local); done[b.name] = m; pb = rig.pose.bones[b.name]
        if b.parent: loc = np.linalg.inv(np.linalg.inv(np.array(b.parent.matrix_local)) @ np.array(b.matrix_local)) @ np.linalg.inv(done[b.parent.name]) @ m
        else: loc = np.linalg.inv(np.array(b.matrix_local)) @ m
        l, q, _ = Matrix(loc.tolist()).decompose(); pb.location = l; pb.rotation_quaternion = q; pb.scale = (1, 1, 1); pb.keyframe_insert("rotation_quaternion", frame=F1); pb.keyframe_insert("location", frame=F1)


bpy.ops.object.mode_set(mode="OBJECT")
col = skin.copy(); col.data = skin.data.copy(); col.name = "collider"; bpy.context.collection.objects.link(col); bm = bmesh.new(); bm.from_mesh(col.data); bm.verts.ensure_lookup_table(); bmesh.ops.delete(bm, geom=[bm.verts[i] for i in np.nonzero(~skk)[0]], context="VERTS"); bm.to_mesh(col.data); bm.free()
if not any(m.type == "ARMATURE" for m in col.modifiers): col.modifiers.new("Armature", "ARMATURE").object = rig
cm = col.modifiers.new("col", "COLLISION"); col.collision.thickness_outer = .004; col.collision.cloth_friction = 25
floor = bpy.data.meshes.new("floor"); floor.from_pydata([(-3, -3, 0), (3, -3, 0), (3, 3, 0), (-3, 3, 0)], [], [(0, 1, 2, 3)]); fo = bpy.data.objects.new("floor", floor); bpy.context.collection.objects.link(fo); fo.modifiers.new("col", "COLLISION")
result = {}; half = ax
for name, pz in (("spider", "spiderIdle@0"), ("bridge", "bridgeIdle@0")):
    t0 = time.time(); key(MATS[pz]); sim = gown.copy(); sim.data = gown.data.copy(); bpy.context.collection.objects.link(sim); set_weights(sim, BONES, W0)
    x, y = np.abs(RESTP[:, 0]), RESTP[:, 1]; pin = np.maximum(ss(1.300, 1.325, zz), .30 * ss(.90, 1.0, zz) * ss(.0, .05, y)); pin = np.maximum(pin, .05 * ss(.88, .95, zz) * ss(-.10, -.02, y)); g = sim.vertex_groups.new(name="pin")
    for i, w in enumerate(pin): g.add([i], float(w), "REPLACE") if w > 0 else None
    sim.modifiers.new("Armature", "ARMATURE").object = rig; m = sim.modifiers.new("cloth", "CLOTH"); s = m.settings
    s.quality = 9; s.mass = .22; s.tension_stiffness = 16; s.compression_stiffness = 12; s.shear_stiffness = 4; s.bending_stiffness = .12; s.air_damping = 1.5; s.tension_damping = 8; s.compression_damping = 8; s.shear_damping = 5; s.vertex_group_mass = "pin"; s.pin_stiffness = .8; s.shrink_min = -.07
    m.collision_settings.distance_min = .004; m.collision_settings.collision_quality = 5; m.collision_settings.use_self_collision = False; m.point_cache.frame_start = F0; m.point_cache.frame_end = F2
    for f in range(F0, F2 + 1): sc.frame_set(f)
    dg = bpy.context.evaluated_depsgraph_get(); q = np.empty(n * 3); sim.evaluated_get(dg).data.vertices.foreach_get("co", q); Q = q.reshape(-1, 3); S = girth(MATS[pz])
    ev = col.evaluated_get(dg); cq = np.empty(len(ev.data.vertices) * 3); ev.data.vertices.foreach_get("co", cq); print(name, "rig agrees with the game to", round(float(np.abs(cq.reshape(-1, 3) - pose(sk0, skw, MATS[pz])[skk]).max()), 4), "time", round(time.time() - t0))
    # out of the skin where the simulation left a point inside
    t = BVHTree.FromPolygons(S.tolist(), skf); inside = 0
    for i, p in enumerate(Q.tolist()):
        hit, nn, _, d = t.find_nearest(p)
        if hit is not None and d < .05 and (Vector(p) - hit).dot(nn) < .0035: Q[i] = np.array(hit + nn * .0045); inside += 1
    print(name, "pushed out", inside, "lowest", Q[:, 2].min().round(3)); Q[:, 2] = np.maximum(Q[:, 2], .006)
    W, D = near_weights(Q, S); keepw = ss(.05, .008, D)[:, None] * hang[:, None]; W = smooth(E, n, W0 * (1 - .55 * keepw) + W * .55 * keepw, 24, .6); W[W < .03] = 0; o_ = np.argsort(-W, 1); np.put_along_axis(W, o_[:, 4:], 0, 1); W /= W.sum(1, keepdims=True)
    result[name] = (Q.copy(), W); bpy.data.objects.remove(sim)

# ---------------------------------------------------------------- few triangles, and the folds as a normal map
light = gown.copy(); light.data = gown.data.copy(); light.name = "cloth"; bpy.context.collection.objects.link(light); modifier(light, "TRIANGULATE"); T0 = len(light.data.polygons); modifier(light, "DECIMATE", ratio=TRIS / T0, use_collapse_triangulate=True)
L = co(light.data); print("CLOTH", len(light.data.polygons)); rb = BVHTree.FromPolygons(RESTP.tolist(), tri); from mathutils.interpolate import poly_3d_calc
at = []
for p in L.tolist():
    hit, _, f, _ = rb.find_nearest(p); at.append((tri[f], poly_3d_calc([Vector(RESTP[i]) for i in tri[f]], hit)))
take = lambda X: np.array([sum(X[i] * w for i, w in zip(t, ws)) for t, ws in at])
sc.render.engine = "CYCLES"; sc.cycles.device = "CPU"; sc.render.threads_mode = "FIXED"; sc.render.threads = 5; sc.render.bake.margin = 8; sc.render.bake.margin_type = "EXTEND"; sc.world = sc.world or bpy.data.worlds.new("w"); sc.world.light_settings.distance = .12
for o in bpy.data.objects: o.hide_render = True
mat = bpy.data.materials.new("c"); mat.use_nodes = True; nt = mat.node_tree; tex = nt.nodes.new("ShaderNodeTexImage"); nt.nodes.active = tex; em = nt.nodes.new("ShaderNodeEmission"); geo = nt.nodes.new("ShaderNodeNewGeometry"); maps = {}


def bake(kind, label, samples, ch=3, **kw):
    img = bpy.data.images.new(label, RES, RES, float_buffer=True, alpha=True, is_data=True); img.generated_color = (0, 0, 0, 0); tex.image = img; sc.cycles.samples = samples; bpy.ops.object.bake(type=kind, use_clear=True, **kw)
    a = np.empty(RES * RES * 4, np.float32); img.pixels.foreach_get(a); bpy.data.images.remove(img); maps[label] = a.reshape(RES, RES, 4)[:, :, :ch].astype(np.float32 if "pos" in label else np.float16)


gown.data.materials.clear(); gown.data.materials.append(bpy.data.materials.new("h")); out = []
gown.data.polygons.foreach_set("use_smooth", np.ones(len(gown.data.polygons), bool)); set_co(gown.data, RESTP)
for name, (Q, W) in result.items():
    lo = light.copy(); lo.data = light.data.copy(); lo.name = "cloth_" + name; bpy.context.collection.objects.link(lo); lo.data.materials.clear(); lo.data.materials.append(mat); lo.data.polygons.foreach_set("use_smooth", np.ones(len(lo.data.polygons), bool))
    if not maps.get("pos") is not None:
        lo.hide_render = False; select_only(lo); lk = nt.links.new(geo.outputs["Position"], em.inputs[0]); l2 = nt.links.new(em.outputs[0], nt.nodes["Material Output"].inputs[0]); bake("EMIT", "pos", 1); nt.links.new(geo.outputs["Normal"], em.inputs[0]); bake("EMIT", "nrm", 1)
        hm = gown.data.materials[0]; hm.use_nodes = True; hn = hm.node_tree; e2 = hn.nodes.new("ShaderNodeEmission"); at2 = hn.nodes.new("ShaderNodeAttribute"); at2.attribute_name = "border"; hn.links.new(at2.outputs["Fac"], e2.inputs[0]); hn.links.new(e2.outputs[0], hn.nodes["Material Output"].inputs[0])
        gown.hide_render = False; gown.select_set(True); bake("EMIT", "border", 1, use_selected_to_active=True, cage_extrusion=.012, max_ray_distance=.03); hn.links.new(hn.nodes["Principled BSDF"].outputs[0], hn.nodes["Material Output"].inputs[0])
    Ql, Wl = take(Q), take(W); hi = gown; set_co(hi.data, Q); set_co(lo.data, Ql); hi.hide_render = lo.hide_render = False; select_only(lo); hi.select_set(True)
    bake("NORMAL", "normal_" + name, 1, use_selected_to_active=True, cage_extrusion=.012, max_ray_distance=.03)
    body = bpy.data.objects.new("b", skin.data.copy()); bpy.context.collection.objects.link(body); body.modifiers.clear(); set_co(body.data, girth(MATS["spiderIdle@0" if name == "spider" else "bridgeIdle@0"])); body.hide_render = True
    bake("AO", "ao_" + name, 32, 1, use_selected_to_active=True, cage_extrusion=.012, max_ray_distance=.03)
    M_ = MATS["spiderIdle@0" if name == "spider" else "bridgeIdle@0"]; set_weights(lo, BONES, Wl); Wl = weights(lo, BONES); R = unpose(Ql, Wl, M_); err = np.linalg.norm(pose(R, Wl, M_) - Ql, axis=1).max(); print(name, "back at rest", R.min(0).round(2), R.max(0).round(2), "error", err)
    set_co(lo.data, L); lo.shape_key_add(name="Basis"); k = lo.shape_key_add(name="hang"); k.data.foreach_set("co", R.astype(np.float32).ravel()); k.value = 0
    lo.modifiers.new("Armature", "ARMATURE").object = rig; hi.hide_render = lo.hide_render = True; out.append(lo); bpy.data.objects.remove(body)
np.savez(f"{WORK}/cloth_maps.npz", **maps)
rig.animation_data_clear(); sc.frame_set(1)
skin.shape_key_add(name="Basis")                                                     # shoulders and hips keep their girth in each pose
for name in ("spider", "bridge"):
    M_ = MATS[name + "Idle@0"]; R = unpose(girth(M_), skw, M_); d = np.linalg.norm(R - sk0, axis=1); print("skin", name, "corrected by", d.max().round(3)); R = sk0 + (R - sk0) * np.minimum(1, .09 / np.maximum(d, 1e-9))[:, None]; k = skin.shape_key_add(name=name); k.data.foreach_set("co", R.astype(np.float32).ravel()); k.value = 0
for b in rig.pose.bones: b.matrix_basis = Matrix()
for o in list(bpy.data.objects):
    if o not in out and o not in (rig, skin): bpy.data.objects.remove(o)
for o in out + [skin]: o.hide_render = False
bpy.ops.wm.save_as_mainfile(filepath=f"{WORK}/gown.blend"); print("DONE")
