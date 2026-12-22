"""Draws all UI pictures into public/assets/ui: python3 make_art.py <Gloock-Regular.ttf>"""
import os, sys, math
import numpy as np
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from ink import *

OUT = os.path.join(HERE, "../../../public/assets/ui/")
FONT = sys.argv[1]
ONLY = set(sys.argv[2:])
BONE = np.array([0.90, 0.85, 0.73], np.float32)
BONE_D = np.array([0.60, 0.53, 0.42], np.float32)
BLOOD = np.array([0.50, 0.045, 0.03], np.float32)
BLOOD_D = np.array([0.17, 0.012, 0.01], np.float32)
TALLOW = np.array([1.0, 0.72, 0.34], np.float32)
COAL = np.array([0.035, 0.03, 0.026], np.float32)


def art(fn):
    if not ONLY or fn.__name__ in ONLY:
        fn()
    return fn


def canvas(w, h):
    im = Image.new("L", (w, h))
    return im, ImageDraw.Draw(im)


def arr(im):
    return np.asarray(im, np.float32) / 255


def mix(a, b, t):
    t = t[..., None]
    return a * (1 - t) + b * t


def printed(mask, seed, unit=1.0, color=BONE, dark=BONE_D, halo=9, halo_a=0.75, **kw):
    """A bone-coloured print with a soft soot halo, readable on sky and on night."""
    h, w = mask.shape
    ink = wear(mask, seed, unit, **kw)
    tone = fbm(w, h, 60 * unit, seed + 3, 4)
    body = rgba(ink, 0)
    body[..., :3] = mix(color, dark, np.clip((tone - 0.42) * 1.8, 0, 0.75))
    soot = np.clip(blur(mask, halo * unit) * 1.7, 0, 1) * halo_a
    return over(body, rgba(soot, COAL * 0.5))


def bristle(w, h, seed, stretch=26, fine=3.2):
    return fbm(w, h, fine * stretch, seed, 3, cell_y=fine)


def stroke_mask(w, h, seed, thick=0.62, tail=0.16):
    """One pull of a loaded brush: full at the left, splitting into bristles at the right."""
    y = (np.arange(h) / h - 0.5)[:, None]
    x = (np.arange(w) / w)[None, :]
    wob = (noise(w, 1, w / 7, seed)[0:1] - 0.5) * 0.10
    edge_t = noise(w, h, 60, seed + 1, cell_y=h) - 0.5
    edge = np.abs(y + wob) - thick / 2 + edge_t * 0.09
    body = step(-edge, -0.05, 0.06)
    br = bristle(w, h, seed + 2)
    end = step(x + (br - 0.5) * 0.35, 1 - tail * 1.4, 1.0)
    beg = step(0.02 + (br - 0.5) * 0.05 - x, 0.0, 0.02)
    f = body * (1 - end) * (1 - beg)
    dry = step(br + x * 0.10, 0.70, 0.80) * 0.8
    return np.clip(f - dry * step(x, 0.1, 0.9), 0, 1)


# ------------------------------------------------------------------ logo
@art
def logo():
    W, H = 2580, 1300
    big = ImageFont.truetype(FONT, 830)
    small = ImageFont.truetype(FONT, 262)
    im, d = canvas(W, H)
    base = H - 230
    # DEAD, spread by hand so the A can carry the doorway
    xs, x = [], 70
    for ch, kern in (("D", -34), ("E", -62), ("A", -62), ("D", 0)):
        xs.append(x)
        d.text((x, base), ch, font=big, fill=255, anchor="ls")
        x += d.textlength(ch, font=big) + kern
    right = x - 34
    # roof line of the A becomes a gable: chimney and a beam end
    ax = xs[2]
    aw = d.textlength("A", font=big)
    apex = ax + aw * 0.475
    top = base - 602
    d.rectangle((apex + 62, top + 58, apex + 112, top + 210), fill=255)
    d.rectangle((apex + 50, top + 44, apex + 124, top + 74), fill=255)
    # VILLAGE OF THE, justified to the width of DEAD
    words = "VILLAGE OF THE"
    y1 = base - 690
    tw = sum(d.textlength(c, font=small) for c in words)
    gap = (right - 96 - tw) / (len(words) - 1)
    x = 96
    for c in words:
        d.text((x, y1), c, font=small, fill=255, anchor="ls", stroke_width=3)
        x += d.textlength(c, font=small) + gap
    m = arr(im)
    # long knife scores across the plate
    sc, sd = canvas(W, H)
    rng = np.random.default_rng(4)
    for _ in range(26):
        x0, y0 = rng.uniform(0, W), rng.uniform(H * 0.35, H)
        L, a = rng.uniform(120, 620), rng.uniform(-0.5, 0.12)
        sd.line((x0, y0, x0 + L * math.cos(a), y0 + L * math.sin(a)), fill=int(rng.uniform(120, 255)), width=int(rng.integers(2, 6)))
    sc = arr(sc) * step(noise(W, H, 90, 8), 0.3, 0.7)
    ink = wear(np.minimum(1, blur(m, 4) * 1.9), 11, 1.7, rough=0.42, chips=0.6) * (1 - sc * 0.85)
    yy = (np.arange(H) + 1180 - 130 - base)[:, None] / 1180
    grain = bristle(W, H, 21, 30, 5)
    tone = np.clip(0.05 + (fbm(W, H, 170, 31) - 0.42) * 1.5 + (grain - 0.5) * 0.55, 0, 0.8)
    col = mix(BONE, BONE_D, tone)
    # old blood soaked up from the foot of the letters
    soak = step(yy + (fbm(W, H, 120, 41, 5, cell_y=300) - 0.5) * 0.55, 0.70, 0.93)
    col = mix(col.reshape(-1, 3), mix(BLOOD, BLOOD_D, np.clip(fbm(W, H, 80, 51) * 1.5 - 0.3, 0, 1)).reshape(-1, 3), (soak * 0.92).reshape(-1)).reshape(H, W, 3)
    body = rgba(ink, 0)
    body[..., :3] = col
    # drips
    dr, dd = canvas(W, H)
    for _ in range(15):
        x0 = rng.uniform(90, right - 30)
        L, r = rng.uniform(20, 105), rng.uniform(3, 7)
        dd.line((x0, base - 14, x0 + rng.uniform(-3, 3), base + L), fill=255, width=int(r))
        dd.ellipse((x0 - r * 0.8, base + L - r, x0 + r * 0.8, base + L + r * 1.6), fill=255)
    run = np.zeros((H, W), np.float32)
    src = ink * (yy > 0.8)
    acc = np.zeros(W, np.float32)
    for yi in range(H):  # only drip where a letter foot is above
        acc = np.maximum(acc * 0.999, src[yi])
        run[yi] = acc
    drips = step(blur(arr(dr), 1.5), 0.3, 0.6) * (run > 0.5)
    body = over(body, rgba(drips, mix(BLOOD, BLOOD_D, np.full((H, W), 0.45, np.float32))))
    # doorway: someone stands in the lit opening of the A
    door, xd = canvas(W, H)
    dcx, dw, dh = apex - 12, 92, 176
    xd.rectangle((dcx - dw / 2, base - dh, dcx + dw / 2, base - 4), fill=255)
    fig, fd = canvas(W, H)
    fx = dcx + 6
    fd.ellipse((fx - 13, base - 134, fx + 11, base - 104), fill=255)
    fd.polygon([(fx - 26, base - 92), (fx - 8, base - 106), (fx + 10, base - 104), (fx + 27, base - 86), (fx + 23, base - 40), (fx + 14, base - 4), (fx + 2, base - 4), (fx - 2, base - 38), (fx - 8, base - 4), (fx - 20, base - 4), (fx - 22, base - 44)], fill=255)
    dm = wear(arr(door), 71, 1.2, rough=0.25, chips=0.0)
    fm = wear(arr(fig), 72, 0.8, rough=0.3, chips=0.0)
    gx, gy = np.meshgrid(np.arange(W), np.arange(H))
    rad = np.hypot((gx - dcx) / 1.0, (gy - (base - 80)) / 1.25)
    light = np.clip(1.15 - rad / 260, 0.35, 1)
    dcol = np.ones((H, W, 3), np.float32) * TALLOW * light[..., None]
    lit = rgba(dm, 0)
    lit[..., :3] = dcol * (1 - fm[..., None] * 0.97)
    glow = rgba(np.clip(1 - rad / 330, 0, 1) ** 2.2 * 0.62, TALLOW * np.array([1, 0.8, 0.6]))
    soot = rgba(np.clip(blur(m, 26) * 1.5, 0, 1) * 0.72, COAL * 0.4)
    full = over(lit, over(body, over(glow, soot)))
    save(full, OUT + "logo.webp", (1720, 867), 88)
    print('door at', dcx / W, (base - 80) / H)


# ------------------------------------------------------------------ meters
@art
def health():
    W, H = 1280, 176
    m = stroke_mask(W, H, 5, 0.50, 0.12)
    ink = wear(m, 6, 1.4, rough=0.5, chips=0.35)
    t = np.clip(bristle(W, H, 9, 34, 5) * 1.6 - 0.35, 0, 1)
    lit = np.clip(1 - np.abs(np.linspace(-1, 1, H)[:, None] + 0.28) * 2.6, 0, 1) * 0.55
    col = mix(np.array([0.60, 0.06, 0.035], np.float32), BLOOD_D * 1.5, t)
    col = col + (np.array([0.95, 0.30, 0.20]) - col) * (lit * (1 - t))[..., None] * 0.55
    # spatter thrown off the end of the stroke
    sp, d = canvas(W, H)
    rng = np.random.default_rng(12)
    for _ in range(70):
        x = W * (0.55 + 0.44 * rng.beta(4, 1.6))
        y = H * (0.5 + rng.normal(0, 0.24))
        r = rng.gamma(1.4, 1.7)
        d.ellipse((x - r * 1.6, y - r, x + r * 1.6, y + r), fill=255)
    a = np.maximum(ink, step(blur(arr(sp), 1), 0.35, 0.6))
    o = rgba(a, 0)
    o[..., :3] = col
    save(o, OUT + "health.webp", (640, 88), 90)
    # what is left when the blood is gone: a charcoal smear with a bone scratch
    back = np.clip(blur(stroke_mask(W, H, 5, 0.62, 0.10), 5) * 1.5, 0, 1)
    dry = wear(back, 16, 2, rough=0.5, chips=0.4)
    b = over(rgba(dry * 0.80, COAL), rgba(np.clip(blur(back, 14) * 1.2, 0, 1) * 0.45, COAL * 0.3))
    edge = np.clip(wear(blur(m, 1), 26, 1.4, rough=0.5, chips=0.2) - wear(blur(m, 6) * 0.94, 26, 1.4, rough=0.5, chips=0.2), 0, 1)
    b = over(rgba(edge * 0.55, BONE_D), b)
    save(b, OUT + "health-back.webp", (640, 88), 86)


@art
def breath():
    W, H = 1100, 60
    m = stroke_mask(W, H, 44, 0.46, 0.2)
    save(printed(m, 45, 1.0, halo=6, rough=0.5, chips=0.5), OUT + "breath.webp", (550, 30), 88)


@art
def smear():
    W, H = 1400, 380
    one = stroke_mask(W, H, 61, 0.72, 0.30)
    two = stroke_mask(W, H, 67, 0.72, 0.30)[:, ::-1]
    f = wear(np.minimum(one, two), 62, 1.9, rough=0.55, chips=0.35, soft=0.12)
    f = f * (0.80 + 0.32 * bristle(W, H, 66, 60, 5))
    # loose hairs of the brush running past both ends
    y = np.abs(np.linspace(-1, 1, H))[:, None]
    hairs = step(bristle(W, H, 69, 90, 4), 0.60, 0.70) * step(0.74 - y, 0, 0.2) * 0.7
    x = np.linspace(0, 1, W)[None, :]
    f = np.maximum(f, hairs * step(x, 0.03, 0.2) * step(1 - x, 0.03, 0.2))
    save(rgba(np.clip(f, 0, 1) * 0.88, COAL * 0.8), OUT + "smear.webp", (1050, 285), 84)
    # the same pull in dried blood, under the focused menu entry
    c = mix(BLOOD * 0.95, BLOOD_D, np.clip(bristle(W, H, 63, 40, 7) * 1.7 - 0.4, 0, 1))
    one = stroke_mask(W, H, 77, 0.62, 0.42)
    o = rgba(wear(one, 78, 2.4, rough=0.7, chips=0.5, soft=0.12) * 0.94, 0)
    o[..., :3] = c
    save(o, OUT + "smear-blood.webp", (700, 190), 86)


@art
def rule():
    W, H = 1400, 60
    im, d = canvas(W, H)
    d.polygon([(0, 31), (W * 0.12, 26), (W * 0.5, 23), (W * 0.9, 27), (W, 30), (W * 0.88, 33), (W * 0.5, 36), (W * 0.1, 33)], fill=255)
    save(printed(arr(im), 91, 1.0, halo=5, halo_a=0.5, rough=0.9, chips=0.7), OUT + "rule.webp", (1050, 45), 86)


# ------------------------------------------------------------------ blood on the lens
@art
def edge():
    W, H = 1920, 1080
    for name, seed in (("gore-a", 201), ("gore-b", 260)):
        yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
        dx = np.minimum(xx, W - 1 - xx) / W * 1.55
        dy = np.minimum(yy, H - 1 - yy) / H
        k = 7.0
        dist = -np.log(np.exp(-k * dx * 4) + np.exp(-k * dy * 4)) / (k * 4) * 4
        n = fbm(W, H, 330, seed, 6)
        f = 0.30 + (n - 0.5) * 1.7 - dist * 1.25
        film = step(f, 0.0, 0.42)
        clot = step(f + (fbm(W, H, 40, seed + 40, 4) - 0.5) * 0.35, 0.18, 0.24)
        im, d = canvas(W, H)
        rng = np.random.default_rng(seed)
        for _ in range(620):
            s = rng.integers(0, 4)
            e = abs(rng.normal(0, 0.11))
            u = rng.random()
            x, y = [(u, e), (u, 1 - e), (e * 0.75, u), (1 - e * 0.75, u)][s]
            r = min(26, rng.gamma(0.9, 3.4))
            x, y = x * W, y * H
            a = math.atan2(y - H / 2, x - W / 2)
            L = r * rng.uniform(1, 2.6)
            for q in np.linspace(0, 1, 7):
                rr = r * (1 - q * 0.75)
                d.ellipse((x + math.cos(a) * L * q - rr, y + math.sin(a) * L * q - rr, x + math.cos(a) * L * q + rr, y + math.sin(a) * L * q + rr), fill=255)
        drops = wear(arr(im), seed + 3, 1.2, rough=0.6, chips=0.0)
        a = np.clip(film * 0.50 + clot * 0.42 + drops * 0.62, 0, 0.94)
        t = np.clip(fbm(W, H, 90, seed + 9, 5) * 1.7 - 0.4 + clot * 0.25, 0, 1)
        o = rgba(a, 0)
        o[..., :3] = mix(np.array([0.46, 0.03, 0.02], np.float32), BLOOD_D * 0.8, t)
        save(o, OUT + name + ".webp", (1280, 720), 74)


@art
def wound():
    """Where the blow came from: claw rakes on an arc, drawn pointing up."""
    S = 900
    yy, xx = np.mgrid[0:S // 2, 0:S].astype(np.float32)
    x, y = xx - S / 2, S / 2 - yy
    r, th = np.hypot(x, y) / (S / 2), np.arctan2(x, y)
    half = 0.56
    t = np.clip(1 - (th / half) ** 2, 0, 1)
    inner = 0.80 + (noise(S, S // 2, 26, 305) - 0.5) * 0.05
    body = step(0.052 * t ** 0.8 - np.abs(r - inner - 0.03), -0.002, 0.012) * (t > 0)
    im, d = canvas(S, S // 2)
    rng = np.random.default_rng(307)
    for _ in range(64):  # thrown outwards by the blow
        q = rng.normal(0, 0.24)
        if abs(q) > half:
            continue
        k = 1 - (q / half) ** 2
        L, w = rng.uniform(0.03, 0.17) * k, rng.uniform(3, 9) * k
        for i in range(14):
            rr = (0.84 + L * i / 13) * S / 2
            ww = w * (1 - i / 14)
            cx, cy = S / 2 + math.sin(q) * rr, S / 2 - math.cos(q) * rr
            d.ellipse((cx - ww, cy - ww, cx + ww, cy + ww), fill=255)
    m = np.maximum(body, arr(im))
    ink = wear(m, 301, 1.2, rough=0.6, chips=0.35)
    c = mix(np.array([0.78, 0.08, 0.045], np.float32), BLOOD_D * 1.6, np.clip(fbm(S, S // 2, 40, 303) * 1.6 - 0.4, 0, 1))
    o = rgba(ink, 0)
    o[..., :3] = c
    save(over(o, rgba(np.clip(blur(m, 12) * 1.4, 0, 1) * 0.55, BLOOD_D * 0.5)), OUT + "wound.webp", (600, 300), 88)


# ------------------------------------------------------------------ glyphs
def poly(d, pts, s, ox=0, oy=0):
    d.polygon([(ox + x * s, oy + y * s) for x, y in pts], fill=255)


def curve(d, pts, w0, w1=None):
    """Variable-width polyline."""
    w1 = w0 if w1 is None else w1
    n = len(pts)
    for i, (x, y) in enumerate(pts):
        w = (w0 + (w1 - w0) * i / max(1, n - 1)) / 2
        d.ellipse((x - w, y - w, x + w, y + w), fill=255)
        if i:
            d.line((*pts[i - 1], x, y), fill=255, width=max(1, int(w * 2)))


def bez(p0, p1, p2, p3, n=60):
    t = np.linspace(0, 1, n)[:, None]
    p0, p1, p2, p3 = map(np.array, (p0, p1, p2, p3))
    q = (1 - t) ** 3 * p0 + 3 * (1 - t) ** 2 * t * p1 + 3 * (1 - t) * t * t * p2 + t ** 3 * p3
    return [tuple(v) for v in q]


def arrow_h(d, x0, x1, y, k=1.0):
    d.line((x0, y, x1, y), fill=255, width=int(7 * k))
    d.polygon([(x1 + 44 * k, y), (x1 - 8 * k, y - 17 * k), (x1 + 2 * k, y), (x1 - 8 * k, y + 17 * k)], fill=255)
    for s in (-1, 1):
        d.polygon([(x0 + 4 * k, y + s * 3 * k), (x0 - 18 * k, y + s * 21 * k), (x0 + 58 * k, y + s * 19 * k), (x0 + 88 * k, y + s * 3 * k)], fill=255)


@art
def bow():
    W, H = 1000, 400
    im, d = canvas(W, H)
    # lying bow: limbs sweep from the grip, tips recurve
    for s in (-1, 1):
        c = W / 2
        limb = bez((c, 118), (c + s * 170, 92), (c + s * 330, 170), (c + s * 418, 262))
        curve(d, limb, 30, 14)
        curve(d, bez((c + s * 418, 262), (c + s * 436, 280), (c + s * 456, 280), (c + s * 470, 262), 20), 14, 9)
        d.line((c + s * 436, 276, c, 300), fill=255, width=9)
    d.rounded_rectangle((W / 2 - 58, 96, W / 2 + 58, 140), 14, fill=255)
    m = arr(im)
    cut, cd = canvas(W, H)
    for x in range(-42, 50, 17):
        cd.line((W / 2 + x, 90, W / 2 + x + 9, 146), fill=255, width=5)
    m = m * (1 - arr(cut))
    im2, d2 = canvas(H, W)
    arrow_h(d2, 95, 330, W / 2, 1.25)
    a = arr(im2.transpose(Image.ROTATE_90)) if False else arr(im2.rotate(90, expand=True))
    m = np.maximum(m, a[:H, :W])
    save(printed(m, 401, 1.3, halo=8, rough=0.35, chips=0.42), OUT + "bow.webp", (500, 200), 90)


@art
def knife():
    W, H = 1000, 400
    im, d = canvas(W, H)
    top = bez((395, 150), (560, 132), (790, 128), (930, 196))
    bot = bez((930, 196), (820, 262), (600, 262), (395, 246))
    d.polygon(top + bot, fill=255)
    d.polygon([(372, 128), (396, 128), (398, 270), (370, 270)], fill=255)
    h = bez((366, 158), (250, 146), (150, 150), (78, 168)) + bez((62, 200), (80, 262), (110, 268), (150, 250)) + bez((150, 250), (230, 240), (300, 250), (366, 240))
    d.polygon(h, fill=255)
    cut, c = canvas(W, H)
    c.line(bez((410, 178), (560, 164), (740, 160), (860, 188)), fill=255, width=7)
    for x in (140, 222, 304):
        c.ellipse((x - 9, 190, x + 9, 208), fill=255)
    c.line((190, 150, 176, 252), fill=150, width=4)
    c.line((262, 146, 250, 250), fill=150, width=4)
    save(printed(arr(im) * (1 - arr(cut)), 411, 1.3, halo=8, rough=0.35, chips=0.45), OUT + "knife.webp", (500, 200), 90)


@art
def shaft():
    im, d = canvas(640, 120)
    arrow_h(d, 60, 540, 60, 1.35)
    a = arr(im.rotate(90, expand=True))
    save(printed(a, 421, 1.1, halo=6, rough=0.25, chips=0.3), OUT + "shaft.webp", (45, 240), 92)
    save(printed(arr(im), 423, 1.1, halo=7, rough=0.3, chips=0.35), OUT + "pointer.webp", (320, 60), 92)


@art
def skull():
    S = 400
    im, d = canvas(S, S)
    d.ellipse((60, 36, 340, 270), fill=255)
    d.polygon([(82, 190), (318, 190), (292, 268), (262, 282), (254, 350), (146, 350), (138, 282), (108, 268)], fill=255)
    cut, c = canvas(S, S)
    c.polygon([(104, 172), (150, 156), (182, 182), (174, 226), (128, 236), (104, 214)], fill=255)
    c.polygon([(296, 172), (250, 156), (218, 182), (226, 226), (272, 236), (296, 214)], fill=255)
    c.polygon([(200, 226), (218, 266), (200, 258), (182, 266)], fill=255)
    for x in (166, 189, 212, 235):
        c.line((x, 296, x, 352), fill=255, width=7)
    c.line((214, 40, 226, 92, 208, 122, 222, 142), fill=255, width=6)
    save(printed(arr(im) * (1 - arr(cut)), 431, 1.6, halo=9, rough=0.4, chips=0.35), OUT + "skull.webp", (160, 160), 90)


@art
def sky():
    S = 480
    im, d = canvas(S, S)
    c = S / 2
    for i in range(16):
        a = i * math.pi / 8
        L, w = (208, 0.085) if i % 2 == 0 else (172, 0.06)
        pts = [(c + 122 * math.cos(a - w * 1.5), c + 122 * math.sin(a - w * 1.5)), (c + L * math.cos(a + 0.05), c + L * math.sin(a + 0.05)), (c + 122 * math.cos(a + w * 1.5), c + 122 * math.sin(a + w * 1.5))]
        d.polygon(pts, fill=255)
    d.ellipse((c - 104, c - 104, c + 104, c + 104), fill=255)
    cut, k = canvas(S, S)
    k.ellipse((c - 86, c - 86, c + 86, c + 86), outline=255, width=6)
    save(printed(arr(im) * (1 - arr(cut)), 441, 1.8, color=np.array([1.0, 0.84, 0.52], np.float32), dark=np.array([0.80, 0.50, 0.22], np.float32), halo=10, rough=0.35, chips=0.3), OUT + "sun.webp", (160, 160), 92)
    im, d = canvas(S, S)
    d.ellipse((c - 150, c - 150, c + 150, c + 150), fill=255)
    d.ellipse((c - 72, c - 176, c + 222, c + 118), fill=0)
    save(printed(arr(im), 446, 1.8, color=np.array([0.93, 0.93, 0.88], np.float32), dark=np.array([0.55, 0.58, 0.60], np.float32), halo=12, rough=0.4, chips=0.5), OUT + "moon.webp", (160, 160), 92)


@art
def dial():
    """The path the sun or moon walks, and the roofs it sets behind."""
    W, H = 1120, 400
    im, d = canvas(W, H)
    R, cx, cy = 520, W / 2, 560
    for i in range(0, 25):
        a = math.radians(-60 + i * 5)
        big = i % 6 == 0
        r0 = R - (24 if big else 11)
        d.line((cx + math.sin(a) * r0, cy - math.cos(a) * r0, cx + math.sin(a) * (R + 9 * big), cy - math.cos(a) * (R + 9 * big)), fill=255, width=9 if big else 5)
    d.arc((cx - R, cy - R, cx + R, cy + R), 210, 330, fill=255, width=5)
    save(printed(arr(im), 451, 1.0, halo=8, halo_a=0.6, rough=0.35, chips=0.5), OUT + "dial.webp", (560, 200), 88)
    im, d = canvas(W, 150)
    b = 112
    d.polygon([(0, b + 6), (W * 0.5, b - 4), (W, b + 6), (W, b + 12), (W * 0.5, b + 7), (0, b + 12)], fill=255)
    for x, w, h, r in ((54, 96, 26, 34), (176, 62, 20, 30), (880, 66, 22, 32), (972, 112, 28, 38)):
        d.rectangle((x, b - h, x + w, b + 4), fill=255)
        d.polygon([(x - 10, b - h), (x + w * 0.22, b - h - r), (x + w * 0.78, b - h - r), (x + w + 10, b - h)], fill=255)
        d.rectangle((x + w * 0.62, b - h - r - 12, x + w * 0.62 + 11, b - h), fill=255)
    for x in (22, 262, 300, 840, 1098):
        d.line((x, b, x, b - 52), fill=255, width=6)
        d.ellipse((x - 14, b - 72, x + 14, b - 30), fill=255)
    save(printed(arr(im), 455, 0.9, halo=8, halo_a=0.6, rough=0.3, chips=0.35), OUT + "roofs.webp", (560, 75), 88)


@art
def key():
    S = 288
    im, d = canvas(S, S)
    d.rounded_rectangle((22, 20, S - 22, S - 20), 34, fill=255)
    m = arr(im)
    face = wear(m, 461, 1.3, rough=0.4, chips=0.0)
    inn, d2 = canvas(S, S)
    d2.rounded_rectangle((35, 31, S - 35, S - 48), 26, fill=255)
    rim = np.clip(face - wear(arr(inn), 463, 1.3, rough=0.4, chips=0.0), 0, 1)
    rim = rim * (1 - step(noise(S, S, 16, 465), 0.62, 0.8) * 0.7)
    col = mix(COAL * 1.9, COAL * 0.9, fbm(S, S, 50, 467))
    o = rgba(face * 0.86, 0)
    o[..., :3] = col
    r = rgba(rim, 0)
    r[..., :3] = mix(BONE, BONE_D, np.clip(fbm(S, S, 40, 469) * 1.4 - 0.2, 0, 1))
    save(over(r, over(o, rgba(np.clip(blur(m, 9), 0, 1) * 0.5, COAL * 0.3))), OUT + "key.webp", (96, 96), 92)


@art
def slider():
    W, H = 1200, 110
    im, d = canvas(W, H)
    d.line((14, 40, W - 14, 40), fill=255, width=8)
    for i in range(15):
        x = 40 + i * (W - 80) / 14
        d.line((x, 40, x + 2, 78 if i % 7 == 0 else 60), fill=255, width=7)
    save(printed(arr(im), 471, 1.0, halo=7, halo_a=0.6, rough=0.4, chips=0.45), OUT + "rail.webp", (800, 73), 88)
    im, d = canvas(200, 300)
    d.polygon([(100, 282), (54, 168), (84, 184), (84, 26), (116, 26), (116, 184), (146, 168)], fill=255)
    save(printed(arr(im), 475, 1.4, halo=8, rough=0.3, chips=0.3), OUT + "thumb.webp", (60, 90), 92)
    im, d = canvas(256, 256)
    d.polygon([(26, 16), (212, 128), (126, 138), (74, 214)], fill=255)
    save(printed(arr(im), 477, 1.6, halo=8, halo_a=0.9, rough=0.35, chips=0.25), OUT + "cursor.png", (40, 40))


# ------------------------------------------------------------------ air
@art
def air():
    W, H = 1600, 600
    f = fbm(W, H, 420, 501, 5, wrap=True, cell_y=210)
    y = np.linspace(0, 1, H)[:, None]
    a = np.clip((f - 0.40) * 2.2, 0, 1) * step(y, 0.02, 0.6) * step(1 - y, 0.0, 0.25)
    save(rgba(a * 0.42, np.array([0.62, 0.60, 0.56])), OUT + "fog.webp", None, 60)
    S = 1024
    im = Image.new("L", (S, S))
    d = ImageDraw.Draw(im)
    rng = np.random.default_rng(510)
    for _ in range(95):
        x, y, r = rng.uniform(12, S - 12), rng.uniform(12, S - 12), rng.gamma(2, 0.75)
        t = rng.uniform(0, 3.1)
        d.polygon([(x + math.cos(t + q) * r * (1.5 if i % 2 else 0.9), y + math.sin(t + q) * r) for i, q in enumerate((0, 1.2, 2.6, 4.1, 5.3))], fill=int(rng.uniform(70, 235)))
    save(rgba(blur(arr(im), 0.7), np.array([0.80, 0.76, 0.70])), OUT + "ash.webp", None, 70)


# ------------------------------------------------------------------ the villagers
@art
def folk():
    """Seven busts told apart by what they carry; rows: bone, tallow (still out), blood (attacked)."""
    S = 320

    def bust(extra=None, cutter=None, head=(112, 78, 208, 200)):
        im, d = canvas(S, S)
        d.ellipse((62, 214, 258, 440), fill=255)
        d.rectangle((140, 180, 180, 232), fill=255)
        d.ellipse(head, fill=255)
        if extra:
            extra(d)
        c_im, c = canvas(S, S)
        if cutter:
            cutter(c)
        return arr(im) * (1 - arr(c_im))

    def fletcher(d):
        d.polygon([(100, 118), (112, 70), (160, 50), (212, 74), (232, 122), (160, 104)], fill=255)
        d.polygon([(196, 92), (226, 20), (262, 4), (258, 48), (214, 104)], fill=255)

    def healer(d):
        d.ellipse((94, 58, 226, 206), fill=255)
        d.polygon([(104, 170), (84, 236), (160, 214), (236, 236), (216, 170)], fill=255)

    def farmer(d):
        d.ellipse((42, 86, 278, 130), fill=255)
        d.polygon([(110, 104), (122, 44), (198, 44), (210, 104)], fill=255)

    def cowherd(d):
        d.polygon([(98, 116), (108, 74), (160, 60), (214, 78), (250, 116), (160, 110)], fill=255)
        d.line((276, 316, 276, 90), fill=255, width=14)
        d.arc((222, 38, 283, 118), 170, 370, fill=255, width=14)

    def woodcutter(d):
        d.polygon([(108, 140), (212, 140), (204, 210), (160, 250), (116, 210)], fill=255)
        d.line((286, 316, 246, 74), fill=255, width=14)
        d.polygon([(238, 62), (252, 60), (262, 116), (214, 138), (204, 78)], fill=255)

    def carrier(d):
        d.ellipse((138, 46, 182, 90), fill=255)
        d.line((14, 226, 160, 206), fill=255, width=16)
        d.line((160, 206, 306, 226), fill=255, width=16)
        for x in (26, 294):
            d.line((x, 226, x, 262), fill=255, width=7)
            d.polygon([(x - 25, 262), (x + 25, 262), (x + 19, 312), (x - 19, 312)], fill=255)

    def lamplighter(d):
        # loose hair, a plait over the shoulder, a wreath of flowers, a lantern on its pole
        d.ellipse((106, 60, 214, 198), fill=255)
        for i, (x, y) in enumerate(((116, 178), (108, 202), (113, 226), (107, 250), (111, 272))):
            r = 17 - i * 1.6
            d.ellipse((x - r, y - r, x + r, y + r), fill=255)
        for i in range(7):
            t = math.radians(-160 + i * 23.4)
            x, y, r = 160 + 62 * math.cos(t), 104 + 50 * math.sin(t), 14 if i % 2 else 17
            for k in range(5):
                q = t + k * math.tau / 5
                d.ellipse((x + math.cos(q) * r * 0.7 - r * 0.55, y + math.sin(q) * r * 0.7 - r * 0.55, x + math.cos(q) * r * 0.7 + r * 0.55, y + math.sin(q) * r * 0.7 + r * 0.55), fill=255)
        d.arc((254, 128, 294, 172), 180, 360, fill=255, width=8)
        d.polygon([(250, 166), (274, 146), (298, 166)], fill=255)
        d.rectangle((252, 164, 296, 226), fill=255)
        d.rectangle((246, 222, 302, 236), fill=255)
        d.line((274, 232, 274, 316), fill=255, width=13)

    def wreathed(c):
        c.arc((108, 62, 212, 180), 196, 344, fill=255, width=8)
        for i in range(7):
            t = math.radians(-160 + i * 23.4)
            x, y = 160 + 62 * math.cos(t), 104 + 50 * math.sin(t)
            c.ellipse((x - 5, y - 5, x + 5, y + 5), fill=255)
        for y in (194, 218, 242, 264):
            c.line((92, y - 5, 110, y + 4, 127, y - 5), fill=255, width=6)
        c.ellipse((263, 178, 285, 214), fill=255)

    def line(*pts, w=9):
        return lambda c: c.line(pts, fill=255, width=w)

    figs = [
        bust(fletcher, line((96, 128), (160, 114), (236, 132))),
        bust(healer, lambda c: c.arc((118, 88, 202, 208), 150, 390, fill=255, width=9)),
        bust(farmer, line((40, 134), (160, 142), (280, 134))),
        bust(cowherd, line((94, 126), (160, 119), (252, 127))),
        bust(woodcutter, line((104, 146), (134, 160), (160, 152), (186, 160), (216, 146))),
        bust(carrier, line((74, 236), (160, 222), (246, 236))),
        bust(lamplighter, wreathed),
    ]
    rows = []
    for color, dark in (
        (BONE, BONE_D),
        (np.array([1.0, 0.76, 0.38], np.float32), np.array([0.86, 0.50, 0.16], np.float32)),
        (np.array([1.0, 0.36, 0.24], np.float32), np.array([0.72, 0.10, 0.06], np.float32)),
    ):
        rows.append(np.concatenate([printed(m, 601 + i, 1.5, color=color, dark=dark, halo=9, halo_a=0.9, rough=0.35, chips=0.28) for i, m in enumerate(figs)], 1))
    save(np.concatenate(rows, 0), OUT + "folk.webp", (784, 336), 90)
    im, d = canvas(S, 150)
    d.line((16, 134, 160, 24), fill=255, width=17)
    d.line((160, 24, 304, 134), fill=255, width=17)
    d.rectangle((216, 18, 240, 74), fill=255)
    save(printed(arr(im), 621, 1.4, halo=8, halo_a=0.8, rough=0.35, chips=0.3), OUT + "gable.webp", (112, 53), 90)
    im, d = canvas(S, S)
    for a, b in (((30, 52), (286, 280)), ((292, 40), (36, 290))):
        n = 40
        for i in range(n):
            t = i / (n - 1)
            w = 15 * math.sin(math.pi * (0.12 + 0.8 * t)) + 3
            x, y = a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t
            d.ellipse((x - w, y - w, x + w, y + w), fill=255)
    save(printed(arr(im), 631, 1.4, color=np.array([0.80, 0.11, 0.07], np.float32), dark=BLOOD, halo=7, halo_a=0.8, rough=0.55, chips=0.35), OUT + "cross.webp", (112, 112), 90)
