"""
Bow, arrow and knife for the first-person view, built from scratch with numpy + PIL.

  python3 tools/weapons/build_weapons.py [bow] [arrow] [knife]   -> public/assets/models/weapons/*.glb

Every model is authored at its final size in the frame the game uses (metres, glTF axes):
  bow    grip centre at the origin, limbs along Y, archer on +Z, arrow pass on -X
  arrow  tip at the origin, flies towards -Z, nock at z = 0.62
  knife  blade towards -Z, cutting edge towards -Y, handle centre at z = 0.075
Wood is a solid texture: growth rings are evaluated at the 3D position of each texel, so the
grain follows the tapering surfaces the way it does on carved wood.
"""
import os, sys
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from wlib import *

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
OUT = os.path.join(ROOT, "public", "assets", "models", "weapons")


def orm(ao, rough, metal):
    return np.stack(np.broadcast_arrays(ao, rough, metal), -1).astype(float)


def tube(g, path, rad, seg, rect, closed=False):
    """Round tube along path (M,3); u of the texture runs around, v along."""
    path = np.asarray(path, float)
    M = len(path)
    if closed:
        T = np.roll(path, -1, 0) - np.roll(path, 1, 0)
        T[0] = T[-1] = path[1] - path[-2]
    else:
        T = np.gradient(path, axis=0)
    T /= np.linalg.norm(T, axis=1)[:, None]
    a = np.cross(T[0], [0.3, 0.2, 1.0])
    rings = []
    rad = np.broadcast_to(rad, M)
    for k in range(M):
        a = a - T[k] * (a @ T[k])
        a /= np.linalg.norm(a)
        b = np.cross(T[k], a)
        th = np.linspace(0, TAU, seg + 1)[:, None]
        rings.append(path[k] + rad[k] * (np.cos(th) * a + np.sin(th) * b))
    P = np.stack(rings)  # (M, seg+1)
    c = P.mean(1, keepdims=True)
    # rows run along the tube, columns around: d/dcol x d/drow points inwards
    g.grid(P, rect, flip=True)


# ---------------------------------------------------------------------------- bow

HALF = 0.45
TIP_Y, TIP_Z = 0.4432, 0.1031  # where the game ties the string


def bow_centre(y):
    a = np.abs(y) / HALF
    u = np.clip((a - 0.1) / 0.9, 0, None)
    return 0.094 * (1.5 * u**1.8 - 0.5 * u**8)


def bow_hw(a):  # half width
    return np.interp(a, [0, 0.13, 0.18, 0.27, 0.36, 0.6, 0.82, 0.95, 1.0],
                     [0.0096, 0.0096, 0.0106, 0.0124, 0.0126, 0.0109, 0.0080, 0.0058, 0.0050])


def bow_ht(a):  # half thickness
    return np.interp(a, [0, 0.12, 0.17, 0.26, 0.45, 0.75, 0.95, 1.0],
                     [0.0128, 0.0124, 0.0112, 0.0086, 0.0074, 0.0060, 0.0050, 0.0046])


KNOTS = [  # y, angle (pi = belly), radius
    (0.158, 2.75, 0.0026), (0.262, 3.75, 0.0019), (0.337, 2.35, 0.0015), (0.112, 4.35, 0.0016),
    (-0.128, 3.5, 0.0024), (-0.232, 2.5, 0.0020), (-0.318, 3.9, 0.0016), (0.206, 1.75, 0.0014),
]


def bow_surface(y, ph):
    """(V,U,3) limb surface for angles ph (rows) and heights y (columns); also local coords a (x), b (belly)."""
    a = np.abs(y) / HALF
    k = np.interp(np.linspace(-1, 1, 401), np.linspace(-1, 1, 401), noise(1, 401, 1, 60, 5)[0])
    wob = np.interp(y / HALF, np.linspace(-1, 1, 401), k) * 0.0011 * ss(0.13, 0.3, a) * (1 - ss(0.8, 0.97, a))
    hw, ht = bow_hw(a), bow_ht(a)
    s, c = np.sin(ph)[:, None], np.cos(ph)[:, None]
    # D section: gently crowned back (-Z), deep round belly (+Z)
    x = hw * np.sign(s) * np.abs(s) ** 0.86
    b = np.where(c > 0, -0.72 * ht * np.abs(c) ** 0.72, 1.18 * ht * np.abs(c) ** 1.05)
    for ky, kp, kr in KNOTS:
        d2 = ((y - ky) / (kr * 2.6)) ** 2 + (((ph[:, None] - kp) * 0.009) / (kr * 1.8)) ** 2
        f = 1 + 0.055 * np.exp(-d2)
        x, b = x * f, b * f
    z0 = bow_centre(y)
    T = np.gradient(z0, y)
    ny = -T / np.sqrt(1 + T * T)
    nz = 1 / np.sqrt(1 + T * T)
    P = np.stack([x + wob, y + b * ny, z0 + b * nz], -1)
    return P, x, b


def bow_wood():
    H, W = 256, 4096
    ph = (np.arange(H) + 0.5) / H * TAU
    y = ((np.arange(W) + 0.5) / W * 2 - 1) * HALF
    _, x, b = bow_surface(y, ph)
    a = np.abs(y) / HALF
    # growth rings around a pith on the belly side
    wx = noise(1, W, 1, 900, 11)[0] * 0.0022
    wz = noise(1, W, 1, 700, 12)[0] * 0.0013
    r = np.hypot(x - wx, 0.034 - b + wz) + noise(H, W, 26, 500, 13) * 0.00022
    core = np.zeros((H, W))
    halo = core.copy()
    for ky, kp, kr in KNOTS:
        dy, dp = (y[None] - ky) * 1000, (ph[:, None] - kp) * 9.0
        d = np.hypot(dy / 1.7, dp) / (kr * 1000) * (1 + 0.1 * noise(H, W, 20, 20, 14))
        r = r - 0.0016 * np.exp(-(d / 1.7) ** 2)
        core = np.maximum(core, 1 - ss(0.5, 0.75, d))
        halo = np.maximum(halo, np.exp(-(d / 1.25) ** 2))
    per = 0.00125 * (1 + 0.12 * noise(1, W, 1, 3000, 15)[0])
    f = (r / per) % 1
    late = ss(0.45, 0.93, f) * (1 - ss(0.95, 1.0, f))
    ringv = np.random.default_rng(3).random(200)[np.floor(r / per).astype(int) % 200]
    fibre = noise(H, W, 1.6, 90, 16) * 0.6 + noise(H, W, 3.0, 260, 17) * 0.6
    broad = noise(H, W, 40, 700, 18)
    heart = mix((0.545, 0.335, 0.175), (0.315, 0.170, 0.082), late * 0.85)
    heart = heart * (0.9 + 0.2 * ringv)[..., None]
    sap = mix((0.74, 0.58, 0.37), (0.56, 0.40, 0.235), late * 0.7)
    edge = 0.0352 + noise(H, W, 30, 420, 19) * 0.0006
    sw = ss(-0.0007, 0.0007, r - edge)
    col = mix(heart, sap, sw)
    col *= (1 + 0.085 * fibre + 0.05 * broad)[..., None]
    # medullary flecks and pores
    pore = noise(H, W, 1.0, 26, 20)
    col *= (1 - 0.26 * ss(1.5, 2.6, pore))[..., None]
    # knots
    col = mix(col, (0.27, 0.135, 0.066), halo * 0.55)
    col = mix(col, (0.15, 0.075, 0.04), core * 0.85)
    # hairline checks along the grain
    chk = noise(H, W, 1.1, 150, 21) * (noise(H, W, 40, 300, 22) > 0.7)
    chk = ss(2.1, 2.7, chk)
    col = mix(col, (0.12, 0.07, 0.04), chk * 0.8)
    # oil, hand grime near the grip, dirt under the bindings, rubbed edges
    grime = np.exp(-((np.abs(y) - 0.05) / 0.045).clip(0) ** 2) * (0.75 + 0.2 * broad)
    col *= (1 - 0.38 * np.clip(grime, 0, 1))[..., None]
    stain = ss(0.4, 2.2, fbm(H, W, 60, 160, 23))
    col *= (1 - 0.22 * stain)[..., None]
    for by, bw in BANDS:
        d = np.abs(y - by) - bw / 2
        col *= (1 - 0.5 * np.exp(-(d.clip(0) / 0.0016) ** 2))[..., None]
    rub = ss(0.55, 1.0, np.abs(np.sin(ph))[:, None]) * ss(-0.3, 1.4, noise(H, W, 14, 120, 24))
    col = mix(col, col * 1.22 + 0.02, rub * 0.7)
    # arrow pass: inlaid bone plate on the left, worn by shafts
    pl = np.maximum(np.abs(y - 0.0675) / 0.0095, np.abs((ph[:, None] - 1.5 * np.pi) / 0.62))
    pl = (np.abs(y - 0.0675) / 0.0100) ** 4 + np.abs((ph[:, None] - 1.5 * np.pi) / 0.70) ** 4
    plate = 1 - ss(0.92, 1.0, pl)
    rim = np.exp(-((pl - 1.0) / 0.14) ** 2)
    bone = mix((0.72, 0.62, 0.46), (0.52, 0.40, 0.26), ss(-0.5, 1.8, noise(H, W, 5, 60, 25)))
    wearl = np.exp(-(((y - 0.0605) / 0.0022) ** 2)) * np.exp(-(((ph[:, None] - 1.5 * np.pi) / 0.5) ** 2))
    bone = bone * (1 - 0.35 * wearl[..., None])
    col = mix(col, bone, plate)
    col *= (1 - 0.7 * rim)[..., None]
    # scratches and dents
    rg = np.random.default_rng(9)
    scr = np.zeros((H, W))
    for _ in range(150):
        L = rg.integers(14, 90)
        x0, y0, sl = rg.integers(0, W), rg.integers(0, H), rg.normal(0, 0.45)
        t = np.arange(L)
        scr[(y0 + (t * sl).astype(int)) % H, (x0 + t) % W] = np.sin(t / L * np.pi) * rg.random()
    dent = ss(2.3, 3.4, noise(H, W, 12, 18, 26))
    col = mix(col, col * 1.25 + 0.03, scr * 0.5)
    col *= (1 - 0.25 * dent)[..., None]
    hgt = (0.035 * fibre * 0.5 - 0.05 * late * 0.6 - 0.12 * chk - 0.16 * dent + 0.05 * core - 0.07 * halo * (1 - core)
           - 0.05 * scr - 0.10 * rim + 0.05 * plate - 0.05 * ss(1.5, 2.6, pore) + 0.10 * noise(H, W, 70, 150, 27) * 0.6)
    hgt = hgt * (1 - plate * 0.8) + plate * 0.03
    rough = 0.47 + 0.06 * late + 0.05 * noise(H, W, 30, 200, 28) + 0.18 * chk + 0.10 * grime - 0.07 * rub + 0.1 * stain
    rough = np.where(plate > 0.5, 0.42 + 0.1 * wearl, rough)
    ao = 1 - 0.5 * chk - 0.35 * rim - 0.3 * dent
    for by, bw in BANDS:
        d = np.abs(y - by) - bw / 2
        ao = ao * (1 - 0.45 * np.exp(-(d.clip(0) / 0.0014) ** 2))
    return dict(name="bow_wood", diff=np.clip(col, 0, 1), nor=normal_map(hgt, 0.23, 0.24, 1.0, True), orm=orm(ao, np.clip(rough, 0.25, 1), 0))


GRIP = (-0.066, 0.0445)
BANDS = [  # centre y, width: thread bindings round the wood
    (-0.0675, 0.0060), (0.0472, 0.0072), (0.4175, 0.0130), (-0.4175, 0.0130), (0.2920, 0.0170), (-0.1020, 0.0),
]
BANDS = [b for b in BANDS if b[1] > 0]


def leather_fields(y, ph):
    pitch = 0.0142
    h = y / pitch + ph / TAU
    f = h % 1
    return f, h


def grip_rad(y):
    t = (y - GRIP[0]) / (GRIP[1] - GRIP[0])
    bulge = np.sin(np.clip(t, 0, 1) * np.pi) ** 0.7
    rx = 0.0131 + 0.0017 * bulge
    rz = 0.0142 + 0.0016 * bulge
    return rx, rz


def bow_bits():
    """1024 x 1024 atlas: leather rows 0-511 (u around, v along), thread 512-767, horn 768-1023."""
    W = 1024
    H = 512
    th = (np.arange(W) + 0.5) / W * TAU
    y = GRIP[0] + (np.arange(H) + 0.5) / H * (GRIP[1] - GRIP[0])
    f, h = leather_fields(y[:, None] + noise(H, W, 60, 160, 30) * 0.0004, th[None])
    # strip profile: rises under the next turn, thick cut edge at f = 0
    lap = ss(0.0, 0.05, f)
    prof = 0.55 * (1 - f) * lap + 0.16 * np.sin(np.pi * f) ** 0.5
    cd, ce = cells(H, W, 5200, 31)
    grain = ss(0.02, 0.3, ce)
    wr = fbm(H, W, 30, 60, 32)
    crease = ss(1.3, 2.4, noise(H, W, 30, 5, 33)) * 0.6 + ss(1.6, 2.6, noise(H, W, 6, 40, 34)) * 0.5
    # running stitch along the edge of the strip
    arc = (th[None] * 14.5 + y[:, None] * 0) % 3.6 / 3.6
    fc = (f - 0.17) * 14.2 + (arc - 0.5) * 0.35
    st = np.exp(-(((arc - 0.5) / 0.30) ** 4) - (fc / 0.36) ** 2)
    hole = np.exp(-(((np.abs(arc - 0.5) - 0.40) / 0.075) ** 2) - (fc / 0.32) ** 2)
    trench = np.exp(-((fc / 0.75) ** 2))
    twist = 0.5 + 0.5 * np.sin(arc * 3.6 * 9 + fc * 5)
    hgt = prof + 0.045 * grain * (1 - st) + 0.05 * wr - 0.16 * crease - 0.10 * trench + 0.24 * st * (0.75 + 0.25 * twist) - 0.35 * hole
    worn = np.clip(0.55 * ss(0.02, 0.2, f) * (1 - ss(0.25, 0.75, f)) + 0.35 * wr, 0, 1)
    col = mix((0.225, 0.118, 0.066), (0.40, 0.235, 0.135), worn * 0.75)
    col = mix(col, (0.115, 0.06, 0.036), (1 - grain) * 0.45)
    col *= (1 + 0.10 * fbm(H, W, 90, 140, 35))[..., None]
    seam = np.exp(-(((f + 0.5) % 1 - 0.5) / 0.035) ** 2)
    col *= (1 - 0.72 * seam)[..., None]
    col *= (1 - 0.35 * crease)[..., None]
    thread = mix((0.42, 0.33, 0.21), (0.60, 0.49, 0.32), twist)
    col = mix(col, thread, st * 0.95)
    col *= (1 - 0.75 * hole)[..., None]
    rough = 0.70 - 0.20 * worn + 0.14 * crease + 0.08 * (1 - grain) + 0.2 * st
    ao = 1 - 0.6 * seam - 0.6 * hole - 0.25 * trench * (1 - st) - 0.2 * crease
    ends = ss(0, 14, np.minimum(np.arange(H), H - 1 - np.arange(H)))[:, None]
    ao = ao * (0.5 + 0.5 * ends)
    L = dict(diff=col, nor=normal_map(hgt, 91 / W, 110.5 / H, 1.0, False), orm=orm(ao, rough, 0))
    # waxed linen thread: 20 turns over 256 rows, each turn slightly slanted
    Hh = 256
    r_, c_ = np.mgrid[0:Hh, 0:W]
    tp = 12.8
    t = (r_ + c_ / W * tp + noise(Hh, W, 30, 200, 40) * 0.7) / tp
    ft = t % 1
    turn = np.random.default_rng(6).random(40)[np.floor(t).astype(int) % 40]
    rnd = np.sqrt(np.clip(1 - ((ft - 0.5) / 0.52) ** 2, 0, 1))
    tw = 0.5 + 0.5 * np.sin((c_ / 8.0 + ft * 1.1) * TAU)
    hg = 0.36 * rnd + 0.05 * tw * rnd + 0.02 * noise(Hh, W, 2, 6, 41)
    tc = mix((0.33, 0.235, 0.135), (0.54, 0.41, 0.25), 0.35 * tw + 0.5 * turn + 0.15 * rnd)
    tc *= (0.30 + 0.70 * rnd)[..., None]
    tc *= (1 - 0.3 * ss(0.3, 2.0, fbm(Hh, W, 50, 120, 42)))[..., None]
    Tm = dict(diff=tc, nor=normal_map(hg, 0.07, 0.055, 0.85), orm=orm(0.35 + 0.65 * rnd, 0.62 + 0.12 * tw, 0))
    # horn: near black, honey streaks towards the tip (v = 1)
    v = (np.arange(Hh) + 0.5)[:, None] / Hh
    sk = fbm(Hh, W, 150, 22, 43)
    hc = mix((0.075, 0.055, 0.045), (0.27, 0.17, 0.09), ss(0.4, 2.4, sk + 1.1 * ss(0.6, 1.0, v)))
    hc *= (1 + 0.08 * noise(Hh, W, 60, 3, 44))[..., None]
    scr = ss(1.7, 2.6, noise(Hh, W, 2, 40, 45)) + ss(1.9, 2.8, noise(Hh, W, 30, 1.5, 46))
    hc = mix(hc, (0.40, 0.33, 0.26), np.clip(scr, 0, 1) * 0.35)
    Hm = dict(diff=hc, nor=normal_map(-0.02 * scr + 0.012 * noise(Hh, W, 60, 4, 47), 0.05, 0.09, 1.0),
              orm=orm(1.0, 0.36 + 0.25 * np.clip(scr, 0, 1) + 0.04 * sk, 0))
    m = {k: np.vstack([L[k], Tm[k], Hm[k]]) for k in ("diff", "nor", "orm")}
    return dict(name="bow_bits", **{k: np.clip(x, 0, 1) for k, x in m.items()})


THREAD, HORN = (0.502, 0.748), (0.755, 0.995)


def build_bow():
    limbs, bits = Geo(), Geo()
    # denser rings at the riser, the knots and the recurves
    U, V = 112, 20
    y = np.linspace(-1, 1, U)
    y = (y - 0.06 * np.sin(y * np.pi * 2)) * 0.4465
    ph = np.linspace(0, TAU, V + 1)
    P, _, _ = bow_surface(y, ph)
    uu, vv = np.meshgrid((y / HALF + 1) / 2, ph / TAU)
    limbs.grid(P, closed_v=True, uv=np.stack([uu, vv], -1))

    # leather grip; angle 0 at the back like the limbs
    yg = np.linspace(GRIP[0], GRIP[1], 46)
    pg = np.linspace(0, TAU, 27)
    rx, rz = grip_rad(yg)
    base = np.stack([rx[:, None] * np.sin(pg), np.repeat(yg[:, None], 27, 1), -rz[:, None] * np.cos(pg) + 0.0008], -1)
    f, _ = leather_fields(yg[:, None], pg[None])
    k = 1 + 0.030 * (1 - f) * ss(0, 0.12, f)
    disp = base * np.stack([k, np.ones_like(k), k], -1)
    bits.grid(disp, (0, 0.004, 1, 0.496), smooth=base, flip=True)

    # thread bindings
    for by, bw in BANDS:
        s = np.array([0, 0.04, 0.16, 0.5, 0.84, 0.96, 1.0])
        lift_ = np.array([-0.0004, 0.0003, 0.0007, 0.0008, 0.0007, 0.0003, -0.0004])
        yb = by + (s - 0.5) * bw
        Pb, xb, bb = bow_surface(yb, np.linspace(0, TAU, 25))
        c = np.stack([np.zeros_like(yb), yb, bow_centre(yb)], -1)
        d = Pb - c
        if abs(by) < 0.08:  # over the ends of the grip leather
            rx, rz = grip_rad(np.full(7, np.clip(by, *GRIP)))
            pp = np.linspace(0, TAU, 25)[:, None]
            tgt = np.stack([rx * np.sin(pp), 0 * pp + 0 * rx, -rz * np.cos(pp) + 0.0008], -1)
            w = ss(-0.0062, 0.0, (yb - GRIP[1]) * -1 if by > 0 else yb - GRIP[0])[None, :, None] * 0.9
            d = d * (1 - w) + tgt * w
        ln = np.linalg.norm(d, axis=-1, keepdims=True)
        Pb = c + d * (1 + lift_[None, :, None] / ln)
        turns = bw / 0.00072 / 20 * (THREAD[1] - THREAD[0])
        v0 = THREAD[0]
        vspan = min(turns, THREAD[1] - THREAD[0])
        vv, uu = np.meshgrid(v0 + s * vspan, np.linspace(0, 1, 25))
        bits.grid(Pb, closed_v=True, uv=np.stack([uu, vv], -1))

    for sg in (1, -1):
        # horn nock
        yy = np.array([0.4235, 0.4245, 0.4275, 0.4330, 0.4385, 0.4410, 0.4432, 0.4455, 0.4478, 0.4496, 0.4506, 0.4510])
        r = np.array([0.0052, 0.0066, 0.0070, 0.0069, 0.0065, 0.0060, 0.0049, 0.0054, 0.0050, 0.0036, 0.0020, 0.00001])
        z = bow_centre(yy) - np.array([0] * 7 + [0.0003, 0.0008, 0.0013, 0.0017, 0.0019])
        pn = np.linspace(0, TAU, 15)
        N = np.stack([np.outer(r, np.sin(pn)) * 0.92, np.repeat(yy[:, None] * sg, 15, 1), z[:, None] - np.outer(r, np.cos(pn)) * 0.96], -1)
        bits.grid(N, (0, HORN[0], 1, HORN[1]), flip=sg > 0)
        # string loop: up the belly, round the sides in the groove, over the back
        zc = float(bow_centre(np.array([TIP_Y]))[0])
        half = np.array([[0.0, 0.4335, TIP_Z + 0.0003], [0.0019, 0.4372, TIP_Z - 0.0002], [0.0047, 0.4408, zc + 0.0048], [0.0060, 0.4432, zc + 0.0002],
                         [0.0042, 0.4444, zc - 0.0042], [0.0, 0.4447, zc - 0.0060]])
        ring = np.vstack([half, (half * [-1, 1, 1])[-2::-1]])
        t = np.linspace(0, len(ring) - 1, 27)
        ring = np.stack([np.interp(t, np.arange(len(ring)), ring[:, k]) for k in range(3)], -1)
        ring[1:-1] = (ring[:-2] + 2 * ring[1:-1] + ring[2:]) / 4
        ring[:, 1] *= sg
        tube(bits, ring, 0.00135, 6, (0, THREAD[0], 0.12, THREAD[1]), closed=True)
        # whipping where the loop meets the string
        d = np.array([0.0, -0.030 * sg, 0.0003])
        p0 = np.array([0.0, 0.4345 * sg, TIP_Z + 0.0004])
        kn = np.array([p0 + d * s for s in (0, 0.06, 0.3, 0.8, 1.0)])
        tube(bits, kn, np.array([0.0010, 0.0024, 0.0025, 0.0022, 0.0014]), 8, (0, THREAD[0], 0.2, THREAD[1]))

    # arrow shelf: a horn step bound on by the thread below it
    sx = np.linspace(0, TAU, 17)
    prof = [(0.0440, 0.55, 0.0040), (0.0480, 0.85, 0.0076), (0.0530, 1.0, 0.0100), (0.0560, 1.0, 0.0104), (0.0565, 0.93, 0.0098)]
    rows = []
    for yy, k, zz in prof:
        cx, hx = -0.0124, 0.0060 * k
        e = 0.6
        rows.append(np.stack([cx + hx * np.sign(np.cos(sx)) * np.abs(np.cos(sx)) ** e, np.full(17, yy), zz * np.sign(np.sin(sx)) * np.abs(np.sin(sx)) ** e], -1))
    bits.grid(np.stack(rows), (0, HORN[0], 0.6, HORN[0] + 0.1), flip=True)
    bits.fan(rows[-1][:-1], rows[-1][:-1].mean(0), (0.3, HORN[0] + 0.08), (0, 1, 0))
    print("bow", limbs.tris + bits.tris, "tris")
    write_glb(os.path.join(OUT, "bow.glb"), [("bow_limbs", limbs, bow_wood()), ("bow_bits", bits, bow_bits())])


# -------------------------------------------------------------------------- arrow

A_LEN = 0.62
SHAFT_R = 0.0036
A_BIND = [(0.0725, 0.012), (0.5010, 0.008), (0.6045, 0.007)]  # thread bindings: centre z, width


def arrow_tex():
    """2048 x 512: shaft rows 0-127 (u = z), iron 128-191, red feather left / grey right 192-511."""
    W = 2048
    zmax = 0.624
    H = 128
    z = (np.arange(W) + 0.5) / W * zmax
    th = (np.arange(H) + 0.5) / H * TAU
    x, yy = np.cos(th)[:, None] * SHAFT_R, np.sin(th)[:, None] * SHAFT_R
    r = np.hypot(x - noise(1, W, 1, 500, 51)[0] * 0.0009, 0.022 + yy + noise(1, W, 1, 400, 52)[0] * 0.0006) + noise(H, W, 14, 300, 53) * 0.00012
    f = (r / 0.0011) % 1
    late = ss(0.4, 0.92, f) * (1 - ss(0.94, 1, f))
    fib = noise(H, W, 1.5, 60, 54)
    c = mix((0.66, 0.46, 0.27), (0.44, 0.265, 0.135), late * 0.9) * (1 + 0.08 * fib + 0.07 * noise(H, W, 40, 300, 55))[..., None]
    c *= (1 - 0.35 * ss(0.8, 2.4, fbm(H, W, 40, 90, 56)))[..., None]
    c *= (1 - 0.45 * np.exp(-((z - 0.08) / 0.03).clip(0) ** 2) - 0.2 * np.exp(-((0.61 - z) / 0.03).clip(0) ** 2))[None, :, None]
    hgt = 0.02 * fib - 0.03 * late
    rough = 0.55 + 0.06 * late + 0.04 * noise(H, W, 20, 60, 57)
    ao = np.ones((H, W))
    # painted cresting in front of the feathers
    for z0, w, rgb in ((0.476, 0.006, (0.34, 0.07, 0.05)), (0.4685, 0.002, (0.10, 0.08, 0.07)), (0.4835, 0.002, (0.10, 0.08, 0.07))):
        k = (np.abs(z - z0) < w / 2) * ss(-2.2, -0.9, fbm(H, W, 10, 14, 58))
        c = mix(c, np.array(rgb), k * 0.92)
        rough = rough + 0.0 * k
    # horn nock
    k = ss(0.6085, 0.6090, z)[None] * np.ones((H, 1))
    horn = mix((0.085, 0.062, 0.05), (0.30, 0.20, 0.12), ss(0.0, 2.2, fbm(H, W, 10, 60, 59)))
    c = mix(c, horn, k)
    rough = rough * (1 - k) + 0.38 * k
    for z0, w in A_BIND:
        k = (np.abs(z - z0) < w / 2) * 1.0
        ft = ((z[None] + th[:, None] / TAU * 0.0009) / 0.0009) % 1
        rnd = np.sqrt(np.clip(1 - ((ft - 0.5) / 0.52) ** 2, 0, 1))
        tc = mix((0.30, 0.215, 0.125), (0.56, 0.44, 0.28), 0.4 * rnd + 0.3 + 0.1 * noise(H, W, 8, 8, 60)) * (0.35 + 0.65 * rnd)[..., None]
        c = mix(c, tc, k * np.ones((H, 1)))
        hgt = hgt * (1 - k) + 0.22 * rnd * k
        rough = rough * (1 - k) + 0.7 * k
        e = np.exp(-(((np.abs(z - z0) - w / 2).clip(0)) / 0.0010) ** 2) * (1 - k)
        ao = ao * (1 - 0.5 * e)
        c = c * (1 - 0.4 * e)[None, :, None]
    S = dict(diff=c, nor=normal_map(hgt, 0.305, 0.18, 0.9), orm=orm(ao, rough, 0), a=np.ones((H, W)))
    # iron: left half the blade (v across, ridge in the middle), right half the socket
    H2, W2 = 64, W
    v = np.abs((np.arange(H2) + 0.5) / H2 * 2 - 1)[:, None]
    blotch = fbm(H2, W2, 22, 40, 61)
    c = mix((0.31, 0.295, 0.28), (0.46, 0.44, 0.415), ss(-1.2, 1.6, blotch))
    left = (np.arange(W2) < W2 // 2)[None] * 1.0
    ground = ss(0.66, 0.72, v) * left
    lines = noise(H2, W2, 6, 1.2, 62)
    c = mix(c, np.array((0.56, 0.55, 0.53)), ground * 0.85) * (1 + 0.07 * lines * ground)[..., None]
    rust = ss(0.75, 1.8, fbm(H2, W2, 14, 18, 63) + 0.5 * (1 - left)) * (1 - 0.7 * ground)
    c = mix(c, mix((0.25, 0.115, 0.055), (0.38, 0.19, 0.09), ss(-1, 1, noise(H2, W2, 3, 3, 64))), rust * 0.8)
    hg = 0.09 * noise(H2, W2, 16, 24, 65) * (1 - ground) + 0.008 * lines + 0.03 * rust * noise(H2, W2, 2, 2, 66)
    I = dict(diff=c, nor=normal_map(hg, 0.1, 0.3, 1.0), orm=orm(1.0, 0.50 + 0.10 * blotch.clip(-1, 1) - 0.1 * ground + 0.3 * rust, 0.80 * (1 - rust)), a=np.ones((H2, W2)))
    # feathers: u = front (0) -> nock (1), v = 0 at the quill
    H3, W3 = 320, 1024
    t = ((np.arange(H3) + 0.5) / H3)[:, None]
    s = ((np.arange(W3) + 0.5) / W3)[None]
    out = []
    for k, seed in ((0, 70), (1, 90)):
        q = s * W3 - t * H3 * 0.62 - 26 * t**2 * noise(1, W3, 1, 120, seed)[0]  # barbs sweep back
        n1 = noise(1, W3, 1, 2.2, seed + 1)[0]
        n2 = noise(1, W3, 1, 9, seed + 2)[0]
        gap = (np.random.default_rng(seed + 3).random(W3) > 0.9925) * 1.0
        gap = np.convolve(np.r_[gap, gap, gap], [0.5, 1, 1, 0.5], "same")[W3:2 * W3]
        depth = np.random.default_rng(seed + 4).random(W3 // 24 + 1).repeat(24)[:W3]
        qi = np.floor(q).astype(int) % W3
        barb = n1[qi]
        prof = feather_profile(s) / FEATHER_H
        edge = prof + 0.022 * barb + 0.012 * n2[qi]
        a = 1 - ss(-0.006, 0.006, t - edge)
        a = a * (1 - np.clip(gap, 0, 1)[qi] * ss(0.0, 0.10, t - depth[qi] * 0.8 * prof - 0.1))
        fluff = ss(-1.0, 1.4, barb)
        if k == 0:
            c = mix((0.40, 0.075, 0.052), (0.60, 0.145, 0.095), fluff)
            c *= (1 + 0.10 * n2[qi] - 0.30 * ss(0.55, 1.0, t / prof.clip(0.05)))[..., None]
        else:
            bars = 0.5 + 0.5 * np.sin((q / W3 * 6.4 + 0.15 * n2[qi] * t) * TAU)
            c = mix((0.47, 0.405, 0.325), (0.215, 0.165, 0.125), ss(0.42, 0.72, bars) * 0.85)
            c = c * (0.86 + 0.28 * fluff)[..., None]
            c = mix(c, (0.62, 0.57, 0.49), 0.45 * (1 - ss(0.05, 0.30, t)))
        quill = 1 - ss(0.050, 0.075, t)
        c = mix(c, np.array((0.60, 0.51, 0.385)), quill * 0.9)
        c *= (1 - 0.55 * np.exp(-((t - 0.085) / 0.022) ** 2))[..., None]
        a = np.maximum(a, quill * (s > 0.004))
        hg = 0.05 * barb * (1 - quill) + 0.03 * n2[qi]
        out.append(dict(diff=c, nor=normal_map(hg, 0.11, 0.045, 0.8, False), orm=orm(1 - 0.3 * (1 - ss(0.05, 0.2, t)) * np.ones((1, W3)), 0.72 * np.ones((H3, W3)), 0), a=a))
    F = {k: np.hstack([out[0][k], out[1][k]]) for k in out[0]}
    m = {k: np.vstack([S[k], I[k], F[k]]) for k in S}
    diff = np.concatenate([m["diff"], m["a"][..., None]], -1)
    return dict(name="arrow", diff=np.clip(diff, 0, 1), nor=m["nor"], orm=np.clip(m["orm"], 0, 1), double=True)


FEATHER_H = 0.0125
F0, F1 = 0.505, 0.6005


def feather_profile(s):
    """Vane height over its length: long low rise from the front, short scoop at the back."""
    s = np.asarray(s, float)
    return FEATHER_H * 0.94 * np.clip(s, 0, 1) ** 0.62 * (1 - 0.92 * ss(0.86, 1.0, s) ** 1.4) + 0.0006


def build_arrow():
    g = Geo()
    zmax = 0.624
    R = lambda r0, r1: (r0 / 512, r1 / 512)
    # shaft with raised bindings
    st = [(0.050, 0.0030), (0.066, 0.0035)]
    for z0, w in A_BIND:
        st += [(z0 - w / 2, SHAFT_R), (z0 - w / 2 + 0.0003, SHAFT_R + 0.0004), (z0 + w / 2 - 0.0003, SHAFT_R + 0.0004), (z0 + w / 2, SHAFT_R)]
    st += [(0.300, SHAFT_R), (0.6090, 0.0037), (0.6150, 0.0040)]
    st.sort()
    z, r = np.array(st).T
    th = np.linspace(0, TAU, 11)
    P = np.stack([np.outer(np.cos(th), r), np.outer(np.sin(th), r), np.repeat(z[None], 11, 0)], -1)
    vv, uu = np.meshgrid(th / TAU, z / zmax, indexing="ij")
    g.grid(P, closed_v=True, flip=True, uv=np.stack([uu, vv * 126 / 512 + 1 / 512], -1))
    # nock: two horn prongs either side of the string groove (string runs along Y)
    for sg in (1, -1):
        an = np.linspace(-1.19, 1.19, 6)
        rows = []
        for zz, rr in ((0.6148, 0.0040), (0.6200, 0.0039), (0.6232, 0.0031), (0.6240, 0.0022)):
            rows.append(np.stack([sg * np.maximum(np.cos(an) * rr, 0.0015), np.sin(an) * rr, np.full(6, zz)], -1))
        P = np.stack(rows, 1)
        vv, uu = np.meshgrid(np.linspace(4, 60, 6) / 512, P[0, :, 2] / zmax - 0.004, indexing="ij")
        g.grid(P, uv=np.stack([uu, vv], -1), flip=sg > 0)
        ins = np.stack([P[0], P[-1]])  # inner face of the groove
        ins[..., 0] = sg * 0.0015
        g.grid(ins, uv=np.stack([uu[[0, 1]], vv[[0, 1]]], -1), flip=sg < 0)
    g.fan(np.stack([np.cos(th[:-1]) * 0.0040, np.sin(th[:-1]) * 0.0040, np.full(10, 0.6150)], -1), np.array([0, 0, 0.6150]), (0.985, 0.02), (0, 0, 1))
    # iron socket
    v0, v1 = 129 / 512, 191 / 512
    z = np.array([0.0340, 0.0400, 0.0520, 0.0655, 0.0670, 0.0672])
    r = np.array([0.0012, 0.0026, 0.0039, 0.0045, 0.0045, 0.0035])
    P = np.stack([np.outer(np.cos(th), r), np.outer(np.sin(th), r), np.repeat(z[None], 11, 0)], -1)
    g.grid(P, (0.52, v0, 0.98, v1), closed_v=True, flip=True)
    # leaf-shaped broadhead: hollow-ground diamond section
    z = np.array([0.0, 0.004, 0.010, 0.018, 0.027, 0.034, 0.039, 0.0425, 0.0450])
    w = np.array([0.0002, 0.0024, 0.0047, 0.0070, 0.0086, 0.0088, 0.0074, 0.0050, 0.0026])
    t = np.array([0.0002, 0.0008, 0.0012, 0.0015, 0.0018, 0.0021, 0.0023, 0.0024, 0.0024])
    for sy in (1, -1):
        for sx in (1, -1):
            k = np.array([0, 0.70, 1.0])
            h = np.array([1.0, 0.36, 0.0])
            P = np.stack([sx * np.outer(k, w), sy * np.outer(h, t), np.repeat(z[None], 3, 0)], -1)
            vm = (v0 + v1) / 2
            vv, uu = np.meshgrid(vm + sx * k * (v1 - v0) / 2, 0.01 + z / 0.045 * 0.47, indexing="ij")
            for a, b in ((0, 2), (1, 3)):  # ridge facet and edge bevel, creased between
                g.grid(P[a:b], uv=np.stack([uu, vv], -1)[a:b], flip=sx * sy > 0)
    # three vanes
    s = np.array([0, 0.03, 0.10, 0.22, 0.38, 0.55, 0.72, 0.86, 0.95, 1.0])
    top = np.maximum.accumulate(feather_profile(s))
    top = np.minimum(np.maximum(feather_profile(s), 0) * 1.12 + 0.0008, FEATHER_H)
    for i in range(3):
        a0 = np.pi + i * TAU / 3  # cock feather away from the bow (-X)
        rows = []
        for k in (0, 0.5, 1.0):
            hh = top * k
            an = a0 + (s - 0.5) * 0.24 + 0.10 * k * k * (1 if i % 2 else -1)
            rr = SHAFT_R - 0.0003 + hh
            rows.append(np.stack([np.cos(an) * rr, np.sin(an) * rr, F0 + s * (F1 - F0)], -1))
        P = np.stack(rows)
        u0 = 0.0 if i == 0 else 0.5
        uu = np.repeat((u0 + 0.002 + s * 0.496)[None], 3, 0)
        vv = (193 + 318 * np.stack([top * 0, top * 0.5, top]) / FEATHER_H) / 512
        g.grid(P, uv=np.stack([uu, vv], -1))
        # quill: a low ridge glued to the shaft
        an = a0 + (s - 0.5) * 0.24
        rr = SHAFT_R
        side = np.stack([-np.sin(an), np.cos(an), 0 * an], -1) * 0.0007
        out = np.stack([np.cos(an), np.sin(an), 0 * an], -1)
        zc = np.stack([0 * s, 0 * s, F0 + s * (F1 - F0)], -1)
        sel = [0, 2, 4, 6, 9]
        Q = np.stack([zc + out * (rr - 0.0002) - side, zc + out * (rr + 0.0009), zc + out * (rr - 0.0002) + side])[:, sel]
        uq = np.repeat((u0 + 0.01 + s[sel] * 0.48)[None], 3, 0)
        vq = np.repeat((np.array([194, 200, 206]) / 512)[:, None], len(sel), 1)
        g.grid(Q, uv=np.stack([uq, vq], -1), flip=True)
    print("arrow", g.tris, "tris")
    write_glb(os.path.join(OUT, "arrow.glb"), [("arrow", g, arrow_tex())])


# -------------------------------------------------------------------------- knife

BL0, BL1 = 0.012, -0.162  # ricasso, tip
Y_TOP, Y_BOT = 0.0165, -0.0215
PINS = (0.036, 0.074, 0.112)
HZ0, HZ1 = 0.0155, 0.137


def blade_outline(s):
    top = 0.0140 - 0.0160 * np.clip((s - 0.46) / 0.54, 0, 1) ** 2.0 + 0.0012 * np.sin(np.clip(s / 0.5, 0, 1) * np.pi) * 0.4
    bot = -0.0185 - 0.0012 * np.sin(np.clip((s - 0.1) / 0.6, 0, 1) * np.pi) + 0.0165 * np.clip((s - 0.52) / 0.48, 0, 1) ** 2.3
    return top, bot


def shoulder(s):
    return 0.965 + (0.40 - 0.965) * ss(0.055, 0.115, s)


def handle_section(z, ph):
    """Oval handle, ph 0 = top (+Y); full tang shows along the top and the bottom."""
    t = (z - HZ0) / (HZ1 - HZ0)
    hy = np.interp(t, [0, 0.12, 0.45, 0.72, 0.90, 0.965, 0.992, 1.0], [0.0136, 0.0134, 0.0153, 0.0136, 0.0160, 0.0158, 0.0128, 0.0085])
    hx = np.interp(t, [0, 0.12, 0.45, 0.72, 0.90, 0.965, 0.992, 1.0], [0.0100, 0.0104, 0.0124, 0.0108, 0.0118, 0.0110, 0.0080, 0.0045])
    k = np.ones(5) / 5
    pad = lambda a: np.convolve(np.r_[a[0], a[0], a, a[-1], a[-1]], k, "valid") if len(a) > 40 else a
    hy, hx = pad(hy), pad(hx)
    yc = -0.0012 * np.sin(t * np.pi) * 1.0 - 0.0035 * ss(0.75, 1.0, t)
    s, c = np.sin(ph)[:, None], np.cos(ph)[:, None]
    y = yc + hy * np.sign(c) * np.abs(c) ** 0.92
    x = hx * np.sign(s) * np.abs(s) ** 0.84
    return np.stack([x, y, np.repeat(z[None], len(ph), 0)], -1)


def knife_tex():
    """1024 x 1024: blade right 0-223, left 224-447, handle 448-895 (v around), iron 896-1023."""
    W, H = 1024, 224
    s = ((np.arange(W) + 0.5) / W)[None]
    y = (Y_TOP + (np.arange(H) + 0.5) / H * (Y_BOT - Y_TOP))[:, None]
    top, bot = blade_outline(s)
    f = np.clip((top - y) / np.maximum(top - bot, 1e-5), 0, 1.02)
    g = shoulder(s)
    parts = []
    for sd in (100, 140):
        bl = fbm(H, W, 60, 110, sd)
        bl2 = fbm(H, W, 14, 20, sd + 5)
        scale = ss(-0.5, 1.2, bl + 1.5 * (0.24 - f) / 0.24)  # forge scale left near the spine
        flat = mix((0.40, 0.385, 0.365), (0.165, 0.155, 0.15), scale * 0.9)
        lines = noise(H, W, 40, 1.3, sd + 1)
        long_ = noise(H, W, 1.2, 70, sd + 2)
        bevel = ss(g - 0.012, g + 0.012, f)
        c = mix(flat * (1 + 0.05 * long_)[..., None], np.array((0.50, 0.49, 0.47)) * (1 + 0.075 * lines + 0.05 * bl)[..., None], bevel * 0.92)
        patina = ss(-0.6, 2.4, fbm(H, W, 70, 150, sd + 9))
        c = mix(c, np.array((0.27, 0.262, 0.262)), patina * 0.55 * bevel)
        c = mix(c, np.array((0.31, 0.24, 0.17)), ss(1.0, 2.3, fbm(H, W, 60, 90, sd + 12)) * 0.45)
        hone = ss(0.925, 0.94, f) * ss(0.055, 0.10, s)
        c = mix(c, np.array((0.66, 0.655, 0.64)) * (1 + 0.08 * noise(H, W, 6, 1.4, sd + 3))[..., None], hone * 0.9)
        crease = np.exp(-(((f - g) * 36) / 0.5) ** 2) * ss(0.02, 0.1, s)
        c *= (1 - 0.22 * crease)[..., None]
        # rust and dirt: near the guard, along the spine, in pits
        pit = ss(1.7, 2.7, noise(H, W, 5, 5, sd + 4)) * ss(-0.3, 1.0, bl2)
        rust = np.clip(ss(1.1, 2.6, bl2 + 1.7 * np.exp(-s / 0.03) + 0.7 * ss(0.12, 0.0, f)) * (1 - 0.75 * hone) * (0.65 + 0.35 * noise(H, W, 3, 3, sd + 13)) + pit * 0.6, 0, 1)
        c = mix(c, mix((0.20, 0.10, 0.055), (0.36, 0.185, 0.095), ss(-1, 1.2, noise(H, W, 3, 3, sd + 6))), rust * 0.55)
        rg = np.random.default_rng(sd + 7)
        scr = np.zeros((H, W))
        for _ in range(130):
            L = rg.integers(20, 200)
            x0, y0, sl = rg.integers(0, W), rg.integers(0, H), rg.normal(0.0, 0.5)
            t = np.arange(L)
            yy = (y0 + t * sl).astype(int)
            ok = (yy >= 0) & (yy < H) & (x0 + t < W)
            scr[yy[ok], (x0 + t)[ok]] = rg.random() * np.sin(t / L * np.pi)[ok]
        c = mix(c, c * 1.4 + 0.05, scr * 0.55)
        c *= (1 - 0.45 * np.exp(-s / 0.018))[..., None]
        hg = (0.06 * noise(H, W, 30, 34, sd + 8) * (1 - bevel) + 0.007 * lines * bevel + 0.006 * long_ * (1 - bevel) - 0.05 * pit - 0.012 * scr
              + 0.02 * rust * noise(H, W, 2, 2, sd + 10))
        rough = 0.47 + 0.14 * scale * (1 - bevel) + 0.10 * patina - 0.08 * hone + 0.30 * rust + 0.03 * lines - 0.04 * scr
        parts.append(dict(diff=c, nor=normal_map(hg, 0.17, 0.17, 1.0, False), orm=orm(1 - 0.3 * np.exp(-s / 0.012) - 0.25 * pit, rough, 1 - 0.85 * rust - 0.25 * scale * (1 - bevel))))
    # handle: walnut scales on a full tang
    Hh = 448
    ph = (np.arange(Hh) + 0.5) / Hh * TAU
    z = HZ0 + (np.arange(W) + 0.5) / W * (HZ1 - HZ0)
    P = handle_section(z, ph)
    x, yy = P[..., 0], P[..., 1]
    sgn = np.sign(x)
    r = np.hypot(yy + 0.004 * sgn - 0.003 * noise(1, W, 1, 500, 160)[0], 0.026 - np.abs(x) + 0.0025 * noise(1, W, 1, 420, 161)[0]) + noise(Hh, W, 40, 260, 162) * 0.0005
    fr = (r / 0.0016) % 1
    late = ss(0.35, 0.92, fr) * (1 - ss(0.95, 1, fr))
    fib = noise(Hh, W, 1.6, 40, 163)
    pore = ss(1.3, 2.4, noise(Hh, W, 1.2, 14, 164))
    c = mix((0.36, 0.215, 0.125), (0.165, 0.092, 0.055), late * 0.85) * (1 + 0.09 * fib + 0.08 * noise(Hh, W, 60, 160, 165))[..., None]
    c *= (1 - 0.45 * pore)[..., None]
    grime = ss(0.3, 2.0, fbm(Hh, W, 70, 110, 166))
    c *= (1 - 0.35 * grime)[..., None]
    rub = ss(0.4, 1.8, fbm(Hh, W, 90, 160, 167)) * np.exp(-(((z - 0.075) / 0.035) ** 2))
    c = mix(c, c * 1.35 + 0.02, rub * 0.6)
    chk = ss(2.3, 2.9, noise(Hh, W, 1.3, 110, 168))
    c *= (1 - 0.7 * chk)[..., None]
    hg = 0.03 * fib - 0.04 * late - 0.10 * pore - 0.15 * chk + 0.10 * noise(Hh, W, 90, 120, 169)
    rough = 0.50 + 0.10 * grime - 0.08 * rub + 0.15 * chk + 0.03 * late
    metal = np.zeros_like(rough)
    ao = 1 - 0.4 * chk - 0.2 * pore
    ax = np.abs(x)
    tang = 1 - ss(0.00175, 0.0019, ax)
    seam = np.exp(-((ax - 0.0020) / 0.00022) ** 2)
    st = mix((0.36, 0.35, 0.335), (0.20, 0.12, 0.075), ss(0.4, 1.8, fbm(Hh, W, 20, 30, 170)))
    c = mix(c, st * (1 + 0.06 * noise(Hh, W, 30, 1.6, 171))[..., None], tang)
    c *= (1 - 0.8 * seam)[..., None]
    rough = rough * (1 - tang) + 0.52 * tang
    metal = metal + tang * 0.85
    hg = hg * (1 - tang) + 0.12 * tang - 0.25 * seam
    ao = ao * (1 - 0.6 * seam)
    for k, pz in enumerate(PINS):
        cy = -0.0008
        d = np.hypot(z[None] - pz, yy - cy) + (np.abs(np.sin(ph))[:, None] < 0.55) * 1.0
        rad = 0.0030 if k == 1 else 0.0025
        pin = 1 - ss(rad - 0.00012, rad + 0.00006, d)
        ring = np.exp(-((d - rad - 0.0001) / 0.00022) ** 2)
        halo = np.exp(-((d - rad).clip(0) / 0.0011) ** 2) * (1 - pin)
        br = mix((0.52, 0.405, 0.205), (0.27, 0.205, 0.12), ss(-0.4, 1.7, fbm(Hh, W, 12, 12, 172 + k)))
        br = br * (1 + 0.05 * noise(Hh, W, 2, 14, 180 + k))[..., None]
        c = mix(c * (1 - 0.45 * halo)[..., None], br, pin)
        c *= (1 - 0.75 * ring)[..., None]
        rough = rough * (1 - pin) + (0.42 + 0.05 * noise(Hh, W, 6, 6, 190 + k)) * pin
        metal = np.maximum(metal, pin)
        hg = hg * (1 - pin) + pin * (0.10 - 0.02 * noise(Hh, W, 7, 7, 195 + k)) - 0.15 * ring
        ao = ao * (1 - 0.5 * ring)
    fe = np.exp(-(z - HZ0) / 0.0016)
    c *= (1 - 0.6 * fe)[None, :, None]
    hd = dict(diff=c, nor=normal_map(hg, 0.12, 0.185, 1.0), orm=orm(ao, rough, metal))
    # iron of the guard and the spine
    Hi = 128
    b = fbm(Hi, W, 40, 60, 200)
    c = mix((0.17, 0.16, 0.155), (0.37, 0.355, 0.335), ss(-1.2, 1.6, b))
    e = np.abs((np.arange(Hi) + 0.5) / Hi * 2 - 1)[:, None]
    rust = ss(0.8, 2.0, fbm(Hi, W, 16, 16, 206))
    c = mix(c, np.array((0.27, 0.135, 0.07)), rust * 0.75)
    hg = 0.10 * noise(Hi, W, 22, 26, 207) + 0.02 * noise(Hi, W, 2, 2, 208) * rust
    ir = dict(diff=c, nor=normal_map(hg, 0.12, 0.15, 1.0), orm=orm(1 + 0 * e, 0.5 + 0.06 * b + 0.25 * rust, 0.95 - 0.85 * rust))
    m = {k: np.clip(np.vstack([q[k] for q in (*parts, hd, ir)]), 0, 1) for k in ("diff", "nor", "orm")}
    return dict(name="knife", **m)


def build_knife():
    g = Geo()
    s = np.unique(np.r_[np.linspace(0, 0.05, 2), np.linspace(0.055, 0.125, 6), np.linspace(0.16, 0.9, 16), 0.94, 0.97, 0.99, 1.0])
    top, bot = blade_outline(s)
    z = BL0 + s * (BL1 - BL0)
    th = 0.0021 * (1 - 0.62 * ss(0.35, 1.0, s)) * (1 - 0.8 * ss(0.94, 1.0, s))
    sh = shoulder(s)
    fr = [0 * s, 0 * s + 0.028, sh, 0.932 + 0 * s, 1 + 0 * s]
    hb = np.interp(s, [0, 0.055, 0.12, 1], [0.00125, 0.00125, 0.00042, 0.00030])
    he = np.interp(s, [0, 0.055, 0.11, 1], [0.0010, 0.0010, 0.00004, 0.00002])
    tk = [th * 0.72, th, th * 0.97, np.minimum(hb, th * 0.9), np.minimum(he, th * 0.3)]
    for side, r0 in ((1, 0), (-1, 224)):
        P = np.stack([np.stack([side * t, top + f * (bot - top), z], -1) for f, t in zip(fr, tk)])
        v = (r0 + (Y_TOP - P[..., 1]) / (Y_TOP - Y_BOT) * 224) / 1024
        uv = np.stack([np.repeat(s[None], 5, 0) * 0.998 + 0.001, np.clip(v, (r0 + 1) / 1024, (r0 + 223) / 1024)], -1)
        for k in range(4):
            g.grid(P[k:k + 2], uv=uv[k:k + 2], flip=side < 0)
    # spine and edge strips
    for k, sg in ((0, 1), (4, -1)):
        yv = top if k == 0 else bot
        P = np.stack([np.stack([q * tk[k], yv, z], -1) for q in (-1, 1)])
        g.grid(P, (0.02, 905 / 1024, 0.98, 935 / 1024), flip=sg < 0)
    # handle
    t = np.r_[np.linspace(0, 0.9, 22), 0.935, 0.965, 0.985, 0.997, 1.0]
    zh = HZ0 + t * (HZ1 - HZ0)
    ph = np.linspace(0, TAU, 25)
    fine = np.linspace(HZ0, HZ1, 400)
    Pf = handle_section(fine, ph)
    P = np.stack([np.stack([np.interp(zh, fine, Pf[i, :, k]) for k in range(3)], -1) for i in range(25)])
    vv, uu = np.meshgrid((448.5 + ph / TAU * 447) / 1024, t, indexing="ij")
    g.grid(P, closed_v=True, uv=np.stack([uu, vv], -1), flip=False)
    end = P[:-1, -1]
    g.fan(end, end.mean(0) + [0, 0, 0.0012], (0.97, 460 / 1024), (0, 0, 1))
    # guard: a forged oval plate, slightly swept towards the edge side
    zg = np.array([0.0092, 0.0097, 0.0112, 0.0150, 0.0165, 0.0170])
    k = np.array([0.86, 0.955, 1.0, 1.0, 0.955, 0.86])
    ph = np.linspace(0, TAU, 29)
    hy = np.where(np.cos(ph) > 0, 0.0185, 0.0232)
    rim = np.stack([0.0098 * np.sign(np.sin(ph)) * np.abs(np.sin(ph)) ** 0.8, hy * np.cos(ph)], -1)
    P = np.stack([np.concatenate([rim * kk, np.full((29, 1), zz)], -1) for zz, kk in zip(zg, k)], 1)
    g.grid(P, (0.05, 900 / 1024, 0.35, 1020 / 1024), closed_v=True, uv=np.stack(np.meshgrid(0.03 + zg * 14, np.linspace(0, 1, 29) * 0.116 + 0.88, indexing="xy"), -1))
    for q, n in ((0, -1), (-1, 1)):
        ring = P[:-1, q]
        c = np.array([0, -0.002, zg[q]])
        uv = np.vstack([[0.6, 0.94], np.stack([0.6 + ring[:, 1] * 6, 0.94 + ring[:, 0] * 5], -1)])
        g.fan(ring, c, uv, (0, 0, n))
    print("knife", g.tris, "tris")
    write_glb(os.path.join(OUT, "knife.glb"), [("knife", g, knife_tex())])


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    want = sys.argv[1:] or ["bow", "arrow", "knife"]
    for w in want:
        globals()["build_" + w]()
