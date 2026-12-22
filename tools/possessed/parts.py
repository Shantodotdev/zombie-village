"""Teeth, gums, eyes, nails and torn flesh of the possessed woman: small meshes made from nothing."""
from common import *

SKIN, EYE, TOOTH, TONGUE, GUM, NAIL, SHRED = range(7)


class Part:
    """A mesh with one bone and one kind, collected and joined later."""

    def __init__(self):
        self.V, self.F, self.UV, self.bone, self.kind, self.tone, self.n = [], [], [], [], [], [], 0

    def add(self, V, F, UV, bone, kind, tone=.5):
        """UV in metres, one for each corner of each face."""
        V = np.asarray(V, float); self.V.append(V); self.F += [tuple(int(i) + self.n for i in f) for f in F]; self.UV += UV
        self.bone += [bone] * len(V); self.kind += [kind] * len(V); self.tone += list(np.broadcast_to(tone, len(V))); self.n += len(V)

    def grid(self, G, bone, kind, tone=.5, closed=False, cap=False, uv0=(0, 0), flip=False):
        """Rows of points; `closed`: every row is a ring."""
        G = np.asarray(G, float); r, c = G.shape[:2]; V = G.reshape(-1, 3); F, UV = [], []
        w = np.linalg.norm(np.diff(G, axis=1, append=G[:, :1]), axis=2).mean(0); u = np.concatenate([[0], np.cumsum(w)]); h = np.linalg.norm(np.diff(G, axis=0), axis=2).mean(1); v = np.concatenate([[0], np.cumsum(h)])
        for i in range(r - 1):
            for j in range(c if closed else c - 1):
                k = (j + 1) % c; f = (i * c + j, i * c + k, (i + 1) * c + k, (i + 1) * c + j); q = [(u[j], v[i]), (u[j + 1], v[i]), (u[j + 1], v[i + 1]), (u[j], v[i + 1])]
                if flip: f, q = f[::-1], q[::-1]
                F.append(f); UV.append([(a + uv0[0], b + uv0[1]) for a, b in q])
        if cap:
            f = [(r - 1) * c + j for j in range(c)]; m = G[-1].mean(0); e = G[-1] - m; a = e[0] / (np.linalg.norm(e[0]) + 1e-9); b = e[c // 4] - a * (e[c // 4] @ a); b /= np.linalg.norm(b) + 1e-9
            q = [(x @ a + u[-1] * .5, v[-1] + x @ b + .006) for x in e]
            if flip: f, q = f[::-1], q[::-1]
            F.append(tuple(f)); UV.append([(x + uv0[0], y + uv0[1]) for x, y in q])
        t = tone if np.ndim(tone) == 0 else np.repeat(tone, c); self.add(V, F, UV, bone, kind, t)

    def mesh(self, name, uvname, bones):
        me = bpy.data.meshes.new(name); me.from_pydata(np.concatenate(self.V).tolist(), [], self.F); ob = bpy.data.objects.new(name, me); bpy.context.collection.objects.link(ob)
        lay = me.uv_layers.new(name=uvname); lay.data.foreach_set("uv", np.array([x for f in self.UV for p in f for x in p], np.float32))
        attr(me, "kind", self.kind); attr(me, "tone", self.tone)
        for b in set(self.bone): ob.vertex_groups.new(name=b).add([i for i, x in enumerate(self.bone) if x == b], 1.0, "REPLACE")
        me.polygons.foreach_set("use_smooth", np.ones(len(me.polygons), bool)); return ob


def arch(front, side, depth, n=200):
    """Half a dental arch from the middle to the back: points (x, y) and their places along it."""
    t = np.linspace(0, 1, n); x = side * np.sin(t * np.pi / 2) ** .92; y = front + depth * (1 - np.cos(t * np.pi / 2) ** 1.15) * .55 + depth * .45 * t ** 1.6
    p = np.stack([x, y], 1); s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))]); return p, s


#        width  depth  length  kind
TEETH = [(8.4, 6.6, 11.0, "i"), (6.6, 6.2, 9.8, "i"), (7.6, 7.6, 11.8, "c"), (6.9, 8.4, 9.2, "p"), (6.8, 8.6, 8.4, "p"), (9.8, 10.2, 7.4, "m"), (9.4, 10.0, 6.6, "m")]


def teeth(part, place, upper, rng, front, side, depth, z0, missing=(), broken=(), long=1.0):
    """One row of teeth with its gum. `place` moves points from where the jaw is shut to where it is now."""
    d = -1 if upper else 1; p, s = arch(front, side, depth); k = 1.0 if upper else .86; gum = []
    for sg in (1, -1):
        at = .0002
        for i, (w, dp, ln, kind) in enumerate(TEETH):
            w, dp, ln = w * k * 1e-3, dp * k * 1e-3, ln * 1e-3 * long * rng.uniform(.9, 1.12)
            if not upper and i < 2: w *= .82
            c = at + w / 2; at += w + rng.uniform(.0001, .0009)
            x, y = np.interp(c, s, p[:, 0]) * sg, np.interp(c, s, p[:, 1]); e = 1e-3
            tx, ty = np.interp(c + e, s, p[:, 0]) - np.interp(c - e, s, p[:, 0]), np.interp(c + e, s, p[:, 1]) - np.interp(c - e, s, p[:, 1]); t = np.array([tx * sg, ty, 0]) * sg; t /= np.linalg.norm(t)
            o = np.array([t[1], -t[0], 0.]) ; o = o if o @ [x, -.05, 0] > 0 or o[1] < 0 else -o                      # outwards
            o = o if (o[1] < 0 or o[0] * sg > .5) else -o
            tw = rng.normal(0, .10); t, o = t * np.cos(tw) + o * np.sin(tw), o * np.cos(tw) - t * np.sin(tw); lean = rng.normal(.04, .06); slip = rng.normal(0, .0006)
            gone = (sg * (i + 1)) in missing
            gum.append((sg * c, np.array([x, y, z0]), o, w))
            if gone: continue
            stump = (sg * (i + 1)) in broken; ln = ln * (.42 if stump else 1); seg = 8; rows, tone = [], []
            for h, sw, sd in ((-.10, .74, .70), (.22, .90, .92), (.62, 1.0, .80 if kind in "ic" else 1.0), (.93, .97 if kind == "i" else .55 if kind == "c" else .92, .34 if kind in "ic" else .84), (1.0, .88 if kind == "i" else .22 if kind == "c" else .66, .16 if kind == "i" else .2 if kind == "c" else .5)):
                ring = []
                for a in range(seg):
                    th = 2 * np.pi * (a + .5) / seg; cx, cy = np.cos(th), np.sin(th); q = .72; cx, cy = np.sign(cx) * abs(cx) ** q, np.sign(cy) * abs(cy) ** q
                    z = z0 + slip + d * ln * h
                    if h > .9: z += d * rng.normal(0, .0016 if stump else .00035) + (d * .0009 * (-1) ** a if kind in "pm" else 0)
                    ring.append(np.array([x, y, z]) + t * cx * w * .5 * sw + o * (cy * dp * .5 * sd + lean * ln * h))
                rows.append(ring); tone.append(h if not stump else h * .5)
            part.grid(place(np.array(rows).reshape(-1, 3)).reshape(len(rows), seg, 3), "head", TOOTH, np.array(tone), closed=True, cap=True, flip=not upper)
    # the gum: a rounded band, drawn up between the teeth and shrunk away from them
    gum.sort(key=lambda g: g[0]); rows, tone = [], []
    for i, (c, q, o, w) in enumerate(gum):
        for m in ((0, 1), (.5, 0)) if i + 1 < len(gum) else ((0, 1),):
            if m[0]: n2 = gum[i + 1]; q_, o_ = (q + n2[1]) / 2, (o + n2[2]); o_ = o_ / np.linalg.norm(o_)
            else: q_, o_ = q, o
            tip = .0017 if m[0] else -.0006; up = np.array([0, 0, d]); r = .0050 if m[0] == 0 else .0043
            rows.append([q_ + o_ * r * .9 - up * .012, q_ + o_ * r * 1.12 - up * .0045, q_ + o_ * r * .95 + up * (tip - .0012), q_ + o_ * .0012 + up * tip, q_ - o_ * r * .95 + up * (tip - .0012), q_ - o_ * r * 1.2 - up * .009]); tone.append(m[0])
    part.grid(place(np.array(rows).reshape(-1, 3)).reshape(len(rows), 6, 3), "head", GUM, np.array(tone), flip=upper)


def eye(part, c, r, look):
    """The front of an eyeball, turned to `look`; the cornea bulges a little."""
    look = np.array(look, float); look /= np.linalg.norm(look); a = np.cross(look, [0, 0, 1]); a /= np.linalg.norm(a); b = np.cross(a, look); rows = []; seg = 20
    for th in np.radians([4, 12, 21, 27, 38, 54, 74, 96]):
        bulge = .0011 * np.clip(1 - (np.degrees(th) / 27) ** 2, 0, 1)
        rows.append([c + (r + bulge) * (look * np.cos(th) + np.sin(th) * (a * np.cos(p) + b * np.sin(p))) for p in np.linspace(0, 2 * np.pi, seg, endpoint=False)])
    G = np.array(rows); V = G.reshape(-1, 3); F, UV = [], []; ths = np.array([4, 12, 21, 27, 38, 54, 74, 96]) / 90 * r * 1.35
    q = lambda i, j: (ths[i] * np.cos(2 * np.pi * j / seg), ths[i] * np.sin(2 * np.pi * j / seg))
    for i in range(len(rows) - 1):
        for j in range(seg): k = (j + 1) % seg; F.append((i * seg + j, (i + 1) * seg + j, (i + 1) * seg + k, i * seg + k)[::-1]); UV.append([q(i, j), q(i + 1, j), q(i + 1, k), q(i, k)][::-1])
    F.append(tuple(range(seg))[::1]); UV.append([q(0, j) for j in range(seg)])
    part.add(V, F, UV, "head", EYE, np.repeat(np.array([4, 12, 21, 27, 38, 54, 74, 96]) / 96, seg))


def nail(part, root, ax, up, w, ln, past, bone, rng, curl=.25):
    """A nail from `root` along the finger, `past` metres beyond the tip, grown long and broken off ragged."""
    sd = np.cross(ax, up); sd /= np.linalg.norm(sd); up = np.cross(sd, ax); nw, nl = 5, 5; top, tone = [], []; rag = rng.uniform(-1, .3, nw) * .0022
    for i in range(nl):
        t = i / (nl - 1); row = []
        for j in range(nw):
            x = (j / (nw - 1) - .5) * 2; l = t * (ln + past) + (rag[j] if i == nl - 1 else 0); nar = 1 - .38 * max(0, t - .5) * 2 * (1 if past > .004 else .3)
            row.append(root + ax * l + sd * x * w * .5 * nar + up * (.0012 - x * x * w * .30 - curl * max(0, l - ln * .6) ** 2 / .008 + .0010 * min(t * 4, 1)))
        top.append(row); tone.append(t)
    top = np.array(top); part.grid(top, bone, NAIL, np.array(tone)); part.grid(top[2:] - up * .0009, bone, NAIL, np.array(tone[2:]) * .2, flip=True)


def shred(part, a, b, mid, r, rng):
    """A string of flesh from a to b, sagging through mid."""
    rows = []; tone = []
    for t in np.linspace(0, 1, 5):
        c = (1 - t) ** 2 * a + 2 * t * (1 - t) * mid + t * t * b; d = (b - a) / np.linalg.norm(b - a); x = np.cross(d, [0, 1, .2]); x /= np.linalg.norm(x); y = np.cross(d, x); rr = r * (.45 + .55 * (2 * t - 1) ** 4 + rng.uniform(0, .2))
        rows.append([c + rr * (x * np.cos(q) + y * np.sin(q)) for q in np.linspace(0, 2 * np.pi, 5, endpoint=False)]); tone.append(t)
    part.grid(np.array(rows), "head", SHRED, np.array(tone), closed=True)
