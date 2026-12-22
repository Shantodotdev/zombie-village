"""
The possessed woman, stage 6b: her nightgown, once white: worn thin, soaked, stained and torn (plain numpy).
  python3 tools/possessed/paint_gown.py <work> <out dir>
"""
import os, sys
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, os.path.join(HERE, "..", "villagers"))
from noise3 import fbm, vn, worley, ss, mix, slopes, encode

WORK, OUT = sys.argv[1], sys.argv[2]; z = np.load(f"{WORK}/cloth_maps.npz"); RES = z["pos"].shape[0]; on = (np.abs(z["pos"]).max(2) > 1e-6).ravel()
f32 = lambda k: z[k].astype(np.float32).reshape(RES * RES, -1)[on]
P = f32("pos"); N = f32("nrm"); edge = f32("border")[:, 0]; ao = np.minimum(f32("ao_spider")[:, 0], 1) * .5 + f32("ao_bridge")[:, 0] * .5; X, Y, Z = P.T; ax = np.abs(X); n = len(P)
F = lambda f, s=0, o=4: fbm(P, f, s, o); c3 = lambda *a: np.array(a, np.float32); C = np.zeros((n, 3), np.float32); R = np.full(n, .86, np.float32); vv, uu = np.nonzero(on.reshape(RES, RES)); u, v = uu.astype(np.float32), vv.astype(np.float32)


def lay(col, k):
    global C
    C = mix(C, c3(*col) if np.ndim(col) == 1 else col, np.clip(k, 0, 1))


front = ss(-.02, -.06, Y); g = F(26, 5)
C[:] = c3(182, 176, 160); lay((150, 146, 134), ss(.4, .65, F(11, 1))); lay((168, 146, 104), ss(.52, .64, F(14, 2)) * .6)                        # yellowed
tide = np.abs(F(9, 3, 3) - .52); lay((112, 88, 58), ss(.020, .003, tide) * .55 + ss(.50, .56, F(9, 3, 3)) * .30)                               # edges of old wet stains
lay((92, 82, 66), ss(.45, .70, F(30, 6, 5)) * .55); lay((70, 60, 46), ss(.98, .46, Z + (g - .5) * .45) * .72); lay((40, 33, 26), ss(.66, .46, Z + (g - .5) * .30) * .80)                       # earth, more towards the hem
lay((74, 78, 62), ss(.56, .66, F(17, 8)) * .45)                                                                                        # mould
# blood: from the mouth down the front, hands wiped on the skirt, an old wound at the side
d = np.hypot((X - .01) / .085, (Z - 1.21) / .105) + (F(34, 11, 4) - .5) * 1.1; run = ss(.54, .60, fbm(P * c3(1, 1, .10), 95, 12, 3)) * ss(1.24, 1.10, Z) * ss(.86, 1.02, Z) * ss(.10, .05, ax); bl = np.clip(ss(1.05, .75, d) + run * .9, 0, 1) * front
w = np.hypot((X + .10) / .07, (Z - 1.02) / .09) + (F(40, 13, 4) - .5) * .9; bl = np.maximum(bl, ss(1.0, .7, w)); sp = worley(P, 46., 14); bl = np.maximum(bl, ss(.20, .12, sp[0]) * (sp[2] > .74)); hand = ss(.55, .63, fbm(P * c3(1, 1, .35), 60, 15, 3)) * ss(.62, .72, Z) * ss(.90, .80, Z) * front; bl = np.maximum(bl, hand * .8)
lay(mix(np.broadcast_to(c3(70, 18, 14), (n, 3)), c3(28, 11, 10), ss(.35, .65, F(38, 16, 4))), bl * .93); lay((86, 44, 30), np.clip(ss(1.25, 1.02, d) * front, 0, 1) * (1 - bl) * .5); R -= bl * .30
wet = ss(.48, .62, F(8, 17)); C *= (1 - .22 * wet)[:, None]; R -= wet * .22
wu, wv = np.sin(u * np.pi / 2.0), np.sin(v * np.pi / 2.0); weave = wu * wv; slub = vn(np.stack([u * .004, v * .11, u * 0], 1), 1, 21) + vn(np.stack([u * .11, v * .004, u * 0], 1), 1, 22); C *= (.90 + .06 * weave + .10 * (slub - 1) + .10 * F(260, 23, 2))[:, None]; C *= (.42 + .58 * np.clip(ao * 1.2, 0, 1))[:, None]
crease = ss(.030, .0, np.abs(fbm(P, 30, 24, 3) - .5)) * .5 + ss(.03, .0, np.abs(fbm(P, 64, 25, 3) - .5)) * .3; C *= (1 - .16 * crease)[:, None]
# holes and frayed edges. Nothing opens over chest and hips.
safe = np.maximum(ss(1.115, 1.13, Z) * ss(1.262, 1.25, Z) * ss(.030, -.01, Y), ss(.76, .78, Z) * ss(.985, .965, Z)); thr = np.abs(vn(np.stack([u * .16, v * .16, u * 0], 1), 1, 31) - .5) * 2
fray = edge - .0025 - .009 * F(150, 32, 3) * (.5 + .7 * thr); a = ss(0, .0016, fray); lay((60, 50, 40), ss(.012, .002, fray) * .65)
h = F(22, 33, 5) - .05 * ss(.60, .48, Z) + .025 * (Y > 0) - .5 * safe; hole = ss(.655, .648, h + (thr - .5) * .012); thin = ss(.60, .655, h); lay((66, 54, 44), thin * .55); slit = np.abs(((np.arctan2(X, -(Y + .03)) * 5 + .5 * np.sin(Z * 23)) % 1) - .5); sl = ss(.030, .022, slit + .05 * ss(.40, .52, fbm(P * c3(1, 1, .3), 30, 35, 2))) * (Z < .74); a = a * hole * (1 - sl)
a = np.maximum(a, (np.abs((v + 2 * np.sin(u * .1)) % 9 - 4) < .8) * ss(.655, .672, h) * 0 + ((u % 7 < 1.4) & (hole < .5) & (h < .685)))                      # threads left across the holes
H = (weave * .00006 + (slub - 1) * .00016 + crease * -.0012 + bl * .0001).astype(np.float32); C *= (1 - .25 * ss(.6, .2, a))[:, None]


def full(x, fill=0):
    o = np.full((RES * RES,) + x.shape[1:], fill, np.float32); o[on] = x; return o.reshape((RES, RES) + x.shape[1:])


mask = on.reshape(RES, RES); D = np.where(mask[..., None], full(C), np.median(C, 0)); al = full(np.clip(a, 0, 1)) * 255; im = np.dstack([np.clip(D, 0, 255), al])[::-1].astype(np.uint8); Image.fromarray(im).save(f"{OUT}/possessed_cloth_diff.webp", quality=82, exact=True, method=5)
gu, gv = slopes(H, full(P), on, RES)
for k in ("spider", "bridge"):
    b = z["normal_" + k].astype(np.float32); ok = np.abs(b).max(2) > .1; b = b * 2 - 1; b[~ok] = (0, 0, 1); nor = encode(gu, gv, b); nor[~mask] = (128, 128, 255); Image.fromarray(np.clip(nor[::-1], 0, 255).astype(np.uint8)).save(f"{OUT}/possessed_cloth_{k}_nor.jpg", quality=86)
arm = np.stack([full(.35 + .65 * np.clip(ao, 0, 1), 1), full(np.clip(R, .2, 1), .85), np.zeros((RES, RES))], -1) * 255; Image.fromarray(arm[::-1].astype(np.uint8)).resize((RES // 2,) * 2).save(f"{OUT}/possessed_cloth_arm.jpg", quality=84); print("gown painted", RES, "cut away", round(float((a < .5).mean()), 3))
