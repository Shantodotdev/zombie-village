"""
Last stage for Iris: sew the hair and the wreath (iris_hair.py) into the finished GLB as a third skinned mesh, and give the
face a second morph target, "smile".

  python3 tools/villagers/iris_glb.py <workdir> <outdir>      (<outdir>/iris.glb is rewritten; safe to run again)
"""
import sys, os, json, struct, gzip, glob
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import iris_hair as HAIR

WORK, OUT = sys.argv[1:3]; DT = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}; NC = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}
SMILE = {"expression/units/caucasian/mouth-corner-puller": 0.30, "expression/units/caucasian/mouth-open": -0.10, "mouth/mouth-angles-up": 0.22, "cheek/l-cheek-volume-incr": 0.18, "cheek/r-cheek-volume-incr": 0.18, "cheek/l-cheek-trans-up": 0.25, "cheek/r-cheek-trans-up": 0.25}
TARGETS = glob.glob(os.path.expanduser("~/.config/blender/*/extensions/user_default/mpfb/data/targets"))[-1]
gl = lambda P: np.stack([P[:, 0], P[:, 2], -P[:, 1]], 1)
path = os.path.join(OUT, "iris.glb"); keep = os.path.join(WORK, "iris_nohair.glb"); src = path
if os.path.exists(keep) and os.path.getmtime(keep) > os.path.getmtime(os.path.join(WORK, "iris.blend")) and b"villager_hair" in open(path, "rb").read(): src = keep
raw = open(src, "rb").read(); open(keep, "wb").write(raw)
jl = struct.unpack("<I", raw[12:16])[0]; g = json.loads(raw[20:20 + jl]); out = bytearray(raw[28 + jl:]); d = np.load(os.path.join(WORK, "iris_head.npz")); H = dict(zip([str(b) for b in d["bones"]], d["heads"]))


def view(b, target=None):
    while len(out) % 4: out.append(0)
    v = {"buffer": 0, "byteOffset": len(out), "byteLength": len(b)}
    if target: v["target"] = target
    g["bufferViews"].append(v); out.extend(b); return len(g["bufferViews"]) - 1


def acc(a, kind, norm=False, target=34962, bounds=False, stride=None):
    ct = {np.dtype(v): k for k, v in DT.items()}[a.dtype]; b = view(a.tobytes(), target); x = {"bufferView": b, "componentType": ct, "count": len(a), "type": kind}
    if stride: g["bufferViews"][b]["byteStride"] = stride; x["type"] = kind
    if norm: x["normalized"] = True
    if bounds: x["min"], x["max"] = a.min(0).tolist(), a.max(0).tolist()
    g["accessors"].append(x); return len(g["accessors"]) - 1


def read(i):
    a = g["accessors"][i]; v = g["bufferViews"][a["bufferView"]]; c = NC[a["type"]]; return np.frombuffer(bytes(out), DT[a["componentType"]], a["count"] * c, v.get("byteOffset", 0) + a.get("byteOffset", 0)).reshape(-1, c)


def sparse(D):
    D = np.where(np.abs(D).max(1, keepdims=True) > 1e-5, D, 0).astype(np.float32); nz = np.nonzero(np.abs(D).max(1) > 0)[0]
    g["accessors"].append({"componentType": 5126, "count": len(D), "type": "VEC3", "min": np.minimum(D[nz].min(0), 0).tolist(), "max": np.maximum(D[nz].max(0), 0).tolist(), "sparse": {"count": len(nz), "indices": {"bufferView": view(nz.astype(np.uint16).tobytes()), "componentType": 5123}, "values": {"bufferView": view(D[nz].tobytes())}}}); return len(g["accessors"]) - 1


# ---- hair and wreath
M = HAIR.from_head(d); P, N, U, F, tag = M.get(); bones = [str(b) for b in d["bones"]]; W = HAIR.weights(P, tag, bones, H, float(d["mouth"][2]) - 0.05); node = next(n for n in g["nodes"] if n.get("mesh") is not None and "cloth" in g["meshes"][n["mesh"]]["name"]); lie = []
# the braid moves with whatever it lies on, taken from the clothes and the skin themselves; only its first hand's breadth goes with the head
for me_ in g["meshes"]:
    a_ = me_["primitives"][0]["attributes"]; q_ = read(a_["POSITION"]).astype(float); q_ = np.stack([q_[:, 0], -q_[:, 2], q_[:, 1]], 1); w_ = read(a_["WEIGHTS_0"]).astype(float); w_ /= w_.sum(1, keepdims=True); j_ = read(a_["JOINTS_0"]).astype(int); names = [g["nodes"][j]["name"] for j in g["skins"][node["skin"]]["joints"]]; full = np.zeros((len(q_), len(bones)))
    for c_ in range(4): np.add.at(full, (np.arange(len(q_)), [bones.index(names[j]) if names[j] in bones else 0 for j in j_[:, c_]]), w_[:, c_])
    k_ = full[:, bones.index("head")] < 0.3; lie.append((q_[k_], full[k_]))
Lq, Lw = (np.vstack([x[i] for x in lie]) for i in (0, 1)); C = M.info["C"]; near_ = np.exp(-(np.linalg.norm(C[:, None] - Lq[None], axis=2) - np.linalg.norm(C[:, None] - Lq[None], axis=2).min(1, keepdims=True)) / 0.006); Cw = near_ @ Lw; Cw /= Cw.sum(1, keepdims=True)
for _ in range(12): Cw[1:-1] = (Cw[:-2] + 2 * Cw[1:-1] + Cw[2:]) / 4
arc = M.info["s"]; hd = 1 - HAIR.ss(0.005, 0.105, arc); Cw = Cw * (1 - hd)[:, None]; Cw[:, bones.index("head")] += hd * 0.8; Cw[:, bones.index("neck_01")] += hd * 0.2; br = np.isin(tag, ("braid", "bwisp", "wrap", "tuft", "tie")); W[br] = Cw[np.linalg.norm(P[br][:, None] - C[None], axis=2).argmin(1)]
key = np.round(np.hstack([P * 2e5, N * 100, U * 4e4]), 0); _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True); TG, TS = HAIR.tangents(P, N, U, F); order = np.argsort(first); rank = np.empty_like(order); rank[order] = np.arange(len(order)); ix = first[order]; F = rank[inv.ravel()[F]]; P, N, U, W = P[ix], N[ix], U[ix], W[ix]
node = next(n for n in g["nodes"] if n.get("mesh") is not None and "cloth" in g["meshes"][n["mesh"]]["name"]); joints = {g["nodes"][j]["name"]: k for k, j in enumerate(g["skins"][node["skin"]]["joints"])}; top = np.argsort(-W, 1)[:, :4]; w = np.take_along_axis(W, top, 1); w = w / w.sum(1, keepdims=True); q = np.rint(w * 255).astype(int); q[np.arange(len(q)), q.argmax(1)] += 255 - q.sum(1); J = np.array([joints[b] for b in bones], np.uint8)[top]; J[q == 0] = 0
n8 = np.zeros((len(N), 4), np.int8); n8[:, :3] = np.rint(gl(N) * 127); t8 = np.zeros((len(N), 4), np.int8); t8[:, :3] = np.rint(gl(TG[ix]) * 127); t8[:, 3] = np.where(TS[ix] < 0, -127, 127); prim = {"attributes": {"POSITION": acc(gl(P).astype(np.float32), "VEC3", bounds=True), "NORMAL": acc(n8, "VEC3", True, stride=4), "TANGENT": acc(t8, "VEC4", True), "TEXCOORD_0": acc(np.rint(np.clip(U, 0, 1) * 65535).astype(np.uint16), "VEC2", True), "JOINTS_0": acc(J, "VEC4"), "WEIGHTS_0": acc(q.astype(np.uint8), "VEC4", True)}, "indices": acc(F.astype(np.uint16).ravel(), "SCALAR", target=34963)}
g["materials"].append({"name": "villager_hair", "doubleSided": True}); prim["material"] = len(g["materials"]) - 1; g["meshes"].append({"name": "villager_hair", "primitives": [prim]}); me = g["nodes"].index(node); g["nodes"].append({"name": "villager_hair", "mesh": len(g["meshes"]) - 1, "skin": node["skin"]}); new = len(g["nodes"]) - 1
for holder in g["nodes"] + g["scenes"]:
    for k in ("children", "nodes"):
        if me in holder.get(k, []): holder[k].append(new)
for k in ("extensionsUsed", "extensionsRequired"): g[k] = sorted({*g.get(k, []), "KHR_mesh_quantization"})
# ---- the smile: MakeHuman's own face targets, carried over to the reduced face
B0 = d["P"]; T = np.zeros_like(B0)
for n, k in SMILE.items():
    for l in gzip.open(os.path.join(TARGETS, n + ".target.gz"), "rt"):
        if l.strip() and l[0] != "#": i, a, b, c = l.split()[:4]; T[int(i)] += np.array((float(a), -float(c), float(b))) * 0.1 * k
Fh = d["Fh"]; skin = next(m for m in g["meshes"] if "skin" in m["name"]); p = skin["primitives"][0]; Q = read(p["attributes"]["POSITION"]).astype(float); Q = np.stack([Q[:, 0], -Q[:, 2], Q[:, 1]], 1); I = read(p["indices"]).reshape(-1, 3).astype(int); A, B, C = (B0[Fh[:, i]] for i in range(3)); mouth = d["mouth"]; near = np.nonzero((np.linalg.norm(Q - mouth, axis=1) < 0.13) & (Q[:, 1] < H["head"][1] + 0.01))[0]; D = np.zeros_like(Q); live = np.abs(T[Fh]).max((1, 2)) > 0
A, B, C, L = A[live], B[live], C[live], Fh[live]; ab, ac = B - A, C - A; a11, a22, a12 = (ab * ab).sum(1), (ac * ac).sum(1), (ab * ac).sum(1); den = np.maximum(a11 * a22 - a12 ** 2, 1e-20)
for i in near:
    ap = Q[i] - A; d1, d2 = (ab * ap).sum(1), (ac * ap).sum(1); v, w = np.clip((a22 * d1 - a12 * d2) / den, 0, 1), np.clip((a11 * d2 - a12 * d1) / den, 0, 1); k = np.maximum(v + w, 1); v, w = v / k, w / k; r = np.linalg.norm(ap - ab * v[:, None] - ac * w[:, None], axis=1); j = r.argmin()
    if r[j] < 0.0025: D[i] = T[L[j, 0]] * (1 - v[j] - w[j]) + T[L[j, 1]] * v[j] + T[L[j, 2]] * w[j]
U_, inv = np.unique(np.round(Q, 6), axis=0, return_inverse=True); inv = inv.ravel(); Du = np.zeros_like(U_); Du[inv] = D


def normals(V):
    n = np.cross(V[inv[I[:, 1]]] - V[inv[I[:, 0]]], V[inv[I[:, 2]]] - V[inv[I[:, 0]]]); s = np.zeros_like(V)
    for a in range(3): np.add.at(s, inv[I[:, a]], n)
    return s / np.maximum(np.linalg.norm(s, axis=1, keepdims=True), 1e-12)


dn = (normals(U_ + Du) - normals(U_)); dn[np.abs(dn).max(1) < 2e-3] = 0; p["targets"].append({"POSITION": sparse(gl(Du[inv])), "NORMAL": sparse(gl(dn[inv]))}); skin["weights"] = [0, 0]; skin["extras"]["targetNames"] = ["blink", "smile"]
while len(out) % 4: out.append(0)
g["buffers"][0]["byteLength"] = len(out); js = json.dumps(g, separators=(",", ":")).encode(); js += b" " * (-len(js) % 4)
open(path, "wb").write(struct.pack("<4sII", b"glTF", 2, 28 + len(js) + len(out)) + struct.pack("<I4s", len(js), b"JSON") + js + struct.pack("<I4s", len(out), b"BIN\0") + bytes(out)); print("HAIR", len(F), "tris", len(P), "verts; smile moves", int((np.abs(D).max(1) > 0).sum()), "verts;", os.path.getsize(path) // 1024, "KB")
