"""Procedural textures (numpy + PIL) for the modelled weapons."""
import os, math
import numpy as np
from PIL import Image, ImageFilter
WORK = os.path.join(os.path.dirname(os.path.abspath(__file__)), "work")
os.makedirs(WORK, exist_ok=True)


def _noise(shape, cell, rng):
    h, w = shape
    gh, gw = max(2, h // cell + 2), max(2, w // cell + 2)
    g = rng.random((gh, gw)).astype(np.float32)
    im = Image.fromarray((g * 255).astype(np.uint8)).resize((w, h), Image.BICUBIC)
    return np.asarray(im, np.float32) / 255.0


def _normal_from_height(hm, strength):
    hm = hm.astype(np.float32)
    dx = (np.roll(hm, -1, 1) - np.roll(hm, 1, 1)) * 0.5
    dy = (np.roll(hm, -1, 0) - np.roll(hm, 1, 0)) * 0.5
    nx = -dx * strength
    ny = dy * strength  # rows go down, v goes up
    nz = np.ones_like(nx)
    ln = np.sqrt(nx * nx + ny * ny + nz * nz)
    n = np.stack([nx / ln, ny / ln, nz / ln], -1)
    return ((n * 0.5 + 0.5) * 255).astype(np.uint8)


def wood(name, size=512, base=((0.58, 0.40, 0.20), (0.36, 0.22, 0.10)), laminate=None, seed=1, rough=0.55):
    """u (image x) runs along the grain. laminate: list of (v0, v1, (r,g,b) tint multiplier) bands over v (image y bottom=0)."""
    rng = np.random.default_rng(seed)
    H = W = size
    yy = np.linspace(0, 1, H)[:, None]
    xx = np.linspace(0, 1, W)[None, :]
    warp = (_noise((H, W), 96, rng) - 0.5) * 0.06 + np.sin(xx * 6.0 + yy * 3.0) * 0.004
    g = np.zeros((H, W), np.float32)
    for cell, amp in ((6, 0.45), (14, 0.30), (36, 0.20), (90, 0.12)):
        n = _noise((H * 4 // cell + 2, 8), 1, rng)  # rows of fine noise
        n = np.asarray(Image.fromarray((n * 255).astype(np.uint8)).resize((W, H), Image.BICUBIC), np.float32) / 255.0
        # stretch along u: low horizontal frequency
        wide = _noise((H, W), 160, rng)
        g += amp * (0.6 * n + 0.4 * wide)
    # growth rings: sin of (v + warp) high freq
    rings = 0.5 + 0.5 * np.sin((yy + warp) * 2 * math.pi * 14 + _noise((H, W), 120, rng) * 4)
    g = 0.55 * g + 0.45 * rings
    g = (g - g.min()) / (g.max() - g.min() + 1e-6)
    a = np.array(base[0], np.float32)
    b = np.array(base[1], np.float32)
    col = a[None, None, :] * (1 - g[..., None]) + b[None, None, :] * g[..., None]
    pores = (_noise((H, W), 3, rng) > 0.86).astype(np.float32) * 0.12
    col *= (1 - pores)[..., None]
    if laminate:
        v = 1 - yy  # image y=0 is top -> v=1
        tint = np.ones((H, 1, 3), np.float32)
        for v0, v1, t in laminate:
            m = ((v >= v0) & (v < v1))[..., None]
            tint = np.where(m, np.array(t, np.float32)[None, None, :], tint)
        col *= tint
    diff = (np.clip(col, 0, 1) ** (1 / 2.2) * 255).astype(np.uint8)  # sRGB-encode
    hm = g * 0.6 + pores * -1.0
    hm_img = Image.fromarray((np.clip(hm, 0, 1) * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(0.8))
    nor = _normal_from_height(np.asarray(hm_img, np.float32) / 255.0, 14.0)
    arm = np.zeros((H, W, 3), np.uint8)
    arm[..., 0] = 255 - (pores * 600).clip(0, 90).astype(np.uint8)
    arm[..., 1] = np.clip((rough + (g - 0.5) * 0.15) * 255, 0, 255).astype(np.uint8)
    paths = {}
    for k, arr in (("diff", diff), ("nor", nor), ("arm", arm)):
        p = os.path.join(WORK, f"{name}_{k}.jpg")
        Image.fromarray(arr).save(p, quality=90)
        paths[k] = p
    return paths


def feather(name, tone=((0.93, 0.92, 0.88), (0.62, 0.60, 0.56)), size=(128, 256), seed=3):
    """RGBA feather vane; u along the shaft (x), v across (y: 0 bottom = shaft side)."""
    rng = np.random.default_rng(seed)
    W, H = size[1], size[0]  # image width = along shaft
    W, H = 256, 128
    xx = np.linspace(0, 1, W)[None, :]
    yy = np.linspace(0, 1, H)[:, None]  # y=0 top (far from shaft) after flip below
    v = 1 - yy  # v=0 at shaft
    # vane outline: height grows from 0 to 1 quickly then holds, tapers at the far end
    hprofile = np.clip(xx * 6, 0, 1) ** 0.6 * (1 - np.clip((xx - 0.78) / 0.22, 0, 1) ** 1.5 * 0.85)
    alpha = (v < hprofile * 0.96 + 0.02).astype(np.float32)
    # slightly ragged edge
    edge = _noise((H, W), 4, rng) * 0.05
    alpha = ((v + edge) < hprofile * 0.95 + 0.02).astype(np.float32)
    # barbs: diagonal lines
    barbs = 0.5 + 0.5 * np.sin((xx * 120 - v * 40) * math.pi)
    n = _noise((H, W), 2, rng)
    shade = 0.78 + 0.22 * (0.6 * barbs + 0.4 * n)
    shade *= 1.0 - 0.25 * v  # darker toward tip edge
    c0 = np.array(tone[0], np.float32)
    c1 = np.array(tone[1], np.float32)
    col = c0 * shade[..., None] * (1 - 0.35 * v)[..., None] + c1 * 0.0
    # rachis line near the shaft
    rach = (v < 0.035).astype(np.float32)
    col = col * (1 - rach[..., None]) + (c0 * 0.8)[None, None, :] * rach[..., None]
    alpha = np.maximum(alpha, rach)
    rgb = (np.clip(col, 0, 1) ** (1 / 2.2) * 255).astype(np.uint8)
    a = (alpha * 255).astype(np.uint8)
    # bleed colour outside
    rgba = np.dstack([rgb, a])
    p = os.path.join(WORK, f"{name}_diff.png")
    Image.fromarray(rgba, "RGBA").save(p)
    arm = np.zeros((H, W, 3), np.uint8)
    arm[..., 0] = 255
    arm[..., 1] = 200
    pa = os.path.join(WORK, f"{name}_arm.jpg")
    Image.fromarray(arm).save(pa, quality=90)
    return {"diff": p, "arm": pa}
