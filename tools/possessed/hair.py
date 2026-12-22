"""
The possessed woman, stage 6: long wet hair as cards, grown from the scalp and let fall by its own weight in each of her two
poses over skull, face, shoulders and ground, then taken back to the rest pose. The roots go with the head, the ends
with the neck: when the head jerks about, long hair does not.
Adds hair_spider and hair_bridge to <work>/gown.blend and saves <work>/all.blend.

  blender -b --python tools/possessed/hair.py -- <work>
"""
import os, sys; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *
from mathutils.bvhtree import BVHTree
from strands import COL

WORK = args()[0]; bpy.ops.wm.open_mainfile(filepath=f"{WORK}/gown.blend"); skin, rig = bpy.data.objects["skin"], bpy.data.objects["Armature"]
with bpy.data.libraries.load(f"{WORK}/sculpt.blend") as (a, b): b.objects = ["mid"]
mid = b.objects[0]; MP, MN = co(mid.data), normals(mid.data); sc = weights(mid, ["scalp"])[:, 0] > .55
MATS, BONES = poses(f"{WORK}/poses.json", {b.name: np.array(b.head_local) for b in rig.data.bones}); HEAD = BONES.index("head"); P0, W0 = co(skin.data), weights(skin, BONES); F = [p.vertices[:] for p in skin.data.polygons]; UVN = skin.data.uv_layers[0].name
PART = .010
unit = lambda v: v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)


def far_points(P, k, rng):
    """k points spread as evenly as possible."""
    out = [int(rng.integers(len(P)))]; d = np.linalg.norm(P - P[out[0]], axis=1)
    for _ in range(k - 1): i = int(np.argmax(d * rng.uniform(.8, 1, len(P)))); out.append(i); d = np.minimum(d, np.linalg.norm(P - P[i], axis=1))
    return np.array(out)


def grow(name, over):
    rng = np.random.default_rng(21); M = MATS[("bridge" if over else "spider") + "Idle@0"]; H = M[HEAD]; R = H[:3, :3]; inv = np.linalg.inv(H)
    sk = skin.data.shape_keys.key_blocks["bridge" if over else "spider"]; q = np.zeros(len(P0) * 3, np.float32); sk.data.foreach_get("co", q); S = pose(q.reshape(-1, 3), W0, M); V = [S]; Fs = list(F); n0 = len(S)
    cl = bpy.data.objects["cloth_" + ("bridge" if over else "spider")]; q = np.zeros(len(cl.data.vertices) * 3, np.float32); cl.data.shape_keys.key_blocks["hang"].data.foreach_get("co", q); V.append(pose(q.reshape(-1, 3), weights(cl, BONES), M)); Fs += [tuple(i + n0 for i in p.vertices) for p in cl.data.polygons]
    tree = BVHTree.FromPolygons(np.concatenate(V).tolist(), Fs); G = np.array([0, 0, -1.])
    RP, RN = MP[sc], unit(MN[sc]); here = lambda p: H[:3, :3] @ p + H[:3, 3]; back = lambda p: inv[:3, :3] @ p + inv[:3, 3]

    def fall(root, nrm, L, seg, lift, d0=None, k0=.22, k1=.88, clear=True, side=0):
        """One strand from a root (rest pose) as points in the pose. `side`: which way it goes round the face."""
        p = here(root + nrm * .0015); nw = R @ nrm; t0 = unit(G - nw * (G @ nw) * .9) if d0 is None else unit(R @ d0); d = unit(t0 + nw * .16); way = unit(np.append(rng.normal(size=2), 0) + unit(t0 * [1, 1, 0] + 1e-6) * .5); h = L / seg; out = [p]
        for i in range(seg):
            t = (i + 1) / seg; k = k0 + (k1 - k0) * ss(0, .45, t); d = unit(d * (1 - k) + G * k); q = p + d * h; off = lift * ss(0, .15, t) + .0025
            for _ in range(2):
                hit, nn, _, dist = tree.find_nearest(q.tolist())
                if hit is None or dist > .06: break
                hit, nn = np.array(hit), np.array(nn); s = (q - hit) @ nn
                if s < off: q = q + nn * (off - s)
            if clear:                                                                 # the face stays free, all but a few strands
                b = back(q)
                if b[1] < -.085 and b[2] < 1.592 and b[2] > 1.38 and abs(b[0]) < .066: b[0] += ((.066 if side > 0 else -.066) - b[0]) * .75; b[1] += .010; q = here(b)
            if q[2] < .008 + lift * .4: q[2] = .008 + lift * .4; u = q - p; u[2] = 0; way = unit(way + np.append(rng.normal(0, .55, 2), 0)); q = p + unit(u + way * h * .8 + 1e-9) * h * .75; q[2] = .008 + lift * .4
            d = unit(q - p); out.append(q); p = q
        return np.array(out)

    cards = []                                                                        # (clump, points, width, column, tilt)
    guides = far_points(RP, 64, rng); col = lambda *w: rng.choice(["mass", "lock", "lock2", "thin", "sparse", "wisp"], p=np.array(w) / sum(w))
    for c, gi in enumerate(guides):
        r0, n0_ = RP[gi], RN[gi]; sd = 1 if r0[0] > PART else -1; frontal = r0[1] < -.075; L = rng.uniform(.30, .52) if over else rng.uniform(.46, .70)
        # combed from the parting to the sides and back, then left to itself
        d0 = None if over and not frontal else np.array([sd * (.9 if abs(r0[0] - PART) < .05 else .4), .30 if frontal else .55, -.12]); cross = (not over) and frontal and c % 3 == 0
        if cross: d0 = np.array([-.75 if r0[0] > PART - .02 else -.25, -.35, -.35])
        g = fall(r0, n0_, L, 12, .009, d0, side=sd, clear=not cross); near = np.argsort(np.linalg.norm(RP - r0, axis=1))[:90]; m = 6 if not cross else 3
        for j in range(m):
            i = rng.choice(near); tight = rng.uniform(.55, .95); o = fall(RP[i], RN[i], L * rng.uniform(.72, 1.12), 12, .002 + .010 * (j / m), d0, side=sd, clear=not cross); k = tight * ss(.05, .8, np.linspace(0, 1, 13))[:, None]; ln = np.linspace(0, 1, 13)[:, None]
            gg = np.stack([np.interp(np.linspace(0, 1, 13) * rng.uniform(.86, 1.0), np.linspace(0, 1, 13), g[:, a]) for a in range(3)], 1); wav = rng.normal(0, .007, 3) * np.sin(ln * rng.uniform(4, 9) + rng.uniform(0, 6)) * ln
            pts = o * (1 - k) + (gg + rng.normal(0, .008, 3)) * k + wav; pts[1:, 2] = np.maximum(pts[1:, 2], .006 + .008 * rng.random())
            kind = col(3, 4, 3, 2, 1, .4) if not cross else col(0, 1, 2, 4, 1, 1); w = {"mass": .036, "lock": .027, "lock2": .022, "thin": .014, "sparse": .022, "wisp": .013}[kind] * rng.uniform(.8, 1.25); cards.append((c + (100 if cross else 0), pts, w, kind, rng.normal(0, .55)))
    for c, gi in enumerate(far_points(RP, 78, rng)):                                   # close to the skull, so that no scalp shows between the locks
        r0 = RP[gi]; sd = 1 if r0[0] > PART else -1; frontal = r0[1] < -.075; d0 = None if over and not frontal else np.array([sd * (.9 if abs(r0[0] - PART) < .05 else .4), .30 if frontal else .55, -.12])
        cards.append((400 + c % 9, fall(r0, RN[gi], .15, 4, .0015, d0, side=sd), rng.uniform(.042, .060), "mass", rng.normal(0, .12)))
    for i in rng.choice(len(RP), 12, replace=False):                                   # single hairs standing away
        pts = fall(RP[i], RN[i], rng.uniform(.25, .6), 9, rng.uniform(.008, .018), k0=.08, k1=.5); cards.append((200 + i, pts, rng.uniform(.012, .02), rng.choice(["wisp", "sparse"]), rng.uniform(-1.5, 1.5)))
    # strands glued to the wet face (seen from the front: x, z)
    glued = [((-.014, 1.622), (-.030, 1.585), (-.040, 1.555), (-.043, 1.520), (-.035, 1.487), (-.024, 1.462)), ((.030, 1.620), (.047, 1.585), (.057, 1.545), (.054, 1.505), (.050, 1.465), (.046, 1.425)), ((.004, 1.628), (-.006, 1.595), (-.012, 1.568), (-.016, 1.535), (-.030, 1.505), (-.048, 1.480)),
             ((-.045, 1.605), (-.058, 1.570), (-.060, 1.53), (-.055, 1.49), (-.048, 1.45), (-.030, 1.415)), ((.020, 1.625), (.022, 1.598), (.030, 1.575), (.047, 1.555), (.058, 1.525), (.060, 1.49)), ((-.022, 1.625), (-.026, 1.59), (-.026, 1.563), (-.030, 1.527), (-.026, 1.500), (-.014, 1.485)), ((.052, 1.60), (.062, 1.56), (.063, 1.52), (.058, 1.475), (.044, 1.43), (.022, 1.402))]
    ft = BVHTree.FromPolygons(P0.tolist(), F)
    # and a few thicker ones that hang over one eye when she is the right way up
    fringe = [] if over else [((-.006, 1.632), (-.026, 1.592), (-.037, 1.552), (-.044, 1.505), (-.046, 1.455)), ((-.016, 1.630), (-.036, 1.590), (-.048, 1.548), (-.053, 1.505), (-.050, 1.450)), ((.004, 1.634), (-.012, 1.596), (-.024, 1.556), (-.034, 1.512), (-.036, 1.462)), ((.016, 1.630), (.036, 1.594), (.052, 1.556), (.060, 1.505), (.056, 1.45))]
    for gi, line in enumerate(glued + fringe):
        thick = gi >= len(glued)
        for rep in range(3 if thick else 2 if gi in (0, 1, 5) else 1):
            x, z = (np.interp(np.linspace(0, 1, 15), np.linspace(0, 1, len(line)), [p[a] for p in line]) for a in (0, 1)); ph = rng.uniform(0, 6); x = x + .0022 * np.sin(np.linspace(0, 7, 15) + ph) + rng.normal(0, .002); y = []
            for a, b in zip(x, z): hit = ft.ray_cast((float(a), -.4, float(b)), (0, 1, 0))[0]; y.append(hit[1] if hit else np.nan)
            y = np.array(y); ok = ~np.isnan(y); y = np.interp(np.arange(15), np.nonzero(ok)[0], y[ok]); y = np.minimum(y, np.convolve(np.pad(y, 2, "edge"), np.ones(5) / 5, "valid") + .004)      # over the open mouth it stays outside
            pts = np.array([here(np.array(p)) for p in np.stack([x, y - .0016 - .0006 * rep, z], 1)]); 
            if thick:
                pts = pts + (R @ np.array([0, -1., 0])) * (.003 + .004 * rep) * np.linspace(.3, 1, 15)[:, None]; tail = pts[-1] + G * np.linspace(.03, rng.uniform(.10, .22), 5)[:, None] + rng.normal(0, .006, 3) * np.linspace(0, 1, 5)[:, None]; pts = np.concatenate([pts[::2], tail]); pts[:, 2] = np.maximum(pts[:, 2], .01)
                cards.append((300 + gi, pts, rng.uniform(.012, .020), rng.choice(["lock2", "thin", "thin", "sparse"]), rng.normal(0, .2))); continue
            cards.append((300 + gi, pts, rng.uniform(.005, .009), "thin" if gi in (0, 1) and rep == 0 else "wisp", 9.0))
    # ---- cards into a mesh, back at rest; whole locks one after the other in a mixed order, so that half of the mesh is thin hair
    order = rng.permutation(np.unique([c[0] for c in cards])); cards.sort(key=lambda c: (c[0] < 300, int(np.nonzero(order == c[0])[0][0]))); VV, NN, FF, UU, WW = [], [], [], [], []; k = 0; ctr = here(np.array([0, -.03, 1.54]))
    for cid, p, w, kind, tilt in cards:
        t = np.linspace(0, 1, len(p)); tg = unit(np.gradient(p, axis=0)); out = []
        for q in p: hit, nn, _, d = tree.find_nearest(q.tolist()); r = unit(q - ctr); a = np.array(nn) if d < .05 else r; out.append(unit(a + r * .4))
        out = np.array(out); out = np.stack([np.convolve(np.pad(out[:, a], 2, "edge"), np.ones(5) / 5, "valid") for a in range(3)], 1); s = unit(np.cross(tg, out)); nr = unit(np.cross(s, tg))
        if tilt < 5: a = tilt * ss(.05, .5, t) + .25 * np.sin(t * 5 + tilt * 9); s = unit(s * np.cos(a)[:, None] + nr * np.sin(a)[:, None])
        cap = kind == "mass" and len(p) == 5; vs = .05 + .40 * t if cap else .004 + .992 * t; wd = w * (.62 + .38 * ss(0, .25, t)) * (1 - .45 * ss(.5, 1, t)); u0, u1 = COL[kind]; fl = rng.random() < .5; cn = unit(np.cross(s, tg)); cn *= np.sign((cn * out).sum(1, keepdims=True) + 1e-9); nn = unit(out * .75 + cn * .35)
        still = np.zeros(len(p)) if tilt > 5 or cap else .85 * ss(.55, .95, t) if 300 <= cid < 400 else .92 * ss(.08, .62, t)
        for i in range(len(p)): WW += [still[i]] * 2; VV += [p[i] - s[i] * wd[i] / 2, p[i] + s[i] * wd[i] / 2]; NN += [unit(nn[i] - s[i] * .35), unit(nn[i] + s[i] * .35)]
        for i in range(len(p) - 1):
            a = k + 2 * i; FF.append((a, a + 1, a + 3, a + 2)); l, r_ = (u0, u1) if not fl else (u1, u0); v0, v1 = 1 - vs[i], 1 - vs[i + 1]; UU += [(l, v0), (r_, v0), (r_, v1), (l, v1)]
        k += 2 * len(p)
    VV = np.array(VV); NN = np.array(NN); WW = np.array(WW); A = np.linalg.inv((1 - WW)[:, None, None] * H + WW[:, None, None] * M[BONES.index("neck_01")]); VV = np.einsum("vij,vj->vi", A[:, :3, :3], VV) + A[:, :3, 3]; NN = unit(np.einsum("vij,vj->vi", A[:, :3, :3], NN))
    me = bpy.data.meshes.new(name); me.from_pydata(VV.tolist(), [], FF); ob = bpy.data.objects.new(name, me); bpy.context.collection.objects.link(ob); me.uv_layers.new(name=UVN).data.foreach_set("uv", np.array(UU, np.float32).ravel())
    me.polygons.foreach_set("use_smooth", np.ones(len(FF), bool)); me.normals_split_custom_set_from_vertices([tuple(v) for v in NN]); set_weights(ob, ["head", "neck_01"], np.stack([1 - WW, WW], 1)); ob.modifiers.new("Armature", "ARMATURE").object = rig
    print(name, "cards", len(cards), "triangles", 2 * len(FF), VV.min(0).round(2), VV.max(0).round(2))


grow("hair_spider", False); grow("hair_bridge", True); bpy.data.objects.remove(mid); bpy.ops.wm.save_as_mainfile(filepath=f"{WORK}/all.blend"); print("DONE")
