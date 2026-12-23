"""
Stage 2 for Iris: photographic skin (a CC0 MakeHuman texture, looked up through the baked MakeHuman layout) with painted
freckles, brows, lips and eyes; clothes from paint.py with embroidery and proper lashes on top.

  python3 tools/villagers/iris_paint.py <workdir> <outdir> [skin|cloth]
"""
import sys, os
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__)); WORK, OUT = sys.argv[1:3]; PART = sys.argv[3] if len(sys.argv) > 3 else "both"
sys.path.insert(0, HERE); sys.argv = ["paint", WORK, "-", OUT]                 # paint.py as a library: "-" paints nobody
import paint as B
from noise3 import fbm, worley, ss, mix, g, slopes, encode
from people import PEOPLE
from iris_hair import front as hairline

f32 = np.float32; ME = PEOPLE["iris"]; LOOK = ME["look"]; PHOTO = os.path.join(HERE, "../../raw-assets/makehuman/system/skins__young_caucasian_female2__young_lightskinned_female_diffuse2.png")
BROW = [(5, 5.7, 1.6, 68), (10, 6.0, 4.8, 43), (17, 6.6, 5.3, 22), (25, 7.5, 4.8, 10), (31, 8.0, 3.9, -7), (38, 6.6, 2.9, -21), (45, 3.0, 0.6, -35)]      # mm from 22 inside / 10 above the eye: x, z, width, lie of the hairs


def tint(c, m, k): return c * (1 + (f32(m) - 1) * np.asarray(k, f32)[..., None])


def look_up(im, u, v):
    """bilinear; u right, v down, 0..1"""
    H, W = im.shape[:2]; x, y = np.clip(u * W - 0.5, 0, W - 1.001), np.clip(v * H - 0.5, 0, H - 1.001); i, j = x.astype(int), y.astype(int); a, b = (x - i)[:, None].astype(f32), (y - j)[:, None].astype(f32); im = im.reshape(H, W, -1); return (im[j, i] * (1 - a) + im[j, i + 1] * a) * (1 - b) + (im[j + 1, i] * (1 - a) + im[j + 1, i + 1] * a) * b


def photo():
    """The skin photo with what is derived from it: colour, its soft version, redness, brightness detail."""
    im = Image.open(PHOTO).convert("RGB"); a = np.asarray(im, f32); bl = np.asarray(im.filter(ImageFilter.GaussianBlur(13)), f32); lum = a.mean(2); l2 = np.asarray(Image.fromarray(lum.astype(np.uint8)).filter(ImageFilter.GaussianBlur(4)), f32); red = a[..., 0] / np.maximum(a[..., 1], 1); red = np.asarray(Image.fromarray(np.clip((red - 1) * 200, 0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.2)), f32) / 200 + 1; return np.dstack([a, bl, red, lum / np.maximum(l2, 1)])


def brow_image(rng, pts, n=375, px=20.0):
    """Single hairs of one brow -> coverage; 56 x 36 mm."""
    W, H = int(56 * px), int(36 * px); im = Image.new("L", (W, H), 0); dr = ImageDraw.Draw(im); pts = np.array(pts, float); t = np.linspace(0, 1, len(pts)); at = lambda u: [np.interp(u, t, pts[:, k]) for k in range(4)]
    for _ in range(n):
        u = rng.beta(1.0, 1.15); x, z, w, a = at(u); v = rng.uniform(-1, 1); v = np.sign(v) * abs(v) ** 1.15; x0 = x + rng.normal(0, 0.3); z0 = z + v * w * 0.5; an = np.radians(a + rng.normal(0, 7) - v * (14 if u > 0.12 else 4)); L = rng.uniform(2.8, 4.8) * (1 - 0.35 * u) * (1 if u > 0.1 else 0.8); Q = [(x0, z0)]
        for _k in range(5): an += np.radians(-26) / 5; x0 += np.cos(an) * L / 5; z0 += np.sin(an) * L / 5; Q.append((x0, z0))
        al = int(rng.uniform(115, 235) * (1 if u > 0.08 else 0.7)); Q = [((p[0] + 2) * px, (24 - p[1]) * px) for p in Q]
        for k in range(5): dr.line([Q[k], Q[k + 1]], fill=al, width=max(1, int(px * 0.27 * (1 - k * 0.16))))
    a = np.asarray(im.filter(ImageFilter.GaussianBlur(px * 0.05)), f32) / 255; im = Image.new("L", (W, H), 0); dr = ImageDraw.Draw(im)
    for u in np.linspace(0, 1, 120): x, z, w, _ = at(u); r = w * 0.36; dr.ellipse([((x - r * 1.2 + 2) * px, (24 - z - r) * px), ((x + r * 1.2 + 2) * px, (24 - z + r) * px)], fill=int(155 * ss(0, 0.20, u) * ss(1, 0.72, u) + 34))
    return np.maximum(a, np.asarray(im.filter(ImageFilter.GaussianBlur(px * 1.0)), f32) / 255 * 0.74)


def skin(p, nr, lip, scalp, ph, eyes, er, mouth, nose, seed=5, hands=None):
    """Colour, relief (m) and roughness for skin points p; ph = photo() looked up there."""
    x, y, z = p.T; ax = np.abs(x); photo_, soft, red, det = ph[:, :3], ph[:, 3:6], ph[:, 6], ph[:, 7]; ez = (eyes["l"][2] + eyes["r"][2]) / 2; ex = abs(eyes["l"][0]); head = ss(mouth[2] - 0.075, mouth[2] - 0.045, z) * (ax < 0.10); front = ss(0.25, -0.25, nr[:, 1]) * head
    n1 = fbm(p, 60, seed); n2 = fbm(p, 300, seed + 1); n3 = fbm(p, 900, seed + 2, 2); near = np.minimum(np.linalg.norm(p - eyes["l"], axis=1), np.linalg.norm(p - eyes["r"], axis=1)) / er; eb = lambda px, pz, rx, rz: np.exp(-(((ax - px) / rx) ** 2 + ((z - pz) / rz) ** 2))
    # ---- even, warm, healthy: the photo keeps its detail, its grey patches go towards one living hue
    base = f32(LOOK["skin"]); rel = np.clip(photo_ / np.maximum(soft, 1), 0.6, 1.3) ** (0.95 - 0.55 * (1 - ss(1.6, 3.2, near)) * front)[:, None]; calm = (1 - ss(0.2, 0.8, lip)) * (1 - ss(0.05, 0.4, scalp) * head); k = 0.72 * calm * np.where(head > 0.5, 1 + 0.55 * (1 - ss(1.5, 3.0, near)) * front, 1) * (1 if hands is None else 1 - 0.55 * hands); lift = f32((1.05, 1.035, 1.03)); c = photo_ * lift * (1 - k[:, None]) + base * rel * k[:, None]; c = c * (1 + 0.05 * (n1 - 0.5) + 0.05 * (n3 - 0.5))[:, None]; c = tint(c, (1.02, 0.96, 0.94), ss(0.45, 0.7, n1) * 0.35)
    # ---- blood near the surface: cheeks, tip of the nose, chin
    chz = mouth[2] * 0.45 + ez * 0.55 - 0.004; fl = (0.72 * eb(ex * 1.45, chz, 0.022, 0.0165) + 0.28 * g(np.linalg.norm(p - nose - f32((0, 0.006, 0.002)), axis=1), 0.013) + 0.35 * eb(0, mouth[2] - 0.034, 0.014, 0.009)) * front; c = tint(c, (1.0, 0.80, 0.775), fl * 0.62 * (0.8 + 0.4 * n1)); chest = ss(mouth[2] - 0.09, mouth[2] - 0.14, z) * (ax < 0.09) * ss(0.2, -0.3, nr[:, 1]); c = tint(c, (1.0, 0.93, 0.91), chest * 0.5)
    # Let the colour and fine detail of the source skin vary slightly around the nose and cheeks.
    c *= (1 + front * calm * (0.22 * (np.clip(det, 0.86, 1.14) - 1) + 0.045 * (n2 - 0.5)))[:, None]
    c = tint(c, (0.92, 0.88, 0.87), eb(0.011, nose[2] + 0.012, 0.006, 0.017) * front)
    # ---- the eye socket, a curved fold above the lid and a soft lower rim
    dx, dz = (ax - ex) / er, (z - ez) / er
    orbit = g(dx + 0.08, 1.48) * g(dz - 0.20, 1.02) * front
    fold = dz - 0.65 + 0.32 * dx ** 2 - 0.08 * dx
    c = tint(c, (0.86, 0.79, 0.78), orbit * (0.9 + 0.2 * n1))
    c = tint(c, (0.71, 0.60, 0.57), g(fold, 0.085) * g(dx, 0.96) * front * 0.76)
    c = tint(c, (1.10, 1.09, 1.07), g(fold + 0.13, 0.10) * g(dx, 0.92) * front)
    c = tint(c, (0.18, 0.11, 0.09), (1 - ss(1.08, 1.19, near)) * ss(-0.12, 0.14, dz) * front)
    c = tint(c, (0.70, 0.47, 0.44), (1 - ss(1.045, 1.15, near)) * ss(0, -0.22, dz) * front * 0.66)
    c = tint(c, (1.08, 1.08, 1.07), g(dz + 0.54 - 0.25 * dx ** 2, 0.10) * g(dx, 0.80) * front)
    # ---- lips
    lm = ss(1.36, 1.62, red) * ss(0.02, 0.35, lip) * front; upl = ss(-0.0005, 0.002, z - mouth[2]); c = c * (1 - 0.63 * lm[:, None]) + f32(LOOK["lips"]) * (1 - 0.16 * upl)[:, None] * np.clip(det, 0.8, 1.2)[:, None] * 0.63 * lm[:, None]
    seam = ss(0.25, 0.6, lip) * front; low = f32(LOOK["lips"]) * 0.63; c = np.where(seam[:, None] > 0, np.maximum(c, low * seam[:, None]), c)      # the line between the lips stays soft
    # Small shadow from the lower lip, and soft vertical striations in the lips.
    c = tint(c, (0.88, 0.80, 0.78), eb(0, mouth[2] - 0.013, 0.014, 0.0045) * front)
    grooves = fbm(p, (700, 120, 120), seed + 18, 2) - 0.5
    c *= (1 + 0.16 * grooves * lm)[:, None]
    # ---- freckles: many faint, few strong; over the bridge of the nose and under the eyes, some on shoulders and arms
    zone = np.clip(eb(ex, chz + 0.008, 0.027, 0.013) + eb(0, nose[2] + 0.015, 0.020, 0.014) + 0.22 * eb(0, ez + 0.03, 0.05, 0.03) + 0.12, 0, 1) * front * calm + 0.30 * (1 - head)
    for f, thr, sz, op, sd in ((430, 0.25, 0.32, 0.44, 1), (300, 0.45, 0.32, 0.54, 2), (190, 0.66, 0.29, 0.52, 3)):
        d, _, i = worley(p, f, seed + 50 + sd); s = (1 - ss(sz * 0.45, sz, d + (n3 - 0.5) * 0.22)) * (i > thr); c = tint(c, (0.74, 0.56, 0.42), s * zone * op * LOOK["freckle"] * (0.4 + 0.9 * ((i - thr) / (1 - thr))))
    # ---- brows
    rng = np.random.default_rng(seed); hb = np.zeros(len(p), f32)
    for sg, up in ((1, 0.35), (-1, 0.0)):
        cen = eyes["l"] if eyes["l"][0] * sg > 0 else eyes["r"]; im = brow_image(rng, [(a, b + up, w, an) for a, b, w, an in BROW]); u, v = ((x * sg - abs(cen[0])) * 1000 + 24) / 56, (34 - (z - cen[2]) * 1000) / 36; ok = (u > 0.01) & (u < 0.99) & (v > 0.01) & (v < 0.99); a = np.where(ok, look_up(im, np.clip(u, 0, 1), np.clip(v, 0, 1))[:, 0], 0) * front; hb = np.maximum(hb, a)
    c = c * (1 - 0.90 * hb[:, None]) + f32((56, 31, 22)) * (0.85 + 0.3 * n2)[:, None] * 0.90 * hb[:, None]
    # ---- hair roots fade in behind the hairline
    s_, ph_ = hairline(p.astype(float), ez); lie = np.stack([ph_ * 0.021, z * 0.10, y * 0.10], 1).astype(f32); streak = fbm(lie, 210, seed + 21, 3); sc = np.where(ph_ < 89, ss(-0.0045, 0.0105, s_ + (streak - 0.5) * 0.013 + (n1 - 0.5) * 0.006), ss(0.25, 1.0, scalp + (n2 - 0.5) * 0.5)) * (0.55 + 0.45 * ss(ez - 0.045, ez - 0.015, z)) * head; c = c * (1 - 0.85 * sc[:, None]) + f32(LOOK["hair"]) * (0.6 + 0.5 * n3)[:, None] * 0.85 * sc[:, None]
    # ---- relief and shine
    pore = worley(p, 760, seed + 13)[0]; oily = np.clip(eb(0, nose[2] + 0.006, 0.018, 0.020) + 0.6 * eb(ex * 1.15, chz + 0.004, 0.022, 0.014) + 0.5 * eb(0, ez + 0.045, 0.045, 0.02) + 0.3 * eb(0, mouth[2] - 0.035, 0.018, 0.011), 0, 1) * front; h = -(1 - ss(0.10, 0.52, pore)) * (0.000035 + 0.00007 * oily) * head + (n3 - 0.5) * 0.00012 + (np.clip(det, 0.85, 1.15) - 1) * 0.0010 * (1 - 0.6 * sc) + hb * 0.00013 + grooves * lm * 0.00013
    r = 0.55 + 0.08 * (n3 - 0.5) + 0.08 * (n2 - 0.5) - 0.05 * oily; r = r * (1 - lm) + 0.40 * lm; return c, h, r + 0.25 * sc + 0.10 * hb - 0.10 * (1 - ss(1.035, 1.10, near)) * head


def eyes_(p, eyeL, eyeR, er, ao, seed):
    """Green-hazel irises with a dark rim, fine fibres and a catchlight."""
    ec = np.where((np.linalg.norm(p - eyeL, axis=1) < np.linalg.norm(p - eyeR, axis=1))[:, None], eyeL, eyeR)
    v = (p - ec) / er
    v /= np.linalg.norm(v, axis=1, keepdims=True)
    # Rest the gaze two degrees below the eye axis. Lid shadows stay in head space.
    tilt = np.radians(2)
    vertical = v[:, 2] * np.cos(tilt) - v[:, 1] * np.sin(tilt)
    forward = -v[:, 1] * np.cos(tilt) - v[:, 2] * np.sin(tilt)
    ang = np.arccos(np.clip(forward, -1, 1))
    phi = np.arctan2(vertical, v[:, 0])
    R = 0.475
    q = ang / R
    side = np.sign(ec[:, 0])
    pol = np.stack([np.cos(phi) * 3, np.sin(phi) * 3, ang * 1.2 + side], -1).astype(f32); fib = fbm(pol, (9, 9, 5), seed + 7, 3); fine = fbm(pol, (26, 26, 6), seed + 9, 2); blot = fbm(pol, (3, 3, 9), seed + 8, 2)
    # A translucent upper lid shadow covers the white and the iris together.
    edge = ss(0.48, 1.02, np.abs(v[:, 0]))
    e = np.tile(f32((205, 198, 190)), (len(p), 1))
    veins = 1 - ss(0, 0.04, np.abs(fbm(p, 260, seed + 11, 3) - 0.5))
    e = tint(e, (0.92, 0.76, 0.74), edge * (0.75 + 0.25 * veins))
    ir = f32(LOOK["iris"]) * (0.23 + 0.58 * fib + 0.55 * fine)[:, None]
    ir = tint(ir, (1.29, 1.01, 0.77), g(q - 0.53, 0.13) * (0.45 + 0.8 * blot))
    ir = tint(ir, (0.88, 1.01, 1.08), ss(0.55, 0.85, q))
    ir = tint(ir, (0.40, 0.39, 0.41), ss(0.76, 0.99, q + 0.08 * (blot - 0.5)))
    ir = tint(ir, (1.19, 1.20, 1.16), g(vertical / R + 0.56, 0.36))
    e = mix(e, ir, 1 - ss(0.95, 1.06, q))
    e = mix(e, (13, 12, 11), 1 - ss(0.39, 0.46, q))
    shadow = ss(-0.16, 0.40, v[:, 2] + 0.29 * v[:, 0] ** 2)
    e *= ((0.52 + 0.48 * ss(0.05, 0.78, ao)) * (1 - 0.50 * shadow))[:, None]
    # Catchlight over the shadow, softened at the edge.
    hl = np.hypot(v[:, 0] + 0.15, (vertical - 0.135) * 0.85)
    e = mix(e, (246, 245, 240), (1 - ss(0.035, 0.086, hl)) * 0.94)
    return e, np.where(q < 1.1, 0.075, 0.14)


def paint_skin(d):
    pos = d["skin_pos"]; res = pos.shape[0]; pf = pos.reshape(-1, 3); mask = np.abs(pf).sum(1) > 1e-6; p = pf[mask]; ao = np.clip(d["skin_ao"].reshape(-1)[mask].astype(f32), 0, 1); mk = np.clip(d["skin_mask"].reshape(-1, 3)[mask].astype(f32), 0, 1); kk = np.rint(d["skin_kind"].reshape(-1, 3)[mask].astype(f32)); nr = d["skin_nrm"].reshape(-1, 3)[mask].astype(f32); mh = d["skin_mh"].reshape(-1, 2)[mask]
    H = dict(zip(d["bones"], d["heads"])); er = float(d["eye_rad"]); hands = np.zeros(len(p), f32)
    for s in "lr": hands = np.maximum(hands, ss(0.13, 0.08, np.linalg.norm(p - H[f"middle_01_{s}"], axis=1)))
    c, h, r = skin(p, nr, mk[:, 1], mk[:, 0], look_up(photo(), mh[:, 0], 1 - mh[:, 1]), dict(l=d["eye_l"], r=d["eye_r"]), er, d["mouth"], d["nose"], hands=hands)
    nail = ss(0.35, 0.7, mk[:, 2]) * (hands > 0.2); c = mix(c, (226, 172, 158), nail * 0.35); r = r - 0.18 * nail
    # light bleeds red through skin, so what lies in shade goes warm, never grey; the hair and clothes shade it too
    a = np.clip(ao, 0.02, 1); a = a + (1 - a) * (0.30 + 0.25 * (p[:, 2] > d["mouth"][2] - 0.03) + 0.45 * np.exp(-(np.minimum(np.linalg.norm(p - d["eye_l"], axis=1), np.linalg.norm(p - d["eye_r"], axis=1)) / er / 2.1) ** 2) * (kk[:, 0] != 1)); c = c * np.stack([0.66 + 0.34 * a ** 0.7, 0.54 + 0.46 * a ** 0.95, 0.50 + 0.50 * a ** 1.05], -1)
    x, y, z = p.T; knit = (kk[:, 0] == 0) & (kk[:, 1] == 0) & (z < H["pelvis"][2]); an = np.arctan2(y - H["calf_l"][1], np.abs(x) - abs(H["calf_l"][0])); rib = np.sin(an * 60) * 0.5 + 0.5; c = np.where(knit[:, None], f32(LOOK["stocking"]) * (0.82 + 0.18 * rib + 0.14 * np.sin(z * 2 * np.pi / 0.0035) * 0.5)[:, None] * (0.55 + 0.45 * a)[:, None], c); h = np.where(knit, rib * 0.0011, h); r = np.where(knit, 0.92, r)
    eye = kk[:, 0] == 1
    c[eye], r[eye] = eyes_(p[eye], d["eye_l"], d["eye_r"], er, ao[eye], 5)
    h[eye] = 0
    c[kk[:, 0] == 5] = (150, 74, 68)
    im = B.full(c, mask, res); P3 = B.full(p, mask, res); m = mask.reshape(res, res)
    for _ in range(4):                                                         # no seams in the mipmaps
        for sh, axs in ((1, 0), (-1, 0), (1, 1), (-1, 1)): k = np.roll(m, sh, axs) & ~m; im[k] = np.roll(im, sh, axs)[k]; m = m | k
    B.jpg("iris_skin_diff", im, 88, 1, 0); B.jpg("iris_skin_nor", encode(*slopes(h, P3, mask, res)), 80, 1, 2); B.jpg("iris_skin_arm", B.full(np.stack([np.where(eye, 1, ao), np.clip(r, 0.05, 1), 0 * r], -1) * 255, mask, res), 84, 2)


# ------------------------------------------------------------------ embroidery
def sprig_tile(w=1024, h=512, seed=3):
    """A running vine with flowers, wrapping left to right -> rgba"""
    rng = np.random.default_rng(seed); S = 2; im = Image.new("RGBA", (w * S, h * S), (0, 0, 0, 0)); dr = ImageDraw.Draw(im); wave = lambda x: h * S * (0.52 + 0.17 * np.sin(x / (w * S) * 2 * np.pi * 2)); G = (150, 162, 112, 255)

    def every(f):
        for o in (-w * S, 0, w * S): f(o)
    xs = np.arange(0, w * S + 8, 8); every(lambda o: dr.line([(x + o, wave(x)) for x in xs], fill=G, width=12))

    def leaf(x, y, a, L): every(lambda o: dr.polygon([(x + o + np.cos(a) * L * t - np.sin(a) * q * L * 0.24 * np.sin(np.pi * t), y + np.sin(a) * L * t + np.cos(a) * q * L * 0.24 * np.sin(np.pi * t)) for q, ts in ((1, np.linspace(0, 1, 9)), (-1, np.linspace(1, 0, 9))) for t in ts], fill=G))

    def flower(x, y, r, n, col, mid):
        off = rng.uniform(0, 6)
        for k in range(n): a = off + k * 2 * np.pi / n; every(lambda o: dr.ellipse([x + o + np.cos(a) * r * 0.62 - r * 0.42, y + np.sin(a) * r * 0.62 - r * 0.42, x + o + np.cos(a) * r * 0.62 + r * 0.42, y + np.sin(a) * r * 0.62 + r * 0.42], fill=col + (255,)))
        every(lambda o: dr.ellipse([x + o - r * 0.30, y - r * 0.30, x + o + r * 0.30, y + r * 0.30], fill=mid + (255,)))
    for i in range(16):
        x = (i + 0.5) / 16 * w * S; up = 1 if i % 2 else -1; leaf(x, wave(x), up * rng.uniform(0.7, 1.2), h * S * 0.17)
    for i in range(8):
        x = (i + 0.25) / 8 * w * S; up = -1 if i % 2 else 1; y = wave(x) + up * h * S * 0.20; every(lambda o: dr.line([(x + o, wave(x)), (x + o + 10, y)], fill=G, width=9)); flower(x + 10, y, h * S * (0.115 if i % 2 else 0.135), 5 if i % 2 else 6, ((222, 200, 176), (204, 138, 132))[i % 2], ((206, 164, 84), (232, 214, 176))[i % 2])
    return np.asarray(im.resize((w, h), Image.LANCZOS), f32)


def tile(t, u, v): c = look_up(t, u % 1, np.clip(v, 0, 1)); return c[:, :3], c[:, 3] / 255 * (v > 0) * (v < 1)


strands0 = B.strands


def lashes(im, nm, arm, d, L, seed, person, res):
    """Called by paint.py just before it saves: sewing on the clothes, then the lash column of the hair strip."""
    strands0(im, nm, arm, d, L, seed, person, res); pos = d["cloth_pos"].reshape(-1, 3); mask = np.abs(pos).sum(1) > 1e-6; p = pos[mask]; gm = np.rint(d["cloth_mask"].reshape(-1, 3)[mask][:, 0].astype(f32)); hem = d["cloth_mask"].reshape(-1, 3)[mask][:, 1].astype(f32); cu, cv = d["cloth_cuv"].reshape(-1, 3)[mask][:, :2].T; nr = d["cloth_nrm"].reshape(-1, 3)[mask].astype(f32); H = dict(zip(d["bones"], d["heads"])); waist = float(d["waist"]); flat = im.reshape(-1, 4); c = flat[mask, :3]; hh = np.zeros(len(p), f32); vine = sprig_tile()
    thread = 0.86 + 0.14 * np.sin((cu + cv) * 2 * np.pi / 0.0011); n2 = fbm(p, 40, seed + 2)

    def sew(sel, u, v, k=0.92):
        nonlocal c, hh
        col, a = tile(vine, u, v); a = a * sel * k; lum = c.mean(1) / max(1.0, float(np.median(c[sel].mean(1)))) if sel.any() else 1; c = c * (1 - a[:, None]) + col * (thread * np.clip(lum, 0.5, 1.25))[:, None] * a[:, None]; hh += a * (0.0005 + 0.0004 * thread)
    sk = gm == B.SKIRT; zz = cv - cv[sk].min(); sew(sk, cu / 0.168, 1 - (zz - 0.030) / 0.084)
    for a_, w_, col in ((0.024, 0.0016, (214, 200, 172)), (0.121, 0.0016, (214, 200, 172)), (0.128, 0.0008, (186, 130, 122))): k = (np.abs(zz - a_) < w_) * sk * 0.85; c = mix(c, f32(col) * thread[:, None], k); hh += k * 0.0005
    ve = (gm == B.VEST) & (nr[:, 1] < 0.1); s = np.sign(p[:, 0]); tz = np.clip((p[:, 2] - waist) / 0.22, 0, 1); cx = 0.036 + 0.026 * tz; sew(ve, (p[:, 2] - waist) / 0.150 + 0.25 * (s > 0), (np.abs(p[:, 0]) - cx) / 0.034 + 0.5, 0.80)
    sh = gm == B.SHAWL; d1, _, i1 = worley(np.stack([p[:, 0], p[:, 1], p[:, 2]], 1), 34, seed + 77); pet = 0.5 + 0.5 * np.cos(5 * np.arctan2(*(p[:, [0, 2]].T * 700 % 6.28))) ; k = (1 - ss(0.10, 0.14, d1)) * (i1 > 0.35) * sh; c = mix(c, np.where((i1 > 0.68)[:, None], f32((222, 206, 184)), f32((158, 92, 90))) * (0.85 + 0.2 * pet)[:, None], k * 0.75); k = (1 - ss(0.03, 0.05, d1)) * (i1 > 0.35) * sh; c = mix(c, (214, 176, 108), k * 0.8)
    edge = np.isin(gm, (B.SHIRT, B.CUFF)); k = edge * g(hem - 0.0065, 0.0012) * (np.sin(cu * 2 * np.pi / 0.006 + p[:, 0] * 900) > -0.2); c = mix(c, (240, 232, 214), k * 0.6)
    flat[mask, :3] = c; gu, gv = slopes(hh, B.full(p, mask, res), mask, res); m2 = nm / 255 * 2 - 1; m2 = m2 / np.maximum(m2[..., 2:3], 0.25); m2[..., 0] -= gu; m2[..., 1] -= gv; m2 /= np.linalg.norm(m2, axis=2, keepdims=True); on = mask.reshape(res, res); nm[on] = ((m2 * 0.5 + 0.5) * 255)[on]
    lash_strip(im, float(d["strip"]), res)


def lash_strip(im, strip, res):
    # The shader raises coverage on smaller mip levels. Leave gaps between lashes even at the root.
    sr = int(round(strip * res)) - 1
    cw = res // 16
    scale = 4
    rng = np.random.default_rng(9)
    layer = Image.new("L", (cw * scale, sr * scale), 0)
    draw = ImageDraw.Draw(layer)
    for j in range(64):
        u = (j + rng.uniform(0.2, 0.8)) / 64
        x = (0.03 + 0.94 * u) * layer.width
        length = (0.51 + 0.31 * np.sin(np.pi * (0.08 + u * 0.84)) ** 1.2) * rng.uniform(0.72, 1.0) * layer.height
        lean = ((u - 0.5) * 0.16 + 0.011 * np.sin(j * 2.1) + rng.normal(0, 0.006)) * layer.width
        points = [(x + lean * t ** 1.6, length * t) for t in np.linspace(0, 1, 9)]
        for a, b, t in zip(points[:-1], points[1:], np.linspace(0, 1, 8)):
            width = max(1, int((1.96 - 1.36 * t) * layer.width / 128))
            draw.line([a, b], fill=int(242 - 65 * t), width=width)
    draw.rectangle([0.03 * layer.width, 0, 0.97 * layer.width, 0.045 * layer.height], fill=220)
    lashes = im[:sr, 14 * cw:15 * cw]
    lashes[..., :3] = (30, 20, 17)
    lashes[..., 3] = np.asarray(layer.resize((cw, sr), Image.BOX), f32)


B.strands = lashes
if __name__ == "__main__":
    d = np.load(os.path.join(WORK, "iris_maps.npz")); d = {k: d[k] for k in d.files}
    if PART != "cloth": paint_skin(d)
    if PART != "skin": B.paint_cloth("iris", d, LOOK, int(d["seed"]), ME)
    print("PAINTED iris", *(f"{f[5:]}={os.path.getsize(os.path.join(OUT, f)) // 1024}K" for f in sorted(os.listdir(OUT)) if f.startswith("iris_")))
