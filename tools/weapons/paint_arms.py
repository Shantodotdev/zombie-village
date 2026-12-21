"""Position/AO/mask maps -> the shared arm textures. python3 tools/weapons/paint_arms.py <workdir>

Noise helpers are copied from tools/zombies/paint_humans.py."""
import sys, os
import numpy as np
from PIL import Image

WORK = sys.argv[1]
OUT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "public", "assets", "models", "arms"))
os.makedirs(OUT, exist_ok=True)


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


d = np.load(os.path.join(WORK, "arms_maps.npz"))
pos = d["pos"]; res = pos.shape[0]; pf = pos.reshape(-1, 3)
mask = np.abs(pf).sum(1) > 1e-6
world = pf[mask].astype(np.float32)
nrm = d["nrm"].reshape(-1, 3)[mask]
ao = np.clip(d["ao"].reshape(-1, 3)[mask][:, 0], 0, 1)
mk = d["mask"].reshape(-1, 3)[mask]
part = np.rint(mk[:, 0]).astype(int)
nail = np.clip(mk[:, 1], 0, 1)
var = np.clip(np.floor((world[:, 0] + 1.0) / 2.0), 0, 2).astype(int)
p = world.copy(); p[:, 0] -= var * 2.0
n = len(p)

# per texel anatomy, in the frame of its own arm
dors = np.zeros(n); t = np.zeros(n); u = np.zeros(n); knuck = np.zeros(n); crease = np.zeros(n)
wrinkle = np.zeros(n); tipd = np.full(n, 9.0); handw = np.zeros(n); fingers = np.zeros(n)
for i in range(3):
    m = var == i
    q = p[m]; nn = nrm[m]
    E, W, palm, J = d[f"{i}_elbow"], d[f"{i}_wrist"], d[f"{i}_palm"], d[f"{i}_joints"]
    a = (W - E) / np.linalg.norm(W - E)
    side = np.cross(a, palm); side /= np.linalg.norm(side)
    dors[m] = np.clip(-(nn @ palm), -1, 1)
    t[m] = (q - E) @ a / np.linalg.norm(W - E)
    off = q - E - np.outer((q - E) @ a, a)
    u[m] = np.arctan2(off @ side, off @ palm)  # 0 = inner side of the forearm
    handw[m] = ss(0.86, 1.05, t[m])
    kn = np.zeros(len(q)); cr = np.zeros(len(q)); wr = np.zeros(len(q)); td = np.full(len(q), 9.0)
    for f in range(5):
        for j in range(3):
            c = J[f][j]; ax = J[f][min(j + 1, 3)] - J[f][max(j - 1, 0)]; ax = ax / (np.linalg.norm(ax) + 1e-9)
            v = q - c; dist = np.linalg.norm(v, axis=1); along = v @ ax
            if not (j == 0 and f == 0):
                near = np.exp(-(dist / (0.0135 if j == 0 else 0.0115)) ** 2)
                kn = np.maximum(kn, near * (1.0 if j < 2 else 0.6))
                wob = (fbm(q, 260, 40 + j, 2) - 0.5) * 0.004
                wr = np.maximum(wr, near * (np.abs(np.sin((along + wob) * 1150)) ** 6))
                cr = np.maximum(cr, np.exp(-((along + wob * 0.4) / 0.0011) ** 2) * (1 - ss(0.011, 0.018, dist)))
        td = np.minimum(td, np.linalg.norm(q - J[f][3], axis=1))
    knuck[m] = kn; crease[m] = cr; wrinkle[m] = wr; tipd[m] = td

skin = part == 0
dorsal = ss(-0.1, 0.55, dors) * skin
palmar = ss(0.0, 0.6, -dors) * ss(0.88, 1.02, t) * skin
n1 = fbm(p, 16, 3); n2 = fbm(p, 55, 7); n3 = fbm(p, 210, 11, 3); fine = fbm(p, 900, 13, 2)

# ------------------------------------------------ skin
c = np.tile(np.float32((158, 108, 82)), (n, 1))
c = mix(c, (132, 88, 64), ss(0.42, 0.68, n1) * 0.7)
c = mix(c, (170, 104, 86), ss(0.5, 0.72, fbm(p, 34, 21)) * 0.55)      # ruddy patches
c = mix(c, (180, 134, 106), ss(0.46, 0.7, fbm(p, 90, 23)) * 0.35)
c = mix(c, (186, 132, 110), palmar * 0.75)                             # paler palm
c = mix(c, (168, 92, 74), knuck * dorsal * 0.6)
c = mix(c, (164, 96, 82), (1 - ss(0.004, 0.016, tipd)) * skin * 0.45)  # flushed finger tips
c *= (0.88 + 0.24 * n3)[:, None] * (0.93 + 0.14 * fine)[:, None]
# faint veins: back of the hand and inside of the wrist
wp = p + np.stack([vn(p, 45, 5), vn(p, 45, 6), vn(p, 45, 7)], -1) * 0.022
wa, wb, _ = worley(wp, np.float32(38), 50)
vein = (1 - ss(0.0, 0.11, wb - wa)) * ss(0.40, 0.6, fbm(p, 11, 41)) * skin * (1 - knuck) * (1 - ss(1.3, 1.5, t))
vein *= np.maximum(dorsal * ss(0.6, 0.95, t), palmar * 0 + ss(0.3, 0.8, -dors) * (1 - ss(0.85, 1.0, t)))
c = mix(c, (112, 108, 104), vein * 0.34)
# pores / follicles and short arm hair
s1, _, sid = worley(p, np.float32(520), 61)
pore = (1 - ss(0.12, 0.34, s1)) * (sid > 0.45) * skin
c = mix(c, (96, 62, 46), pore * 0.3)
hairs = ss(0.70, 0.80, vn(p, (1100, 1100, 190), 63)) * ss(0.4, 0.7, n2) * skin * (1 - ss(0.82, 0.98, t)) * ss(-0.5, 0.4, dors)
c = mix(c, (68, 46, 32), hairs * 0.55)
freck = (1 - ss(0.1, 0.22, worley(p, np.float32(180), 67)[0])) * (fbm(p, 20, 69) > 0.55) * dorsal
c = mix(c, (116, 72, 52), freck * 0.5)
c = mix(c, (126, 78, 62), np.clip(wrinkle * dorsal + crease * skin, 0, 1) * 0.5)
# nails: pink plate, pale free edge with grime under it
c = mix(c, (170, 112, 100), nail * 0.8)
edge = nail * (1 - ss(0.0085, 0.0115, tipd))
c = mix(c, (176, 156, 128), edge * 0.7)
c = mix(c, (50, 36, 24), np.clip(edge * ss(0.35, 0.6, n3) * 1.3 + nail * (1 - nail) * 2.2 * ss(0.3, 0.6, n2), 0, 1) * 0.8)
# dirt: broad smudges, knuckles, creases and cavities
dirt = ss(0.50, 0.74, fbm(p, 24, 71)) * 0.55 + knuck * ss(0.36, 0.66, n2) * 0.6 + crease * 0.5 + wrinkle * 0.3 + (1 - ss(0.35, 0.85, ao)) * 0.55
dirt = np.clip(dirt + (1 - ss(0.004, 0.02, tipd)) * ss(0.42, 0.62, n2) * 0.4, 0, 1) * skin
c = mix(c, (78, 58, 40), dirt * (0.45 + 0.55 * n3) * 0.85)
h = fine * 0.00012 + n3 * 0.00028 - pore * 0.00012 + vein * 0.00045 - wrinkle * 0.0006 * (0.4 + dorsal) - crease * 0.0008 + nail * 0.0004 + hairs * 0.00015
rough = 0.52 + 0.16 * n3 + 0.2 * dirt - 0.24 * nail * (1 - dirt)

# ------------------------------------------------ linen sleeve
sl = part == 1
ang = u * 0.04
warp = vn(np.stack([ang, t * 0.265, ang], -1), (1400, 90, 1400), 5)
weft = vn(np.stack([ang, t * 0.265, ang], -1), (90, 1400, 90), 6)
weave = (np.sin(ang * 3900) * np.sin(t * 0.265 * 3900))
lc = np.tile(np.float32((150, 134, 104)), (n, 1))
lc = mix(lc, (122, 106, 80), ss(0.4, 0.68, n1))
lc *= (0.72 + 0.3 * warp + 0.28 * weft)[:, None] * (0.95 + 0.07 * weave)[:, None]
lc = mix(lc, (86, 68, 48), np.clip(ss(0.45, 0.72, fbm(p, 22, 81)) * 0.7 + (1 - ss(0.3, 0.9, ao)) * 0.8 + ss(0.24, 0.32, t) * 0.35, 0, 1) * 0.8)
hem = np.exp(-((t - 0.285) / 0.004) ** 2) * (np.sin(ang * 2400) > -0.3)
lc = mix(lc, (90, 76, 56), hem * 0.7)
fold = fbm(np.stack([ang, t * 0.265, ang], -1), (55, 130, 55), 83, 3)
c = np.where(sl[:, None], lc, c)
h = np.where(sl, fold * 0.0045 + weave * 0.00016 + warp * 0.0002 + weft * 0.0002 - hem * 0.0003, h)
rough = np.where(sl, 0.93, rough)

# ------------------------------------------------ leather bracer
br = part == 2
g1, g2, gid = worley(p, np.float32(420), 91)
grain = ss(0.0, 0.25, g2 - g1)
bc = np.tile(np.float32((84, 52, 32)), (n, 1))
bc = mix(bc, (54, 34, 22), ss(0.4, 0.66, fbm(p, 30, 93)))
bc *= (0.8 + 0.2 * grain + 0.2 * gid)[:, None]
wear = np.clip(np.exp(-((t - 0.465) / 0.012) ** 2) + np.exp(-((t - 0.895) / 0.012) ** 2) + ss(0.62, 0.74, fbm(p, 60, 95)), 0, 1)
bc = mix(bc, (132, 94, 62), wear * 0.55)
scratch = ss(0.74, 0.8, vn(p, (600, 600, 60), 97)) * (n2 > 0.5)
bc = mix(bc, (140, 104, 74), scratch * 0.5)
stitch = (np.exp(-((t - 0.49) / 0.0038) ** 2) + np.exp(-((t - 0.87) / 0.0038) ** 2)) * (np.abs(np.sin(u * 0.038 * 850)) > 0.45)
bc = mix(bc, (168, 140, 100), stitch * 0.9)
# lacing on the inner side: two thongs crossing between eyelets
x = u * 0.033
tri = np.abs(((t - 0.52) / 0.075) % 2 - 1) * 2 - 1
inner = (np.abs(x) < 0.016) & (t > 0.515) & (t < 0.845)
lace = (1 - ss(0.0016, 0.0024, np.minimum(np.abs(x - 0.011 * tri), np.abs(x + 0.011 * tri)))) * inner
gap = (1 - ss(0.009, 0.0105, np.abs(x))) * (t > 0.50) * (t < 0.86)
bc = mix(bc, (38, 24, 16), gap * 0.6)
bc = mix(bc, (116, 82, 50), lace)
eye = np.exp(-(((np.abs(x) - 0.012) / 0.002) ** 2 + ((((t - 0.52) / 0.075 + 0.5) % 1 - 0.5) * 0.02 / 0.002) ** 2)) * inner
bc = mix(bc, (24, 18, 14), eye)
bc = mix(bc, (58, 42, 28), np.clip(ss(0.5, 0.72, fbm(p, 26, 99)) * 0.6 + (1 - ss(0.4, 0.9, ao)) * 0.6, 0, 1))
c = np.where(br[:, None], bc, c)
h = np.where(br, grain * 0.00022 + n3 * 0.0002 + lace * 0.0022 - gap * 0.0007 + stitch * 0.0006 - scratch * 0.0002, h)
rough = np.where(br, 0.5 + 0.2 * n2 + 0.15 * wear, rough)

c *= (0.42 + 0.58 * ao)[:, None]


def put(name, val, fill, q=92):
    im = np.zeros((res * res, 3), np.float32) + np.float32(fill); im[mask] = val
    Image.fromarray(np.clip(im.reshape(res, res, 3)[::-1], 0, 255).astype(np.uint8)).save(os.path.join(OUT, name + ".jpg"), quality=q, subsampling=0)


put("diff", c, (110, 80, 60))
put("arm", np.stack([ao, np.clip(rough, 0.05, 1), np.zeros(n)], -1) * 255, (255, 180, 0), 90)
full = np.zeros((res * res, 3), np.float32); full[mask] = world
Image.fromarray(normal_from(h, full, mask, res)[::-1].astype(np.uint8)).save(os.path.join(OUT, "nor.jpg"), quality=92, subsampling=0)
print("PAINTED", res)
