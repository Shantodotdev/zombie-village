"""
Hand props for the villagers: axe, hoe and bucket in one GLB.

  blender -b --factory-startup --python tools/villagers/tools_glb.py -- <out.glb> <tmpdir>

glTF space of every node: origin = centre of the grip, +Y = along the handle on the thumb side of the hand,
-X = the way the blade cuts / the bucket hangs, +Z = out of the palm. (Modelled directly in those axes, exported as is.)
"""
import bpy, sys, os, math
import numpy as np
from mathutils import Vector

OUT, TMP = sys.argv[sys.argv.index("--") + 1:][:2]
for o in list(bpy.data.objects): bpy.data.objects.remove(o)
rng = np.random.default_rng(4)


def noise2(h, w, fy, fx, seed):
    r = np.random.default_rng(seed).random((fy + 1, fx + 1)); r[:, -1] = r[:, 0]; r[-1] = r[0]; y = np.linspace(0, fy, h, endpoint=False); x = np.linspace(0, fx, w, endpoint=False); i, j = y.astype(int), x.astype(int); u, v = (y - i)[:, None], (x - j)[None]; u, v = u * u * (3 - 2 * u), v * v * (3 - 2 * v)
    return r[i][:, j] * (1 - u) * (1 - v) + r[i + 1][:, j] * u * (1 - v) + r[i][:, j + 1] * (1 - u) * v + r[i + 1][:, j + 1] * u * v


def image(name, rgb, data=False):
    h, w, _ = rgb.shape; im = bpy.data.images.new(name, w, h, is_data=data); a = np.ones((h, w, 4), np.float32); a[..., :3] = np.clip(rgb, 0, 1); im.pixels.foreach_set(a.ravel()); im.filepath_raw = os.path.join(TMP, name + ".jpg"); im.file_format = "JPEG"; im.save(quality=88); im = bpy.data.images.load(im.filepath_raw); im.colorspace_settings.name = "Non-Color" if data else "sRGB"; return im


def normal(h, k):
    gx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * k; gy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * k; n = np.stack([-gx, -gy, np.ones_like(h)], -1); return n / np.linalg.norm(n, axis=2, keepdims=True) * 0.5 + 0.5


H, W = 512, 256
grain = 0.5 * noise2(H, W, 5, 64, 1) + 0.3 * noise2(H, W, 11, 120, 2) + 0.2 * noise2(H, W, 3, 16, 3); wear = noise2(H, W, 6, 4, 4); wood = np.array([0.43, 0.345, 0.245]) * (0.55 + 0.75 * grain)[..., None] * (0.82 + 0.30 * wear)[..., None]
iron = 0.5 * noise2(H, W, 40, 24, 5) + 0.3 * noise2(H, W, 120, 60, 6) + 0.2 * noise2(H, W, 8, 5, 7); rust = np.clip((iron - 0.52) * 5, 0, 1)[..., None]; met = np.array([0.42, 0.41, 0.40]) * (0.7 + 0.6 * iron)[..., None] * (1 - rust * 0.6) + np.array([0.26, 0.16, 0.10]) * rust * 0.6


def material(name, col, nor, rough, metal):
    m = bpy.data.materials.new(name); m.use_nodes = True; nt = m.node_tree; b = nt.nodes["Principled BSDF"]; b.inputs["Roughness"].default_value = rough; b.inputs["Metallic"].default_value = metal; t = nt.nodes.new("ShaderNodeTexImage"); t.image = col; nt.links.new(t.outputs[0], b.inputs["Base Color"]); t = nt.nodes.new("ShaderNodeTexImage"); t.image = nor; n = nt.nodes.new("ShaderNodeNormalMap"); nt.links.new(t.outputs[0], n.inputs["Color"]); nt.links.new(n.outputs[0], b.inputs["Normal"]); return m


WOOD = material("wood", image("wood_c", wood), image("wood_n", normal(grain, 1.6), True), 0.72, 0.0)
IRON = material("iron", image("iron_c", met), image("iron_n", normal(iron, 1.2), True), 0.46, 0.75)


class Mesh:
    def __init__(self): self.V, self.F, self.UV, self.M, self.S = [], [], [], [], []

    def loft(self, rings, mat, scale=(1.0, 1.0), caps=True, smooth=True, uv0=(0, 0)):
        R = np.array(rings, float); m, n = R.shape[:2]; o = len(self.V); self.V += [tuple(p) for p in R.reshape(-1, 3)]; per = np.linalg.norm(np.diff(np.concatenate([R, R[:, :1]], 1), axis=1), axis=2).sum(1).max(); vs = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(R.mean(1), axis=0), axis=1) + 1e-4)])
        for j in range(m - 1):
            for i in range(n):
                k = (i + 1) % n; self.F.append((o + j * n + i, o + j * n + k, o + (j + 1) * n + k, o + (j + 1) * n + i)); self.UV += [(uv0[0] + a / n * per * scale[0], uv0[1] + b * scale[1]) for a, b in ((i, vs[j]), (i + 1, vs[j]), (i + 1, vs[j + 1]), (i, vs[j + 1]))]; self.M.append(mat); self.S.append(smooth)
        if caps:
            for j, rev in ((0, True), (m - 1, False)):
                f = [o + j * n + i for i in range(n)]; f = f[::-1] if rev else f; self.F.append(tuple(f)); c = R[j].mean(0); q = R[j] - c; ax = np.argsort(-np.ptp(q, axis=0))[:2]; self.UV += [(uv0[0] + (self.V[i][ax[0]] - c[ax[0]]) * scale[0] + 0.5, uv0[1] + (self.V[i][ax[1]] - c[ax[1]]) * scale[0] + 0.5) for i in f]; self.M.append(mat); self.S.append(False)

    def build(self, name):
        me = bpy.data.meshes.new(name); me.from_pydata(self.V, [], self.F); me.uv_layers.new(name="UVMap").data.foreach_set("uv", np.array(self.UV, np.float32).ravel()); me.materials.append(WOOD); me.materials.append(IRON)
        for p, m, s in zip(me.polygons, self.M, self.S): p.material_index = m; p.use_smooth = s
        me.validate(); ob = bpy.data.objects.new(name, me); bpy.context.collection.objects.link(ob); print(name, sum(len(p.vertices) - 2 for p in me.polygons), "tris"); return ob


def handle(M, y0, y1, prof, bow, n=10, m=16):
    """Oval shaft along +Y; prof(k) -> (half depth x, half width z)."""
    rings = []
    for j in range(m):
        k = j / (m - 1); y = y0 + (y1 - y0) * k; a, b = prof(k); rings.append([(bow(k) + a * math.cos(t), y, -b * math.sin(t)) for t in np.linspace(0, 2 * math.pi, n, endpoint=False)])
    M.loft(rings, 0, (3.2, 1.5))


axe = Mesh(); L0, L1 = -0.33, 0.50
handle(axe, L0, L1, lambda k: (0.0165 + 0.004 * math.exp(-(k / 0.06) ** 2) + 0.003 * k, 0.0125 + 0.002 * k), lambda k: 0.012 * math.sin(k * math.pi * 1.6) * (1 - k) - 0.0005)
hy = 0.455; rings = []                                                        # head: poll -> eye -> flared bit, along -X
for x, up, dn, th in ((0.048, 0.034, 0.034, 0.0145), (0.040, 0.037, 0.037, 0.0175), (0.018, 0.036, 0.036, 0.0215), (-0.018, 0.034, 0.034, 0.0205), (-0.040, 0.034, 0.037, 0.0125), (-0.075, 0.039, 0.053, 0.0075), (-0.105, 0.048, 0.076, 0.0040), (-0.122, 0.053, 0.088, 0.0004)):
    c = 0.010 * ((x + 0.122) < 0.001); rings.append([(x - c * 0, hy + up, -th), (x - (0.004 if x < -0.1 else 0), hy + up * 0.35, -th), (x - (0.004 if x < -0.1 else 0), hy - dn * 0.35, -th), (x, hy - dn, -th), (x, hy - dn, th), (x - (0.004 if x < -0.1 else 0), hy - dn * 0.35, th), (x - (0.004 if x < -0.1 else 0), hy + up * 0.35, th), (x, hy + up, th)])
axe.loft(rings, 1, (3.0, 4.0), smooth=False); axe.build("axe")

hoe = Mesh(); handle(hoe, -0.62, 0.95, lambda k: (0.0150 + 0.0015 * math.sin(k * 9), 0.0150), lambda k: 0.004 * math.sin(k * 5), m=22)
hoe.loft([[((0.0235 - 0.002 * j) * math.cos(t), 0.925 + 0.030 * j, -(0.0235 - 0.002 * j) * math.sin(t)) for t in np.linspace(0, 2 * math.pi, 10, endpoint=False)] for j in range(3)], 1, (3, 3))
neck = [(0.0, 0.975, 0.011), (-0.018, 0.992, 0.010), (-0.040, 0.992, 0.0095)]; hoe.loft([[(x + 0.0 * i, y + w * math.sin(t), w * math.cos(t)) for i, t in enumerate(np.linspace(0, 2 * math.pi, 8, endpoint=False))] for x, y, w in neck], 1, (3, 3))
rings = []
for x, w, th, y in ((-0.032, 0.040, 0.0045, 0.992), (-0.045, 0.070, 0.0035, 0.991), (-0.100, 0.082, 0.0028, 0.982), (-0.155, 0.088, 0.0018, 0.966), (-0.172, 0.088, 0.0005, 0.960)): rings.append([(x, y + th, -w), (x, y + th, w), (x, y - th, w), (x, y - th, -w)])
hoe.loft(rings, 1, (3, 3), smooth=False); hoe.build("hoe")

b = Mesh(); top, bot, r0, r1, N = -0.165, -0.435, 0.142, 0.116, 16                # staved bucket hanging towards -X
for i in range(N):
    a0, a1 = 2 * math.pi * (i + 0.02) / N, 2 * math.pi * (i + 0.98) / N; jit = rng.normal(0, 0.0012); rr = []
    for x, r in ((bot - 0.006, r1), (top + rng.normal(0, 0.0025), r0)): rr.append([(x, (r + jit) * math.cos(a0), (r + jit) * math.sin(a0)), (x, (r + jit) * math.cos(a1), (r + jit) * math.sin(a1)), (x, (r - 0.014) * math.cos(a1), (r - 0.014) * math.sin(a1)), (x, (r - 0.014) * math.cos(a0), (r - 0.014) * math.sin(a0))])
    b.loft(rr, 0, (2.2, 1.6), smooth=False, uv0=(i * 0.37, i * 0.23))
b.loft([[(x, (r1 - 0.006) * math.cos(t), (r1 - 0.006) * math.sin(t)) for t in np.linspace(0, 2 * math.pi, 16, endpoint=False)] for x in (bot + 0.004, bot + 0.016)], 0, (1.5, 1.5), smooth=False)
for k in (0.16, 0.80):
    x = bot + (top - bot) * k; r = r1 + (r0 - r1) * k + 0.0022; b.loft([[(x + dx, (r + q) * math.cos(t), (r + q) * math.sin(t)) for t in np.linspace(0, 2 * math.pi, 28, endpoint=False)] for dx, q in ((-0.013, -0.004), (-0.013, 0.0012), (0.013, 0.0032), (0.013, -0.004))], 1, (2, 2), caps=False)
rings = []                                                                    # bail: iron arc with a turned wooden grip
for j in range(19):
    t = math.pi * j / 18; c = Vector((top - 0.022 + (0.022 - top) * math.sin(t) ** 0.85, (r0 + 0.006) * math.cos(t), 0)); d = Vector((math.cos(t) * -top, -(r0 + 0.006) * math.sin(t), 0)).normalized(); s = Vector((0, 0, 1)); u = d.cross(s); rings.append([tuple(c + (u * math.cos(q) + s * math.sin(q)) * 0.0038) for q in np.linspace(0, 2 * math.pi, 6, endpoint=False)])
b.loft(rings, 1, (3, 3)); b.loft([[(q * math.cos(t), y, -q * math.sin(t)) for t in np.linspace(0, 2 * math.pi, 10, endpoint=False)] for y, q in ((-0.052, 0.009), (-0.048, 0.0125), (0.0, 0.0145), (0.048, 0.0125), (0.052, 0.009))], 0, (3, 3))
for s in (1, -1): b.loft([[(x, s * (r0 + 0.001 + q), z) for x, z in ((top - 0.055, -0.014), (top - 0.055, 0.014), (top + 0.004, 0.014), (top + 0.004, -0.014))] for q in (0.0, 0.005)][:: s], 1, (3, 3), smooth=False)
b.build("bucket")
import bmesh
for o in bpy.data.objects:                                                    # consistent outward normals, one shell at a time
    bm = bmesh.new(); bm.from_mesh(o.data); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.to_mesh(o.data); bm.free()
bpy.ops.object.select_all(action="SELECT")
bpy.ops.export_scene.gltf(filepath=OUT, export_format="GLB", use_selection=True, export_yup=False, export_animations=False, export_image_format="JPEG", export_jpeg_quality=86)
print("TOOLS", os.path.getsize(OUT) // 1024, "KB")
