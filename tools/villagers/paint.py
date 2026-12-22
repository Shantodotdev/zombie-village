"""
Stage 2: baked maps -> skin and cloth textures for the living villagers.
  python3 tools/villagers/paint.py <workdir> <id|all> <outdir> [skin|cloth]
"""
import sys, os
import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from noise3 import h3, vn, fbm, worley, ss, mix, slopes, encode, poly2, g, solid
from people import PEOPLE

WORK, WHICH, OUT = sys.argv[1:4]
PART = sys.argv[4] if len(sys.argv) > 4 else "both"
os.makedirs(OUT, exist_ok=True)
SHIRT, TROUSERS, BOOT, COLLAR, BELT, STRAP, SKIRT, BUCKLE, CARDS, VEST, APRON, SHAWL, SCARF, HAT, CAP, BEARD, BRAID, CUFF, ROPE = range(1, 20)
f32 = np.float32


def blur(a, r):
    """Box blur, three passes, on a 2D array."""
    for ax in (0, 1):
        for _ in range(3):
            c = np.cumsum(np.pad(a, [(r + 1, r) if k == ax else (0, 0) for k in (0, 1)], mode="edge"), axis=ax)
            a = (np.take(c, range(2 * r + 1, c.shape[ax]), ax) - np.take(c, range(0, c.shape[ax] - 2 * r - 1), ax)) / (2 * r + 1)
    return a


def jpg(name, arr, q, shrink=1, sub=0):
    im = Image.fromarray(np.clip(arr[::-1], 0, 255).astype(np.uint8))
    if shrink > 1: im = im.resize((im.width // shrink, im.height // shrink), Image.BOX)
    im.save(os.path.join(OUT, name + ".jpg"), quality=q, subsampling=sub, optimize=True)


def full(v, mask, res, fill=0.0):
    a = np.full((res * res,) + np.shape(v)[1:], fill, np.float32); a[mask] = v; return a.reshape((res, res) + np.shape(v)[1:])


def tint(c, m, k):
    """Multiply colour c towards c*m by k (0..1)."""
    return c * (1 + (f32(m) - 1) * np.asarray(k, np.float32)[:, None])


# ------------------------------------------------------------------ skin
def paint_skin(name, d, L, seed, person):
    pos = d["skin_pos"]; res = pos.shape[0]; pf = pos.reshape(-1, 3); mask = np.abs(pf).sum(1) > 1e-6; p = pf[mask]; N = len(p)
    ao = np.clip(d["skin_ao"].reshape(-1)[mask].astype(f32), 0, 1); mk = np.clip(d["skin_mask"].reshape(-1, 3)[mask].astype(f32), 0, 1); kk = d["skin_kind"].reshape(-1, 3)[mask].astype(f32); kind = np.rint(kk[:, 0]); nr = d["skin_nrm"].reshape(-1, 3)[mask].astype(f32)
    H = dict(zip(d["bones"], d["heads"])); eyeL, eyeR, er, mouth, nose = d["eye_l"], d["eye_r"], float(d["eye_rad"]), d["mouth"], d["nose"]; lw = float(d["lipw"]); lt, lb = float(d["liptop"]), float(d["lipbot"])
    x, y, z = p.T; ax = np.abs(x); ex0, ez0 = abs(float(eyeL[0])), float(eyeL[2]); skin = kind == 0; nk = H["neck_01"]; hy = H["head"][1]
    onhead = skin & (z > nk[2] - 0.02) & (ax < 0.12); front = nr[:, 1] < 0.35; face = onhead & front & (y < hy + 0.02)
    n1 = fbm(p, 9, seed); n2 = fbm(p, 34, seed + 3); n3 = fbm(p, 130, seed + 6, 3); fine = fbm(p, 620, seed + 9, 2); w1 = fbm(p, 45, seed + 12, 3) - 0.5; W, tan, red = L["wrinkle"], L["tan"], L["red"]
    # ---- complexion: one living hue, warm variation, blood close to the surface
    c = solid(L["skin"], N)
    expo = np.where(onhead, 1.0, ss(nk[2] - 0.12, nk[2] - 0.03, z) * (ax < 0.12)); lim = np.zeros(N, f32)
    for s in "lr":
        E, A = H[f"lowerarm_{s}"], H[f"hand_{s}"]; ar = (A - E) / np.linalg.norm(A - E); t = (p - E) @ ar; lim = np.maximum(lim, (x * E[0] > 0) * (ax > abs(E[0]) - 0.03) * (0.35 + 0.65 * ss(0.02, 0.22, t)))
    expo = np.maximum(expo, lim); c = tint(c, (0.93, 0.855, 0.78), expo * tan * 0.85); c = tint(c, (1.04, 1.03, 1.03), (1 - expo) * 0.8)
    c = tint(c, (1.03, 0.94, 0.90), (n1 - 0.5) * 2.2 * 0.5); c = tint(c, (0.96, 0.99, 0.94), ss(0.48, 0.70, fbm(p, 15, seed + 31)) * 0.5)
    c *= (1 + 0.085 * (n3 - 0.5) + 0.06 * (fine - 0.5) + 0.07 * (n2 - 0.5))[:, None]
    eb = lambda px, pz, rx, rz: np.exp(-(((ax - px) / rx) ** 2 + ((z - pz) / rz) ** 2))
    chz = mouth[2] * 0.42 + ez0 * 0.58 - 0.006
    flush = (0.85 * eb(ex0 * 1.38, chz, 0.022, 0.017) + 0.70 * g(np.linalg.norm(p - nose - (0, 0.006, 0), axis=1), 0.0150) + 0.15 * eb(0, nose[2] + 0.018, 0.012, 0.022) + 0.45 * eb(0, mouth[2] - 0.036, 0.016, 0.010)) * face
    ear = onhead * ss(0.068, 0.076, ax) * ss(-0.006, 0.010, y - hy + 0.018) * (z < ez0 + 0.03) * (z > mouth[2]); flush = np.maximum(flush, ear * 0.9); flush = np.maximum(flush, face * 0.16)
    cap = fbm(p + w1[:, None] * 0.01, 300, seed + 33, 3); flush = flush * (0.72 + 0.56 * n2) * red
    c = tint(c, (1.015, 0.80, 0.765), flush * 0.85); c = tint(c, (1.0, 0.74, 0.72), flush * ss(0.53, 0.66, cap) * (0.10 + 0.38 * W))
    c = tint(c, (0.965, 0.985, 0.945), eb(0, ez0 + 0.050, 0.05, 0.016) * face * 0.7)                                      # forehead is paler and yellower
    sun = (z < nk[2] + 0.02) * (z > nk[2] - 0.16) * (ax < 0.08) * front * skin; c = tint(c, (1.0, 0.84, 0.80), sun * tan * 0.45)
    # ---- eye surround: thin skin, a little cooler and redder
    ex, ez = (ax - ex0) / er, (z - ez0) / er; dl = np.minimum(np.linalg.norm(p - eyeL, axis=1), np.linalg.norm(p - eyeR, axis=1)) / er
    under = np.exp(-((ex + 0.15) / 1.0) ** 2 - ((ez + 0.98) / 0.42) ** 2) * face; lid = np.exp(-(ex / 1.15) ** 2 - ((ez - 0.55) / 0.42) ** 2) * face
    c = tint(c, (0.90, 0.80, 0.82), under * (0.42 + 0.35 * W)); c = tint(c, (0.97, 0.90, 0.88), lid * 0.4); c = tint(c, (0.90, 0.76, 0.74), eb(ex0 - er * 1.15, ez0 + 0.001, 0.0045, 0.008) * face * 0.6)
    lidrim = (1 - ss(1.035, 1.10, dl)) * onhead; c = mix(c, (196, 122, 108), lidrim * 0.75)
    lash = g(dl - 1.115, 0.035) * onhead * (ez < 0.8); c = tint(c, (0.42, 0.34, 0.32), lash * np.where(ez > -0.15, 0.75, 0.38))
    # ---- creases: depth 0..1, only as deep as the age allows
    wx, wz = ax + w1 * 0.005, z + (n2 - 0.5) * 0.004; cr = np.zeros(N, f32); smf = np.zeros(N, f32)
    naso = [(0.0165, nose[2] + 0.010), (0.0235, nose[2] - 0.004), (lw + 0.0095, mouth[2] + 0.010), (lw + 0.0105, mouth[2] - 0.006)]
    smf = np.maximum(smf, g(poly2(wx, wz, naso), 0.0042) * (0.25 + 0.75 * W)); smf = np.maximum(smf, g(poly2(wx, wz, [(lw + 0.007, mouth[2] - 0.010), (lw + 0.003, mouth[2] - 0.030)]), 0.0032) * W * 0.6)
    rb = np.hypot(ex * 0.72, ez + 0.10); cr = np.maximum(cr, g((rb - 1.38 + 0.3 * w1) * er, 0.0011) * (ez < -0.3) * 0.34 * (0.25 + W) * (0.3 + 1.1 * ss(0.4, 0.6, n1))); smf = np.maximum(smf, g((rb - 1.85 - 0.1 * ex + 0.5 * w1) * er, 0.0026) * (ez < -0.5) * (ex < 0.7) * ss(-1.05, -0.5, ex) * 0.34 * W)
    cr = np.maximum(cr, g((np.hypot(ex * 0.75, ez) - 1.12) * er, 0.0010) * (ez > 0.2) * 0.45)
    for k in range(5):
        an = 0.60 - 0.33 * k; q0 = (ex0 + er * 1.52, ez0 - er * 0.05); ln = 0.011 + 0.006 * ((k * 7) % 3) / 2; cr = np.maximum(cr, g(poly2(wx, wz, [q0, (q0[0] + ln * np.cos(an), q0[1] + ln * np.sin(an) - 0.002)]), 0.0008) * ss(0.12, 0.6, W) * 0.72)
    fh = ss(er * 1.9, er * 2.6, z - ez0) * (1 - ss(0.046, 0.060, z - ez0)) * (1 - ss(0.030, 0.050, ax)); wav = (z + 0.0035 * np.sin(ax * 80 + seed) + w1 * 0.007) / 0.0098
    cr = np.maximum(cr, np.abs(np.cos(np.pi * wav)) ** 14 * fh * W * 0.9 * (0.4 + 0.9 * ss(0.4, 0.6, vn(p, (18, 18, 90), seed + 3)))); cr = np.maximum(cr, g(poly2(wx, wz, [(0.0065, ez0 + er * 0.7), (0.0085, ez0 + er * 1.9)]), 0.0011) * W * 0.75)
    cr *= face * (0.45 + 0.8 * ss(0.32, 0.62, n2)); smf *= face; neck = skin & (z < mouth[2] - 0.055) & (z > nk[2] - 0.06) & (ax < 0.09)
    ncr = (neck * np.abs(np.cos(np.pi * (z + 0.1 * ax + w1 * 0.014) / 0.019)) ** 22 * (0.15 + 0.5 * W)); cr = np.maximum(cr, ncr * 0.35); cross = worley(p + w1[:, None] * 0.002, 420, seed + 71); netl = 1 - ss(0.0, 0.16, cross[1] - cross[0])
    c = tint(c, (0.80, 0.66, 0.60), cr * 0.55); c = tint(c, (0.93, 0.83, 0.79), smf * 0.45)
    # ---- freckles and sun spots
    s1, _, sid = worley(p, 230, seed + 55); s2, _, sid2 = worley(p, 95, seed + 57); zone = np.clip(eb(ex0 * 0.95, chz + 0.004, 0.030, 0.016) + eb(0, nose[2] + 0.014, 0.018, 0.018) + 0.35 * face + 0.45 * lim, 0, 1)
    c = tint(c, (0.80, 0.66, 0.54), (1 - ss(0.10, 0.34, s1 + (sid < 0.5) * 9 + (fine - 0.5) * 0.2)) * zone * L["freckle"] * 0.75 * skin); c = tint(c, (0.83, 0.70, 0.60), (1 - ss(0.08, 0.30, s2 + (sid2 < 0.72) * 9 + (n3 - 0.5) * 0.3)) * (0.25 * L["freckle"] + 0.45 * W) * expo * skin)
    m1, _, mid = worley(p, 26, seed + 59); c = tint(c, (0.42, 0.30, 0.25), (1 - ss(0.022, 0.040, m1)) * (mid > 0.90) * skin * 0.85)                                                                                      # a mole or two
    # ---- lips
    lips = mk[:, 1] * onhead; lipm = ss(0.30, 0.75, lips + (n3 - 0.5) * 0.25); fur = np.abs(np.sin(x * 1150 + n3 * 7 + n2 * 5)) ** 5; c = mix(c, f32(L["lips"]) * (0.93 + 0.16 * n3)[:, None], lipm * (0.74 if person['gender'] < 0.5 else 0.52)); c = tint(c, (0.78, 0.66, 0.66), lipm * fur * 0.13)
    seam = g(z - (mouth[2] + (np.median(z[(lips > 0.9) & (ax < 0.004)]) - mouth[2]) * 0 if ((lips > 0.9) & (ax < 0.004)).any() else mouth[2]), 0.0008); inner = ss(0.62, 0.35, ao) * lipm; c = tint(c, (0.45, 0.30, 0.30), inner * 0.85); c = tint(c, (0.70, 0.50, 0.48), eb(lw, mouth[2], 0.0028, 0.0022) * face * 0.7)
    # ---- hands: knuckles, nails, work grime
    knuck = np.zeros(N, f32); joint = np.zeros(N, f32); tip = np.zeros(N, f32); hand = np.zeros(N, f32)
    for s in "lr":
        side = x * H[f"hand_{s}"][0] > 0; ha, m = H[f"hand_{s}"], H[f"middle_01_{s}"]; near = side & (np.linalg.norm(p - m, axis=1) < 0.16); hand = np.maximum(hand, near * ss(-0.04, 0.03, (p - ha) @ ((m - ha) / np.linalg.norm(m - ha))))
        for f in ("thumb", "index", "middle", "ring", "pinky"):
            e = H[f"{f}_03_{s}"]; k = e - H[f"{f}_02_{s}"]; k = k / np.linalg.norm(k); tip = np.maximum(tip, near * ss(0.006, 0.022, (p - e) @ k) * (np.linalg.norm(p - e, axis=1) < 0.035))
            for i in (1, 2, 3):
                j = H[f"{f}_0{i}_{s}"]; q = p - j; t = q @ k; rd = np.linalg.norm(q, axis=1); joint = np.maximum(joint, near * g(rd, 0.0125 if i > 1 else 0.016))
                if i > 1: knuck = np.maximum(knuck, near * (rd < 0.017) * np.maximum(np.maximum(g(t - 0.0024, 0.0006), g(t + 0.0020, 0.0006)), np.maximum(g(t, 0.0006), g(t - 0.0048, 0.0005) * 0.6)))
    hw = L["hands"]; c = tint(c, (1.0, 0.80, 0.76), np.clip(joint * 0.65 + tip * 0.55, 0, 1) * 0.75); knuck = knuck * (0.35 + 0.9 * ss(0.42, 0.62, fbm(p, 210, seed + 45, 2))); c = tint(c, (0.80, 0.68, 0.62), knuck * (0.22 + 0.22 * hw)); c = tint(c, (0.86, 0.84, 0.84), hand * ss(0.5, 0.62, fbm(p, (60, 60, 28), seed + 44)) * 0.22 * (0.4 + W))
    grime = hand * hw * (0.35 * ss(0.45, 0.70, fbm(p, 60, seed + 62)) + 0.5 * netl * ss(0.4, 0.6, n2) + 0.4 * knuck); c = tint(c, (0.66, 0.56, 0.47), grime * 0.62)
    nail = ss(0.35, 0.70, mk[:, 2]) * hand; edge = g(mk[:, 2] - 0.42, 0.20) * hand * (mk[:, 2] > 0.04); c = mix(c, (218, 164, 146), nail * 0.75); c = tint(c, (0.62, 0.46, 0.40), edge * (0.35 + 0.4 * hw)); c = tint(c, (0.94, 0.90, 0.84), nail * hw * 0.6 * ss(0.35, 0.6, n3))
    # ---- hair roots, shaved shadow, brows
    hc = f32(L["hair"]); rnd = h3((p * 2300).astype(np.int32), seed); strand = fbm(p, (700, 700, 120), seed + 80, 2); cov = ss(0.30, 1.05, mk[:, 0] * skin + (strand - 0.5) * 0.9 + (n3 - 0.5) * 0.3) * ss(0.02, 0.2, mk[:, 0]); c = mix(c, hc * (0.55 + 0.5 * strand)[:, None], cov * (0.50 + 0.38 * mk[:, 0]))
    line = mouth[2] + 0.012 + np.maximum(0, ax - 0.040) * 1.15 + np.maximum(0, ax - 0.060) * 3.0; jaw = onhead * ss(0.006, -0.006, z - line) * ss(mouth[2] - 0.080, mouth[2] - 0.058, z) * ss(0.012, -0.008, y - hy + 0.012) * (1 - ss(1.05, 0.80, np.hypot(ax / 0.031, (z - mouth[2]) / 0.0135))) * ((z < mouth[2]) | (ax > 0.031))
    must = onhead * ss(1.05, 0.75, np.hypot(ax / (lw * 1.18), (z - lt - 0.0065) / 0.0085)) * (z > lt - 0.002) * (nr[:, 1] < 0.4); beard = np.maximum(jaw, must) * (1 - lipm)
    if person["beard"]: bh = hc * (1 - L["beardgrey"]) + f32((168, 162, 152)) * L["beardgrey"]; c = mix(c, bh * (0.52 + 0.45 * strand)[:, None], np.maximum(beard * (0.52 + 0.42 * (rnd > 0.42)) * 0.92, ss(0.55, 0.95, beard) * 0.96))
    elif L["shadow"]: c = tint(c, (0.80, 0.82, 0.84), beard * L["shadow"] * (0.5 + 0.8 * (rnd > 0.6)))
    t = np.clip((ax - 0.0125) / 0.040, 0, 1); bz = ez0 + er * 1.13 + 0.0085 * np.sin(np.minimum(1, t * 1.25) * 2.3) - 0.004 * t; bw = (0.0030 + 0.0010 * person["brow"]) * (1 - 0.62 * t ** 1.5) * ss(-0.02, 0.10, (ax - 0.0125) / 0.040 + 0.03)
    brow = g(z - bz + (n3 - 0.5) * 0.0025, np.maximum(bw, 1e-4)) * ss(0.0095, 0.0145, ax) * (1 - ss(0.050, 0.056, ax)) * face; th_ = 0.80 - 1.05 * t; ba = (ax - 0.03) * np.cos(th_) + (z - bz) * np.sin(th_); bb = -(ax - 0.03) * np.sin(th_) + (z - bz) * np.cos(th_); bst = fbm(np.stack([bb, ba, 0 * bb], -1).astype(f32), (1150, 120, 1), seed + 85, 2); c = mix(c, hc * 0.72, np.clip(brow * (0.50 + 0.75 * ss(0.30, 0.66, bst)), 0, 1) * 0.74)
    # ---- shade: light bleeds red through skin, so creases go warm, never grey
    a = np.clip(ao, 0.02, 1); a = a + (1 - a) * 0.65 * onhead * ss(0.0, 0.3, mk[:, 0]) + (1 - a) * 0.5 * onhead * ss(0.02, 0.05, z - ez0) * (mk[:, 0] <= 0); a = np.clip(a, 0, 1); a = a + (1 - a) * np.clip(lid * 0.6 + under * 0.35 + beard * 0.4 * bool(person['beard']), 0, 0.6); a = np.where(onhead & bool(person.get('hat')), 0.55 + 0.45 * a, a); c = c * np.stack([0.66 + 0.34 * a ** 0.7, 0.54 + 0.46 * a ** 0.95, 0.50 + 0.50 * a ** 1.05], -1)
    nostril = ss(0.30, 0.12, ao) * onhead * (np.linalg.norm(p - nose, axis=1) < 0.03); c = tint(c, (0.40, 0.22, 0.20), nostril * 0.8)
    # ---- knitted stockings on the shins of the skirted
    rib = 0.0; knit = np.zeros(N, bool)
    if L.get("stocking"):
        knit = skin & (np.rint(kk[:, 1]) == 0) & (z < H["pelvis"][2]) ; an = np.arctan2(p[:, 1] - H["calf_l"][1], ax - abs(H["calf_l"][0])); rib = np.sin(an * 60) * 0.5 + 0.5; stc = f32(L["stocking"]) * (0.80 + 0.18 * rib + 0.22 * (n2 - 0.5) + 0.16 * (np.sin(z * 2 * np.pi / 0.0035) * 0.5))[:, None] * (0.55 + 0.45 * a)[:, None]; c = np.where(knit[:, None], stc, c)
    # ---- eyes
    ec = np.where((np.linalg.norm(p - eyeL, axis=1) < np.linalg.norm(p - eyeR, axis=1))[:, None], eyeL, eyeR); v = (p - ec) / er; v = v / np.linalg.norm(v, axis=1, keepdims=True); ang = np.arccos(np.clip(-v[:, 1], -1, 1)); phi = np.arctan2(v[:, 2], v[:, 0]); eye = kind == 1
    R = 0.43; q = ang / R; pol = np.stack([np.cos(phi) * 3, np.sin(phi) * 3, ang * 1.2], -1); fib = fbm(pol.astype(f32), (9, 9, 5), seed + 7, 3); fib2 = fbm(pol.astype(f32), (3, 3, 9), seed + 8, 2); vein = 1 - ss(0.0, 0.045, np.abs(fbm(p, (260, 260, 260), seed + 11, 3) - 0.5))
    e = solid((226, 217, 206), N); e = tint(e, (1.0, 0.86, 0.82), ss(0.55, 1.05, np.abs(v[:, 0])) * 0.55 + vein * ss(0.45, 0.9, ang) * 0.30); ir = f32(L["iris"]) * (0.42 + 0.72 * fib)[:, None]; ir = mix(ir, ir.mean(1, keepdims=True), 0.25); ir = tint(ir, (1.25, 1.10, 0.82), g(q - 0.47, 0.13) * (0.4 + 0.8 * fib2)); ir = tint(ir, (0.34, 0.34, 0.38), ss(0.80, 0.99, q) * 0.85); ir = tint(ir, (0.55, 0.55, 0.60), ss(0.10, 0.75, v[:, 2] / R + 0.1) * 0.5); ir = tint(ir, (1.35, 1.35, 1.30), g(np.hypot(v[:, 0], v[:, 2] / R / 1.0 + 0.55), 0.5) * (q < 0.9) * 0.45)
    e = mix(e, ir, 1 - ss(0.93, 1.07, q)); e = mix(e, (10, 8, 8), 1 - ss(0.33, 0.42, q)); hl = np.hypot(v[:, 0] + 0.125, v[:, 2] - 0.135) ; e = mix(e, (250, 250, 248), (1 - ss(0.038, 0.062, hl)) * 0.92); hl2 = np.hypot(v[:, 0] - 0.13, v[:, 2] + 0.15); e = mix(e, (170, 178, 186), (1 - ss(0.02, 0.07, hl2)) * 0.30)
    e = e * np.stack([0.42 + 0.58 * ss(0.05, 0.75, ao)] * 3, -1) * (1 - 0.38 * ss(0.16, 0.42, v[:, 2]))[:, None]; tear = eb(ex0 - er * 0.93, ez0 - 0.0005, 0.0028, 0.0035) * eye; e = mix(e, (206, 134, 122), tear * 0.8); c = np.where(eye[:, None], e, c); c = np.where((kind == 5)[:, None], f32((58, 24, 22)), c)
    # ---- relief
    po = worley(p, 760, seed + 13); pit = (1 - ss(0.10, 0.52, po[0])); oily = np.clip(eb(0, nose[2] + 0.006, 0.020, 0.022) + eb(ex0 * 1.05, chz, 0.026, 0.018) + 0.5 * eb(0, ez0 + 0.045, 0.045, 0.02) + 0.3 * eb(0, mouth[2] - 0.035, 0.02, 0.012), 0, 1)
    h = -pit * (0.000055 + 0.00012 * oily) * onhead + (fine - 0.5) * 0.00012 + (n3 - 0.5) * 0.00022 + (n2 - 0.5) * 0.0005 * onhead * (0.3 + W) - cr * 0.00062 - smf * 0.0011 * (0.4 + W) - netl * 0.000055 * (1 - onhead * 0.6) * (1 + hand) - knuck * 0.00026 - lipm * fur * 0.00012 + nail * 0.0006 - edge * 0.0004 + cov * strand * 0.0012 + brow * bst * 0.0005 + beard * bool(person["beard"]) * strand * 0.0009
    h = np.where(knit, rib * 0.0011 + n3 * 0.0006, h); h = np.where(eye, 0, h); P3 = full(p, mask, res); gu, gv = slopes(h, P3, mask, res)
    c = tint(c, (0.90, 0.80, 0.76), pit * oily * 0.32 * skin * onhead)
    jpg(name + "_skin_diff", full(c, mask, res), 86, 1, 2); jpg(name + "_skin_nor", encode(gu, gv), 80, 1, 2)
    r = 0.56 + 0.10 * (n3 - 0.5) + 0.10 * (n2 - 0.5) + 0.05 * pit - 0.11 * oily - 0.05 * tip + 0.05 * W + 0.06 * hand; r = r * (1 - lipm) + 0.40 * lipm; r = r + 0.25 * cov + 0.10 * beard * bool(person["beard"]) - 0.15 * nail - 0.12 * lidrim
    r = np.where(knit, 0.92, r); r = np.where(eye, 0.07 + 0.05 * ss(0.5, 0.9, ang), r); jpg(name + "_skin_arm", full(np.stack([np.where(eye, 1, ao), np.clip(r, 0.05, 1), 0 * r], -1) * 255, mask, res), 84, 2)


# ------------------------------------------------------------------ cloth
def paint_cloth(name, d, L, seed, person):
    pos = d["cloth_pos"]; res = pos.shape[0]; pf = pos.reshape(-1, 3); mask = np.abs(pf).sum(1) > 1e-6; H = dict(zip(d["bones"], d["heads"])); p = pf[mask]; N = len(p); fold = d["cloth_fold"].reshape(-1, 4)[mask].astype(f32)
    ao = np.clip(d["cloth_ao"].reshape(-1)[mask].astype(f32), 0, 1); m3 = d["cloth_mask"].reshape(-1, 3)[mask].astype(f32); gm = np.rint(m3[:, 0]); hem = m3[:, 1]; cu, cv = d["cloth_cuv"].reshape(-1, 3)[mask][:, :2].T; nr = d["cloth_nrm"].reshape(-1, 3)[mask].astype(f32)
    x, y, z = p.T; ax = np.abs(x); waist = float(d["waist"]); nk = H["neck_01"]; is_ = lambda *k: np.isin(gm, k); any_ = lambda k: int((gm == k).sum()) > 1500; front, back = nr[:, 1] < -0.15, nr[:, 1] > 0.15
    n1 = fbm(p, 8, seed + 1); n2 = fbm(p, 40, seed + 2); n3 = fbm(p, 200, seed + 4, 2); w1 = fbm(p, 60, seed + 5, 2) - 0.5; h = np.zeros(N, f32); rough = np.full(N, 0.90, f32); metal = np.zeros(N, f32); keep = np.ones(N, f32); seam = np.zeros(N, f32); stitch = np.zeros(N, f32)
    # ---- folds of the drape: normals from the simulated original, ridges catch light, valleys keep dirt
    has = fold[:, 3] > 0.5; fn = np.where(has[:, None], fold[:, :3] * 2 - 1, f32((0, 0, 1))); F3 = full(fn, mask, res); M2 = mask.reshape(res, res)
    dv = (np.roll(F3[..., 0], -2, 1) - np.roll(F3[..., 0], 2, 1)) + (np.roll(F3[..., 1], -2, 0) - np.roll(F3[..., 1], 2, 0)); ok = blur(M2.astype(f32), 4) > 0.999; ridge = np.clip(blur(np.where(ok, dv, 0), 3), -0.35, 0.35).reshape(-1)[mask] * 3
    # ---- thread coordinates: round / along the trunk, the arms, the legs; lofted pieces bring their own
    yc = H["spine_03"][1]; U = np.arctan2(x, -(y - yc)) * 0.155; V = z.copy(); sleeve = np.zeros(N, bool); body = is_(SHIRT, TROUSERS, VEST, SHAWL)
    for s in "lr":
        A, B, C = H[f"upperarm_{s}"], H[f"lowerarm_{s}"], H[f"hand_{s}"]; d1 = (B - A) / np.linalg.norm(B - A); d2 = (C - B) / np.linalg.norm(C - B); a1 = (p - A) @ d1; a2 = (p - B) @ d2; low = a2 > 0; side = is_(SHIRT) & (x * A[0] > 0) & ((a1 > 0.012) | low) & (ax > abs(A[0]) * 0.8); al = np.where(low, np.linalg.norm(B - A) + a2, a1)
        rel = np.where(low[:, None], p - B - a2[:, None] * d2, p - A - a1[:, None] * d1); e1 = np.cross(d1, (0, 1, 0)); e1 /= np.linalg.norm(e1); e2 = np.cross(d1, e1); sleeve |= side; U = np.where(side, np.arctan2(rel @ e1, rel @ e2) * 0.055, U); V = np.where(side, -al, V)
        if not person.get("vest"): seam = np.maximum(seam, g(ax - abs(A[0]) - 0.022 - 0.10 * np.clip(A[2] - z, 0, 1) - w1 * 0.003, 0.0016) * (x * A[0] > 0) * is_(SHIRT) * (z > A[2] - 0.10) * 0.7)
        TA, TB, TC = H[f"thigh_{s}"], H[f"calf_{s}"], H[f"foot_{s}"]; on = is_(TROUSERS) & (x * TA[0] > 0); k = np.clip((z - TB[2]) / (TA[2] - TB[2]), 0, 1); k2 = np.clip((z - TC[2]) / (TB[2] - TC[2]), 0, 1); cx = np.where(z > TB[2], TB[0] + (TA[0] - TB[0]) * k, TC[0] + (TB[0] - TC[0]) * k2); cy = np.where(z > TB[2], TB[1] + (TA[1] - TB[1]) * k, TC[1] + (TB[1] - TC[1]) * k2); U = np.where(on, np.arctan2(x - cx, -(y - cy)) * 0.08, U); seam = np.maximum(seam, g(y - cy - 0.006 - w1 * 0.003, 0.0014) * on * ((x - cx) * np.sign(TA[0]) > 0)); stitch = np.maximum(stitch, g(y - cy - 0.012 - w1 * 0.003, 0.0008) * on * ((x - cx) * np.sign(TA[0]) > 0))
    # lofted pieces carry their own coordinates, the tunic's tail included
    own = (np.abs(cu) + np.abs(cv)) > 1e-5; U = np.where(own, cu, U); V = np.where(own, cv, V); q2 = np.stack([U, V, U * 0 + gm * 0.37], -1).astype(f32)
    th = lambda f: 0.5 + 0.5 * np.sin(2 * np.pi * f)
    slubU = fbm(q2, (900, 45, 1), seed + 21, 2); slubV = fbm(q2, (45, 900, 1), seed + 22, 2); weave = th(U / 0.0026 + 0.6 * slubV) * 0.5 + th(V / 0.0026 + 0.6 * slubU) * 0.5; twill = th((U + V) / 0.0042 + slubU * 0.8)

    def cloth(col, sel, var=0.16, fade=0.18):
        nonlocal c
        b = solid(col, N) * (1 + var * (n1 - 0.5) * 1.6 + var * (n2 - 0.5) + 0.13 * (slubU - 0.5) + 0.13 * (slubV - 0.5))[:, None]; g1 = b.mean(1, keepdims=True); b = b + (g1 * 1.12 + 6 - b) * (ss(0.45, 0.75, fbm(p, 14, seed + 24)) * fade)[:, None]; c = np.where(sel[:, None], b, c)
    c = solid((120, 110, 95), N); sh = is_(SHIRT, COLLAR, CUFF); cloth(L["shirt"], sh); lin = sh | is_(SCARF) | (is_(APRON) if person.get("apron") == "linen" else is_(99)); wool = is_(TROUSERS, SKIRT, VEST, SHAWL)
    torso = is_(SHIRT) & ~sleeve
    if L.get("plaid"):
        P0 = 0.052; fu = np.abs(((U + w1 * 0.002) / P0) % 1 - 0.5) * 2; fv = np.abs(((V + w1 * 0.002) / P0) % 1 - 0.5) * 2; k = (ss(0.50, 0.53, fu) + ss(0.50, 0.53, fv)) * 0.42 * sh; c = mix(c, f32(L["shirt2"]) * (0.8 + 0.4 * n2)[:, None], k * (0.72 + 0.28 * twill)); c = mix(c, (176, 146, 100), np.maximum(fu < 0.05, fv < 0.05) * 0.40 * sh)
    cloth(L.get("trousers", (90, 80, 70)), is_(TROUSERS), 0.18); cloth(L.get("skirt", (90, 80, 70)), is_(SKIRT), 0.16); cloth(L.get("vest", (90, 80, 70)), is_(VEST), 0.13); cloth(L.get("shawl", (90, 80, 70)), is_(SHAWL), 0.14); cloth(L.get("scarf", (180, 170, 150)), is_(SCARF), 0.12)
    # ---- shirt front: a placket with bone buttons, or an open slit with ties
    fr = torso & front & (gm == SHIRT); btn = np.zeros(N, bool)
    if person["collar"]:
        seam = np.maximum(seam, g(ax - 0.0150, 0.0009) * fr * (x > 0)); stitch = np.maximum(stitch, (g(ax - 0.0125, 0.0008)) * fr); h += fr * ss(0.0160, 0.0146, ax) * 0.0010; bz = (nk[2] - 0.070 - z) / 0.072; bi = np.floor(bz + 0.5); br = np.hypot(x, (bz - bi) * 0.072) / 0.0058; btn = (br < 1) & fr & (bi >= 0) & (bi < 7)
        c = np.where(btn[:, None], mix(solid((196, 180, 146), N), (70, 54, 40), np.clip(g(br - 0.95, 0.12) + (np.hypot(np.abs(x) - 0.0015, np.abs((bz - bi) * 0.072) - 0.0015) < 0.0008), 0, 1)), c); h += btn * (0.0018 - 0.0006 * g(br, 0.5)); seam = np.maximum(seam, g(br - 1.14, 0.12) * fr * (bi >= 0) * (bi < 7) * 0.7)
        seam = np.maximum(seam, g(z - (nk[2] - 0.095) - w1 * 0.002, 0.0011) * torso * back * 0.8)
    elif not person.get("vest") and not person.get("shawl"):
        zb = nk[2] - 0.165; sl = fr & (z > zb); w = 0.0030 + 0.05 * np.clip(z - zb, 0, 1); keep = np.where(sl & (ax < w), 0, keep); seam = np.maximum(seam, g(ax - w - 0.0015, 0.0012) * sl); stitch = np.maximum(stitch, g(np.hypot(np.maximum(ax - w, 0), np.minimum(z - zb, 0)) - 0.0075, 0.0009) * fr * (z > zb - 0.012)); c = mix(c, f32(L["shirt"]) * 0.72, ((ax < w + 0.014) & (z > zb - 0.014) & fr) * 0.35)
    gath = is_(CUFF); seam = np.maximum(seam, gath * 0.0)
    # ---- waistcoat: horn buttons, pockets, pressed edges; bodice: boning and front lacing
    v = is_(VEST)
    if person.get("vest") == "waistcoat":
        vf = v & front; seam = np.maximum(seam, g(x - 0.006, 0.0010) * vf); stitch = np.maximum(stitch, g(x - 0.0025, 0.0008) * vf); h += vf * ss(0.0065, 0.0055, x) * 0.0014; top = nk[2] - 0.225; bz = (top - z) / 0.052; bi = np.floor(bz + 0.5); br = np.hypot(x + 0.006, (bz - bi) * 0.052) / 0.0085; on = vf & (bi >= 0) & (z > waist - 0.05); b2 = on & (br < 1)
        c = np.where(b2[:, None], mix(solid((92, 66, 42), N), (34, 24, 16), g(br - 0.9, 0.15) + 0.35 * n3), c); h += b2 * 0.0026 * (1 - 0.4 * g(br, 0.45)); rough = np.where(b2, 0.38, rough); btn |= b2; seam = np.maximum(seam, g(br - 1.12, 0.10) * on * 0.8)
        pk = np.maximum(np.abs(ax - 0.092) / 0.040, np.abs(z - waist - 0.035 - (ax - 0.092) * 0.12) / 0.009); seam = np.maximum(seam, (np.abs(pk - 1) < 0.09) * vf); h += (pk < 1) * vf * 0.0012; stitch = np.maximum(stitch, g(hem - 0.007, 0.0009) * v); dart = g(ax - 0.078 - 0.10 * np.clip(z - waist - 0.05, 0, 1), 0.0010) * vf * (z > waist + 0.05) * (z < waist + 0.17); seam = np.maximum(seam, dart)
    elif person.get("vest") == "bodice":
        vf = v & front; bone = np.zeros(N, f32); tz = np.clip((z - waist) / 0.22, 0, 1)
        for x0, x1 in ((0.052, 0.075), (0.090, 0.118)): bone = np.maximum(bone, g(ax - (x0 + (x1 - x0) * tz), 0.0011) * v)
        seam = np.maximum(seam, bone * 0.9); stitch = np.maximum(stitch, np.roll(bone, 0) * 0); gap = 0.010 + 0.010 * tz; inl = vf & (ax < gap); c = np.where(inl[:, None], f32(L["shirt"]) * (0.82 + 0.3 * (n2 - 0.5) + 0.1 * (weave - 0.5))[:, None], c); h -= inl * 0.0018; seam = np.maximum(seam, g(ax - gap, 0.0012) * vf); stitch = np.maximum(stitch, g(ax - gap - 0.0045, 0.0007) * vf)
        PT = 0.026; fr_ = (z / PT) % 1; reach = gap + 0.007; la = np.minimum(np.abs(x / reach - (2 * fr_ - 1)), np.abs(x / reach + (2 * fr_ - 1))) * reach * 0.72; lace = (1 - ss(0.0014, 0.0021, la)) * vf * (ax < reach); c = mix(c, c * 0.55, g(la - 0.0032, 0.0012) * vf * (ax < reach) * 0.7); c = mix(c, (176, 150, 108), lace); h += lace * 0.0020; ey = np.hypot(ax - reach, np.minimum(fr_, 1 - fr_) * PT); c = mix(c, (40, 34, 30), (np.abs(ey - 0.0022) < 0.0009) * vf * 0.8)
        band = v & (hem < 0.008); c = np.where(band[:, None], c * 0.80, c); stitch = np.maximum(stitch, g(hem - 0.0085, 0.0008) * v)
    if any_(SKIRT):
        zl = z[is_(SKIRT)].min(); zz = V - V[is_(SKIRT)].min(); sk = is_(SKIRT)
        if name == "elsa":
            for a, b_, col in ((0.055, 0.0045, (196, 172, 120)), (0.070, 0.0018, (196, 172, 120)), (0.040, 0.0018, (52, 46, 48))): c = mix(c, f32(col) * (0.85 + 0.3 * n2)[:, None], (np.abs(zz - a) < b_) * sk * 0.75)
        else: c = mix(c, c * 1.22 + 4, (np.abs((U / 0.034) % 1 - 0.5) < 0.05) * sk * 0.55)
        seam = np.maximum(seam, g(z - (waist - 0.012), 0.0016) * sk); h += sk * np.abs(np.sin(U * 330 + n1 * 3)) ** 0.7 * 0.0028 * ss(waist - 0.10, waist - 0.02, z)
    if any_(SHAWL):
        s_ = is_(SHAWL); c = mix(c, (206, 176, 122), ((np.abs(hem - 0.026) < 0.0024) | (np.abs(hem - 0.036) < 0.0010)) * s_ * 0.70); fr1 = vn(q2, (700, 700, 1), seed + 31); outer = (z < waist + 0.05 + ax * 1.15); keep = np.where(s_ & (hem < 0.009) & (fr1 < 0.45) & outer, 0, keep); c = np.where((s_ & (hem < 0.011))[:, None], c * 1.10, c)
        cross = s_ & front & (ax < 0.14); ln = g(x + (z - (waist + 0.16)) * 0.42 + w1 * 0.006, 0.0040) * cross * (z < nk[2] - 0.13); seam = np.maximum(seam, ln * 0.8); h += cross * ss(-0.004, 0.004, x + (z - (waist + 0.16)) * 0.42) * 0.0022
    # ---- linen apron and scarf
    if person.get("apron") == "linen":
        a_ = is_(APRON); cloth(L["apron"], a_, 0.10); stain = ss(0.62, 0.74, fbm(p, 17, seed + 91, 4)) * a_; c = mix(c, (150, 136, 92), stain * 0.38); c = mix(c, (112, 130, 80), ss(0.66, 0.74, fbm(p, 26, seed + 92, 4)) * a_ * 0.30); gr = np.abs((np.maximum(hem, 0) / 0.022) % 1 - 0.5); stitch = np.maximum(stitch, g(hem - 0.018, 0.0010) * a_)
        px = np.maximum(np.abs(x + 0.085) / 0.062, np.abs(z - (waist - 0.185)) / 0.070); pk = a_ & (nr[:, 1] < 0); seam = np.maximum(seam, (np.abs(px - 1) < 0.018) * pk); stitch = np.maximum(stitch, (np.abs(px - 0.94) < 0.012) * pk); h += (px < 1) * pk * 0.0014; seam = np.maximum(seam, g(z - (waist - 0.185 + 0.052), 0.0010) * (px < 1) * pk)
    if any_(SCARF): sc = is_(SCARF); c = mix(c, f32((112, 74, 62)), (((np.abs((U / 0.026) % 1 - 0.5) < 0.05) | (np.abs((V / 0.026) % 1 - 0.5) < 0.05)) * 0.38) * sc); stitch = np.maximum(stitch, g(hem - 0.007, 0.0009) * sc)
    # ---- fibres
    linh = lin * (weave * 0.00042 + (slubU + slubV - 1) * 0.0008); woolh = wool * (twill * 0.00042 + (n3 - 0.5) * 0.0010 + (slubU - 0.5) * 0.0005); h += linh + woolh; c *= np.where(lin, 0.94 + 0.12 * weave, np.where(wool, 0.93 + 0.14 * twill, 1))[:, None]; fuzz = fbm(p, 900, seed + 27, 1); c *= np.where(wool, 0.93 + 0.14 * fuzz, 1)[:, None]
    # ---- leather: belt, straps, shoes, the fletcher's apron
    lea = is_(BOOT, BELT, STRAP) | (is_(APRON) if person.get("apron") == "leather" else is_(99)); lc = np.where(is_(BOOT)[:, None], f32(L["boots"]), np.where(is_(APRON)[:, None], f32(L.get("apron", (110, 74, 46))), f32((94, 62, 38)))); a, b, wid = worley(p + w1[:, None] * 0.006, 330, seed + 31); grain = 1 - ss(0, 0.22, b - a); cl = 1 - ss(0.0, 0.035, np.abs(fbm(p, (22, 22, 30), seed + 35, 4) - 0.5))
    c = np.where(lea[:, None], lc * (0.78 + 0.30 * n1 + 0.22 * (n2 - 0.5) + 0.14 * (n3 - 0.5))[:, None], c); scuff = ss(0.55, 0.72, fbm(p, 48, seed + 33, 4)) * lea; c = mix(c, lc * 1.22 + f32((26, 22, 17)), scuff * 0.22); c = tint(c, (0.72, 0.66, 0.60), grain * lea * 0.28); c = tint(c, (0.70, 0.62, 0.56), cl * lea * ss(0.45, 0.6, n1) * 0.55); c = tint(c, (0.62, 0.56, 0.52), ss(0.52, 0.76, fbm(p, 13, seed + 36, 4)) * lea * 0.40)
    h += lea * (-grain * 0.00030 - cl * 0.0006 + (n3 - 0.5) * 0.0006); rough = np.where(lea, 0.52 + 0.20 * n2 + 0.18 * scuff - 0.08 * ss(0.5, 0.7, n1), rough)
    if person.get("apron") == "leather": a_ = is_(APRON); stitch = np.maximum(stitch, g(hem - 0.008, 0.0010) * a_ * 1.2); seam = np.maximum(seam, g(hem - 0.011, 0.0010) * a_ * 0.5); c = mix(c, lc * 1.15 + 12, g(hem, 0.004) * a_ * 0.5); px = np.maximum(np.abs(x - 0.0) / 0.105, np.abs(z - (waist - 0.115)) / 0.062); pk = a_ & (nr[:, 1] < 0); seam = np.maximum(seam, (np.abs(px - 1) < 0.016) * pk); stitch = np.maximum(stitch, (np.abs(px - 0.94) < 0.012) * pk * 1.2); h += (px < 1) * pk * 0.0020; seam = np.maximum(seam, g(x, 0.0012) * pk * (px < 1) * 0.8)
    for s in "lr":                                                             # laced shoes with sole, welt and tongue
        F = H[f"foot_{s}"]; f = (H[f"ball_{s}"] - F)[:2]; f = f / np.linalg.norm(f); lat = np.array([-f[1], f[0]]); on = is_(BOOT) & (x * F[0] > 0); fw = (p[:, :2] - F[:2]) @ f; lt = (p[:, :2] - F[:2]) @ lat; sole = on & (z < 0.0225); c = np.where(sole[:, None], f32((58, 46, 35)) * (0.7 + 0.6 * n2)[:, None], c); rough = np.where(sole, 0.85, rough)
        c = tint(c, (0.25, 0.22, 0.2), on * (z < 0.013) * g(fw - 0.022, 0.017) * (nr[:, 2] < 0.6)); c = mix(c, (170, 142, 98), g(z - 0.0205, 0.0014) * on * (np.sin(np.arctan2(lt, fw - 0.05) * 95) > -0.1) * 0.5); seam = np.maximum(seam, g(z - 0.0255, 0.0016) * on); fnn = nr[:, :2] @ f; upf = on & (z > 0.028) & ((fnn > 0.20) | (nr[:, 2] > 0.35)) & (fw > 0.005)
        cap_ = g(fw - 0.128 + lt ** 2 * 6, 0.0014) * on * (z > 0.025); seam = np.maximum(seam, cap_); stitch = np.maximum(stitch, g(fw - 0.124 + lt ** 2 * 6, 0.0009) * on * (z > 0.025)); fl = np.clip(z - 0.05, 0, 1) + np.clip(0.105 - fw, 0, 1) * 0.75; tong = upf & (fl > 0.012) & (np.abs(lt) < 0.024); c = tint(c, (0.55,) * 3, tong * (np.abs(lt) < 0.0125) * 0.7); h -= tong * (np.abs(lt) < 0.0125) * 0.0020; seam = np.maximum(seam, g(np.abs(lt) - 0.0130, 0.0011) * tong)
        PT = 0.021; fr_ = (fl / PT) % 1; la = np.minimum(np.abs(lt - 0.017 * (2 * fr_ - 1)), np.abs(lt + 0.017 * (2 * fr_ - 1))) * 0.80; lace = (1 - ss(0.0016, 0.0024, la)) * tong * (np.abs(lt) < 0.0185); c = mix(c, (150, 124, 84), lace * 0.9); h += lace * 0.0022; rough = np.where(lace > 0.5, 0.9, rough); cre = on * g(z - 0.095, 0.022) * np.sin((z + 0.25 * np.abs(lt) + w1 * 0.012) * 2 * np.pi / 0.0125) ** 4 + on * g(fw - 0.092, 0.013) * (z > 0.03) * np.sin((fw + w1 * 0.01 + lt * 0.15) * 2 * np.pi / 0.0085) ** 4 * 0.7; h -= cre * 0.0022; c = tint(c, (0.62,) * 3, cre * 0.55)
    if any_(BELT): be = is_(BELT); stitch = np.maximum(stitch, g(np.abs(V - np.median(V[be])) - 0.0145, 0.0011) * be * 0.8)
    if any_(STRAP): stp = is_(STRAP); stitch = np.maximum(stitch, g(np.abs(U - np.median(U[stp])) - (0.0135 if person.get("straps") else 0.0085), 0.0009) * stp)
    if any_(BUCKLE):
        bu = is_(BUCKLE); q = p[bu]; c0 = (q.max(0) + q.min(0)) / 2; rr = np.maximum(np.abs(x - c0[0]) / 0.027, np.abs(z - c0[2]) / 0.024); ring = bu & ((rr > 0.66) | ((np.abs(z - c0[2]) < 0.003) & (x > c0[0] - 0.02))); c = np.where(bu[:, None], f32((52, 34, 22)), c); c = np.where(ring[:, None], mix(solid((134, 112, 76), N), (110, 88, 58), ss(0.4, 0.6, n3)), c); metal = np.where(ring, 0.55, metal); rough = np.where(bu, 0.40, rough); h += ring * 0.002
    # ---- rope and ribbon: twisted strands
    ro = is_(ROPE); tw = th(U / 0.0095 + V / 0.0115) if person.get("belt") == "rope" else th(V / 0.004); c = np.where(ro[:, None], f32((178, 150, 104) if person.get("belt") == "rope" else (150, 54, 46)) * (0.62 + 0.42 * tw + 0.3 * (n3 - 0.5))[:, None], c); h += ro * tw * 0.0016
    # ---- straw: plaited braid sewn in a spiral
    if any_(HAT):
        hat = is_(HAT); row = V / 0.0105; rf = row % 1; pl = np.abs((U / 0.0085 + (np.abs(rf - 0.5) * 1.1)) % 1 - 0.5) * 2; st = fbm(q2, (2600, 160, 1), seed + 41, 2); tone = h3(np.stack([np.floor(U / 0.0085 + np.abs(rf - 0.5) * 1.1), np.floor(row), row * 0], -1).astype(np.int32), seed); sc = solid(L["hat"], N) * (0.70 + 0.20 * tone + 0.26 * pl + 0.22 * (st - 0.5))[:, None]; sc = tint(sc, (0.52, 0.44, 0.36), g(np.minimum(rf, 1 - rf), 0.10) * 0.85); sc = tint(sc, (0.74, 0.64, 0.52), ss(0.5, 0.72, n1) * 0.6); c = np.where(hat[:, None], sc, c); h += hat * (pl * 0.0010 + (1 - g(np.minimum(rf, 1 - rf), 0.12)) * 0.0012); rough = np.where(hat, 0.66 + 0.15 * n2, rough)
        crown = hat & (np.abs(nr[:, 2]) < 0.45) & (z > np.percentile(z[hat], 55)); lv = np.percentile(V[crown], 4); band = hat & (V > lv - 0.004) & (V < lv + 0.021); c = np.where(band[:, None], f32((74, 48, 38)) * (0.8 + 0.4 * n2)[:, None], c)
    # ---- hair mass under the cards, beard, braid: combed strands
    hs = is_(CAP, BEARD, BRAID); hc = f32(L["hair"]); gb = f32((178, 168, 150)); s1 = fbm(q2, (1500, 26, 1), seed + 51, 3); s2 = fbm(q2, (420, 9, 1), seed + 52, 2); lock = th(U / 0.011 + 1.8 * s2 + V * 6); gk = np.where(is_(BEARD), L["beardgrey"], L["grey"]); grey = ss(0.75, 0.15, fbm(q2, (2400, 14, 1), seed + 53, 1)) * np.minimum(1, gk * 1.35)
    hb = hc * (0.46 + 0.80 * s1 + 0.26 * (lock - 0.5) + 0.25 * (s2 - 0.5))[:, None]; hb = hb + (gb * (0.45 + 0.75 * s1)[:, None] - hb) * np.clip(np.where(gk > 0.6, np.maximum(grey, gk * 0.8), grey), 0, 1)[:, None]; c = np.where(hs[:, None], hb, c); h += hs * (s1 * 0.0016 + lock * 0.0012); rough = np.where(hs, 0.70 + 0.15 * (1 - s1), rough)
    edge = is_(CAP, BEARD); fr2 = fbm(q2, (1100, 60, 1), seed + 55, 2); keep = np.where(edge, np.where(np.where(is_(CAP), hem / 0.017, hem / 0.012) < 0.05 + 1.25 * np.clip((fbm(q2, (900, 45, 1), seed + 56, 2) - 0.26) * 2.0, 0, 1) ** 1.3, 0, 1), keep)
    if name == "elsa": part = is_(CAP) & (ax < 0.0016 + 0.0016 * n3) & (y < H["head"][1] + 0.07); c = mix(c, f32(L["skin"]) * 0.80, part * 0.75)
    # ---- hems, seams, thread, then years of honest wear (washed, not filthy)
    soft = lin | wool; hm = soft & ~is_(COLLAR, CUFF, SHAWL, SCARF); stitch = np.maximum(stitch, g(hem - 0.017 - w1 * 0.002, 0.0009) * hm * ~is_(VEST, APRON)); seam = np.maximum(seam, g(hem - 0.020 - w1 * 0.002, 0.0010) * hm * 0.5 * ~is_(VEST, APRON)); dash = np.sin((U + V) * 2 * np.pi / 0.0042) > -0.3; sm = np.clip(seam, 0, 1); st = np.clip(stitch, 0, 1) * dash
    c = tint(c, (0.50, 0.46, 0.43), sm * 0.80); thread = np.where(lea[:, None], f32((186, 156, 108)), c * 1.22 + 10); c = mix(c, thread, st * 0.62); h += -sm * 0.0012 + st * 0.0005
    c = c * (1 + np.where(soft | lea, 0.34, 0.1) * ridge)[:, None]; c = mix(c, c * 1.14 + 5, soft * g(hem, 0.0035) * 0.5); drt = f32((104, 84, 60)); mx = 0.13 if person.get("skirt") else 0.36
    mud = np.clip(1 - ss(0.05, 1.0, z / mx + (fbm(p, (22, 22, 12), seed + 65, 4) - 0.5) * 1.6), 0, 1) * (soft | is_(BOOT)); c = mix(c, drt * (0.75 + 0.5 * n2)[:, None], mud * np.where(is_(BOOT), 0.42, 0.40)); rough = rough + mud * lea * 0.2; use = ss(0.55, 0.78, fbm(p, 10, seed + 61, 4)) * soft; c = tint(c, (0.86, 0.81, 0.74), use * 0.55)
    if person["trousers"]:
        for s in "lr": k = g(np.linalg.norm((p - H[f"calf_{s}"] - (0, -0.05, 0.02)) * (1, 0.6, 0.8), axis=1), 0.075) * is_(TROUSERS); c = mix(c, drt * 0.9, k * (0.15 + 0.45 * ss(0.4, 0.62, n2)) * 0.55); c = mix(c, c * 1.18 + 8, k * 0.35)
    a = np.where(hs, 0.66 + 0.34 * np.clip(ao, 0, 1), 0.22 + 0.78 * np.clip(ao, 0, 1)); c = c * np.stack([0.46 + 0.54 * a, 0.44 + 0.56 * a, 0.42 + 0.58 * a], -1)
    # ---- compose
    im = np.zeros((res * res, 4), f32); im[mask, :3] = c; im[mask, 3] = keep * 255; im = im.reshape(res, res, 4); gu, gv = slopes(h, full(p, mask, res), mask, res); base = full(np.where(has[:, None], fn, f32((0, 0, 1))), mask, res); base[~M2] = (0, 0, 1); nm = encode(gu, gv, base); arm = full(np.stack([ao, np.clip(rough, 0.2, 1), metal], -1) * 255, mask, res)
    strands(im, nm, arm, d, L, seed, person, res)
    # bleed colour outwards so mipmaps never pull in black
    al = im[..., 3] > 8; col = im[..., :3]; fill = al.copy()
    for _ in range(10):
        for sh_, axs in ((1, 0), (-1, 0), (1, 1), (-1, 1)):
            r = np.roll(fill, sh_, axs) & ~fill; col[r] = np.roll(col, sh_, axs)[r]; fill |= r
    Image.fromarray(np.clip(im[::-1], 0, 255).astype(np.uint8)).save(os.path.join(OUT, name + "_cloth_diff.webp"), quality=80, exact=True, method=4); jpg(name + "_cloth_nor", nm, 78, 1, 2); jpg(name + "_cloth_arm", arm, 82, 2)


def strands(im, nm, arm, d, L, seed, person, res):
    """The hair atlas: 0-7 short locks, 8-12 long locks, 13 brow, 14 lashes, 15 fuzz. Root at row 0."""
    sr = int(round(float(d["strip"]) * res)) - 1; cw = res // 16; rng = np.random.default_rng(seed + 500); hc = f32(L["hair"]); gb = f32((184, 172, 152)); tt = np.linspace(0, 1, sr)[:, None]; xx = (np.arange(cw) + 0.5)[None] / cw; gk = max(L["grey"], L["beardgrey"] * 0.8)
    for k in range(16):
        al = np.zeros((sr, cw), f32); cc = np.tile(hc * 0.6, (sr, cw, 1)); hh = np.zeros((sr, cw), f32); longh = 8 <= k < 13; ns = 60 if k < 13 else (30 if k == 13 else 26 if k == 14 else 22)
        for j in range(ns):
            x0 = rng.uniform(0.08, 0.92); bend = rng.normal(0, 0.09 if not longh else 0.12); ln = rng.uniform(0.35, 1.0) ** (0.7 if not longh else 0.4); wv = rng.normal(0, 0.018); fq = rng.uniform(3, 8); ph = rng.uniform(0, 6); w = (1.55 if longh else 1.35) / cw * rng.uniform(0.7, 1.35); shade = rng.choice([0.72, 0.85, 0.95, 1.05, 1.15]) * rng.uniform(0.92, 1.08); rt = rng.uniform(0, 0.16) if k < 13 else 0
            if k == 14: x0 = (j + rng.uniform(0.2, 0.8)) / ns * 0.94 + 0.03; bend = (x0 - 0.45) * 0.16 + rng.normal(0, 0.02); ln = rng.uniform(0.55, 1.0) * (0.62 + 0.38 * np.sin(np.pi * min(1, x0 * 0.75 + 0.25))); w = 0.95 / cw; shade = 0.30
            if k == 15: rt = rng.uniform(0, 0.55); ln = rng.uniform(max(0.35, rt + 0.2), 1.0); w = 1.05 / cw; bend = rng.normal(0, 0.16); shade *= 0.95
            if k == 13: ln = rng.uniform(0.6, 1.0); w = 1.9 / cw; shade *= 0.8
            if k < 13 and j % 3 == 0: bend += (0.5 - x0) * 0.40                                                 # locks gather towards the tip
            xc = np.clip(x0 + bend * tt ** 1.3 + wv * np.sin(tt * fq + ph) * tt, 0.03, 0.97); wd = w * (1.2 - 0.85 * np.clip(tt / ln, 0, 1)); q = np.abs(xx - xc) / np.maximum(wd, 1e-4); on = np.clip(1.6 - q, 0, 1) * (tt < ln) * (tt >= rt); hu = hc + (gb * 0.92 - hc) * (0.55 * gk + 0.45 * gk * (rng.random() < gk) + (0.35 if rng.random() < gk * 0.6 else 0)) if gk < 0.6 else hc * 0.3 + gb * 0.7; sh = shade * (0.74 + 0.34 * tt) * (1 + 0.18 * np.clip(1 - q, 0, 1)); m = on > np.maximum(al * 0.55, 0.05)
            cc = np.where(m[..., None], hu * sh[..., None], cc); hh = np.where(m, np.clip(1 - q, 0, 1) + rng.random(), hh); al = np.maximum(al, on)
        al *= ss(0.0, 0.03, np.minimum(xx, 1 - xx))
        if k == 14: cc[:] = f32((34, 24, 20)) + hc * 0.10
        s_ = (slice(0, sr), slice(k * cw, (k + 1) * cw)); im[s_[0], s_[1], :3] = cc; im[s_[0], s_[1], 3] = np.clip(al * 1.3, 0, 1) * 255; gx = np.gradient(hh, axis=1) * 0.7; nn = np.stack([-gx, gx * 0, np.ones_like(gx)], -1); nn /= np.linalg.norm(nn, axis=2, keepdims=True); nm[s_[0], s_[1]] = (nn * 0.5 + 0.5) * 255; arm[s_[0], s_[1]] = (255, 0.74 * 255, 0)


for n, c in PEOPLE.items():
    if not c.get("own") and (WHICH == "all" or n in WHICH.split(",")) and os.path.exists(os.path.join(WORK, n + "_maps.npz")):
        d = np.load(os.path.join(WORK, n + "_maps.npz")); s = int(d["seed"])
        if PART != "cloth": paint_skin(n, d, c["look"], s, c)
        if PART != "skin": paint_cloth(n, d, c["look"], s, c)
        print("PAINTED", n, *(f"{k}={os.path.getsize(os.path.join(OUT, n + '_' + k)) // 1024}K" for k in ("skin_diff.jpg", "skin_nor.jpg", "skin_arm.jpg", "cloth_diff.webp", "cloth_nor.jpg", "cloth_arm.jpg") if os.path.exists(os.path.join(OUT, n + "_" + k))))
