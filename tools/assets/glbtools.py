import json, struct, os


def patch_glb(path, foliage_materials=(), cutoff=0.45, double_all=False, extra=None, blend_materials=()):
    """Set alphaMode MASK + doubleSided on the named materials (substring match)."""
    b = open(path, "rb").read()
    jl = struct.unpack("<I", b[12:16])[0]
    g = json.loads(b[20 : 20 + jl])
    rest = b[20 + jl :]
    for m in g.get("materials", []):
        nm = m.get("name", "")
        if any(k in nm for k in foliage_materials):
            m["alphaMode"] = "MASK"
            m["alphaCutoff"] = cutoff
            m["doubleSided"] = True
        elif any(k in nm for k in blend_materials):
            m["alphaMode"] = "BLEND"
            m["doubleSided"] = True
        elif double_all:
            m["doubleSided"] = True
    if extra:
        extra(g)
    js = json.dumps(g, separators=(",", ":")).encode()
    js += b" " * ((4 - len(js) % 4) % 4)
    total = 12 + 8 + len(js) + len(rest)
    out = b"glTF" + struct.pack("<II", 2, total) + struct.pack("<I", len(js)) + b"JSON" + js + rest
    open(path, "wb").write(out)


def read_glb_json(path):
    b = open(path, "rb").read()
    jl = struct.unpack("<I", b[12:16])[0]
    return json.loads(b[20 : 20 + jl])
