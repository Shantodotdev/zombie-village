"""
The possessed woman, stage 5: hips and shoulders that hold together. Prone, with her knees up, she has her thighs turned back
to front; bent over backwards, her upper arms. A turn like that between two bones wrings the skin at the joint to a stalk. Two
more bones at each of these joints (ROOTS in common.py) let it run along the whole limb instead, as in a forearm. What is
still missing, girth above all, goes into a shape key for each of her two poses ("spider", "bridge"): the one that comes
nearest to a body whose joints keep their girth, over all the moments of all the clips of that pose. Changes <work>/low.blend.

  blender -b --python tools/possessed/joints.py -- <work>
"""
import os, sys; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *

WORK = args()[0]; bpy.ops.wm.open_mainfile(filepath=f"{WORK}/low.blend"); skin, rig = bpy.data.objects["skin"], bpy.data.objects["Armature"]
H = {b.name: np.array(b.head_local) for b in rig.data.bones}; T = {b.name: np.array(b.tail_local) for b in rig.data.bones}
MATS, ALL = poses(f"{WORK}/poses.json", H); BONES = ALL[:-len(ROOTS)]; B0 = len(BONES); ix = ALL.index
if skin.data.shape_keys: skin.shape_key_clear()
me = skin.data; P = co(me); n = len(P); E = edges(me); body = get_attr(me, "kind") < .5; W = weights(skin, BONES).astype(np.float64); W /= W.sum(1, keepdims=True)
select_only(rig); bpy.ops.object.mode_set(mode="EDIT")
for name, b, _ in ROOTS:
    if name in rig.data.edit_bones: continue
    e, o = rig.data.edit_bones.new(name), rig.data.edit_bones[b]; e.head, e.tail, e.roll, e.parent, e.use_connect = o.head, o.head + (o.tail - o.head) * .3, o.roll, o.parent, False
bpy.ops.object.mode_set(mode="OBJECT")


def near(b, r):
    return np.exp(-(np.linalg.norm(P - H[b], axis=1) / r) ** 2.5)


def place(b):
    d = H[NEXT[b[:-2]] + b[-2:]] - H[b]; return np.clip((P - H[b]) @ d / (d @ d), 0, 1)


# ---------------------------------------------------------------- the pull of the bones: spread wide, and the turn along the limb
wide = np.zeros(n)
for b in LIMBS: wide = np.maximum(wide, near(b, .145 if b[0] == "t" else .088))
wide = np.clip(wide * 1.5, 0, 1) * body; Q = W.copy()
for _ in range(6): S_ = smooth(E, n, Q, 22, .6); Q = Q + (S_ - Q) * wide[:, None]
Q[Q < .004] = 0; Q /= Q.sum(1, keepdims=True); W = np.concatenate([Q, np.zeros((n, len(ROOTS)))], 1)
for i, (name, b, f) in enumerate(ROOTS):
    s = ss(.02, .94, place(b)) * 2; W[:, B0 + i] = Q[:, ix(b)] * (np.clip(1 - s, 0, 1) if f == 0 else 1 - np.abs(s - 1))
    if f: W[:, ix(b)] = Q[:, ix(b)] * np.clip(s - 1, 0, 1)
order = np.argsort(-W, 1); np.put_along_axis(W, order[:, 4:], 0, 1); W[W < .012] = 0; W /= W.sum(1, keepdims=True); set_weights(skin, ALL, W); W = weights(skin, ALL).astype(np.float64); W /= W.sum(1, keepdims=True)


# ---------------------------------------------------------------- how it should look: dual quaternions, evened out at the joints, with the forms put back
def mul(a, b):
    w, x, y, z = np.moveaxis(a, -1, 0); W_, X, Y, Z = np.moveaxis(b, -1, 0); return np.stack([w * W_ - x * X - y * Y - z * Z, w * X + x * W_ + y * Z - z * Y, w * Y - x * Z + y * W_ + z * X, w * Z + x * Y - y * X + z * W_], -1)


def turn(q, v):
    u = q[:, 1:]; t = 2 * np.cross(u, v); return v + q[:, :1] * t + np.cross(u, t)


lead = W.argmax(1)


def ideal(M, base):
    q = np.array([quat(m[:3, :3]) for m in M]); d = .5 * mul(np.concatenate([np.zeros((len(M), 1)), M[:, :3, 3]], 1), q); sg = np.sign(q @ q.T); sg[sg == 0] = 1
    w = W * sg[lead]; r = w @ q; e = w @ d; ln = np.linalg.norm(r, axis=1, keepdims=True); r /= ln; e /= ln; return turn(r, base) + 2 * mul(e, r * [1, -1, -1, -1])[:, 1:], r


flat = np.where(body[:, None], smooth(E, n, P, 14, .5), P); detail = P - flat
pairs = 1 - (W ** 2).sum(1); bend = np.clip(smooth(E, n, np.clip(pairs * 2.4, 0, 1) * body, 6, .6) * 1.35, 0, 1) * ss(1.45, 1.40, P[:, 2])                 # joints, but not the face
hand = W[:, [i for i, b in enumerate(ALL) if ("_0" in b and not b.startswith(("spine", "neck"))) or b.startswith("hand")]].sum(1); bend *= 1 - ss(.05, .4, hand)
skin.shape_key_add(name="Basis"); hip = np.maximum(near("thigh_l", .12), near("thigh_r", .12)) > .4; sh = np.maximum(near("upperarm_l", .08), near("upperarm_r", .08)) > .4
for kind in ("spider", "bridge"):
    A2 = np.zeros((n, 3, 3)); B2 = np.zeros((n, 3)); shown = {}
    for name, M in MATS.items():
        if not name.startswith(kind): continue
        c = 2.0 if "Idle" in name else .7 if "Attack" in name else 1.0; g, r = ideal(M, flat); g = np.where(body[:, None], g + bend[:, None] * (smooth(E, n, g, 4, .5) - g), g) + turn(r, detail)
        A = blend(W, M); L = A[:, :3, :3]; A2 += c * np.einsum("vji,vjk->vik", L, L); B2 += c * np.einsum("vji,vj->vi", L, g - A[:, :3, 3]); shown[name] = g
    lam = .25; X = np.linalg.solve(A2 + lam * np.eye(3), (B2 + lam * P)[..., None])[..., 0]; X = P + (X - P) * (bend * body)[:, None]
    k = skin.shape_key_add(name=kind); k.data.foreach_set("co", X.astype(np.float32).ravel()); k.value = 0; off = lambda Y, m, s: np.mean(np.linalg.norm(pose(Y, W, MATS[m]) - shown[m], axis=1)[s & body]) * 1000
    print(kind, "key moves at most", np.linalg.norm(X - P, axis=1).max().round(3), "| off the ideal, mm:", *(f"{m}: hips {off(X, m, hip):.0f} (without {off(P, m, hip):.0f}), shoulders {off(X, m, sh):.0f} (without {off(P, m, sh):.0f});" for m in list(shown)[::4]))
bpy.ops.wm.save_as_mainfile(filepath=f"{WORK}/low.blend"); print("DONE")
