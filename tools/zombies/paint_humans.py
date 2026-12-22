"""Stage 2: position/AO/mask maps -> skin and cloth textures. python3 paint_humans.py <workdir> <char|all> <outdir> [skin|cloth]"""
import sys, os, glob
import numpy as np
from PIL import Image, ImageFilter

WORK, WHICH, OUT = sys.argv[1:4]
os.makedirs(OUT, exist_ok=True)

LOOK = {
    "farmer": dict(skin=(122, 104, 80), dark=(86, 72, 56), livid=(104, 76, 62), sallow=(128, 110, 66), socket=(56, 36, 28), iris=(96, 96, 78),
                   hair=(74, 67, 56), grey=0.35, style="balding", scalp=0.55, stubble=0.55, brow=1.0, spots=0.7, ruddy=0.8, lines=1.15,
                   blood=0.85, drips=6, side=1, handblood=0.8, gash=[(-0.036, 0.045, 0.030, 0.9)],
                   shirt=(104, 44, 34), shirt2=(38, 34, 34), plaid=True, trousers=(62, 60, 58), boots=(62, 42, 26), patch="l", patchcol=(86, 74, 50), thread=(40, 32, 20)),
    "woman": dict(skin=(130, 112, 91), dark=(92, 82, 66), livid=(96, 76, 70), sallow=(126, 110, 78), socket=(46, 32, 30), iris=(104, 104, 88),
                  hair=(62, 46, 32), grey=0.08, style="long", scalp=0.85, stubble=0.0, brow=0.55, spots=0.15, ruddy=0.3, lines=0.6, sock=1.1, hollow=0.85,
                  blood=1.1, drips=9, side=-1, handblood=1.0, nosebleed=True,
                  shirt=(126, 114, 90), shirt2=(102, 92, 74), plaid=False, trousers=(74, 60, 52), skirt=(64, 53, 48), boots=(44, 34, 28), button=(92, 78, 58)),
    "heavy": dict(skin=(118, 96, 74), dark=(86, 68, 54), livid=(100, 66, 56), sallow=(118, 100, 64), socket=(58, 34, 30), iris=(84, 82, 64),
                  hair=(56, 45, 35), grey=0.12, style="short", scalp=0.8, stubble=0.9, brow=1.3, spots=0.35, ruddy=1.0, lines=0.8, hollow=0.3,
                  blood=1.0, drips=5, side=1, handblood=0.7,
                  shirt=(122, 116, 100), shirt2=(98, 90, 74), plaid=False, vest=(66, 50, 36), trousers=(66, 56, 42), boots=(48, 34, 24), button=(70, 58, 40)),
    "lean": dict(skin=(116, 99, 78), dark=(76, 70, 54), livid=(88, 66, 58), sallow=(116, 100, 66), socket=(42, 28, 24), iris=(100, 100, 84),
                 hair=(50, 38, 28), grey=0.05, style="shaggy", scalp=0.85, stubble=0.75, brow=1.0, spots=0.25, ruddy=0.4, lines=0.7, hollow=1.0,
                 blood=1.25, drips=8, side=-1, handblood=1.0, bare=True, run=1.6, torn=(-0.041, 0.004), gash=[(0.030, 0.050, 0.034, -0.5)],
                 shirt=(0, 0, 0), shirt2=(0, 0, 0), plaid=False, trousers=(60, 62, 58), boots=(58, 38, 24), patch="r", patchcol=(78, 60, 44)),
}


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


C_SRC = r"""
#include <math.h>
#include <stdint.h>
static inline float h3(int x,int y,int z,uint32_t s){uint32_t v=((uint32_t)x*374761393u)^((uint32_t)y*668265263u)^((uint32_t)z*2147483647u)^(s*1274126177u);
 v=(v^(v>>13))*1274126177u; v=(v^(v>>16))*2246822519u; return (float)((v^(v>>13))&0xFFFFFFu)/16777215.0f;}
static float vn1(float a,float b,float c,uint32_t s){int i=(int)floorf(a),j=(int)floorf(b),k=(int)floorf(c);float u=a-i,v=b-j,w=c-k;u=u*u*(3-2*u);v=v*v*(3-2*v);w=w*w*(3-2*w);float r=0;
 for(int d=0;d<8;d++){int x=d&1,y=(d>>1)&1,z=d>>2;r+=(x?u:1-u)*(y?v:1-v)*(z?w:1-w)*h3(i+x,j+y,k+z,s);}return r;}
void fbm(const float*p,long n,const float*f,int s,int o,float*out){
#pragma omp parallel for num_threads(3) schedule(static)
 for(long i=0;i<n;i++){float v=0,a=0.5f,t=0,m=1;for(int k=0;k<o;k++){v+=a*vn1(p[3*i]*f[0]*m+100,p[3*i+1]*f[1]*m+100,p[3*i+2]*f[2]*m+100,(uint32_t)(s+k*17));t+=a;a*=0.5f;m*=2.03f;}out[i]=v/t;}}
void worley(const float*p,long n,float f,int s,float*o1,float*o2,float*oi){
#pragma omp parallel for num_threads(3) schedule(static)
 for(long i=0;i<n;i++){float a=p[3*i]*f+100,b=p[3*i+1]*f+100,c=p[3*i+2]*f+100;int x0=(int)floorf(a),y0=(int)floorf(b),z0=(int)floorf(c);float d1=9,d2=9,id=0;
  for(int x=x0-1;x<=x0+1;x++)for(int y=y0-1;y<=y0+1;y++)for(int z=z0-1;z<=z0+1;z++){float u=a-x-h3(x,y,z,s),v=b-y-h3(x,y,z,s+1),w=c-z-h3(x,y,z,s+2),d=sqrtf(u*u+v*v+w*w);
   if(d<d1){d2=d1;d1=d;id=h3(x,y,z,s+5);}else if(d<d2)d2=d;}
  o1[i]=d1;o2[i]=d2;oi[i]=id;}}
"""
try:  # the noise is the slow part: use a tiny C version when there is a compiler
    import ctypes, subprocess, hashlib
    so = os.path.join(OUT, "_noise_%s.so" % hashlib.md5(C_SRC.encode()).hexdigest()[:8])
    if not os.path.exists(so): subprocess.run(["gcc", "-O3", "-ffast-math", "-march=native", "-fopenmp", "-shared", "-fPIC", "-x", "c", "-", "-o", so, "-lm"], input=C_SRC.encode(), check=True)
    lib = ctypes.CDLL(so); fp = ctypes.POINTER(ctypes.c_float); ptr = lambda a: a.ctypes.data_as(fp)

    def fbm(p, f, s=0, o=4):
        q = np.ascontiguousarray(p, np.float32); f3 = np.broadcast_to(np.asarray(f, np.float32), (3,)).copy(); r = np.empty(len(q), np.float32)
        lib.fbm(ptr(q), ctypes.c_long(len(q)), ptr(f3), int(s), int(o), ptr(r)); return r

    def vn(p, f, s=0): return fbm(p, f, s, 1)

    def worley(p, f, s=0):
        q = np.ascontiguousarray(p, np.float32); r = [np.empty(len(q), np.float32) for _ in range(3)]
        lib.worley(ptr(q), ctypes.c_long(len(q)), ctypes.c_float(f), int(s), *[ptr(a) for a in r]); return r
except Exception as e: print("numpy noise (slow):", e)


def ss(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)


def mix(a, b, t):
    t = np.asarray(t)[..., None] if np.ndim(t) else t
    return a * (1 - t) + np.asarray(b, np.float32) * t


def save(name, rgb, res, mask, q=90, shrink=1):
    im = np.zeros((res * res, 3), np.float32); im[mask] = rgb
    im = np.clip(im.reshape(res, res, 3)[::-1], 0, 255).astype(np.uint8)
    im = Image.fromarray(im)
    if shrink > 1: im = im.resize((res // shrink, res // shrink), Image.BOX)
    im.save(os.path.join(OUT, name + ".jpg"), quality=q, subsampling=0)


def normal_from(h, pos, mask, res, strength=1.0):
    H = np.zeros(res * res, np.float32); H[mask] = h; H = H.reshape(res, res)
    P = pos.reshape(res, res, 3)
    du = np.roll(P, -1, 1) - P; dv = np.roll(P, -1, 0) - P
    m = mask.reshape(res, res)
    mpt = np.median(np.linalg.norm(du, axis=2)[m]) + 1e-7
    lu = np.clip(np.linalg.norm(du, axis=2), mpt * 0.4, mpt * 2.5); lv = np.clip(np.linalg.norm(dv, axis=2), mpt * 0.4, mpt * 2.5)
    gu = (np.roll(H, -1, 1) - np.roll(H, 1, 1)) / (2 * lu); gv = (np.roll(H, -1, 0) - np.roll(H, 1, 0)) / (2 * lv)
    gu = np.clip(gu * strength, -1.6, 1.6); gv = np.clip(gv * strength, -1.6, 1.6)
    n = np.stack([-gu, -gv, np.ones_like(gu)], -1); n /= np.linalg.norm(n, axis=2, keepdims=True)
    n[~m] = (0, 0, 1)
    return (n * 0.5 + 0.5) * 255


def poly2(x, z, pts):
    """Distance in the x/z plane to a polyline."""
    d = np.full(len(x), 9.0, np.float32)
    for (ax, az), (bx, bz) in zip(pts[:-1], pts[1:]):
        ex, ez = bx - ax, bz - az; t = np.clip(((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez + 1e-12), 0, 1)
        d = np.minimum(d, np.hypot(x - ax - ex * t, z - az - ez * t))
    return d


def g(d, w): return np.exp(-(d / w) ** 2)


def solid(col, n): return np.tile(np.float32(col), (n, 1))


def dried(n, var, thin):
    """Dried blood: black-brown where thick, rusty where it is thin."""
    return mix(mix(solid((52, 15, 9), n), (24, 9, 7), ss(0.35, 0.7, var)), (84, 40, 24), thin)


def paint_skin(name, d, L, seed):
    pos = d["skin_pos"]; res = pos.shape[0]; pf = pos.reshape(-1, 3); mask = np.abs(pf).sum(1) > 1e-6
    p = pf[mask]; N = len(p); ao = np.clip(d["skin_ao"].reshape(-1, 1)[mask][:, 0].astype(np.float32), 0, 1)
    mk = np.clip(d["skin_mask"].reshape(-1, 3)[mask].astype(np.float32), 0, 1); kk = d["skin_kind"].reshape(-1, 3)[mask].astype(np.float32); kind = np.rint(kk[:, 0]); ao = np.where(kk[:, 1] > 0.02, np.maximum(ao, 0.82), ao); ao = np.where(kk[:, 2] > 2.5, 0.5 + 0.5 * ao, ao)
    nr = d["skin_nrm"].reshape(-1, 3)[mask].astype(np.float32); H = dict(zip(d["bones"], d["heads"])); rng = np.random.default_rng(seed)
    eyeL, eyeR, er, mouth, nose = d["eye_l"], d["eye_r"], float(d["eye_rad"]), d["mouth"], d["nose"]
    x, y, z = p.T; ax = np.abs(x); sgn = np.sign(x); lw = float(d["lipw"]); ex0 = abs(float(eyeL[0])); ez0 = float(eyeL[2])
    skin = kind == 0; neckz = H["neck_01"][2]; onhead = skin & (z > neckz - 0.03) & (ax < 0.14)
    face = onhead & (nr[:, 1] < 0.35) & (y < H["head"][1] + 0.01)
    n1 = fbm(p, 9, seed); n2 = fbm(p, 32, seed + 3); n3 = fbm(p, 130, seed + 6, 3); fine = fbm(p, 700, seed + 9, 2)
    w1 = (fbm(p, 45, seed + 12, 3) - 0.5)
    # ---- complexion: low contrast mottling in one hue family
    c = mix(solid(L["skin"], N), L["dark"], ss(0.36, 0.70, n1 * 0.5 + n2 * 0.5) * 0.6)
    c = mix(c, L["livid"], ss(0.50, 0.70, fbm(p, 12, seed + 21)) * 0.42)
    c = mix(c, L["sallow"], ss(0.50, 0.72, fbm(p, 10, seed + 31)) * 0.45)
    c *= (0.86 + 0.28 * n3)[:, None] * (0.95 + 0.10 * fine)[:, None]
    # broken capillaries on nose and cheeks, blood pooled in the lower parts of the head
    cap = onhead * g(np.hypot(ax * 0.55, z - (nose[2] + 0.005)), 0.030) * (nr[:, 1] < 0)
    c = mix(c, (112, 66, 50), cap * (0.12 + 0.45 * ss(0.45, 0.62, fbm(p, 210, seed + 33, 3))) * L.get("ruddy", 0.6))
    # veins, only just showing
    wp = p + np.stack([vn(p, 30, 5), vn(p, 30, 6), vn(p, 30, 7)], -1) * 0.030 + np.stack([vn(p, 95, 8), vn(p, 95, 9), vn(p, 95, 10)], -1) * 0.012
    a, b, _ = worley(wp, 24, seed + 50); vein = (1 - ss(0.0, 0.10, b - a)) * ss(0.35, 0.6, vn(p, 60, seed + 44)) * ss(0.44, 0.60, fbm(p, 7, seed + 41)) * skin
    c = mix(c, (70, 70, 58), vein * 0.34)
    # age and dirt spots
    s1, _, sid = worley(p, 75, seed + 55); c = mix(c, (74, 54, 36), (1 - ss(0.5, 1.0, (s1 + (n3 - 0.5) * 0.25) / (0.05 + 0.30 * sid ** 3))) * (sid > 0.62) * ss(0.40, 0.6, n1 * 0.5 + n2 * 0.5) * L.get("spots", 0.3) * skin)
    # ---- creases of the face (x/z plane), depth 0..1
    ex = (ax - ex0) / er; ez = (z - ez0) / er; asym = 1 + 0.12 * sgn
    wx, wz = ax + w1 * 0.006, z + (n2 - 0.5) * 0.005
    cr = np.zeros(N, np.float32)
    naso = [(0.017, nose[2] + 0.012), (0.024, nose[2] - 0.004), (lw + 0.012, mouth[2] + 0.010), (lw + 0.013, mouth[2] - 0.012), (lw + 0.004, mouth[2] - 0.034)]
    cr = np.maximum(cr, g(poly2(wx, wz, naso), 0.0034) * 0.8)
    cr = np.maximum(cr, g(poly2(wx, wz, [(lw + 0.026, mouth[2] + 0.030), (lw + 0.027, mouth[2] - 0.004), (lw + 0.018, mouth[2] - 0.034)]), 0.0028) * 0.55)
    rb = np.hypot(ex * 0.72, ez + 0.10)
    cr = np.maximum(cr, g((rb - 1.45 + 0.35 * w1) * er, 0.0017) * (ez < -0.3) * 0.40); cr = np.maximum(cr, g((rb - 1.95 - 0.1 * ex + 0.6 * w1) * er, 0.0026) * (ez < -0.5) * (ex < 0.9) * 0.35)
    cr = np.maximum(cr, g((np.hypot(ex * 0.75, ez) - 1.12) * er, 0.0014) * (ez > 0.2) * 0.8)
    for k in range(4):
        an = 0.55 - 0.38 * k; q0 = (ex0 + er * 1.55, ez0 - er * 0.1)
        cr = np.maximum(cr, g(poly2(wx, wz, [q0, (q0[0] + 0.016 * np.cos(an), q0[1] + 0.016 * np.sin(an))]), 0.0011) * 0.7)
    fh = ss(er * 1.9, er * 2.7, z - ez0) * (1 - ss(0.045, 0.058, z - ez0)) * (1 - ss(0.038, 0.055, ax))
    lines = np.sin((z + 0.0045 * np.sin(ax * 70 + seed) + w1 * 0.008) * 2 * np.pi / 0.0105) ** 8
    cr = np.maximum(cr, lines * fh * 0.75)
    cr = np.maximum(cr, g(poly2(wx, wz, [(0.006, ez0 + er * 0.6), (0.0085, ez0 + er * 2.4)]), 0.0017) * 0.45)     # frown
    cr *= face * asym * L.get("lines", 1.0) * (0.35 + 0.9 * ss(0.32, 0.66, n2))
    nk = skin & (z < mouth[2] - 0.05) & (z > neckz - 0.05) & (ax < 0.09)
    cr = np.maximum(cr, nk * np.sin((z + 0.35 * np.abs(x) * 0.3 + w1 * 0.02) * 2 * np.pi / 0.021) ** 6 * 0.22)
    c = mix(c, c * (0.50, 0.42, 0.38), cr * 0.42)
    # ---- sunken eyes: brown-plum shadow, heavier below and towards the nose, irregular
    re = np.hypot(ex / np.where(ex < 0, 1.35, 1.65), ez / np.where(ez < 0, 1.75, 1.35)) + (n2 - 0.5) * 0.55 + (n3 - 0.5) * 0.2
    sock = (1 - ss(0.62, 1.55, re)) * onhead * (nr[:, 1] < 0.2)
    c = mix(c, L["socket"], sock * np.where(ez < 0, 0.74, 0.62) * L.get("sock", 1.0))
    dl = np.minimum(np.linalg.norm(p - eyeL, axis=1), np.linalg.norm(p - eyeR, axis=1)) / er
    rim = (1 - ss(1.06, 1.22, dl)) * onhead; c = mix(c, (72, 26, 20), rim * 0.65)
    # hollows of cheek and temple
    hol = g(np.hypot((ax - ex0 * 1.55) / 0.020, (z - (mouth[2] + 0.018)) / 0.030), 1.0) + 0.7 * g(np.hypot((ax - ex0 * 2.0) / 0.018, (z - ez0 - 0.022) / 0.024), 1.0)
    c = mix(c, c * (0.60, 0.54, 0.50), np.clip(hol, 0, 1) * onhead * L.get("hollow", 0.7) * (nr[:, 1] < 0.4))
    # ---- lips: grey, cracked
    lips = mk[:, 1] * onhead; crack = np.abs(np.sin(x * 1500 + n3 * 9)) ** 6
    c = mix(c, (78, 50, 44), ss(0.25, 0.8, lips + (n3 - 0.5) * 0.5) * 0.8); c = mix(c, (34, 14, 11), lips * crack * 0.55)
    # ---- hands: grime, nails, dried blood on the fingers
    dh = np.full(N, 9.0, np.float32); ftip = np.zeros(N, np.float32); arm = np.zeros(N, np.float32); knuck = np.zeros(N, np.float32)
    for s in "lr":
        side = (x * H[f"hand_{s}"][0] > 0)
        ha, mid = H[f"hand_{s}"], H[f"middle_01_{s}"]; hd = (mid - ha) / np.linalg.norm(mid - ha); al = (p - ha) @ hd
        near = side & (np.linalg.norm(p - mid, axis=1) < 0.17)
        ftip = np.maximum(ftip, near * ss(0.085, 0.19, al)); arm = np.maximum(arm, near * ss(-0.10, 0.10, al))
        el = H[f"lowerarm_{s}"]; ar = (ha - el) / np.linalg.norm(ha - el); arm = np.maximum(arm, side * (np.linalg.norm(p - (el + ha) / 2, axis=1) < 0.24) * ss(-0.05, 0.3, (p - el) @ ar) * 0.45)
        for f in ("thumb", "index", "middle", "ring", "pinky"):
            for i in (2, 3):
                j = H[f"{f}_0{i}_{s}"]; q = p - j; k = H[f"{f}_03_{s}"] - H[f"{f}_02_{s}"]; k = k / np.linalg.norm(k); t = q @ k
                knuck = np.maximum(knuck, (np.linalg.norm(q, axis=1) < 0.016) * np.maximum(g(t - 0.0022, 0.0011), np.maximum(g(t + 0.0018, 0.0010), g(t, 0.0009))))
    c = mix(c, (66, 50, 34), arm * (0.25 + 0.75 * ss(0.38, 0.62, fbm(p, 55, seed + 62))) * 0.62); c = mix(c, c * 0.45, knuck * 0.32 * ss(0.35, 0.6, n3))
    nail = mk[:, 2] * skin; body = ss(0.45, 0.75, nail)
    c = mix(c, (30, 20, 14), ss(0.06, 0.4, nail) * 0.85); c = mix(c, mix(solid((118, 98, 66), N), (62, 42, 28), ss(0.4, 0.62, n3)), body * 0.9)
    hb = ss(0.30, 0.62, ftip * 0.62 + (fbm(p, 48, seed + 95) - 0.5) * 1.5 * (arm > 0.35)) * skin * (arm > 0.2) * L["handblood"]
    # ---- sores: few, small, with a dry rim
    w, _, wid = worley(p + (n2[:, None] - 0.5) * 0.04, 9.5, seed + 70); r = 0.07 + 0.13 * vn(p, 5, seed + 71)
    has = (wid > 0.80) & skin & (dl > 2.6) & (mk[:, 2] < 0.05); wd = w + (n3 - 0.5) * 0.20 + (fine - 0.5) * 0.05
    core = (1 - ss(r * 0.55, r, wd)) * has; rimw = g(wd - r * 1.10, 0.045) * has
    # ---- blood: smear round the mouth, dribbles over the chin and down the neck
    bl = np.zeros(N, np.float32); sd = L["side"]; front = (nr[:, 1] < 0.45) & (y < H["head"][1] + 0.03)
    mx, mz = (x - mouth[0] - sd * 0.006), z - mouth[2]
    rag = fbm(p, (150, 150, 60), seed + 90, 4)
    smear = (1 - ss(0.55, 1.12, np.hypot(mx / (lw * 1.10), np.where(mz < 0, mz / 0.040, mz / 0.0135)) + (rag - 0.5) * 2.1)) * front * L["blood"]
    bl = np.maximum(bl, smear * ss(0.30, 0.55, fbm(p, 95, seed + 91, 3)))
    bl = np.maximum(bl, ss(0.2, 0.7, lips) * ss(0.40, 0.56, rag) * L["blood"])
    for k in range(int(L["drips"])):
        x0 = mouth[0] + (rng.uniform(-0.85, 0.85) * 0.75 + sd * 0.25) * lw; ln = rng.uniform(0.03, 0.13) * (1.3 if k == 0 else 1) * L.get("run", 1.0); wd0 = rng.uniform(0.0016, 0.0036) * (1.4 if k < 2 else 1)
        path = x0 + 0.0045 * np.sin((mouth[2] - z) * rng.uniform(60, 130) + k) + w1 * 0.010 + x0 * 0.4 * np.clip(-mz, 0, 0.1) / 0.1
        t = np.clip(-mz / ln, 0, 1); wdt = wd0 * (1 - 0.55 * t) * (0.75 + 0.8 * n3) + 0.0012 * g((t - 0.96) * ln, 0.004)
        bl = np.maximum(bl, (1 - ss(wdt * 0.6, wdt * 1.25, np.abs(x - path))) * (mz < 0.002) * (t < 1) * front * min(1, L["blood"]))
    nx = L.get("nosebleed")
    if nx: bl = np.maximum(bl, (1 - ss(0.0012, 0.0032, np.abs(ax - 0.0065 - w1 * 0.006))) * (x * sd > 0) * (z < nose[2] - 0.002) * (z > mouth[2]) * front * 0.9)
    bl = np.maximum(bl, hb); d1, _, did = worley(p, 120, seed + 97)
    bl = np.maximum(bl, (d1 < 0.05 + 0.24 * did ** 3) * (did > 0.45) * front * onhead * ss(0.11, 0.03, np.abs(mz)) * 0.9 * min(1, L["blood"]))   # spatter
    for (gx, gz, gl, ga) in L.get("gash", []):                              # long cuts: open, dark, crusted, bleeding down
        q0 = (gx - np.cos(ga) * gl / 2, ez0 + gz - np.sin(ga) * gl / 2); q1 = (gx + np.cos(ga) * gl / 2, ez0 + gz + np.sin(ga) * gl / 2)
        dd = poly2(x + w1 * 0.010, z + (n2 - 0.5) * 0.010, [q0, q1]); fr = (nr[:, 1] < 0.35) & onhead; op = 0.0034 + 0.003 * (n3 - 0.4)
        core = np.maximum(core, (1 - ss(op * 0.6, op, dd)) * fr); rimw = np.maximum(rimw, g(dd - op * 1.5, 0.0022) * fr)
        run = (1 - ss(0.0, 1.0, np.abs(x - gx - w1 * 0.02) / (gl * 0.38) + (fbm(p, (260, 260, 14), seed + 98, 2) - 0.5) * 2.4)) * (z < ez0 + gz) * ss(0.055, 0.0, ez0 + gz - z)
        bl = np.maximum(bl, run * fr * (dl > 1.15) * 0.9)
    if L.get("torn"):                                                       # cheek ripped open to the teeth
        tx, tz = L["torn"]; q = np.hypot((x - tx) / 0.021, (z - mouth[2] - tz) / 0.0125) + (n2 - 0.5) * 0.7 + (n3 - 0.5) * 0.35; fr = front & onhead
        hole = (1 - ss(0.72, 0.88, q)) * fr; rimw = np.maximum(rimw, g(q - 1.0, 0.13) * fr); bl = np.maximum(bl, (1 - ss(1.0, 1.7, q + (rag - 0.5) * 1.4)) * fr * 0.9)
    c = mix(c, (96, 52, 38), rimw * 0.6); c = mix(c, mix(solid((78, 20, 14), N), (26, 9, 8), ss(0.38, 0.62, n3)), core)
    thin = np.clip(1 - ss(0.35, 0.85, bl), 0, 1); c = mix(c, dried(N, n2, thin * 0.8), np.clip(bl, 0, 1) * 0.93)
    if L.get("bare"):                                                       # ribs, a bite in the shoulder, grime and old blood down the chest
        S3 = H["spine_03"]; chest = skin & (np.abs(x) < 0.17) & (z < neckz - 0.10) & (z > H["spine_02"][2] - 0.02)
        rib = np.sin((z - 0.45 * ax * np.where(y < S3[1], 1, -0.6) + w1 * 0.012) * 2 * np.pi / 0.031) * chest * ss(0.02, 0.06, ax) * (0.4 + 0.6 * ss(0.4, 0.6, n1)); c = mix(c, c * (0.62, 0.56, 0.52), np.clip(-rib, 0, 1) * 0.55); ribh = rib; front_ = nr[:, 1] < 0.1
        tor = skin & (ax < 0.20) & (z < neckz) & (z > H["pelvis"][2] - 0.1)
        dw = np.linalg.norm((p - (0.095, S3[1] - 0.09, neckz - 0.095)) * (1, 0.8, 1.35), axis=1) / 0.040 + (n2 - 0.5) * 1.0 + (n3 - 0.5) * 0.4
        bite = (1 - ss(0.62, 0.85, dw)) * tor * front_; core = np.maximum(core, bite); rimw = np.maximum(rimw, g(dw - 1.0, 0.14) * tor * front_)
        runb = tor * front_ * (1 - ss(0.6, 0.9, np.hypot((x - 0.095 - w1 * 0.05) / 0.045, (z - neckz + 0.20) / 0.13) + (fbm(p, (120, 120, 12), seed + 92, 3) - 0.5) * 2.2)) * (z < neckz - 0.09)
        soak = tor * front_ * (1 - ss(0.45, 0.8, np.hypot(x / 0.10, (z - neckz + 0.02) / 0.20) + (fbm(p, (70, 70, 14), seed + 93, 4) - 0.5) * 2.0)); bl = np.maximum(bl, np.maximum(runb, soak * 0.9))
        c = mix(c, (52, 40, 28), tor * ss(0.42, 0.66, fbm(p, (11, 11, 7), seed + 64, 4)) * 0.55)
    else: ribh = 0.0
    if L.get("bare"): c = mix(c, mix(solid((78, 20, 14), N), (26, 9, 8), ss(0.38, 0.62, n3)), core); thin = np.clip(1 - ss(0.35, 0.85, bl), 0, 1); c = mix(c, dried(N, n2, thin * 0.8), np.clip(bl, 0, 1) * 0.93)
    c = mix(c, mix(solid((62, 47, 31), N), (40, 30, 20), n2), (1 - ss(0.03, 0.42, z + (fbm(p, 22, seed + 66, 4) - 0.5) * 0.45)) * 0.85 * skin)
    # ---- dirt in patches and in every crease
    c = mix(c, (62, 48, 32), ss(0.50, 0.74, fbm(p, 18, seed + 60, 4)) * np.where(onhead, 0.45, 0.72) * skin); c = mix(c, (50, 38, 26), ss(0.75, 0.35, ao) * 0.35 * onhead)
    # ---- hair roots and stubble
    sc = mk[:, 0] * skin; hc = np.float32(L["hair"]); style = L["style"]; top = d["scalptop"]; cm = d["scalpmid"]; rnd = h3((p * 2600).astype(np.int32), seed)
    cov = ss(0.35, 0.75, sc + (n3 - 0.5) * 0.5 + (n2 - 0.5) * 0.3)
    if style == "balding": cov = cov * ss(top[2] - 0.030, top[2] - 0.060, z + (n2 - 0.5) * 0.03) * 0.9
    strand = fbm(p, (520, 520, 90), seed + 80, 2)
    c = mix(c, hc * (0.22 + 0.42 * strand)[:, None], cov * L["scalp"])
    jaw = onhead * ss(0.024, 0.010, z - mouth[2]) * ss(-0.085, -0.055, z - mouth[2]) * ss(H["head"][1] + 0.035, H["head"][1] - 0.01, y + 0.4 * np.clip(z - mouth[2], 0, 1)) * (1 - ss(0.3, 0.7, lips)) * (nr[:, 1] < 0.8)
    must = onhead * ss(0.9, 0.6, np.hypot(x / (lw * 1.15), (z - mouth[2] - 0.014) / 0.012)) * (z > mouth[2]) * (1 - ss(0.3, 0.7, lips))
    st = np.maximum(jaw, must) * L["stubble"]; c = mix(c, hc * 0.7, st * (0.30 + 0.62 * (rnd > 0.55)) * (0.6 + 0.6 * n2))
    brow = g(z - (ez0 + er * (1.55 + 0.30 * np.sin(np.clip((ax - 0.008) / 0.045, 0, 1) * 3.0)) + (n3 - 0.5) * 0.004), 0.0036) * ss(0.007, 0.013, ax) * (1 - ss(0.044, 0.053, ax)) * face * ss(0.22, 0.66, fbm(p, (700, 260, 420), seed + 85, 2))
    c = mix(c, hc * 0.75, np.clip(brow * L.get("brow", 1.0), 0, 1) * 0.72)
    c *= np.float32((0.93, 0.90, 0.85)) * (0.40 + 0.60 * ao ** 1.15)[:, None]
    # ---- eyes: clouded over, yellowed, shaded by the lid
    ec = np.where((np.linalg.norm(p - eyeL, axis=1) < np.linalg.norm(p - eyeR, axis=1))[:, None], eyeL, eyeR); v = p - ec
    gaze = np.array([0.10 * sd, 0, -0.12]) * er; ang = np.hypot(v[:, 0] - gaze[0], v[:, 2] - gaze[2]) / er; red = fbm(p, 420, seed + 7, 3)
    e = mix(solid((122, 104, 70), N), (100, 34, 24), ss(0.44, 0.62, red) * ss(0.42, 0.95, ang) * 0.85)
    ir = mix(solid(L["iris"], N), np.float32(L["iris"]) * 0.7, ss(0.35, 0.65, fbm(v / er, 9, seed, 2)))
    e = mix(e, ir, (1 - ss(0.36, 0.45, ang)) * 0.92); e = mix(e, (40, 36, 28), g(ang - 0.41, 0.045) * 0.8); e = mix(e, (50, 48, 40), (1 - ss(0.12, 0.22, ang)) * 0.8)
    e = e * (1 - 0.80 * ss(-0.12, 0.42, v[:, 2] / er) - 0.25 * ss(-0.35, -0.75, v[:, 2] / er) - 0.30 * ss(0.62, 1.05, np.abs(v[:, 0]) / er))[:, None]
    e = np.where((v[:, 1] > 0)[:, None], np.float32((60, 24, 18)), e); c = np.where((kind == 1)[:, None], e, c)
    # ---- teeth: brown, uneven, some missing; dark gums
    tk = (kind == 2) | (kind == 4); th = np.arctan2(x - mouth[0], (mouth[1] + 0.040) - y) * 0.034 / 0.0066 + (kind == 4) * 0.4; ti = np.floor(th).astype(np.int32); tf = np.abs(th - ti - 0.5) * 2
    rid = h3(np.stack([ti, (kind == 4) * 7, ti * 0], -1), seed + 200); zu = z - np.where(kind == 4, mouth[2], mouth[2])
    t = mix(solid((136, 112, 66), N), (70, 48, 26), ss(0.30, 0.75, rid * 0.6 + n3 * 0.4)); t = mix(t, (28, 16, 10), ss(0.72, 0.95, tf)); t = np.where((rid > 0.80)[:, None], np.float32((26, 10, 8)), t)
    t = mix(t, (92, 40, 32), 0.0 * tf); t = mix(t, (58, 14, 9), ss(0.46, 0.62, n2) * 0.8)
    c = np.where(tk[:, None], t * (0.45 + 0.55 * ao)[:, None], c); c = np.where((kind == 3)[:, None], np.float32((70, 30, 26)) * ((0.4 + 0.6 * n3) * (0.3 + 0.7 * ao))[:, None], c)
    if L.get("torn"):
        th2 = (x - tx) / 0.0068; row = np.abs(z - mouth[2] - tz) / 0.0065; tt = mix(solid((128, 104, 62), N), (22, 8, 7), np.clip(ss(0.55, 0.9, np.abs(th2 - np.floor(th2) - 0.5) * 2) + g(row, 0.16) + ss(0.95, 1.25, row), 0, 1))
        c = mix(c, mix(tt, (60, 14, 9), ss(0.45, 0.6, n3) * 0.7), hole)
    # ---- height, normal, roughness
    pore = fbm(p, 1100, seed + 13, 2)
    hgt = (pore * 0.00045 * onhead + fine * 0.00035 + n3 * 0.0010 + n2 * 0.0014 * onhead + vein * 0.0004 - core * 0.0030 + rimw * 0.0016 + cov * strand * 0.0020
           + ribh * 0.0022 + np.clip(bl, 0, 1) * (0.0004 + 0.0007 * n3) - cr * 0.0013 - knuck * 0.0005 - lips * crack * 0.0009 + body * 0.0007 + st * rnd * 0.0002 + brow * strand * 0.0004)
    if L.get("torn"): hgt = hgt - hole * 0.004
    hgt = np.where(kind == 1, 0, hgt); hgt = np.where(tk, -ss(0.6, 0.95, tf) * 0.0012, hgt)
    full = np.zeros((res * res, 3), np.float32)
    save(name + "_skin_diff", c, res, mask, 89)
    full[mask] = p; Nm = normal_from(hgt, full, mask, res)
    Image.fromarray(Nm[::-1].astype(np.uint8)).save(os.path.join(OUT, name + "_skin_nor.jpg"), quality=88, subsampling=0)
    rough = 0.70 + 0.16 * n3 - 0.10 * sock - 0.06 * cap - 0.26 * np.clip(bl + core, 0, 1) * ss(0.42, 0.62, n2) + 0.12 * cov + 0.1 * arm
    rough = np.where(kind == 1, 0.36, np.where(kind >= 2, 0.72, rough))
    save(name + "_skin_arm", np.stack([ss(0.0, 0.32, ao) * (0.70 + 0.30 * ao), rough, np.zeros_like(ao)], -1) * 255, res, mask, 88, 2)


def paint_cloth(name, d, L, seed):
    pos = d["cloth_pos"]; res = pos.shape[0]; pf = pos.reshape(-1, 3); mask = np.abs(pf).sum(1) > 1e-6; H = dict(zip(d["bones"], d["heads"]))
    p = pf[mask]; N = len(p); ao = np.clip(d["cloth_ao"].reshape(-1, 1)[mask][:, 0].astype(np.float32), 0, 1); gm = np.rint(d["cloth_mask"].reshape(-1, 3)[mask][:, 0]); hem = d["cloth_mask"].reshape(-1, 3)[mask][:, 1].astype(np.float32)
    nr = d["cloth_nrm"].reshape(-1, 3)[mask].astype(np.float32); x, y, z = p.T; ax = np.abs(x); waist = float(d["waist"]); nk = H["neck_01"]; hd = hem * 0.2
    n1 = fbm(p, 8, seed + 1); n2 = fbm(p, 40, seed + 2); n3 = fbm(p, 200, seed + 4, 2); w1 = fbm(p, 60, seed + 5, 2) - 0.5
    sh, tr, bo, col, be, stp, sk, bu = [gm == k for k in range(1, 9)]; tee = gm == 10
    front, back = nr[:, 1] < -0.15, nr[:, 1] > 0.15
    c = np.zeros((N, 3), np.float32); h = np.zeros(N, np.float32); rough = np.full(N, 0.93, np.float32); metal = np.zeros(N, np.float32)
    stitch = np.zeros(N, np.float32); seam = np.zeros(N, np.float32)
    # ---- garment space: round the trunk / along it, or round the arm / along it
    yc = H["spine_03"][1]; U = np.arctan2(x, -(y - yc)) * 0.155; V = z.copy(); q1 = np.full(N, -1.0, np.float32)
    for s in "lr":
        A, B, C = H[f"upperarm_{s}"], H[f"lowerarm_{s}"], H[f"hand_{s}"]; d1 = (B - A) / np.linalg.norm(B - A); d2 = (C - B) / np.linalg.norm(C - B)
        a1 = (p - A) @ d1; a2 = (p - B) @ d2; low = a2 > 0; side = (x * A[0] > 0) & ((a1 > 0.012) | low) & (ax > abs(A[0]) * 0.8); al = np.where(low, np.linalg.norm(B - A) + a2, a1)
        rel = np.where(low[:, None], p - B - a2[:, None] * d2, p - A - a1[:, None] * d1); e1 = np.cross(d1, (0, 1, 0)); e1 /= np.linalg.norm(e1); e2 = np.cross(d1, e1)
        q1 = np.where(side, al, q1); U = np.where(side, np.arctan2(rel @ e1, rel @ e2) * 0.055, U); V = np.where(side, -al, V)
        seam = np.maximum(seam, g(a1 - 0.012 - w1 * 0.004, 0.0022) * (x * A[0] > 0) * (sh))                       # armhole
    sleeve = q1 > 0; weave = 0.5 + 0.25 * np.sin(U * 2600) + 0.25 * np.sin(V * 2600)
    # ---- shirt
    cs = solid(L["shirt"], N); torso = (sh & ~sleeve)
    if L["plaid"]:
        P0 = 0.058; fu = np.abs(((U + w1 * 0.003) / P0) % 1 - 0.5) * 2; fv = np.abs(((V + w1 * 0.003) / P0) % 1 - 0.5) * 2
        cs = mix(cs, L["shirt2"], (ss(0.52, 0.56, fu) + ss(0.52, 0.56, fv)) * 0.40); cs = mix(cs, (150, 128, 92), np.maximum(fu < 0.055, fv < 0.055) * 0.42)
    else: cs = mix(cs, L["shirt2"], ss(0.38, 0.66, n1) * 0.7)
    shc = sh | col; c = np.where(shc[:, None], cs, c)
    band = torso & front; pl = g(ax - 0.0165, 0.0011) * band; stitch = np.maximum(stitch, g(ax - 0.0135, 0.0009) * band)
    if not L.get("vest"): h += np.where(band, ss(0.0175, 0.0160, ax) * 0.0016, 0)
    seam = np.maximum(seam, pl * 0.8)
    yoke = g(z - (nk[2] - 0.105) - w1 * 0.003, 0.0014) * torso * back; seam = np.maximum(seam, yoke); seam = np.maximum(seam, g(z - (nk[2] - 0.050) + 0.12 * (ax - 0.08), 0.0014) * torso * front * (ax > 0.045))
    seam = np.maximum(seam, g(y - yc - 0.01, 0.0016) * torso * (nr[:, 0] * np.sign(x) > 0.6) * 0.8)
    if L.get("pocket"): pr = np.maximum(np.abs(x - 0.085) / 0.047, np.abs(z - (nk[2] - 0.20)) / 0.055); stitch = np.maximum(stitch, (np.abs(pr - 0.93) < 0.02) * band); seam = np.maximum(seam, (np.abs(pr - 1) < 0.022) * band * 1.0); h += (pr < 1) * band * 0.0012
    vest = np.zeros(N, bool); vedge = np.zeros(N, np.float32)
    if L.get("vest"):                                                            # waistcoat worn open over the shirt
        op = 0.020 + 0.50 * np.clip(z - (nk[2] - 0.20), 0, 1) + 0.18 * np.clip(waist + 0.06 - z, 0, 1)
        nearneck = np.hypot(x, y - nk[1]) < 0.088
        vest = torso & ~nearneck & ~(front & (ax < op)); ve = np.where(front, ax - op, 1.0); vedge = g(ve - 0.001, 0.0022) * vest
        c = mix(c, mix(solid(L["vest"], N), np.float32(L["vest"]) * 0.68, ss(0.4, 0.65, n2)), vest * 1.0); h += vest * 0.0022; stitch = np.maximum(stitch, g(ve - 0.007, 0.0010) * vest); seam = np.maximum(seam, vedge)
        zz = z - (waist + 0.05); pk = np.maximum(np.abs(ax - 0.105) / 0.042, np.abs(zz) / 0.010); seam = np.maximum(seam, (np.abs(pk - 1) < 0.10) * vest * front)
    # buttons, a couple of them gone
    zt = nk[2] - 0.075; bz = (zt - z) / 0.082; bi = np.floor(bz + 0.5); bx = 0.0 if not L.get("vest") else 1.0
    bxo = x if not bx else x - (0.020 + 0.012 + 0.50 * np.clip((zt - bi * 0.082) - (nk[2] - 0.20), 0, 1)); br = np.hypot(bxo, (bz - bi) * 0.082) / 0.0062
    has = band & (bi >= 0) & (bi < 6) & (h3(np.stack([bi.astype(np.int32)] * 3, -1), seed + 9) > 0.28); btn = (br < 1) & has
    c = np.where(btn[:, None], mix(solid(L.get("button", (120, 104, 78)), N), (34, 26, 20), np.clip(g(br - 0.92, 0.12) + (np.hypot(np.abs(bxo) - 0.0016, (np.abs((bz - bi) * 0.082) - 0.0016)) < 0.0009), 0, 1)), c); h += np.where(btn, 0.0020 - 0.0006 * g(br, 0.5), 0); seam = np.maximum(seam, g(br - 1.12, 0.12) * has * 0.7)
    if name == "woman":                                                          # small faded flowers
        q = np.stack([U, V, U * 0], -1); f1, _, fid = worley(q, 34, seed + 15); fl = ((f1 < 0.17 + 0.05 * np.sin(fid * 40)) & (fid > 0.35) & sh); c = mix(c, mix(solid((112, 62, 56), N), (92, 90, 58), (fid > 0.7) * 1.0), fl * 0.6)
    # ---- trousers
    c = np.where(tr[:, None], mix(solid(L["trousers"], N), np.float32(L["trousers"]) * 0.72, ss(0.36, 0.66, n1 * 0.5 + n2 * 0.5)), c)
    for s in "lr":
        A, B, C = H[f"thigh_{s}"], H[f"calf_{s}"], H[f"foot_{s}"]; sgx = np.sign(A[0]); tt = np.clip((z - B[2]) / (A[2] - B[2]), 0, 1); t2 = np.clip((z - C[2]) / (B[2] - C[2]), 0, 1)
        cy = np.where(z > B[2], B[1] + (A[1] - B[1]) * tt, C[1] + (B[1] - C[1]) * t2); cx = np.where(z > B[2], B[0] + (A[0] - B[0]) * tt, C[0] + (B[0] - C[0]) * t2); on = tr & (x * sgx > 0)
        sm = g(y - cy - 0.006 - w1 * 0.003, 0.0016) * on; outer = (x - cx) * sgx > 0; seam = np.maximum(seam, sm * np.where(outer, 1, 0.8)); stitch = np.maximum(stitch, g(y - cy - 0.012 - w1 * 0.003, 0.0009) * on * outer)
        kn = g(np.linalg.norm((p - B) * (1, 0.4, 0.8), axis=1), 0.085) * on * front; c = mix(c, c * 1.25 + 14, kn * 0.55 * ss(0.35, 0.6, n2))
        if L.get("patch") == s:
            pr = np.maximum(np.abs(x - cx + 0.004 + w1 * 0.004) / 0.052, np.abs(z - B[2] - 0.03 + w1 * 0.004 + (x - cx) * 0.12) / 0.062); pin = on & front & (pr < 1)
            c = mix(c, mix(solid(L["patchcol"], N), np.float32(L["patchcol"]) * 0.7, ss(0.4, 0.6, n2)), pin * 0.92); h += pin * 0.0018; seam = np.maximum(seam, (np.abs(pr - 1) < 0.025) * on * front); stitch = np.maximum(stitch, (np.abs(pr - 0.90) < 0.022) * on * front * (np.sin((x + z) * 900) > -0.2) * 1.4)
    fly = tr & front & (z > waist - 0.17); seam = np.maximum(seam, g(x, 0.0014) * fly); stitch = np.maximum(stitch, g(poly2(x, z, [(0.024, waist), (0.024, waist - 0.09), (0.014, waist - 0.125), (0.0, waist - 0.14)]), 0.0010) * fly)
    pk = poly2(ax, z, [(0.070, waist - 0.02), (0.090, waist - 0.075), (0.150, waist - 0.095)]); seam = np.maximum(seam, g(pk, 0.0018) * fly); stitch = np.maximum(stitch, g(pk - 0.007, 0.0010) * fly)
    rr = np.maximum(np.abs(ax - 0.090) / 0.055, np.abs(z - (waist - 0.150)) / 0.062); bk = tr & back; seam = np.maximum(seam, (np.abs(rr - 1) < 0.028) * bk); stitch = np.maximum(stitch, (np.abs(rr - 0.92) < 0.018) * bk); h += (rr < 1) * bk * 0.0010
    seam = np.maximum(seam, g(z - (waist - 0.032), 0.0018) * tr)
    # ---- skirt
    ang = np.arctan2(x, -(y - H["pelvis"][1])); c = np.where(sk[:, None], mix(solid(L.get("skirt", (70, 56, 48)), N), np.float32(L.get("skirt", (70, 56, 48))) * 0.6, ss(0.4, 0.66, fbm(p, (30, 30, 6), seed + 17))), c)
    seam = np.maximum(seam, g(z - (waist - 0.020), 0.0022) * sk); h += sk * (np.abs(np.sin(ang * 26 + n1 * 2)) ** 0.7) * 0.004 * ss(waist - 0.30, waist - 0.03, z); 
    # ---- hems and cuffs
    cl = (sh & ~btn) | tr | sk; stitch = np.maximum(stitch, g(hd - 0.021 - w1 * 0.004, 0.0011) * cl); seam = np.maximum(seam, g(hd - 0.024 - w1 * 0.004, 0.0012) * cl * 0.6)
    c *= np.where(bo | be | bu | tee, 1, (0.72 + 0.34 * n2 + 0.22 * (n3 - 0.5)) * (0.93 + 0.14 * weave))[:, None]
    # ---- leather: boots, belt; braces of webbing
    lea = bo | be; lc = np.where(bo[:, None], np.float32(L["boots"]), np.float32((58, 38, 24)))
    a, b, _ = worley(p + w1[:, None] * 0.01, 160, seed + 31); crk = (1 - ss(0, 0.16, b - a))
    c = np.where(lea[:, None], lc * (0.62 + 0.75 * n2)[:, None], c); scuff = ss(0.56, 0.74, fbm(p, 60, seed + 33, 4)) * lea; c = mix(c, np.float32(L["boots"]) * 1.0 + (52, 44, 34), scuff * 0.55); h += lea * (n3 * 0.0005 - crk * 0.00055); rough = np.where(lea, 0.50 + 0.22 * n2 + 0.2 * scuff, rough)
    for s in "lr":
        F = H[f"foot_{s}"]; f = (H[f"ball_{s}"] - F)[:2]; f = f / np.linalg.norm(f); lat = np.array([-f[1], f[0]]); on = bo & (x * F[0] > 0); fw = (p[:, :2] - F[:2]) @ f; lt = (p[:, :2] - F[:2]) @ lat
        sole = on & (z < 0.0225); c = np.where(sole[:, None], np.float32((36, 29, 23)) * (0.6 + 0.8 * n2)[:, None], c); rough = np.where(sole, 0.88, rough)
        c = mix(c, (8, 7, 6), on * (z < 0.013) * g(fw - 0.022, 0.017) * (nr[:, 2] < 0.6) * 0.95)                          # gap before the heel
        for k in (0.006, 0.013): c = mix(c, (14, 11, 9), g(z - k, 0.0012) * sole * (fw < 0.005) * 0.8)            # heel layers
        c = mix(c, (150, 122, 78), g(z - 0.0205, 0.0014) * on * (np.sin(np.arctan2(lt, fw - 0.05) * 95) > -0.1) * 0.55)      # welt stitching
        seam = np.maximum(seam, g(z - 0.0255, 0.0016) * on); fn = (nr[:, :2] @ f); upf = on & (z > 0.028) & ((fn > 0.20) | (nr[:, 2] > 0.35)) & (fw > 0.005)
        cap_ = g(fw - 0.128 + lt ** 2 * 6, 0.0014) * on * (z > 0.025); seam = np.maximum(seam, cap_); stitch = np.maximum(stitch, g(fw - 0.124 + lt ** 2 * 6, 0.0009) * on * (z > 0.025))
        fl = np.clip(z - 0.05, 0, 1) + np.clip(0.105 - fw, 0, 1) * 0.75; tong = upf & (fl > 0.012) & (np.abs(lt) < 0.024)
        c = mix(c, c * 0.55, tong * (np.abs(lt) < 0.0125) * 0.8); h -= tong * (np.abs(lt) < 0.0125) * 0.0022; seam = np.maximum(seam, g(np.abs(lt) - 0.0130, 0.0011) * tong)
        PT = 0.021; fr = (fl / PT) % 1; la = np.minimum(np.abs(lt - 0.017 * (2 * fr - 1)), np.abs(lt + 0.017 * (2 * fr - 1))) * 0.80
        lace = (1 - ss(0.0016, 0.0024, la)) * tong * (np.abs(lt) < 0.0185); c = mix(c, (104, 86, 58), lace * 0.9); h += lace * 0.0022; rough = np.where(lace > 0.5, 0.9, rough); c = mix(c, c * 0.35, (g(la - 0.0034, 0.0011) * tong * (np.abs(lt) < 0.019)) * 0.8)
        ey = np.hypot(np.abs(lt) - 0.0185, (np.minimum(fr, 1 - fr)) * PT * 0.8); c = mix(c, (112, 96, 62), (np.abs(ey - 0.0026) < 0.0009) * tong * 0.9); c = mix(c, (8, 6, 5), (ey < 0.0017) * tong)
        cre = on * g(z - 0.095, 0.022) * (np.sin((z + 0.25 * np.abs(lt) + w1 * 0.012) * 2 * np.pi / 0.0125) ** 4) + on * g(fw - 0.092, 0.013) * (z > 0.03) * (np.sin((fw + w1 * 0.01 + lt * 0.15) * 2 * np.pi / 0.0085) ** 4) * 0.7
        h -= cre * 0.0028; c = mix(c, c * 0.5, cre * 0.6); bseam = g(lt * 1.0, 0.0018) * on * (fn < -0.4) * (z > 0.03); seam = np.maximum(seam, bseam)
        tpz = F[2] + 0.175; seam = np.maximum(seam, g(z - (tpz - 0.012), 0.0014) * on); vamp = on * g(fw - 0.018 - (0.10 - z) * 0.35, 0.0014) * (z > 0.025) * (z < 0.13); seam = np.maximum(seam, vamp); stitch = np.maximum(stitch, on * g(fw - 0.022 - (0.10 - z) * 0.35, 0.0009) * (z > 0.025) * (z < 0.13))
    c = np.where(stp[:, None], mix(solid((78, 64, 46), N), (40, 34, 28), (np.abs(np.sin(ax * 520)) < 0.35) * 0.6) * (0.7 + 0.6 * n2)[:, None], c)
    if be.any():
        bzc = (z[be].max() + z[be].min()) / 2; stitch = np.maximum(stitch, be * g(np.abs(z - (waist - 0.0115 + 0.10 * (y - H["pelvis"][1] - 0.02))) - 0.0145, 0.0011) * 0.6); seam = np.maximum(seam, g((np.abs(ang) * 0.15) % 0.028 - 0.014, 0.0016) * be * front * (np.abs(z - bzc) < 0.0025) * (ax < 0.12) * 1.2)
    if bu.any():
        q = p[bu]; c0 = np.median(q, 0); rr = np.maximum(np.abs(x - c0[0]) / 0.027, np.abs(z - c0[2]) / 0.024); ring = bu & (rr > 0.66); pin = bu & (np.abs(z - c0[2]) < 0.003) & (x > c0[0] - 0.02)
        c = np.where(bu[:, None], np.float32((30, 20, 14)), c); c = np.where((ring | pin)[:, None], mix(solid((112, 98, 70), N), (70, 40, 24), ss(0.4, 0.6, n3)), c); metal = np.where(ring | pin, 0.7, metal); rough = np.where(bu, 0.45, rough); h += (ring | pin) * 0.002
    # ---- shade the seams, then years of wear
    dash = np.sin((U + V * 1.0) * 1500) > -0.35
    c = mix(c, c * 0.42, np.clip(seam, 0, 1) * 0.85); c = mix(c, c * 1.35 + np.float32(L.get("thread", (46, 38, 26))), np.clip(stitch, 0, 1) * dash * 0.75); h += -np.clip(seam, 0, 1) * 0.0016 + np.clip(stitch, 0, 1) * dash * 0.0005
    c = mix(c, (92, 74, 50), ss(0.44, 0.74, fbm(p, 10, seed + 61)) * 0.42 * ~bu)                                                  # sweat and grime
    grm = np.clip(g(z - nk[2], 0.05) * shc * 0.5 + ss(0.5, 0.8, fbm(p, 24, seed + 63)) * 0.5, 0, 1); c = mix(c, (54, 43, 31), grm * 0.6 * ~bu)
    ml = np.where(bo, 0.10, 0.52 if not sk.any() else 0.66); mud = np.clip((1 - ss(0.10, 1.0, z / ml + (fbm(p, (26, 26, 12), seed + 65, 4) - 0.5) * 1.5)), 0, 1)
    mudc = mix(solid((74, 57, 38), N), (46, 34, 23), ss(0.35, 0.65, n2)); c = mix(c, mudc, mud * np.where(bo, 0.78, 0.88)); rough = np.where(lea, rough + mud * 0.35, rough); h += mud * n3 * 0.0012
    if tr.any():
        for s in "lr": c = mix(c, mudc, g(np.linalg.norm((p - H[f"calf_{s}"] - (0, -0.05, 0.02)) * (1, 0.6, 0.8), axis=1), 0.075) * ss(0.36, 0.6, n2) * 0.75 * tr)
    # ---- blood soaked in from the mouth down, wiped cuffs, a few splashes
    sd = L["side"]; dn = np.hypot((x - 0.02 * sd) / 0.080, np.where(z > nk[2] - 0.07, (z - nk[2] + 0.07) * 2.0, (nk[2] - 0.07 - z)) / (0.23 * L["blood"])); up = shc | stp
    bl = (1 - ss(0.62, 0.86, dn + (fbm(p, (26, 26, 11), seed + 71, 5) - 0.5) * 1.5)) * front * up
    bl = np.maximum(bl, sleeve * sh * (1 - ss(0.02, 0.085, hd + (n2 - 0.5) * 0.12)) * 0.8)
    big, _, bid = worley(p + w1[:, None] * 0.05, 5.0, seed + 77); bl = np.maximum(bl, (1 - ss(0.10, 0.19, big + (n2 - 0.5) * 0.28)) * (bid > 0.70) * 0.85 * ~bo)
    s1, _, sid = worley(p * (1, 1, 0.55), 62, seed + 79); bl = np.maximum(bl, (s1 < 0.06 + 0.22 * sid ** 3) * (sid > 0.4) * front * ss(0.56, 0.66, fbm(p, 6, seed + 78)) * 0.85)
    edge = g(bl - 0.45, 0.22); c = mix(c, mix(dried(N, n2, 0.25 * (1 - ss(0.4, 0.9, bl))), (30, 12, 8), edge * 0.5), np.clip(bl, 0, 1) * 0.86 * ~bu * ~tee); rough = rough - 0.18 * np.clip(bl, 0, 1) * ss(0.45, 0.6, n1)
    c *= 1.10 * (0.42 + 0.58 * ao)[:, None]
    fold = fbm(p, (26, 26, 11), seed + 81, 3); fold2 = np.abs(fbm(p, (55, 55, 24), seed + 83, 2) - 0.5) * 2
    soft = shc | tr | sk; h += np.where(soft, fold * 0.013 + (1 - fold2) * 0.004 + weave * 0.0002 + n3 * 0.0007, 0) * np.where(col, 0.35, 1); c *= np.where(soft, 0.80 + 0.40 * fold, 1)[:, None]
    # ---- frayed hems, long rips and a few holes
    fra = np.clip(fbm(p, (38, 38, 15), seed + 101, 4) - 0.36, 0, 1) * 1.6; rip = np.abs(fbm(p, (19, 19, 5), seed + 103, 3) - 0.5); thread = vn(p, (900, 900, 60), seed + 105); tb = L.get("tear", 1.0)
    keep = ss(0.0, 0.05, (hem - 0.03) - fra * tb + (thread - 0.5) * 0.10); keep *= 1 - ss(0.012, 0.004, rip) * ss(0.62, 0.68, fbm(p, 7, seed + 107)) * tb; keep *= 1 - ss(0.675, 0.695, fbm(p, 15, seed + 109, 4) + (thread - 0.5) * 0.03)
    can = sh | tr | sk; keep = np.where(can & ~btn, keep, 1); c = mix(c, c * 0.55, np.clip(1 - ss(0.0, 0.12, hem - fra * tb), 0, 1) * can)
    # ---- teeth: long and short, brown at the gum, two or three missing
    r0, r1, l0, l1 = d["teethz"]; low = tee & (z < (r1 + l1) / 2); arc = x * (1 + 60 * x * x) / np.where(low, 0.0056, 0.0070) + np.where(low, 0.5, 0); ti = np.floor(arc).astype(np.int32); tf = np.abs(arc - ti - 0.5) * 2
    rid = h3(np.stack([ti, low * 7, ti * 0], -1), seed + 200); ri2 = h3(np.stack([ti, low * 5, ti * 0 + 3], -1), seed + 201); k = np.where(low, (z - l0) / (l1 - l0), (z - r0) / (r1 - r0)); gum = 0.40 + 0.10 * tf ** 2 + 0.1 * (ri2 - 0.5)
    tc = mix(solid((150, 126, 78), N), (82, 56, 30), np.clip(rid * 0.7 + 0.5 * n3 - 0.15 + 0.5 * (1 - ss(gum, gum + 0.25, k)), 0, 1)); tc = mix(tc, (30, 18, 12), ss(0.66, 0.98, tf)); tc = mix(tc, (56, 14, 9), ss(0.50, 0.64, fbm(p, 260, seed + 203, 3)) * 0.75)
    tc = mix(mix(solid((74, 34, 28), N), (40, 12, 10), n3), tc, ss(gum - 0.03, gum + 0.03, k)); c = np.where(tee[:, None], tc * (0.55 + 0.45 * ao)[:, None], c); rough = np.where(tee, 0.55, rough); h = np.where(tee, -ss(0.5, 1.0, tf) * 0.0014 * (k > gum) + n3 * 0.0002, h)
    tip = 0.74 + 0.26 * ri2 - 0.10 * tf ** 4 + (n3 - 0.5) * 0.08; tcut = (k < np.where(rid > 0.80, gum + 0.02 + 0.14 * (ri2 > 0.6), tip)) & ((tf < 0.93) | (k < gum + 0.12)); keep = np.where(tee, tcut, keep)
    im = np.zeros((res * res, 4), np.float32); im[mask, :3] = c; im[mask, 3] = keep * 255; im = im.reshape(res, res, 4)
    full = np.zeros((res * res, 3), np.float32); full[mask] = p; nm = normal_from(h, full, mask, res)
    arm = np.zeros((res * res, 3), np.float32); arm[mask] = np.stack([0.60 + 0.40 * ao, np.clip(rough, 0.2, 1), metal], -1) * 255; arm = arm.reshape(res, res, 3)
    # ---- hair strands: 16 columns, root at row 0
    sr = int(round(float(d["strip"]) * res)) - 1; cw = res // 16; rng = np.random.default_rng(seed + 500); hc = np.float32(L["hair"]); tt = np.linspace(0, 1, sr)[:, None]; xx = (np.arange(cw) + 0.5)[None] / cw
    for k in range(16):
        al = np.zeros((sr, cw), np.float32); cc = np.tile(hc * 0.55, (sr, cw, 1)); hh = np.zeros((sr, cw), np.float32); longh = k >= 8; ns = 26 if not longh else 32
        for j in range(ns):
            x0 = rng.uniform(0.07, 0.93); x1 = np.clip(x0 + rng.normal(0, 0.10 if not longh else 0.16), 0.05, 0.95); ln = rng.uniform(0.30, 1.0) ** (0.8 if not longh else 0.45); wv = rng.normal(0, 0.020) * (1.6 if longh else 1); fq = rng.uniform(4, 11); ph = rng.uniform(0, 6)
            if longh and j % 3 == 0: x1 = 0.5 + (x1 - 0.5) * 0.35                                                       # clumps together
            xc = x0 + (x1 - x0) * tt ** 1.2 + wv * np.sin(tt * fq + ph) * tt; wd = (1.75 if longh else 1.45) / cw * (1.15 - 0.6 * tt / ln) * rng.uniform(0.7, 1.4); q = np.abs(xx - xc) / np.maximum(wd, 1e-4)
            on = np.clip(1.6 - q, 0, 1) * (tt < ln); shd = rng.choice([0.45, 0.7, 0.9, 1.1, 1.3]) * rng.uniform(0.85, 1.15) * (0.45 + 0.65 * tt) * (1.0 + 0.22 * np.clip(1 - q, 0, 1)); hu = hc * (1 if rng.random() > L.get("grey", 0.1) else 1.45)
            m = on > np.maximum(al * 0.6, 0.05); cc = np.where(m[..., None], hu * shd[..., None], cc); hh = np.where(m, np.clip(1 - q, 0, 1) + rng.random(), hh); al = np.maximum(al, on)
        al *= ss(0.0, 0.04, np.minimum(xx, 1 - xx)); r0 = slice(0, sr); cs_ = slice(k * cw, (k + 1) * cw)
        im[r0, cs_, :3] = cc * (0.85 + 0.3 * rng.random()); im[r0, cs_, 3] = np.clip(al * 1.25, 0, 1) * 255
        gx = np.gradient(hh, axis=1) * 0.9; nn = np.stack([-gx, gx * 0, np.ones_like(gx)], -1); nn /= np.linalg.norm(nn, axis=2, keepdims=True); nm[r0, cs_] = (nn * 0.5 + 0.5) * 255; arm[r0, cs_, 0] = (0.52 + 0.40 * tt) * (0.75 + 0.25 * np.clip(hh, 0, 1)) * 255; arm[r0, cs_, 1:] = (0.97 * 255, 0.18 * 255)
    im[:sr, :, :3] = im[:sr, :, :3]
    Image.fromarray(np.clip(im[::-1], 0, 255).astype(np.uint8)).save(os.path.join(OUT, name + "_cloth_diff.webp"), quality=86, exact=True, method=4)
    Image.fromarray(nm[::-1].astype(np.uint8)).save(os.path.join(OUT, name + "_cloth_nor.jpg"), quality=86, subsampling=0)
    Image.fromarray(np.clip(arm[::-1], 0, 255).astype(np.uint8)).resize((res // 2, res // 2), Image.BOX).save(os.path.join(OUT, name + "_cloth_arm.jpg"), quality=84)


def paint(name):
    d = np.load(os.path.join(WORK, name + "_maps.npz")); L = LOOK[name]; seed = int(d["seed"]); part = sys.argv[4] if len(sys.argv) > 4 else "both"
    if part != "cloth": paint_skin(name, d, L, seed)
    if part != "skin": paint_cloth(name, d, L, seed)
    print("PAINTED", name)


for n in LOOK:
    if WHICH in ("all", n) and os.path.exists(os.path.join(WORK, n + "_maps.npz")): paint(n)
