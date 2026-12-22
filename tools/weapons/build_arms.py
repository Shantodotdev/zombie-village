"""
First-person arms, step 2 (no Blender): arm.npz from dump_arm.py -> public/assets/models/arms/arms.glb

  python3 tools/weapons/build_arms.py <workdir>

The MakeHuman hand is bent finger by finger until the skin rests on the handle (real distances to the
handle's oval, not guesses), flesh that would sink into it is flattened against it, knuckles are pushed
out, and contact shadows are baked per vertex. Each grip is its own mesh; wrist, forearm twist and elbow
stay bones, so the game can swing the arm and the wrist follows.

Mesh frame (glTF / game): origin = centre of the grip (or the string point),
+Y = index-finger side of the fist, -Z = wrist -> knuckles, palm towards -X (right hand).
Also written: <workdir>/rest.npz for paint_arms.py (rest pose, UVs, joints).
"""
import sys, os, json, struct, subprocess, ctypes
import numpy as np

WORK = sys.argv[1]
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
OUT = os.path.join(ROOT, "public", "assets", "models", "arms")
rng = np.random.default_rng(4)


def ss(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def unit(v):
    v = np.asarray(v, float)
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def rot(p, c, ax, ang):
    """Rodrigues, angle per point."""
    ax = unit(ax); q = p - c; ang = np.broadcast_to(ang, len(p))[:, None]
    return c + q * np.cos(ang) + np.cross(ax, q) * np.sin(ang) + ax * (q @ ax)[:, None] * (1 - np.cos(ang))


# ---------------------------------------------------------------- mesh, in the hand's rest frame
D = np.load(os.path.join(WORK, "arm.npz"))
LV = 1
co, quads, uvq, W, nail = (D[k + str(LV)].astype(float if k in ("co", "w", "nail") else D[k + str(LV)].dtype) for k in ("co", "quads", "uv", "w", "nail"))
B = [str(b).replace(".R", "") for b in D["bones"]]
ix = {b: i for i, b in enumerate(B)}
O = D["head"][ix["wrist"]]
f = unit(D["head"][ix["finger3-1"]] - O)
up = D["head"][ix["finger2-1"]] - D["head"][ix["finger5-1"]]; up = unit(up - f * (up @ f))
R = np.stack([np.cross(up, -f), up, -f])
P = (co - O) @ R.T
H = {b: (D["head"][i] - O) @ R.T for b, i in ix.items()}
Tl = {b: (D["tail"][i] - O) @ R.T for b, i in ix.items()}
W = W / np.maximum(W.sum(1, keepdims=True), 1e-9)

# joints: MakeHuman puts the knuckle joints out in the webbing; the bones really meet further back
FN = ("index", "middle", "ring", "pinky")
BACK = dict(index=0.0165, middle=0.0165, ring=0.0145, pinky=0.0125)
J = {}
for k, n in enumerate(FN):
    b = f"finger{k + 2}-"
    d = unit(H[b + "2"] - H[b + "1"]) * 0.45 + unit(H[b + "1"] - H["metacarpal" + str(k + 1)]) * 0.55
    J[n] = [H[b + "1"] - unit(d) * BACK[n] + np.array([0.0015, 0, 0]), H[b + "2"], H[b + "3"], Tl[b + "3"]]
J["thumb"] = [H["finger1-1"], H["finger1-2"], H["finger1-3"], Tl["finger1-3"]]

# membership of a finger (with its metacarpal, so that the web and the knuckle belong too)
M = {}
for k, n in enumerate(FN):
    b = f"finger{k + 2}-"
    M[n] = W[:, ix[b + "1"]] + W[:, ix[b + "2"]] + W[:, ix[b + "3"]] + W[:, ix["metacarpal" + str(k + 1)]]


def chain_s(p, js):
    """Arc length along the joints (0 at the first), measured on the nearest segment."""
    best = np.full(len(p), 1e9); s = np.zeros(len(p)); acc = 0.0
    for i in range(3):
        a, b = js[i], js[i + 1]; L = np.linalg.norm(b - a); t = (p - a) @ (b - a) / L
        tc = np.clip(t, -1e9 if i == 0 else 0, L if i < 2 else 1e9)
        d = np.linalg.norm(p - (a + np.outer(np.clip(tc, -0.03, L + 0.03), (b - a) / L)), axis=1)
        m = d < best
        best = np.where(m, d, best); s = np.where(m, acc + tc, s); acc += L
    return s


SEG = {n: np.linalg.norm(np.diff(np.array(J[n]), axis=0), axis=1) for n in J}
# MakeHuman's fingers are short and tapered for a man who works with his hands
for n in FN:
    s = chain_s(P, J[n]); w = M[n] * ss(-0.002, 0.012, s)
    ax = unit(J[n][3] - J[n][0]); c = np.array(J[n][0])
    along = (P - c) @ ax; core = np.stack([np.interp(s, np.r_[0, np.cumsum(SEG[n])], np.array(J[n])[:, i]) for i in range(3)], 1)
    P = P + (ax * (0.055 * np.clip(s, 0, None))[:, None] + (P - core) * 0.12) * w[:, None]
    J[n] = [J[n][0]] + [j + ax * 0.055 * L for j, L in zip(J[n][1:], np.cumsum(SEG[n]))]
SEG = {n: np.linalg.norm(np.diff(np.array(J[n]), axis=0), axis=1) for n in J}
S = {n: chain_s(P, J[n]) for n in FN}

tri = np.vstack([quads[:, [0, 1, 2]], quads[:, [0, 2, 3]]])


def vnormals(p, t=tri):
    fn = np.cross(p[t[:, 1]] - p[t[:, 0]], p[t[:, 2]] - p[t[:, 0]]); n = np.zeros_like(p)
    for k in range(3):
        np.add.at(n, t[:, k], fn)
    return unit(n)


ed = np.unique(np.sort(np.vstack([quads[:, [0, 1]], quads[:, [1, 2]], quads[:, [2, 3]], quads[:, [3, 0]]]), 1), axis=0)
ed = ed[ed[:, 0] != ed[:, 1]]
deg = np.bincount(ed.ravel(), minlength=len(P)).astype(float)


def relax(p, w, it=1):
    for _ in range(it):
        q = np.zeros_like(p); np.add.at(q, ed[:, 0], p[ed[:, 1]]); np.add.at(q, ed[:, 1], p[ed[:, 0]])
        p = p + (q / deg[:, None] - p) * w[:, None]
    return p


# ---- relief of the back of the hand (rest pose): tendons, knuckle heads
N0 = vnormals(P)
dorsal = ss(0.25, 0.8, N0[:, 0])
bump = np.zeros(len(P))
for n in FN:
    a, b = np.array(J[n][0]), np.array([0.004, 0.006 + 0.35 * J[n][0][1], -0.012])
    d = b - a; L = np.linalg.norm(d); t = np.clip((P - a) @ d / L / L, 0, 1); q = P - (a + np.outer(t, d)); q[:, 0] *= 0.15
    bump += 0.0011 * np.exp(-(np.linalg.norm(q, axis=1) / 0.0030) ** 2) * ss(0.02, 0.16, t) * (1 - ss(0.6, 0.95, t)) * dorsal
P = P + N0 * bump[:, None]
REST = P.copy()

DIRP = np.array([-1.0, 0, 0])  # palm faces -X
ZONE = dict(index=(0.0095, 0.0070, 0.0058), middle=(0.0095, 0.0072, 0.0058), ring=(0.0090, 0.0068, 0.0055), pinky=(0.0080, 0.0058, 0.0048))


def bend(p, n, ang, yaw):
    """Finger n of the rest hand with joint angles (3) and a sideways turn at the knuckle. Returns points and joints."""
    js = [np.array(j) for j in J[n]]
    s = S[n]; cut = np.r_[0, np.cumsum(SEG[n])][:3]
    d0 = unit(js[3] - js[0]); ax = unit(np.cross(d0, DIRP))
    q = p.copy()
    for k in (2, 1, 0):
        z = ZONE[n][k]
        # the crease lies nearer the palm than the joint, so the soft side folds a little earlier
        w = ss(-z, z, s - cut[k]) if k else ss(-z * 1.15, z * 1.0, s - cut[k])
        q = rot(q, js[k], ax, w * ang[k])
        for m in range(k + 1, 4):
            js[m] = rot(js[m][None], js[k], ax, ang[k])[0]
    w = ss(-0.012, 0.010, s)
    q = rot(q, js[0], np.array([1.0, 0, 0]), w * yaw)
    js = [js[0]] + [rot(j[None], js[0], np.array([1.0, 0, 0]), yaw)[0] for j in js[1:]]
    return q, js


def frame(u):
    """Handle axis u (towards the index side) -> basis rows x (palm normal side), y = u, z."""
    y = unit(u); z = np.array([0, 0, 1.0]); z = unit(z - y * (z @ y))
    return np.stack([np.cross(y, z), y, z])


def oval(q, C, F, a, b):
    """Signed distance (approx.) to the oval handle."""
    l = (q - C) @ F.T
    r = np.sqrt((l[:, 0] / a) ** 2 + (l[:, 2] / b) ** 2)
    g = np.sqrt((l[:, 0] / a ** 2) ** 2 + (l[:, 2] / b ** 2) ** 2)
    return (r - 1) * r / np.maximum(g, 1e-6), l, r


def fist(C, u, a, b, yaw, limits):
    """Close the four fingers on the handle: knuckle, then middle and last joint together, then the last one."""
    F = frame(u); done = {}
    for n in FN:
        ang = [0.0, 0.0, 0.0]; cut = np.r_[0, np.cumsum(SEG[n])]
        idx = np.nonzero((M[n] > 0.55) & (S[n] > 0.004))[0]; s = S[n][idx]
        part = [idx[(s > cut[k] + (0.6, 0.3, 0.25)[k] * SEG[n][k]) & (s < cut[k + 1] + (0.02 if k == 2 else -0.003))] for k in range(3)]

        def depth(k):
            q, _ = bend(REST, n, ang, yaw[n])
            return oval(q[part[k]], C, F, a, b)[0].min()

        step = np.radians(1.5)
        while ang[0] < np.radians(limits[0]) and depth(0) > -0.0030:
            ang[0] += step
        while ang[1] < np.radians(limits[1]) and min(depth(1) + 0.0006, depth(2)) > -0.0012:
            ang[1] += step; ang[2] = ang[1] * 0.42
        ang[2] = max(0, ang[2] - np.radians(20))
        while ang[2] < np.radians(limits[2]) and depth(2) > -0.0012:
            ang[2] += step
        done[n] = ang
        print("  curl", n, [round(float(np.degrees(v))) for v in ang])
    return done, F


def assemble(angles, yaw, thumb):
    """All fingers and the thumb on one hand. Vertices between fingers get the mean of both."""
    out = np.zeros_like(REST); tot = np.zeros(len(REST)); js = {}
    for n in FN:
        q, js[n] = bend(REST, n, angles[n], yaw[n])
        out += q * M[n][:, None]; tot += M[n]
    out += REST * (1 - tot)[:, None]
    # thumb: MakeHuman's own weights, turned about its joints
    tj = [np.array(j) for j in J["thumb"]]; wt = [W[:, ix[f"finger1-{k}"]] for k in (1, 2, 3)]
    w3 = wt[2]; w2 = wt[1] + w3; w1 = wt[0] + w2
    for k, w in ((2, w3), (1, w2), (0, w1)):
        v = np.asarray(thumb[k], float); a = np.linalg.norm(v)
        if a < 1e-6:
            continue
        out = rot(out, tj[k], v / a, w * a)
        for m in range(k + 1, 4):
            tj[m] = rot(tj[m][None], tj[k], v / a, a)[0]
    js["thumb"] = tj
    return out, js


def solve_thumb(angles, yaw, goal, C, F, a, b, over):
    """Joint turns that lay the thumb pad on `goal` (tip, middle joint) without cutting through anything."""
    base, js = assemble(angles, yaw, [(0, 0, 0)] * 3)
    caps = []
    for n in FN:
        for k in range(3):
            caps.append((js[n][k], js[n][k + 1], (0.0098, 0.0088, 0.0078)[k] if n != "pinky" else 0.008))
    T = [np.array(j) for j in J["thumb"]]
    flex = unit(np.cross(T[2] - T[1], unit(np.cross(T[2] - T[1], T[1] - T[0]) + np.array([0, 0, 1e-9]))))
    hinge = unit(np.cross(unit(T[3] - T[1]), unit(np.array([-0.35, -0.94, 0.0]))))

    def fk(x):
        t = [j.copy() for j in T]; v = [x[:3], hinge * x[3], hinge * x[4]]
        for k in (2, 1, 0):
            an = np.linalg.norm(v[k])
            if an > 1e-9:
                for m in range(k + 1, 4):
                    t[m] = rot(t[m][None], t[k], v[k] / an, an)[0]
        return t, v

    def cost(x):
        t, _ = fk(x); e = 0.0
        e += 60 * np.sum((t[3] - goal[0]) ** 2) / 1e-4 + (25 * np.sum((t[2] - goal[1]) ** 2) / 1e-4)
        for i, r in ((1, 0.0105), (2, 0.0095)):
            for k in np.linspace(0.15 if i == 1 else 0, 1, 5):
                p = t[i] * (1 - k) + t[i + 1] * k
                dh = oval(p[None], C, F, a, b)[0][0] - r + 0.001
                if dh < 0:
                    e += 400 * (dh / 0.01) ** 2 * 10
                for p0, p1, rr in caps:
                    d = p1 - p0; h = np.clip((p - p0) @ d / (d @ d), 0, 1); g = np.linalg.norm(p - p0 - d * h) - rr - r + 0.0015
                    if g < 0:
                        e += 300 * (g / 0.01) ** 2 * 10
        e += 3.0 * np.sum(np.clip(np.abs(x[:3]) - 0.75, 0, None) ** 2) * 100 + 200 * (min(0, x[3] + 0.1) ** 2 + min(0, x[4] + 0.15) ** 2 + max(0, x[3] - 0.95) ** 2 + max(0, x[4] - 1.2) ** 2) + 2 * np.sum(x ** 2)
        return e

    best = None
    for s0 in range(4):
        x = rng.normal(0, 0.25, 5) * (s0 > 0); e = cost(x); sig = 0.35
        for it in range(1500):
            y = x + rng.normal(0, sig, 5); ey = cost(y)
            if ey < e:
                x, e = y, ey; sig = min(0.4, sig * 1.25)
            else:
                sig = max(0.002, sig * 0.985)
        if best is None or e < best[0]:
            best = (e, x)
    t, v = fk(best[1])
    print("  thumb cost %.2f tip off %.1f mm, joint off %.1f mm" % (best[0], 1e3 * np.linalg.norm(t[3] - goal[0]), 1e3 * np.linalg.norm(t[2] - goal[1])))
    return v


HANDW = ss(0.03, -0.005, P[:, 2])


def finish(p, js, C, F, a, b, handle=True):
    """Knuckles out, flesh flattened on the handle, folds smoothed."""
    p = relax(p, 0.35 * HANDW * (nail < 0.3), 2)
    n = vnormals(p)
    for k in FN:
        j0, j1, j2 = js[k][0], js[k][1], js[k][2]
        bent = np.clip(1 - unit(js[k][1] - js[k][0]) @ np.array([0, 0, -1.0]), 0, 1)
        for c, amp, r in ((j0 + np.array([0.006, 0, -0.004]), 0.0026 * bent, 0.0085), (j1, 0.0007, 0.007), (j2, 0.0004, 0.006)):
            d = np.linalg.norm(p - c, axis=1)
            out = np.clip(np.einsum("ij,ij->i", n, unit(p - (js[k][0] * 0.5 + js[k][2] * 0.5))), 0, 1) if c is not j1 and c is not j2 else np.clip(n @ unit(c - C), 0, 1)
            p = p + n * (amp * np.exp(-(d / r) ** 2) * out * M[k])[:, None]
    if handle:
        for it in range(3):
            sd, l, r = oval(p, C, F, a, b)
            inside = (r < 1.012) & (np.abs(l[:, 1]) < 0.085) & (HANDW > 0.5)
            k = np.where(inside, 1.012 / np.maximum(r, 0.2), 1.0)
            l2 = l.copy(); l2[:, 0] *= k; l2[:, 2] *= k
            p = np.where(inside[:, None], C + l2 @ F, p)
            if it < 2:
                p = relax(p, 0.25 * HANDW * (nail < 0.3) * (~inside), 1)
    return p


# ---------------------------------------------------------------- the grips
def grip(name, y0, slant, a, b, yaw, limits, thumb_goal, x_in=0.0, z0=-0.083):
    print(name)
    # palm surface under the finger roots
    m = (np.abs(REST[:, 1] - 0.0) < 0.02) & (np.abs(REST[:, 2] - z0) < 0.008) & (N0[:, 0] < -0.5)
    px = np.median(REST[m, 0])
    u = np.array([0, np.cos(np.radians(slant)), -np.sin(np.radians(slant))])
    C = np.array([px - a + 0.0015 + x_in, y0, z0])
    ang, F = fist(C, u, a, b, yaw, limits)
    _, js = assemble(ang, yaw, [(0, 0, 0)] * 3)
    goal = thumb_goal(C, F, js)
    th = solve_thumb(ang, yaw, goal, C, F, a, b, None)
    p, js = assemble(ang, yaw, th)
    p = finish(p, js, C, F, a, b)
    return p, js, C, F


rad = np.radians
YAW = dict(index=-rad(12), middle=-rad(2.5), ring=rad(4), pinky=rad(13))  # fingers close up side by side


def on_handle(C, F, a, b, phi, y, off):
    """Point beside the handle: phi from the palm-away side (-X = 0) towards the finger side (-Z = 90)."""
    p = np.radians(phi); d = np.array([-np.cos(p), 0, -np.sin(p)])
    r = 1 / np.sqrt((d[0] / a) ** 2 + (d[2] / b) ** 2) + off
    return C + np.array([d[0] * r, y, d[2] * r]) @ F


def knife_thumb(C, F, js):
    hi = (js["index"][1] - C) @ F[1]
    return on_handle(C, F, KN[0], KN[1], -12, hi + 0.0185, 0.0080), on_handle(C, F, KN[0], KN[1], -66, hi + 0.012, 0.0125)


def bow_thumb(C, F, js):
    hi = (js["index"][1] - C) @ F[1]
    return on_handle(C, F, BW[0], BW[1], 62, hi + 0.018, 0.0090), on_handle(C, F, BW[0], BW[1], -8, hi + 0.014, 0.0125)


KN = (0.0112, 0.0146)
BW = (0.0148, 0.0158)
hands = {}
hands["R_knife"] = grip("knife", -0.012, 17, *KN, YAW, (100, 112, 75), knife_thumb)
hands["L_grip"] = grip("bow", 0.0, 7, *BW, YAW, (95, 108, 70), bow_thumb)


def draw_hand():
    print("draw")
    ang = dict(index=[rad(v) for v in (10, 58, 48)], middle=[rad(v) for v in (14, 66, 50)], ring=[rad(v) for v in (22, 68, 46)], pinky=[rad(v) for v in (52, 72, 40)])
    yaw = dict(index=-rad(7), middle=-rad(1), ring=rad(3), pinky=rad(7))
    _, js = assemble(ang, yaw, [(0, 0, 0)] * 3)
    # relaxed thumb: lies along the palm below the index finger
    goal = ((js["ring"][1] + js["pinky"][1]) / 2 + np.array([-0.018, 0.006, 0.030]), js["index"][0] + np.array([-0.030, -0.016, 0.022]))
    F = frame(np.array([0, 1.0, 0])); far = np.array([9.0, 0, 0])
    th = solve_thumb(ang, yaw, goal, far, F, 0.01, 0.01, None)
    p, js = assemble(ang, yaw, th)
    p = finish(p, js, far, F, 0.01, 0.01, False)
    # the string runs through the crease of the last joint, inside the hook
    a, b = js["index"][2], js["middle"][2]
    mid = (js["index"][1] + js["middle"][1]) / 2; root = (js["index"][0] + js["middle"][0]) / 2
    tipd = unit((js["index"][3] + js["middle"][3]) / 2 - (a + b) / 2)
    inward = unit(root - mid); inward = unit(inward - tipd * (inward @ tipd))
    C = (a + b) / 2 + inward * 0.0088 + tipd * 0.001
    return p, js, C, F


hands["R_draw"] = draw_hand()

# ---------------------------------------------------------------- cloth
ELB = H["lowerarm01"]; fore = unit(-ELB); L = np.linalg.norm(ELB)  # elbow -> wrist
ex = unit(np.cross(fore, (0, 1.0, 0))); ey = np.cross(fore, ex)
NA = 40
ANG = np.linspace(-np.pi, np.pi, NA + 1)


def profile(t, half=0.05):
    q = REST - ELB; tt = q @ fore / L; m = np.abs(tt - t) < half
    q = q[m] - np.outer(q[m] @ fore, fore); an = np.arctan2(q @ ey, q @ ex); r = np.linalg.norm(q, axis=1)
    o = np.array([r[np.abs((an - c + np.pi) % (2 * np.pi) - np.pi) < 0.3].max(initial=np.median(r)) for c in ANG[:-1]])
    for _ in range(3):
        o = (np.roll(o, 1) + 2 * o + np.roll(o, -1)) / 4
    return np.r_[o, o[0]]


def tube(rings, v0, v1):
    """rings: (t, radii). u once around, v between v0 and v1 of the cloth texture by arc length."""
    p = []; s = [0.0]
    for k, (t, r) in enumerate(rings):
        c = ELB + fore * L * t
        p.append(c + (np.outer(np.cos(ANG), ex) + np.outer(np.sin(ANG), ey)) * r[:, None])
        if k:
            s.append(s[-1] + np.median(np.linalg.norm(p[-1] - p[-2], axis=1)))
    p = np.array(p); s = np.array(s) / s[-1]; n = NA + 1; m = len(rings)
    uv = np.stack(np.meshgrid(np.linspace(0, 1, n), v0 + (v1 - v0) * s), -1)
    a = (np.arange(m - 1)[:, None] * n + np.arange(NA)[None]).ravel()
    t = np.vstack([np.stack([a, a + 1, a + n + 1], 1), np.stack([a, a + n + 1, a + n], 1)])
    du = np.gradient(p, axis=1); du[:, 0] = du[:, -1] = (p[:, 1] - p[:, -2]) / 2
    nr = unit(np.cross(du, np.gradient(p, axis=0)))
    c = p.mean(1, keepdims=True)
    if np.median(np.einsum("ijk,ijk->ij", nr, p - c)) < 0:
        nr = -nr; t = t[:, ::-1]
    return p.reshape(-1, 3), nr.reshape(-1, 3), uv.reshape(-1, 2), t


base = profile(0.34)
rings = []
for t in np.linspace(-1.0, 0.14, 22):
    fold = 0.0042 * np.sin(ANG * 3 + t * 21) * np.sin(t * 13 + 1) + 0.0028 * np.sin(ANG * 5 - t * 37 + np.sin(ANG) * 2)
    rings.append((t, base * (1.10 + 0.16 * max(0.0, min(0.6, -t))) + 0.009 + fold))
# rolled twice: two soft rolls, the edge turned in
for t, off in ((0.155, 0.0115), (0.165, 0.0165), (0.18, 0.0195), (0.20, 0.0200), (0.218, 0.0172), (0.226, 0.0135), (0.232, 0.0160), (0.245, 0.0195), (0.265, 0.0208), (0.285, 0.0185), (0.299, 0.0130), (0.302, 0.0070), (0.294, 0.0025), (0.27, 0.0012)):
    wob = 0.0016 * np.sin(ANG * 4 + t * 60) + 0.0011 * np.sin(ANG * 7 - t * 50 + 1)
    rings.append((t, profile(max(0.26, t)) + off + wob))
SLEEVE = tube(rings, 0.0, 0.5)
br = [(0.462, profile(0.47) + 0.0004), (0.458, profile(0.47) + 0.0030)]
for t in np.linspace(0.462, 0.885, 26):
    edge = 0.0013 * (np.exp(-((t - 0.472) / 0.009) ** 2) + np.exp(-((t - 0.875) / 0.009) ** 2))
    br.append((t, profile(t) + 0.0048 + edge))
br += [(0.889, profile(0.88) + 0.0030), (0.885, profile(0.88) + 0.0004)]
BRACER = tube(br, 0.5, 1.0)

# ---------------------------------------------------------------- skin under cloth is never seen
tz = (REST - ELB) @ fore / L
keepq = (tz[quads].max(1) > 0.262) & ((W[:, ix["upperarm02"]])[quads].max(1) < 0.4)
hand_uv = (uvq[..., 0].min(1) > 0.355) & (uvq[..., 1].max(1) < 0.2)  # forearm and hand are one island
print("skin faces", keepq.sum(), "outside the island", (keepq & ~hand_uv).sum(), "island starts at", tz[quads[hand_uv]].min())

# atlas: the hand large; the forearm (its own island) unrolled into the strip below
lo, hi = uvq[hand_uv].reshape(-1, 2).min(0), uvq[hand_uv].reshape(-1, 2).max(0)
HK = 0.985 / (hi - lo)[0]
uvn = (uvq - lo) * HK * np.array([1, 0.80 / ((hi - lo)[1] * HK)]) + 0.0075
arm_f = keepq & ~hand_uv; q3 = REST[quads] - ELB
an = np.arctan2(q3 @ ey, q3 @ ex); ta = (q3 @ fore) / L
an0 = np.where(an < np.pi / 2, an + 2 * np.pi, an) - np.pi / 2  # slit on the inner side
wrap = (an0.max(1) - an0.min(1)) > np.pi
an0 = np.where(wrap[:, None] & (an0 < np.pi), an0 + 2 * np.pi, an0)
uvn[arm_f] = np.stack([0.02 + 0.93 * an0[arm_f] / (2 * np.pi), 0.825 + 0.165 * np.clip((ta[arm_f] - 0.25) / 0.76, 0, 1)], -1)
Q = quads[keepq]; UQ = uvn[keepq]
flat = UQ.reshape(-1, 2); key = np.round(np.c_[Q.ravel(), flat * 65536]).astype(np.int64)
_, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True); inv = inv.ravel()
VI = Q.ravel()[first]; UV = flat[first].astype(float)
QT = inv.reshape(-1, 4); SK = np.vstack([QT[:, [0, 1, 2]], QT[:, [0, 2, 3]]])
UVN = np.stack([UV[:, 0], 1 - UV[:, 1]], 1)
SK = SK[(SK[:, 0] != SK[:, 1]) & (SK[:, 1] != SK[:, 2]) & (SK[:, 2] != SK[:, 0])]
np.savez(os.path.join(WORK, "rest.npz"), p=REST[VI], n=vnormals(REST)[VI], uv=UVN, tri=SK, nail=nail[VI], elbow=ELB,
         joints=np.array([J[k] for k in ("thumb",) + FN]), member=np.array([M[k][VI] for k in FN] + [W[VI][:, [ix["finger1-1"], ix["finger1-2"], ix["finger1-3"]]].sum(1)]))

# ---------------------------------------------------------------- shadows in the folds (C, all cores)
SRC = r"""
#include <math.h>
#include <stdlib.h>
void ao(int nv,const double*P,const double*N,int nt,const double*T,const double*C,const double*Rr,int nd,const double*D,double far,double*out){
#pragma omp parallel for schedule(dynamic,64)
 for(int i=0;i<nv;i++){ const double*p=P+3*i,*n=N+3*i; int*c=malloc(sizeof(int)*nt),m=0;
  for(int t=0;t<nt;t++){double x=C[3*t]-p[0],y=C[3*t+1]-p[1],z=C[3*t+2]-p[2]; double r=far+Rr[t]; if(x*x+y*y+z*z<r*r)c[m++]=t;}
  double open=0,sum=0;
  for(int d=0;d<nd;d++){ double dx=D[3*d],dy=D[3*d+1],dz=D[3*d+2],nl=dx*n[0]+dy*n[1]+dz*n[2]; if(nl<=0.02)continue; sum+=nl;
   double best=far; double ox=p[0]+n[0]*4e-4,oy=p[1]+n[1]*4e-4,oz=p[2]+n[2]*4e-4;
   for(int k=0;k<m;k++){ const double*t=T+9*c[k]; double ax=t[3]-t[0],ay=t[4]-t[1],az=t[5]-t[2],bx=t[6]-t[0],by=t[7]-t[1],bz=t[8]-t[2];
    double hx=dy*bz-dz*by,hy=dz*bx-dx*bz,hz=dx*by-dy*bx,a=ax*hx+ay*hy+az*hz; if(fabs(a)<1e-16)continue; double f=1/a,sx=ox-t[0],sy=oy-t[1],sz=oz-t[2],u=f*(sx*hx+sy*hy+sz*hz); if(u<0||u>1)continue;
    double qx=sy*az-sz*ay,qy=sz*ax-sx*az,qz=sx*ay-sy*ax,v=f*(dx*qx+dy*qy+dz*qz); if(v<0||u+v>1)continue; double w=f*(bx*qx+by*qy+bz*qz); if(w>1e-5&&w<best)best=w; }
   open+=nl*(best/far>=1?1:0.15*best/far); }
  out[i]=sum>0?open/sum:1; free(c);} }
"""
cf = os.path.join(WORK, "ao.c"); so = os.path.join(WORK, "ao.so")
open(cf, "w").write(SRC); subprocess.check_call(["gcc", "-O3", "-march=native", "-ffast-math", "-fopenmp", "-shared", "-fPIC", cf, "-o", so, "-lm"])
LIB = ctypes.CDLL(so)


def ao(p, n, soup, far=0.045, nd=72):
    k = np.arange(nd) + 0.5; z = 1 - 2 * k / nd; a = np.pi * (1 + 5 ** 0.5) * k; r = np.sqrt(1 - z * z)
    dirs = np.stack([r * np.cos(a), r * np.sin(a), z], 1).copy(); c = soup.mean(1); rr = np.linalg.norm(soup - c[:, None], axis=2).max(1); out = np.zeros(len(p))
    d = lambda x: np.ascontiguousarray(x, np.float64).ctypes.data_as(ctypes.c_void_p)
    arrs = [np.ascontiguousarray(x, np.float64) for x in (p, n, soup.reshape(-1, 9), c, rr, dirs)]
    ptr = [x.ctypes.data_as(ctypes.c_void_p) for x in arrs]
    LIB.ao(len(p), ptr[0], ptr[1], len(soup), ptr[2], ptr[3], ptr[4], nd, ptr[5], ctypes.c_double(far), out.ctypes.data_as(ctypes.c_void_p))
    return out


# ---------------------------------------------------------------- skeleton and file
BONES = ("upper", "fore", "twist", "hand")


def bone_weights(p):
    """upper | fore (elbow end) | twist (wrist end, turns with the hand) | hand."""
    t = (p - ELB) @ fore / L
    wh = ss(-0.020, 0.016, -(p @ np.array([0, 0, 1.0])))
    wu = 1 - ss(-0.10, 0.10, t); wt = ss(0.18, 0.95, t)
    w = np.stack([wu, (1 - wu) * (1 - wt), (1 - wu) * wt, np.zeros(len(p))], 1) * (1 - wh)[:, None]
    w[:, 3] = wh
    return w


def cyl(C, F, a, b, y0, y1, n=20):
    an = np.linspace(0, 2 * np.pi, n + 1); s = []
    for i in range(n):
        q = [C + np.array([a * np.cos(x), y, b * np.sin(x)]) @ F for x, y in ((an[i], y0), (an[i + 1], y0), (an[i + 1], y1), (an[i], y1))]
        s += [[q[0], q[1], q[2]], [q[0], q[2], q[3]]]
    return np.array(s)


meshes, info = [], {}
for name, (p, js, C, F) in hands.items():
    left = name[0] == "L"
    n = vnormals(p)
    Fg = F.copy()  # rows: x, y (handle), z -> grip frame
    to = lambda q: (q - C) @ Fg.T
    soup = p[tri[(tz[tri].min(1) > 0.2)]]
    h = dict(R_knife=lambda: cyl(C, F, *KN, -0.063, 0.075), L_grip=lambda: cyl(C, F, *BW, -0.09, 0.09), R_draw=lambda: np.zeros((0, 3, 3)))[name]()
    pieces = [("skin", p[VI], n[VI], UVN, SK)]
    cloth = [SLEEVE] + ([BRACER] if left else [])
    csoup = np.vstack([c[0][c[3]] for c in cloth])
    allsoup = np.vstack([soup, h, csoup]) if len(h) else np.vstack([soup, csoup])
    off = 0; cp, cn, cu, ct = [], [], [], []
    for c in cloth:
        cp.append(c[0]); cn.append(c[1]); cu.append(c[2]); ct.append(c[3] + off); off += len(c[0])
    pieces.append(("cloth", np.vstack(cp), np.vstack(cn), np.vstack(cu), np.vstack(ct)))
    prims = []
    for kind, q, nn, uv, t in pieces:
        o = ao(q, nn, allsoup) if kind == "skin" else ao(q, nn, np.vstack([soup, csoup]), 0.03, 40)
        w = bone_weights(q)
        if kind == "cloth" and left:  # a stiff cuff does not follow the bend of the wrist
            w[:, 2] += w[:, 3]; w[:, 3] = 0
        g, gn = to(q), nn @ Fg.T
        if left:
            g[:, 0] *= -1; gn[:, 0] *= -1; t = t[:, ::-1]
        prims.append(dict(p=g, n=gn, t=uv, i=t, w=w, c=ss(0, 1, 0.30 + 0.70 * o) if kind == "skin" else 0.35 + 0.65 * o))
    mir = np.array([-1.0 if left else 1.0, 1, 1])
    info[name] = dict(elbow=(to(ELB[None])[0] * mir).tolist(), wrist=(to(np.zeros((1, 3)))[0] * mir).tolist(), shoulder=(to((ELB + (H["upperarm02"] - ELB) * 1.0)[None])[0] * mir).tolist())
    meshes.append((name, prims))
    print(name, "verts", [len(x["p"]) for x in prims], "tris", [len(x["i"]) for x in prims], info[name])

blob = b""; views, acc = [], []


def view(a, ty, ct, mm=False, tgt=None):
    global blob
    blob += b"\0" * (-len(blob) % 4); v = dict(buffer=0, byteOffset=len(blob), byteLength=a.nbytes)
    if tgt:
        v["target"] = tgt
    views.append(v); blob += a.tobytes()
    d = dict(bufferView=len(views) - 1, componentType=ct, count=len(a), type=ty)
    if a.dtype.kind == "u" and ty != "SCALAR" and ct != 5121 or (ct == 5121 and mm is None):
        d["normalized"] = True
    if mm:
        d["min"], d["max"] = a.min(0).tolist(), a.max(0).tolist()
    acc.append(d); return len(acc) - 1


ms, nodes, skins, roots = [], [], [], []
mats = [dict(name="skin"), dict(name="cloth", doubleSided=True)]
for name, prims in meshes:
    pr = []
    for k, x in enumerate(prims):
        c = np.repeat((np.clip(x["c"], 0, 1) * 255 + 0.5).astype(np.uint8)[:, None], 4, 1); c[:, 3] = 255
        wq = x["w"] / x["w"].sum(1, keepdims=True)
        at = dict(POSITION=view(x["p"].astype("<f4"), "VEC3", 5126, True, 34962), NORMAL=view(x["n"].astype("<f4"), "VEC3", 5126, False, 34962), TEXCOORD_0=view(x["t"].astype("<f4"), "VEC2", 5126, False, 34962),
                  COLOR_0=view(c, "VEC4", 5121, None, 34962), JOINTS_0=view(np.tile(np.arange(4, dtype=np.uint8), (len(c), 1)), "VEC4", 5121, False, 34962), WEIGHTS_0=view(wq.astype("<f4"), "VEC4", 5126, False, 34962))
        pr.append(dict(attributes=at, indices=view(x["i"].astype("<u2").ravel(), "SCALAR", 5123, False, 34963), material=k))
    ms.append(dict(name=name, primitives=pr))
    b0 = len(nodes); i = info[name]
    heads = [np.array(i["elbow"]), np.array(i["elbow"]), np.array(i["elbow"]), np.array(i["wrist"])]
    for bn, h in zip(BONES, heads):
        nodes.append(dict(name=f"{name}_{bn}", translation=h.tolist()))
    ibm = np.tile(np.eye(4, dtype="<f4"), (4, 1, 1))
    for k, h in enumerate(heads):
        ibm[k, 3, :3] = -h  # column major
    skins.append(dict(joints=[b0 + k for k in range(4)], inverseBindMatrices=view(ibm, "MAT4", 5126)))
    nodes.append(dict(name=name, mesh=len(ms) - 1, skin=len(skins) - 1))
    nodes.append(dict(name=name + "_rig", children=list(range(b0, b0 + 5)), extras=dict(elbow=i["elbow"], wrist=i["wrist"])))
    roots.append(len(nodes) - 1)
blob += b"\0" * (-len(blob) % 4)
js = json.dumps(dict(asset=dict(version="2.0", generator="tools/weapons/build_arms.py"), scene=0, scenes=[dict(nodes=roots)], nodes=nodes, meshes=ms, skins=skins, materials=mats, accessors=acc, bufferViews=views, buffers=[dict(byteLength=len(blob))]), separators=(",", ":")).encode()
js += b" " * (-len(js) % 4)
dst = sys.argv[2] if len(sys.argv) > 2 else os.path.join(OUT, "arms.glb")
with open(dst, "wb") as fh:
    fh.write(struct.pack("<III", 0x46546C67, 2, 28 + len(js) + len(blob)) + struct.pack("<II", len(js), 0x4E4F534A) + js + struct.pack("<II", len(blob), 0x4E4942) + blob)
print("WROTE", dst, (28 + len(js) + len(blob)) // 1024, "KB")
