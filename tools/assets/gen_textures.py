"""Procedural tileable textures (own work, CC0): plowed_field and water_ripples. Run with system python3 (numpy + Pillow)."""
import os, math
import numpy as np
from PIL import Image
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUTD = os.path.join(ROOT, "public", "assets", "textures")


def fft_noise(n, beta, rng, aniso=(1.0, 1.0)):
    """Tileable 1/f^beta noise in [0,1]. aniso scales frequency axes (x,y)."""
    wn = rng.standard_normal((n, n))
    f = np.fft.fft2(wn)
    fy = np.fft.fftfreq(n)[:, None] * aniso[1]
    fx = np.fft.fftfreq(n)[None, :] * aniso[0]
    r = np.sqrt(fx * fx + fy * fy)
    r[0, 0] = 1.0
    f = f / (r ** (beta / 2.0))
    f[0, 0] = 0
    out = np.real(np.fft.ifft2(f))
    out = (out - out.min()) / (out.max() - out.min())
    return out.astype(np.float32)


def normal_from_height(h, strength):
    dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * 0.5
    dy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * 0.5
    nx, ny, nz = -dx * strength, dy * strength, np.ones_like(h)
    ln = np.sqrt(nx * nx + ny * ny + nz * nz)
    return (np.stack([nx / ln, ny / ln, nz / ln], -1) * 0.5 + 0.5)


def save(path, arr01, q=92):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    Image.fromarray((np.clip(arr01, 0, 1) * 255 + 0.5).astype(np.uint8)).save(path, quality=q)


def plowed_field(n=1024):
    rng = np.random.default_rng(21)
    yy = np.arange(n)[:, None] / n
    xx = np.arange(n)[None, :] / n
    lowf = fft_noise(n, 3.0, rng)
    clods = fft_noise(n, 1.4, rng)
    fine = fft_noise(n, 0.6, rng)
    # furrows run along x; wobble the row phase with low frequency noise so they are not ruler straight
    rows = 8
    phase = yy * rows + (lowf - 0.5) * 0.35 + (fft_noise(n, 2.2, rng, (0.25, 1.0)) - 0.5) * 0.5
    ridge = 0.5 + 0.5 * np.cos(phase * 2 * math.pi)
    ridge = ridge ** 1.35
    h = 0.50 * ridge + 0.32 * clods + 0.12 * (clods > 0.60) * clods + 0.02 * fine
    h = (h - h.min()) / (h.max() - h.min())
    # colour: dark moist soil in furrows, lighter dry clods on ridges
    dark = np.array([0.115, 0.075, 0.050])
    mid = np.array([0.255, 0.170, 0.110])
    light = np.array([0.385, 0.290, 0.200])
    t = np.clip(h * 1.1 + (clods - 0.5) * 0.25 + (fine - 0.5) * 0.06, 0, 1)[..., None]
    col = np.where(t < 0.5, dark + (mid - dark) * (t / 0.5), mid + (light - mid) * ((t - 0.5) / 0.5))
    # sparse straw / pebbles
    pebbles = (fft_noise(n, 0.2, rng) > 0.985)[..., None]
    col = np.where(pebbles, np.array([0.42, 0.40, 0.36]), col)
    diff = np.clip(col, 0, 1)
    nor = normal_from_height(h, 14.0)
    ao = np.clip(0.55 + 0.6 * h - 0.0, 0, 1)
    arm = np.stack([ao, np.clip(0.88 - 0.08 * h, 0, 1), np.zeros_like(h)], -1)
    d = os.path.join(OUTD, "plowed_field")
    save(os.path.join(d, "diff.jpg"), diff)
    save(os.path.join(d, "nor.jpg"), nor)
    save(os.path.join(d, "arm.jpg"), arm)


def water_ripples(n=1024):
    rng = np.random.default_rng(5)
    a = fft_noise(n, 3.2, rng)
    b = fft_noise(n, 2.6, rng, (1.0, 1.6))
    c = fft_noise(n, 2.0, rng)
    h = 0.55 * a + 0.3 * b + 0.15 * c
    h = (h - h.min()) / (h.max() - h.min())
    nor = normal_from_height(h, 30.0)
    save(os.path.join(OUTD, "water_ripples", "nor.jpg"), nor)


if __name__ == "__main__":
    plowed_field()
    water_ripples()
    print("textures written")
