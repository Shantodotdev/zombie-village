"""Builds the tree foliage atlases and bark sets from Poly Haven (CC0) photo textures.

usage: python3 -I build_foliage.py <src dir> <public/assets/textures> [leaves|fir|bark ...]

<src dir> holds island_tree_01_leaves_{diff.jpg,alpha.png}, fir_tree_01_twig_{diff.jpg,alpha.png}
and bark_<oak|beech|birch|spruce>_{diff,nor,rough}.jpg.

foliage/leaves.webp  4096x2048, 8 twig sprays (cells of 1024): beech, beech, oak, oak /
                     birch, birch, hazel, hazel. Stem enters at the bottom centre of a cell.
foliage/spruce.webp  2048x1024, two needle boughs, same convention.
Colour is dilated under the alpha so mipmaps never pull in a dark outline.
"""

import math
import os
import random
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

SRC, OUT = sys.argv[1], sys.argv[2]
WHAT = sys.argv[3:] or ["leaves", "fir", "bark"]
CELL = 1024
SS = 1.5  # supersampling while composing


def arr(im):
    return np.asarray(im, np.float32) / 255


def blur(a, rad):
    """Box blur of a float image."""
    for ax in (0, 1):
        pad = [(0, 0)] * a.ndim
        pad[ax] = (rad + 1, rad)
        c = np.cumsum(np.pad(a.astype(np.float64), pad, mode="edge"), axis=ax)
        n = a.shape[ax]
        hi = np.take(c, range(2 * rad + 1, 2 * rad + 1 + n), axis=ax)
        lo = np.take(c, range(0, n), axis=ax)
        a = (hi - lo) / (2 * rad + 1)
    return a.astype(np.float32)


def components(mask, min_px):
    """Bounding boxes of the blobs in a boolean mask (coarse flood fill)."""
    k = 8
    h, w = mask.shape[0] // k, mask.shape[1] // k
    m = mask[: h * k, : w * k].reshape(h, k, w, k).mean((1, 3)) > 0.5
    seen = np.zeros_like(m)
    out = []
    for y in range(h):
        for x in range(w):
            if not m[y, x] or seen[y, x]:
                continue
            st, box, n = [(y, x)], [x, y, x, y], 0
            seen[y, x] = True
            while st:
                cy, cx = st.pop()
                n += 1
                box = [min(box[0], cx), min(box[1], cy), max(box[2], cx), max(box[3], cy)]
                for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                    a, b = cy + dy, cx + dx
                    if 0 <= a < h and 0 <= b < w and m[a, b] and not seen[a, b]:
                        seen[a, b] = True
                        st.append((a, b))
            if n * k * k > min_px:
                out.append((box[0] * k, box[1] * k, (box[2] + 1) * k, (box[3] + 1) * k))
    return out


def blades():
    """Photographed leaf blades unrolled to a rectangle: v along the midrib, u across."""
    rgb = arr(Image.open(f"{SRC}/island_tree_01_leaves_diff.jpg").convert("RGB"))
    al = Image.open(f"{SRC}/island_tree_01_leaves_alpha.png").convert("L")
    # opening removes the thin padding slivers
    al = al.filter(ImageFilter.MinFilter(9)).filter(ImageFilter.MaxFilter(5))
    mask = arr(al) > 0.5
    out = []
    for x0, y0, x1, y1 in components(mask, 40000):
        W, H = 96, 224
        t = np.zeros((H, W, 3), np.float32)
        lo, hi = y0 + (y1 - y0) * 0.05, y0 + (y1 - y0) * 0.9
        for j in range(H):
            y = int(lo + (hi - lo) * j / (H - 1))
            xs = np.nonzero(mask[y, x0:x1])[0]
            if len(xs) < 8:
                t[j] = t[j - 1]
                continue
            a, b = x0 + xs[0], x0 + xs[-1]
            u = np.linspace(a + (b - a) * 0.08, a + (b - a) * 0.92, W)
            t[j] = rgb[y, u.astype(int)]
        out.append(t)
    return out


def outline(kind, t):
    """Half width (0..1) of the blade at t (0 stem .. 1 tip)."""
    if kind == "beech":
        w = np.sin(np.pi * t**0.85) ** 0.8 * (1 - 0.15 * t)
        return w * (1 + 0.03 * np.sin(t * 80))
    if kind == "birch":
        w = np.where(t < 0.3, (t / 0.3) ** 0.55, (1 - (t - 0.3) / 0.7) ** 1.05)
        return w * (1 + 0.09 * np.sin(t * 95))
    if kind == "hazel":
        w = np.where(t < 0.55, np.sin(np.pi / 2 * (t / 0.55)) ** 0.6, (np.clip(1 - (t - 0.55) / 0.45, 0, 1)) ** 0.6)
        return w * (1 + 0.06 * np.sin(t * 70))
    # oak: rounded lobes, widest past the middle
    env = np.sin(np.pi * np.clip(t, 0, 1) ** 1.35) ** 0.75
    return env * (0.62 + 0.38 * np.abs(np.cos(t * np.pi * 3.6 + 1.1)) ** 0.7)


ASPECT = {"beech": 0.62, "oak": 0.62, "birch": 0.78, "hazel": 0.84}
# mean leaf colour (sRGB) and how far leaves stray from it
TONE = {"beech": (84, 101, 50), "oak": (83, 95, 49), "birch": (106, 117, 62), "hazel": (88, 104, 55)}


def leaf(kind, blade, length, r):
    """One leaf sprite, stem at the bottom, foreshortened by a random tilt."""
    L = max(12, int(length * r.uniform(0.75, 1.0)))
    tilt = r.uniform(0.4, 1.0)
    W = max(6, int(length * ASPECT[kind] * tilt))
    k = 3
    H, Wk = L * k, W * k
    t = 1 - (np.arange(H) + 0.5) / H
    hw = outline(kind, t)[:, None]
    u = ((np.arange(Wk) + 0.5) / Wk * 2 - 1)[None, :]
    stalk = (np.abs(u) < 0.05) & (t[:, None] < 0.2)
    a = ((np.abs(u) < hw * 0.97) | stalk).astype(np.float32)
    s = np.clip(u / np.maximum(hw, 0.05), -1, 1)
    col = blade[
        np.clip(((1 - t[:, None]) * 223), 0, 223).astype(int),
        np.clip((s * 0.5 + 0.5) * 95, 0, 95).astype(int),
    ]
    g = col.mean(-1, keepdims=True)
    detail = g / blade.mean()
    tone = np.array(TONE[kind], np.float32) / 255
    chroma = col / np.maximum(g, 1e-3) / (blade.mean((0, 1)) / blade.mean())
    c = tone * detail**0.9 * (0.75 + 0.25 * chroma)
    # each half of the blade catches the light differently: gives the leaf a fold
    side = r.uniform(-0.16, 0.16)
    c = c * (1 + side * np.sign(u))[..., None]
    veins = 1 + 0.07 * np.sin((t[:, None] * 13 - np.abs(s) * 2.4) * 2 * np.pi)
    c = c * veins[..., None]
    c = c * (1 + 0.45 * np.exp(-((u / 0.06) ** 2)))[..., None]
    c *= 0.8 + 0.35 * tilt
    # hue spread: some fresher, some older and browner
    q = r.random()
    if q < 0.06:
        c = c * np.array([1.18, 1.05, 0.85])
    elif q < 0.4:
        c = c * np.array([1.08, 1.05, 0.95])
    elif q > 0.8:
        c = c * np.array([0.9, 0.96, 0.96])
    im = np.dstack([np.clip(c, 0, 1), a])
    return Image.fromarray((im * 255).astype(np.uint8), "RGBA").resize((W, L), Image.BOX)


class Canvas:
    def __init__(self, n):
        self.n = n
        self.rgb = np.zeros((n, n, 3), np.float32)
        self.a = np.zeros((n, n), np.float32)

    def put(self, sprite, x, y, ang, light, shadow=0.45):
        """Paste with the sprite's bottom centre at x,y pointing along ang (0 = up)."""
        w, h = sprite.size
        d = int(math.hypot(w, h) * 2) + 4
        pad = Image.new("RGBA", (d, d))
        pad.paste(sprite, (d // 2 - w // 2, d // 2 - h))
        # premultiply so rotation does not darken edges
        p = arr(pad).copy()
        p[..., :3] *= p[..., 3:]
        rot = Image.merge(
            "RGBA",
            [
                Image.fromarray((p[..., i] * 255).astype(np.uint8)).rotate(
                    -math.degrees(ang), Image.BICUBIC
                )
                for i in range(4)
            ],
        )
        s = arr(rot)
        x0, y0 = int(x) - d // 2, int(y) - d // 2
        ax, ay = max(0, -x0), max(0, -y0)
        bx, by = min(d, self.n - x0), min(d, self.n - y0)
        if bx <= ax or by <= ay:
            return
        s = s[ay:by, ax:bx]
        sl = (slice(y0 + ay, y0 + by), slice(x0 + ax, x0 + bx))
        if shadow:
            sh = Image.fromarray((s[..., 3] * 255).astype(np.uint8)).filter(
                ImageFilter.GaussianBlur(max(2, d * 0.03))
            )
            self.rgb[sl] *= 1 - shadow * arr(sh)[..., None]
        a = s[..., 3:]
        self.rgb[sl] = self.rgb[sl] * (1 - a) + s[..., :3] * light
        self.a[sl] = self.a[sl] * (1 - a[..., 0]) + a[..., 0]

    def line(self, pts, w0, w1, col):
        m = Image.new("L", (self.n, self.n))
        d = ImageDraw.Draw(m)
        for i in range(len(pts) - 1):
            w = w0 + (w1 - w0) * i / max(1, len(pts) - 2)
            d.line([pts[i], pts[i + 1]], fill=255, width=max(2, int(w)))
        a = arr(m.filter(ImageFilter.GaussianBlur(0.8)))[..., None]
        self.rgb = self.rgb * (1 - a) + np.array(col, np.float32) / 255 * a
        self.a = np.maximum(self.a, a[..., 0])

    def image(self, size):
        """Downsampled, colour dilated into the empty area."""
        rgbp = np.dstack([self.rgb, self.a])
        chans = [
            Image.fromarray(rgbp[..., i]).resize((size, size), Image.BOX if self.n % size == 0 else Image.LANCZOS)
            for i in range(4)
        ]
        s = np.clip(np.dstack([np.asarray(c) for c in chans]), 0, 1)
        a = s[..., 3:]
        fill, wsum = np.zeros_like(s[..., :3]), np.zeros_like(a)
        for rad in (2, 5, 12, 30, 90):
            b = blur(blur(s, rad), rad)
            w = np.clip(1 - wsum, 0, 1) * np.clip(b[..., 3:] * 40, 0, 1)
            fill += w * b[..., :3] / np.maximum(b[..., 3:], 1e-3)
            wsum += w
        fill /= np.maximum(wsum, 1e-3)
        mean = s[..., :3].sum((0, 1)) / a.sum()
        fill = np.where(wsum > 0.05, fill, mean)
        rgb = fill * (1 - a) + s[..., :3]
        print("   coverage %.2f  mean %s" % (a.mean(), (mean * 255).astype(int)))
        return np.dstack([rgb, a])


SPRAY = {
    #        leaf px, side twigs, spread, droop, leaf step, stem colour
    "beech": (94, 13, 1.0, 0.0, 0.56, (74, 62, 46)),
    "oak": (118, 11, 1.0, 0.0, 0.5, (82, 70, 54)),
    "birch": (82, 14, 0.85, 0.4, 0.6, (70, 50, 40)),
    "hazel": (124, 8, 1.0, 0.0, 0.55, (88, 74, 54)),
}


def spray(kind, seed, bl):
    r = random.Random(seed)
    n = int(CELL * SS)
    px, twigs, spread, droop, step, stem = SPRAY[kind]
    px *= SS
    c = Canvas(n)
    k = n / 1024
    # main stem
    main = []
    bend = r.uniform(-60, 60)
    for i in range(25):
        t = i / 24
        main.append((n / 2 + bend * k * math.sin(t * 2.6), n - 4 - t * 880 * k))
    paths = [(main, 13 * k, 4 * k)]
    for i in range(twigs * 2):
        t = 0.1 + 0.82 * (i + r.uniform(-0.3, 0.3)) / (twigs * 2)
        s = 1 if i % 2 else -1
        j = int(t * 24)
        x, y = main[j]
        ln = 470 * k * spread * (math.sin(math.pi * min(1, t * 0.8 + 0.16)) ** 0.7) * r.uniform(0.75, 1.12)
        a = s * r.uniform(0.75, 1.15) * (1 - 0.35 * t)
        pts = []
        for q in range(9):
            u = q / 8
            aa = a * (1 - 0.25 * u) + s * droop * u * 1.6
            pts.append((x, y))
            x += math.sin(aa) * ln / 8
            y -= math.cos(aa) * ln / 8
        paths.append((pts, 6 * k, 2.5 * k))
        # tertiary twiglet
        if ln > 200 * k:
            x, y = pts[4]
            aa = a - s * 0.7
            tw = []
            for q in range(5):
                tw.append((x, y))
                x += math.sin(aa) * ln * 0.09
                y -= math.cos(aa) * ln * 0.09
            paths.append((tw, 4 * k, 2 * k))
    spots = []
    for pi, (pts, _, _) in enumerate(paths):
        acc, side = 0.0, 1
        for i in range(1, len(pts)):
            dx, dy = pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]
            seg = math.hypot(dx, dy)
            acc += seg
            ang = math.atan2(dx, -dy)
            while acc > px * step:
                acc -= px * step
                f = 1 - acc / seg
                if pi == 0 and i < 5:
                    continue
                side = -side
                spots.append((pts[i - 1][0] + dx * f, pts[i - 1][1] + dy * f, ang + side * r.uniform(0.55, 1.15)))
        dx, dy = pts[-1][0] - pts[-2][0], pts[-1][1] - pts[-2][1]
        spots.append((pts[-1][0], pts[-1][1], math.atan2(dx, -dy) + r.uniform(-0.2, 0.2)))
    r.shuffle(spots)
    back = int(len(spots) * 0.5)

    def lay(sp, light, jitter):
        x, y, a = sp
        x += r.uniform(-1, 1) * jitter
        y += r.uniform(-1, 1) * jitter
        ln = px * r.uniform(0.72, 1.12)
        # keep the whole leaf inside the cell
        ex, ey = x + math.sin(a) * ln, y - math.cos(a) * ln
        m = 14 * k
        if not (m < ex < n - m and m < ey < n - m):
            return
        c.put(leaf(kind, r.choice(bl), ln, r), x, y, a, light)

    # a second, darker layer of leaves behind the twigs gives the spray depth
    for sp in spots[:back]:
        lay((sp[0], sp[1], sp[2] + r.uniform(-0.9, 0.9)), r.uniform(0.5, 0.72), px * 0.3)
    for pts, w0, w1 in paths:
        c.line(pts, w0, w1, stem)
    for sp in spots:
        lay(sp, r.uniform(0.8, 1.18), 3)
    print(kind, len(spots) + back, "leaves")
    return c.image(CELL)


def fir_bough(seed):
    r = random.Random(seed)
    al = arr(Image.open(f"{SRC}/fir_tree_01_twig_alpha.png").convert("L"))
    rgb = arr(Image.open(f"{SRC}/fir_tree_01_twig_diff.jpg").convert("RGB"))
    S = al.shape[0] / 480
    boxes = [(92, 20, 206, 150), (313, 18, 452, 178), (146, 192, 309, 373), (304, 216, 458, 399), (258, 46, 283, 110)]
    sprigs = []
    for b in boxes:
        x0, y0, x1, y1 = [int(v * S) for v in b]
        t = np.dstack([rgb[y0:y1, x0:x1], np.clip(al[y0:y1, x0:x1] * 1.3, 0, 1)])
        if b[0] == 146:  # a neighbour sprig pokes into this box
            t[: int(18 * S), int(110 * S) :, 3] = 0
        g = t[..., :3].mean(-1, keepdims=True)
        t[..., :3] = np.clip((t[..., :3] * 0.8 + g * 0.2) * 0.98, 0, 1)
        sprigs.append(Image.fromarray((t * 255).astype(np.uint8), "RGBA"))
    n = int(CELL * SS)
    k = n / 1024
    c = Canvas(n)
    stem = [(n / 2 + 26 * k * math.sin(i / 24 * 2.4 + seed), n - 4 - i / 24 * 830 * k) for i in range(25)]
    paths, spots = [(stem, 15 * k, 5 * k)], []
    m = 13
    for i in range(m * 2):
        t = 0.06 + 0.86 * (i + r.uniform(-0.3, 0.3)) / (m * 2)
        s = 1 if i % 2 else -1
        x, y = stem[int(t * 24)]
        ln = 430 * k * (1 - t) ** 0.62 * min(1, 0.55 + t * 3) * r.uniform(0.8, 1.1)
        a = s * r.uniform(0.95, 1.2)
        pts = []
        for q in range(8):
            pts.append((x, y))
            u = q / 7
            if q and q % 2 == 0:
                spots.append((x, y, a + r.choice([-1, 1]) * r.uniform(0.4, 0.8), 0.72))
            x += math.sin(a * (1 - 0.3 * u)) * ln / 7
            y -= math.cos(a * (1 - 0.3 * u)) * ln / 7
        paths.append((pts, 6 * k, 3 * k))
        spots.append((pts[-2][0], pts[-2][1], a * 0.75, 1.0))
        spots.append((pts[3][0], pts[3][1], a * 0.85, 1.0))
    for i in range(2, 24):
        spots.append((stem[i][0], stem[i][1], (1 if i % 2 else -1) * r.uniform(0.2, 0.9), 0.9))
    spots.append((stem[-3][0], stem[-3][1], 0, 1.0))

    def lay(sp, light):
        x, y, a, f = sp
        im = sprigs[r.choice([0, 1, 1, 2, 2, 3, 3])]
        h = 205 * k * f * r.uniform(0.85, 1.15)
        im = im.resize((max(4, int(im.size[0] * h / im.size[1])), int(h)), Image.LANCZOS)
        ex, ey = x + math.sin(a) * h, y - math.cos(a) * h
        if not (12 * k < ex < n - 12 * k and 12 * k < ey < n - 12 * k):
            return
        c.put(im, x, y, a, light, 0.3)

    r.shuffle(spots)
    for sp in spots:
        lay((sp[0], sp[1], sp[2] + r.uniform(-0.5, 0.5), sp[3]), r.uniform(0.5, 0.7))
    for pts, w0, w1 in paths:
        c.line(pts, w0, w1, (72, 58, 44))
    for sp in spots:
        lay(sp, r.uniform(0.85, 1.2))
    return c.image(CELL)


def save_atlas(cells, cols, name):
    rows = (len(cells) + cols - 1) // cols
    A = np.zeros((rows * CELL, cols * CELL, 4), np.float32)
    for i, c in enumerate(cells):
        y, x = i // cols * CELL, i % cols * CELL
        A[y : y + CELL, x : x + CELL] = c
    os.makedirs(f"{OUT}/foliage", exist_ok=True)
    im = Image.fromarray((np.clip(A, 0, 1) * 255 + 0.5).astype(np.uint8), "RGBA")
    im.save(f"{OUT}/foliage/{name}.webp", quality=84, method=5, exact=True, alpha_quality=90)
    print(name, im.size, os.path.getsize(f"{OUT}/foliage/{name}.webp") // 1024, "KB")


def bark():
    def lum(a):
        return (a * np.array([0.3, 0.59, 0.11])).sum(-1, keepdims=True)

    for kind in ("oak", "beech", "birch", "spruce"):
        im = Image.open(f"{SRC}/bark_{kind}_diff.jpg").convert("RGB").resize((1024, 1024), Image.LANCZOS)
        a = arr(im)
        g = lum(a)
        if kind == "oak":
            # tame the yellow moss to a dull olive
            sat = np.clip((a.max(-1, keepdims=True) - a.min(-1, keepdims=True)) * 2.4 - 0.25, 0, 1)
            moss = g * np.array([0.95, 1.0, 0.66]) * 0.62
            a = (a * 0.35 + g * np.array([1.05, 0.98, 0.88]) * 0.65) * 0.78
            fine = g / np.maximum(lum(arr(im.filter(ImageFilter.GaussianBlur(14)))), 1e-3)
            a = a * np.clip(fine, 0.2, 1.6) ** 0.8
            a = a * (1 - sat * 0.85) + moss * sat * 0.85
        elif kind == "beech":
            a = (a * 0.3 + g * 0.7) * np.array([1.0, 1.0, 0.95])
            # algae streaks and fine grain on otherwise smooth grey bark
            fine = g / np.maximum(lum(arr(im.filter(ImageFilter.GaussianBlur(10)))), 1e-3)
            a = np.clip((a - a.mean()) * 1.5 + 0.4, 0.05, 1) * fine**1.6
        elif kind == "birch":
            blur = arr(im.filter(ImageFilter.GaussianBlur(60)))
            d = g / np.maximum(lum(blur), 1e-3)
            # grey grime in vertical runs over the white skin
            rough = np.random.default_rng(4).random((8, 40)).astype(np.float32)
            grime = arr(Image.fromarray((np.hstack([rough, rough[:, :1]]) * 255).astype(np.uint8)).resize((1024, 1024), Image.BICUBIC))[..., None]
            a = np.array([0.74, 0.72, 0.67]) * np.clip(d, 0.4, 1.25) * (0.72 + 0.4 * grime)
            r = random.Random(3)
            lay = Image.new("L", (1024, 1024))
            dr = ImageDraw.Draw(lay)
            # lenticels, and the black diamond scars of old birch
            for _ in range(300):
                x, y, w = r.random() * 1024, r.random() * 1024, r.uniform(8, 60)
                for ox in (0, -1024):
                    dr.ellipse([x + ox, y, x + ox + w, y + r.uniform(2, 5)], fill=int(r.uniform(90, 220)))
            for _ in range(9):
                x, y, w = r.random() * 1024, r.uniform(60, 960), r.uniform(30, 100)
                h = w * r.uniform(0.25, 0.5)
                for ox in (0, -1024, 1024):
                    pts = []
                    for q in range(26):
                        t = q / 26 * 2 * math.pi
                        rad = 1 / (abs(math.cos(t)) + abs(math.sin(t))) * r.uniform(0.8, 1.15)
                        pts.append((x + ox + math.cos(t) * w * rad, y + math.sin(t) * h * rad))
                    dr.polygon(pts, fill=225)
            m = arr(lay.filter(ImageFilter.GaussianBlur(1.6)))[..., None]
            m = np.clip(m * (0.55 + 0.6 * d), 0, 1)
            a = a * (1 - m) + np.array([0.11, 0.1, 0.09]) * m
        else:
            a = (a * 0.6 + g * np.array([1.1, 0.98, 0.86]) * 0.4) * 1.35
        d = f"{OUT}/bark_{kind}"
        os.makedirs(d, exist_ok=True)
        Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8)).save(f"{d}/diff.jpg", quality=86)
        nor = Image.open(f"{SRC}/bark_{kind}_nor.jpg").convert("RGB").resize((1024, 1024), Image.LANCZOS)
        nor.save(f"{d}/nor.jpg", quality=86)
        ro = Image.open(f"{SRC}/bark_{kind}_rough.jpg").convert("L").resize((512, 512), Image.LANCZOS)
        cav = Image.fromarray((np.clip(0.4 + g[..., 0] / g.mean() * 0.6, 0, 1) * 255).astype(np.uint8)).resize((512, 512))
        Image.merge("RGB", [cav, ro, Image.new("L", (512, 512))]).save(f"{d}/arm.jpg", quality=82)
        print("bark", kind, (a.mean((0, 1)) * 255).astype(int))


if "leaves" in WHAT:
    b = blades()
    print(len(b), "blades")
    order = ["beech", "beech", "oak", "oak", "birch", "birch", "hazel", "hazel"]
    save_atlas([spray(k, 11 + i * 7, b) for i, k in enumerate(order)], 4, "leaves")
if "fir" in WHAT:
    save_atlas([fir_bough(1), fir_bough(2)], 2, "spruce")
if "bark" in WHAT:
    bark()
