"""
Adds the morph target "blink" (eyelids closed) to a finished GLB: lids turn about the centre of the eye, so they
slide over the ball; the ball sinks a little while it is hidden. The upper lashes live in the cloth mesh, so that mesh
gets a "blink" too. Only the few moved vertices are stored (sparse accessors).

  python3 tools/villagers/blink.py <file.glb> <maps.npz>
"""
import sys, json, struct
import numpy as np

DT = {5121: np.uint8, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
ss = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))


def normals(P, F):
    n = np.cross(P[F[:, 1]] - P[F[:, 0]], P[F[:, 2]] - P[F[:, 0]]); N = np.zeros_like(P)
    for i in range(3): np.add.at(N, F[:, i], n)
    return N / np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-12)


def depth(q, T, X, Y):
    """Front-most z of the triangles over a grid."""
    Z = np.full((len(X), len(Y)), -9.0)
    for t in T:
        A, B, C = q[t]; lo, hi = np.minimum(np.minimum(A, B), C), np.maximum(np.maximum(A, B), C); i = np.nonzero((X >= lo[0]) & (X <= hi[0]))[0]; j = np.nonzero((Y >= lo[1]) & (Y <= hi[1]))[0]; den = (B[1] - C[1]) * (A[0] - C[0]) + (C[0] - B[0]) * (A[1] - C[1])
        if not len(i) or not len(j) or abs(den) < 1e-12: continue
        x, y = np.meshgrid(X[i], Y[j], indexing="ij"); u = ((B[1] - C[1]) * (x - C[0]) + (C[0] - B[0]) * (y - C[1])) / den; v = ((C[1] - A[1]) * (x - C[0]) + (A[0] - C[0]) * (y - C[1])) / den; z = np.where((u >= 0) & (v >= 0) & (u + v <= 1), u * A[2] + v * B[2] + (1 - u - v) * C[2], -9); Z[np.ix_(i, j)] = np.maximum(Z[np.ix_(i, j)], z)
    return Z


def lids(q, T, ball):
    """Elevation of the upper and lower lid edge along x (eye radii), from where the ball can be seen."""
    X = np.linspace(-1.5, 1.5, 76); Y = np.linspace(-1.3, 1.3, 131); T = T[(np.linalg.norm(q[T].mean(1), axis=1) < 2.6)]; b = ball[T].all(1); zb, zf = depth(q, T[b], X, Y), depth(q, T[~b], X, Y); see = (zb > zf) & (zb > 0.15); up, lo, xs = [], [], []
    for i in range(len(X)):
        j = np.nonzero(see[i])[0]
        if len(j) > 2: xs.append(X[i]); up.append(np.arctan2(Y[j[-1]], zb[i, j[-1]])); lo.append(np.arctan2(Y[j[0]], zb[i, j[0]]))
    k = np.ones(5) / 5; sm = lambda v: np.convolve(np.pad(v, 2, "edge"), k, "valid"); xs, up, lo = np.array(xs), sm(np.array(up)), sm(np.array(lo)); c0, c1 = (up[0] + lo[0]) / 2, (up[-1] + lo[-1]) / 2
    xs = np.concatenate([[xs[0] - 0.10], xs, [xs[-1] + 0.10]]); return xs, np.concatenate([[c0], up, [c1]]), np.concatenate([[c0], lo, [c1]])


def close(q, L, lash=False):
    """New position of points q (eye radii, x right / y up / z out) with the eye shut."""
    X = q[:, 0]; eu, lo = np.interp(X, L[0], L[1]), np.interp(X, L[0], L[2]); gap = eu - lo; ec = lo + 0.10 * gap; el = np.arctan2(q[:, 1], q[:, 2]); rho = np.hypot(q[:, 1], q[:, 2]); r = np.linalg.norm(q, axis=1)
    if lash: e2 = el - (eu - ec) - 0.22 * np.clip(gap / 0.4, 0, 1); rr = rho + 0.03
    else:
        inner = r < 1.09; t = np.where(inner, 0, np.clip((el - eu) / 0.34, 0, 1)); f = 1 - ss(1.5, 2.0, r); up = el >= (eu + lo) / 2; low = np.where(inner, 1, np.clip(1 - (lo - el) / 0.5, 0, 1)); mv = np.where(up, -(eu - ec) * (1 - t), (ec - lo) * low) * f; e2 = el + mv
        floor = np.sqrt(np.maximum(1.10 ** 2 - X ** 2, 0.04)); want = np.maximum(np.minimum(rho, floor + 0.02 + 0.42 * t), np.where(inner, 0, floor)); rr = rho + np.where(up, np.clip(np.abs(mv) / 0.12, 0, 1), 0) * (want - rho)
    return np.stack([X, rr * np.sin(e2), rr * np.cos(e2)], 1)


def blink(path, maps, verbose=False):
    raw = open(path, "rb").read(); jl = struct.unpack("<I", raw[12:16])[0]; g = json.loads(raw[20:20 + jl]); out = bytearray(raw[28 + jl:]); d = np.load(maps); er = float(d["eye_rad"]); eyes = [np.array([d[k][0], d[k][2], -d[k][1]]) for k in ("eye_l", "eye_r")]
    if any("targets" in p for m in g["meshes"] for p in m["primitives"]): raise SystemExit("already has targets")

    def rd(i):
        a = g["accessors"][i]; v = g["bufferViews"][a["bufferView"]]; c = {"SCALAR": 1, "VEC2": 2, "VEC3": 3}[a["type"]]; return np.frombuffer(bytes(out), DT[a["componentType"]], a["count"] * c, v.get("byteOffset", 0) + a.get("byteOffset", 0)).reshape(-1, c)

    def view(b):
        while len(out) % 4: out.append(0)
        g["bufferViews"].append({"buffer": 0, "byteOffset": len(out), "byteLength": len(b)}); out.extend(b); return len(g["bufferViews"]) - 1

    def sparse(D):
        D = np.where(np.abs(D).max(1, keepdims=True) > 1e-6, D, 0).astype(np.float32); nz = np.nonzero(np.abs(D).max(1) > 0)[0]; it = np.uint16 if len(D) < 65536 else np.uint32
        g["accessors"].append({"componentType": 5126, "count": len(D), "type": "VEC3", "min": np.minimum(D.min(0), 0).astype(np.float32).tolist(), "max": np.maximum(D.max(0), 0).astype(np.float32).tolist(), "sparse": {"count": len(nz), "indices": {"bufferView": view(nz.astype(it).tobytes()), "componentType": 5123 if it is np.uint16 else 5125}, "values": {"bufferView": view(D[nz].astype(np.float32).tobytes())}}}); return len(g["accessors"]) - 1
    lid = {}
    for m in sorted(g["meshes"], key=lambda m: "skin" not in m["name"]):
        p = m["primitives"][0]; P = rd(p["attributes"]["POSITION"]).astype(float); F = rd(p["indices"]).reshape(-1, 3).astype(int); Q = P.copy(); skin = "skin" in m["name"]; tg = {}
        if skin:
            U, ix = np.unique(np.round(P, 6), axis=0, return_inverse=True); ix = ix.ravel(); T = ix[F]; T = T[(T[:, 0] != T[:, 1]) & (T[:, 1] != T[:, 2]) & (T[:, 0] != T[:, 2])]; lab = np.arange(len(U))
            while True:
                mn = lab[T].min(1); new = lab.copy(); np.minimum.at(new, T.ravel(), np.repeat(mn, 3))
                if (new == lab).all(): break
                lab = new
            Q = U.copy()
            for k, e in enumerate(eyes):
                q = (U - e) / er; near = np.linalg.norm(q, axis=1) < 1.06; ids = [i for i in np.unique(lab[near]) if near[lab == i].all()]; ball = lab == max(ids, key=lambda i: (lab == i).sum()); assert 100 < ball.sum() < 260, ball.sum(); r = np.linalg.norm(q, axis=1); face = ~ball & (r < 2.6) & (q[:, 2] > -0.3) & (np.abs(q[:, 0]) < 1.4); L = lid[k] = lids(q, T, ball)
                Q[face] = close(q[face], L) * er + e; Q[ball] += (0, 0, -0.24 * er)
                if verbose: print("lid edges deg", L[0][[0, -1]].round(2), np.degrees(L[1][::6]).round(), np.degrees(L[2][::6]).round(), "moved", int((np.abs(Q - U).max(1) > 1e-5).sum()))
            dn = (normals(Q, T) - normals(U, T)); dn[np.abs(dn).max(1) < 1e-3] = 0; tg["NORMAL"] = dn[ix]; D = (Q - U)[ix]
        else:
            uv = rd(p["attributes"]["TEXCOORD_0"]).astype(float) / 65535; col = (uv[:, 0] > 14 / 16) & (uv[:, 0] < 15 / 16)
            for k, e in enumerate(eyes): q = (P - e) / er; m_ = col & (np.linalg.norm(q, axis=1) < 2.2) & (q[:, 1] > -0.4) & (q[:, 2] > 0) & ((uv[:, 1] < 0.125) | (uv[:, 1] > 0.875)); Q[m_] = close(q[m_], lid[k], lash=True) * er + e if m_.any() else Q[m_]          # hooded eyes may have no lash cards
            D = Q - P
            if not np.abs(D).max() > 1e-6: continue
        p["targets"] = [{"POSITION": sparse(D), **({"NORMAL": sparse(tg["NORMAL"])} if tg else {})}]; m["weights"] = [0]; m.setdefault("extras", {})["targetNames"] = ["blink"]
    while len(out) % 4: out.append(0)
    g["buffers"][0]["byteLength"] = len(out); js = json.dumps(g, separators=(",", ":")).encode(); js += b" " * (-len(js) % 4)
    open(path, "wb").write(struct.pack("<4sII", b"glTF", 2, 28 + len(js) + len(out)) + struct.pack("<I4s", len(js), b"JSON") + js + struct.pack("<I4s", len(out), b"BIN\0") + bytes(out)); print("BLINK", path.split("/")[-1], (len(out) + len(js)) // 1024, "KB")


if __name__ == "__main__": blink(sys.argv[1], sys.argv[2], True)
