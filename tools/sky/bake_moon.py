"""Bakes the visible side of the moon for src/features/sky/skyfx.ts.

NASA SVS CGI Moon Kit (public domain, https://svs.gsfc.nasa.gov/4720): the LROC colour map
and the LOLA elevation map are projected to a disc and lit from one side, a few days off full,
so the craters stand out along the terminator. One channel, stored as the square root of the
light, disc radius 0.48 of the picture; outside the disc the limb is repeated.

usage: bake_moon.py lroc_color_poles_4k.tif ldem_16_uint.tif out.webp
"""
import sys
import numpy as np
from PIL import Image

Image.MAX_IMAGE_PIXELS = None
N, SS = 1024, 2
RADIUS = 0.48
LIB_LAT, LIB_LON = np.radians(-3.0), np.radians(4.0)  # libration
PHASE, TILT = np.radians(25.0), np.radians(16.0)  # sun: to the right of the viewer, and above
RELIEF = 3.6  # exaggeration, for shadows that read at this size

col = np.asarray(Image.open(sys.argv[1]).convert("RGB"), np.float32) / 255
alb = (np.where(col <= 0.04045, col / 12.92, ((col + 0.055) / 1.055) ** 2.4)) @ np.float32([0.2126, 0.7152, 0.0722])
del col
dem = Image.open(sys.argv[2])
dem = np.asarray(dem, np.float32) * 0.5  # half metres
print("albedo", alb.shape, np.percentile(alb, [1, 25, 50, 75, 99]), "dem", dem.shape, dem.min(), dem.max())


def sample(m, lat, lon):
    h, w = m.shape
    x = (lon / (2 * np.pi) + 0.5) * w - 0.5
    y = (0.5 - lat / np.pi) * h - 0.5
    x0, y0 = np.floor(x).astype(int), np.floor(y).astype(int)
    fx, fy = (x - x0).astype(np.float32), (y - y0).astype(np.float32)
    y1 = np.clip(y0 + 1, 0, h - 1)
    y0 = np.clip(y0, 0, h - 1)
    a = m[y0, x0 % w] * (1 - fx) + m[y0, (x0 + 1) % w] * fx
    b = m[y1, x0 % w] * (1 - fx) + m[y1, (x0 + 1) % w] * fx
    return a * (1 - fy) + b * fy


n = N * SS
g = (np.arange(n) + 0.5) / n - 0.5
u, v = np.meshgrid(g / RADIUS, -g / RADIUS)
r = np.hypot(u, v)
k = np.where(r > 0.994, 0.994 / np.maximum(r, 1e-6), 1)
u, v = u * k, v * k
w = np.sqrt(1 - u * u - v * v)
p = np.stack([u, v, w], -1)  # viewer space: right, up, towards the viewer


def world(q):
    ca, sa = np.cos(LIB_LAT), np.sin(LIB_LAT)
    y = q[..., 1] * ca + q[..., 2] * sa
    z = -q[..., 1] * sa + q[..., 2] * ca
    return np.arcsin(np.clip(y / np.linalg.norm(q, axis=-1), -1, 1)), np.arctan2(q[..., 0], z) + LIB_LON


albedo = sample(alb, *world(p))
# relief: slope of the height along two tangents of the sphere
R_MOON = 1737400.0
e = 2.2 / (n * RADIUS)
t1 = np.cross(np.array([0.0, 1.0, 0.0]), p)
t1 /= np.linalg.norm(t1, axis=-1, keepdims=True) + 1e-9
t2 = np.cross(p, t1)
s1 = (sample(dem, *world(p + t1 * e)) - sample(dem, *world(p - t1 * e))) / (2 * e * R_MOON)
s2 = (sample(dem, *world(p + t2 * e)) - sample(dem, *world(p - t2 * e))) / (2 * e * R_MOON)
nrm = p - RELIEF * (t1 * s1[..., None] + t2 * s2[..., None])
nrm /= np.linalg.norm(nrm, axis=-1, keepdims=True)
sun = np.array([np.sin(PHASE) * np.cos(TILT), np.sin(PHASE) * np.sin(TILT), np.cos(PHASE)])
mu0g = p @ sun
mu0 = np.clip(nrm @ sun, 0, 1) * np.clip(mu0g * 9 + 0.6, 0, 1)
mu = np.clip(nrm[..., 2], 0.02, 1)
# the moon is a dusty, flat reflector (Lommel-Seeliger) with a little Lambert for the relief
lit = 0.62 * 2 * mu0 / (mu0 + mu + 1e-3) + 0.38 * mu0
lit *= 0.72 + 0.28 * np.clip(w, 0, 1) ** 0.7  # limb a little darker
out = albedo / np.percentile(albedo, 50) * lit
out = out.reshape(N, SS, N, SS).mean((1, 3))
out /= np.percentile(out, 99.7)
print("light", np.percentile(out, [5, 25, 50, 75, 95, 100]))
Image.fromarray((np.sqrt(np.clip(out, 0, 1)) * 255 + 0.5).astype(np.uint8), "L").save(sys.argv[3], quality=92, method=6)
