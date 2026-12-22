"""
Arrow of the first-person bow, built from scratch with numpy + PIL.

  python3 tools/weapons/build_arrow.py   -> public/assets/models/weapons/arrow.glb, arrow_mark.webp

Final size in the frame the game uses: tip at the origin, flies towards -Z, nock at z = 0.72, string
along Y, cock feather on -X (away from the bow). A war arrow: thick ash shaft, forged leaf head on a
socket, 15 cm of goose feather glued and bound on with a spiral of thread, painted crest.
Two meshes: `arrow` for near, `arrow_far` for a few metres off. The vertex attribute `_FAR` holds the
plain colour (linear) that replaces the texture with distance, where the small mips of the atlas
would turn to mud, and in its fourth component the part: 0 wood, 0.5 iron, 1 feather.
arrow_mark.webp: what the head does to a surface (wood, plaster, earth), three cells side by side.
"""
import os, sys
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from wlib import *

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
OUT = os.path.join(ROOT, "public", "assets", "models", "weapons")

LEN = 0.72
ZMAX = 0.7245
HEAD = 0.060  # blade tip to the socket's shoulder
F0, F1 = 0.546, 0.698  # feathers
FH = 0.0205  # vane height
W, H = 2048, 512
R_SHAFT, R_IRON, R_F = (0, 96), (96, 160), (160, 512)  # rows of the atlas
BIND = [(0.0905, 0.013), (0.5405, 0.011), (0.7015, 0.009)]  # thread: centre, width
CREST = [  # painted rings: from, to, colour (sRGB)
    (0.444, 0.4465, (0.93, 0.89, 0.78)), (0.4465, 0.5005, (0.70, 0.075, 0.045)), (0.5005, 0.503, (0.93, 0.89, 0.78)),
    (0.508, 0.5115, (0.93, 0.89, 0.78)), (0.5165, 0.5215, (0.70, 0.075, 0.045)), (0.5215, 0.5240, (0.93, 0.89, 0.78)),
]
ASH, RED, IVORY, NOCK = (0.80, 0.62, 0.39), (0.80, 0.07, 0.04), (0.95, 0.925, 0.86), (0.90, 0.83, 0.68)
IRON = (0.50, 0.49, 0.48)
WRAP = 0.0078  # pitch of the thread that spirals through the feathers


def lin(c):
    c = np.asarray(c, float)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def shaft_r(z):
    """Barrelled: thickest a third behind the head, finer at the nock."""
    return np.interp(z, [0.05, 0.09, 0.25, 0.45, 0.70, 0.7245], [0.0043, 0.0047, 0.0050, 0.0048, 0.0042, 0.0042])


def orm(ao, rough, metal):
    return np.stack(np.broadcast_arrays(ao, rough, metal), -1).astype(float)


def vane_top(s):
    """Vane height along its length: long straight rise, rounded shoulder, short hollow cut at the back."""
    s = np.asarray(s, float)
    up = 0.10 + 0.90 * np.clip(s / 0.80, 0, 1) ** 0.85
    return FH * up * (1 - 0.78 * ss(0.84, 1.0, s) ** 1.25)


# ------------------------------------------------------------------------ texture


def tex_shaft():
    h = R_SHAFT[1] - R_SHAFT[0]
    z = (np.arange(W) + 0.5) / W * ZMAX
    th = (np.arange(h) + 0.5) / h * TAU
    x, y = np.cos(th)[:, None] * 0.0048, np.sin(th)[:, None] * 0.0048
    # ash: straight grain, pale, darker porous early wood
    r = np.hypot(x - noise(1, W, 1, 600, 51)[0] * 0.0008, 0.030 + y + noise(1, W, 1, 480, 52)[0] * 0.0007) + noise(h, W, 14, 380, 53) * 0.00013
    f = (r / 0.0021) % 1
    late = ss(0.55, 0.95, f) * (1 - ss(0.96, 1, f))
    fib = noise(h, W, 1.4, 70, 54)
    pore = ss(1.2, 2.4, noise(h, W, 1.0, 22, 50)) * (0.35 + 0.65 * late)
    c = mix((0.895, 0.745, 0.525), (0.700, 0.500, 0.300), late * 0.8) * (1 + 0.045 * fib + 0.04 * noise(h, W, 40, 300, 55))[..., None]
    c *= (1 - 0.35 * pore)[..., None]
    # handled: grime behind the head and where the fingers take it
    c *= (1 - 0.18 * ss(0.8, 2.4, fbm(h, W, 40, 90, 56)))[..., None]
    c *= (1 - 0.30 * np.exp(-((z - 0.10) / 0.035).clip(0) ** 2))[None, :, None]
    hg = 0.018 * fib - 0.03 * late - 0.05 * pore
    rough = 0.50 + 0.06 * late + 0.04 * noise(h, W, 20, 60, 57) + 0.12 * pore
    ao = np.ones((h, W))
    for a, b, rgb in CREST:
        k = ss(a - 0.0002, a + 0.0002, z) * (1 - ss(b - 0.0002, b + 0.0002, z)) * ss(-2.5, -1.7, fbm(h, W, 8, 12, 58) + 0.3 * fib)
        c = mix(c, np.array(rgb) * (1 + 0.04 * noise(h, W, 6, 3, 48))[..., None], k * 0.96)
        rough = rough * (1 - k) + 0.36 * k
        hg = hg * (1 - 0.8 * k) + 0.03 * k
    # spiral of thread between the feathers
    turn = ((z[None] - F0) / WRAP + th[:, None] / TAU) % 1
    inside = (z > F0 + 0.004) & (z < F1 - 0.002)
    d = np.abs(turn - 0.5) * WRAP
    k = np.exp(-((d / 0.00042) ** 4)) * inside
    c = mix(c * (1 - 0.35 * np.exp(-((d / 0.0009) ** 2)) * inside)[..., None], np.array((0.62, 0.13, 0.08)), k)
    hg = hg + 0.16 * k
    rough = rough * (1 - k) + 0.62 * k
    # green-black glue line under the feathers
    for i in range(3):
        a0 = np.pi + i * TAU / 3
        dd = np.abs((th[:, None] - (a0 + ((z[None] - F0) / (F1 - F0) - 0.5) * 0.26) + np.pi) % TAU - np.pi)
        k = np.exp(-((dd / 0.30) ** 2)) * ((z > F0 - 0.002) & (z < F1 + 0.001))
        c *= (1 - 0.40 * k)[..., None]
        ao = ao * (1 - 0.35 * k)
    # nock: pale horn let into the wood
    k = ss(0.7065, 0.7070, z)[None] * np.ones((h, 1))
    horn = mix((0.93, 0.87, 0.73), (0.74, 0.60, 0.40), ss(0.2, 2.4, fbm(h, W, 10, 60, 59)))
    c = mix(c, horn, k)
    rough = rough * (1 - k) + 0.32 * k
    for z0, w in BIND:
        k = (np.abs(z - z0) < w / 2) * 1.0
        ft = ((z[None] + th[:, None] / TAU * 0.00075) / 0.00075) % 1
        rnd = np.sqrt(np.clip(1 - ((ft - 0.5) / 0.52) ** 2, 0, 1))
        base = ((0.44, 0.075, 0.045), (0.74, 0.17, 0.10)) if z0 > 0.2 else ((0.34, 0.25, 0.15), (0.66, 0.53, 0.35))
        tc = mix(*base, 0.45 * rnd + 0.3 + 0.1 * noise(h, W, 8, 8, 60)) * (0.45 + 0.55 * rnd)[..., None]
        c = mix(c, tc, k * np.ones((h, 1)))
        hg = hg * (1 - k) + 0.2 * rnd * k
        rough = rough * (1 - k) + 0.6 * k
        e = np.exp(-(((np.abs(z - z0) - w / 2).clip(0)) / 0.0010) ** 2) * (1 - k)
        ao = ao * (1 - 0.45 * e)
        c = c * (1 - 0.35 * e)[None, :, None]
    return dict(diff=c, nor=normal_map(hg, ZMAX * 1000 / W, 30.0 / h, 0.9), orm=orm(ao, rough, 0), a=np.ones((h, W)))


def tex_iron():
    """Left half the blade (v across, ridge in the middle), right half the socket."""
    h = R_IRON[1] - R_IRON[0]
    v = np.abs((np.arange(h) + 0.5) / h * 2 - 1)[:, None]
    u = ((np.arange(W) + 0.5) / W)[None]
    left = (u < 0.5) * 1.0
    blotch = fbm(h, W, 22, 60, 61)
    dent = ss(0.4, 2.0, noise(h, W, 16, 34, 67))  # hammer marks
    c = mix((0.30, 0.295, 0.29), (0.52, 0.51, 0.50), ss(-1.4, 1.4, blotch))  # forge skin
    ground = ss(0.60, 0.67, v) * left
    lines = noise(h, W, 7, 1.4, 62)
    c = mix(c, np.array((0.74, 0.735, 0.72)), ground * 0.92) * (1 + 0.06 * lines * ground)[..., None]
    c = mix(c, np.array((0.60, 0.595, 0.585)), 0.7 * np.exp(-((v / 0.10) ** 2)) * left)  # rubbed ridge
    # heat colours by the socket, a breath of rust
    c = mix(c, np.array((0.36, 0.30, 0.34)), 0.4 * ss(0.36, 0.5, u) * left)
    rust = ss(1.3, 2.4, fbm(h, W, 14, 24, 63) + 0.35 * (1 - left)) * (1 - 0.8 * ground)
    c = mix(c, mix((0.28, 0.13, 0.065), (0.42, 0.22, 0.11), ss(-1, 1, noise(h, W, 3, 3, 64))), rust * 0.6)
    hg = (0.10 * noise(h, W, 16, 34, 65) - 0.16 * dent) * (1 - ground) + 0.006 * lines + 0.03 * rust * noise(h, W, 2, 2, 66)
    rough = 0.44 + 0.07 * blotch.clip(-1, 1) - 0.14 * ground + 0.3 * rust
    return dict(diff=c, nor=normal_map(hg, 0.07, 0.35, 1.0), orm=orm(1.0, rough, 0.92 * (1 - rust)), a=np.ones((h, W)))


def tex_feather(red, seed):
    """One vane: u = front (0) -> nock (1), v = 0 at the quill, 1 at full height."""
    h, w = 176, 1024
    t = ((np.arange(h) + 0.5) / h)[:, None]
    s = ((np.arange(w) + 0.5) / w)[None]
    q = s * w - t * h * 1.15 - 30 * t**2 * (1 + 0.5 * noise(1, w, 1, 160, seed)[0])  # barbs sweep back
    qi = np.floor(q).astype(int) % w
    n1 = noise(1, w, 1, 2.0, seed + 1)[0]
    n2 = noise(1, w, 1, 11, seed + 2)[0]
    n3 = noise(1, w, 1, 60, seed + 5)[0]
    rg = np.random.default_rng(seed + 3)
    # a few places where the barbs have come apart
    gap = np.zeros(w)
    dep = np.ones(w)
    for x in rg.choice(np.arange(60, w - 90), 5, replace=False):
        b = rg.integers(3, 8)
        gap[x:x + b] = 1
        dep[x - 2:x + b + 2] = rg.uniform(0.35, 0.8)
    prof = vane_top(s) / FH
    edge = prof - 0.012 + 0.012 * n1[qi] + 0.010 * n2[qi]
    a = 1 - ss(-0.008, 0.008, t - edge)
    a = a * (1 - gap[qi] * ss(0.0, 0.08, t - dep[qi] * prof))
    barb = n1[qi]
    shade = 1 + 0.055 * barb + 0.05 * n2[qi] + 0.05 * n3[qi]
    rel = t / prof.clip(0.05)
    if red:
        c = mix((0.86, 0.105, 0.060), (0.68, 0.050, 0.035), ss(-0.4, 1.8, n2[qi] + 0.6 * n3[qi]) * 0.7)
        c = c * (shade - 0.10 * ss(0.7, 1.0, rel))[..., None]
        root = (0.60, 0.10, 0.06)
    else:
        c = mix((0.975, 0.955, 0.905), (0.880, 0.835, 0.745), ss(0.0, 2.0, n2[qi] + 0.8 * n3[qi]) * 0.7)
        c = c * shade[..., None]
        c = mix(c, (0.70, 0.62, 0.50), 0.30 * ss(0.86, 1.0, rel) + 0.25 * ss(1.5, 2.5, fbm(h, w, 40, 50, seed + 7)))  # soiled edge
        root = (0.90, 0.85, 0.74)
    c = mix(c, root, 0.5 * (1 - ss(0.04, 0.22, t)))
    quill = 1 - ss(0.050, 0.075, t)
    c = mix(c, np.array((0.80, 0.72, 0.56)) if not red else np.array((0.55, 0.16, 0.09)), quill * 0.9)
    c *= (1 - 0.30 * np.exp(-((t - 0.085) / 0.03) ** 2))[..., None]
    # the binding parts the barbs at each turn
    z = F0 + s * (F1 - F0)
    tr = np.abs((((z - t * 0.006 - F0) / WRAP) % 1) - 0.5) * WRAP
    slit = np.exp(-((tr / 0.00022) ** 2)) * (1 - ss(0.75, 1.0, rel)) * ((s > 0.03) & (s < 0.985))
    c *= (1 - 0.42 * slit)[..., None]
    a = np.maximum(a, quill * (s > 0.004))
    hg = 0.030 * barb * (1 - quill) + 0.025 * n2[qi] - 0.05 * slit
    return dict(diff=c, nor=normal_map(hg, 0.15, 0.117, 0.8, False), orm=orm(1 - 0.35 * (1 - ss(0.03, 0.18, t)) * np.ones((1, w)), 0.62 + 0.05 * n2[qi], 0), a=a)


def texture():
    f = [tex_feather(True, 70), tex_feather(False, 90), tex_feather(False, 130), tex_feather(True, 170)]
    row = lambda a, b: {k: np.hstack([a[k], b[k]]) for k in a}
    rows = [tex_shaft(), tex_iron(), row(f[0], f[1]), row(f[3], f[2])]
    m = {k: np.vstack([r[k] for r in rows]) for k in rows[0]}
    diff = np.concatenate([m["diff"], m["a"][..., None]], -1)
    return dict(name="arrow", diff=np.clip(diff, 0, 1), nor=m["nor"], orm=np.clip(m["orm"], 0, 1), double=True)


CELL = [(0, 160), (0.5, 160), (0.5, 336)]  # where vane 0, 1, 2 lies: u, row


# ----------------------------------------------------------------------- geometry


class Arrow(Geo):
    def __init__(self):
        super().__init__()
        self.far = []

    def paint(self, col, part):
        """Far colour of everything added since the last call: one colour, or one per vertex."""
        n = self.k - sum(len(f) for f in self.far)
        c = np.broadcast_to(lin(col), (n, 3))
        self.far.append(np.concatenate([c, np.full((n, 1), part)], 1))

    def done(self):
        self.extra = {"_FAR": np.vstack(self.far)}


def shaft_far(z):
    c = np.tile(np.array(ASH), (len(z), 1))
    c[z > 0.706] = NOCK
    for z0, w in BIND:
        k = np.abs(z - z0) <= w / 2 + 1e-6
        c[k] = (0.55, 0.42, 0.27) if z0 < 0.2 else (0.66, 0.13, 0.08)
    return c


def lathe(g, z, r, seg, rect_rows, col, part, uv_z=True):
    z, r = np.asarray(z, float), np.asarray(r, float)
    th = np.linspace(0, TAU, seg + 1)
    P = np.stack([np.outer(np.cos(th), r), np.outer(np.sin(th), r), np.repeat(z[None], seg + 1, 0)], -1)
    vv, uu = np.meshgrid(th / TAU, z / ZMAX if uv_z else np.linspace(0.52, 0.98, len(z)), indexing="ij")
    a, b = rect_rows
    g.grid(P, closed_v=True, flip=True, uv=np.stack([uu, (a + 1 + vv * (b - a - 2)) / H], -1))
    c = np.tile(np.asarray(col, float).reshape(-1, 3) if np.ndim(col) > 1 else np.tile(col, (len(z), 1)), (seg + 1, 1))
    g.paint(c, part)
    return th


def rings():
    """Shaft stations with a hard edge at every painted ring, and the colour of each."""
    st = [(0.052, ASH), (0.075, ASH)]
    for z0, w in BIND:
        t = (0.55, 0.42, 0.27) if z0 < 0.2 else (0.66, 0.13, 0.08)
        st += [(z0 - w / 2, ASH), (z0 - w / 2 + 0.0004, t), (z0 + w / 2 - 0.0004, t), (z0 + w / 2, ASH)]
    for a, b, c in CREST:
        st += [(a, c), (b, c)]
    st += [(0.25, ASH), (0.40, ASH), (0.4435, ASH), (0.5245, ASH), (0.505, ASH), (0.5140, ASH), (0.62, ASH)]
    st.sort(key=lambda q: q[0])
    return np.array([q[0] for q in st]), np.array([q[1] for q in st])


def blade(z, w, t, g, far):
    v0, v1 = (R_IRON[0] + 1) / H, (R_IRON[1] - 1) / H
    k = np.array([0, 1.0]) if far else np.array([0, 0.64, 1.0])
    h = np.array([1.0, 0.0]) if far else np.array([1.0, 0.42, 0.0])
    for sy in (1, -1):
        for sx in (1, -1):
            n = len(k)
            P = np.stack([sx * np.outer(k, w), sy * np.outer(h, t), np.repeat(z[None], n, 0)], -1)
            vm = (v0 + v1) / 2
            vv, uu = np.meshgrid(vm + sx * k * (v1 - v0) / 2, 0.01 + z / z[-1] * 0.47, indexing="ij")
            for a in range(n - 1):  # ridge facet and edge bevel, creased between
                g.grid(P[a:a + 2], uv=np.stack([uu, vv], -1)[a:a + 2], flip=sx * sy > 0)
                g.paint(IRON if a == 0 else (0.66, 0.655, 0.65), 0.5)


def vanes(g, s, far):
    top = vane_top(s)
    for i in range(3):
        a0 = np.pi + i * TAU / 3  # cock feather away from the bow (-X)
        col = RED if i == 0 else IVORY
        rows = []
        lev = (0, 1.0) if far else (0, 0.35, 0.7, 1.0)
        an0 = a0 + (s - 0.5) * 0.26  # set on a slight spiral: it spins the arrow
        z = F0 + s * (F1 - F0)
        base = shaft_r(z) - 0.0003
        for k in lev:
            an = an0 + 0.16 * k * k * (1 if i != 1 else -1) * (0.6 + 0.4 * s)
            rr = base + top * k
            rows.append(np.stack([np.cos(an) * rr, np.sin(an) * rr, z], -1))
        P = np.stack(rows)
        u0, r0 = CELL[i]
        uu = np.repeat((u0 + 0.002 + s * 0.496)[None], len(lev), 0)
        vv = (r0 + 2 + 172 * np.stack([top * k for k in lev]) / FH) / H
        g.grid(P, uv=np.stack([uu, vv], -1))
        g.paint(col, 1.0)
        if far:
            continue
        side = np.stack([-np.sin(an0), np.cos(an0), 0 * s], -1) * 0.0008
        out = np.stack([np.cos(an0), np.sin(an0), 0 * s], -1)
        zc = np.stack([0 * s, 0 * s, z], -1)
        b = (base + 0.0003)[:, None]
        Q = np.stack([zc + out * (b - 0.0003) - side, zc + out * (b + 0.0011), zc + out * (b - 0.0003) + side])
        uq = np.repeat((u0 + 0.01 + s * 0.48)[None], 3, 0)
        vq = np.repeat(((r0 + np.array([3, 6, 9])) / H)[:, None], len(s), 1)
        g.grid(Q, uv=np.stack([uq, vq], -1), flip=True)
        g.paint(col, 0.0)


BLADE_Z = np.array([0.0, 0.004, 0.011, 0.020, 0.030, 0.037, 0.043, 0.047, 0.050])
BLADE_W = np.array([0.0002, 0.0026, 0.0057, 0.0089, 0.0112, 0.0114, 0.0094, 0.0062, 0.0036])
BLADE_T = np.array([0.0002, 0.0010, 0.0016, 0.0021, 0.0026, 0.0030, 0.0033, 0.0034, 0.0034])


def build():
    g = Arrow()
    z, c = rings()
    r = shaft_r(z)
    for z0, w in BIND:
        r = r + 0.0005 * (np.abs(z - z0) < w / 2 - 0.0002)
    z, r, c = np.r_[z, 0.7070, 0.7074, 0.7130], np.r_[r, 0.0042, 0.0045, 0.0047], np.vstack([c, ASH, NOCK, NOCK])
    th = lathe(g, z, r, 12, R_SHAFT, c, 0.0)
    # nock: two horn prongs either side of the string groove (string runs along Y)
    for sg in (1, -1):
        an = np.linspace(-1.19, 1.19, 7)
        rows = []
        for zz, rr in ((0.7128, 0.0047), (0.7190, 0.0046), (0.7230, 0.0038), (0.7245, 0.0026)):
            rows.append(np.stack([sg * np.maximum(np.cos(an) * rr, 0.0016), np.sin(an) * rr, np.full(7, zz)], -1))
        P = np.stack(rows, 1)
        vv, uu = np.meshgrid(np.linspace(4, R_SHAFT[1] - 4, 7) / H, P[0, :, 2] / ZMAX - 0.003, indexing="ij")
        g.grid(P, uv=np.stack([uu, vv], -1), flip=sg > 0)
        ins = np.stack([P[0], P[-1]])  # inner face of the groove
        ins[..., 0] = sg * 0.0016
        g.grid(ins, uv=np.stack([uu[[0, 1]], vv[[0, 1]]], -1), flip=sg < 0)
    g.fan(np.stack([np.cos(th[:-1]) * 0.0047, np.sin(th[:-1]) * 0.0047, np.full(12, 0.7130)], -1), np.array([0, 0, 0.7130]), (0.988, 0.02), (0, 0, 1))
    g.paint(NOCK, 0.0)
    lathe(g, [0.0385, 0.046, 0.058, 0.072, 0.0800, 0.0816, 0.0820, 0.0821], [0.0014, 0.0030, 0.0044, 0.0055, 0.0059, 0.0059, 0.0056, 0.0044], 12, R_IRON, IRON, 0.5, uv_z=False)
    blade(BLADE_Z, BLADE_W, BLADE_T, g, False)
    vanes(g, np.array([0, 0.04, 0.14, 0.28, 0.44, 0.60, 0.74, 0.82, 0.88, 0.94, 1.0]), False)
    g.done()

    f = Arrow()
    lathe(f, [0.045, 0.444, 0.444, 0.502, 0.502, 0.512, 0.512, 0.546, 0.546, 0.690, 0.690, 0.724],
          shaft_r(np.array([0.09, 0.444, 0.444, 0.502, 0.502, 0.512, 0.512, 0.546, 0.546, 0.69, 0.69, 0.70])), 6, R_SHAFT,
          np.array([ASH, ASH, RED, RED, IVORY, IVORY, RED, RED, ASH, ASH, RED, RED]), 0.0)
    q = [0, 3, 5, 8]
    blade(BLADE_Z[q], BLADE_W[q], BLADE_T[q], f, True)
    vanes(f, np.array([0, 0.4, 0.80, 0.92, 1.0]), True)
    f.done()
    write_glb(os.path.join(OUT, "arrow.glb"), [("arrow", g, texture()), ("arrow_far", f, None)], webp=True)


# -------------------------------------------------------------------------- marks


def marks():
    """256 px cells, 12 cm wide: RGBA, colour over the surface. +Y of a cell is the grain (vertical)."""
    n = 256
    yy, xx = np.mgrid[0:n, 0:n]
    x, y = (xx + 0.5) / n * 2 - 1, (yy + 0.5) / n * 2 - 1
    r = np.hypot(x, y)
    th = np.arctan2(y, x)
    fade = 1 - ss(0.80, 0.97, r)
    ang = lambda sc, seed: noise(1, 720, 1, sc, seed)[0][((th / TAU + 0.5) * 720).astype(int) % 720]
    hole = lambda rad, soft: 1 - ss(rad - soft, rad + soft, r * (1 + 0.10 * ang(40, 4)))
    out = []
    # wood: raised pale splinters along the grain, a split running up and down
    g = noise(n, n, 90, 2.2, 7)
    split = np.exp(-((x + 0.03 * noise(n, 1, 60, 1, 8)) / (0.030 * (1 - np.abs(y)).clip(0.05) ** 0.8)) ** 2) * ss(0.92, 0.25, np.abs(y + 0.08))
    torn = ss(0.0, 0.35, 0.40 * (1 + 0.35 * g) - np.hypot(x * 2.1, y * 0.78)) * ss(-0.5, 0.5, g + 0.4)
    c = mix((0.80, 0.62, 0.40), (0.93, 0.79, 0.57), ss(-1, 1, g))
    a = torn * 0.95
    c = mix(c, (0.045, 0.028, 0.018), np.clip(split * 0.95 + hole(0.135, 0.035), 0, 1))
    a = np.maximum(a, np.clip(split * 0.9 + hole(0.17, 0.05), 0, 1))
    sh = np.exp(-(r / 0.42) ** 2) * 0.45 * (1 - a)
    out.append((mix(c, (0.03, 0.02, 0.015), sh / (sh + a + 1e-4)), a + sh))
    # plaster: a shallow crater of fresh white under the limewash, cracks running out
    rim = 0.34 + 0.055 * ang(50, 11) + 0.03 * ang(14, 12)
    chip = 1 - ss(-0.02, 0.02, r - rim)
    crack = np.zeros((n, n))
    rg = np.random.default_rng(5)
    for k in range(6):
        t0, L = k / 6 * TAU + rg.normal(0, 0.28), rg.uniform(0.55, 0.95)
        w = 0.05 * np.sin(r * 11 + k * 2) + 0.03 * np.sin(r * 27 + k)
        d = np.abs((th - t0 - w / r.clip(0.1) + np.pi) % TAU - np.pi) * r
        crack = np.maximum(crack, np.exp(-((d / (0.017 * (1.15 - r / L).clip(0.05))) ** 2)) * (r < L) * (r > 0.2))
    m = fbm(n, n, 30, 30, 13)
    c = mix((0.80, 0.755, 0.675), (0.95, 0.925, 0.87), ss(-1.2, 1.2, m))
    lit = np.exp(-(((r - rim) / 0.05) ** 2))
    c = c * (1 - 0.42 * lit * ss(-0.2, 0.9, -y / r.clip(0.05)))[..., None]  # upper lip in shade
    a = chip * 0.95
    c = mix(c, (0.10, 0.075, 0.055), np.clip(crack * 0.95 + hole(0.15, 0.03), 0, 1))
    a = np.maximum(a, np.clip(crack * 0.85 + hole(0.17, 0.04), 0, 1))
    sh = np.exp(-(r / 0.40) ** 2) * 0.35 * (1 - a)
    out.append((mix(c, (0.05, 0.04, 0.03), sh / (sh + a + 1e-4)), a + sh))
    # earth: crumbs thrown up round a dark slot
    m = fbm(n, n, 22, 22, 17)
    ringy = np.exp(-(((r - 0.40 - 0.07 * ang(40, 18)) / 0.22) ** 2))
    cr = ss(-0.1, 0.5, m + 1.4 * ringy - 0.9)
    c = mix((0.24, 0.165, 0.10), (0.47, 0.35, 0.225), ss(-0.8, 1.6, m))
    a = cr * 0.92
    k = np.clip(hole(0.20, 0.07), 0, 1)
    c = mix(c, (0.035, 0.025, 0.018), k)
    a = np.maximum(a, k)
    sh = np.exp(-(r / 0.5) ** 2) * 0.5 * (1 - a)
    out.append((mix(c, (0.03, 0.022, 0.015), sh / (sh + a + 1e-4)), a + sh))
    im = np.hstack([np.concatenate([np.clip(c, 0, 1), (np.clip(a, 0, 1) * fade)[..., None]], -1) for c, a in out])
    Image.fromarray(u8(im)).save(os.path.join(OUT, "arrow_mark.webp"), quality=90, exact=True)


if __name__ == "__main__":
    build()
    marks()
