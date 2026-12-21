"""Builds the worn display face from an OFL serif: python3 make_font.py <in.ttf> <out.woff2> <name>
Every outline is rastered, eroded like old letterpress, traced back to a contour; metrics and kerning stay."""
import sys, os
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from fontTools.ttLib import TTFont
from fontTools import subset
from fontTools.pens.ttGlyphPen import TTGlyphPen

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ink import blur, wear

SRC, OUT, NAME = sys.argv[1:4]
CHARS = "".join(map(chr, range(32, 127))) + "’–—·×"
PX = 420


def trace(a):
    """Marching squares at 0.5; returns closed loops with the inside on a constant side."""
    b = a >= 0.5
    idx = b[:-1, :-1] * 8 + b[:-1, 1:] * 4 + b[1:, 1:] * 2 + b[1:, :-1] * 1
    # edges: 0 top 1 right 2 bottom 3 left; segments run with ink on the right
    SEG = {1: [(3, 2)], 2: [(2, 1)], 3: [(3, 1)], 4: [(1, 0)], 5: [(3, 0), (1, 2)], 6: [(2, 0)], 7: [(3, 0)],
           8: [(0, 3)], 9: [(0, 2)], 10: [(0, 1), (2, 3)], 11: [(0, 1)], 12: [(1, 3)], 13: [(1, 2)], 14: [(2, 3)]}
    nxt = {}

    def pt(y, x, e):
        def f(p, q):
            return (0.5 - p) / (q - p)
        if e == 0:
            return ("h", y, x), (x + f(a[y, x], a[y, x + 1]), y)
        if e == 2:
            return ("h", y + 1, x), (x + f(a[y + 1, x], a[y + 1, x + 1]), y + 1)
        if e == 3:
            return ("v", y, x), (x, y + f(a[y, x], a[y + 1, x]))
        return ("v", y, x + 1), (x + 1, y + f(a[y, x + 1], a[y + 1, x + 1]))

    pos = {}
    ys, xs = np.nonzero((idx > 0) & (idx < 15))
    for y, x in zip(ys.tolist(), xs.tolist()):
        for s, e in SEG[int(idx[y, x])]:
            ks, ps = pt(y, x, s)
            ke, pe = pt(y, x, e)
            pos[ks], pos[ke] = ps, pe
            nxt[ks] = ke
    loops = []
    while nxt:
        k0, k = next(iter(nxt.items()))
        del nxt[k0]
        loop = [pos[k0]]
        while k != k0 and k in nxt:
            loop.append(pos[k])
            k = nxt.pop(k)
        loops.append(loop)
    return loops


def rdp(p, eps):
    if len(p) < 3:
        return p
    a, b = np.array(p[0]), np.array(p[-1])
    q = np.array(p)
    d = b - a
    n = np.hypot(*d)
    dist = np.hypot(*(q - a).T) if n < 1e-6 else np.abs(d[0] * (q[:, 1] - a[1]) - d[1] * (q[:, 0] - a[0])) / n
    i = int(dist.argmax())
    if dist[i] <= eps:
        return [p[0], p[-1]]
    return rdp(p[: i + 1], eps)[:-1] + rdp(p[i:], eps)


font = TTFont(SRC)
o = subset.Options(layout_features=["kern", "liga"], hinting=False, name_IDs=[0, 1, 2, 3, 4, 6, 13, 14])
s = subset.Subsetter(o)
s.populate(text=CHARS)
s.subset(font)
upm = font["head"].unitsPerEm
pil = ImageFont.truetype(SRC, PX)
glyf, cmap = font["glyf"], font.getBestCmap()
done = {}
for i, (cp, g) in enumerate(sorted(cmap.items())):
    if g in done or glyf[g].numberOfContours == 0:
        continue
    pad = 24
    x0, y0, x1, y1 = pil.getbbox(chr(cp), anchor="ls")
    w, h = x1 - x0 + 2 * pad, y1 - y0 + 2 * pad
    im = Image.new("L", (w, h))
    ImageDraw.Draw(im).text((pad - x0, pad - y0), chr(cp), font=pil, fill=255, anchor="ls")
    a = wear(np.minimum(1, blur(np.asarray(im, np.float32) / 255, 1.5) * 1.35), 100 + i, unit=1.0, rough=0.42, chips=0.62, soft=0.3)
    pen = TTGlyphPen(None)
    k = upm / PX
    for loop in trace(a):
        q = np.array(loop)
        area = abs(np.dot(q[:, 0], np.roll(q[:, 1], 1)) - np.dot(q[:, 1], np.roll(q[:, 0], 1))) / 2
        if area < 10:
            continue
        half = len(loop) // 2
        pts = rdp(loop[: half + 1], 0.55)[:-1] + rdp(loop[half:] + loop[:1], 0.55)[:-1]
        pts = [(round((x - pad + x0) * k), round((pad - y0 - y) * k)) for x, y in pts]
        if len(pts) < 3:
            continue
        pen.moveTo(pts[0])
        for p in pts[1:]:
            pen.lineTo(p)
        pen.closePath()
    lsb = font["hmtx"][g]
    done[g] = True
    glyf[g] = pen.glyph()
    glyf[g].recalcBounds(glyf)
    font["hmtx"][g] = (lsb[0], getattr(glyf[g], "xMin", 0))
for n in font["name"].names:
    if n.nameID in (1, 4):
        n.string = NAME
    if n.nameID in (3, 6):
        n.string = NAME.replace(" ", "") + "-Regular"
font.flavor = "woff2"
font.save(OUT)
print(OUT, os.path.getsize(OUT) // 1024, "KB", len(done), "glyphs")
