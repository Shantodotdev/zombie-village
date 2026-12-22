"""
First-person arms, step 3: rest.npz from build_arms.py -> skin (2K) and cloth (1K) textures.

  python3 tools/weapons/paint_arms.py <workdir>

The skin is painted in 3D on the straight hand, so nothing shows at the UV seams. Noise helpers are
copied from tools/zombies/paint_humans.py."""
import sys, os, ctypes, subprocess
import numpy as np
from PIL import Image
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import wlib as wl

WORK = sys.argv[1]
RES = int(sys.argv[2]) if len(sys.argv) > 2 else 2048
OUT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "public", "assets", "models", "arms"))


def h3(i, s):
    x = (i[..., 0].astype(np.uint32) * np.uint32(374761393)) ^ (i[..., 1].astype(np.uint32) * np.uint32(668265263)) ^ (i[..., 2].astype(np.uint32) * np.uint32(2147483647)) ^ np.uint32((s * 1274126177) & 0xFFFFFFFF)
    x = (x ^ (x >> np.uint32(13))) * np.uint32(1274126177)
    x = (x ^ (x >> np.uint32(16))) * np.uint32(2246822519)
    return ((x ^ (x >> np.uint32(13))) & np.uint32(0xFFFFFF)).astype(np.float32) / 16777215.0


def vn(p, f, s=0):
    q = p * np.asarray(f, np.float32) + 100.0
    i = np.floor(q).astype(np.int32); t = (q - i).astype(np.float32); t = t * t * (3 - 2 * t)
    r = 0.0
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                w = (t[:, 0] if dx else 1 - t[:, 0]) * (t[:, 1] if dy else 1 - t[:, 1]) * (t[:, 2] if dz else 1 - t[:, 2])
                r = r + w * h3(i + np.array([dx, dy, dz], np.int32), s)
    return r


def fbm(p, f, s=0, o=4):
    v = 0; a = 0.5; n = 0; f = np.asarray(f, np.float32)
    for k in range(o):
        v = v + a * vn(p, f * 2.03 ** k, s + k * 17); n += a; a *= 0.5
    return v / n


def worley(p, f, s=0):
    q = p * f + 100.0; i = np.floor(q).astype(np.int32)
    d1 = np.full(len(p), 9.0, np.float32); d2 = d1.copy(); idc = np.zeros(len(p), np.float32)
    for dx in (-1, 0, 1):
        for dy in (-1, 0, 1):
            for dz in (-1, 0, 1):
                c = i + np.array([dx, dy, dz], np.int32)
                pt = c + np.stack([h3(c, s), h3(c, s + 1), h3(c, s + 2)], -1)
                d = np.linalg.norm(q - pt, axis=1).astype(np.float32)
                n = d < d1
                d2 = np.where(n, d1, np.minimum(d2, d)); idc = np.where(n, h3(c, s + 5), idc); d1 = np.where(n, d, d1)
    return d1, d2, idc


def ss(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)


def mix(a, b, t):
    t = np.asarray(t)[..., None] if np.ndim(t) else t
    return a * (1 - t) + np.asarray(b, np.float32) * t


def save(name, rgb, res=None, q=92):
    im = Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8))
    if res:
        im = im.resize((res, res), Image.LANCZOS)
    im.save(os.path.join(OUT, name + ".jpg"), quality=q, subsampling=0)


# ---------------------------------------------------------------- texel -> point on the hand
SRC = r"""
#include <math.h>
void raster(int nt,const int*T,const double*UV,const double*A,int na,int res,float*out,float*cov){
 for(int t=0;t<nt;t++){ const int*v=T+3*t; double x[3],y[3]; for(int k=0;k<3;k++){x[k]=UV[2*v[k]]*res-0.5;y[k]=UV[2*v[k]+1]*res-0.5;}
  double ar=(x[1]-x[0])*(y[2]-y[0])-(x[2]-x[0])*(y[1]-y[0]); if(fabs(ar)<1e-12)continue;
  int x0=floor(fmin(x[0],fmin(x[1],x[2])))-2,x1=ceil(fmax(x[0],fmax(x[1],x[2])))+2,y0=floor(fmin(y[0],fmin(y[1],y[2])))-2,y1=ceil(fmax(y[0],fmax(y[1],y[2])))+2;
  if(x0<0)x0=0;if(y0<0)y0=0;if(x1>=res)x1=res-1;if(y1>=res)y1=res-1; double e=2.0/sqrt(fabs(ar));
  for(int j=y0;j<=y1;j++)for(int i=x0;i<=x1;i++){ double a=((x[1]-i)*(y[2]-j)-(x[2]-i)*(y[1]-j))/ar,b=((x[2]-i)*(y[0]-j)-(x[0]-i)*(y[2]-j))/ar,c=1-a-b;
   double m=fmin(a,fmin(b,c)); if(m<-e)continue; float q=m>=0?2:1+m; int o=j*res+i; if(q<=cov[o])continue; cov[o]=q;
   for(int k=0;k<na;k++)out[o*na+k]=a*A[v[0]*na+k]+b*A[v[1]*na+k]+c*A[v[2]*na+k]; } } }
"""
cf, so = os.path.join(WORK, "ras.c"), os.path.join(WORK, "ras.so")
open(cf, "w").write(SRC); subprocess.check_call(["gcc", "-O2", "-shared", "-fPIC", cf, "-o", so, "-lm"])
R = np.load(os.path.join(WORK, "rest.npz"))
attr = np.ascontiguousarray(np.c_[R["p"], R["n"], R["nail"], R["member"].T], np.float64)
buf = np.zeros((RES * RES, attr.shape[1]), np.float32); cov = np.zeros(RES * RES, np.float32)
T = np.ascontiguousarray(R["tri"], np.int32); UV = np.ascontiguousarray(R["uv"], np.float64)
ptr = lambda a: a.ctypes.data_as(ctypes.c_void_p)
ctypes.CDLL(so).raster(len(T), ptr(T), ptr(UV), ptr(attr), attr.shape[1], RES, ptr(buf), ptr(cov))
mask = cov > 0
p = buf[mask, :3]; nn = buf[mask, 3:6]; nn /= np.linalg.norm(nn, axis=1, keepdims=True) + 1e-9
nail = np.clip(buf[mask, 6], 0, 1); mem = np.clip(buf[mask, 7:12], 0, 1); n = len(p)
J, E = R["joints"], R["elbow"]  # thumb, index, middle, ring, pinky
print("texels", n)

back = ss(-0.15, 0.55, nn[:, 0]); palm = ss(0.1, 0.65, -nn[:, 0]) * ss(0.05, -0.02, p[:, 2])
fore = ss(-0.005, 0.03, p[:, 2])
# along each finger: folds over the joints, creases inside them, finger tips
knuck = np.zeros(n); folds = np.zeros(n); crease = np.zeros(n); tipd = np.full(n, 9.0); cutic = np.zeros(n)
wob = (fbm(p, 230, 40, 2) - 0.5)
for f in range(5):
    m = mem[:, 4 if f == 0 else f - 1] > 0.3
    q = p[m]
    for j in range(1 if f == 0 else 0, 3):
        c = J[f][j]; ax = J[f][j + 1] - J[f][max(j - 1, 0)]; ax = ax / np.linalg.norm(ax)
        v = q - c; al = v @ ax; d = np.linalg.norm(v, axis=1)
        r = (0.0125, 0.0105, 0.0085)[j]
        near = np.exp(-(d / r) ** 4) if j else np.exp(-(d / 0.0115) ** 2)
        knuck[m] = np.maximum(knuck[m], near * (0.75, 1.0, 0.75)[j])
        if j:
            # loose skin: three to five uneven lines across, bowed over the joint
            bow = al + wob[m] * 0.0035 + 5.0 * (v @ np.cross(ax, [1.0, 0, 0])) ** 2 * np.sign(al)
            for o, g, w in ((0, 1.0, 0.00055), (0.0017, 0.8, 0.0005), (-0.0018, 0.8, 0.0005), (0.0034, 0.55, 0.00045), (-0.0036, 0.5, 0.00045), (0.0052, 0.3, 0.0004)):
                folds[m] = np.maximum(folds[m], g * np.exp(-((bow - o) / w) ** 2) * ss(r * 1.05, r * 0.5, np.abs(al)) * (1.0, 1.0, 0.7)[j])
            for o, g in ((0.0, 1.0), (0.0023, 0.55)):
                crease[m] = np.maximum(crease[m], g * np.exp(-((al + wob[m] * 0.002 - o) / 0.0006) ** 2))
        elif f:  # crease where the finger leaves the palm
            crease[m] = np.maximum(crease[m], np.exp(-((al - 0.021 + wob[m] * 0.004) / 0.0007) ** 2))
    tipd[m] = np.minimum(tipd[m], np.linalg.norm(q - J[f][3], axis=1))
folds *= back; crease *= palm * (1 - 0.0 * knuck)
# the three great lines of the palm and the wrist
def line(pts, w):
    d = np.full(n, 9.0)
    for a, b in zip(pts[:-1], pts[1:]):
        a, b = np.array(a), np.array(b); q = p[:, 1:]; t = np.clip((q - a) @ (b - a) / ((b - a) @ (b - a)), 0, 1)
        d = np.minimum(d, np.linalg.norm(q - a - np.outer(t, b - a), axis=1))
    return np.exp(-((d + wob * 0.0008) / w) ** 2) * palm
lines = np.maximum.reduce([line([(-0.044, -0.072), (-0.022, -0.082), (0.004, -0.090), (0.018, -0.100)], 0.0008), line([(-0.040, -0.056), (-0.012, -0.066), (0.014, -0.076), (0.032, -0.082)], 0.0008),
                           line([(0.032, -0.084), (0.018, -0.062), (0.006, -0.040), (0.004, -0.018)], 0.0009), 0.7 * line([(-0.03, 0.004), (0.03, 0.007)], 0.0007), 0.5 * line([(-0.03, 0.011), (0.03, 0.013)], 0.0006)])
crease = np.maximum(crease, lines)

n1 = fbm(p, 17, 3); n2 = fbm(p, 60, 7); n3 = fbm(p, 230, 11, 3); fine = fbm(p, 950, 13, 2)
hair_d = (p[:, 2] > -0.06)

# ---------------------------------------------------------------- skin colour
c = np.tile(np.float32((180, 142, 113)), (n, 1))
c = mix(c, (157, 116, 87), back * ss(0.35, 0.7, n1) * 0.55 + 0.25 * back)            # sun on the back of the hand
c = mix(c, (192, 148, 121), palm * 0.75)
c = mix(c, (190, 158, 118), palm * ss(0.45, 0.7, n2) * 0.35)                          # calluses, yellowish
c = mix(c, (178, 122, 99), ss(0.48, 0.72, fbm(p, 36, 21)) * 0.45)                    # ruddy patches
c = mix(c, (174, 144, 114), ss(0.48, 0.72, fbm(p, 95, 23)) * 0.35)
c = mix(c, (164, 104, 82), knuck * back * (0.35 + 0.4 * n2))
c = mix(c, (182, 116, 96), (1 - ss(0.004, 0.019, tipd)) * 0.5)
c *= (0.90 + 0.20 * n3)[:, None] * (0.95 + 0.10 * fine)[:, None]
# veins under the skin: a branching net on the back of the hand, a few along the forearm
wp = p + np.stack([vn(p, 42, 5), vn(p, 42, 6), vn(p, 42, 7)], -1) * 0.02
wp[:, 2] *= 0.55
wa, wb, _ = worley(wp, np.float32(46), 50)
vein = (1 - ss(0.0, 0.13, wb - wa)) * ss(0.38, 0.6, fbm(p, 14, 41)) * (1 - knuck) * ss(0.15, 0.7, nn[:, 0]) * ss(-0.105, -0.075, p[:, 2])
inner = (1 - ss(0.0, 0.10, wb - wa)) * ss(0.45, 0.62, fbm(p, 14, 43)) * ss(0.3, 0.8, -nn[:, 0]) * fore
c = mix(c, (128, 116, 108), np.clip(vein * 0.40 + inner * 0.35, 0, 1))
# tendons: paler ridges from the knuckles to the wrist
tend = np.zeros(n)
for f in range(1, 5):
    a, b = J[f][0], np.array([0.004, 0.006 + 0.35 * J[f][0][1], -0.012]); dd = b - a; t = np.clip((p - a) @ dd / (dd @ dd), 0, 1)
    q = p - (a + np.outer(t, dd)); q[:, 0] *= 0.15
    tend = np.maximum(tend, np.exp(-(np.linalg.norm(q, axis=1) / 0.0024) ** 2) * ss(0.03, 0.2, t) * (1 - ss(0.65, 0.97, t)) * back)
c = mix(c, (204, 156, 126), tend * 0.28)
# skin cells and pores
s1, s2, sid = worley(p, np.float32(700), 61)
cell = 1 - ss(0.0, 0.16, s2 - s1)
b1, b2, _ = worley(p * np.array([1, 1.0, 0.6], np.float32), np.float32(300), 65)
net = (1 - ss(0.0, 0.10, b2 - b1)) * (0.35 + 0.65 * back)
pore = (1 - ss(0.10, 0.30, s1)) * (sid > 0.55)
c = mix(c, (118, 74, 56), pore * 0.22 + net * 0.10)
ridge = np.sin(2 * np.pi * (np.linalg.norm(p - J[0][3], axis=1) + 0.0006 * wob) / 0.00075) * palm  # finger prints, only a sheen
hair = ss(0.72, 0.82, vn(p + wob[:, None] * 0.004, (1000, 1000, 150), 63)) * ss(0.35, 0.65, n2) * back * ss(-0.06, -0.01, p[:, 2])
c = mix(c, (74, 50, 34), hair * 0.5)
freck = (1 - ss(0.10, 0.24, worley(p, np.float32(170), 67)[0])) * (fbm(p, 20, 69) > 0.52) * back
c = mix(c, (134, 82, 58), freck * 0.4)
c = mix(c, (128, 74, 58), np.clip(folds * 0.55 + crease * 0.42, 0, 1) * 0.75)
# two old scars
for (a, b, w) in (((0.02, 0.012, -0.050), (0.02, 0.026, -0.070), 0.0008), ((0.02, -0.018, -0.082), (0.02, -0.010, -0.092), 0.0006)):
    a, b = np.array(a), np.array(b); t = np.clip((p - a) @ (b - a) / ((b - a) @ (b - a)), 0, 1); q = p - a - np.outer(t, b - a); q[:, 0] = 0
    sc = np.exp(-((np.linalg.norm(q, axis=1) + wob * 0.0006) / w) ** 2) * back
    c = mix(c, (200, 160, 134), sc * 0.75); folds -= sc * 0.3
# nails
nl = ss(0.35, 0.65, nail); rim = nl * (1 - nl) * 4
nail_n = np.zeros(n)
for f in range(5):
    m = nl > 0.01
    ax = J[f][3] - J[f][2]; ax = ax / np.linalg.norm(ax); q = p[m] - J[f][3]
    nail_n[m] = np.where(np.linalg.norm(q, axis=1) < 0.018, q @ ax, nail_n[m])
free = nl * ss(-0.0012, 0.0004, nail_n); moon = nl * ss(-0.0068, -0.0086, nail_n)
c = mix(c, (184, 136, 116), nl * 0.8); c = mix(c, (190, 156, 136), moon * 0.5); c = mix(c, (172, 150, 120), free * 0.7)
c = mix(c, (44, 32, 22), np.clip(rim * ss(0.3, 0.6, n2) * 0.9 + free * ss(0.45, 0.7, n3) * 0.6, 0, 0.85))
# grime in folds, round the nails, in broad smudges
dirt = ss(0.52, 0.76, fbm(p, 26, 71)) * 0.42 + knuck * back * ss(0.40, 0.7, n2) * 0.35 + folds * 0.45 + crease * 0.35
dirt = np.clip(dirt + (1 - ss(0.003, 0.018, tipd)) * ss(0.45, 0.65, n2) * 0.3, 0, 1) * (1 - 0.6 * nl)
c = mix(c, (92, 66, 46), dirt * (0.4 + 0.6 * n3) * 0.62)

# ---------------------------------------------------------------- relief in metres
h = (n3 * 0.00022 + fine * 0.00006 - cell * 0.00004 - net * 0.00011 - pore * 0.00006 + vein * 0.00055 + inner * 0.0002 + tend * 0.0003
     - np.clip(folds, 0, 1) * 0.00050 - crease * 0.00035 + hair * 0.00005 + ridge * 0.00001)
h = h * (1 - nl) + nl * (0.00035 + 0.00002 * vn(p, (1500, 1500, 60), 77)) - rim * 0.00025
rough = 0.50 + 0.14 * n3 + 0.12 * dirt + 0.06 * n2 - 0.05 * palm + 0.05 * folds
rough = rough * (1 - nl) + nl * (0.32 + 0.2 * dirt)


def fill(img, m, it=24):
    """Bleed the edge of the islands outwards."""
    img = img.copy(); m = m.copy()
    for _ in range(it):
        acc = np.zeros_like(img); w = np.zeros(m.shape, np.float32)
        for ax, s in ((0, 1), (0, -1), (1, 1), (1, -1)):
            r = np.roll(m, s, ax); acc += np.roll(img, s, ax) * r[..., None]; w += r
        new = ~m & (w > 0); img[new] = acc[new] / w[new][:, None]; m |= new
    return img


M2 = mask.reshape(RES, RES)


def to_img(v, bg):
    im = np.zeros((RES * RES, v.shape[1]), np.float32) + np.float32(bg); im[mask] = v
    return fill(im.reshape(RES, RES, -1), M2)


save("skin_diff", to_img(c, (170, 120, 95)))
H = to_img(h[:, None], (0,))[..., 0]; PP = to_img(p, (0, 0, 0))
du = np.linalg.norm(np.roll(PP, -1, 1) - PP, axis=2); med = np.median(du[M2]); du = np.clip(du, med * 0.4, med * 2.5)
dv = np.clip(np.linalg.norm(np.roll(PP, -1, 0) - PP, axis=2), med * 0.4, med * 2.5)
gu = np.clip((np.roll(H, -1, 1) - np.roll(H, 1, 1)) / (2 * du), -1.2, 1.2); gv = np.clip((np.roll(H, -1, 0) - np.roll(H, 1, 0)) / (2 * dv), -1.2, 1.2)
# rows run down the picture, as v does in glTF; the material flips green (normalScale.y = -1)
nm = np.stack([-gu, gv, np.ones_like(gu)], -1); nm /= np.linalg.norm(nm, axis=2, keepdims=True)
save("skin_nor", (nm * 0.5 + 0.5) * 255)
save("skin_arm", to_img(np.stack([np.ones(n), np.clip(rough, 0.05, 1), np.zeros(n)], -1) * 255, (255, 150, 0)), RES // 2, 90)

# ---------------------------------------------------------------- cloth: top half linen sleeve, bottom half leather bracer
S = 1024; hs = S // 2
u, v = np.meshgrid((np.arange(S) + 0.5) / S, (np.arange(hs) + 0.5) / hs)
TA = 2 * np.pi
# linen: threads over and under, slubs, dirt and folds; v 0 = shoulder, 1 = cuff
warp = 0.5 + 0.5 * np.sin(TA * u * 170); weft = 0.5 + 0.5 * np.sin(TA * v * 128)
over = np.sin(TA * u * 85) * np.sin(TA * v * 64) > 0
th = np.where(over, warp ** 0.7, weft ** 0.7)
slub = wl.noise(hs, S, 2, 60, 3) * 0.5 + wl.noise(hs, S, 60, 2, 4) * 0.5
big = wl.fbm(hs, S, 110, 160, 5); mid = wl.fbm(hs, S, 30, 40, 9); smal = wl.fbm(hs, S, 6, 6, 12)
lc = np.zeros((hs, S, 3)) + (158, 144, 116)
lc = wl.mix(lc, (134, 118, 90), wl.ss(-0.4, 1.4, big) * 0.7)
lc = lc * (0.80 + 0.20 * th + 0.05 * slub)[..., None]
grime = np.clip(wl.ss(0.4, 1.6, mid) * 0.5 + wl.ss(0.62, 0.8, v) * wl.ss(-0.6, 1.2, big + 0.5 * mid) * 0.6, 0, 1)
lc = wl.mix(lc, (96, 78, 56), grime * 0.7)
hem = np.exp(-((v - 0.962) / 0.0035) ** 2) + 0.9 * np.exp(-((v - 0.715) / 0.0035) ** 2)
st = hem * (np.sin(TA * u * 46) > -0.25)
lc = wl.mix(lc, (188, 174, 142), np.clip(st, 0, 1) * 0.75)
lh = th * 0.10 + slub * 0.03 + mid * 0.16 + big * 0.35 + st * 0.12 - np.exp(-((v - 0.955) / 0.004) ** 2) * 0.12
lr = 0.90 + 0.04 * smal
# leather: oiled, scuffed at the rims, saddle stitch in a groove, laced along the inside
d1, d2 = wl.cells(hs, S, 9000, 21); d1b, d2b = wl.cells(hs, S, 900, 22)
grain = wl.ss(0.0, 0.34, d2); crack = 1 - wl.ss(0.0, 0.07, d2b)
b1 = wl.fbm(hs, S, 90, 130, 31); b2_ = wl.fbm(hs, S, 24, 30, 35); b3 = wl.fbm(hs, S, 5, 5, 39)
bc = np.zeros((hs, S, 3)) + (92, 58, 36)
bc = wl.mix(bc, (60, 38, 25), wl.ss(-0.3, 1.4, b1) * 0.75); bc = wl.mix(bc, (120, 78, 48), wl.ss(0.3, 1.8, b2_) * 0.45)
bc = bc * (0.82 + 0.18 * grain)[..., None] * (1 + 0.05 * b3)[..., None]
rimw = np.exp(-((v - 0.085) / 0.018) ** 2) + np.exp(-((v - 0.915) / 0.018) ** 2)
bc = wl.mix(bc, (158, 114, 76), np.clip(rimw * (0.5 + 0.35 * b2_) + wl.ss(1.5, 2.6, b2_ + 0.6 * b3) * 0.6, 0, 1) * 0.65)
scr = wl.ss(2.1, 2.8, wl.noise(hs, S, 2, 60, 51)) + wl.ss(2.3, 2.9, wl.noise(hs, S, 40, 2, 52))
bc = wl.mix(bc, (150, 112, 80), np.clip(scr, 0, 1) * 0.5)
groove = np.exp(-((v - 0.155) / 0.007) ** 2) + np.exp(-((v - 0.845) / 0.007) ** 2)
dash = groove * wl.ss(-0.35, -0.1, np.sin(TA * (u * 52 + v * 0.0))) * (np.minimum(np.abs(v - 0.155), np.abs(v - 0.845)) < 0.0052)
bc = wl.mix(bc, (48, 30, 20), np.clip(groove, 0, 1) * 0.6); bc = wl.mix(bc, (196, 170, 128), np.clip(dash, 0, 1) * 0.92)
# u = 0.5 is the inside of the wrist: an open slit, eyelets, thongs crossing
x = (u - 0.5) * 0.2; y = v * 0.115
slit = 1 - wl.ss(0.0045, 0.0060, np.abs(x) + 0.0005 * b2_); inr = (v > 0.12) & (v < 0.88); pit = 0.0155
ph = (y / pit) % 1; tri = np.abs(ph * 2 - 1) * 2 - 1
lace = np.maximum(1 - wl.ss(0.0013, 0.0021, np.abs(x - 0.0105 * tri)), 1 - wl.ss(0.0013, 0.0021, np.abs(x + 0.0105 * tri))) * inr
eye = np.exp(-(((np.abs(x) - 0.0112) / 0.0022) ** 2 + (((ph + 0.5) % 1 - 0.5) * pit / 0.0022) ** 2)) * inr + np.exp(-(((np.abs(x) - 0.0112) / 0.0022) ** 2 + ((ph - 0.5) * pit / 0.0022) ** 2)) * inr
bc = wl.mix(bc, (30, 20, 14), slit * 0.75); bc = wl.mix(bc, (126, 90, 56), lace * 0.95); bc = wl.mix(bc, (26, 18, 13), np.clip(eye, 0, 1) * (1 - lace) * 0.9)
bc = wl.mix(bc, (66, 50, 36), wl.ss(0.5, 2.0, b1 + 0.5 * b2_) * 0.4)
bh = grain * 0.05 - crack * 0.05 + b2_ * 0.05 + dash * 0.22 - groove * 0.16 - slit * 0.9 + lace * 1.1 - np.clip(eye, 0, 1) * 0.3 * (1 - lace) - scr * 0.05
brg = 0.56 + 0.07 * b2_ - 0.08 * wl.ss(0, 1.5, b1) + 0.1 * np.clip(rimw, 0, 1)
col = np.vstack([lc, bc]); hgt = np.vstack([lh, bh]); rg = np.vstack([lr, brg])
nml = np.vstack([wl.normal_map(lh, 0.33, 0.55, 0.9, False), wl.normal_map(bh, 0.19, 0.22, 0.8, False)])
save("cloth_diff", col); save("cloth_nor", nml * 255)
save("cloth_arm", np.stack([np.ones_like(rg), np.clip(rg, 0.05, 1), np.zeros_like(rg)], -1) * 255, None, 90)
print("PAINTED")
