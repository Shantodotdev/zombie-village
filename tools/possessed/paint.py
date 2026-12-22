"""
The possessed woman, stage 4: her skin, eyes, teeth and nails painted from the baked maps (plain numpy).
  python3 tools/possessed/paint.py <work> <out dir>
"""
import os, sys
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, os.path.join(HERE, "..", "villagers"))
from noise3 import fbm, vn, worley, ss, mix, slopes, encode

WORK, OUT = sys.argv[1], sys.argv[2]; os.makedirs(OUT, exist_ok=True)
z = np.load(f"{WORK}/skin_maps.npz"); RES = z["pos"].shape[0]; on = (np.abs(z["pos"]).max(2) > 1e-6).ravel(); baked = np.abs(z["normal"]).max(2) > .1
f32 = lambda k: z[k].astype(np.float32).reshape(RES * RES, -1)[on]
P = f32("pos"); N = f32("nrm"); K = f32("kind"); kind = np.rint(K[:, 0]).astype(int); tone = K[:, 1]
skinpx = baked.ravel()[on]; ao = np.where(skinpx, f32("ao")[:, 0], f32("ao_low")[:, 0]); aolow = f32("ao_low")[:, 0]
root_ = sum(np.exp(-(np.linalg.norm(P - h, axis=1) / .13) ** 2) for b, h in zip(z["bones"], z["heads"]) if str(b).startswith("thigh")); ao = ao + (1 - ao) * np.clip(root_, 0, 1) * .65          # the groin is wide open in the way she stands
bone, hollow, _ = f32("m1").T; tear, knuckle, socket = f32("m2").T; cav, lips, scalp = f32("m3").T
HB = {str(b): h for b, h in zip(z["bones"], z["heads"])}; mouth, half, tall = z["mouth"], float(z["half"]), float(z["tall"])
X, Y, Zz = P.T; ax = np.abs(X); n = len(P)
face = ss(1.37, 1.41, Zz) * ss(-.035, -.06, Y)
F = lambda f, s=0, o=4: fbm(P, f, s, o)
C = np.zeros((n, 3), np.float32); R = np.full(n, .58, np.float32); H = np.zeros(n, np.float32)
c3 = lambda *a: np.array(a, np.float32)


def lay(col, k):
    global C
    C = mix(C, c3(*col) if np.ndim(col) == 1 else col, np.clip(k, 0, 1))


def tubes(P, seg):
    """How deep every pixel lies in the nearest vein (0..1), and how thick that is: a grid search in C."""
    import ctypes, subprocess, tempfile, hashlib
    src = r"""
#include <math.h>
#include <stdlib.h>
#include <string.h>
void run(const float*p,long n,const float*s,long m,float c,float*o){int B=1<<20;int*head=malloc(B*sizeof(int));memset(head,-1,B*sizeof(int));long cap=m*40;int*nx=malloc(cap*sizeof(int)),*id=malloc(cap*sizeof(int));long k=0;
#define HS(x,y,z) ((unsigned)((x)*73856093u^(y)*19349663u^(z)*83492791u)&(B-1))
 for(long i=0;i<m;i++){const float*q=s+8*i;float r=q[6]*2.2f;int a[3],b[3];for(int d=0;d<3;d++){float l=fminf(q[d],q[3+d])-r,h=fmaxf(q[d],q[3+d])+r;a[d]=(int)floorf(l/c);b[d]=(int)floorf(h/c);}
  for(int x=a[0];x<=b[0];x++)for(int y=a[1];y<=b[1];y++)for(int z=a[2];z<=b[2];z++){if(k>=cap)break;unsigned h=HS(x,y,z);id[k]=i;nx[k]=head[h];head[h]=k++;}}
#pragma omp parallel for num_threads(4) schedule(static)
 for(long i=0;i<n;i++){const float*q=p+3*i;float best=0;unsigned h=HS((int)floorf(q[0]/c),(int)floorf(q[1]/c),(int)floorf(q[2]/c));for(int e=head[h];e>=0;e=nx[e]){const float*g=s+8*id[e];float d[3],w[3],dd=0,wd=0;for(int j=0;j<3;j++){d[j]=g[3+j]-g[j];w[j]=q[j]-g[j];dd+=d[j]*d[j];wd+=w[j]*d[j];}
   float t=dd>0?wd/dd:0;t=t<0?0:t>1?1:t;float r=0;for(int j=0;j<3;j++){float x=w[j]-t*d[j];r+=x*x;}r=sqrtf(r)/(g[6]*2.2f);if(r<1){float v=(1-r*r);v=v*v*(.45f+.55f*g[7]);if(v>best)best=v;}}o[i]=best;}
 free(head);free(nx);free(id);}
"""
    so = os.path.join(tempfile.gettempdir(), "_tubes_%s.so" % hashlib.md5(src.encode()).hexdigest()[:8])
    if not os.path.exists(so): subprocess.run(["gcc", "-O3", "-ffast-math", "-march=native", "-fopenmp", "-shared", "-fPIC", "-x", "c", "-", "-o", so, "-lm"], input=src.encode(), check=True)
    P, seg = np.ascontiguousarray(P, np.float32), np.ascontiguousarray(seg, np.float32); o = np.zeros(len(P), np.float32); q = lambda a: a.ctypes.data_as(ctypes.POINTER(ctypes.c_float))
    ctypes.CDLL(so).run(q(P), ctypes.c_long(len(P)), q(seg), ctypes.c_long(len(seg)), ctypes.c_float(.004), q(o)); return o


VS = np.load(f"{WORK}/veins.npy"); vein = tubes(P + (np.stack([fbm(P, 210, 301 + i, 2) for i in range(3)], 1) - .5) * .0022, VS); soft = VS.copy(); soft[:, 6] *= 3.4; halo = tubes(P, soft)
# ---------------------------------------------------------------- dead skin
a, b, d = F(9, 1), F(34, 2), F(140, 3)
C[:] = c3(170, 169, 161); lay((134, 145, 146), ss(.42, .62, a) * .85); lay((150, 140, 118), ss(.50, .68, F(13, 5)) * .5); lay((122, 104, 116), ss(.50, .66, F(17, 7)) * .55)
C *= (.80 + .40 * b)[:, None]; C *= (.90 + .20 * d)[:, None]
lay((180, 178, 170), bone * .30)                                                   # stretched white over bone
lay((122, 104, 106), np.clip(hollow, 0, 1) * (.24 + .30 * face))
lay((112, 72, 82), knuckle * .75)                                                   # joints bruised
blotch = ss(.56, .66, F(24, 11, 3)) * ss(.4, .6, F(6, 12, 2)); lay((84, 62, 84), blotch * .7); lay((96, 98, 66), np.clip(ss(.50, .58, F(24, 11, 3)) - ss(.56, .66, F(24, 11, 3)), 0, 1) * ss(.4, .6, F(6, 12, 2)) * .5)
v = np.clip(vein, 0, 1); near = np.clip(face * 1.0 + ss(1.30, 1.40, Zz) * .6 + .35, 0, 1)
there = .55 + .45 * ss(.36, .58, F(19, 305, 2)); lay((78, 84, 108), halo * .50 * there * (.5 + .5 * near)); lay((48, 48, 74), ss(.02, .55, v) * .50 * there * (.45 + .55 * near)); lay((26, 20, 34), ss(.35, .9, v) * .55 * near * there)
pores = vn(P, 1500, 21); fine = fbm(P, 520, 22, 3); H += (pores - .5) * .00007 + (fine - .5) * .00016 + v * .00042
crack = ss(.022, .004, np.abs(fbm(P, 95, 31, 4) - .5)) * ss(.55, .68, F(60, 34, 3)) * ss(.50, .62, F(15, 33)); lay((74, 62, 64), crack * .40); H -= crack * .00016       # a few fine splits where it has dried
C *= (.45 + .55 * np.clip(ao * 1.15, 0, 1) ** 1.1)[:, None]

# the sockets: black holes with raw lids
ed = np.minimum(np.linalg.norm((P - z["eye_l"]) * [1, .8, 1.15], axis=1), np.linalg.norm((P - z["eye_r"]) * [1, .8, 1.15], axis=1)); en = fbm(P, 90, 41, 3) - .5
k = ss(.0375, .0185, ed + en * .012) * face; lay((44, 28, 38), k * .88); lay((12, 8, 11), ss(.0265, .0170, ed + en * .006) * face * .93); lay((66, 16, 18), ss(.0163, .0153, ed) * face * .9); R -= .18 * ss(.018, .0155, ed) * face
# black tears
for e, s in ((z["eye_l"], 1), (z["eye_r"], 2)):
    dx = X - e[0]; dn = e[2] - .008 - Zz; run = np.zeros(n)
    for i, (x0, w_, ln) in enumerate(((-.006, .0011, .050), (.002, .0017, .088), (.009, .0009, .046))):
        x_ = x0 * (1 if s == 1 else -1) + (vn(P * [0, 0, 1], 60, 50 + i * 3 + s) - .5) * .008 * ss(0, .04, dn) + (vn(P * [0, 0, 1], 200, 90 + i + s) - .5) * .0009
        run = np.maximum(run, ss(1.5, .3, np.abs(dx - x_) / (w_ * (1 - .55 * dn / ln))) * ss(-.004, .002, dn) * ss(ln, ln * .45, dn))
    blur_ = ss(.018, .004, np.abs(dx - .001)) * ss(-.002, .01, dn) * ss(.09, .02, dn) * face; run *= face * (.55 + .45 * ss(.35, .55, F(90, 47 + s, 2))); lay((52, 30, 40), np.clip(blur_ * .5, 0, .4)); lay((14, 8, 11), run * .86); H += run * .0001; R = np.where(run > .5, .30, R)

# the mouth: cracked lips, raw tears, blood run down chin, neck and breast
rho = np.hypot((X - mouth[0]) / half, (Zz - mouth[2]) / tall); phi = np.arctan2((Zz - mouth[2]) / tall, (X - mouth[0]) / half)
lay((92, 66, 74), ss(.25, .8, lips) * .8 * face); ck = np.abs(np.sin(phi * 31 + 3 * np.sin(phi * 7) + (F(120, 61, 2) - .5) * 5)); lk = ss(.16, .02, ck) * ss(1.45, 1.0, rho) * face; lay((30, 8, 10), lk * .85); H -= lk * .0004
raw = ss(.15, .7, tear); lay((74, 12, 12), raw * .95); lay((22, 3, 4), ss(.55, .95, tear) * .8); R = np.where(raw > .4, .34, R)
rim = ss(1.42, 1.02, rho + (F(110, 63, 3) - .5) * .5) * face; rim *= ss(.30, .58, F(48, 64, 4)) * .8 + .2 * ss(1.12, 1.0, rho); lay(mix(np.broadcast_to(c3(50, 12, 12), (n, 3)), c3(17, 6, 7), ss(.38, .6, F(85, 65, 3))), rim * .9); R -= rim * .2
below = mouth[2] - tall * .55 - Zz; st = np.zeros(n); q = np.stack([X * 1.0 + .010 * (vn(np.stack([X * .3, Y * 0, Zz], 1), 38, 71) - .5), np.zeros(n), Zz * .022], 1).astype(np.float32)
s1, s2 = fbm(q, 130, 72, 3), fbm(q, 420, 73, 2); wide = ss(1.05, .72, np.abs(X - mouth[0]) / half + below * 1.2); reach = .05 + .24 * ss(.40, .70, fbm(np.stack([X, X * 0, X * 0], 1).astype(np.float32), 140, 74, 2))
st = ss(.50, .56, s1 * .62 + s2 * .38 + .10 * ss(.10, .0, below)) * wide * ss(-.005, .008, below) * ss(reach, reach * .7, below) * ss(.10, -.02, Y + .03) * (N[:, 1] < .35)
st = np.maximum(st, ss(.03, .0, below + (F(80, 75, 3) - .5) * .05) * wide * ss(-.01, .004, below) * .92 * face)
bc = mix(np.broadcast_to(c3(56, 8, 8), (n, 3)), c3(20, 5, 5), ss(.35, .65, F(70, 76, 3))); lay(bc, st * .94); R = np.where(st > .5, .30 + .25 * F(60, 77, 2), R); H += st * .00022
smear = ss(.55, .68, fbm(P * c3(1, 1, .4), 60, 78, 4)) * ss(.075, .02, np.hypot(X - mouth[0] - .01, Zz - mouth[2] + .01) - .03) * face; lay((64, 16, 14), smear * .6)

# hands, forearms, feet and knees: earth and dried blood
arm = np.zeros(n)
for s in "lr":
    e, w_ = HB["lowerarm_" + s], HB["hand_" + s]; m = np.sign(X) == np.sign(e[0]); t = (P - e) @ (w_ - e) / ((w_ - e) @ (w_ - e)); d_ = np.linalg.norm(P - (e + np.clip(t, 0, 3)[:, None] * (w_ - e)), axis=1); arm = np.maximum(arm, np.where(m & (d_ < .13), t, 0))
g = F(38, 81, 4); gore = ss(.62, 1.20, arm + (g - .5) * 1.5); lay(mix(np.broadcast_to(c3(66, 40, 34), (n, 3)), c3(34, 20, 18), ss(.4, .6, F(90, 82, 3))), gore * .80); lay((18, 12, 11), ss(1.25, 1.85, arm + (g - .5) * .5) * .80)
drip = ss(.56, .62, fbm(np.stack([P @ c3(.7, -.5, .5), P @ c3(.2, .8, .5) * .12, Zz * .05], 1).astype(np.float32), 160, 83, 3)) * ss(-.3, .4, arm) * (arm > .02); lay((44, 9, 9), drip * .7)
leg = ss(.30, .02, Zz + (g - .5) * .28); lay((52, 41, 33), leg * .80); lay((24, 18, 15), ss(.035, .0, Zz + (g - .5) * .05) * .75)
kn = np.minimum(np.linalg.norm(P - HB["calf_l"] - [0, -.03, .01], axis=1), np.linalg.norm(P - HB["calf_r"] - [0, -.03, .01], axis=1)); kk = ss(.075, .02, kn + (g - .5) * .06); lay((62, 40, 36), kk * .7); lay((64, 12, 12), ss(.03, .012, kn + (g - .5) * .05) * .7)
H += (gore * ss(.45, .6, F(210, 84, 3)) * .00022)
lay((58, 48, 40), ss(.55, .72, F(12, 85, 4)) * .42 * (1 - face))                       # dirt anywhere
# sores
s1, s2, sid = worley(P + (F(70, 91, 2)[:, None] - .5) * .02, 21., 92); sore = (sid > .70) * ss(.17, .10, s1 + (F(130, 93, 2) - .5) * .10) * (1 - ss(.030, .022, ed)); rim_ = (sid > .70) * ss(.26, .16, s1) * (1 - sore)
lay((122, 70, 74), rim_ * .65); lay((54, 12, 13), sore * .92); lay((18, 5, 6), sore * ss(.10, .03, s1) * .8); H -= sore * .0007; H += rim_ * .0003; R = np.where(sore > .5, .33, R)
sc_ = np.concatenate([(P - [0, -.02, 1.60]) / np.maximum(np.linalg.norm(P - [0, -.02, 1.60], axis=1, keepdims=True), .01)], 1).astype(np.float32)
roots = ss(.20, .70, scalp + (fbm(sc_ * c3(1, 1, .15), 26, 95, 3) - .5) * .9 + (F(60, 96, 2) - .5) * .3); lay((17, 14, 16), roots * .93); H += roots * (fbm(sc_ * c3(1, 1, .1), 60, 97, 2) - .5) * .0008       # hair begins here
# under the gown: rags wound about chest and hips
rag = np.maximum(ss(1.120, 1.128, Zz + (g - .5) * .012) * ss(1.243, 1.236, Zz + (g - .5) * .012) * ss(.045, .02, Y) * (ax < .16) * (arm <= 0), ss(.775, .800, Zz + (F(26, 88, 4) - .5) * .11 + .25 * np.maximum(ax - .10, 0)) * ss(.965, .957, Zz + (g - .5) * .015) * (ax < .19))
wv = (.5 + .5 * np.sin((Zz + X * .22) * 5200)) * .5 + (.5 + .5 * np.sin((X + Y) * 5200)) * .5; turn = ((Zz + X * .22 + .01 * np.sin(X * 20)) / .034) % 1; lay(mix(np.broadcast_to(c3(128, 118, 98), (n, 3)), c3(62, 48, 38), ss(.35, .65, F(16, 98, 4))) * (.72 + .28 * wv)[:, None] * (.62 + .38 * ss(.0, .16, turn))[:, None], rag); H = np.where(rag > .5, wv * .00025 + turn * .0016, H); R = np.where(rag > .5, .92, R)

# ---------------------------------------------------------------- the inside of the mouth, teeth, eyes, nails
deep = ss(-.13, -.07, Y); ridge = .5 + .5 * np.sin(Y * 1500 + 5 * vn(P, 160, 105) + 60 * X * X / .001 * .02); mc = mix(np.broadcast_to(c3(124, 44, 46), (n, 3)), c3(38, 11, 14), deep ** .8) * (.55 + .55 * b + .35 * ridge * ss(1.480, 1.492, Zz))[:, None]; H += np.where((cav > .5) & (kind == 0), ridge * .0004 * ss(1.480, 1.492, Zz), 0); k = ss(.35, .65, cav) * (kind == 0); C = mix(C, mc, k); R = np.where(k > .5, .30, R)
m = kind == 3; C = np.where(m[:, None], mix(np.broadcast_to(c3(112, 62, 70), (n, 3)), c3(44, 22, 30), ss(.35, .62, F(120, 101))) * (.65 + .5 * aolow)[:, None], C); H = np.where(m, (F(500, 102, 2) - .5) * .0005, H); R = np.where(m, .28, R)
m = kind == 2; t = tone; tc = mix(np.broadcast_to(c3(176, 158, 116), (n, 3)), c3(110, 78, 44), ss(.40, .62, F(210, 111, 3))); tc = mix(tc, c3(58, 32, 20), ss(.42, .02, t + (F(260, 112, 2) - .5) * .35)); tc = mix(tc, c3(50, 8, 8), ss(.56, .66, F(150, 113, 3)) * .8)
tc = mix(tc, c3(20, 12, 10), ss(.62, .70, F(330, 114, 2)) * .8); C = np.where(m[:, None], tc * (.50 + .60 * aolow)[:, None], C); R = np.where(m, .26, R); H = np.where(m, (F(700, 115, 2) - .5) * .00025, H)
m = kind == 4; C = np.where(m[:, None], mix(np.broadcast_to(c3(134, 52, 54), (n, 3)), c3(52, 14, 18), ss(.35, .60, F(170, 121, 3))) * (.95 + .5 * aolow)[:, None], C); R = np.where(m, .24, R); H = np.where(m, (F(420, 122, 3) - .5) * .0006, H)
m = kind == 6; C = np.where(m[:, None], mix(np.broadcast_to(c3(96, 20, 20), (n, 3)), c3(34, 5, 6), ss(.4, .6, F(300, 131, 2))), C); R = np.where(m, .25, R)
m = kind == 5; nc = mix(np.broadcast_to(c3(92, 80, 58), (n, 3)), c3(20, 14, 12), np.clip(ss(.25, .8, tone) + ss(.40, .58, F(160, 141, 3)) * .8, 0, 1)); C = np.where(m[:, None], nc, C); R = np.where(m, .36, R); H = np.where(m, (F(c3(900, 900, 900), 142, 2) - .5) * .0004, H)
m = kind == 1; e = np.where((X > 0)[:, None], z["eye_l"], z["eye_r"]); q = P - e; look = np.where((X > 0)[:, None], c3(-.05, -1, .03), c3(.09, -1, .10)); look /= np.linalg.norm(look, axis=1, keepdims=True); q /= np.maximum(np.linalg.norm(q, axis=1, keepdims=True), 1e-6)
deg = np.degrees(np.arccos(np.clip((q * look).sum(1), -1, 1))); az = np.arctan2(q[:, 2] - look[:, 2], q[:, 0] - look[:, 0])
ec = mix(np.broadcast_to(c3(206, 200, 182), (n, 3)), c3(150, 120, 96), ss(.4, .7, F(150, 151, 3)) * .5); br = ss(.10, .015, np.abs(vn(q * 1.0, 5.5, 152) - .5) + .02) * ss(24, 40, deg); br2 = ss(.05, .01, np.abs(vn(q * 1.0, 11, 153) - .5)) * ss(28, 46, deg); ec = mix(ec, c3(120, 18, 18), np.clip(br + br2, 0, 1) * .75); ec = mix(ec, c3(60, 14, 14), ss(44, 66, deg) * .85)
fib = .5 + .5 * np.sin(az * 46 + 4 * vn(q, 14, 154)); ir = mix(np.broadcast_to(c3(196, 206, 204), (n, 3)), c3(142, 158, 162), fib * .5 * ss(5, 20, deg)); ir = mix(ir, c3(222, 226, 220), ss(.45, .65, vn(q, 9, 155)) * .5); ir = mix(ir, c3(84, 92, 98), ss(19, 24, deg) * .8)
ec = mix(ec, ir, ss(25.5, 23.5, deg)); ec = mix(ec, c3(4, 4, 5), ss(5.4, 4.0, deg)); C = np.where(m[:, None], ec, C); R = np.where(m, .07, R); H = np.where(m, 0, H)

# ---------------------------------------------------------------- out
def full(x, fill=0):
    o = np.full((RES * RES,) + x.shape[1:], fill, np.float32); o[on] = x; return o.reshape((RES, RES) + x.shape[1:])


gu, gv = slopes(H.astype(np.float32), full(P), on, RES); base = z["normal"].astype(np.float32) * 2 - 1; base[~baked] = (0, 0, 1); part = np.zeros(RES * RES, bool); part[np.nonzero(on)[0][kind > 0]] = True; base[part.reshape(RES, RES)] = (0, 0, 1)
nor = encode(gu, gv, base); nor[~on.reshape(RES, RES)] = (128, 128, 255); fill = np.median(C, 0)
D = np.where(on.reshape(RES, RES)[..., None], full(C), fill); arm_ = np.stack([full(np.clip(.25 + .75 * ao, 0, 1), 1), full(np.clip(R, .05, 1), .6), np.zeros((RES, RES))], -1) * 255
for name, im, q in (("skin_diff", D, 90), ("skin_nor", nor, 90), ("skin_arm", arm_, 86)): Image.fromarray(np.clip(im[::-1], 0, 255).astype(np.uint8)).save(f"{OUT}/possessed_{name}.jpg", quality=q, subsampling=0)
print("painted", RES, n)
