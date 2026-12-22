"""
The possessed woman, stage 2: death. The jaw is wrenched open and out of line, the flesh is drawn in between the bones,
then the mesh is made fine and ribs, spine, shoulder blades, collar bones, tendons, joints and veins are raised from it.
Saves <work>/sculpt.blend: "high" (about 215 000 points, with masks as attributes) and "low" (the same forms, few triangles).

  blender -b --python tools/possessed/sculpt.py -- <work> [look]
"""
import os, sys; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *
from collections import deque
import bmesh, heapq
sys.path.insert(0, os.path.join(HERE, "..", "villagers"))
import noise3

A = args(); WORK = A[0]
bpy.ops.wm.open_mainfile(filepath=f"{WORK}/base.blend")
body = bpy.data.objects["body"]; rig = bpy.data.objects["Armature"]
H = {b.name: np.array(b.head_local) for b in rig.data.bones}; Tl = {b.name: np.array(b.tail_local) for b in rig.data.bones}
BONES = [b.name for b in rig.data.bones]
N0 = 13380
P = co(body.data); E = edges(body.data); n = len(P)
rng = np.random.default_rng(7)

EYE = {"l": np.array([.0293, -.1187, 1.5445]), "r": np.array([-.0293, -.1187, 1.5445])}
RANGE = {"eye_l": (14598, 14670), "eye_r": (14670, 14742), "upper": (15060, 15128), "lower": (14992, 15060), "tongue": (13380, 13606)}

# ---------------------------------------------------------------- on the coarse mesh
G = weights(body, ["lips", "nipple", "nippleTip", "scalp", "ears", "fingernails", "toenails"]) > .5
lips = G[:, 0]
adj = [[] for _ in range(n)]
for a, c in E: adj[a].append(c); adj[c].append(a)
seen = np.zeros(n, bool); top = int(np.argmax(P[:N0, 2])); seen[top] = True; q = deque([top])
while q:
    for u in adj[q.popleft()]:
        if not seen[u] and not lips[u]: seen[u] = True; q.append(u)
cavity = ~seen & ~lips; cavity[N0:] = False

# under the gown there is nothing to see: plain, smooth forms
plain = smooth(E, n, (G[:, 1] | G[:, 2]).astype(float), 4, .8); plain = np.clip(plain * 3, 0, 1)
crotch = np.exp(-(((P[:, 0]) / .035) ** 2 + ((P[:, 1] + .03) / .09) ** 2 + ((P[:, 2] - .83) / .06) ** 2)); crotch[N0:] = 0
soft = np.clip(plain + ss(.2, .6, crotch), 0, 1)[:, None]
P = P + soft * (smooth(E, n, P, 40, .6) - P)
# hardly any flesh left on the chest
for s in (1, -1):
    d = np.sqrt(((P[:, 0] - s * .085) / .06) ** 2 + ((P[:, 2] - 1.185) / .06) ** 2); m = (P[:, 1] < -.07) & (P[:, 2] < 1.3)
    P[:, 1] += m * .010 * np.exp(-d ** 2)

# where neck and shoulder meet the starved forms fold over: smooth them out
k = np.exp(-(((np.abs(P[:, 0]) - .078) / .045) ** 2 + ((P[:, 2] - 1.372) / .035) ** 2)); k[N0:] = 0; k = (np.clip(k * 1.6, 0, 1) * (P[:, 1] > -.06))[:, None]
P = P + k * (smooth(E, n, P, 60, .6) - P)

# the jaw: turned about its joint, a little sideways as well, so that it hangs crooked
TMJ = np.array([0, -.045, 1.507])
r = P - TMJ; ang = np.degrees(np.arctan2(r[:, 2], -r[:, 1]))                       # 0 straight ahead, -90 straight down
head = weights(body, ["head", "neck_01"]); isface = ss(1.372, 1.412, P[:, 2]) * ss(-.012, -.05, P[:, 1])
w = ss(-19, -34, ang) * (1 - ss(-80, -118, ang)) * isface
w[RANGE["lower"][0]:RANGE["lower"][1]] = 1; w[RANGE["upper"][0]:RANGE["upper"][1]] = 0
a, b = RANGE["tongue"]; w[a:b] = ss(-.055, -.085, P[a:b, 1]) * .45 + .6
for g in ("eye_l", "eye_r"): w[slice(*RANGE[g])] = 0
w = np.where(np.arange(n) < N0, smooth(E, n, w, 3, .5), w)
JAW = np.radians(15)


def swing(Q, w):
    """Jaw movement of points Q with weights w."""
    th = JAW * w; c, s = np.cos(th), np.sin(th); d = Q - TMJ
    y = d[:, 1] * c - d[:, 2] * s; z = d[:, 1] * s + d[:, 2] * c
    # positive turn moves what is in front (-y) down
    out = Q.copy(); out[:, 1] = TMJ[1] + d[:, 1] * c - d[:, 2] * s; out[:, 2] = TMJ[2] + d[:, 1] * s + d[:, 2] * c
    out[:, 0] += w * .0055 * np.clip(-d[:, 1] / .08, 0, 1)
    return out


P = swing(P, w)
jaw_w = w.copy()

# corners of the mouth torn far back into the cheeks
lipP = P[lips]
for s in (1, -1):
    i = np.argmax(lipP[:, 0] * s); c = lipP[i].copy()
    d = np.array([s * .55, .80, .10 if s > 0 else .25]); d /= np.linalg.norm(d)
    k = np.exp(-(np.linalg.norm((P - c) * [1, 1, 1.15], axis=1) / .0205) ** 2) * isface
    k[RANGE["upper"][0]:RANGE["upper"][1]] = 0; k[RANGE["lower"][0]:RANGE["lower"][1]] = 0; k[RANGE["tongue"][0]:RANGE["tongue"][1]] = 0
    P += k[:, None] * d * (.017 if s > 0 else .013)
# the inside of the mouth must stay inside the cheeks
hop = np.full(n, 99); q = deque(np.nonzero(lips)[0]); hop[lips] = 0
while q:
    v = q.popleft()
    for u in adj[v]:
        if cavity[u] and hop[u] > hop[v] + 1: hop[u] = hop[v] + 1; q.append(u)
k = np.where(cavity, np.clip(hop / 3, 0, 1), 0)
P[:, 0] *= 1 - .36 * k
P[:, 1] += k * .004

# limbs: skin over bone. The flesh goes, the joints stay.
Wb = weights(body, BONES); dom = Wb.argmax(1)


def shrink(a, b, bones, prof, off=(0, 0, 0)):
    """Draw in what belongs to `bones` towards the line a-b; prof: (place along the line, factor)."""
    global P
    m = Wb[:, [BONES.index(x) for x in bones]].sum(1); d = b - a; L = d @ d
    t = (P - a) @ d / L; axis = a + np.array(off) + t[:, None] * d
    f = np.interp(t, [p[0] for p in prof], [p[1] for p in prof])
    f = 1 + (f - 1) * ss(.0, .8, m)
    P = np.where((m > .02)[:, None], axis + (P - axis) * f[:, None], P)


for s in "lr":
    shrink(H["upperarm_" + s], H["lowerarm_" + s], ["upperarm_" + s], [(-.1, 1), (.08, .96), (.3, .74), (.65, .70), (.88, .9), (1, 1.02)])
    shrink(H["lowerarm_" + s], H["hand_" + s], ["lowerarm_" + s], [(0, 1.02), (.12, .92), (.35, .78), (.7, .78), (.92, .98), (1, 1.05)])
    shrink(H["thigh_" + s], H["calf_" + s], ["thigh_" + s], [(-.1, 1.04), (.08, 1.03), (.25, .90), (.45, .77), (.7, .72), (.88, .88), (1, 1)], (0, .004, 0))
    shrink(H["calf_" + s], H["foot_" + s], ["calf_" + s], [(0, 1), (.12, .92), (.35, .72), (.7, .78), (.92, 1), (1, 1.03)], (0, .006, 0))
    for f in ("index", "middle", "ring", "pinky", "thumb"):
        for j in (1, 2, 3):
            b0 = f"{f}_0{j}_{s}"; z = [(0, 1.08), (.25, .82), (.6, .78), (.85, .95), (1, 1.08)] if j < 3 else [(0, 1.08), (.3, .85), (.7, .85), (1, .8)]
            shrink(H[b0], Tl[b0], [b0], z)
# the belly has fallen in under the ribs
m = np.exp(-((P[:, 0] / .085) ** 2) - ((P[:, 2] - 1.03) / .075) ** 2) * ss(-.02, -.08, P[:, 1]); m[N0:] = 0
P[:, 1] += .034 * m
m = np.exp(-(((np.abs(P[:, 0]) - .115) / .04) ** 2) - ((P[:, 2] - 1.02) / .065) ** 2) * (np.abs(P[:, 0]) < .2); m[N0:] = 0
P[:, 0] -= np.sign(P[:, 0]) * .010 * m
set_co(body.data, P)

# ---------------------------------------------------------------- the fine mesh
hi = body.copy(); hi.data = body.data.copy(); hi.name = "high"; bpy.context.collection.objects.link(hi)
for m in list(hi.modifiers): hi.modifiers.remove(m)
attr(hi.data, "cavity", cavity); attr(hi.data, "jaw", jaw_w)
for i, g in ((0, "lips"), (3, "scalp"), (4, "ears"), (5, "nails")): attr(hi.data, "m_" + g, G[:, i] | (G[:, 6] if g == "nails" else False))
bm = bmesh.new(); bm.from_mesh(hi.data); bm.verts.ensure_lookup_table()
bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.index >= N0], context="VERTS"); bm.to_mesh(hi.data); bm.free()
modifier(hi, "SUBSURF", levels=1, uv_smooth="PRESERVE_BOUNDARIES")
mid = hi.copy(); mid.data = hi.data.copy(); mid.name = "mid"; bpy.context.collection.objects.link(mid); N1 = len(mid.data.vertices)
modifier(hi, "SUBSURF", levels=1, uv_smooth="PRESERVE_BOUNDARIES")
me = hi.data; P = co(me); E = edges(me); n = len(P); print("HIGH", n)
hi.data.polygons.foreach_set("use_smooth", np.ones(len(me.polygons), bool))
NRM = smooth(E, n, normals(me), 6, .5); NRM /= np.linalg.norm(NRM, axis=1, keepdims=True)
cav = get_attr(me, "cavity") > .3; ears = smooth(E, n, get_attr(me, "m_ears"), 3)
Wb = weights(hi, BONES)
W_ = lambda *b: Wb[:, [BONES.index(x) for x in b]].sum(1)
D = np.zeros(n)                      # movement along the normal
MASK = {k: np.zeros(n) for k in ("bone", "hollow", "vein", "tear", "knuckle", "socket")}
AX, SX = np.abs(P[:, 0]), np.sign(P[:, 0])
M = np.stack([AX, P[:, 1], P[:, 2]], 1)          # everything on the left side
MN = np.stack([NRM[:, 0] * SX, NRM[:, 1], NRM[:, 2]], 1)
back, front = ss(.15, .6, NRM[:, 1]), ss(-.1, -.55, NRM[:, 1])
trunk = W_("pelvis", "spine_01", "spine_02", "spine_03", "clavicle_l", "clavicle_r", "neck_01")


def seg(Q, *pts):
    """Distance to a bent line and the place along it (0..1)."""
    best = np.full(len(Q), 9.); at = np.zeros(len(Q)); pts = [np.array(p, float) for p in pts]; L = [np.linalg.norm(b - a) for a, b in zip(pts, pts[1:])]; T = sum(L); s = 0
    for a, b, l in zip(pts, pts[1:], L):
        t = np.clip((Q - a) @ (b - a) / l ** 2, 0, 1); d = np.linalg.norm(Q - a - t[:, None] * (b - a), axis=1)
        m = d < best; best[m] = d[m]; at[m] = (s + t[m] * l) / T; s += l
    return best, at


def normals_of(Q):
    set_co(me, Q); return normals(me)


def bump(c, r, h, mask=1.0, Q=None):
    global D
    k = np.exp(-(np.linalg.norm((M if Q is None else Q) - np.array(c), axis=1) / r) ** 2) * mask; D += h * k; return k


def line(pts, r, h, mask=1.0, Q=None, taper=True):
    global D
    d, t = seg(M if Q is None else Q, *pts); k = np.exp(-(d / r) ** 2) * mask
    if taper: k = k * ss(0, .12, t) * ss(1, .88, t)
    D += h * k; return k



def snap(*pts, back=False):
    """These points brought onto the skin, keeping their place as seen from the front (or the back)."""
    ok = np.nonzero(((MN[:, 1] > .1) if back else (MN[:, 1] < .15)) & ~cav & (P[:, 2] > 1.1) & (M[:, 0] < .2))[0]
    out = [M[ok[np.argmin(np.hypot(M[ok, 0] - x, M[ok, 2] - z) + .02 * (M[ok, 1] if not back else -M[ok, 1]))]] for x, z in pts]
    return out


def nz(f, seed, o=3):
    return noise3.fbm(P.astype(np.float32), (f, f, f), seed, o)


# spine: every knob, and the furrows beside it
zs = [.93, .964, .998, 1.031, 1.063, 1.093, 1.121, 1.148, 1.174, 1.199, 1.223, 1.246, 1.269, 1.291, 1.313, 1.336, 1.362, 1.385, 1.405]
bk = back * (P[:, 2] > .88) * (P[:, 2] < 1.45) * trunk
D -= .0045 * np.exp(-((AX - .021) / .010) ** 2) * bk * ss(.88, .95, P[:, 2]) * ss(1.45, 1.36, P[:, 2])
for i, z in enumerate(zs):
    h = .0088 + .0035 * (z > 1.3) * (z < 1.4); j = rng.normal(0, .0009, 2)
    k = np.exp(-((P[:, 0] - j[0]) / .0075) ** 2 - ((P[:, 2] - z) / .0092) ** 2) * bk
    D += h * k; MASK["bone"] = np.maximum(MASK["bone"], k)
# ribs
cy = -.045; th = np.arctan2(AX / .115, (P[:, 1] - cy) / .08)                       # 0 back .. pi front
drop = .070 * ss(.15, 2.2, th) - .030 * ss(2.25, 3.0, th)
u = (P[:, 2] + drop - 1.075) / .0265
rb = .5 + .5 * np.cos(2 * np.pi * u); rb = rb ** .75
marg = np.where(th < 2.1, 1.005 + .035 * ss(1.2, 0, th), 1.005 + .135 * ss(2.1, 3.14, th))
cage = ss(marg - .004, marg + .014, P[:, 2]) * ss(1.315, 1.26, P[:, 2]) * trunk * ss(.012, .035, AX + .02 * (th > 1.5))
cage *= 1 - .55 * ss(1.24, 1.29, P[:, 2]) * (th > .9) * (th < 2.2)
D += cage * (.0085 * rb - .0055); MASK["bone"] = np.maximum(MASK["bone"], .7 * cage * rb); MASK["hollow"] = np.maximum(MASK["hollow"], cage * (1 - rb))
D += .004 * np.exp(-((P[:, 2] - marg) / .009) ** 2) * trunk * (P[:, 2] < 1.2) * (th > .5)      # edge of the cage
# shoulder blades, standing off like wings
sup, inf, acr = np.array([.052, 1.318]), np.array([.078, 1.178]), np.array([.150, 1.322])
Q2 = P[:, [0, 2]].copy(); Q2[:, 0] = AX


def half(a, b):
    d = (b - a) / np.linalg.norm(b - a); nn = np.array([-d[1], d[0]]); return (Q2 - a) @ nn


kk = 90.; sd = -np.log(np.exp(-kk * half(sup, inf)) + np.exp(-kk * half(inf, acr)) + np.exp(-kk * (half(acr, sup) + .004))) / kk + .003
blade = ss(-.004, .006, sd) * back * trunk
lift = .6 + .7 * ss(.05, .0, half(sup, inf)) + .5 * ss(1.26, 1.18, P[:, 2])
D += blade * (.0095 * lift - .8 * cage * (.0085 * rb - .0055)); D -= .0045 * np.exp(-((sd + .011) / .006) ** 2) * back * trunk * (P[:, 2] > 1.17) * ss(1.305, 1.28, P[:, 2]) * (AX > .02)
k = line(snap((.056, 1.286), (.10, 1.310), (.150, 1.330), back=True), .0085, .0075, ss(-.1, .3, NRM[:, 1]))
D -= blade * .004 * np.exp(-((np.interp(AX, [.05, .16], [1.255, 1.30]) - P[:, 2]) / .016) ** 2)
MASK["bone"] = np.maximum(MASK["bone"], np.maximum(k, .8 * blade * ss(.018, .0, np.abs(sd))))
# collar bones, the pits above and below, the notch of the throat, breast bone
up = ss(-.6, .1, NRM[:, 2])
k = line(snap((.014, 1.312), (.05, 1.318), (.095, 1.330), (.145, 1.336)), .0078, .0120, up); MASK["bone"] = np.maximum(MASK["bone"], k)
bump(snap((.055, 1.342))[0], .017, -.0080, up); bump(snap((.105, 1.308))[0], .020, -.007); line(snap((.03, 1.300), (.07, 1.304)), .008, -.004)
bump(snap((.001, 1.332))[0], .012, -.010); D += .003 * np.exp(-(AX / .012) ** 2) * front * ss(1.12, 1.16, P[:, 2]) * ss(1.32, 1.3, P[:, 2]) * trunk
bump((.160, -.028, 1.335), .014, .006); bump((.170, -.045, 1.300), .018, .003)
# neck: the straps of muscle, windpipe, cords under the jaw
nk = W_("neck_01", "head", "spine_03", "clavicle_l", "clavicle_r") * (P[:, 2] > 1.31) * (~cav)
k = line(snap((.012, 1.328), (.028, 1.375), (.042, 1.43)) + [np.array([.062, -.022, 1.49])], .0068, .0105, nk)
MASK["hollow"] = np.maximum(MASK["hollow"], line(snap((.034, 1.35), (.046, 1.39), (.054, 1.42)), .008, -.006, nk))
line([(.045, -.050, 1.335), (.045, -.030, 1.40), (.05, -.012, 1.45)], .006, .004, nk)
wp = np.exp(-(AX / .011) ** 2) * front * ss(1.33, 1.345, P[:, 2]) * ss(1.44, 1.42, P[:, 2]) * nk
D += wp * (.005 + .0012 * np.cos(2 * np.pi * P[:, 2] / .0085)); line(snap((.012, 1.345), (.019, 1.39)), .005, -.005, nk)
# hips
k = line([(.120, -.020, .975), (.128, -.065, .955), (.108, -.100, .925)], .013, .010, trunk + W_("thigh_l", "thigh_r")); MASK["bone"] = np.maximum(MASK["bone"], k)
bump((.032, .040, .925), .014, .004)

# limbs: joints, tendons, edges of bones, for both sides
for s, sg in (("l", 1), ("r", -1)):
    sh, el, wr = H["upperarm_" + s], H["lowerarm_" + s], H["hand_" + s]
    a1, a2 = (el - sh) / np.linalg.norm(el - sh), (wr - el) / np.linalg.norm(wr - el); out = a1 - a2; out /= np.linalg.norm(out); hinge = np.cross(a1, a2); hinge /= np.linalg.norm(hinge)
    arm = W_("upperarm_" + s, "lowerarm_" + s, "hand_" + s)
    for c, r_, h in ((el + out * .026 + a2 * .004, .0125, .0095), (el + hinge * .028, .012, .0055), (el - hinge * .028, .012, .0045)):
        k = bump(c, r_, h, arm, P); MASK["bone"] = np.maximum(MASK["bone"], k)
    bump(el + out * .020 + hinge * .016 + a2 * .01, .009, -.004, arm, P); bump(el + out * .020 - hinge * .016 + a2 * .01, .009, -.004, arm, P)
    MASK["bone"] = np.maximum(MASK["bone"], .6 * line([el + out * .02 + a2 * .03, el + out * .012 + a2 * .12, wr + out * .012 - a2 * .02], .0055, .0035, arm, P))
    # hand
    palm = np.cross(H["index_01_" + s] - wr, H["pinky_01_" + s] - wr) * sg; palm /= np.linalg.norm(palm); dors = -palm
    dn = ss(.0, .5, NRM @ dors)
    if abs((P[W_("hand_" + s) > .5].mean(0) - wr) @ dors) > 1: print("?")
    k = bump(wr - hinge * .0 + dors * .016 + (H["pinky_01_" + s] - H["index_01_" + s]) * .32, .0085, .006, arm, P); MASK["bone"] = np.maximum(MASK["bone"], k)
    hnd = W_(*[b for b in BONES if b.endswith("_" + s) and (b[:4] in ("hand", "inde", "midd", "ring", "pink", "thum", "lowe"))])
    for f in ("index", "middle", "ring", "pinky", "thumb"):
        j = [H[f"{f}_0{i}_{s}"] for i in (1, 2, 3)]; tip = Tl[f"{f}_03_{s}"]
        if f != "thumb":
            d, t = seg(P, wr + dors * .012 + (j[0] - wr) * .1, j[0] + dors * .010); kk = np.exp(-(d / .0034) ** 2) * dn * hnd * ss(0, .15, t)
            D += .0032 * kk; D -= .0022 * np.exp(-((d - .008) / .0035) ** 2) * dn * hnd * ss(0, .3, t); MASK["bone"] = np.maximum(MASK["bone"], .5 * kk)
        for i, (r_, h) in enumerate(((.0078, .0042), (.0062, .0026), (.005, .0018))):
            k = bump(j[i] + dors * (.008 if i == 0 else .006), r_, h, hnd, P); MASK["knuckle"] = np.maximum(MASK["knuckle"], k)
            if i:
                ax = (tip - j[0]); ax /= np.linalg.norm(ax); k = np.exp(-((P - j[i]) @ ax / .0035) ** 2 - (np.linalg.norm(P - j[i], axis=1) / .012) ** 2) * hnd; D += .0010 * k
    # legs
    hp, kn, an, bl = H["thigh_" + s], H["calf_" + s], H["foot_" + s], H["ball_" + s]; leg = W_("thigh_" + s, "calf_" + s, "foot_" + s, "ball_" + s)
    side = np.array([sg, 0, 0.]); fw = np.array([0, -1., 0])
    k = bump(kn + fw * .040 + [0, 0, .012], .0175, .0085, leg, P); MASK["bone"] = np.maximum(MASK["bone"], k)
    bump(kn + fw * .036 + [0, 0, -.030], .010, .005, leg, P)
    for q_ in (1, -1):
        bump(kn + fw * .026 + side * q_ * .026 + [0, 0, .010], .012, -.0065, leg, P); MASK["bone"] = np.maximum(MASK["bone"], .7 * bump(kn + side * q_ * .036 + [0, .004, .004], .015, .0055, leg, P))
        line([kn + side * q_ * .022 + [0, .026, .06], kn + side * q_ * .022 + [0, .034, 0], kn + side * q_ * .022 + [0, .026, -.05]], .0065, .0055, leg, P)
    line([kn + fw * .028 + [0, 0, -.05], kn * .5 + an * .5 + fw * .030 - side * .004, an + fw * .022 + [0, 0, .06]], .0065, .0045, leg, P)
    for q_, h in ((1, .0085), (-1, .0075)):
        k = bump(an + side * q_ * .030 + [0, .006, .012], .0115, h, leg, P); MASK["bone"] = np.maximum(MASK["bone"], k)
    line([an + [0, .040, .10], an + [0, .040, .02]], .007, .006, leg, P)
    for q_ in (1, -1): line([an + side * q_ * .016 + [0, .026, .09], an + side * q_ * .018 + [0, .026, .02]], .008, -.0055, leg, P)
    ft = W_("foot_" + s, "ball_" + s); topn = ss(.2, .7, NRM[:, 2])
    for i, x in enumerate((-.022, -.009, .004, .016, .028)):
        d, t = seg(P, an + fw * .03 + [sg * x * .35, 0, .022], bl + [sg * x, .0, .034 - .003 * i], bl + [sg * (x * 1.15), -.035, .018]); k = np.exp(-(d / .0036) ** 2) * topn * ft * ss(0, .15, t)
        D += .0036 * k; D -= .0018 * np.exp(-((d - .008) / .003) ** 2) * topn * ft; MASK["bone"] = np.maximum(MASK["bone"], .5 * k)

D *= ~cav
P = P + NRM * smooth(E, n, D, 1, .4)[:, None]

# ---------------------------------------------------------------- the face, by hand
HD = W_("head", "neck_01") * (~cav); AX = np.abs(P[:, 0]); M = np.stack([AX, P[:, 1], P[:, 2]], 1); D = np.zeros(n)
face = HD * ss(-.01, -.05, P[:, 1])
SOCK = .0105
for s in "lr":
    e = EYE[s]; d = np.sqrt(((P[:, 0] - e[0]) / .0225) ** 2 + ((P[:, 2] - e[2] - .001) / .0178) ** 2); k = np.exp(-d ** 3.2) * face
    P[:, 1] += (SOCK * k + .0048 * np.exp(-((d - .86) / .24) ** 2) * face * ss(.004, .009, np.abs(P[:, 2] - e[2]))) * (P[:, 1] < -.06); MASK["socket"] = np.maximum(MASK["socket"], np.exp(-(d / 1.12) ** 3) * face)
NRM = smooth(E, n, normals_of(P), 5, .5); NRM /= np.linalg.norm(NRM, axis=1, keepdims=True); MN = np.stack([NRM[:, 0] * np.sign(P[:, 0]), NRM[:, 1], NRM[:, 2]], 1)
bump(snap((.0125, 1.547))[0], .0065, -.0035, face)                                          # inner corner of the eye
line(snap((.012, 1.563), (.030, 1.571), (.050, 1.562)), .0060, .0016, face)                 # brow
line(snap((.016, 1.521), (.034, 1.518), (.052, 1.527)), .0050, .0020, face)                 # lower rim of the socket
line(snap((.012, 1.532), (.030, 1.527), (.046, 1.533)), .0030, -.0022, face)                # bags under the eyes
k = line(snap((.034, 1.512), (.054, 1.515)) + [np.array([.072, -.066, 1.525])], .0095, .0046, face); MASK["bone"] = np.maximum(MASK["bone"], k)
MASK["hollow"] = np.maximum(MASK["hollow"], bump(snap((.055, 1.482))[0], .0215, -.0115, face)); bump(snap((.046, 1.468))[0], .014, -.0045, face)
MASK["hollow"] = np.maximum(MASK["hollow"], bump((.066, -.085, 1.582), .023, -.0065, face))    # temple
line([(.060, -.040, 1.49), (.056, -.060, 1.435), (.030, -.105, 1.405)], .0085, .0016, HD)      # edge of the jaw
bump((.058, -.055, 1.432), .020, -.0050, HD)
line(snap((.013, 1.512), (.024, 1.502), (.034, 1.484)), .0030, -.0032, face)                 # fold beside nose and mouth
bump(snap((.0105, 1.516))[0], .0050, -.0032, face); line(snap((.001, 1.556), (.001, 1.530)), .0032, .0026, face)      # nose: wings fallen in, sharp back
# creases: brow, eyes, round the mouth where the skin is stretched to tearing
z = P[:, 2]
for zz, h in ((1.588, .0011), (1.598, .0013), (1.609, .0009)):
    D -= h * np.exp(-((z - zz - .004 * np.sin(P[:, 0] * 70 + zz * 90)) / .0011) ** 2) * face * ss(.055, .03, AX) * (z > 1.575)
MASK["cav"] = cav.astype(float)
lipm = smooth(E, n, get_attr(me, "m_lips"), 2, .5)
lipc = P[get_attr(me, "m_lips") > .5]; mc = np.array([(lipc[:, 0].max() + lipc[:, 0].min()) / 2, lipc[:, 1].min(), (lipc[:, 2].max() + lipc[:, 2].min()) / 2])
mr = np.array([np.ptp(lipc[:, 0]) / 2, 1, np.ptp(lipc[:, 2]) / 2]); print("MOUTH", mc.round(4), mr.round(4))
rho = np.sqrt(((P[:, 0] - mc[0]) / mr[0]) ** 2 + ((z - mc[2]) / mr[2]) ** 2); phi = np.arctan2((z - mc[2]) / mr[2], (P[:, 0] - mc[0]) / mr[0])
ring = np.exp(-((rho - 1.05) / .32) ** 2) * face
wr_ = np.abs(np.sin(phi * 27 + 2.2 * np.sin(phi * 5) + 1.7 * np.sin(phi * 3 + 1))) ** .5
D += ring * (wr_ - .75) * .0010
for s in (1, -1):                                                                             # the tears themselves
    i = np.argmax(lipc[:, 0] * s); c = lipc[i]
    path = [c, c + [s * .009, .010, .003], c + [s * .013, .023, .010 if s > 0 else .005]]
    path = [P[np.argmin(np.linalg.norm(P - q_, axis=1) + cav)] for q_ in path]
    d, t = seg(P, *path); d = d + .0016 * np.sin(P[:, 1] * 900 + P[:, 2] * 500)
    k = np.exp(-(d / .0034) ** 2) * face * ss(1, .55, t); D -= .0065 * k; D += .0022 * np.exp(-((d - .0062) / .0025) ** 2) * face * ss(1, .6, t)
    MASK["tear"] = np.maximum(MASK["tear"], np.clip(k * 1.6, 0, 1))
D *= ~cav * (1 - np.clip(ears, 0, 1) * .8)
P = P + NRM * smooth(E, n, D, 1, .3)[:, None]

# ---------------------------------------------------------------- unevenness: slack skin, small lumps, wasting
f = nz(26, 5); P += NRM * ((f - f.mean()) * .0030 * (~cav) * (1 - .6 * face))[:, None]
f = nz(95, 9); P += NRM * ((f - f.mean()) * .0014 * (~cav) * (1 - .4 * face))[:, None]

# ---------------------------------------------------------------- veins: shortest ways over the skin, as water would find them
nb = [[] for _ in range(n)]; ln = np.linalg.norm(P[E[:, 0]] - P[E[:, 1]], axis=1); jit = np.exp((nz(160, 3, 2) - .5) * 2.2)
for (a, c), l in zip(E.tolist(), ln.tolist()):
    w_ = l * (jit[a] + jit[c]); nb[a].append((c, w_)); nb[c].append((a, w_))


SEG = []


def veins(src, region, count, seed, lone=0):
    """A tree of veins from the point nearest `src` to random places of `region`."""
    r0 = np.random.default_rng(seed); ok = np.nonzero(region)[0]
    if not len(ok): return
    s0 = ok[np.argmin(np.linalg.norm(P[ok] - np.array(src), axis=1))]; dist = {int(s0): 0.}; prev = {}; h = [(0., int(s0))]
    while h:
        d, v = heapq.heappop(h)
        if d > dist[v]: continue
        for u, w_ in nb[v]:
            if region[u] and d + w_ < dist.get(u, 1e9): dist[u] = d + w_; prev[u] = v; heapq.heappush(h, (d + w_, u))
    flow = np.zeros(n); order = []; reach = [v for v in ok if v in prev]
    for v in r0.choice(reach, min(count, len(reach)), replace=False):
        v = int(v)
        while v in prev: flow[v] += 1; v = prev[v]
    # the way over the points of the mesh is jagged: draw every branch tight, then let it wander
    v = np.array([i for i in np.nonzero(flow)[0] if i in prev]); up = np.array([prev[i] for i in v]); Q = P.copy(); f = np.maximum(flow, 1e-3)
    for _ in range(26):
        acc = np.zeros((n, 3)); wt = np.zeros(n); np.add.at(acc, up, Q[v] * f[v][:, None]); np.add.at(wt, up, f[v]); has = wt[v] > 0
        Q[v[has]] = .5 * Q[v[has]] + .25 * Q[up[has]] + .25 * acc[v[has]] / wt[v[has]][:, None]
    wob = np.stack([noise3.fbm(Q[:, :].astype(np.float32), (70,) * 3, 200 + seed + i, 2) - .5 for i in range(3)], 1); Q = Q + wob * .010
    SEG.append(np.concatenate([Q[v], Q[up], (np.minimum(.00022 + .00026 * np.log2(1 + flow[v]), .0015) * (1 - .35 * face[v]))[:, None], np.minimum(flow[v] / 6, 1)[:, None]], 1))


hd = (HD > .5) & (MASK["tear"] < .3)
for s in (1, -1):
    sd_ = P[:, 0] * s > -.004
    veins((s * .055, -.075, 1.40), hd & sd_ & (P[:, 2] > 1.34) & (P[:, 2] < 1.60) & (P[:, 1] < -.0), 46, 11 + s)
    veins((s * .078, -.055, 1.55), hd & sd_ & (P[:, 2] > 1.53) & (P[:, 1] < .0), 26, 21 + s)
    veins((s * .035, -.080, 1.33), (trunk > .3) & sd_ & (P[:, 2] > 1.10) & (P[:, 2] < 1.42) & (P[:, 1] < -.0), 40, 31 + s)
    veins((s * .10, .03, 1.30), (trunk > .3) & sd_ & (P[:, 2] > .95) & (P[:, 2] < 1.42) & (P[:, 1] > -.03), 40, 41 + s)
    t = "l" if s > 0 else "r"
    veins(H["upperarm_" + t] + [0, -.03, 0], W_("upperarm_" + t, "lowerarm_" + t, "hand_" + t, *[b for b in BONES if b.endswith("_" + t) and "_0" in b]) > .5, 95, 51 + s)
    veins(H["thigh_" + t] + [0, -.05, -.02], W_("thigh_" + t, "calf_" + t, "foot_" + t) > .5, 90, 61 + s)
np.save(f"{WORK}/veins.npy", np.concatenate(SEG).astype(np.float32)); print("VEINS", sum(map(len, SEG)))
set_co(me, P)
for k, v in MASK.items(): attr(me, k, np.clip(v, 0, 1))
# the coarse mesh takes the forms of the fine one (its points are the first of the fine mesh)
Q = co(body.data); d0 = np.linalg.norm(Q[:N0] - P[:N0], axis=1); print("moved", d0.mean(), d0.max()); Q[:N0] = P[:N0]
e_shift = np.array([0, SOCK, 0])
for g in ("eye_l", "eye_r"): Q[slice(*RANGE[g])] += e_shift
set_co(body.data, Q); set_co(mid.data, P[:N1]); attr(mid.data, "cav", cav[:N1])
bpy.ops.wm.save_as_mainfile(filepath=f"{WORK}/sculpt.blend")

if len(A) > 1:
    for o in list(bpy.data.objects):
        if o.type == "MESH" and o is not hi: o.hide_render = True
    hi.hide_render = False; clay(hi)
    sph = []
    for s in "lr":
        bpy.ops.mesh.primitive_uv_sphere_add(radius=.0147, location=EYE[s] + e_shift, segments=48, ring_count=24); clay(bpy.context.object, (.8, .8, .8), .2)
    studio(14)
    an, wr = H["foot_l"], H["hand_l"]
    S = {"front": ((.9, -3.4, 1.2), (0, 0, .83), 45, 420, 800), "back": ((-.7, 1.9, 1.7), (0, 0, 1.15), 50, 620, 800), "face": ((.10, -.60, 1.51), (0, -.05, 1.505), 58, 700, 800),
         "side": ((.60, -.30, 1.53), (0, -.06, 1.50), 58, 700, 800), "hand": (wr + [.18, -.14, .32], wr + [.03, -.08, -.05], 50, 620, 700), "foot": (an + [.25, -.42, .30], an + [0, -.08, .02], 50, 620, 700),
         "chest": ((.55, -1.1, 1.45), (0, -.03, 1.22), 50, 700, 800), "knee": ((.5, -.8, .7), (.13, 0, .42), 45, 500, 800)}
    pick = A[2].split(",") if len(A) > 2 else list(S)
    shoot(f"{WORK}/s", {k: S[k] for k in pick})
