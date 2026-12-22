"""Cow textures, painted from 3D position so there are no UV seams.

skin.jpg   colour of bare skin, hooves, horns and eyes; on fur a neutral tone (hair, dirt, shade)
nor.jpg    normals          arm.jpg    R ambient occlusion, G roughness, B fur mask
masks.jpg  R nose skin, G dark points (face, legs, neck), B pale areas (nose ring, belly)
coat_a/b.jpg  six patch patterns, one per channel (0.5 = edge of a patch)
fur.jpg    tiling fur, R,G normal, B strand brightness
"""

from common import *

TEX = os.path.join(ROOT, "public/assets/textures/cow")
EYES = []  # (centre, look, forward, up) filled by build_cow
EYE_R = 0.0235


def mouth_h(t):
    return np.interp(t, [0.30, 0.38, 0.46, 0.51], [-0.050, -0.058, -0.053, -0.038])


def save(name, arr, quality=88):
    h, w = arr.shape[:2]
    a = np.ones((h, w, 4), np.float32)
    a[..., :3] = np.clip(arr, 0, 1)
    im = bpy.data.images.new(name, w, h, alpha=True)
    im.pixels.foreach_set(a.ravel())
    im.filepath_raw = os.path.join(TEX, name + ".jpg")
    im.file_format = "JPEG"
    im.save(quality=quality)
    bpy.data.images.remove(im)


def flow(Q):
    """Short coat: thin streaks running down and back."""
    q = np.stack([Q[:, 0] * 260, (Q[:, 1] - Q[:, 2] * 0.55) * 230, (Q[:, 2] + Q[:, 1] * 0.55) * 52], 1)
    q = q + noise(Q * 18, 60)[:, None] * 2.2
    return noise(q, 61) * 0.65 + noise(q * 2.1, 62) * 0.35


def pattern(P, N, part, seed, amount, blaze_w, scale=1.0, legs=1.0):
    """Holstein patches as a soft field, 0 = white, 1 = dark."""
    ax, y, z = np.abs(P[:, 0]), P[:, 1], P[:, 2]
    H = head_coords(P)
    warp = np.stack([fbm(P * 3.1 + seed * 5.1, 3, 11 + k + seed) for k in range(3)], 1) - 0.5
    f = fbm((P + warp * 0.50) * np.array([2.2, 1.8, 2.0]) * scale + 4.2 + seed * 9.7, 3, 3 + seed)
    f += (fbm(P * 13 + seed, 3, 40 + seed) - 0.5) * 0.045  # ragged edges
    black = f - 0.485 + amount
    black += 0.20 * np.clip(1 - ell(P, (0, -0.72, 1.25), (0.5, 0.42, 0.5)), 0, 1)  # dark neck
    black -= 0.6 * legs * smooth(0.62, 0.40, z + (fbm(P * 7, 3, 5 + seed) - 0.5) * 0.25)  # white socks
    black -= 0.10 * smooth(0.85, 0.62, z)
    black -= 0.5 * (ell(P, (0, 0.78, 0.62), (0.3, 0.35, 0.22)) < 1)
    t = H[:, 1]
    # white blaze, wider between the eyes, running out over the nose
    w = blaze_w * (0.35 + 0.9 * np.exp(-(((t - 0.10) / 0.09) ** 2)) + 0.8 * smooth(0.30, 0.42, t)) + (fbm(P * 9 + seed, 3, 8 + seed) - 0.5) * 0.05
    off = np.sin(seed * 2.3) * 0.008
    face = w - np.abs(P[:, 0] - off) - 0.12 * smooth(0.02, -0.02, H[:, 2])
    head = np.clip(-face * 3.2, -0.2, 0.2)
    headm = smooth(-0.88, -0.98, y)
    black = black * (1 - headm) + head * headm
    out = np.clip(0.5 + black * 5.0, 0, 1)
    out[(part == TAIL) & (z < 1.1)] = 0
    out[part == SWITCH] = 0
    ear = (part == EAR) | ((part == TUFT) & (ax > 0.09))
    out[ear] = np.clip(0.5 + (0.18 if seed % 3 else 0.02 + f[ear] - 0.5) * 5, 0, 1)
    return out


def paint_all(M):
    part = M["part"].ravel()
    idx = np.nonzero(part >= 0)[0]
    skin, arm, nor = (np.zeros((RES * RES, 3), np.float32) for _ in range(3))
    for s in range(0, len(idx), 400000):
        ii = idx[s : s + 400000]
        pt = part[ii]
        P = M["P"].reshape(-1, 3)[ii].astype(float)
        N = M["N"].reshape(-1, 3)[ii].astype(float)
        N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-9)
        ao = M["ao"].ravel()[ii]
        n = len(P)
        y, z = P[:, 1], P[:, 2]
        H = head_coords(P)
        hx, ht, hh = H.T
        body = pt == BODY
        head = body & (y < -0.93)

        hair = flow(P)
        col = np.full((n, 3), 0.72, np.float32)
        col *= (1 + (hair - 0.5) * 0.30)[:, None] * (0.92 + 0.16 * fbm(P * 14, 3, 63))[:, None]
        # sun-bleached and stained areas, slightly warm
        col = mix(col, (0.68, 0.60, 0.48), smooth(0.42, 0.75, fbm(P * 5, 4, 21)) * 0.7)
        hide = np.ones(n, np.float32)
        rough = np.full(n, 0.80, np.float32)

        # bare skin: nose, lips, udder
        nose_d = ell(P, tuple(head_pt(0, 0.484, -0.004)), (0.104, 0.052, 0.066))
        nose = smooth(1.10, 0.90, nose_d + (fbm(P * 40, 2, 70) - 0.5) * 0.28) * head
        lip = smooth(0.009, 0.003, np.abs(hh - mouth_h(ht) + 0.002)) * smooth(0.35, 0.39, ht) * head
        spots = smooth(0.50, 0.64, fbm(P * 24, 3, 71))
        bare = np.maximum(nose, lip * 0.8)
        col = mix(col, (0.60, 0.42, 0.38), bare)
        col = mix(col, (0.27, 0.19, 0.18), bare * spots * 0.7)
        pores = noise(P * 210, 96)
        col *= (1 - bare * (0.30 * smooth(0.62, 0.3, pores)))[:, None]
        rough += (0.34 + 0.16 * (1 - pores) - rough) * nose
        rough += (0.55 - rough) * lip * (1 - nose)
        hide *= 1 - bare
        udder = smooth(1.16, 0.80, ell(P, (0, 0.77, 0.60), (0.25, 0.31, 0.17)) + (fbm(P * 12, 3, 72) - 0.5) * 0.25) * body
        col = mix(col, (0.74, 0.55, 0.48), udder * 0.92)
        col = mix(col, (0.62, 0.42, 0.38), udder * smooth(0.55, 0.49, z) * 0.6)
        rough += (0.6 - rough) * udder
        hide *= 1 - udder * 0.92
        hole = smooth(1.05, 0.55, ell(H, (0.056, 0.496, 0.016), (0.0165, 0.021, 0.0155))) * head
        hole = np.maximum(hole, 0.8 * smooth(1.0, 0.5, ell(H, (0.075, 0.485, 0.003), (0.013, 0.018, 0.010))) * head)
        col = mix(col, (0.055, 0.032, 0.030), hole)
        hide *= 1 - hole
        slit = smooth(0.0045, 0.0012, np.abs(hh - mouth_h(ht))) * smooth(0.345, 0.37, ht) * head
        col = mix(col, (0.10, 0.06, 0.055), slit * 0.9)
        hide *= 1 - slit
        # eyes and lids
        eye, lid = pt == EYE, pt == LID
        near = np.full(n, 9.0)
        for c, look, fwd, up in EYES:
            q = P - c
            r = np.linalg.norm(q, axis=1)
            f_, u_ = q @ fwd / EYE_R, q @ up / EYE_R
            m = eye & (r < 0.05)
            rho = np.hypot(f_[m], u_[m])
            ang = np.arctan2(u_[m], f_[m])
            streak = noise(np.stack([np.cos(ang) * 14, np.sin(ang) * 14, rho * 2], 1), 85)
            iris = np.array((0.27, 0.135, 0.06)) * (0.6 + 0.75 * streak)[:, None] * (1.15 - 0.55 * smooth(0.45, 0.80, rho))[:, None]
            white = np.array((0.47, 0.38, 0.33)) * (1 - 0.35 * smooth(0.95, 0.8, rho))[:, None]
            e = iris + (white - iris) * smooth(0.80, 0.90, rho)[:, None]
            pupil = smooth(1.12, 0.92, np.hypot(f_[m] / 0.46, u_[m] / 0.25))
            col[m] = mix(e, (0.012, 0.010, 0.012), pupil)
            near = np.minimum(near, np.hypot(f_ / 1.55, u_ / 1.0) + (r > 0.06) * 9)
        rough[eye] = 0.06
        hide[eye] = 0
        ring = smooth(1.30, 0.75, near) * (body | lid)
        col = mix(col, (0.12, 0.085, 0.075), ring * 0.95)
        rough += (0.5 - rough) * ring
        hide *= 1 - smooth(0.55, 1.0, ring)

        ear = pt == EAR
        # the inner sheet faces forwards
        inner = ear & (N @ np.array((0.0, -0.86, -0.42)) > 0.15)
        t = smooth(0.29, 0.20, P[:, 0].__abs__()) * inner
        col = mix(col, (0.62, 0.44, 0.39), t * 0.75)
        hide *= 1 - t * 0.65
        tuft = pt == TUFT
        strand = noise(P * np.array([330, 330, 30]), 80)
        col[tuft] = 0.74 * (0.72 + 0.55 * strand[tuft])[:, None]
        sw = pt == SWITCH
        col[sw] = 0.70 * (0.62 + 0.72 * noise(P[sw] * np.array([420, 420, 14]), 80))[:, None]
        lash = pt == LASH
        col[lash] = 0.06
        hide[lash] = 0
        earhair = tuft & (np.abs(P[:, 0]) > 0.09) & (ht < 0.12)
        col[earhair] = (np.array((0.44, 0.36, 0.30)) * (0.7 + 0.55 * strand[earhair])[:, None])
        hide[earhair] = 0.35

        hoof = pt == HOOF
        rings = noise(P * np.array([30, 30, 190]), 81)
        col[hoof] = np.array((0.17, 0.15, 0.13)) * (0.72 + 0.55 * rings[hoof])[:, None]
        col[hoof] = mix(col[hoof], (0.36, 0.30, 0.23), smooth(0.6, 0.8, fbm(P[hoof] * 16, 3, 82)) * 0.5)
        rough[hoof] = 0.52
        hide[hoof] = 0
        horn = pt == HORN
        tip = smooth(0.15, 0.215, np.abs(P[horn, 0]))
        c = np.tile(np.array((0.66, 0.58, 0.45), np.float32), (horn.sum(), 1)) * (0.80 + 0.35 * fbm(P[horn] * np.array([60, 20, 20]), 3, 83))[:, None]
        col[horn] = mix(c, (0.13, 0.11, 0.10), tip)
        rough[horn] = 0.42
        hide[horn] = 0

        shade = 0.42 + 0.58 * ao
        col = col * np.where(eye, 1.0, shade)[:, None]
        skin[ii] = col
        arm[ii] = np.stack([ao, np.clip(rough + (hair - 0.5) * 0.1 * hide, 0.04, 1), hide], 1)

        furry = hide * ~(tuft | sw)

        def height(Q):
            Hq = head_coords(Q)
            h = flow(Q) * 0.0015 * furry
            h += fbm(Q * 22, 3, 95) * 0.0030 * furry * (z > 0.5)
            h += noise(Q * 210, 96) * 0.0011 * nose + noise(Q * 95, 98) * 0.0020 * nose
            h += rings_h(Q) * hoof
            h += noise(Q * np.array([45, 45, 45]), 99) * 0.0016 * udder
            fold = np.sin((Q[:, 1] + Q[:, 2] * 0.42 + noise(Q * 5, 97) * 0.10) * 2 * math.pi / 0.075)
            h += fold * 0.0019 * np.clip(1 - ell(Q, (0, -0.60, 1.05), (0.28, 0.26, 0.30)), 0, 1)
            # wrinkles over the eye and beside the nostrils
            wr = np.sin((Hq[:, 2] * 1.0 + 0.25 * Hq[:, 1] + noise(Q * 30, 94) * 0.006) * 2 * math.pi / 0.0125)
            h += wr * 0.0011 * np.clip(1 - ell(Hq, (0.11, 0.138, 0.050), (0.05, 0.05, 0.030)), 0, 1) * head
            wr2 = np.sin((Hq[:, 1] + noise(Q * 26, 93) * 0.012) * 2 * math.pi / 0.014)
            h += wr2 * 0.0010 * np.clip(1 - ell(Hq, (0.080, 0.415, 0.005), (0.05, 0.05, 0.04)), 0, 1) * head
            rib = np.sin((Q[:, 1] + Q[:, 2] * 0.40 + noise(Q * 4, 92) * 0.05) * 2 * math.pi / 0.105)
            h += rib * 0.0026 * np.clip(1.1 - ell(Q, (0.33, 0.22, 1.00), (0.2, 0.40, 0.32)), 0, 1) * body
            # tendons and veins of the lower leg, hair whorl on the forehead
            h += np.sin(np.arctan2(Hq[:, 0] + 1e-6, Hq[:, 1] - 0.06) * 9 + np.hypot(Hq[:, 0], Hq[:, 1] - 0.06) * 160) * 0.0009 * np.clip(1 - np.hypot(Hq[:, 0], Hq[:, 1] - 0.06) / 0.06, 0, 1) * head * (hh > 0.03)
            return h

        def rings_h(Q):
            return noise(Q * np.array([30, 30, 190]), 81) * 0.0014

        h0 = height(P)
        e = 0.0015
        g = np.stack([(height(P + np.eye(3)[k] * e) - h0) / e for k in range(3)], 1)
        g -= N * (g * N).sum(1, keepdims=True)
        g *= (~(eye | lash))[:, None]
        nn = N - g
        nn /= np.linalg.norm(nn, axis=1, keepdims=True)
        T = M["T"].reshape(-1, 3)[ii].astype(float)
        B = M["B"].reshape(-1, 3)[ii].astype(float)
        T -= N * (T * N).sum(1, keepdims=True)
        T /= np.maximum(np.linalg.norm(T, axis=1, keepdims=True), 1e-9)
        B2 = np.cross(N, T)
        B2 *= np.sign((B2 * B).sum(1, keepdims=True) + 1e-12)
        nor[ii] = np.stack([(nn * T).sum(1), (nn * B2).sum(1), (nn * N).sum(1)], 1) * 0.5 + 0.5
    mask = M["part"] >= 0
    for name, a, q in (("skin", skin, 90), ("nor", nor, 88), ("arm", arm, 88)):
        save(name, dilate(a.reshape(RES, RES, 3), mask), q)


def coats(M):
    part = M["part"][::2, ::2].ravel()
    r = RES // 2
    idx = np.nonzero(part >= 0)[0]
    pt = part[idx]
    P = M["P"][::2, ::2].reshape(-1, 3)[idx].astype(float)
    N = M["N"][::2, ::2].reshape(-1, 3)[idx].astype(float)
    N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-9)
    ax, y, z = np.abs(P[:, 0]), P[:, 1], P[:, 2]
    H = head_coords(P)
    mask = part.reshape(r, r) >= 0

    def put(name, chans):
        a = np.zeros((r * r, 3), np.float32)
        a[idx] = np.stack(chans, 1)
        save(name, dilate(a.reshape(r, r, 3), mask), 90)

    pat = lambda *a, **k: pattern(P, N, pt, *a, **k)
    put("coat_a", [pat(1, 0.02, 0.030), pat(2, -0.03, 0.050), pat(4, 0.065, 0.016, legs=0.8)])
    put("coat_b", [pat(5, -0.065, 0.040, 1.25), pat(7, 0.0, 0.034, 0.8), pat(9, 0.10, 0.060, 1.0, legs=1.1)])
    headm = smooth(-0.88, -0.98, y)
    nose = smooth(1.38, 1.12, ell(P, tuple(head_pt(0, 0.484, -0.004)), (0.104, 0.052, 0.066))) * (pt == BODY)
    lip = smooth(0.020, 0.012, np.abs(H[:, 2] - mouth_h(H[:, 1]))) * smooth(0.32, 0.36, H[:, 1]) * headm * (pt == BODY)
    nose = np.maximum(nose, lip)
    points = np.clip(1.25 - ell(P, (0, -0.35, 1.05), (0.45, 0.6, 0.6)), 0, 1) * 0.55
    points = np.maximum(points, headm * (0.45 + 0.5 * smooth(0.15, 0.40, H[:, 1])))
    points = np.maximum(points, smooth(0.62, 0.25, z) * 0.75)
    points *= 0.65 + 0.7 * fbm(P * 6, 3, 52)
    points[(pt == SWITCH) | ((pt == TAIL) & (z < 0.8))] = 1
    points[(pt == EAR)] = np.clip(smooth(0.18, 0.30, ax[pt == EAR]), 0.3, 1)
    pale = smooth(0.84, 0.62, z) * smooth(0.30, 0.12, ax) * (y > -0.45) * 0.9
    ring = 0.85 * smooth(1.62, 1.02, (fbm(P * 20, 3, 55) - 0.5) * 0.35 + ell(P, tuple(head_pt(0, 0.484, -0.004)), (0.104, 0.057, 0.070))) * headm
    pale = np.maximum(pale, ring)
    pale = np.maximum(pale, (pt == TUFT) * (ax > 0.09) * 0.9)
    put("masks", [nose, points, pale])


def fur_tile(n=512):
    """About 14 cm of coat; strands run along +v."""
    r = np.random.default_rng(3)
    h = np.zeros((n, n), np.float32)
    lum = np.full((n, n), 0.35, np.float32)
    for i in range(11000):
        x, y = r.uniform(0, n, 2)
        ln = int(r.uniform(26, 62))
        a = r.normal(0, 0.16)
        top, tone = r.uniform(0.35, 1), r.uniform(0.25, 0.95)
        k = np.arange(ln)
        t = k / ln
        px = x + a * k + np.sin(t * 2.5 + x) * 1.5
        prof = top * (1 - 0.55 * t) * np.minimum(1, t * 6)
        for d in (-1, 0, 1):
            iy = (y + k).astype(int) % n
            ix = (px + d).astype(int) % n
            v = prof * (1 if d == 0 else 0.62)
            m = v > h[iy, ix]
            h[iy[m], ix[m]] = v[m]
            lum[iy[m], ix[m]] = (tone * (0.65 + 0.5 * t))[m]
    for _ in range(1):
        h = (h * 2 + np.roll(h, 1, 1) + np.roll(h, -1, 1)) / 4
    gx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * 0.9
    gy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * 0.9
    lum = lum * (0.45 + 0.75 * h)
    lum = np.clip(0.5 + (lum - lum.mean()) * 1.35, 0, 1)
    save("fur", np.stack([0.5 - gx / 2, 0.5 - gy / 2, lum], 2), 88)


def run(mesh):
    os.makedirs(TEX, exist_ok=True)
    fur_tile()
    M = rasterize(mesh)
    print("COW texel use", float((M["part"] >= 0).mean()))
    coats(M)
    paint_all(M)
