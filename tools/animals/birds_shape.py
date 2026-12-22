"""Shape of the birds, shared by the mesh builder (Blender) and the painter (plain Python).

Metres in game space: y up, z towards the beak, x to the bird's left, feet on y = 0.
The body from tail to face is one tube given by its outline seen from the side: a top and a
bottom point plus half the width per station. Its texture runs tail to head along x and belly to
back along y, and both flanks share it.
"""

import numpy as np

SIZE = 1024
BODY_Y0, BODY_Y1 = 5, 555  # rows of the texture that hold the body

# texture boxes of the loose parts: x, y, w, h (feathers point along +x)
FLIGHT = [(3 + 340 * (i % 3), 566 + 63 * (i // 3), 334, 57) for i in range(6)]
COVERT = [(3 + 170 * i, 692, 164, 62) for i in range(6)]
TAIL = [(3 + 340 * i, 760, 334, 70) for i in range(3)]
HACKLE = [(3 + 256 * i, 836, 250, 38) for i in range(4)]
SKIN = (3, 880, 250, 140)
SCALE = (259, 880, 250, 140)
BEAK = (515, 880, 186, 140)
EYE = (707, 880, 140, 140)
WEB = (853, 880, 168, 140)

# (top z, top y, bottom z, bottom y, half width)
HEN = [
    (-0.186, 0.322, -0.182, 0.302, 0.012),
    (-0.166, 0.320, -0.170, 0.262, 0.034),
    (-0.132, 0.301, -0.152, 0.195, 0.061),
    (-0.088, 0.287, -0.110, 0.140, 0.081),
    (-0.036, 0.283, -0.050, 0.112, 0.092),
    (0.012, 0.287, 0.014, 0.107, 0.094),
    (0.043, 0.299, 0.078, 0.124, 0.089),
    (0.064, 0.319, 0.122, 0.166, 0.075),
    (0.077, 0.342, 0.138, 0.222, 0.054),
    (0.086, 0.365, 0.143, 0.268, 0.0395),
    (0.093, 0.387, 0.142, 0.310, 0.0285),
    (0.101, 0.405, 0.143, 0.342, 0.0220),
    (0.113, 0.4185, 0.150, 0.366, 0.0188),
    (0.130, 0.424, 0.160, 0.381, 0.0175),
    (0.147, 0.420, 0.168, 0.389, 0.0140),
    (0.161, 0.411, 0.171, 0.396, 0.0080),
]
ROOSTER = [
    (-0.150, 0.428, -0.158, 0.402, 0.016),
    (-0.140, 0.416, -0.162, 0.355, 0.038),
    (-0.112, 0.392, -0.146, 0.290, 0.062),
    (-0.070, 0.372, -0.105, 0.225, 0.079),
    (-0.020, 0.367, -0.045, 0.186, 0.090),
    (0.028, 0.375, 0.027, 0.176, 0.093),
    (0.060, 0.392, 0.092, 0.195, 0.088),
    (0.080, 0.418, 0.141, 0.240, 0.075),
    (0.091, 0.448, 0.163, 0.300, 0.059),
    (0.100, 0.480, 0.166, 0.360, 0.045),
    (0.108, 0.510, 0.163, 0.415, 0.034),
    (0.117, 0.533, 0.162, 0.455, 0.0265),
    (0.131, 0.549, 0.169, 0.484, 0.0220),
    (0.150, 0.555, 0.181, 0.503, 0.0205),
    (0.170, 0.550, 0.189, 0.513, 0.0165),
    (0.187, 0.538, 0.193, 0.520, 0.0095),
]
DUCK = [
    (-0.236, 0.206, -0.234, 0.196, 0.024),
    (-0.205, 0.211, -0.207, 0.176, 0.042),
    (-0.165, 0.217, -0.170, 0.139, 0.062),
    (-0.110, 0.226, -0.115, 0.108, 0.082),
    (-0.050, 0.234, -0.050, 0.092, 0.094),
    (0.010, 0.236, 0.015, 0.088, 0.097),
    (0.058, 0.232, 0.080, 0.096, 0.091),
    (0.092, 0.233, 0.134, 0.128, 0.077),
    (0.109, 0.246, 0.160, 0.172, 0.058),
    (0.116, 0.268, 0.167, 0.213, 0.041),
    (0.118, 0.294, 0.166, 0.248, 0.0310),
    (0.119, 0.321, 0.167, 0.279, 0.0272),
    (0.124, 0.345, 0.176, 0.301, 0.0268),
    (0.142, 0.3625, 0.191, 0.310, 0.0256),
    (0.168, 0.3615, 0.203, 0.316, 0.0215),
    (0.190, 0.345, 0.209, 0.322, 0.0140),
]

# station: row pitch, feather width, feather length (m), 0 rounded .. 1 pointed
CHICKEN_COAT = [
    (0, 0.012, 0.019, 0.030, 0.0),
    (3, 0.015, 0.024, 0.037, 0.0),
    (6, 0.014, 0.021, 0.035, 0.1),
    (7.5, 0.011, 0.0135, 0.036, 0.8),
    (9.5, 0.0085, 0.0088, 0.029, 1.0),
    (11, 0.0055, 0.0058, 0.016, 0.8),
    (12.2, 0.0034, 0.0042, 0.0075, 0.3),
    (15, 0.0026, 0.0034, 0.005, 0.0),
]
DUCK_COAT = [
    (0, 0.012, 0.020, 0.030, 0.0),
    (3, 0.016, 0.026, 0.040, 0.0),
    (6, 0.013, 0.021, 0.031, 0.0),
    (8, 0.0085, 0.0125, 0.019, 0.0),
    (10, 0.0042, 0.0052, 0.010, 0.2),
    (12, 0.0032, 0.0038, 0.0075, 0.2),
    (15, 0.0026, 0.0032, 0.005, 0.0),
]

SPEC = {
    "hen": dict(rows=HEN, coat=CHICKEN_COAT, eye=(0.1435, 0.4045), eye_r=0.0043),
    "rooster": dict(rows=ROOSTER, coat=CHICKEN_COAT, eye=(0.1640, 0.5320), eye_r=0.0049),
    "duck": dict(rows=DUCK, coat=DUCK_COAT, eye=(0.1735, 0.3410), eye_r=0.0046),
}


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def outline(t, point):
    """Half width of a body feather along its length, 0..1."""
    t = np.asarray(t, float)
    rise = np.clip(t / 0.3, 0, 1) ** 0.5
    rounded = np.sqrt(np.clip(1 - (np.clip(t - 0.58, 0, 1) / 0.42) ** 2, 0, 1))
    lancet = np.clip(1 - t, 0, 1) ** 0.62 * 1.18
    return rise * (rounded * (1 - point) + np.minimum(lancet, 1) * point)


def blade_outline(t, kind):
    t = np.asarray(t, float)
    if kind == "flight":
        return np.clip(t / 0.12, 0.25, 1) ** 0.5 * np.sqrt(
            np.clip(1 - (np.clip(t - 0.80, 0, 1) / 0.20) ** 2.4, 0, 1)
        )
    if kind == "sickle":
        return np.clip(t / 0.1, 0.3, 1) ** 0.5 * np.clip(1 - t**2.6, 0, 1) ** 0.7
    if kind == "hackle":
        return np.clip(t / 0.15, 0.3, 1) ** 0.5 * np.clip(1 - t, 0, 1) ** 0.55
    return np.clip(t / 0.25, 0.3, 1) ** 0.5 * np.sqrt(
        np.clip(1 - (np.clip(t - 0.55, 0, 1) / 0.45) ** 2.2, 0, 1)
    )


class Tube:
    """The body tube: u 0..1 tail to face by arc length, v 0..1 belly to back."""

    def __init__(self, name):
        self.name = name
        self.spec = SPEC[name]
        r = np.array(self.spec["rows"], float)
        p = np.vstack([2 * r[0] - r[1], r, 2 * r[-1] - r[-2]])
        n = len(r)
        s = np.linspace(0, n - 1, 1200)
        i = np.minimum(s.astype(int), n - 2)
        t = (s - i)[:, None]
        a, b, c, d = p[i], p[i + 1], p[i + 2], p[i + 3]
        q = 0.5 * (
            2 * b
            + (c - a) * t
            + (2 * a - 5 * b + 4 * c - d) * t**2
            + (3 * b - a - 3 * c + d) * t**3
        )
        mid = (q[:, :2] + q[:, 2:4]) / 2
        acc = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(mid, axis=0).T))])
        self.L = acc[-1]
        self.s, self.q, self.u = s, q, acc / acc[-1]
        tall = np.hypot(q[:, 0] - q[:, 2], q[:, 1] - q[:, 3]) / 2
        w = q[:, 4]
        self.half = np.pi * np.sqrt((tall**2 + w**2) / 2)  # half the girth

    def row(self, u):
        return np.stack([np.interp(u, self.u, self.q[:, k]) for k in range(5)], -1)

    def station(self, u):
        return np.interp(u, self.u, self.s)

    def u_of(self, s):
        return np.interp(s, self.s, self.u)

    def mid(self, s):
        r = self.row(self.u_of(s))
        return np.array([0, (r[1] + r[3]) / 2, (r[0] + r[2]) / 2])

    def girth(self, u):
        return np.interp(u, self.u, self.half)

    def at(self, u, v):
        """Points (.., 3) on the left flank."""
        u, v = np.broadcast_arrays(np.asarray(u, float), np.asarray(v, float))
        r = self.row(u)
        a = np.pi * v
        k = (1 - np.cos(a)) / 2
        z = r[..., 2] + (r[..., 0] - r[..., 2]) * k
        y = r[..., 3] + (r[..., 1] - r[..., 3]) * k
        x = r[..., 4] * np.clip(np.sin(a), 0, 1) ** 0.92
        return np.stack([x, y, z], -1)

    def normal(self, u, v, e=0.004):
        u, v = np.broadcast_arrays(np.asarray(u, float), np.asarray(v, float))
        du = self.at(np.clip(u + e, 0, 1), v) - self.at(np.clip(u - e, 0, 1), v)
        dv = self.at(u, np.clip(v + e, 0, 1)) - self.at(u, np.clip(v - e, 0, 1))
        n = np.cross(dv, du)
        n /= np.linalg.norm(n, axis=-1, keepdims=True) + 1e-12
        r = self.row(u)
        mid = np.stack([0 * r[..., 0], (r[..., 1] + r[..., 3]) / 2, (r[..., 0] + r[..., 2]) / 2], -1)
        flip = np.where(np.sum(n * (self.at(u, v) - mid), -1) < 0, -1, 1)
        return n * flip[..., None]

    def find(self, z, y):
        """(u, v) of the point of the flank seen at z, y from the side."""
        u, v = np.meshgrid(np.linspace(0, 1, 600), np.linspace(0, 1, 200), indexing="ij")
        p = self.at(u, v)
        k = np.argmin((p[..., 2] - z) ** 2 + (p[..., 1] - y) ** 2)
        return u.ravel()[k], v.ravel()[k]

    def feathers(self):
        """Every painted body feather, bottom layer first: u of its root, v, length, width,
        pointedness, a random number."""
        rng = np.random.default_rng(11)
        c = np.array(self.spec["coat"], float)
        out = []
        u, odd = 0.012, 0
        while u < 1.03:
            s = float(self.station(min(u, 1)))
            pitch, w, l, pt = (np.interp(s, c[:, 0], c[:, k]) for k in (1, 2, 3, 4))
            n = max(3, int(round(self.girth(min(u, 1)) / (w * 0.80))))
            for i in range(-1, n + 1):
                v = (i + 0.5 + 0.5 * odd) / n + rng.normal(0, 0.07) / n
                root = u + (l * 0.62 + rng.normal(0, 0.10) * pitch) / self.L
                out.append((root, v, l * rng.uniform(0.92, 1.1), w * rng.uniform(0.95, 1.1), pt, rng.random()))
            u += pitch / self.L
            odd = 1 - odd
        return out


def body_uv(u, v):
    """Texture coordinates (glTF, y down) of the body tube."""
    u, v = np.broadcast_arrays(np.asarray(u, float), np.asarray(v, float))
    return np.stack([u, (BODY_Y0 + v * (BODY_Y1 - BODY_Y0)) / SIZE], -1)


def box_uv(box, t, s):
    """t 0..1 along the box, s -1..1 across."""
    x, y, w, h = box
    t, s = np.broadcast_arrays(np.asarray(t, float), np.asarray(s, float))
    return np.stack([(x + t * w) / SIZE, (y + (s * 0.5 + 0.5) * h) / SIZE], -1)
