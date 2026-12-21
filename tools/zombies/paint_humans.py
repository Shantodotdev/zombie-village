"""Stage 2: position/AO/mask maps -> skin and cloth textures. python3 paint_humans.py <workdir> <char|all> <outdir>"""
import sys, os, glob
import numpy as np
from PIL import Image, ImageFilter

WORK, WHICH, OUT = sys.argv[1:4]
os.makedirs(OUT, exist_ok=True)

LOOK = {
    "farmer": dict(skin=(150, 146, 122), dark=(104, 96, 84), hair=(74, 68, 60), hairamt=0.75, blood=0.8,
                   shirt=(118, 58, 48), shirt2=(48, 44, 46), plaid=True, trousers=(70, 74, 88), boots=(48, 36, 27)),
    "woman": dict(skin=(166, 158, 138), dark=(112, 100, 96), hair=(46, 34, 26), hairamt=1.0, blood=1.0,
                  shirt=(168, 158, 138), shirt2=(140, 130, 112), plaid=False, trousers=(74, 60, 52), boots=(36, 32, 32)),
    "heavy": dict(skin=(142, 138, 118), dark=(98, 88, 84), hair=(60, 54, 48), hairamt=0.35, blood=0.9,
                  shirt=(150, 148, 140), shirt2=(120, 118, 110), plaid=False, trousers=(66, 58, 44), boots=(42, 34, 28)),
    "lean": dict(skin=(136, 140, 124), dark=(92, 88, 90), hair=(34, 30, 28), hairamt=0.6, blood=1.2,
                 shirt=(0, 0, 0), shirt2=(0, 0, 0), plaid=False, trousers=(58, 64, 70), boots=(40, 34, 30)),
}


def h3(i, s):
    x = (i[..., 0].astype(np.uint32) * np.uint32(374761393)) ^ (i[..., 1].astype(np.uint32) * np.uint32(668265263)) ^ (i[..., 2].astype(np.uint32) * np.uint32(2147483647)) ^ np.uint32((s * 1274126177) & 0xFFFFFFFF)
    x = (x ^ (x >> np.uint32(13))) * np.uint32(1274126177)
    x = (x ^ (x >> np.uint32(16))) * np.uint32(2246822519)
    return ((x ^ (x >> np.uint32(13))) & np.uint32(0xFFFFFF)).astype(np.float32) / 16777215.0


def vn(p, f, s=0):
    q = p * np.asarray(f, np.float32) + 100.0
    i = np.floor(q).astype(np.int32); t = (q - i).astype(np.float32); t = t * t * (3 - 2 * t)
    r = 0.0
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                w = (t[:, 0] if dx else 1 - t[:, 0]) * (t[:, 1] if dy else 1 - t[:, 1]) * (t[:, 2] if dz else 1 - t[:, 2])
                r = r + w * h3(i + np.array([dx, dy, dz], np.int32), s)
    return r


def fbm(p, f, s=0, o=4):
    v = 0; a = 0.5; n = 0; f = np.asarray(f, np.float32)
    for k in range(o):
        v = v + a * vn(p, f * 2.03 ** k, s + k * 17); n += a; a *= 0.5
    return v / n


def worley(p, f, s=0):
    q = p * f + 100.0; i = np.floor(q).astype(np.int32)
    d1 = np.full(len(p), 9.0, np.float32); d2 = d1.copy(); idc = np.zeros(len(p), np.float32)
    for dx in (-1, 0, 1):
        for dy in (-1, 0, 1):
            for dz in (-1, 0, 1):
                c = i + np.array([dx, dy, dz], np.int32)
                pt = c + np.stack([h3(c, s), h3(c, s + 1), h3(c, s + 2)], -1)
                d = np.linalg.norm(q - pt, axis=1).astype(np.float32)
                n = d < d1
                d2 = np.where(n, d1, np.minimum(d2, d)); idc = np.where(n, h3(c, s + 5), idc); d1 = np.where(n, d, d1)
    return d1, d2, idc


def ss(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)


def mix(a, b, t):
    t = np.asarray(t)[..., None] if np.ndim(t) else t
    return a * (1 - t) + np.asarray(b, np.float32) * t


def save(name, rgb, res, mask, q=90):
    im = np.zeros((res * res, 3), np.float32); im[mask] = rgb
    im = np.clip(im.reshape(res, res, 3)[::-1], 0, 255).astype(np.uint8)
    Image.fromarray(im).save(os.path.join(OUT, name + ".jpg"), quality=q, subsampling=0)


def normal_from(h, pos, mask, res, strength=1.0):
    H = np.zeros(res * res, np.float32); H[mask] = h; H = H.reshape(res, res)
    P = pos.reshape(res, res, 3)
    du = np.roll(P, -1, 1) - P; dv = np.roll(P, -1, 0) - P
    m = mask.reshape(res, res)
    mpt = np.median(np.linalg.norm(du, axis=2)[m]) + 1e-7
    lu = np.clip(np.linalg.norm(du, axis=2), mpt * 0.4, mpt * 2.5); lv = np.clip(np.linalg.norm(dv, axis=2), mpt * 0.4, mpt * 2.5)
    gu = (np.roll(H, -1, 1) - np.roll(H, 1, 1)) / (2 * lu); gv = (np.roll(H, -1, 0) - np.roll(H, 1, 0)) / (2 * lv)
    gu = np.clip(gu * strength, -1.6, 1.6); gv = np.clip(gv * strength, -1.6, 1.6)
    n = np.stack([-gu, -gv, np.ones_like(gu)], -1); n /= np.linalg.norm(n, axis=2, keepdims=True)
    n[~m] = (0, 0, 1)
    return (n * 0.5 + 0.5) * 255


def paint(name):
    d = np.load(os.path.join(WORK, name + "_maps.npz")); L = LOOK[name]; seed = int(d["seed"])
    # ------------------------------------------------------------------ skin
    pos = d["skin_pos"]; res = pos.shape[0]; pf = pos.reshape(-1, 3); mask = np.abs(pf).sum(1) > 1e-6
    p = pf[mask]; ao = np.clip(d["skin_ao"].reshape(-1, 3)[mask][:, 0], 0, 1)
    mk = d["skin_mask"].reshape(-1, 3)[mask]; kind = np.rint(d["skin_kind"].reshape(-1, 3)[mask][:, 0])
    nr = d["skin_nrm"].reshape(-1, 3)[mask]
    eyeL, eyeR, er, mouth, head = d["eye_l"], d["eye_r"], float(d["eye_rad"]), d["mouth"], d["head"]
    n1 = fbm(p, 9, seed); n2 = fbm(p, 32, seed + 3); n3 = fbm(p, 130, seed + 6, 3); fine = fbm(p, 700, seed + 9, 2)
    c = mix(np.tile(np.float32(L["skin"]), (len(p), 1)), L["dark"], ss(0.40, 0.72, n1 * 0.55 + n2 * 0.45) * 0.75)
    c = mix(c, (122, 84, 84), ss(0.56, 0.72, fbm(p, 14, seed + 21)) * 0.55)       # livid purple blotches
    c = mix(c, (150, 146, 92), ss(0.58, 0.74, fbm(p, 11, seed + 31)) * 0.4)       # jaundice
    c *= (0.86 + 0.28 * n3)[:, None] * (0.93 + 0.14 * fine)[:, None]
    # veins: warped worley borders
    wp = p + np.stack([vn(p, 30, 5), vn(p, 30, 6), vn(p, 30, 7)], -1) * 0.030 + np.stack([vn(p, 95, 8), vn(p, 95, 9), vn(p, 95, 10)], -1) * 0.012
    a, b, _ = worley(wp, 26, seed + 50); edge = (1 - ss(0.0, 0.11, b - a)) * ss(0.35, 0.6, vn(p, 60, seed + 44))
    vein = edge * ss(0.44, 0.62, fbm(p, 7, seed + 41)) * (kind == 0)
    c = mix(c, (78, 86, 92), vein * 0.36)
    # face: sunken bruised sockets, dark lips
    de = np.minimum(np.linalg.norm((p - eyeL) * (1, 0.8, 1.15), axis=1), np.linalg.norm((p - eyeR) * (1, 0.8, 1.15), axis=1))
    face = (kind == 0)
    sock = (1 - ss(er * 1.05, er * 2.5, de + (n2 - 0.5) * 0.012)) * face
    c = mix(c, (70, 42, 44), sock * 0.82)
    lips = mk[:, 1] * face
    c = mix(c, (88, 58, 60), np.clip(lips, 0, 1) * 0.85)
    c = mix(c, (44, 36, 28), np.clip(mk[:, 2], 0, 1) * face * 0.9)                # nails
    # wounds: open sores with a raised rim
    w1, _, wid = worley(p + (n2[:, None] - 0.5) * 0.03, 8.5, seed + 70)
    r = 0.13 + 0.17 * wid; has = (wid > 0.52) & face & (de > er * 2.2)
    core = (1 - ss(r * 0.55, r, w1 + (n3 - 0.5) * 0.16)) * has
    rim = np.exp(-((w1 - r * 1.06) / 0.055) ** 2) * has
    c = mix(c, (118, 60, 52), rim * 0.55); c = mix(c, mix(np.tile(np.float32((94, 22, 18)), (len(p), 1)), (34, 10, 10), ss(0.4, 0.65, n3)), core)
    # blood: around the mouth, chin and down the neck, on the hands
    dm = p - mouth; dmr = np.sqrt((dm[:, 0] * 1.0) ** 2 + (dm[:, 1] * 0.7) ** 2 + (np.where(dm[:, 2] < 0, dm[:, 2] * 0.42, dm[:, 2] * 1.5)) ** 2)
    streak = fbm(p, (75, 75, 9), seed + 90, 3)
    bl = (1 - ss(0.018, 0.062, dmr + (streak - 0.5) * 0.075)) * face
    for hn in ("hand_l", "hand_r"):
        dh = np.linalg.norm(p - d[hn], axis=1)
        bl = np.maximum(bl, (1 - ss(0.10, 0.24, dh)) * ss(0.42, 0.6, fbm(p, 24, seed + 95)) * face)
    bl = np.maximum(bl, ss(0.63, 0.7, fbm(p, 16, seed + 99)) * 0.8 * face)
    bl = np.clip(bl * L["blood"], 0, 1)
    c = mix(c, mix(np.tile(np.float32((74, 10, 8)), (len(p), 1)), (30, 7, 6), ss(0.35, 0.7, n2)), bl * 0.94)
    # dirt + hair stubble / cropped hair
    c = mix(c, (74, 60, 44), ss(0.52, 0.74, fbm(p, 20, seed + 60)) * 0.45 * face)
    sc = np.clip(mk[:, 0], 0, 1) * face
    strand = fbm(p, (420, 420, 70), seed + 80, 2)
    hair = ss(0.25, 0.7, sc + (n2 - 0.5) * 0.7) * (0.35 + 0.65 * ss(0.62 - 0.42 * L["hairamt"], 0.9 - 0.42 * L["hairamt"], fbm(p, 26, seed + 83) + 0.12))
    c = mix(c, np.float32(L["hair"]) * (0.6 + 0.8 * strand)[:, None], hair * 0.85)
    brow = (np.exp(-(((p[:, 2] - (eyeL[2] + er * 1.02 + np.abs(np.abs(p[:, 0]) - er * 2.2) * -0.12 + (n3 - 0.5) * 0.004)) / 0.0036) ** 2)) * ss(er * 0.6, er * 0.9, np.abs(p[:, 0])) * (1 - ss(er * 3.4, er * 3.9, np.abs(p[:, 0]))) * (p[:, 1] < eyeL[1])) * face * ss(0.3, 0.6, fbm(p, (900, 300, 500), seed + 85, 2))
    c = mix(c, L["hair"], brow * 0.7)
    c *= 1.08 * (0.58 + 0.42 * ao)[:, None]
    # eyes: clouded, bloodshot
    ec = np.where((np.linalg.norm(p - eyeL, axis=1) < np.linalg.norm(p - eyeR, axis=1))[:, None], eyeL, eyeR)
    v = p - ec; ang = np.hypot(v[:, 0], v[:, 2]) / er
    red = fbm(p, 420, seed + 7, 3)
    e = mix(np.tile(np.float32((150, 138, 112)), (len(p), 1)), (150, 52, 40), ss(0.45, 0.66, red) * ss(0.4, 1.0, ang) * 0.9)
    e = mix(e, (118, 132, 130), 1 - ss(0.42, 0.50, ang)); e = mix(e, (44, 48, 46), np.exp(-((ang - 0.45) / 0.045) ** 2) * 0.8)
    e = mix(e, (42, 46, 46), 1 - ss(0.15, 0.24, ang)); e = np.where((v[:, 1] > 0)[:, None], (150, 60, 50), e)
    c = np.where((kind == 1)[:, None], e, c)
    t = mix(np.tile(np.float32((168, 146, 96)), (len(p), 1)), (74, 50, 30), ss(0.35, 0.7, n3)); t = mix(t, (92, 20, 14), ss(0.45, 0.65, n2) * 0.7)
    c = np.where((kind == 2)[:, None], t * (0.4 + 0.6 * ao)[:, None], c); c = np.where((kind == 3)[:, None], np.float32((86, 36, 38)) * (0.5 + 0.5 * n3)[:, None], c)
    hgt = (fine * 0.00035 + n3 * 0.0011 + vein * 0.0003 - core * 0.0035 + rim * 0.0022 + hair * strand * 0.0035
           + bl * 0.0005 * n3 + sock * fbm(p, (60, 60, 300), seed, 2) * 0.0012)
    hgt = np.where(kind == 1, 0, hgt)
    full = np.zeros((res * res, 3), np.float32)
    save(name + "_skin_diff", c, res, mask)
    full[mask] = p; N = normal_from(hgt, full, mask, res)
    Image.fromarray(N[::-1].astype(np.uint8)).save(os.path.join(OUT, name + "_skin_nor.jpg"), quality=90, subsampling=0)
    rough = 0.66 + 0.2 * n3 - 0.34 * np.clip(bl + core, 0, 1) * ss(0.35, 0.6, n2) + 0.15 * hair
    rough = np.where(kind == 1, 0.12, np.where(kind >= 2, 0.35, rough))
    save(name + "_skin_arm", np.stack([ao, rough, np.zeros_like(ao)], -1) * 255, res, mask, 88)

    # ----------------------------------------------------------------- cloth
    pos = d["cloth_pos"]; res = pos.shape[0]; pf = pos.reshape(-1, 3); mask = np.abs(pf).sum(1) > 1e-6
    p = pf[mask]; ao = np.clip(d["cloth_ao"].reshape(-1, 3)[mask][:, 0], 0, 1); g = d["cloth_mask"].reshape(-1, 3)[mask][:, 0]; hem = d["cloth_mask"].reshape(-1, 3)[mask][:, 1]
    n1 = fbm(p, 8, seed + 1); n2 = fbm(p, 40, seed + 2); n3 = fbm(p, 200, seed + 4, 2)
    sh, tr, bo = g < 1.5, (g >= 1.5) & (g < 2.5), g >= 2.5
    c = np.zeros((len(p), 3), np.float32)
    cs = np.tile(np.float32(L["shirt"]), (len(p), 1))
    if L["plaid"]:
        fx = 0.5 + 0.5 * np.sign(np.sin((p[:, 0] + n1 * 0.02) * 95)); fz = 0.5 + 0.5 * np.sign(np.sin((p[:, 2] + n1 * 0.02) * 95))
        cs = mix(cs, L["shirt2"], (fx + fz) * 0.38)
        cs = mix(cs, (178, 160, 130), ((np.abs(np.sin(p[:, 0] * 47.5)) < 0.06) | (np.abs(np.sin(p[:, 2] * 47.5)) < 0.06)) * 0.35)
    else:
        cs = mix(cs, L["shirt2"], ss(0.4, 0.65, n1))
    c = np.where(sh[:, None], cs, c); c = np.where(tr[:, None], np.float32(L["trousers"]), c); c = np.where(bo[:, None], np.float32(L["boots"]), c)
    weave = 0.5 + 0.25 * np.sin(p[:, 0] * 2600 + p[:, 1] * 2600) + 0.25 * np.sin(p[:, 2] * 2600)
    c *= (0.72 + 0.35 * n2 + 0.22 * (n3 - 0.5))[:, None] * (0.94 + 0.12 * weave)[:, None]
    low = 1 - ss(0.05, 0.55, p[:, 2])
    dirt = np.clip(ss(0.45, 0.72, fbm(p, 13, seed + 61)) * 0.7 + low * ss(0.25, 0.6, n2) * 0.85, 0, 1)
    c = mix(c, (72, 58, 42), dirt * 0.75)
    front = ss(0.05, -0.08, p[:, 1])
    st = fbm(p, (42, 42, 10), seed + 71, 3)
    dn = np.hypot(p[:, 0] * 1.0, (p[:, 2] - d["neck"][2]) * 0.38)
    bl = np.clip((1 - ss(0.05, 0.16, dn + (st - 0.5) * 0.2)) * front * L["blood"], 0, 1)
    bl = np.maximum(bl, ss(0.60, 0.68, fbm(p, 12, seed + 77)) * 0.9)
    s1, _, sid = worley(p, 30, seed + 79); bl = np.maximum(bl, (s1 < 0.22 * sid) * (n1 > 0.48) * 0.9)
    c = mix(c, mix(np.tile(np.float32((66, 13, 10)), (len(p), 1)), (32, 11, 9), ss(0.35, 0.7, n2)), bl * 0.88)
    c *= 1.15 * (0.55 + 0.45 * ao)[:, None]
    fold = fbm(p, (26, 26, 11), seed + 81, 3); fold2 = np.abs(fbm(p, (55, 55, 24), seed + 83, 2) - 0.5) * 2
    h = np.where(bo, n3 * 0.0012 + n2 * 0.002, fold * 0.016 + (1 - fold2) * 0.004 + weave * 0.00025 + n3 * 0.0008)
    # frayed hems, long rips and a few holes
    fr = fbm(p, (38, 38, 15), seed + 101, 4); rip = np.abs(fbm(p, (19, 19, 5), seed + 103, 3) - 0.5)
    thread = vn(p, (900, 900, 60), seed + 105)
    keep = ss(0.0, 0.05, (hem - 0.03) - np.clip(fr - 0.36, 0, 1) * 1.6 + (thread - 0.5) * 0.10)
    keep *= 1 - ss(0.012, 0.004, rip) * ss(0.50, 0.58, fbm(p, 7, seed + 107))
    keep *= 1 - ss(0.665, 0.685, fbm(p, 15, seed + 109, 4) + (thread - 0.5) * 0.03)
    keep = np.where(bo, 1, keep)
    c = mix(c, c * 0.55, np.clip((1 - ss(0.0, 0.12, hem - np.clip(fr - 0.36, 0, 1) * 1.6)), 0, 1) * ~bo)
    im = np.zeros((res * res, 4), np.float32); im[mask, :3] = c; im[mask, 3] = keep * 255
    Image.fromarray(np.clip(im.reshape(res, res, 4)[::-1], 0, 255).astype(np.uint8)).save(os.path.join(OUT, name + "_cloth_diff.webp"), quality=90, exact=True)
    full = np.zeros((res * res, 3), np.float32); full[mask] = p
    Image.fromarray(normal_from(h, full, mask, res)[::-1].astype(np.uint8)).save(os.path.join(OUT, name + "_cloth_nor.jpg"), quality=90, subsampling=0)
    print("PAINTED", name)


for n in LOOK:
    if WHICH in ("all", n) and os.path.exists(os.path.join(WORK, n + "_maps.npz")): paint(n)
