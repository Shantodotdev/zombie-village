"""Builds hen.glb, rooster.glb and duck.glb: blender -b --python tools/animals/birds_build.py

Each file holds two meshes, <bird>_lod0 and <bird>_lod1. Extra vertex data, read by
src/features/animals/bird-model.ts:  _skin = (part a, part b, share of b),  _open/_opennor = place and
normal with the wings spread. Joint positions are in the object's extras.
"""

import json
import math
import os
import sys

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import birds_shape as B

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../public/assets/models")
PARTS = "body neck1 neck2 neck3 head jaw wattle tail wingL wingR drumL shankL footL toesL drumR shankR footR toesR".split()
PI = {n: i for i, n in enumerate(PARTS)}
A = lambda *a: np.array(a, float)
unit = lambda a: a / (np.linalg.norm(a) + 1e-12)
M = A(-1, 1, 1)

WING = {
    # folded: shoulder end of the feather bases (z, y) top and bottom, tips; spread: joints
    "hen": dict(
        ell=(0.0915, 0.212, 0.118, -0.03, 0.225), joint=(0.062, 0.262, 0.066),
        sec=((0.030, 0.262), (0.052, 0.186), (-0.128, 0.268), (-0.100, 0.196), 0.030),
        pri=((0.010, 0.200), (0.020, 0.186), (-0.165, 0.262), (-0.135, 0.205), 0.022),
        gre=((0.052, 0.262), (0.070, 0.182), 0.072, 0.030), med=((0.074, 0.264), (0.090, 0.186), 0.052, 0.029),
        les=((0.094, 0.268), (0.106, 0.196), 0.040, 0.027), sca=((0.062, 0.283), -0.118, 0.055, 0.032),
        span=(0.055, 0.075, 0.095), chord=0.125, hand=0.150, n=(8, 5),
    ),
    "rooster": dict(
        ell=(0.0960, 0.280, 0.125, -0.01, 0.225), joint=(0.066, 0.345, 0.084),
        sec=((0.045, 0.342), (0.070, 0.258), (-0.110, 0.330), (-0.088, 0.258), 0.033),
        pri=((0.025, 0.270), (0.035, 0.255), (-0.150, 0.310), (-0.120, 0.262), 0.024),
        gre=((0.068, 0.342), (0.086, 0.252), 0.078, 0.034), med=((0.092, 0.344), (0.108, 0.258), 0.056, 0.032),
        les=((0.110, 0.350), (0.122, 0.270), 0.044, 0.030), sca=((0.075, 0.366), -0.090, 0.060, 0.033),
        span=(0.060, 0.085, 0.105), chord=0.135, hand=0.160, n=(8, 5),
    ),
    "duck": dict(
        ell=(0.1000, 0.172, 0.095, -0.035, 0.250), joint=(0.066, 0.212, 0.076),
        sec=((0.010, 0.214), (0.034, 0.150), (-0.140, 0.212), (-0.108, 0.158), 0.027),
        pri=((-0.010, 0.190), (0.0, 0.176), (-0.228, 0.226), (-0.190, 0.200), 0.018),
        gre=((0.036, 0.216), (0.054, 0.146), 0.096, 0.027), med=((0.066, 0.218), (0.082, 0.150), 0.056, 0.027),
        les=((0.090, 0.218), (0.104, 0.156), 0.042, 0.025), sca=((0.060, 0.230), -0.150, 0.075, 0.030),
        span=(0.075, 0.105, 0.115), chord=0.115, hand=0.190, n=(8, 6),
    ),
}
LEG = {
    # knee, hock, ankle; shank radius, toe length, thigh radii
    "hen": dict(knee=(0.046, 0.160, 0.036), hock=(0.046, 0.096, -0.024), foot=(0.045, 0.011, 0.008), r=0.0048, toe=0.052, thigh=(0.046, 0.0140)),
    "rooster": dict(knee=(0.048, 0.240, 0.040), hock=(0.047, 0.146, -0.036), foot=(0.047, 0.013, 0.012), r=0.0060, toe=0.064, thigh=(0.052, 0.0160)),
    "duck": dict(knee=(0.052, 0.126, 0.000), hock=(0.052, 0.078, -0.052), foot=(0.050, 0.009, -0.014), r=0.0050, toe=0.054, thigh=(0.036, 0.0130)),
}


class Mesh:
    def __init__(self):
        self.v, self.uv, self.sk, self.op, self.nh, self.f = [], [], [], [], [], []

    def add(self, P, uv, skin, F, open_=None, nhint=None):
        """P (n,3), uv (n,2), skin (3,) or (n,3); faces wound any way (nhint sets the side)."""
        o = len(self.v)
        P = np.asarray(P, float)
        n = len(P)
        self.v += list(P)
        self.uv += list(np.asarray(uv, float))
        self.sk += list(np.broadcast_to(np.asarray(skin, float), (n, 3)))
        self.op += list(P if open_ is None else np.asarray(open_, float))
        self.nh += list(np.full((n, 3), np.nan) if nhint is None else np.broadcast_to(nhint, (n, 3)))
        self.f += [tuple(i + o for i in q) for q in F]


def grid(n, m, closed=False):
    F = []
    for i in range(n - 1):
        for j in range(m if closed else m - 1):
            k = (j + 1) % m
            F.append((i * m + j, i * m + k, (i + 1) * m + k, (i + 1) * m + j))
    return F


def neck_parts(tube):
    """Stations of the joints from chest to skull."""
    return [("body", 6.5), ("neck1", 8.1), ("neck2", 9.6), ("neck3", 10.9), ("head", 12.1)]


def spine_skin(s):
    J = neck_parts(None)
    s = float(s)
    if s <= J[0][1]:
        return (0, 0, 0)
    for (a, x), (b, y) in zip(J, J[1:]):
        if s < y:
            k = (s - x) / (y - x)
            return (PI[a], PI[b], k * k * (3 - 2 * k))
    return (PI["head"], PI["head"], 0)


def body(m, tube, lod):
    ns = [0.0, 0.5, 1, 1.7, 2.5, 3.3, 4.1, 4.9, 5.6, 6.2, 6.7, 7.2, 7.7, 8.2, 8.8, 9.4, 10, 10.6, 11.1, 11.6, 12.1, 12.6, 13.1, 13.6, 14.1, 14.6, 15]
    seg = 11
    if lod:
        ns, seg = [0, 1.5, 3.3, 5, 6.5, 8, 9.5, 11, 12, 13.2, 14.3, 15], 5
    v = np.linspace(0, 1, seg)
    for side in (1, -1):
        P, U, S, N = [], [], [], []
        for s in ns:
            u = tube.u_of(s)
            q = tube.at(u, v)
            q[[0, -1], 0] = 0
            P.append(q * (M if side < 0 else 1))
            N.append(tube.normal(u, v) * (M if side < 0 else 1))
            U.append(B.body_uv(np.full(seg, u), v))
            S.append(np.tile(spine_skin(s), (seg, 1)))
        m.add(np.vstack(P), np.vstack(U), np.vstack(S), grid(len(ns), seg), nhint=np.vstack(N))
    # close both ends
    for s, d in ((0, -0.004), (15, 0.002)):
        u = tube.u_of(s)
        q = tube.at(u, v)
        ring = np.vstack([q, (q * M)[-2:0:-1]])
        c = ring.mean(0) + A(0, 0, d)
        n = len(ring)
        vv = np.concatenate([v, v[-2:0:-1]])
        uv = np.vstack([B.body_uv(np.full(n, u), vv), B.body_uv(u, 0.5)[None]])
        m.add(np.vstack([ring, c]), uv, spine_skin(s), [(i, (i + 1) % n, n) for i in range(n)], nhint=A(0, 0, np.sign(d)))


def loose(m, tube, count):
    """Painted feathers lifted off the body, so that the outline is feathered too."""
    rng = np.random.default_rng(5)
    chick = tube.name != "duck"
    pick = []
    for f in tube.feathers():
        u0, v0, l, w, pt, rid = f
        s = tube.station(np.clip(u0 - 0.5 * l / tube.L, 0, 1))
        if not 0.10 < v0 < 0.93 or s > (9.3 if chick else 8.3) or s < 0.5:
            continue
        k = 0.35
        if chick and 6.3 < s < 8.6:
            k = 2.6  # where the hackles fall over the shoulders
        if s < 3 and v0 > 0.45:
            k = 1.5  # saddle, next to the tail
        if s < 3.5 and v0 < 0.35:
            k = 1.1
        if 3 < s < 6 and 0.30 < v0 < 0.85:
            k = 0.05  # under the wing
        pick.append((rng.random() / k, f, s))
    pick.sort(key=lambda a: a[0])
    ts = A(0.30, 0.62, 0.88)
    for _, (u0, v0, l, w, pt, rid), s in sorted(pick[:count], key=lambda a: a[1][0]):
        P, U, N = [], [], []
        side = 1 if rng.random() < 0.5 else -1
        up = rng.uniform(0.6, 1.4) * (0.0048 if pt < 0.4 else 0.0026)
        for t in ts:
            o = B.outline(t, pt) * w / 2 / tube.girth(np.clip(u0 - 0.3 * l / tube.L, 0, 1))
            for c in (-1, 0, 1):
                u, v = np.clip(u0 - t * l / tube.L, 0, 1), np.clip(v0 + c * o, 0.0, 1.0)
                n = tube.normal(u, v)
                P.append(tube.at(u, v) + n * (up * t**2 + 0.0006 * (1 - abs(c))))
                U.append(B.body_uv(u, v))
                N.append(n)
        u, v = np.clip(u0 - l / tube.L, 0, 1), np.clip(v0, 0, 1)
        n = tube.normal(u, v)
        P.append(tube.at(u, v) + n * up)
        U.append(B.body_uv(u, v))
        N.append(n)
        F = grid(3, 3) + [(6, 7, 9), (7, 8, 9)]
        k = M if side < 0 else 1
        sk = [spine_skin(tube.station(np.clip(u0 - 0.35 * l / tube.L, 0, 1)))] * len(P)
        m.add(np.array(P) * k, U, sk, F, nhint=np.array(N) * k)


def blade(ts, kind, w, path, across, lift_n, box, camber=0.0016):
    """A feather along path(t); returns points, uv, faces, normals."""
    P, U, N = [], [], []
    for t in ts:
        c, a, n = path(t), across(t), lift_n(t)
        o = B.blade_outline(t, kind)
        for s in (-1, 0, 1):
            P.append(c + a * s * o * w / 2 + n * camber * (1 - abs(s)))
            U.append(B.box_uv(box, t, s * o * 0.97))
            N.append(unit(n + a * s * 0.45))
    k = len(ts)
    if kind in ("flight", "covert"):  # rounded end
        return np.array(P), np.array(U), grid(k, 3), np.array(N)
    P.append(path(1.0))
    U.append(B.box_uv(box, 0.995, 0))
    N.append(lift_n(1.0))
    return np.array(P), np.array(U), grid(k, 3) + [(3 * k - 3, 3 * k - 2, 3 * k), (3 * k - 2, 3 * k - 1, 3 * k)], np.array(N)


def wings(m, tube, bvh, lod):
    W = WING[tube.name]
    ax, cy, ay, cz, az = W["ell"]

    def flank(z, y):
        """Outside of the closed wing, seen from the side."""
        q = 1 - ((y - cy) / ay) ** 2 - ((z - cz) / az) ** 2
        x = ax * math.sqrt(max(q, 0.0)) if q > 0 else 0
        hit = bvh.ray_cast(Vector((0.4, y, z)), Vector((-1, 0, 0)))
        if hit[0] is not None:
            x = max(x, hit[0].x + 0.0015)
        return max(x, 0.022)

    def soft(z, y):
        return float(np.mean([flank(z + a, y + b) for a in (-0.008, 0, 0.008) for b in (-0.008, 0, 0.008)]))

    def nrm(z, y):
        e = 0.006
        return unit(A(1, -(soft(z, y + e) - soft(z, y - e)) / (2 * e), -(soft(z + e, y) - soft(z - e, y)) / (2 * e)))

    J = A(*W["joint"])
    s1, s2, s3 = W["span"]
    elbow, wrist = J + A(s1, 0.0, -0.035), J + A(s1 + s2, 0.004, 0.018)
    hand = wrist + A(s3 * 0.55, 0.0, -0.006)
    lerp = lambda a, b, k: A(*a) + (A(*b) - A(*a)) * k

    def feather(b, p, w, kind, box, lift, ob, od, ol, ow, olift, ts, part, sag=0.0):
        """Closed: base b to tip p in the side view. Spread: base ob, direction od, length ol."""
        d = p - b
        perp = unit(A(d[1], -d[0]))  # (z, y), pointing down
        if perp[1] > 0:
            perp = -perp

        def path(t):
            z, y = b + d * t + perp * sag * math.sin(math.pi * t)
            return A(soft(z, y) + lift + 0.0015 * t * t, y, z)

        def normal(t):
            z, y = b + d * t
            return nrm(z, y)

        acr = A(0, perp[1], perp[0])

        def across(t):
            n = normal(t)
            return unit(acr - n * (acr @ n))

        P, U, F, N = blade(ts, kind, w, path, across, normal, box)
        for q in P:
            hit = bvh.ray_cast(Vector((q[0], 1, q[2])), Vector((0, -1, 0)))
            if hit[0] is not None and q[1] > hit[0].y + lift * 0.3:
                q[1] = hit[0].y + lift * 0.3
        oacr = unit(np.cross(od, A(0, 1, 0)))
        if oacr[0] < 0:
            oacr = -oacr
        OP, _, _, ON = blade(ts, kind, ow, lambda t: ob + od * ol * t + A(0, olift - 0.10 * ol * t * t, 0), lambda t: oacr, lambda t: unit(A(0, 1, 0) + od * 0.15 * t), box)
        for side in (1, -1):
            k = M if side < 0 else 1
            sk = (0, 0, 0) if part is None else (PI["wingL" if side > 0 else "wingR"],) * 2 + (0,)
            m.add(P * k, U, sk, F, (P if part is None else OP) * k, N * k)
            m.openn.append((len(m.v) - len(P), (N if part is None else ON) * k))

    ns, np_ = W["n"]
    three, two = A(0, 0.5, 0.86, 0.985), A(0, 0.52, 0.83, 0.975)
    rng = np.random.default_rng(9)
    if lod:
        three, two, ns, np_ = A(0, 0.95), A(0, 0.95), 3, 2
    wide = 8 / ns if lod else 1
    b0, b1, p0, p1, w = W["sec"]
    a, b, c, d, pw = W["pri"]
    for i in range(np_):
        k = i / max(1, np_ - 1)
        ang = math.radians(14 + 62 * k)
        feather(lerp(b, a, k), lerp(d, c, k), pw * wide, "flight", B.FLIGHT[3 + i % 3], 0.0004 * i, wrist + (hand - wrist) * k, A(math.sin(ang), 0, -math.cos(ang)), W["hand"], 0.030 * wide, -0.001 * i, three, 1)
    for i in range(ns):
        k = i / (ns - 1)
        tip = lerp(p1, p0, k) + rng.normal(0, 0.0025, 2)
        feather(lerp(b1, b0, k), tip, w * wide, "flight", B.FLIGHT[i % 3], 0.0026 + 0.0011 * i, elbow + (wrist - elbow) * (1.05 - 1.35 * k), unit(A(0.10 - 0.25 * k, 0, -1)), W["chord"], 0.032 * wide, 0.001 * i, three, 1, sag=0.004)
    if not lod:
        for row, (key, n, lift, back, ol) in enumerate((("gre", 7, 0.0120, 0.0, 0.070), ("med", 7, 0.0135, 0.020, 0.050), ("les", 7, 0.0140, 0.036, 0.046))):
            q0, q1, ln, w = W[key]
            for i in range(n):
                k = i / (n - 1)
                b = lerp(q1, q0, k)
                b = b + rng.normal(0, 0.003, 2) + A(-0.016 * math.sin(math.pi * k) + (0.004 if i % 2 else -0.004), 0)
                p = b + A(-1, -0.16 + 0.26 * k + rng.normal(0, 0.04)) * ln * rng.uniform(0.92, 1.08)
                x = 1.55 - 1.85 * k
                ob = elbow + (wrist - elbow) * x if x < 1 else wrist + (hand - wrist) * (x - 1) * 1.6
                feather(b, p, w, "covert", B.COVERT[(i % 2 if tube.name == "duck" else i % 3) if row == 0 else 3 + (i + row) % 3], lift + 0.0006 * i - 0.006 * (row == 2), ob + A(0, 0, back), unit(A(0.12, 0, -1)), ol, 0.040, 0.006 + 0.003 * row, two, 1)
    # feathers of the shoulder that cover where wing and back meet
    (z, y), back, ln, w = W["sca"]
    for i in range(2 if lod else 5):
        k = i / (1 if lod else 4)
        b = A(z - 0.095 * k, y - 0.006 * k)
        feather(b, b + A(-ln * (1.3 if lod else 1), -0.012), w * (1.3 if lod else 1), "covert", B.COVERT[3 + i % 3], 0.0085 - 0.0008 * i, J, A(0, 0, -1), 0.05, 0.03, 0, two, None)


def fan(m, tube, lod):
    """Tail feathers."""
    T = PI["tail"]
    name = tube.name
    u0 = tube.at(0.0, 0.5) * A(0, 1, 1)

    def put(base, d, side_v, ln, w, kind, box, curl=0.0, ts=(0, 0.45, 0.86, 0.985), droop=0.0, part=T, arc=None):
        d, side_v = unit(d), unit(side_v)
        n = unit(np.cross(side_v, d))
        if n[1] < 0:
            n = -n

        def path(t):
            if arc:  # bends evenly from one steepness to the other
                a0, a1, out = arc
                q = np.radians(a0 + (a1 - a0) * np.linspace(0, max(t, 0), 24) ** 1.2)
                st = ln * t
                return base + A(out * st, np.sin(q).mean() * st, -np.cos(q).mean() * st)
            return base + d * ln * t + n * curl * ln * t * t + A(0, -droop * ln * max(t, 0) ** 2.2, 0)

        def lift(t):
            e = 0.02
            tg = unit(path(t + e) - path(t - e))
            q = np.cross(side_v, tg)
            return unit(q if q @ n > 0 else -q)

        def across(t):
            if not arc:
                return side_v
            tg = unit(path(t + 0.02) - path(max(t - 0.02, 0)))
            return unit(np.cross(tg, A(1, 0, 0)) * 0.92 + A(0.42, 0, 0))

        def face(t):
            if not arc:
                return lift(t)
            tg = unit(path(t + 0.02) - path(max(t - 0.02, 0)))
            q = np.cross(across(t), tg)
            return unit(q if q[0] > 0 else -q)

        P, U, F, N = blade(ts, kind, w, path, across, face, box, camber=w * 0.08)
        for s in (1, -1):
            k = M if s < 0 else 1
            m.add(P * k, U, (0 if part == 0 else T, T, 0), F, nhint=N * k)

    if name == "duck":
        n = 3 if lod else 6
        for i in range(n):
            k = i / (n - 1)
            a = math.radians(4 + 34 * k)
            put(u0 + A(0.003 + 0.018 * k, 0.001 - 0.003 * k, 0.045), A(math.sin(a), 0.10 - 0.10 * k, -math.cos(a)), A(1, -0.10, 0.4 * k), 0.118 - 0.030 * k, 0.026 * (2 if lod else 1), "covert", B.TAIL[i % 2], curl=0.10)
        return
    hen = name == "hen"
    up = 47 if hen else 52
    n = (3 if lod else 6)
    for i in range(n):
        k = i / (n - 1)
        a = math.radians(up - (24 if hen else 34) * k)
        d = A(0.05 + 0.16 * k, math.sin(a), -math.cos(a))
        ln = (0.128 - 0.018 * k) if hen else (0.150 - 0.02 * k)
        put(u0 + A(0.004 + 0.009 * k, -0.004 - 0.010 * k, 0.030), d, A(0.38, 0.72, 0.62), ln, (0.046 if hen else 0.040) * (1.7 if lod else 1), "flight", B.TAIL[i % 2], curl=0.06)
    # coverts at the root of the tail
    for i in range(0 if lod else 5):
        k = i / 4
        a = math.radians(up - 8 - 34 * k)
        put(u0 + A(0.006 + 0.016 * k, -0.002 - 0.020 * k, 0.034), A(0.12 + 0.24 * k, math.sin(a), -math.cos(a)), A(0.6, 0.6, 0.5), 0.074 if hen else 0.085, 0.036, "covert", (B.COVERT[3 + i % 3] if hen else B.TAIL[i % 2]), curl=-0.05 if hen else -0.25, ts=(0, 0.6, 0.96))
    if hen:
        return
    # sickles: two long ones and shorter ones below, arching over
    n = 2 if lod else 6
    for i in range(n):
        k = i / max(1, n - 1)
        a = math.radians(68 - 26 * k)
        put(u0 + A(0.003 + 0.013 * k, 0.002 - 0.012 * k, 0.026), A(0.03 + 0.14 * k, math.sin(a), -math.cos(a)), A(1.0, 0.25, 0.25), 0.400 - 0.190 * k, 0.044 - 0.012 * k, "sickle", B.TAIL[2], arc=(84 - 30 * k, -62 + 14 * k, 0.05 + 0.16 * k), ts=(0, 0.5, 0.9) if lod else (0, 0.18, 0.36, 0.54, 0.72, 0.88))
    # saddle hackles hanging down both sides of the tail
    if lod:
        return
    for i in range(9):
        k = i / 8
        u, v = tube.u_of(1.0 + 2.4 * k), 0.72 - 0.05 * (i % 3)
        p, q = tube.at(u, v), tube.normal(u, v)
        put(p + q * 0.001, A(0.30, -0.62, -0.70), A(0.1, 0.6, -0.8), 0.075, 0.013, "hackle", B.HACKLE[2 + i % 2], curl=0.03, ts=(0, 0.5), part=0)


def tubes(path, radii, seg, box, uv0, uv1, squash=1.0, up=A(0, 0, 1)):
    P, U = [], []
    for i, (p, r) in enumerate(zip(path, radii)):
        a, b = path[max(i - 1, 0)], path[min(i + 1, len(path) - 1)]
        d = unit(b - a)
        x = unit(np.cross(up, d))
        y = np.cross(d, x)
        k = i / (len(path) - 1)
        for j in range(seg + 1):
            t = 2 * math.pi * j / seg
            P.append(p + x * math.sin(t) * r + y * math.cos(t) * r * squash)
            s = j / seg * 2 - 1  # -1..1 round the back; 0 = away from `up`
            U.append(B.box_uv(box, uv0 + (uv1 - uv0) * k, s * 0.96))
    return np.array(P), np.array(U), grid(len(path), seg + 1)


def legs(m, tube, lod):
    L = LEG[tube.name]
    knee, hock, foot = A(*L["knee"]), A(*L["hock"]), A(*L["foot"])
    r, toe, duck = L["r"], L["toe"], tube.name == "duck"
    for side, X in ((1, "L"), (-1, "R")):
        k = M if side < 0 else 1
        drum, shank, ft, tt = (PI[n + X] for n in ("drum", "shank", "foot", "toes"))

        def add(P, U, S, F):
            m.add(np.array(P) * k, U, S, F)

        # drumstick, feathered: wears a piece of the flank's coat
        seg = 6 if lod else 10
        n = 3 if lod else 6
        r0, r1 = L["thigh"]
        top = knee + (knee - hock) * 0.25 - A(0.012, 0, 0)
        d = unit(hock - top)
        x = unit(np.cross(A(1, 0, 0), d))
        P, U, S = [], [], []
        for i in range(n):
            t = i / (n - 1)
            c = top + (hock - d * 0.004 - top) * t
            rr = r1 + (r0 - r1) * (1 - t) ** 1.15 * (1 + 0.25 * math.sin(math.pi * t))
            for j in range(seg + 1):
                a = 2 * math.pi * j / seg
                P.append(c + A(1, 0, 0) * math.cos(a) * rr * 0.72 + x * math.sin(a) * rr)
                v = 0.17 + 0.26 * (0.5 + 0.5 * math.cos(a))
                U.append(B.body_uv(tube.u_of(5.6 - 2.9 * t), v))
                S.append((0, drum, B.smooth(0.0, 0.45, t)))
        P.append(hock - d * 0.001)
        U.append(U[-1])
        S.append((drum, drum, 0))
        o = (n - 1) * (seg + 1)
        add(P, U, S, grid(n, seg + 1) + [(o + j, o + j + 1, len(P) - 1) for j in range(seg)])

        # shank
        seg = 4 if lod else 8
        down = foot - hock
        ts = (0, 1) if lod else (-0.07, 0.04, 0.5, 0.93, 1.03)
        rs = (1.1, 1.1) if lod else (0.9, 1.28, 0.95, 1.05, 1.0)
        path = [hock + down * t for t in ts]
        P, U, F = tubes(path, [r * q for q in rs], seg, B.SCALE, 0, 0.62, 1.12, up=A(0, 0, -1))
        S = np.repeat([(shank, ft, B.smooth(0.88, 1.03, t)) for t in ts], seg + 1, 0)
        add(P, U, S, F)
        if tube.name == "rooster" and not lod:
            q = hock + down * 0.68
            P, U, F = tubes([q + A(-0.003, 0, -0.004), q + A(-0.006, 0.001, -0.014), q + A(-0.008, 0.006, -0.022)], [0.0034, 0.0024, 0.0003], 5, B.BEAK, 0.4, 0.9)
            add(P, U, (shank, shank, 0), F)

        # toes with pads and claws
        fan_ = ((-24, 0.80), (4, 1.0), (32, 0.86)) if not duck else ((-20, 0.90), (6, 1.0), (32, 0.90))
        fr = r * 0.80
        tips = []
        for deg, ln in fan_:
            a = math.radians(deg)
            d = A(math.sin(a), 0, math.cos(a))
            ln *= toe
            y = lambda t: 0.0042 + (foot[1] - 0.0055) * (1 - t) ** 2.2
            if lod:
                st, rs = (0, 1), (1, 0.4)
            else:
                st, rs = (0, 0.22, 0.42, 0.55, 0.80, 0.90, 1.06), (1.05, 1.0, 0.80, 0.94, 0.76, 0.52, 0.06)
            path = [A(foot[0], y(min(t, 1)) - (0.002 if t > 1 else 0), foot[2]) + d * ln * t for t in st]
            P, U, F = tubes(path, [fr * q for q in rs], 3 if lod else 5, B.SCALE, 0.40, 1.0, 0.85, up=A(0, -1, 0))
            if not lod:
                U[-12:] = B.box_uv(B.BEAK, np.repeat([0.94, 0.985], 6), 0)
                P = np.vstack([P])
            w = B.smooth(0.12, 0.6, np.repeat(st, (3 if lod else 5) + 1))
            S = np.stack([np.full(len(w), ft), np.full(len(w), tt), w], 1)
            add(P, U, S, F)
            tips.append((d, ln, y))
        if duck:
            # webs, scalloped at the rim
            for (d0, l0, y), (d1, l1, _) in zip(tips, tips[1:]):
                P, U, S = [], [], []
                rows = (0.1, 0.5, 0.92)
                for t in rows:
                    for j in range(5):
                        q = j / 4
                        p = d0 * l0 * (1 - q) + d1 * l1 * q
                        p = p * t * (1 - 0.13 * math.sin(math.pi * q) * t)
                        P.append(A(foot[0], y(t) - 0.0012, foot[2]) + p)
                        U.append(B.box_uv(B.WEB, t, q * 1.8 - 0.9))
                        S.append((ft, tt, B.smooth(0.12, 0.6, t)))
                add(P, U, S, grid(3, 5))
        if not lod:
            ln = toe * (0.42 if not duck else 0.20)
            h = 0.010 if duck else 0.004
            path = [A(foot[0] - 0.002, foot[1] - 0.002 + (h if duck else 0), foot[2] - 0.002) + A(-0.25, 0, -1) * ln * t + A(0, -(foot[1] - 0.006) * t * (0 if duck else 1), 0) for t in (0, 0.55, 0.8, 1.05)]
            P, U, F = tubes(path, [fr * 0.85, fr * 0.7, fr * 0.5, 0.0004], 5, B.SCALE, 0.5, 1.0, up=A(0, -1, 0))
            add(P, U, (ft, ft, 0), F)


def head(m, tube, lod):
    H, name = PI["head"], tube.name
    face = tube.mid(15)
    duck = name == "duck"
    big = 1.0 if name == "hen" else 1.18
    ez, ey = tube.spec["eye"]
    # beak: rings (forward, up, half width, height above and below)
    seg = 6 if lod else 8

    def shell(rings, part, t0=0.02, t1=0.98, cap=True):
        P, U = [], []
        n = len(rings)
        for i, (z, y, w, a, b) in enumerate(rings):
            for j in range(seg):
                t = 2 * math.pi * j / seg
                c = math.cos(t)
                P.append(face + A(math.sin(t) * w, y + c * (a if c > 0 else b), z))
                s = math.sin(t) * 0.5 if c >= 0 else math.copysign(1 - abs(math.sin(t)) * 0.5, math.sin(t))
                U.append(B.box_uv(B.BEAK, t0 + (t1 - t0) * i / (n - 1), s))
        F = grid(n, seg, True) + ([tuple(range((n - 1) * seg, n * seg))] if cap else [])
        m.add(P, U, part, F)

    if duck:
        top = [(-0.012, 0.004, 0.0128, 0.0125, 0.004), (0.004, 0.0015, 0.0112, 0.0118, 0.002), (0.018, -0.003, 0.0100, 0.0068, 0.0018), (0.032, -0.0065, 0.0108, 0.0042, 0.0018), (0.044, -0.0080, 0.0118, 0.0034, 0.0018), (0.053, -0.0090, 0.0098, 0.0028, 0.0018), (0.0575, -0.0105, 0.0045, 0.0014, 0.0012)]
        low = [(-0.008, -0.0040, 0.0100, 0.003, 0.0035), (0.018, -0.0062, 0.0085, 0.001, 0.0030), (0.040, -0.0098, 0.0098, 0.001, 0.0022), (0.053, -0.0108, 0.0070, 0.0006, 0.0012)]
    else:
        q = big
        top = [(-0.006 * q, 0.0010, 0.0066 * q, 0.0062 * q, 0.0024), (0.003 * q, 0.0008, 0.0056 * q, 0.0056 * q, 0.0020), (0.010 * q, -0.0004, 0.0042 * q, 0.0044 * q, 0.0016), (0.016 * q, -0.0026, 0.0026 * q, 0.0026 * q, 0.0016), (0.0205 * q, -0.0062, 0.0008, 0.0008, 0.0010)]
        low = [(-0.004 * q, -0.0026, 0.0052 * q, 0.0010, 0.0034 * q), (0.006 * q, -0.0030, 0.0042 * q, 0.0008, 0.0026 * q), (0.0145 * q, -0.0042, 0.0014, 0.0005, 0.0010)]
    shell(top[:: 2 if lod and duck else 1], (H, H, 0))
    if not lod:
        shell(low, (PI["jaw"], PI["jaw"], 0), 0.05, 0.6)

    # eyes, set a little into the head
    r = tube.spec["eye_r"]
    u, v = tube.find(ez, ey)
    p, n = tube.at(u, v), tube.normal(u, v)
    n = unit(n * A(1, 0.6, 0.5) + A(0.5, 0, 0.12))
    zax = unit(A(0, 0, 1) - n * n[2])
    yax = np.cross(zax, n)
    yax = yax if yax[1] > 0 else -yax
    rings, eseg = (3, 8) if not lod else (2, 5)
    c = p - n * r * 0.42
    P, U, N = [c + n * r], [B.box_uv(B.EYE, 0.5, 0)], [n]
    for i in range(1, rings + 1):
        a = i / rings * 1.22
        for j in range(eseg):
            t = 2 * math.pi * j / eseg
            q = zax * math.cos(t) + yax * math.sin(t)
            P.append(c + (n * math.cos(a) + q * math.sin(a)) * r)
            N.append(unit(P[-1] - c))
            k = i / rings * 0.98
            U.append(B.box_uv(B.EYE, 0.5 + 0.5 * k * math.cos(t), -k * math.sin(t)))
    F = [(0, 1 + j, 1 + (j + 1) % eseg) for j in range(eseg)]
    for i in range(rings - 1):
        for j in range(eseg):
            a, b = 1 + i * eseg + j, 1 + i * eseg + (j + 1) % eseg
            F.append((a, b, b + eseg, a + eseg))
    for k in (1, M):
        m.add(np.array(P) * k, U, (H, H, 0), F, nhint=np.array(N) * k)
    # rim of the lids
    if not lod:
        P, U = [], []
        for j in range(eseg + 1):
            t = 2 * math.pi * j / eseg
            q = zax * math.cos(t) + yax * math.sin(t) * 0.90
            for rr, h in ((0.80, 0.62), (1.02, 0.60), (1.30, 0.22)):
                P.append(c + (q * rr + n * h) * r)
                U.append(B.box_uv(B.SKIN, 0.1 + 0.1 * j / eseg, rr - 1) if not duck else B.body_uv(tube.find(ez - 0.012, ey + 0.006)[0], v))
        for k in (1, M):
            m.add(np.array(P) * k, U, (H, H, 0), grid(eseg + 1, 3))
    if duck:
        return

    # comb: a notched blade along the top of the skull
    cock = name == "rooster"
    zs = [ez - 0.036 * big - 0.006 * cock, ez + 0.022 * big]
    hgt = 0.016 if not cock else 0.037
    pts = [0.12, 0.62, 0.48, 0.88, 0.58, 1.0, 0.60, 0.92, 0.52, 0.66, 0.14]
    if lod:
        pts = [0.1, 0.8, 0.9, 0.5]
    P, U, F = [], [], []
    n = len(pts)
    for i, h in enumerate(pts):
        t = i / (n - 1)
        z = zs[0] + (zs[1] - zs[0]) * t
        uu, _ = tube.find(z, 9)
        ybase = float(np.interp(z, tube.q[600:, 0], tube.q[600:, 1])) - 0.0025
        lean = -0.35 * h * hgt * (1 - t) * (1.2 if cock else 0.6)
        th = 0.0034 * big * (1.2 if cock else 1)
        droop = 0 if cock else 0.0025 * h  # a hen's comb flops to one side
        for x, f in ((-th, 0), (-th * 0.75, 0.5), (0, 1), (th * 0.75, 0.5), (th, 0)):
            P.append(A(x + droop * f * f * 2, ybase + f * h * hgt, z + lean * f))
            U.append(B.box_uv(B.SKIN, 0.05 + 0.9 * t, f * h * 1.6 - 0.8))
    m.add(P, U, (H, H, 0), grid(n, 5))

    # wattles and ear lobes: flat drops of skin
    def drop(top_, size, part, box, lean=0.0):
        rs, sg = (5, 7) if not lod else (3, 4)
        P, U = [], []
        for i in range(rs):
            t = i / (rs - 1)
            w = math.sin(math.pi * min(0.97, 0.12 + 0.88 * t ** 0.8)) ** 0.8
            for j in range(sg):
                a = 2 * math.pi * j / sg
                P.append(top_ + A(math.sin(a) * size[0] * w + lean * t, -size[1] * t, math.cos(a) * size[2] * w))
                U.append(B.box_uv(box, 0.1 + 0.7 * t, math.cos(a) * 0.7))
        for k in (1, M):
            m.add(np.array(P) * k, U, part, grid(rs, sg, True))

    W = PI["wattle"]
    chin = tube.at(tube.u_of(14.1), 0.16)
    drop(chin + A(0.002, 0.004, -0.002), (0.0026, 0.019, 0.0072) if not cock else (0.0036, 0.043, 0.0125), [(W, W, 0)], B.SKIN, 0.002)


def build(name, lod, count):
    tube = B.Tube(name)
    m = Mesh()
    m.openn = []
    body(m, tube, lod)
    bvh = BVHTree.FromPolygons([Vector(v) for v in m.v], m.f)
    if not lod:
        loose(m, tube, count)
    wings(m, tube, bvh, lod)
    fan(m, tube, lod)
    legs(m, tube, lod)
    head(m, tube, lod)

    V, O, NH = np.array(m.v), np.array(m.op), np.array(m.nh)
    # wind the faces to their hints, then smooth normals over equal points of a part
    F = []
    for f in m.f:
        q = [f] if len(f) == 3 else [(f[0], f[1], f[2]), (f[0], f[2], f[3])] if len(f) == 4 else [(f[0], f[i], f[i + 1]) for i in range(1, len(f) - 1)]
        for a, b, c in q:
            n = np.cross(V[b] - V[a], V[c] - V[a])
            if np.linalg.norm(n) < 1e-10:
                continue
            h = NH[[a, b, c]].sum(0)
            if not np.isnan(h).any() and n @ h < 0:
                b, c = c, b
            F.append((a, b, c))
    F = np.array(F)
    # closed parts without a hint: outward by signed volume, per connected shell
    lab = np.arange(len(V))
    key = {}
    for i, v in enumerate(V):
        if np.isnan(NH[i, 0]):
            j = key.setdefault(tuple(np.round(v, 6)), i)
            lab[i] = j
    root = lab.copy()

    def find(i):
        while root[i] != i:
            root[i] = root[root[i]]
            i = root[i]
        return i

    for a, b, c in F:
        if np.isnan(NH[a, 0]):
            for p, q in ((a, b), (b, c)):
                x, y = find(lab[p]), find(lab[q])
                if x != y:
                    root[max(x, y)] = min(x, y)
    shells = {}
    for i, (a, b, c) in enumerate(F):
        if np.isnan(NH[a, 0]):
            shells.setdefault(find(lab[a]), []).append(i)
    for ids in shells.values():
        t = F[ids]
        o = V[t].reshape(-1, 3).mean(0)
        vol = np.sum((V[t[:, 0]] - o) * np.cross(V[t[:, 1]] - o, V[t[:, 2]] - o))
        if vol < 0:
            F[ids] = F[ids][:, [0, 2, 1]]
    N = np.zeros_like(V)
    fn = np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]])
    for j in range(3):
        np.add.at(N, lab[F[:, j]], fn)
    N = N[lab]
    N /= np.linalg.norm(N, axis=1, keepdims=True) + 1e-12
    has = ~np.isnan(NH[:, 0])
    N[has] = NH[has]
    ON = N.copy()
    for o, n in m.openn:
        ON[o : o + len(n)] = n

    me = bpy.data.meshes.new(f"{name}_lod{lod}")
    to = lambda a: np.stack([a[:, 0], -a[:, 2], a[:, 1]], 1)
    me.from_pydata(to(V).tolist(), [], F.tolist())
    uv = me.uv_layers.new(name="UVMap")
    U = np.array(m.uv)
    U[:, 1] = 1 - U[:, 1]  # the exporter flips v
    uv.data.foreach_set("uv", U[F.ravel()].astype(np.float32).ravel())
    for key_, arr in (("_skin", np.array(m.sk)), ("_open", O), ("_opennor", ON)):
        me.attributes.new(key_, "FLOAT_VECTOR", "POINT").data.foreach_set("vector", arr.astype(np.float32).ravel())
    me.polygons.foreach_set("use_smooth", np.ones(len(F), bool))
    me.normals_split_custom_set_from_vertices(to(N).tolist())
    ob = bpy.data.objects.new(me.name, me)
    bpy.context.scene.collection.objects.link(ob)

    L, W = LEG[name], WING[name]
    J = {p: tube.mid(s) for p, s in neck_parts(tube)}
    J["body"] = A(0, L["knee"][1] + 0.02, 0.0)
    J["jaw"] = tube.mid(15) + A(0, -0.002, -0.014)
    J["wattle"] = tube.at(tube.u_of(14.1), 0.16) * A(0, 1, 1) + A(0, 0.002, 0)
    J["tail"] = tube.mid(1.2)
    for s, X in ((1, "L"), (-1, "R")):
        k = M if s < 0 else 1
        J["wing" + X] = A(*W["joint"]) * k
        J["drum" + X], J["shank" + X], J["foot" + X] = A(*L["knee"]) * k, A(*L["hock"]) * k, A(*L["foot"]) * k
        J["toes" + X] = (A(*L["foot"]) + A(0.004, -0.004, L["toe"] * 0.3)) * k
    ob["joints"] = json.dumps([[round(float(c), 5) for c in J[p]] for p in PARTS])
    ob["neckBase"] = json.dumps([round(float(c), 5) for c in tube.mid(6.9)])
    ob["beak"] = json.dumps([0, *(round(float(c), 5) for c in (tube.mid(15) + (A(0, -0.010, 0.055) if name == "duck" else A(0, -0.006, 0.021)))[1:])])
    print(f"BIRD {name} lod{lod}: {len(F)} triangles, {len(V)} vertices")
    return ob


bpy.ops.wm.read_factory_settings(use_empty=True)
for bird, count in (("hen", 52), ("rooster", 14), ("duck", 54)):
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o)
    for lod in (0, 1):
        build(bird, lod, count)
    bpy.ops.object.select_all(action="SELECT")
    dst = os.path.abspath(f"{OUT}/{bird}.glb")
    bpy.ops.export_scene.gltf(
        filepath=dst, export_format="GLB", use_selection=True, export_attributes=True, export_extras=True,
        export_animations=False, export_materials="NONE", export_yup=True,
    )
    print("BIRD bytes", bird, os.path.getsize(dst))
