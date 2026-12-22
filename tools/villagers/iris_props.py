"""
What Iris carries and leaves behind, on the same atlas as her hair: a willow basket with flowers, a wreath in the making,
a posy for the graves. glTF axes, metres, y up; the origin is where it is held (posy: where it lies).

  python3 tools/villagers/iris_props.py <outdir>      -> iris_props.glb
"""
import sys, os, json, struct
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from iris_hair import Mesh, bloom, frond, slot, grid_faces, nz

rng = np.random.default_rng(12); FL = ("daisy", "cornflower", "rose", "daisy2", "buttercup", "rose2", "forgetme"); SIZE = dict(daisy=.021, daisy2=.019, cornflower=.020, rose=.022, rose2=.023, forgetme=.021, buttercup=.015)


def tube(M, C, r, name, k=6, turns=1.0, tag="stem"):
    C = np.asarray(C, float); m = len(C); T = nz(np.gradient(C, axis=0)); a = nz(np.cross(T, (0.31, 0.17, 0.93))); b = np.cross(T, a); r = np.broadcast_to(r, m); u0, v0, u1, v1 = slot(name); q = np.arange(k + 1) / k * 2 * np.pi; N = a[:, None] * np.cos(q)[None, :, None] + b[:, None] * np.sin(q)[None, :, None]; V = C[:, None] + N * r[:, None, None]; j = np.arange(m) * turns % 2; j = np.where(j > 1, 2 - j, j); U = np.stack(np.broadcast_arrays((u0 + (u1 - u0) * j)[:, None], (v0 + (v1 - v0) * np.arange(k + 1) / k)[None]), -1); face(M, V, N, U, grid_faces(m, k + 1), tag)


def face(M, V, N, U, F, tag):
    V, N, U = np.reshape(V, (-1, 3)), np.reshape(N, (-1, 3)), np.reshape(U, (-1, 2)); f = (np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]]) * N[F[:, 0]]).sum() > 0; M.add(V, N, U, F if f else F[:, ::-1], tag=tag)


def basket():
    M = Mesh(); RX, RZ, top, bot = .098, .138, -.205, -.312; n = 24; an = np.arange(n + 1) / n * 2 * np.pi; prof = ((bot, .80), (bot + .035, .90), (bot + .072, .96), (top, 1.0)); el = lambda k, y, d=0: np.stack([np.cos(an) * (RX * k + d), np.full(n + 1, y), np.sin(an) * (RZ * k + d)], 1); nr = nz(np.stack([np.cos(an) / RX, an * 0, np.sin(an) / RZ], 1))
    for d, s in ((0, 1), (-.006, -1)):                                          # outside and inside
        V = np.array([el(k, y, d) for y, k in prof]); u0, v0, u1, v1 = slot("wicker"); U = np.array([[(u0 + (u1 - u0) * (abs(((i / 3) % 2) - 1)), v0 + (v1 - v0) * j / 3) for i in range(n + 1)] for j in range(4)]); face(M, V, np.tile(nr * s, (4, 1, 1)), U, grid_faces(4, n + 1), "basket")
    u0, v0, u1, v1 = slot("wicker2"); V = np.vstack([[(0, bot + .002, 0)], el(.80, bot + .002)]); U = np.vstack([[((u0 + u1) / 2, (v0 + v1) / 2)], np.stack([(u0 + u1) / 2 + np.cos(an) * (u1 - u0) / 2, (v0 + v1) / 2 + np.sin(an) * (v1 - v0) / 2], 1)]); face(M, V, np.tile((0, -1.0, 0), (len(V), 1)), U, np.array([(0, i + 1, i + 2) for i in range(n)]), "basket")
    for ph in (0, np.pi):                                                      # plaited rim and handle
        q = np.linspace(0, 2 * np.pi, 37); tube(M, el(1.0, top)[0] * 0 + np.stack([np.cos(q) * (RX + .003 * np.cos(q * 12 + ph)), top + .0045 * np.sin(q * 12 + ph), np.sin(q) * (RZ + .003 * np.cos(q * 12 + ph))], 1), .0058, "wicker2", 5, .5); t = np.linspace(0, np.pi, 19); tube(M, np.stack([np.cos(t) * RX, top - .02 + (-top + .012) * np.sin(t) ** .8, .0052 * np.sin(t * 9 + ph)], 1), .0056, "wicker2", 5, .5)
    for i in range(15): a = rng.uniform(0, 6.28); r = rng.uniform(.3, .95); p = np.array([np.cos(a) * RX * r, top - .012, np.sin(a) * RZ * r]); frond(M, p, nz([np.cos(a) * .9, rng.uniform(.35, 1.0), np.sin(a) * .9]), nz([np.cos(a) * -.4, 1, np.sin(a) * -.4]), rng.uniform(.06, .10), ("sprig", "leaf", "fern", "lavender")[i % 4], rng, w=.55, droop=.15)
    for i in range(22): a = i * 2.39996; r = np.sqrt((i + .5) / 22) * .93; p = np.array([np.cos(a) * RX * r, top + .030 * (1 - r * r) + rng.uniform(-.002, .012), np.sin(a) * RZ * r]); nm = FL[i % 7]; bloom(M, p, nz([np.cos(a) * r * .75 + rng.normal(0, .12), 1, np.sin(a) * r * .75 + rng.normal(0, .12)]), SIZE[nm] * rng.uniform(.92, 1.15), nm, rng, seg=8)
    return M


def ring(R=.105):
    """The wreath on her lap: a circle in the x/z plane round the origin, one side still bare."""
    M = Mesh(); q = np.linspace(0, 2 * np.pi, 33); at = lambda a: np.array([np.cos(a) * R, 0, np.sin(a) * R])
    for ph in (0, np.pi): tube(M, np.stack([np.cos(q) * (R + .004 * np.cos(q * 8 + ph)), .004 * np.sin(q * 8 + ph), np.sin(q) * (R + .004 * np.cos(q * 8 + ph))], 1), .0032, "stem", 4, .25)
    for i in range(18):
        a = -1.0 + 4.6 * i / 18; o = nz(at(a)); t = np.array([-np.sin(a), 0, np.cos(a)]); frond(M, at(a) + (0, .003, 0), nz(t * .6 + o * rng.choice([-1, 1]) * .7 + (0, .25, 0)), nz(o * .2 + (0, 1, 0)), rng.uniform(.034, .046), ("sprig", "leaf", "fern")[i % 3], rng, w=.6)
        if i % 3 != 2: nm = FL[i % 7]; bloom(M, at(a) + (0, .010, 0) + o * rng.uniform(-.006, .006), nz(o * rng.uniform(-.3, .5) + (0, 1, 0) + t * rng.uniform(-.3, .3)), SIZE[nm] * .78, nm, rng, seg=8)
    return M


def posy():
    """A small bunch lying on the ground, tied with a strip of linen."""
    M = Mesh()
    for i in range(7): x = rng.uniform(-.018, .018); tube(M, [(x, .012 + .006 * (i % 3), -.02), (x * .5, .018, .06), (rng.uniform(-.03, .03), .010, .15)], .0016, "stem", 3, .5)
    for i in range(9): a = rng.uniform(-1.1, 1.1); frond(M, np.array([0, .018, -.005]), nz([np.sin(a), rng.uniform(.1, .5), -np.cos(a)]), (0, 1, 0), rng.uniform(.075, .11), ("sprig", "fern", "leaf", "lavender")[i % 4], rng, w=.5)
    for i in range(11): a = (i / 10 - .5) * 2.1; r = .055 + .045 * (i % 2) + rng.uniform(-.008, .008); nm = FL[i % 7]; bloom(M, np.array([np.sin(a) * r, .030 + .012 * (1 - i % 2), -np.cos(a) * r]), nz([np.sin(a) * .5, 1, -np.cos(a) * .5]), SIZE[nm] * rng.uniform(.9, 1.1), nm, rng, seg=8)
    tube(M, [(-.0, .016, .045), (0, .016, .062)], .017, "ribbon", 8, .5); return M


def save(path, meshes):
    out = bytearray(); g = dict(asset=dict(version="2.0"), scene=0, scenes=[dict(nodes=[])], nodes=[], meshes=[], accessors=[], bufferViews=[], materials=[dict(name="iris_props", doubleSided=True)])

    def acc(a, ct, kind, target, **k):
        while len(out) % 4: out.append(0)
        g["bufferViews"].append(dict(buffer=0, byteOffset=len(out), byteLength=a.nbytes, target=target)); out.extend(a.tobytes()); g["accessors"].append(dict(bufferView=len(g["bufferViews"]) - 1, componentType=ct, count=len(a), type=kind, **k)); return len(g["accessors"]) - 1
    for name, M in meshes:
        P, N, U, F, _ = M.get(); P = P.astype(np.float32); prim = dict(material=0, attributes=dict(POSITION=acc(P, 5126, "VEC3", 34962, min=P.min(0).tolist(), max=P.max(0).tolist()), NORMAL=acc(N.astype(np.float32), 5126, "VEC3", 34962), TEXCOORD_0=acc(np.rint(np.clip(U, 0, 1) * 65535).astype(np.uint16), 5123, "VEC2", 34962, normalized=True)), indices=acc(F.astype(np.uint16).ravel(), 5123, "SCALAR", 34963)); g["meshes"].append(dict(name=name, primitives=[prim])); g["nodes"].append(dict(name=name, mesh=len(g["meshes"]) - 1)); g["scenes"][0]["nodes"].append(len(g["nodes"]) - 1); print(name, len(F), "tris")
    while len(out) % 4: out.append(0)
    g["buffers"] = [dict(byteLength=len(out))]; js = json.dumps(g, separators=(",", ":")).encode(); js += b" " * (-len(js) % 4); open(path, "wb").write(struct.pack("<4sII", b"glTF", 2, 28 + len(js) + len(out)) + struct.pack("<I4s", len(js), b"JSON") + js + struct.pack("<I4s", len(out), b"BIN\0") + bytes(out)); print("PROPS", os.path.getsize(path) // 1024, "KB")


if __name__ == "__main__": save(os.path.join(sys.argv[1], "iris_props.glb"), [("basket", basket()), ("wreath", ring()), ("posy", posy())])
