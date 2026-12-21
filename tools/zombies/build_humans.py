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

argv = sys.argv[sys.argv.index("--") + 1:]
WHICH, WORK = argv[0], argv[1]
RES = int(argv[2]) if len(argv) > 2 else 2048
os.makedirs(WORK, exist_ok=True)

bpy.ops.preferences.addon_enable(module="bl_ext.user_default.mpfb")
from bl_ext.user_default.mpfb.services.humanservice import HumanService
from bl_ext.user_default.mpfb.services.targetservice import TargetService
from bl_ext.user_default.mpfb.services.locationservice import LocationService

TARGETS = LocationService.get_mpfb_data("targets")

GAUNT = {
    "expression/units/caucasian/mouth-open": 0.55,
    "expression/units/caucasian/mouth-retraction": 0.35,
    "expression/units/caucasian/eyebrows-left-down": 0.6,
    "expression/units/caucasian/eyebrows-right-down": 0.5,
    "expression/units/caucasian/nose-compression": 0.35,
    "eyes/l-eye-push1-in": 0.5, "eyes/r-eye-push1-in": 0.5,
    "eyes/l-eye-bag-incr": 0.8, "eyes/r-eye-bag-incr": 0.7,
    "cheek/l-cheek-volume-decr": 0.95, "cheek/r-cheek-volume-decr": 0.95,
    "cheek/l-cheek-bones-incr": 0.5, "cheek/r-cheek-bones-incr": 0.5,
    "head/head-fat-decr": 0.8, "head/head-age-incr": 0.5,
    "forehead/forehead-temple-decr": 0.6,
}

CHARS = {
    # shirt: sleeve = fraction of the arm covered (0 none .. 2 = to the wrist); hem lengths in metres
    "farmer": dict(gender=1.0, age=0.72, muscle=0.45, weight=0.42, height=0.55, prop=0.5,
                   race=dict(asian=0, caucasian=1, african=0), targets={"nose/nose-hump-incr": 0.6},
                   sleeve=1.75, shirt=True, legs=1.9, boots=True, seed=3),
    "woman": dict(gender=0.0, age=0.58, muscle=0.35, weight=0.33, height=0.52, prop=0.5,
                  race=dict(asian=0.2, caucasian=0.8, african=0), targets={},
                  sleeve=0.75, shirt=True, legs=1.55, boots=True, seed=11),
    "heavy": dict(gender=1.0, age=0.66, muscle=0.5, weight=0.88, height=0.6, prop=0.4,
                  race=dict(asian=0, caucasian=0.7, african=0.3), targets={"cheek/l-cheek-volume-decr": 0.3},
                  sleeve=0.55, shirt=True, legs=1.9, boots=True, seed=23),
    "lean": dict(gender=1.0, age=0.5, muscle=0.62, weight=0.2, height=0.5, prop=0.6,
                 race=dict(asian=0.3, caucasian=0.7, african=0), targets={"torso/torso-scale-depth-decr": 0.3},
                 sleeve=0, shirt=False, legs=1.3, boots=False, seed=37),
}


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


def decimate(ob, tris):
    n = sum(len(p.vertices) - 2 for p in ob.data.polygons)
    if n <= tris: return
    m = ob.modifiers.new("dec", "DECIMATE"); m.ratio = tris / n; m.use_collapse_triangulate = True
    with bpy.context.temp_override(object=ob, active_object=ob, selected_objects=[ob]):
        while ob.modifiers[0].name != "dec":
            bpy.ops.object.modifier_move_up(modifier="dec")
        bpy.ops.object.modifier_apply(modifier="dec")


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

    kinds = np.zeros(len(P), np.float32)                 # 0 skin 1 eye 2 teeth 3 tongue
    for g, k in (("helper-l-eye", 1), ("helper-r-eye", 1), ("helper-upper-teeth", 2), ("helper-lower-teeth", 2), ("helper-tongue", 3)):
        kinds[group_mask(body, g)] = k
    isbody = group_mask(body, "body")
    for g, a in (("scalp", "scalp"), ("lips", "lips"), ("fingernails", "nails"), ("toenails", "nails")):
        m = group_mask(body, g)
        old = np.zeros(len(P), np.float32)
        if body.data.attributes.get(a): body.data.attributes[a].data.foreach_get("value", old)
        set_attr(body, a, np.maximum(old, m))
    set_attr(body, "kind", kinds)
    eyes = {}
    for s in "lr":
        q = P[group_mask(body, f"helper-{s}-eye")]
        eyes[s] = (q.max(0) + q.min(0)) / 2
        eyes[s + "r"] = (q[:, 0].max() - q[:, 0].min()) / 2
    lips = P[group_mask(body, "lips")]
    mouth = lips.mean(0)

    # dominant-bone regions
    names = [g.name for g in body.vertex_groups]
    dom = np.full(len(P), "", object); best = np.zeros(len(P))
    bones = set(H)
    for v in body.data.vertices:
        for e in v.groups:
            n = names[e.group]
            if n in bones and e.weight > best[v.index]:
                best[v.index] = e.weight; dom[v.index] = n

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
    region["trousers"] = isbody & ((leg & (legf < c["legs"] + nz * 0.12)) | (pel & (P[:, 2] < waist + 0.015)))
    armf = np.zeros(len(P))
    for s in "lr":
        ua = np.array([d == f"upperarm_{s}" for d in dom]); la = np.array([d == f"lowerarm_{s}" for d in dom])
        armf[ua] = np.clip(along(P[ua], H[f"upperarm_{s}"], H[f"lowerarm_{s}"]), 0, 1)
        armf[la] = 1 + np.clip(along(P[la], H[f"lowerarm_{s}"], H[f"hand_{s}"]), 0, 1)
    arm = np.array([d.startswith(("upperarm", "lowerarm")) for d in dom])
    tor = np.array([d.startswith(("spine", "clavicle", "pelvis")) for d in dom])
    neckz = H["neck_01"][2] - 0.012 + 0.10 * (P[:, 1] - H["neck_01"][1])
    if c["shirt"]:
        region["shirt"] = isbody & ((tor & (P[:, 2] > waist - 0.10 + nz * 0.05) & (P[:, 2] < neckz)) | (arm & (armf < c["sleeve"] + nz * 0.15)))
    if c["boots"]:
        region["boots"] = isbody & leg & (legf > 1.62)

    parts = []
    spec = dict(trousers=(0.015, 8, 0.014, 0.6, 0.010), shirt=(0.022, 10, 0.018, 0.7, 0.014), boots=(0.021, 26, 0.002, 0.0, 0.0))
    cover = np.zeros(len(P), bool)
    for k, sel in region.items():
        off, sm, wr, tear, drape = spec[k]
        g = garment(body, "g_" + k, sel, off, sm, wr, c["seed"] + len(parts), tear, drape, waist + 0.2 if k == "shirt" else 9.0)
        set_attr(g, "garment", np.full(len(g.data.vertices), {"shirt": 1, "trousers": 2, "boots": 3}[k]))
        parts.append(g); cover |= sel
        print("GARMENT", k, len(g.data.polygons))

    # skin under the clothes stays (it shows through tears) but as a separate, much coarser piece
    hidden = cover & isbody
    if c["boots"]: hidden &= legf < 1.8
    under = duplicate(body, "under")
    ring = hidden.copy()
    for f in body.data.polygons:
        vs = list(f.vertices)
        if hidden[vs].any(): ring[vs] = True
    keep_verts(under, ring & isbody)
    keep_verts(body, (isbody & ~cover) | (kinds > 0))
    decimate(under, 2200)

    # tris: face and hands keep the most
    decimate(body, 9000 if c["shirt"] else 11500)
    select_only(body, under); bpy.ops.object.join()
    for g in parts:
        decimate(g, {"g_shirt": 2600, "g_trousers": 2300, "g_boots": 900}[g.name])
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
        if ob is body:
            uv = ob.data.uv_layers.active.data
            headz = H["neck_01"][2] + 0.05
            for p in ob.data.polygons:
                z = p.center.z
                s = 1.9 if z > headz else 1.0
                if s != 1.0:
                    for li in p.loop_indices: uv[li].uv *= s
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.uv.select_all(action="SELECT")
        bpy.ops.uv.pack_islands(rotate=True, margin=0.004)
        bpy.ops.object.mode_set(mode="OBJECT")

    # -------- bake position, AO and masks
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"; sc.cycles.device = "CPU"; sc.render.threads_mode = "FIXED"; sc.render.threads = 4
    sc.render.bake.margin = 12
    maps = {}
    for ob, key, res in ((body, "skin", RES), (cloth, "cloth", RES // 2)):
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
            maps[f"{key}_{label}"] = a.reshape(res, res, 4)[:, :, :3].astype(np.float32)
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
            at = N.new("ShaderNodeAttribute"); at.attribute_name = "kind"
            nt.links.new(at.outputs["Fac"], em.inputs[0]); bake("EMIT", "kind", 1)
        ao = N.new("ShaderNodeBsdfDiffuse"); nt.links.new(ao.outputs[0], out.inputs[0])
        bpy.context.scene.world = bpy.context.scene.world or bpy.data.worlds.new("w")
        bake("AO", "ao", 24)
        print("BAKED", key)
    np.savez(os.path.join(WORK, name + "_maps.npz"), eye_l=eyes["l"], eye_r=eyes["r"], eye_rad=eyes["lr"], mouth=mouth,
             head=H["head"], neck=H["neck_01"], hand_l=H["hand_l"], hand_r=H["hand_r"], waist=waist, seed=c["seed"], **maps)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(WORK, name + ".blend"))
    print("DONE", name, "skin tris", sum(len(p.vertices) - 2 for p in body.data.polygons), "cloth tris", sum(len(p.vertices) - 2 for p in cloth.data.polygons))


for n, c in CHARS.items():
    if WHICH in ("all", n): build(n, c)
