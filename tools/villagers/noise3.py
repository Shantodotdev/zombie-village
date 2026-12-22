"""Fast 3D noise on baked position maps, plus the small image helpers paint.py uses (from tools/zombies/paint_humans.py)."""
import os, ctypes, subprocess, hashlib, tempfile
import numpy as np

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

    so = os.path.join(tempfile.gettempdir(), "_noise_%s.so" % hashlib.md5(C_SRC.encode()).hexdigest()[:8])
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


def slopes(h, pos, mask, res):
    """Tangent-plane slopes of a height field (metres) painted over a position map."""
    H = np.zeros(res * res, np.float32); H[mask] = h; H = H.reshape(res, res); P = pos.reshape(res, res, 3); m = mask.reshape(res, res)
    du = np.linalg.norm(np.roll(P, -1, 1) - P, axis=2); dv = np.linalg.norm(np.roll(P, -1, 0) - P, axis=2); mpt = np.median(du[m]) + 1e-7
    lu = np.clip(du, mpt * 0.4, mpt * 2.5); lv = np.clip(dv, mpt * 0.4, mpt * 2.5); ok = m & np.roll(m, 1, 0) & np.roll(m, -1, 0) & np.roll(m, 1, 1) & np.roll(m, -1, 1)
    gu = np.where(ok, (np.roll(H, -1, 1) - np.roll(H, 1, 1)) / (2 * lu), 0); gv = np.where(ok, (np.roll(H, -1, 0) - np.roll(H, 1, 0)) / (2 * lv), 0)
    return np.clip(gu, -1.6, 1.6), np.clip(gv, -1.6, 1.6)


def encode(gu, gv, base=None):
    """Slopes (optionally on top of a baked tangent normal) -> 0..255 normal map."""
    n = np.stack([-gu, -gv, np.ones_like(gu)], -1)
    if base is not None: b = base / np.maximum(base[..., 2:3], 0.25); n[..., :2] += b[..., :2]
    n /= np.linalg.norm(n, axis=2, keepdims=True); return (n * 0.5 + 0.5) * 255


def poly2(x, z, pts):
    """Distance in the x/z plane to a polyline."""
    d = np.full(len(x), 9.0, np.float32)
    for (ax, az), (bx, bz) in zip(pts[:-1], pts[1:]):
        ex, ez = bx - ax, bz - az; t = np.clip(((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez + 1e-12), 0, 1)
        d = np.minimum(d, np.hypot(x - ax - ex * t, z - az - ez * t))
    return d


def g(d, w): return np.exp(-(d / w) ** 2)


def solid(col, n): return np.tile(np.float32(col), (n, 1))


