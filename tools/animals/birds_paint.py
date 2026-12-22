"""Paints the bird textures: python3 tools/animals/birds_paint.py

First every feather is laid down one by one into fields (height, place along and across the
feather, a random number per feather); each plumage is then coloured from those fields.
Writes textures/hen/{nor,brown,white,speckled,rooster}.jpg, textures/duck/{nor,drake,hen}.jpg.
nor.jpg: normal in red and green (+y = down the image), roughness in blue. Shade is baked in.
"""

import os
import sys

import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import birds_shape as B
from birds_shape import SIZE, smooth

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../public/assets/textures")
C = lambda *a: np.array(a, float)


def mix(a, b, k):
    """Between two colours (or colour images) by a number or a mask."""
    return a + (b - a) * (k[..., None] if np.ndim(k) else k)



def blur(a, r):
    for ax in (0, 1):
        for _ in range(2):
            n = max(1, int(r))
            p = np.pad(a, [(n + 1, n) if i == ax else (0, 0) for i in range(2)], mode="edge")
            c = np.cumsum(p, axis=ax)
            k = 2 * n + 1
            a = (np.take(c, range(k, c.shape[ax]), ax) - np.take(c, range(0, c.shape[ax] - k), ax)) / k
    return a


def noise(shape, cell, seed):
    """Smooth noise 0..1; cell = (rows, columns) in pixels."""
    rng = np.random.default_rng(seed)
    gy, gx = int(shape[0] / cell[0]) + 3, int(shape[1] / cell[1]) + 3
    g = rng.random((gy, gx))
    y, x = np.arange(shape[0]) / cell[0], np.arange(shape[1]) / cell[1]
    yi, xi = y.astype(int), x.astype(int)
    fy, fx = y - yi, x - xi
    fy, fx = (fy * fy * (3 - 2 * fy))[:, None], (fx * fx * (3 - 2 * fx))[None]
    a = g[yi][:, xi] * (1 - fx) + g[yi][:, xi + 1] * fx
    b = g[yi + 1][:, xi] * (1 - fx) + g[yi + 1][:, xi + 1] * fx
    return a * (1 - fy) + b * fy


class Fields:
    def __init__(self, name):
        self.tube = tube = B.Tube(name)
        n = SIZE
        self.H = np.zeros((n, n))  # metres
        self.T = np.zeros((n, n))
        self.S = np.zeros((n, n))
        self.I = np.zeros((n, n))
        self.E = np.ones((n, n))  # 1 inside, 0 at the edge of the feather
        self.R = np.full((n, n), 0.62)
        yy, xx = np.mgrid[0:n, 0:n] + 0.5
        self.u = xx / n
        self.v = np.clip((yy - B.BODY_Y0) / (B.BODY_Y1 - B.BODY_Y0), 0, 1)
        self.body = yy < 561
        self.st = tube.station(self.u)
        self.P = tube.at(self.u, self.v)
        self.fluff = np.zeros((n, n))
        rng = np.random.default_rng(3)
        for f in tube.feathers():
            self.lay(f, rng)
        self.face(name)
        self.parts(name, rng)
        self.finish()

    def lay(self, f, rng):
        u0, v0, l, w, pt, rid = f
        n, L = SIZE, self.tube.L
        rows = B.BODY_Y1 - B.BODY_Y0
        g = float(self.tube.girth(np.clip(u0 - 0.3 * l / L, 0, 1)))
        x0, x1 = int((u0 - l / L) * n) - 1, int(u0 * n) + 2
        yc, yh = B.BODY_Y0 + v0 * rows, w / 2 / g * rows
        y0, y1 = int(yc - yh * 1.3) - 1, int(yc + yh * 1.3) + 2
        x0, x1, y0, y1 = max(x0, 0), min(x1, n), max(y0, 0), min(y1, 561)
        if x0 >= x1 or y0 >= y1:
            return
        yy, xx = np.mgrid[y0:y1, x0:x1] + 0.5
        t = (u0 - xx / n) * L / l
        bend = rng.normal(0, 0.10)
        s = (yy - yc) / yh - bend * t * t
        o = B.outline(np.clip(t, 0, 1), pt)
        # the vane splits here and there and its rim is a little frayed
        cut = np.zeros_like(t)
        for _ in range(rng.integers(0, 3) if w > 0.008 else 0):
            c, side = rng.uniform(0.45, 0.95), rng.choice([-1, 1])
            d = t + np.abs(s) * 0.35 - c
            cut = np.maximum(cut, np.exp(-((d / 0.022) ** 2)) * smooth(0.35, 0.8, s * side))
        rim = o * (1 - 0.35 * cut) + 0.05 * np.sin(yy * 2.4 + rid * 40) * smooth(0.6, 1, t)
        inside = (t >= 0) & (t <= 1) & (np.abs(s) < rim)
        if not inside.any():
            return
        k = np.abs(s) / np.maximum(rim, 1e-3)
        # barbs run outward and towards the tip
        ph = (t * l - np.abs(s) * w * 0.55) / max(0.0017, w * 0.075)
        barb = np.sin(2 * np.pi * ph + rid * 6)
        shaft = np.exp(-((s * w / 2 / 0.0006) ** 2)) * smooth(1.0, 0.8, t)
        lift = min(1, w / 0.02)
        h = lift * (0.0016 * t + 0.0008 * (1 - k**2) + 0.00009 * barb * (1 - cut) - 0.0004 * cut)
        h += 0.00035 * shaft * lift
        sl = (slice(y0, y1), slice(x0, x1))
        for a, b in ((self.H, h), (self.T, t), (self.S, s / np.maximum(o, 0.05)), (self.I, np.full_like(t, rid)), (self.E, np.minimum(1 - k, (1 - t) * 1.6))):
            a[sl] = np.where(inside, b, a[sl])

    def face(self, name):
        n = (SIZE, SIZE)
        ez, ey = self.tube.spec["eye"]
        P = self.P
        dz, dy = P[..., 2] - ez, P[..., 1] - ey
        self.skin = np.zeros(n)
        # soft down on belly and vent hides the single feathers
        down = smooth(0.42, 0.12, self.v) * smooth(5.5, 3.0, self.st) + 0.5 * smooth(1.2, 0, self.st)
        streak = noise(n, (2.5, 26), 5) * 0.6 + noise(n, (1.6, 12), 6) * 0.4
        self.fluff = np.where(self.body, np.clip(down, 0, 1) * (0.75 if name != "duck" else 0.35), 0)
        self.H = self.H * (1 - self.fluff) + self.fluff * (0.0006 + 0.0011 * streak)
        self.streak = streak
        if name == "duck":
            return
        big = 1.15 if name == "rooster" else 1.0
        d = np.hypot((dz - 0.002) / (0.0165 * big), (dy + 0.0035) / (0.0150 * big))
        wob = noise(n, (9, 9), 8) * 0.35
        m = smooth(1.12, 0.80, d + wob - 0.17) * self.body
        m = np.maximum(m, smooth(14.2, 14.8, self.st + wob) * self.body)
        self.skin = m
        self.ear = smooth(1.1, 0.8, np.hypot((dz + 0.0150 * big) / 0.0052, (dy + 0.0130 * big) / 0.0078)) * self.body
        wart = noise(n, (5, 5), 9) * 0.6 + noise(n, (2.6, 2.6), 10) * 0.4
        lid = np.hypot(dz, dy)
        ring = 0.0011 * np.exp(-(((lid - 0.0056 * big) / 0.0011) ** 2))
        self.H = self.H * (1 - m) + m * (0.0016 * wart + ring)
        self.wart = wart

    def vane(self, box, rng, kind, aspect):
        """One loose feather filling a box."""
        x, y, w, h = box
        pad = 3
        yy, xx = np.mgrid[y - pad : y + h + pad, x - pad : x + w + pad] + 0.5
        t = np.clip((xx - x) / w, 0, 1)
        s = np.clip((yy - y) / h * 2 - 1, -1, 1)
        o = B.blade_outline(t, kind)
        k = np.clip(np.abs(s) / np.maximum(o, 0.05), 0, 1)
        off = {"flight": 0.18}.get(kind, 0)
        d = np.abs(s - off * (1 - t))
        ph = t * w / 3.4 - d * h / 2 / 3.4 * 1.05
        warp = noise(t.shape, (7, 30), int(rng.integers(1e6)))
        barb = np.sin(2 * np.pi * (ph + warp * 1.2))
        cut = np.zeros_like(t)
        for _ in range(rng.integers(2, 6)):
            c, side = rng.uniform(0.25, 1.1), rng.choice([-1, 1])
            q = t - d * h / w * 0.55 - c + 0.1
            cut = np.maximum(cut, np.exp(-((q / 0.006) ** 2)) * smooth(0.3, 0.9, (s - off) * side))
        shaft = np.exp(-((d * h / 2 / (1.9 - 1.1 * t)) ** 2))
        H = 0.0007 * (1 - k**2) + 0.00012 * barb - 0.0005 * cut + 0.0007 * shaft
        sl = (slice(y - pad, y + h + pad), slice(x - pad, x + w + pad))
        self.H[sl], self.T[sl], self.S[sl] = H, t, s
        self.I[sl] = rng.random()
        self.E[sl] = np.minimum(1 - k, (1 - t) * 3)
        self.cut[sl] = cut
        self.shaft[sl] = shaft

    def parts(self, name, rng):
        n = SIZE
        self.cut, self.shaft = np.zeros((n, n)), np.zeros((n, n))
        for b in B.FLIGHT:
            self.vane(b, rng, "flight", 6)
        for b in B.COVERT:
            self.vane(b, rng, "covert", 2.5)
        for i, b in enumerate(B.TAIL):
            self.vane(b, rng, "sickle" if i == 2 else "flight", 5)
        for b in B.HACKLE:
            self.vane(b, rng, "hackle", 6)
        # legs: broad plates down the front, small ones behind
        x, y, w, h = B.SCALE
        yy, xx = np.mgrid[y - 2 : y + h + 2, x - 2 : x + w + 2] + 0.5
        t, s = (xx - x) / w, (yy - y) / h * 2 - 1
        front = np.abs(s) < 0.42
        row = t * 19 + np.where(front, 0.35 * np.abs(s), 0)
        cell = np.where(front, 1, np.floor(s * 9))
        row = np.where(front, row, t * 30 + 0.5 * (cell % 2))
        fr = row % 1
        side = np.where(front, 1 - np.abs(s) / 0.42, 1 - np.abs((s * 9) % 1 * 2 - 1))
        plate = np.minimum(smooth(0, 0.16, fr) * smooth(1, 0.72, fr) * 1.0, smooth(0, 0.35, side))
        sl = (slice(y - 2, y + h + 2), slice(x - 2, x + w + 2))
        self.H[sl] = 0.0009 * plate
        self.E[sl] = plate
        self.I[sl] = (np.sin(np.floor(row) * 12.9 + cell * 78.2) * 43758.5) % 1
        self.T[sl], self.S[sl] = t, s
        for box, seed in ((B.SKIN, 21), (B.BEAK, 22), (B.WEB, 23)):
            x, y, w, h = box
            sh = (h + 4, w + 4)
            yy, xx = np.mgrid[y - 2 : y + h + 2, x - 2 : x + w + 2] + 0.5
            sl = (slice(y - 2, y + h + 2), slice(x - 2, x + w + 2))
            t, s = (xx - x) / w, (yy - y) / h * 2 - 1
            self.T[sl], self.S[sl], self.E[sl] = t, s, 1
            self.I[sl] = noise(sh, (14, 14), seed)
            if box is B.SKIN:
                wart = noise(sh, (6, 6), 24) * 0.55 + noise(sh, (3, 3), 25) * 0.45
                self.H[sl] = 0.0022 * wart
            elif box is B.BEAK:
                self.H[sl] = 0.0004 * noise(sh, (3, 30), 26)
            else:
                self.H[sl] = 0.0007 * noise(sh, (4, 18), 27) + 0.0004 * noise(sh, (3, 3), 28)

    def finish(self):
        H = self.H
        k = 1750.0  # pixels per metre
        gx = (np.roll(H, -1, 1) - np.roll(H, 1, 1)) / 2 * k
        gy = (np.roll(H, -1, 0) - np.roll(H, 1, 0)) / 2 * k
        g = 1.15
        nx, ny = -gx * g, -gy * g
        # painted steps must not turn into cliffs
        m = np.hypot(nx, ny)
        c = np.minimum(1, 0.85 / np.maximum(m, 1e-6))
        nx, ny = nx * c, ny * c
        ln = np.sqrt(nx**2 + ny**2 + 1)
        self.nx, self.ny = nx / ln, ny / ln
        self.shade = np.clip(1 + (H - blur(H, 5)) * 420, 0.42, 1.18) * np.clip(1 + (H - blur(H, 2)) * 420, 0.6, 1.15)
        for box in (B.EYE, B.BEAK, B.WEB):
            x, y, w, h = box
            self.shade[y : y + h, x : x + w] = 1


def hexc(h):
    return C((h >> 16) & 255, (h >> 8) & 255, h & 255) / 255


def paint(F, name, pal):
    """Colour (sRGB 0..1) and roughness of one plumage."""
    n = (SIZE, SIZE)
    u, v, st, T, S, I, E = F.u, F.v, F.st, F.T, F.S, F.I, F.E
    P = F.P
    rough = np.full(n, 0.66)
    rnd = lambda k: (np.sin(I * 917.3 * (k + 1) + k * 3.1) * 43758.5453) % 1
    tint = 0.86 + 0.28 * rnd(1)
    edge = smooth(0.30, 0.0, E)
    yy = np.mgrid[0:SIZE, 0:SIZE][0]
    in_box = lambda b: (slice(b[1] - 3, b[1] + b[3] + 3), slice(b[0] - 3, b[0] + b[2] + 3))
    col = pal["body"](F, rnd, edge)
    col, r2 = col if isinstance(col, tuple) else (col, rough)
    rough = r2.copy()
    for kind, boxes in (("flight", B.FLIGHT), ("covert", B.COVERT), ("tail", B.TAIL), ("hackle", B.HACKLE)):
        for i, b in enumerate(boxes):
            sl = in_box(b)
            c, r = pal[kind](i, T[sl], S[sl], E[sl], F, sl)
            c = c * (1 - 0.35 * F.cut[sl])[..., None]
            col[sl], rough[sl] = c, r
    bodyish = yy < 875
    var = np.where(F.body, tint, 0.94 + 0.12 * rnd(2))
    fine = 0.90 + 0.20 * noise(n, (1.5, 5), 31)
    col = np.where(bodyish[..., None], col * (var * fine)[..., None], col)
    col = np.where(bodyish[..., None], col * (1 + (F.shade - 1) * pal.get("shade", 1.0))[..., None], col)
    if F.skin.any():
        red = mix(pal["face"] * 0.72, pal["face"] * 1.12, F.wart)
        col = mix(col, red, F.skin)
        col = mix(col, pal["ear"] * (0.85 + 0.25 * F.wart)[..., None], F.ear)
        rough = rough * (1 - F.skin) + 0.52 * F.skin
        # sparse bristles on the bare skin
        b = smooth(0.80, 0.92, noise(n, (2, 4), 33)) * F.skin
        col = mix(col, pal["bristle"], b * 0.55)
    # legs
    sl = in_box(B.SCALE)
    t, s = T[sl], S[sl]
    leg = pal["leg"] * (0.80 + 0.32 * I[sl])[..., None] * (0.50 + 0.55 * smooth(0, 0.7, E[sl]))[..., None]
    grime = noise(t.shape, (12, 16), 35)
    leg = mix(leg, C(0.27, 0.21, 0.15), np.clip(smooth(0.45, 0.95, grime + 0.25 * t) * 0.6, 0, 1))
    col[sl], rough[sl] = leg, 0.55 + 0.25 * grime
    # comb and wattles
    sl = in_box(B.SKIN)
    w = F.H[sl] / 0.0022
    col[sl] = pal["face"] * (0.62 + 0.55 * w)[..., None]
    rough[sl] = 0.50
    # beak
    sl = in_box(B.BEAK)
    t, s = T[sl], S[sl]
    c = pal["beak"](t, s, noise(t.shape, (4, 26), 36))
    hole = np.exp(-(((t - 0.30) / 0.055) ** 2 + ((np.abs(s) - 0.36) / 0.075) ** 2) ** 2)
    col[sl] = mix(c, C(0.08, 0.05, 0.04), hole * 0.9)
    rough[sl] = 0.42
    # eye: black pupil, iris with fine rays, dark rim
    x, y, w, h = B.EYE
    yy2, xx2 = np.mgrid[y - 3 : y + h + 3, x - 3 : x + w + 3] + 0.5
    ex, ey = (xx2 - x) / w * 2 - 1, (yy2 - y) / h * 2 - 1
    r, a = np.hypot(ex, ey), np.arctan2(ey, ex)
    ray = 0.75 + 0.25 * np.sin(a * 37 + 3 * np.sin(a * 11)) * smooth(0.4, 0.6, r)
    iris = pal["iris"] * (ray * (1.15 - 0.5 * smooth(0.55, 0.8, r)))[..., None]
    c = mix(iris, C(0.012, 0.010, 0.010), smooth(0.47, 0.41, r))
    c = mix(c, C(0.05, 0.035, 0.03), smooth(0.74, 0.82, r))
    sl = in_box(B.EYE)
    col[sl], rough[sl] = c, 0.08
    sl = in_box(B.WEB)
    vein = noise((S[sl].shape), (3, 22), 38)
    col[sl] = pal["leg"] * (0.62 + 0.45 * vein)[..., None]
    rough[sl] = 0.6
    return np.clip(col, 0, 1), np.clip(rough, 0.05, 1)


def vane(base, tip=None, shaft=None, lace=None, bars=None, vermi=0.0, rough=0.6):
    """A simple feather colour: base to tip, light or dark shaft, rim, cross bars."""

    def f(i, t, s, e, F, sl):
        c = np.broadcast_to(base, t.shape + (3,)).copy()
        if tip is not None:
            c = mix(c, tip, smooth(0.55, 1, t))
        nz = noise(t.shape, (4, 9), 50 + i)
        if vermi:
            c = c * (1 + vermi * (nz - 0.5) * 2)[..., None]
        if bars is not None:
            colr, k = bars
            c = mix(c, colr, smooth(0.45, 0.6, 0.5 + 0.5 * np.sin(t * 2 * np.pi * k + s * 0.8 + nz * 1.6)))
        if lace is not None:
            c = mix(c, lace, smooth(0.28, 0.12, e + 0.08 * nz))
        if shaft is not None:
            c = mix(c, shaft, F.shaft[sl] * 0.45)
        return c, np.full(t.shape, rough)

    return f


def chicken_beak(t, s, nz):
    return mix(C(0.47, 0.33, 0.19), C(0.74, 0.60, 0.38), smooth(0.05, 0.9, t)) * (0.82 + 0.3 * nz)[..., None]


FACE = C(0.70, 0.115, 0.085)
CHICKEN = dict(
    face=FACE, ear=C(0.74, 0.30, 0.24), bristle=C(0.45, 0.25, 0.14), leg=C(0.80, 0.60, 0.27),
    beak=chicken_beak, iris=C(0.80, 0.36, 0.07),
)


def brown_body(F, rnd, edge):
    st, v, T = F.st, F.v, F.T
    c = np.broadcast_to(C(0.50, 0.265, 0.135), F.u.shape + (3,)).copy()
    c = mix(c, C(0.60, 0.375, 0.225), smooth(0.55, 0.15, v))
    c = mix(c, C(0.55, 0.285, 0.115), smooth(6.8, 8.6, st))
    c = mix(c, C(0.46, 0.215, 0.095), smooth(10.5, 12.5, st))
    c = mix(c, C(0.66, 0.50, 0.36), F.fluff * 0.9)
    c = mix(c, c * 0.72, smooth(0.45, 0.0, T) * 0.6)
    c = mix(c, C(0.70, 0.46, 0.28), edge * 0.38 * (rnd(3) * 0.8 + 0.2))
    shaft = np.exp(-((F.S * 7) ** 2)) * smooth(9.5, 7, st) * (1 - F.fluff)
    return mix(c, C(0.74, 0.52, 0.34), shaft * 0.42)


def white_body(F, rnd, edge):
    c = np.broadcast_to(C(0.86, 0.835, 0.775), F.u.shape + (3,)).copy()
    c = mix(c, C(0.84, 0.77, 0.63), smooth(6.5, 9, F.st) * 0.7)
    dirt = smooth(0.42, 0.05, F.v) * smooth(8, 5, F.st) * (0.35 + 0.5 * noise(F.u.shape, (24, 40), 61))
    c = mix(c, C(0.60, 0.50, 0.37), dirt * 0.75)
    c = mix(c, c * 0.86, smooth(0.5, 0.0, F.T) * 0.6)
    return mix(c, C(0.93, 0.915, 0.87), edge * 0.5)


def spotted(F, rnd, edge):
    c = np.broadcast_to(C(0.085, 0.085, 0.090), F.u.shape + (3,)).copy()
    c = mix(c, C(0.20, 0.185, 0.17), F.fluff)
    c = mix(c, C(0.17, 0.165, 0.165), edge * 0.5)
    pick = np.where(F.st > 10.5, rnd(4) < 0.42, rnd(4) < 0.50)
    tip = smooth(0.80, 0.88, F.T + 0.10 * (1 - np.abs(F.S)) * 0 - 0.10 * np.abs(F.S) + 0.05 * rnd(5))
    c = mix(c, C(0.84, 0.82, 0.77), tip * pick * (1 - F.fluff * 0.6) * F.body)
    return c, np.full(F.u.shape, 0.50)


def rooster_body(F, rnd, edge):
    st, v, T = F.st, F.v, F.T
    sh = F.u.shape
    black, green = C(0.055, 0.060, 0.058), C(0.035, 0.115, 0.085)
    c = mix(np.broadcast_to(black, sh + (3,)), green, smooth(0.35, 0.9, T) * 0.8)
    rough = np.full(sh, 0.36)
    maroon = C(0.40, 0.115, 0.055)
    back = smooth(0.52, 0.64, v + 0.05 * (rnd(6) - 0.5)) * smooth(7.6, 6.6, st)
    c = mix(c, maroon, back)
    saddle = smooth(0.50, 0.66, v + 0.06 * (rnd(7) - 0.5)) * smooth(3.4, 2.0, st)
    gold = mix(C(0.70, 0.29, 0.07), C(0.90, 0.60, 0.20), smooth(0.45, 1.0, T))
    c = mix(c, gold, saddle)
    hack = smooth(7.2, 7.9, st + 0.9 * (v - 0.45) + 0.25 * (rnd(8) - 0.5))
    neck = mix(C(0.62, 0.20, 0.045), C(0.92, 0.60, 0.19), smooth(0.40, 1.0, T))
    neck = mix(neck, C(0.58, 0.20, 0.05), smooth(10.5, 12.5, st) * 0.7)
    core = np.exp(-((F.S * 3.4) ** 2)) * smooth(0.95, 0.5, T) * smooth(10.5, 8.5, st)
    neck = mix(neck, C(0.10, 0.05, 0.03), core * 0.75)
    c = mix(c, neck, hack)
    warm = np.clip(np.maximum(np.maximum(back, saddle), hack), 0, 1)
    c = mix(c, C(0.17, 0.15, 0.14), F.fluff * (1 - warm) * 0.8)
    return mix(c, c * 1.35, edge * 0.4), rough * (1 - warm) + 0.52 * warm


def rooster_flight(i, t, s, e, F, sl):
    bay = C(0.42, 0.20, 0.075)
    c = mix(np.broadcast_to(bay, t.shape + (3,)), C(0.06, 0.06, 0.055), smooth(-0.1, 0.25, s + (0.6 if i > 2 else 0)))
    return mix(c, C(0.05, 0.06, 0.055), smooth(0.80, 0.90, t)), np.full(t.shape, 0.62)


def rooster_covert(i, t, s, e, F, sl):
    if i < 3:
        return vane(C(0.030, 0.050, 0.047), C(0.025, 0.085, 0.070), rough=0.55)(i, t, s, e, F, sl)
    return vane(C(0.31, 0.080, 0.038), C(0.37, 0.105, 0.045), rough=0.6)(i, t, s, e, F, sl)


def rooster_hackle(i, t, s, e, F, sl):
    c = mix(np.broadcast_to(C(0.62, 0.21, 0.05), t.shape + (3,)), C(0.93, 0.62, 0.21), smooth(0.3, 1.0, t))
    core = np.exp(-((s * 2.6) ** 2)) * smooth(0.95, 0.55, t)
    return mix(c, C(0.10, 0.05, 0.03), core * (0.8 if i < 2 else 0.25)), np.full(t.shape, 0.45)


green_tail = vane(C(0.030, 0.045, 0.045), C(0.030, 0.105, 0.080), shaft=C(0.10, 0.10, 0.09), rough=0.27)


def duck_masks(F):
    z, y = F.P[..., 2], F.P[..., 1]
    wob = noise(F.u.shape, (10, 10), 71) * 0.5 - 0.25
    return z, y, wob


def drake_body(F, rnd, edge):
    st, v, T, sh = F.st, F.v, F.T, F.u.shape
    z, y, wob = duck_masks(F)
    worm = 0.5 + 0.5 * np.sin(F.u * 1024 * 2 * np.pi / 5.2 + 5 * noise(sh, (7, 9), 72) + 9 * noise(sh, (22, 22), 73))
    flank = C(0.70, 0.69, 0.665) * (0.80 + 0.24 * worm)[..., None]
    back = C(0.43, 0.39, 0.35) * (0.84 + 0.22 * worm)[..., None]
    c = mix(flank, back, smooth(0.62, 0.78, v + 0.08 * wob))
    rough = np.full(sh, 0.62)
    rump = smooth(2.6, 2.0, st + wob * 0.5)
    c = mix(c, C(0.050, 0.055, 0.055), rump)
    c = mix(c, C(0.86, 0.85, 0.82), smooth(0.9, 0.45, st + wob * 0.3))
    chest = smooth(5.7, 6.4, st + wob * 0.4 - 0.6 * (v - 0.4))
    c = mix(c, C(0.27, 0.125, 0.075), chest)
    c = mix(c, C(0.40, 0.22, 0.15), chest * edge * 0.6)
    ring = smooth(9.55, 9.75, st + wob * 0.15)
    c = mix(c, C(0.90, 0.89, 0.86), ring)
    head = smooth(10.15, 10.3, st + wob * 0.12)
    g = mix(C(0.025, 0.20, 0.105), C(0.020, 0.125, 0.085), noise(sh, (40, 60), 74))
    c = mix(c, g * (0.75 + 0.5 * F.T)[..., None], head)
    return c, rough * (1 - head) + 0.24 * head - 0.2 * rump * (1 - head)


def hen_duck_body(F, rnd, edge):
    st, v, T, sh = F.st, F.v, F.T, F.u.shape
    z, y, wob = duck_masks(F)
    dark, buff = C(0.225, 0.155, 0.10), C(0.60, 0.455, 0.295)
    # dark centre, buff rim and a buff chevron inside
    inner = smooth(0.10, 0.03, np.abs(E_ring(F) - 0.42)) * 0.75
    c = mix(np.broadcast_to(dark, sh + (3,)), buff, np.clip(smooth(0.26, 0.10, F.E) + inner, 0, 1))
    c = mix(c, C(0.62, 0.50, 0.36), F.fluff * 0.7)
    c = mix(c, c * 0.8, smooth(0.6, 0.9, v) * 0.5)
    head = smooth(8.4, 9.8, st)
    fleck = noise(sh, (3, 7), 75)
    hc = mix(C(0.60, 0.47, 0.32), C(0.30, 0.21, 0.135), smooth(0.38, 0.66, fleck))
    ez, ey = F.tube.spec["eye"]
    cap = smooth(0.80, 0.90, v + 0.06 * wob) * smooth(11, 12, st)
    line = np.exp(-(((y - ey + 0.0015 - 0.05 * (ez - z)) / 0.0042) ** 2)) * smooth(ez + 0.022, ez + 0.012, z) * smooth(ez - 0.042, ez - 0.02, z) * (st > 11)
    hc = mix(hc, C(0.17, 0.115, 0.075), np.clip(cap + line * 0.9, 0, 1))
    return mix(c, hc, head)


def E_ring(F):
    return np.maximum(1 - F.T, 0) * 0.55 + (1 - np.abs(np.clip(F.S, -1, 1))) * 0.45


def speculum(grey):
    """Wing feathers of a mallard: blue panel between a black and a white bar."""

    def f(i, t, s, e, F, sl):
        c = np.broadcast_to(grey, t.shape + (3,)).copy()
        r = np.full(t.shape, 0.55)
        if i < 3:
            blue = smooth(0.66, 0.69, t)
            c = mix(c, mix(np.broadcast_to(C(0.055, 0.115, 0.275), t.shape + (3,)), C(0.10, 0.08, 0.25), smooth(-1, 1, s)), blue)
            r = r * (1 - blue) + 0.26 * blue
            c = mix(c, C(0.03, 0.03, 0.035), smooth(0.86, 0.88, t))
            c = mix(c, C(0.88, 0.87, 0.84), smooth(0.94, 0.955, t))
        else:
            c = mix(c, grey * 0.65, smooth(0.5, 1, t))
        return c, r

    return f


def duck_covert(grey, body):
    def f(i, t, s, e, F, sl):
        if i < 2:  # greater coverts: white, then black at the tip
            c = np.broadcast_to(grey, t.shape + (3,)).copy()
            c = mix(c, C(0.86, 0.85, 0.82), smooth(0.84, 0.86, t))
            return mix(c, C(0.04, 0.04, 0.045), smooth(0.92, 0.94, t)), np.full(t.shape, 0.55)
        return body(i, t, s, e, F, sl)

    return f


def drake_beak(t, s, nz):
    c = C(0.67, 0.62, 0.20) * (0.86 + 0.2 * nz)[..., None]
    return mix(c, C(0.12, 0.11, 0.07), smooth(0.92, 0.95, t) * smooth(0.45, 0.3, np.abs(s)))


def hen_duck_beak(t, s, nz):
    c = C(0.74, 0.42, 0.15) * (0.86 + 0.2 * nz)[..., None]
    return mix(c, C(0.22, 0.15, 0.09), smooth(0.42, 0.66, nz + 0.35 * np.sin(t * 3.1) - 0.25 * np.abs(s)) * 0.85)


buffy = vane(C(0.24, 0.165, 0.11), lace=C(0.60, 0.46, 0.30), shaft=C(0.12, 0.08, 0.05), vermi=0.15)
DUCKY = dict(face=C(0.7, 0.45, 0.2), ear=C(0, 0, 0), bristle=C(0, 0, 0), leg=C(0.86, 0.39, 0.10), iris=C(0.17, 0.085, 0.035))
PLUMAGE = {
    "hen": {
        "brown": dict(
            CHICKEN, body=brown_body,
            flight=vane(C(0.47, 0.245, 0.125), C(0.40, 0.21, 0.11), shaft=C(0.70, 0.48, 0.30), lace=C(0.58, 0.36, 0.21), vermi=0.12),
            covert=vane(C(0.49, 0.255, 0.13), C(0.52, 0.28, 0.145), shaft=C(0.72, 0.50, 0.32), lace=C(0.63, 0.40, 0.24), vermi=0.10),
            tail=vane(C(0.36, 0.18, 0.09), C(0.17, 0.10, 0.07), shaft=C(0.5, 0.32, 0.2), vermi=0.15),
            hackle=vane(C(0.52, 0.27, 0.11), C(0.62, 0.36, 0.17)),
        ),
        "white": dict(
            CHICKEN, body=white_body, shade=0.8, leg=C(0.84, 0.66, 0.30),
            flight=vane(C(0.84, 0.82, 0.765), C(0.80, 0.77, 0.70), shaft=C(0.93, 0.91, 0.86), vermi=0.03),
            covert=vane(C(0.86, 0.84, 0.785), shaft=C(0.93, 0.91, 0.86), vermi=0.03),
            tail=vane(C(0.84, 0.82, 0.76), C(0.77, 0.73, 0.65), shaft=C(0.93, 0.91, 0.86), vermi=0.04),
            hackle=vane(C(0.84, 0.79, 0.67)),
        ),
        "speckled": dict(
            CHICKEN, body=spotted, leg=C(0.66, 0.56, 0.36),
            flight=lambda i, t, s, e, F, sl: vane(C(0.085, 0.085, 0.09), tip=C(0.10, 0.10, 0.105), shaft=C(0.03, 0.03, 0.03), lace=C(0.13, 0.13, 0.13), rough=0.62)(i, t, s, e, F, sl) if i % 3 else spot(i, t, s, e, F, sl),
            covert=lambda i, t, s, e, F, sl: spot(i, t, s, e, F, sl) if i % 2 == 0 else vane(C(0.08, 0.08, 0.085), lace=C(0.13, 0.13, 0.13), rough=0.62)(i, t, s, e, F, sl),
            tail=lambda i, t, s, e, F, sl: spot(i, t, s, e, F, sl) if i == 0 else vane(C(0.06, 0.065, 0.07), rough=0.42)(i, t, s, e, F, sl),
            hackle=vane(C(0.08, 0.08, 0.085), C(0.7, 0.68, 0.63)),
        ),
        "rooster": dict(CHICKEN, body=rooster_body, flight=rooster_flight, covert=rooster_covert, tail=lambda i, *a: green_tail(i, *a), hackle=rooster_hackle, face=C(0.74, 0.085, 0.065)),
    },
    "duck": {
        "drake": dict(
            DUCKY, body=drake_body, flight=speculum(C(0.40, 0.36, 0.32)),
            covert=duck_covert(C(0.44, 0.40, 0.36), vane(C(0.46, 0.42, 0.38), C(0.40, 0.355, 0.31), vermi=0.16)),
            tail=lambda i, *a: (vane(C(0.045, 0.05, 0.05), C(0.03, 0.08, 0.06), rough=0.3) if i == 2 else vane(C(0.84, 0.83, 0.80), shaft=C(0.6, 0.57, 0.5), vermi=0.05))(i, *a),
            hackle=vane(C(0.5, 0.46, 0.42)), beak=drake_beak,
        ),
        "hen": dict(
            DUCKY, body=hen_duck_body, flight=speculum(C(0.34, 0.27, 0.20)), covert=duck_covert(C(0.33, 0.25, 0.18), buffy),
            tail=vane(C(0.55, 0.43, 0.30), lace=C(0.68, 0.56, 0.41), bars=(C(0.25, 0.17, 0.11), 4)), hackle=buffy, beak=hen_duck_beak, leg=C(0.80, 0.40, 0.13),
        ),
    },
}


def spot(i, t, s, e, F, sl):
    c, r = vane(C(0.08, 0.08, 0.085), lace=C(0.13, 0.13, 0.13), rough=0.62)(i, t, s, e, F, sl)
    return mix(c, C(0.84, 0.82, 0.77), smooth(0.86, 0.91, t - 0.05 * np.abs(s) + 0.03)), r


def save(path, a):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    Image.fromarray((np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8)).save(path, quality=90, subsampling=0, optimize=True)


for shape, plum in PLUMAGE.items():
    F = Fields(shape)
    roughs = []
    for name, pal in plum.items():
        col, r = paint(F, name, pal)
        save(f"{OUT}/{shape}/{name}.jpg", col)
        roughs.append(r)
    for r, file in ((roughs[0], "nor"), (roughs[3], "nor_rooster")) if shape == "hen" else ((roughs[0], "nor"),):
        save(f"{OUT}/{shape}/{file}.jpg", np.stack([F.nx * 0.5 + 0.5, F.ny * 0.5 + 0.5, r], -1))
    print(shape, "painted")
