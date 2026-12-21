"""blender -b --factory-startup --python model_weapons.py  -> public/assets/models/bow.glb, arrow.glb (modelled from scratch)."""
import sys, os, math, json
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *
from foliage import make_material
from exporter import export_glb
import texgen

# glTF frame (x right, y up, z toward archer) -> Blender frame
def g2b(p):
    return (p[0], -p[2], p[1])


def smooth(a, pts):
    """piecewise-linear interpolation helper over (a, value) knots, smoothed."""
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    return float(np.interp(a, xs, ys))


def make_obj(name, verts_g, faces, uvs=None, mat=None, smooth_shade=True):
    me = bpy.data.meshes.new(name)
    me.from_pydata([g2b(v) for v in verts_g], [], faces)
    if uvs is not None:
        uvl = me.uv_layers.new(name="UVMap")
        arr = np.zeros((len(me.loops), 2), np.float32)
        for pi, poly in enumerate(me.polygons):
            for li, l in enumerate(poly.loop_indices):
                arr[l] = uvs[faces[pi][li]]
        uvl.data.foreach_set("uv", arr.ravel())
    me.update()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    if mat:
        ob.data.materials.append(mat)
    if smooth_shade:
        for p in me.polygons:
            p.use_smooth = True
    return ob


def sweep(centre, ax_a, ax_b, wa, wb, N=10, uv_scale=(1.0, 1.0), cap_start=True, cap_end=True, round_=True):
    """Ring sweep. centre: (M,3) glTF coords. ax_a/ax_b: (M,3) unit axes of the section. wa/wb: (M,) half sizes."""
    M = len(centre)
    verts = []
    uvs = []
    s = np.zeros(M)
    for i in range(1, M):
        s[i] = s[i - 1] + np.linalg.norm(centre[i] - centre[i - 1])
    L = s[-1] if s[-1] > 0 else 1
    for i in range(M):
        for j in range(N):
            th = 2 * math.pi * j / N
            if round_:
                ca, sb = math.cos(th), math.sin(th)
            else:
                ca, sb = math.cos(th), math.sin(th)
            p = centre[i] + ax_a[i] * ca * wa[i] + ax_b[i] * sb * wb[i]
            verts.append(tuple(p))
            uvs.append((s[i] / L * uv_scale[0], j / N * uv_scale[1]))
        # seam duplicate
    faces = []
    for i in range(M - 1):
        for j in range(N):
            a = i * N + j
            b = i * N + (j + 1) % N
            c = (i + 1) * N + (j + 1) % N
            d = (i + 1) * N + j
            faces.append((a, b, c, d))
    if cap_start:
        faces.append(tuple(range(N - 1, -1, -1)))
    if cap_end:
        faces.append(tuple((M - 1) * N + j for j in range(N)))
    # cap uvs fine (reuse ring uvs)
    return verts, faces, uvs


def build_bow():
    # textures
    wood = texgen.wood("bow_wood", 512, base=((0.64, 0.45, 0.24), (0.42, 0.26, 0.12)), seed=4, rough=0.5,
                       laminate=[(0.0, 0.14, (0.55, 0.42, 0.32)), (0.14, 0.50, (1, 1, 1)), (0.50, 0.58, (0.5, 0.38, 0.3)), (0.58, 0.86, (1, 1, 1)), (0.86, 1.0, (0.55, 0.42, 0.32))])
    m_wood = make_material("bow_wood", wood)
    leather = make_material("bow_leather", {}, metal=0)
    leather.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.11, 0.065, 0.04, 1)
    leather.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.72
    horn = make_material("bow_horn", {}, metal=0)
    horn.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.045, 0.035, 0.03, 1)
    horn.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.35
    cord = make_material("bow_string", {}, metal=0)
    cord.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.62, 0.55, 0.42, 1)
    cord.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.9

    HALF = 0.72
    M = 120
    ys = np.linspace(-HALF, HALF, M)
    a = np.abs(ys) / HALF
    zc = np.zeros(M)
    for i, ai in enumerate(a):
        u = max(0.0, (ai - 0.12) / 0.88)
        w = max(0.0, (ai - 0.80) / 0.20)
        zc[i] = 0.235 * u ** 2 - 0.075 * w ** 3
    centre = np.stack([np.zeros(M), ys, zc], 1)
    T = np.gradient(centre, axis=0)
    T /= np.linalg.norm(T, axis=1)[:, None]
    ax_x = np.tile([1.0, 0, 0], (M, 1))
    ax_n = np.cross(ax_x, T)
    ax_n /= np.linalg.norm(ax_n, axis=1)[:, None]
    wprof = [(0.0, 0.016), (0.12, 0.016), (0.3, 0.0155), (0.7, 0.012), (1.0, 0.0065)]
    tprof = [(0.0, 0.019), (0.12, 0.018), (0.25, 0.0105), (0.7, 0.0085), (1.0, 0.0055)]
    wa = np.array([smooth(ai, wprof) for ai in a])
    wb = np.array([smooth(ai, tprof) for ai in a])
    v, f, uv = sweep(centre, ax_x, ax_n, wa, wb, N=10, uv_scale=(1.0, 1.0))
    limbs = make_obj("bow_limbs", v, f, uv, m_wood)
    # grip wrap (leather): slightly thicker bulged cylinder between y=-0.085..0.085 around the riser
    Mg = 14
    yg = np.linspace(-0.085, 0.085, Mg)
    cg = np.stack([np.zeros(Mg), yg, np.zeros(Mg)], 1)
    ax_z = np.tile([0.0, 0, 1], (Mg, 1))
    ax_xg = np.tile([1.0, 0, 0], (Mg, 1))
    bulge = 1 + 0.12 * np.cos(yg / 0.085 * math.pi / 2 * 1.2)
    v, f, uv = sweep(cg, ax_xg, ax_z, 0.0205 * bulge, 0.0225 * bulge, N=12, uv_scale=(1, 1))
    grip = make_obj("bow_grip", v, f, uv, leather)
    # arrow shelf (wood) left of the grip, just above its top
    sh = []
    cx, cy, cz = -0.024, 0.086, 0.0
    for dx in (-0.008, 0.008):
        for dy in (-0.006, 0.006):
            for dz in (-0.02, 0.02):
                sh.append((cx + dx, cy + dy, cz + dz))
    shf = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
    shelf = make_obj("bow_shelf", sh, shf, [(0, 0)] * 8, m_wood, smooth_shade=False)
    # string nock horns at tips (cylinders along the tangent)
    parts = [limbs, grip, shelf]
    for sgn in (1, -1):
        i = M - 1 if sgn > 0 else 0
        tip = centre[i]
        tdir = T[i] * sgn
        cc = np.array([tip + tdir * (-0.006 + k * 0.0) for k in (0,)])
        p0 = tip - tdir * 0.012
        p1 = tip + tdir * 0.012
        cen = np.stack([p0, (p0 + p1) / 2, p1])
        axa = np.tile([1.0, 0, 0], (3, 1))
        axb = np.cross(axa, np.tile(tdir, (3, 1)))
        axb /= np.linalg.norm(axb, axis=1)[:, None]
        v, f, uv = sweep(cen, axa, axb, np.array([0.0075, 0.0085, 0.006]), np.array([0.0075, 0.0085, 0.006]), N=8)
        parts.append(make_obj(f"bow_nock_{'top' if sgn > 0 else 'bot'}", v, f, uv, horn))
    # string: tube tip->tip at the nock positions, 16 segments
    ztip = centre[-1][2] + 0.0
    Ms = 17
    ys_ = np.linspace(HALF, -HALF, Ms)
    cs = np.stack([np.zeros(Ms), ys_, np.full(Ms, ztip + 0.004)], 1)
    axa = np.tile([1.0, 0, 0], (Ms, 1))
    axb = np.tile([0.0, 0, 1], (Ms, 1))
    v, f, uv = sweep(cs, axa, axb, np.full(Ms, 0.0013), np.full(Ms, 0.0013), N=6, cap_start=True, cap_end=True)
    string = make_obj("string", v, f, uv, cord)
    body = join(parts)
    body.name = "bow"
    return body, string, dict(height=2 * HALF + 0.03, ztip=float(ztip), halfspan=HALF)


def build_arrow():
    shaftm = make_material("arrow_shaft", texgen.wood("arrow_shaft", 256, base=((0.80, 0.66, 0.44), (0.62, 0.48, 0.30)), seed=9, rough=0.5))
    steel = make_material("arrow_steel", {}, metal=1.0)
    steel.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.42, 0.43, 0.45, 1)
    steel.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.32
    horn = make_material("arrow_nock", {}, metal=0)
    horn.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.08, 0.06, 0.05, 1)
    horn.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.4
    fe_a = make_material("arrow_feather", texgen.feather("feather_light", tone=((0.93, 0.91, 0.85), (0.6, 0.58, 0.54))), alpha=True)
    fe_b = make_material("arrow_feather_cock", texgen.feather("feather_dark", tone=((0.42, 0.06, 0.05), (0.25, 0.03, 0.03)), seed=5), alpha=True)
    parts = []
    # shaft: from z=-0.01 (nock end) to -0.715, radius 4.3 mm, very slightly tapered
    Ms = 8
    zs = np.linspace(-0.012, -0.715, Ms)
    cs = np.stack([np.zeros(Ms), np.zeros(Ms), zs], 1)
    axa = np.tile([1.0, 0, 0], (Ms, 1))
    axb = np.tile([0.0, 1, 0], (Ms, 1))
    r = np.linspace(0.0046, 0.0042, Ms)
    v, f, uv = sweep(cs, axa, axb, r, r, N=8, uv_scale=(1, 1), cap_start=False, cap_end=False)
    parts.append(make_obj("arrow_shaft", v, f, uv, shaftm))
    # nock: z 0 .. -0.014, horn
    cs = np.stack([np.zeros(4), np.zeros(4), np.array([0.0, -0.004, -0.010, -0.014])], 1)
    axa = np.tile([1.0, 0, 0], (4, 1))
    axb = np.tile([0.0, 1, 0], (4, 1))
    r = np.array([0.0052, 0.0058, 0.0058, 0.0047])
    v, f, uv = sweep(cs, axa, axb, r, r, N=8)
    parts.append(make_obj("arrow_nock", v, f, uv, horn))
    # ferrule + broadhead
    cs = np.stack([np.zeros(3), np.zeros(3), np.array([-0.708, -0.722, -0.735])], 1)
    axa = np.tile([1.0, 0, 0], (3, 1))
    axb = np.tile([0.0, 1, 0], (3, 1))
    r = np.array([0.0052, 0.0052, 0.0030])
    v, f, uv = sweep(cs, axa, axb, r, r, N=8)
    parts.append(make_obj("arrow_ferrule", v, f, uv, steel))
    zb = np.array([-0.730, -0.742, -0.756, -0.774, -0.792, -0.806])
    wb = np.array([0.0035, 0.0125, 0.0150, 0.0105, 0.0042, 0.0])
    tb = np.array([0.0012, 0.0014, 0.0014, 0.0012, 0.0008, 0.0003])
    for rot in (0, 1):
        cs = np.stack([np.zeros(6), np.zeros(6), zb], 1)
        if rot == 0:
            axa = np.tile([0.0, 1, 0], (6, 1))
            axb = np.tile([1.0, 0, 0], (6, 1))
        else:
            axa = np.tile([1.0, 0, 0], (6, 1))
            axb = np.tile([0.0, 1, 0], (6, 1))
        v, f, uv = sweep(cs, axa, axb, wb, tb, N=4, cap_start=False, cap_end=True)
        parts.append(make_obj(f"arrow_blade{rot}", v, f, uv, steel, smooth_shade=False))
    # fletching: 3 feathers
    for k, ang in enumerate((90, 210, 330)):
        n = 7
        z0, z1 = -0.040, -0.165
        zz = np.linspace(z0, z1, n)
        hh = np.array([0.0, 0.010, 0.0145, 0.0155, 0.0155, 0.0125, 0.006])
        verts = []
        uvs = []
        for i in range(n):
            twist = math.radians(ang + 10 * (zz[i] - z0) / (z1 - z0))
            dirv = (math.cos(twist), math.sin(twist), 0.0)
            base = (dirv[0] * 0.0042, dirv[1] * 0.0042, zz[i])
            top = (dirv[0] * (0.0042 + hh[i]), dirv[1] * (0.0042 + hh[i]), zz[i])
            verts += [base, top]
            uvs += [(i / (n - 1), 0.0), (i / (n - 1), 1.0)]
        faces = [(2 * i, 2 * i + 2, 2 * i + 3, 2 * i + 1) for i in range(n - 1)]
        parts.append(make_obj(f"arrow_feather{k}", verts, faces, uvs, fe_b if k == 0 else fe_a, smooth_shade=False))
    arrow = join(parts)
    arrow.name = "arrow"
    return arrow


def finish_export(objs, name, foliage=()):
    out = os.path.join(OUT, f"{name}.glb")
    sz = export_glb(objs, out, foliage_mats=foliage, cutoff=0.5)
    tris = total_tris(objs)
    mn, mx = bounds(objs)
    meta = dict(id=name, lod=0, tris=tris, height=round(mx.z - mn.z, 3), size=[round(mx.x - mn.x, 3), round(mx.y - mn.y, 3)], bytes=sz,
                radius=round(max(mx.x - mn.x, mx.y - mn.y) / 2, 3), extent_gltf=dict(x=[round(mn.x, 3), round(mx.x, 3)], y=[round(mn.z, 3), round(mx.z, 3)], z=[round(-mx.y, 3), round(-mn.y, 3)]))
    print("META", json.dumps(meta))
    json.dump(meta, open(os.path.join(ROOT, "tools", "assets", "work", f"meta_{name}.json"), "w"))


if __name__ == "__main__":
    reset()
    body, string, info = build_bow()
    for o in (body, string):
        o.select_set(False)
    print("BOW", info)
    finish_export([body, string], "bow", foliage=())
    reset()
    ar = build_arrow()
    finish_export([ar], "arrow", foliage=("feather",))
