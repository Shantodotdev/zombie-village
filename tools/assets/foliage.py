"""Turn leaf / blade / petal islands into alpha-masked cards with a re-packed atlas."""
import os, math
import numpy as np
import bpy
from PIL import Image, ImageDraw, ImageFilter
from common import *

WORK = os.path.join(ROOT, "tools", "assets", "work")
os.makedirs(WORK, exist_ok=True)


def find_tex(mid, kind, matname=None):
    """kind in diff,nor,arm; look into raw textures dir for matching file by material name."""
    d = os.path.join(RAW, mid, "textures")
    base = matname if matname else mid
    for ext in ("jpg", "png"):
        p = os.path.join(d, f"{base}_{kind}_1k.{ext}")
        if kind == "nor":
            p = os.path.join(d, f"{base}_nor_gl_1k.{ext}")
        if os.path.exists(p):
            return p
    raise FileNotFoundError(f"{mid} {base} {kind}")


def _fill_bleed(rgb, alpha_mask, iters=10):
    """Extend colours of masked pixels outwards into transparent area (avoid dark halos)."""
    rgb = rgb.astype(np.float32)
    m = alpha_mask.astype(np.float32)
    for _ in range(iters):
        acc = np.zeros_like(rgb)
        w = np.zeros(m.shape, np.float32)
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                if dx == 0 and dy == 0:
                    continue
                mm = np.roll(np.roll(m, dy, 0), dx, 1)
                cc = np.roll(np.roll(rgb, dy, 0), dx, 1)
                acc += cc * mm[..., None]
                w += mm
        fill = acc / np.maximum(w, 1e-6)[..., None]
        newm = (m == 0) & (w > 0)
        rgb[newm] = fill[newm]
        m = np.where(newm, 1.0, m)
    return rgb


def build_cards(
    o,
    mat_index,
    mid,
    texname,
    atlas_px=1024,
    n_keep=None,
    seg=1,
    scale_cap=3.0,
    anchor="centroid",
    seed=1,
    select_mask=None,
    tag="leaf",
    pad=3,
    mask_dilate=1,
    min_island_tris=1,
    tint=1.0,
    weight_pow=0.0,
    black_cut=False,
):
    """Returns (new object, material) with cards replacing the islands of `mat_index` in object `o`.
    n_keep: number of cards to keep (None = all). `select_mask`: optional boolean per island (post-index) restricting candidates."""
    rng = np.random.default_rng(seed)
    me = o.data
    mat, ls, lt, lv = face_arrays(me)
    fm = mat == mat_index
    lab, flab = vertex_islands(me, fm)
    uv = uv_array(me)
    co = np.zeros(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get("co", co)
    co = co.reshape(-1, 3)
    fidx = np.nonzero(fm)[0]
    isl_ids, inv, counts = np.unique(flab[fidx], return_inverse=True, return_counts=True)
    nisl = len(isl_ids)
    # faces per island
    order = np.argsort(inv, kind="stable")
    starts = np.concatenate([[0], np.cumsum(counts)])
    faces_sorted = fidx[order]
    cand = np.arange(nisl)
    cand = cand[counts >= min_island_tris]
    if select_mask is not None:
        cand = cand[select_mask[cand]]
    if n_keep is not None and n_keep < len(cand):
        if weight_pow > 0:
            # size-weighted sampling without replacement (Gumbel top-k)
            vl = np.unique(lab[lv[np.concatenate([np.arange(ls[f], ls[f] + lt[f]) for f in faces_sorted[:0]])]] if False else lab)
            ul, vi = np.unique(lab, return_inverse=True)
            mn_ = np.full((len(ul), 3), 1e9)
            mx_ = np.full((len(ul), 3), -1e9)
            np.minimum.at(mn_, vi, co)
            np.maximum.at(mx_, vi, co)
            diag = np.linalg.norm(mx_ - mn_, axis=1)
            # island k -> label of its first face's first vertex
            isl_label = lab[lv[ls[faces_sorted[starts[:-1]]]]]
            idx_in_ul = np.searchsorted(ul, isl_label)
            wgt = diag[idx_in_ul][cand] ** weight_pow + 1e-9
            score = np.log(wgt) + rng.gumbel(size=len(cand))
            keep = cand[np.argsort(-score)[:n_keep]]
        else:
            keep = rng.choice(cand, n_keep, replace=False)
    else:
        keep = cand
    s_up = min(scale_cap, math.sqrt(max(1.0, len(cand) / max(1, len(keep))))) if n_keep else 1.0
    # per kept island gather
    img_d = Image.open(find_tex(mid, "diff", texname)).convert("RGB")
    img_n = Image.open(find_tex(mid, "nor", texname)).convert("RGB")
    img_a = Image.open(find_tex(mid, "arm", texname)).convert("RGB")
    W, H = img_d.size
    isl_info = []
    protos = {}  # key -> dict
    for k in keep:
        fs = faces_sorted[starts[k] : starts[k + 1]]
        loops = np.concatenate([np.arange(ls[f], ls[f] + lt[f]) for f in fs])
        v = lv[loops]
        p = co[v]
        t = uv[loops]
        u0, v0 = t.min(0)
        u1, v1 = t.max(0)
        key = (round(u0 * 512), round(v0 * 512), round(u1 * 512), round(v1 * 512))
        isl_info.append((k, fs, p, t, (u0, v0, u1, v1), key))
        if key not in protos:
            protos[key] = dict(faces=fs, bbox=(u0, v0, u1, v1))
    # ---- atlas packing of prototypes
    items = []
    for key, pr in protos.items():
        u0, v0, u1, v1 = pr["bbox"]
        x0 = max(0, int(math.floor(u0 * W)) - pad)
        x1 = min(W, int(math.ceil(u1 * W)) + pad)
        y0 = max(0, int(math.floor((1 - v1) * H)) - pad)
        y1 = min(H, int(math.ceil((1 - v0) * H)) + pad)
        pr["crop"] = (x0, y0, x1, y1)
        items.append((key, x1 - x0, y1 - y0))
    total = sum(w * h for _, w, h in items)
    s_tex = math.sqrt(0.80 * atlas_px * atlas_px / max(1, total))
    s_tex = min(s_tex, 1.0 if atlas_px <= W else atlas_px / W)
    s_tex = min(s_tex, 0.97 * atlas_px / max(max(w, h) for _, w, h in items))
    while True:
        items2 = [(key, max(4, int(round(w * s_tex))), max(4, int(round(h * s_tex)))) for key, w, h in items]
        items2.sort(key=lambda t: -t[2])
        placements = {}
        x = y = rowh = 0
        gap = 2
        ok = True
        for key, w, h in items2:
            if x + w + gap > atlas_px:
                x = 0
                y += rowh + gap
                rowh = 0
            if y + h > atlas_px:
                ok = False
                break
            placements[key] = (x, y, w, h)
            x += w + gap
            rowh = max(rowh, h)
        if ok:
            break
        s_tex *= 0.92
    A_d = np.zeros((atlas_px, atlas_px, 4), np.uint8)
    A_n = np.zeros((atlas_px, atlas_px, 3), np.uint8)
    A_n[..., 0] = 128
    A_n[..., 1] = 128
    A_n[..., 2] = 255
    A_a = np.zeros((atlas_px, atlas_px, 3), np.uint8)
    A_a[..., 0] = 255
    A_a[..., 1] = 200
    SS = 3
    for key, pr in protos.items():
        x0, y0, x1, y1 = pr["crop"]
        px, py, pw, ph = placements[key]
        cw, ch = x1 - x0, y1 - y0
        # mask rasterised from this prototype's own triangles
        mk = Image.new("L", (cw * SS, ch * SS), 0)
        dr = ImageDraw.Draw(mk)
        for f in pr["faces"]:
            lp = np.arange(ls[f], ls[f] + lt[f])
            pts = [((uv[l, 0] * W - x0) * SS, ((1 - uv[l, 1]) * H - y0) * SS) for l in lp]
            dr.polygon(pts, fill=255)
        mk = mk.resize((pw, ph), Image.BOX)
        if mask_dilate:
            mk = mk.filter(ImageFilter.MaxFilter(3))
        d = img_d.crop((x0, y0, x1, y1)).resize((pw, ph), Image.LANCZOS)
        n = img_n.crop((x0, y0, x1, y1)).resize((pw, ph), Image.LANCZOS)
        a = img_a.crop((x0, y0, x1, y1)).resize((pw, ph), Image.LANCZOS)
        dn = np.array(d)
        mn = np.array(mk)
        if black_cut:
            mn = np.where(dn.max(axis=2) > 24, mn, 0).astype(np.uint8)
        A_d[py : py + ph, px : px + pw, :3] = dn
        A_d[py : py + ph, px : px + pw, 3] = mn
        A_n[py : py + ph, px : px + pw] = np.array(n)
        A_a[py : py + ph, px : px + pw] = np.array(a)
        pr["place"] = (px, py, pw, ph)
        pr["scale"] = (pw / cw, ph / ch)
    # colour bleed
    m = A_d[..., 3] > 128
    rgb = _fill_bleed(A_d[..., :3], m, iters=8)
    A_d[..., :3] = np.clip(rgb * tint, 0, 255).astype(np.uint8)
    # fill bleed for normal & arm outside placements isn't needed
    paths = {}
    for nm, arr, mode in (("diff", A_d, "RGBA"), ("nor", A_n, "RGB"), ("arm", A_a, "RGB")):
        if nm == "diff":
            p = os.path.join(WORK, f"{mid}_{tag}_{nm}.png")
            Image.fromarray(arr, mode).save(p, optimize=True)
        else:
            p = os.path.join(WORK, f"{mid}_{tag}_{nm}.jpg")
            Image.fromarray(arr, mode).save(p, quality=92)
        paths[nm] = p
    # ---- geometry
    verts = []
    uvs = []
    faces = []
    for k, fs, p, t, bb, key in isl_info:
        u0, v0, u1, v1 = bb
        uc, vc = (u0 + u1) / 2, (v0 + v1) / 2
        du, dv = max(u1 - u0, 1e-5), max(v1 - v0, 1e-5)
        uu = (t[:, 0] - uc)
        vv = (t[:, 1] - vc)
        # dominant direction (in UV): the one with larger 3D extent
        F = np.stack([np.ones(len(uu)), uu, vv], 1)
        coef, *_ = np.linalg.lstsq(F, p, rcond=None)  # (3,3)
        a_vec = coef[1]
        b_vec = coef[2]
        ext_u = np.linalg.norm(a_vec) * du
        ext_v = np.linalg.norm(b_vec) * dv
        long_is_v = ext_v >= ext_u
        tl = (vv / (dv / 2)) if long_is_v else (uu / (du / 2))
        F2 = np.stack([np.ones(len(uu)), uu, vv, tl * tl], 1)
        if len(uu) >= 6:
            reg = 1e-4
            coef2 = np.linalg.solve(F2.T @ F2 + reg * np.eye(4), F2.T @ p)
            bend = coef2[3]
            lim = 0.35 * max(ext_u, ext_v)
            nb = np.linalg.norm(bend)
            if nb > lim:
                bend = bend * lim / nb
            c0 = coef2[0]
            a2 = coef2[1]
            b2 = coef2[2]
        else:
            c0, a2, b2, bend = coef[0], a_vec, b_vec, np.zeros(3)
        nlong = seg
        # grid points (rows along long axis)
        ts = np.linspace(-1, 1, nlong + 1)
        pts = []
        for tt in ts:
            for ss in (-1, 1):
                if long_is_v:
                    uq, vq, tq = ss * du / 2, tt * dv / 2, tt
                else:
                    uq, vq, tq = tt * du / 2, ss * dv / 2, tt
                P = c0 + a2 * uq + b2 * vq + bend * tq * tq
                pts.append((P, (uc + uq, vc + vq)))
        P_arr = np.array([q[0] for q in pts])
        # scale about anchor
        if s_up != 1.0:
            if anchor == "bottom":
                zmin = p[:, 2].min()
                low = p[p[:, 2] < zmin + 0.15 * (p[:, 2].max() - zmin + 1e-6)]
                anc = low.mean(0)
            else:
                anc = p.mean(0)
            P_arr = anc + (P_arr - anc) * s_up
        pr = protos[key]
        px, py, pw, ph = pr["place"]
        x0c, y0c, x1c, y1c = pr["crop"]
        sx, sy = pr["scale"]
        base = len(verts)
        for i, (P, (uq, vq)) in enumerate(pts):
            verts.append(P_arr[i])
            # uv -> original pixel -> proto-local -> atlas
            ox = uq * W
            oy = (1 - vq) * H
            ax = px + (ox - x0c) * sx
            ay = py + (oy - y0c) * sy
            uvs.append((ax / atlas_px, 1 - ay / atlas_px))
        for r in range(nlong):
            i0 = base + r * 2
            faces.append((i0, i0 + 1, i0 + 3, i0 + 2))
    me2 = bpy.data.meshes.new(f"{mid}_{tag}_cards")
    me2.from_pydata([tuple(v) for v in verts], [], faces)
    uvl = me2.uv_layers.new(name="UVMap")
    arr = np.zeros((len(me2.loops), 2), np.float32)
    for pi, poly in enumerate(me2.polygons):
        for li, l in enumerate(poly.loop_indices):
            arr[l] = uvs[faces[pi][li]]
    uvl.data.foreach_set("uv", arr.ravel())
    me2.update()
    ob = bpy.data.objects.new(f"{mid}_{tag}", me2)
    bpy.context.scene.collection.objects.link(ob)
    return ob, paths, dict(islands=nisl, kept=len(keep), s_up=s_up, protos=len(protos), tris=len(faces) * 2)


def make_material(name, paths, alpha=False, double=True, rough_mul=1.0, metal=0.0, nor_strength=1.0, specular=None):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    for n in list(nt.nodes):
        if n.type != "OUTPUT_MATERIAL":
            nt.nodes.remove(n)
    out = [n for n in nt.nodes if n.type == "OUTPUT_MATERIAL"][0]
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    bsdf.inputs["Metallic"].default_value = metal
    if "diff" in paths:
        d = nt.nodes.new("ShaderNodeTexImage")
        d.image = bpy.data.images.load(paths["diff"])
        d.image.colorspace_settings.name = "sRGB"
        nt.links.new(d.outputs["Color"], bsdf.inputs["Base Color"])
        if alpha:
            nt.links.new(d.outputs["Alpha"], bsdf.inputs["Alpha"])
            d.image.alpha_mode = "STRAIGHT"
    if "nor" in paths:
        ni = nt.nodes.new("ShaderNodeTexImage")
        ni.image = bpy.data.images.load(paths["nor"])
        ni.image.colorspace_settings.name = "Non-Color"
        nm = nt.nodes.new("ShaderNodeNormalMap")
        nm.inputs["Strength"].default_value = nor_strength
        nt.links.new(ni.outputs["Color"], nm.inputs["Color"])
        nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])
    if "arm" in paths:
        ai = nt.nodes.new("ShaderNodeTexImage")
        ai.image = bpy.data.images.load(paths["arm"])
        ai.image.colorspace_settings.name = "Non-Color"
        sep = nt.nodes.new("ShaderNodeSeparateColor")
        nt.links.new(ai.outputs["Color"], sep.inputs["Color"])
        nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
        if metal_from_arm_flag():
            nt.links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])
    mat.use_backface_culling = not double
    if alpha:
        try:
            mat.surface_render_method = "DITHERED"
        except Exception:
            pass
    return mat


_METAL = [False]


def metal_from_arm_flag():
    return _METAL[0]
