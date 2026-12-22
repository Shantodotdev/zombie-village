"""Small numpy toolkit for build_weapons.py: periodic noise, map helpers, grid surfaces and a GLB writer."""
import io, json, struct
import numpy as np
from PIL import Image

TAU = 2 * np.pi


def noise(h, w, ly, lx, seed):
    """Periodic gaussian noise (std 1) with feature sizes ly, lx in pixels."""
    n = np.random.default_rng(seed).standard_normal((h, w))
    fy = np.fft.fftfreq(h)[:, None] * ly
    fx = np.fft.rfftfreq(w)[None] * lx
    f = np.fft.rfft2(n) * np.exp(-2.5 * (fx * fx + fy * fy))
    f[0, 0] = 0
    o = np.fft.irfft2(f, (h, w))
    return o / (o.std() + 1e-9)


def fbm(h, w, ly, lx, seed, octs=4, gain=0.55):
    o, a = 0, 1.0
    for i in range(octs):
        o = o + a * noise(h, w, max(ly / 2**i, 0.6), max(lx / 2**i, 0.6), seed + i)
        a *= gain
    return o / o.std()


def cells(h, w, n, seed):
    """Periodic worley noise: (distance to nearest, second - nearest), in units of the mean spacing."""
    r = np.random.default_rng(seed)
    p = r.random((n, 2)) * [h, w]
    s = np.sqrt(h * w / n)
    d1 = np.full((h, w), 1e9)
    d2 = d1.copy()
    R = int(s * 2.6)
    for y, x in p:
        ys = np.arange(int(y) - R, int(y) + R + 1)
        xs = np.arange(int(x) - R, int(x) + R + 1)
        d = np.hypot((ys - y)[:, None], (xs - x)[None])
        ix = np.ix_(ys % h, xs % w)
        a, b = d1[ix], d2[ix]
        d2[ix] = np.where(d < a, a, np.minimum(b, d))
        d1[ix] = np.minimum(a, d)
    return d1 / s, (d2 - d1) / s


def ss(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def mix(a, b, t):
    a, b = np.asarray(a, float), np.asarray(b, float)
    t = np.asarray(t, float)
    return a + (b - a) * t[..., None]


def normal_map(hgt, mm_x, mm_y, strength=1.0, wrap_y=True):
    """hgt in mm, texel size in mm -> tangent-space normal (OpenGL / glTF)."""
    dx = (np.roll(hgt, -1, 1) - np.roll(hgt, 1, 1)) / (2 * mm_x)
    dy = (np.roll(hgt, -1, 0) - np.roll(hgt, 1, 0)) / (2 * mm_y)
    if not wrap_y:
        dy[0] = dy[-1] = 0
        dx[:, 0] = dx[:, -1] = 0
    n = np.stack([-dx * strength, dy * strength, np.ones_like(hgt)], -1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    return n * 0.5 + 0.5


def u8(a):
    return (np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8)


def resample(P, h, w):
    """Bilinear sample of a (V,U,3) grid at texel centres -> (h,w,3)."""
    V, U = P.shape[:2]
    v = (np.arange(h) + 0.5) / h * (V - 1)
    u = (np.arange(w) + 0.5) / w * (U - 1)
    v0, u0 = np.minimum(v.astype(int), V - 2), np.minimum(u.astype(int), U - 2)
    fv, fu = (v - v0)[:, None, None], (u - u0)[None, :, None]
    a, b = P[v0][:, u0], P[v0][:, u0 + 1]
    c, d = P[v0 + 1][:, u0], P[v0 + 1][:, u0 + 1]
    return (a * (1 - fu) + b * fu) * (1 - fv) + (c * (1 - fu) + d * fu) * fv


class Geo:
    def __init__(self):
        self.p, self.n, self.t, self.i, self.k = [], [], [], [], 0

    def add(self, p, n, t, i):
        p = np.asarray(p, float).reshape(-1, 3)
        self.p.append(p)
        self.n.append(np.asarray(n, float).reshape(-1, 3))
        self.t.append(np.asarray(t, float).reshape(-1, 2))
        self.i.append(np.asarray(i, int).reshape(-1, 3) + self.k)
        self.k += len(p)

    def grid(self, P, rect=(0, 0, 1, 1), closed_v=False, flip=False, smooth=None, uv=None):
        """P: (V,U,3). u runs along columns. rect = (u0,v0,u1,v1). closed_v: first row == last row."""
        P = np.asarray(P, float)
        S = P if smooth is None else np.asarray(smooth, float)
        V, U = P.shape[:2]
        du = np.gradient(S, axis=1)
        dv = np.gradient(S, axis=0)
        if closed_v:
            dv[0] = dv[-1] = (S[1] - S[-2]) / 2
        n = np.cross(du, dv)
        ln = np.linalg.norm(n, axis=-1, keepdims=True)
        bad = ln[..., 0] < 1e-14
        n = n / np.maximum(ln, 1e-14)
        if bad.any():  # collapsed ring: borrow the neighbour's normal
            for v, u in zip(*np.nonzero(bad)):
                n[v, u] = n[v, u + 1 if u < U // 2 else u - 1]
        if flip:
            n = -n
        if uv is None:
            uu, vv = np.meshgrid(np.linspace(rect[0], rect[2], U), np.linspace(rect[1], rect[3], V))
            uv = np.stack([uu, vv], -1)
        a = (np.arange(V - 1)[:, None] * U + np.arange(U - 1)[None]).ravel()
        q = np.stack([a, a + 1, a + U + 1, a, a + U + 1, a + U], -1).reshape(-1, 3)
        if flip:
            q = q[:, ::-1]
        # drop degenerate triangles
        f = P.reshape(-1, 3)[q]
        ar = np.linalg.norm(np.cross(f[:, 1] - f[:, 0], f[:, 2] - f[:, 0]), axis=1)
        self.add(P, n, uv, q[ar > 1e-12])

    def fan(self, ring, c, uv, nrm=None):
        """Flat cap over a closed ring (first point not repeated)."""
        ring = np.asarray(ring, float)
        m = len(ring)
        n = np.cross(ring[0] - c, ring[1] - c)
        n /= np.linalg.norm(n)
        idx = np.array([[0, 1 + j, 1 + (j + 1) % m] for j in range(m)])
        if nrm is not None and n @ np.asarray(nrm, float) < 0:
            n, idx = -n, idx[:, ::-1]
        uv = np.asarray(uv, float)
        if uv.ndim == 1:
            uv = np.tile(uv, (m + 1, 1))
        self.add(np.vstack([c, ring]), np.tile(n, (m + 1, 1)), uv, idx)

    def arrays(self):
        return (np.vstack(self.p).astype("<f4"), np.vstack(self.n).astype("<f4"),
                np.vstack(self.t).astype("<f4"), np.vstack(self.i))

    @property
    def tris(self):
        return sum(len(i) for i in self.i)


def write_glb(path, parts, webp=False):
    """
    parts: [(name, Geo, material dict(diff, nor, orm, alpha?, double?, name))], one node + mesh each.
    Material None = that of the part before. A Geo may carry `extra` = {"_NAME": (verts, 4) floats}.
    """
    blob, views, acc, images, textures, mats, meshes, nodes = b"", [], [], [], [], [], [], []

    def view(data, target=None):
        nonlocal blob
        blob += b"\0" * (-len(blob) % 4)
        v = {"buffer": 0, "byteOffset": len(blob), "byteLength": len(data)}
        if target:
            v["target"] = target
        blob += data
        views.append(v)
        return len(views) - 1

    def tex(arr, name, png=False, q=92):
        b = io.BytesIO()
        im = Image.fromarray(u8(arr))
        if webp:
            im.save(b, "WEBP", quality=q, method=6, exact=True)
            images.append({"name": name, "bufferView": view(b.getvalue()), "mimeType": "image/webp"})
            textures.append({"sampler": 0, "extensions": {"EXT_texture_webp": {"source": len(images) - 1}}})
            return {"index": len(textures) - 1}
        if png:
            im.save(b, "PNG", optimize=True)
        else:
            im.save(b, "JPEG", quality=q, subsampling=0)
        images.append({"name": name, "bufferView": view(b.getvalue()), "mimeType": "image/png" if png else "image/jpeg"})
        textures.append({"source": len(images) - 1, "sampler": 0})
        return {"index": len(textures) - 1}

    for name, g, m in parts:
        p, n, t, i = g.arrays()
        ity = ("<u2", 5123) if len(p) < 65536 else ("<u4", 5125)
        at = {}
        for key, arr, ty in (("POSITION", p, "VEC3"), ("NORMAL", n, "VEC3"), ("TEXCOORD_0", t, "VEC2")):
            a = {"bufferView": view(arr.tobytes(), 34962), "componentType": 5126, "count": len(arr), "type": ty}
            if key == "POSITION":
                a["min"], a["max"] = arr.min(0).tolist(), arr.max(0).tolist()
            acc.append(a)
            at[key] = len(acc) - 1
        for key, arr in getattr(g, "extra", {}).items():
            arr = np.asarray(arr, "<f4")
            acc.append({"bufferView": view(arr.tobytes(), 34962), "componentType": 5126, "count": len(arr), "type": "VEC4"})
            at[key] = len(acc) - 1
        acc.append({"bufferView": view(i.astype(ity[0]).tobytes(), 34963), "componentType": ity[1], "count": i.size, "type": "SCALAR"})
        if m is None:
            meshes.append({"name": name, "primitives": [{"attributes": at, "indices": len(acc) - 1, "material": len(mats) - 1}]})
            nodes.append({"name": name, "mesh": len(meshes) - 1})
            print(f"  {name}: {g.tris} tris, {len(p)} verts")
            continue
        alpha = m["diff"].shape[-1] == 4
        orm = tex(m["orm"], m["name"] + "_orm", q=88)
        mat = {
            "name": m["name"],
            "pbrMetallicRoughness": {"baseColorTexture": tex(m["diff"], m["name"] + "_diff", alpha), "metallicRoughnessTexture": orm,
                                     "metallicFactor": 1, "roughnessFactor": 1},
            "normalTexture": tex(m["nor"], m["name"] + "_nor", q=93),
            "occlusionTexture": orm,
        }
        if alpha:
            mat["alphaMode"], mat["alphaCutoff"] = "MASK", 0.45
        if m.get("double"):
            mat["doubleSided"] = True
        mats.append(mat)
        meshes.append({"name": name, "primitives": [{"attributes": at, "indices": len(acc) - 1, "material": len(mats) - 1}]})
        nodes.append({"name": name, "mesh": len(meshes) - 1})
        print(f"  {name}: {g.tris} tris, {len(p)} verts")
    blob += b"\0" * (-len(blob) % 4)
    js = {
        "asset": {"version": "2.0", "generator": "tools/weapons/build_weapons.py"}, "scene": 0,
        "scenes": [{"nodes": list(range(len(nodes)))}], "nodes": nodes, "meshes": meshes, "materials": mats,
        "textures": textures, "images": images, "accessors": acc, "bufferViews": views, "buffers": [{"byteLength": len(blob)}],
        "samplers": [{"magFilter": 9729, "minFilter": 9987, "wrapS": 10497, "wrapT": 10497}],
    }
    if webp:
        js["extensionsUsed"] = js["extensionsRequired"] = ["EXT_texture_webp"]
    j = json.dumps(js, separators=(",", ":")).encode()
    j += b" " * (-len(j) % 4)
    with open(path, "wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, 28 + len(j) + len(blob)))
        f.write(struct.pack("<II", len(j), 0x4E4F534A) + j)
        f.write(struct.pack("<II", len(blob), 0x004E4942) + blob)
    print(f"{path}: {(28 + len(j) + len(blob)) // 1024} KB")
