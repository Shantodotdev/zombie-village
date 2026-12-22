"""Textures of the farm animals, painted from 3D position.

skin.jpg  bare skin, hooves, eyes in colour; coat in a neutral tone    nor.jpg  normals
arm.jpg   R ambient occlusion, G roughness, B coat mask
coat.jpg  R, G patterns (0.5 = edge), B nose and lips
fur.jpg   tiling coat: R strand or curl height, G,B normal
"""

from common import *


def save(tex, name, arr, q=88):
    h, w = arr.shape[:2]
    a = np.ones((h, w, 4), np.float32)
    a[..., :3] = np.clip(arr, 0, 1)
    im = bpy.data.images.new(name, w, h, alpha=True)
    im.pixels.foreach_set(a.ravel())
    im.filepath_raw = os.path.join(tex, name + ".jpg")
    im.file_format = "JPEG"
    im.save(quality=q)
    bpy.data.images.remove(im)


def fur_tile(tex, name, n=512):
    r = np.random.default_rng(11)
    if name == "sheep":  # curly locks: spiral ridges inside warped cells
        cells = r.uniform(0, 1, (230, 2))
        yy, xx = np.mgrid[0:n, 0:n] / n
        warp = lambda s, f: sum(np.sin(2 * np.pi * (f * k * xx + (3 - k) * f * yy) + r.uniform(0, 6)) for k in range(4)) * s
        X, Y = xx + warp(0.006, 2), yy + warp(0.006, 2)
        d1, d2 = np.full((n, n), 9.0), np.full((n, n), 9.0)
        ang, tw = np.zeros((n, n)), np.zeros((n, n))
        for cx, cy in cells:
            dx, dy = (X - cx + 0.5) % 1 - 0.5, (Y - cy + 0.5) % 1 - 0.5
            d = np.hypot(dx, dy)
            m = d < d1
            d2 = np.where(m, d1, np.minimum(d2, d))
            ang = np.where(m, np.arctan2(dy, dx) + cx * 40, ang)
            tw = np.where(m, 1 if cy > 0.5 else -1, tw)
            d1 = np.where(m, d, d1)
        clump = np.clip((d2 - d1) * 30, 0, 1) ** 0.6
        curl = 0.5 + 0.5 * np.sin(ang * tw + d1 * 330)
        fine = r.uniform(0, 1, (n, n))
        for _ in range(2):
            fine = (fine + np.roll(fine, 1, 0) + np.roll(fine, 1, 1) + np.roll(fine, -1, 0)) / 4
        h = clump * (0.52 + 0.36 * curl) + (fine - 0.5) * 0.45
        amp = 1.6
    else:  # strands, seen along +v
        h = np.zeros((n, n), np.float32)
        long = name == "dog"
        for i in range(7500 if long else 2600):
            x, y = r.uniform(0, n, 2)
            ln = int(r.uniform(30, 90) if long else r.uniform(18, 40))
            k = np.arange(ln)
            t = k / ln
            px = x + r.normal(0, 0.2) * k + np.sin(t * 3 + x) * 3
            prof = r.uniform(0.3, 1) * (1 - 0.6 * t) * np.minimum(1, t * 5)
            for d in (-1, 0, 1):
                iy, ix = (y + k).astype(int) % n, (px + d).astype(int) % n
                h[iy, ix] = np.maximum(h[iy, ix], prof * (1 if d == 0 else 0.7))
        amp = 1.0
    h = np.clip(h, 0, 1)
    b = (h * 2 + np.roll(h, 1, 1) + np.roll(h, -1, 1)) / 4
    gx, gy = np.roll(b, -1, 1) - np.roll(b, 1, 1), np.roll(b, -1, 0) - np.roll(b, 1, 0)
    save(tex, "fur", np.stack([h, 0.5 - gx * amp / 2, 0.5 - gy * amp / 2], 2), 90)


def blot(P, seed, scale, bias, edge=5.0):
    w = np.stack([fbm(P * scale * 1.3 + seed * 3.1, 3, k + seed) for k in range(3)], 1) - 0.5
    return np.clip(0.5 + (fbm((P + w * 0.6 / scale) * scale + seed * 7.7, 3, 31 + seed) + (fbm(P * scale * 6, 2, 9) - 0.5) * 0.05 - bias) * edge, 0, 1)


def run(mesh, name, S, tex, eyes, mouth_h):
    os.makedirs(tex, exist_ok=True)
    fur_tile(tex, name)
    M = rasterize(mesh)
    ER = S["eye"][2]
    J = S["joints"]
    flat = M["part"].ravel()
    ii = np.nonzero(flat >= 0)[0]
    pt = flat[ii]
    P, N, T, B = (M[k].reshape(-1, 3)[ii].astype(float) for k in "PNTB")
    N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-9)
    ao = M["ao"].ravel()[ii]
    n = len(P)
    y, z = P[:, 1], P[:, 2]
    H = head_coords(P)
    hx, t, h = H.T
    body = pt == BODY
    head = body & (y < J["Head"][1] + 0.02) & (t > -0.01)
    tip = S["head"][-1][0]
    pig, dog = name == "pig", name == "dog"

    q = np.stack([P[:, 0] * 420, (y - z * 0.5) * 380, (z + y * 0.5) * 90], 1) + noise(P * 30, 60)[:, None] * 2
    hair = noise(q, 61) * 0.65 + noise(q * 2.1, 62) * 0.35
    col = np.full((n, 3), 0.72, np.float32)
    col *= (1 + (hair - 0.5) * (0.12 if pig else 0.30))[:, None] * (0.90 + 0.20 * fbm(P * 18, 3, 63))[:, None]
    hide = np.ones(n, np.float32)
    rough = np.full(n, 0.62 if pig else 0.82, np.float32)

    if pig:  # flushed skin where it is thin, scurf on the back
        flush = np.maximum(smooth(0.13, 0.05, z), np.maximum(smooth(0.14, 0.28, t) * head, (pt == EAR) * 0.8))
        flush = np.maximum(flush, smooth(0.30, 0.20, z) * 0.5)
        col = mix(col, (0.74, 0.58, 0.55), flush * 0.7)
        col = mix(col, (0.62, 0.55, 0.47), smooth(0.5, 0.7, fbm(P * 9, 4, 64)) * smooth(0.45, 0.65, z) * 0.6)

    # nose
    if pig:
        nose = smooth(tip - 0.016, tip - 0.006, t) * head
        nc = (0.70, 0.44, 0.41)
    elif dog:
        nose = smooth(1.15, 0.85, ell(P, tuple(head_pt(0, tip - 0.004, 0.004)), (0.0165, 0.017, 0.0135))) * head
        nc = (0.075, 0.065, 0.065)
    else:
        nose = smooth(1.1, 0.7, ell(P, tuple(head_pt(0, tip - 0.004, -0.002)), (0.022, 0.018, 0.020))) * head
        nc = (0.42, 0.29, 0.27)
    pores = noise(P * 420, 96)
    col = mix(col, nc, nose)
    col *= (1 - nose * 0.25 * smooth(0.6, 0.3, pores))[:, None]
    rough += (0.34 - rough) * nose
    hide *= 1 - nose
    c, r, _ = S["nostril"]
    hole = smooth(1.1, 0.6, ell(H, c, np.array(r) * (0.72, 1.4, 0.8))) * head
    col = mix(col, (0.05, 0.03, 0.03), hole)
    hide *= 1 - hole
    m0 = S["mouth"][0][0]
    lw = 0.0030 if pig else 0.0022
    lip = smooth(lw * 2.2, lw * 0.8, np.abs(h - mouth_h(t))) * smooth(m0, m0 + 0.025, t) * head
    col = mix(col, (0.10, 0.065, 0.06), lip * (0.7 if pig else 0.9))
    hide *= 1 - lip * 0.9

    near = np.full(n, 9.0)
    eye, lid = pt == EYE, pt == LID
    for cc, look, fwd, up in eyes:
        d = P - cc
        rr = np.linalg.norm(d, axis=1)
        f_, u_ = d @ fwd / ER, d @ up / ER
        m = eye & (rr < ER * 1.5)
        rho = np.hypot(f_[m], u_[m])
        an = np.arctan2(u_[m], f_[m])
        st = noise(np.stack([np.cos(an) * 12, np.sin(an) * 12, rho * 2], 1), 85)
        iris = np.array(S["iris"]) * (0.65 + 0.7 * st)[:, None] * (1.1 - 0.6 * smooth(0.5, 0.82, rho))[:, None]
        e = iris + (np.array(S["white"]) - iris) * smooth(0.82, 0.92, rho)[:, None]
        pup = smooth(1.12, 0.9, np.hypot(f_[m] / S["pupil"][0], u_[m] / S["pupil"][1]))
        col[m] = mix(e, (0.012, 0.010, 0.012), pup)
        near = np.minimum(near, np.hypot(f_ / 1.5, u_) + (rr > ER * 2.6) * 9)
    rough[eye] = 0.06
    hide[eye] = 0
    ring = smooth(1.35, 0.8, near) * (body | lid)
    col = mix(col, (0.50, 0.33, 0.30) if pig else (0.10, 0.075, 0.07), smooth(0.0, 0.5, ring) * 0.95)
    hide *= 1 - smooth(0.5, 1.0, ring)

    ear = pt == EAR
    fr = S["ear"]["front"]
    inner = ear & (N @ np.array((0, fr[1], fr[2])) > 0.25)
    col = mix(col, (0.72, 0.48, 0.44) if pig else (0.55, 0.40, 0.36), inner * 0.7)
    hide *= 1 - inner * (0.3 if pig else 0.55)
    hoof = pt == HOOF
    hr = noise(P * np.array([60, 60, 380]), 81)
    col[hoof] = (np.array((0.36, 0.28, 0.22)) if pig else np.array((0.17, 0.145, 0.125))) * (0.7 + 0.6 * hr[hoof])[:, None]
    rough[hoof] = 0.5
    hide[hoof] = 0
    if dog:  # pads and claws
        claw = body & (z < 0.022) & (N[:, 1] < -0.55) & (z > 0.004)
        col = mix(col, (0.12, 0.10, 0.09), claw * smooth(0.55, 0.85, -N[:, 1]) * 0.7)
    col *= np.where(eye, 1.0, 0.45 + 0.55 * ao)[:, None]

    # ---- patterns
    ax = np.abs(P[:, 0])
    if pig:
        a, b = blot(P, 3, 4.2, 0.60), blot(P, 8, 7.5, 0.63)
    elif not dog:  # R: bare face and legs, G: stained, dusty wool
        shank = (ax > 0.05) * (np.minimum(np.abs(y + 0.28), np.abs(y - 0.40)) < 0.09)
        a = np.maximum(smooth(0.004, 0.022, t) * (y < J["Head"][1] - 0.012), smooth(0.40, 0.34, z) * np.maximum(shank, z < 0.30))
        a = np.maximum(a, (ear | lid) * 1.0)
        b = np.clip(0.5 + (fbm(P * 7, 4, 12) - 0.5) * 2.5 + smooth(0.5, 0.3, z) * 0.3, 0, 1)
    else:  # collie: white blaze, collar, chest, legs, tail tip; tan points
        j = (fbm(P * 30, 3, 4) - 0.5) * 0.035
        w = -9 * np.ones(n)
        w = np.maximum(w, 0.014 + 0.012 * smooth(0.09, 0.03, t) + 0.020 * smooth(0.12, 0.19, t) - ax + j * 0.4 - 0.2 * ~(t > 0.0))  # blaze, muzzle
        w = np.maximum(w, 0.055 - np.abs(y + 0.235 - (z - 0.5) * -0.55) + j - 0.05 * smooth(0.50, 0.62, z) - 2.0 * (z < 0.25) - 0.3 * (t > 0.0))  # collar
        w = np.maximum(w, np.where((y < -0.10) & ((t < 0.0) | (z < 0.36)) & ((y < -0.16) | (z < 0.24)), (0.40 - z) * 0.7 + j, -9))  # chest and forelegs
        w = np.maximum(w, 0.13 - z + j - 0.3 * (y < 0.1))  # hind feet
        w = np.maximum(w, np.where((y > -0.1) & (y < 0.2) & (z > 0.24), (0.295 - z) * 0.6 + j, -9))
        w[ear | lid] = -1
        tail = pt == TAIL
        w[tail] = (y[tail] - 0.505) + j[tail]
        a = np.clip(0.5 + w * 14, 0, 1)
        g = np.maximum(1 - ell(H, (0.033, 0.080, 0.034), (0.013, 0.012, 0.010)), 0) * 2.5 * head  # brows
        g = np.maximum(g, smooth(0.10, 0.13, t) * smooth(0.012, 0.022, ax) * smooth(0.002, -0.014, h) * head)
        g = np.maximum(g, smooth(0.24, 0.17, z) * smooth(0.09, 0.14, z) * (N[:, 1] < 0.4))
        g = np.maximum(g, inner * 0.8)
        b = np.clip(g + (fbm(P * 40, 2, 5) - 0.5) * 0.3, 0, 1)
    lipm = smooth(lw * 4, lw * 2, np.abs(h - mouth_h(t))) * smooth(m0 - 0.01, m0 + 0.02, t) * head
    ns = np.maximum(smooth(0, 0.4, nose), lipm)

    # ---- normals from a height field
    def height(Q):
        Hq = head_coords(Q)
        k = np.stack([Q[:, 0] * 420, (Q[:, 1] - Q[:, 2] * 0.5) * 380, (Q[:, 2] + Q[:, 1] * 0.5) * 90], 1) + noise(Q * 30, 60)[:, None] * 2
        o = noise(k, 61) * (0.0003 if pig else 0.0009) * hide
        o += fbm(Q * 40, 3, 95) * 0.0013 * hide
        o += noise(Q * 420, 96) * 0.0005 * nose
        o += noise(Q * np.array([60, 60, 380]), 81) * 0.0007 * hoof
        if pig:
            o += fbm(Q * np.array([30, 90, 30]), 3, 97) * 0.0032 * body * smooth(0.10, 0.2, z)
            wr = np.sin((Hq[:, 1] + noise(Q * 22, 93) * 0.014) * 2 * math.pi / 0.017)
            o += wr * 0.0013 * np.clip(1.2 - ell(Hq, (0.0, 0.20, 0.03), (0.09, 0.085, 0.05)), 0, 1) * head
        return o

    h0 = height(P)
    e = 0.0008
    g = np.stack([(height(P + np.eye(3)[k] * e) - h0) / e for k in range(3)], 1)
    g -= N * (g * N).sum(1, keepdims=True)
    g *= (~eye)[:, None]
    nn = N - g
    nn /= np.linalg.norm(nn, axis=1, keepdims=True)
    T = T - N * (T * N).sum(1, keepdims=True)
    T /= np.maximum(np.linalg.norm(T, axis=1, keepdims=True), 1e-9)
    B2 = np.cross(N, T)
    B2 *= np.sign((B2 * B).sum(1, keepdims=True) + 1e-12)
    ts = np.stack([(nn * T).sum(1), (nn * B2).sum(1), (nn * N).sum(1)], 1) * 0.5 + 0.5

    mask = M["part"] >= 0
    for f, v in (("skin", col), ("nor", ts), ("arm", np.stack([ao, np.clip(rough, 0.04, 1), hide], 1)), ("coat", np.stack([a, b, ns], 1))):
        im = np.zeros((RES * RES, 3), np.float32)
        im[ii] = v
        save(tex, f, dilate(im.reshape(RES, RES, 3), mask), 90)
