"""Shared "worn print" look: everything in the UI is thresholded ink, never a clean vector."""
import numpy as np
from PIL import Image, ImageFilter


def noise(w, h, cell, seed, wrap=False, cell_y=None):
    """Smooth value noise 0..1 with features about `cell` px wide."""
    rng = np.random.default_rng(seed)
    cy = cell_y or cell
    gw, gh = max(2, round(w / cell)), max(2, round(h / cy))
    g = rng.random((gh, gw), dtype=np.float32)
    if wrap:
        g = np.pad(g, 2, mode="wrap")
        sx, sy = w / gw, h / gh
        im = Image.fromarray(g).resize((round((gw + 4) * sx), round((gh + 4) * sy)), Image.BICUBIC)
        a = np.asarray(im)
        ox, oy = round(2 * sx), round(2 * sy)
        return np.clip(a[oy : oy + h, ox : ox + w], 0, 1)
    return np.clip(np.asarray(Image.fromarray(g).resize((w, h), Image.BICUBIC)), 0, 1)


def fbm(w, h, cell, seed, octaves=4, wrap=False, cell_y=None):
    out, amp, tot = np.zeros((h, w), np.float32), 1.0, 0.0
    cy = cell_y or cell
    for i in range(octaves):
        if min(cell, cy) < 1.5:
            break
        out += amp * noise(w, h, cell, seed + i * 17, wrap, cy)
        tot += amp
        amp *= 0.55
        cell /= 2.1
        cy /= 2.1
    return out / tot


def blur(a, r):
    if r <= 0:
        return a
    im = Image.fromarray(np.uint8(np.clip(a, 0, 1) * 255))
    return np.asarray(im.filter(ImageFilter.GaussianBlur(r)), np.float32) / 255


def step(a, lo, hi):
    t = np.clip((a - lo) / (hi - lo), 0, 1)
    return t * t * (3 - 2 * t)


def wear(mask, seed, unit=1.0, rough=0.35, chips=0.5, soft=0.06):
    """Ink that did not take evenly: wobbly edge, bitten corners, small bare specks."""
    h, w = mask.shape
    f = blur(mask, 2.2 * unit)
    f = f + (fbm(w, h, 13 * unit, seed, 3) - 0.5) * rough
    bare = noise(w, h, 5 * unit, seed + 5) * 0.55 + noise(w, h, 46 * unit, seed + 9) * 0.45
    f = f - step(bare, 0.66, 0.86) * chips
    return step(f, 0.5 - soft, 0.5 + soft)


def rgba(alpha, color):
    h, w = alpha.shape
    out = np.zeros((h, w, 4), np.float32)
    out[..., :3] = color
    out[..., 3] = alpha
    return out


def over(top, bottom):
    a, b = top[..., 3:], bottom[..., 3:]
    o = a + b * (1 - a)
    c = (top[..., :3] * a + bottom[..., :3] * b * (1 - a)) / np.maximum(o, 1e-5)
    return np.concatenate([c, o], -1)


def save(arr, path, size=None, q=86):
    im = Image.fromarray(np.uint8(np.clip(arr, 0, 1) * 255), "RGBA")
    if size:
        im = im.resize(size, Image.LANCZOS)
    im.save(path, quality=q, alpha_quality=90, method=6)
    print(path.split("/")[-1], im.size)
