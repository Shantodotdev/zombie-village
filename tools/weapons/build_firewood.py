"""
Atlas for the split firewood of the village wood piles (used by woodpile() in props.ts).

  python3 tools/weapons/build_firewood.py  -> public/assets/models/weapons/firewood_{diff,nor,orm}.jpg

1024 x 1024: end grain (a sawn disc) top left, bark top right (from the CC0 bark scan),
split long grain in the lower half (grain along u).
"""
import os, sys
import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from wlib import *

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
OUT = os.path.join(ROOT, "public", "assets", "models", "weapons")
N = 512


def end_grain():
    y, x = (np.mgrid[0:N, 0:N] + 0.5) / N * 2 - 1
    x, y = x + 0.05, y - 0.03
    a = np.arctan2(y, x)
    r = np.hypot(x, y) * (1 + 0.035 * np.sin(2 * a + 1) + 0.02 * np.sin(5 * a)) + 0.010 * noise(N, N, 60, 60, 1)
    f = (r * 26 + 1.2 * np.sin(r * 5)) % 1
    late = ss(0.3, 0.9, f) * (1 - ss(0.94, 1, f))
    c = mix((0.80, 0.655, 0.455), (0.62, 0.445, 0.27), late * 0.8)
    c = mix(c, np.array((0.60, 0.40, 0.24)), (1 - ss(0.25, 0.5, r)) * 0.45)  # heartwood
    c *= (1 + 0.06 * fbm(N, N, 90, 90, 2) + 0.05 * noise(N, N, 1.4, 1.4, 3))[..., None]
    c = mix(c, np.array((0.50, 0.46, 0.41)), ss(-0.2, 2.2, fbm(N, N, 120, 90, 4)) * 0.45)  # weathered grey
    saw = noise(N, N, 2.2, 160, 5)
    # drying checks run out from the pith
    chk = np.zeros((N, N))
    rg = np.random.default_rng(6)
    for _ in range(17):
        a0, r0, r1, w = rg.random() * TAU, rg.random() * 0.4, 0.45 + rg.random() * 0.6, 0.004 + 0.007 * rg.random()
        d = np.abs((a - a0 - 0.05 * np.sin(r * 9 + a0) + np.pi) % TAU - np.pi) * r
        chk = np.maximum(chk, np.exp(-((d / (w * (1.25 - r / r1).clip(0.05, 1))) ** 2)) * ss(r0, r0 + 0.1, r) * (1 - ss(r1 - 0.1, r1, r)))
    c *= (1 - 0.72 * chk)[..., None]
    c *= (1 + 0.03 * saw)[..., None]
    h = -0.35 * chk * 3 - 0.12 * late + 0.10 * saw + 0.05 * noise(N, N, 3, 3, 7)
    return c, h, 0.86 + 0 * r, 1 - 0.6 * chk


def bark():
    im = Image.open(os.path.join(ROOT, "public/assets/textures/bark_brown_02/diff.webp")).convert("RGB").resize((1024, 1024), 3).crop((0, 0, N, N))
    c = np.asarray(im) / 255.0
    l = c.mean(-1, keepdims=True)
    c = (l * 0.45 + c * 0.55) * np.array((1.32, 1.22, 1.18)) + 0.015
    n = np.asarray(Image.open(os.path.join(ROOT, "public/assets/textures/bark_brown_02/nor.jpg")).convert("RGB").resize((1024, 1024), 3).crop((0, 0, N, N))) / 255.0
    return c, n, np.full((N, N), 0.94), 0.55 + 0.45 * ss(0.12, 0.42, l[..., 0])


def split():
    H, W = N, 1024
    wob = noise(H, W, 90, 500, 20) * 16 + noise(H, W, 40, 160, 21) * 3
    yy = (np.arange(H)[:, None] + wob).astype(int) % H
    line = lambda ly, sd: noise(H, 1, ly, 1, sd)[:, 0][yy]
    g1, g2, g3 = line(2.0, 22), line(9, 23), line(34, 24)
    fib = noise(H, W, 1.4, 60, 25)
    tear = ss(0.7, 2.2, noise(H, W, 5, 150, 26))
    c = mix((0.78, 0.60, 0.385), (0.56, 0.375, 0.21), ss(-0.8, 1.6, 0.5 * g1 + 0.6 * g2 + 0.5 * g3))
    c *= (1 + 0.07 * fib + 0.05 * g1)[..., None]
    c = mix(c, np.array((0.47, 0.425, 0.375)), ss(-0.1, 2.0, fbm(H, W, 90, 220, 27)) * 0.5)
    c *= (1 - 0.30 * tear)[..., None]
    kn = np.zeros((H, W))
    for cx, cy, rr in ((260, 150, 17), (720, 370, 22)):
        y, x = np.mgrid[0:H, 0:W]
        kn = np.maximum(kn, np.exp(-(((x - cx) / 1.6) ** 2 + (y - cy) ** 2) / rr**2))
    c = mix(c, np.array((0.27, 0.155, 0.085)), kn * 0.8)
    h = 0.35 * g2 + 0.12 * g1 + 0.5 * g3 + 0.10 * fib - 0.7 * tear + 0.8 * kn
    return c, h, 0.84 + 0.05 * tear, 1 - 0.35 * tear


e, b, s = end_grain(), bark(), split()
nor = np.vstack([np.hstack([normal_map(e[1], 0.4, 0.4, 0.9), b[1]]), normal_map(s[1], 0.5, 0.45, 0.8)])
diff = np.vstack([np.hstack([e[0], b[0]]), s[0]])
o = lambda q: np.stack([q[3], q[2], q[2] * 0], -1)
rm = np.vstack([np.hstack([o(e), o(b)]), o(s)])
for k, m in (("diff", diff), ("nor", nor), ("orm", rm)):
    Image.fromarray(u8(m)).save(os.path.join(OUT, f"firewood_{k}.jpg"), quality=90, subsampling=0)
