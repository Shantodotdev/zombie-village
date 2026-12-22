"""
Shrink a GLB using nothing but core glTF number formats (no extension, no decoder needed at runtime):
16-bit normalised UVs and rotation keys, 8-bit skin weights, identical accessors stored once.

  python3 tools/villagers/pack_glb.py <file.glb> [...]
"""
import sys, json, struct, hashlib
import numpy as np

CT = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
NC = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}


def pack(path):
    raw = open(path, "rb").read(); n0 = len(raw); jl = struct.unpack("<I", raw[12:16])[0]; g = json.loads(raw[20:20 + jl]); blob = raw[20 + jl + 8:]
    if g.get("images"): raise SystemExit("images are not handled")

    def read(a):
        v = g["bufferViews"][a["bufferView"]]; dt = np.dtype(CT[a["componentType"]]); c = NC[a["type"]]; o = v.get("byteOffset", 0) + a.get("byteOffset", 0); st = v.get("byteStride", 0)
        if st and st != dt.itemsize * c: return np.stack([np.frombuffer(blob, dt, c, o + i * st) for i in range(a["count"])])
        return np.frombuffer(blob, dt, a["count"] * c, o).reshape(a["count"], c)
    role = {}
    for m in g["meshes"]:
        for p in m["primitives"]:
            for k, i in p["attributes"].items(): role[i] = "uv" if k.startswith("TEXCOORD") else "w" if k.startswith("WEIGHTS") else "attr"
            role[p["indices"]] = "index"
    for a in g.get("animations", []):
        for ch in a["channels"]:
            if ch["target"]["path"] == "rotation": role[a["samplers"][ch["sampler"]]["output"]] = "rot"
    out, views, seen, remap, acc = bytearray(), [], {}, {}, []
    for i, a in enumerate(g["accessors"]):
        d = read(a); b = {k: v for k, v in a.items() if k not in ("bufferView", "byteOffset")}; r = role.get(i)
        if r == "uv" and a["componentType"] == 5126 and d.min() >= 0 and d.max() <= 1: d = np.rint(d * 65535).astype(np.uint16); b.update(componentType=5123, normalized=True)
        elif r == "rot" and a["componentType"] == 5126: d = np.rint(np.clip(d, -1, 1) * 32767).astype(np.int16); b.update(componentType=5122, normalized=True)
        elif r == "w" and a["componentType"] == 5126:
            q = np.rint(d * 255).astype(int); q[np.arange(len(q)), q.argmax(1)] += 255 - q.sum(1); d = q.astype(np.uint8); b.update(componentType=5121, normalized=True)
        if d.dtype != CT[a["componentType"]]: b.pop("min", None); b.pop("max", None)
        by = d.tobytes(); key = (hashlib.md5(by).digest(), b["componentType"], b["type"], r == "index", r in ("uv", "w", "attr"))
        if key in seen: remap[i] = seen[key]; continue
        while len(out) % 4: out.append(0)
        view = {"buffer": 0, "byteOffset": len(out), "byteLength": len(by)}
        if r == "index": view["target"] = 34963
        elif r in ("uv", "w", "attr"): view["target"] = 34962
        out += by; views.append(view); b["bufferView"] = len(views) - 1; acc.append(b); seen[key] = remap[i] = len(acc) - 1
    for m in g["meshes"]:
        for p in m["primitives"]: p["attributes"] = {k: remap[i] for k, i in p["attributes"].items()}; p["indices"] = remap[p["indices"]]
    for s in g.get("skins", []): s["inverseBindMatrices"] = remap[s["inverseBindMatrices"]]
    for a in g.get("animations", []):
        for s in a["samplers"]: s["input"], s["output"] = remap[s["input"]], remap[s["output"]]
    while len(out) % 4: out.append(0)
    g["accessors"], g["bufferViews"], g["buffers"] = acc, views, [{"byteLength": len(out)}]; js = json.dumps(g, separators=(",", ":")).encode(); js += b" " * (-len(js) % 4)
    data = struct.pack("<4sII", b"glTF", 2, 12 + 8 + len(js) + 8 + len(out)) + struct.pack("<I4s", len(js), b"JSON") + js + struct.pack("<I4s", len(out), b"BIN\0") + bytes(out); open(path, "wb").write(data); print("PACKED", path.split("/")[-1], n0 // 1024, "->", len(data) // 1024, "KB")


if __name__ == "__main__":
    for f in sys.argv[1:]: pack(f)
