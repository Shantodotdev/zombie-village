"""
Iris's hair: ribbons of strands over a volume shell, a loose braid, soft locks round the face, a wreath of wild flowers.
Pure numpy, rest pose, Blender axes (x = her left, y = back, z = up). iris.py calls it to shade the face, iris_glb.py puts
the mesh into the finished GLB, iris_strands.py paints the atlas it uses.
"""
import numpy as np

COL = dict(dense=(.004, .246), a=(.254, .396), b=(.404, .546), lock=(.554, .656), sparse=(.664, .776), wisp=(.784, .846), fuzz=(.854, .916), part=(.976, .996)); VH = .75      # columns of the atlas, u; v 0..VH = root..tip
nz=lambda a: a/np.maximum(np.linalg.norm(a,axis=-1,keepdims=True),1e-12)
ss=lambda a,b,x:(lambda t:t*t*(3-2*t))(np.clip((np.asarray(x,float)-a)/(b-a),0,1))
LINE=np.array([(0,.0645),(10,.0660),(22,.0630),(33,.0555),(43,.0445),(52,.0325),(60,.0190),(67,.0050),(73,-.0090),(79,-.0200),(90,-.0300)])
def front(p,ez):
    """height above the hairline (m, below it negative) and the angle from straight ahead (degrees)"""
    ph=np.degrees(np.arctan2(np.abs(p[:,0]),-(p[:,1]+.035))); q=ph*np.where(p[:,0]>0,1,-1); return p[:,2]-ez-np.interp(ph,LINE[:,0],LINE[:,1])-.0011*np.sin(q*.21+1)-.0008*np.sin(q*.53),ph
def grown(p,scalp,ez):
    """MakeHuman's scalp begins high on the forehead: hers starts at LINE"""
    s,ph=front(p,ez); return np.where(ph<89,s>0,scalp)
def ray_outer(o,D,A,B,C,chunk=400):
    """distance to the farthest hit per direction, and the triangle"""
    e1,e2=B-A,C-A; s=o-A; out=np.zeros(len(D)); idx=np.full(len(D),-1)
    q=np.cross(s,e1)
    for i in range(0,len(D),chunk):
        d=D[i:i+chunk]; p=np.cross(d[:,None],e2[None]); det=(e1[None]*p).sum(2); det=np.where(np.abs(det)<1e-14,1e-14,det); u=(s[None]*p).sum(2)/det; v=(d[:,None]*q[None]).sum(2)/det; t=(e2*q).sum(1)[None]/det; ok=(u>=-1e-6)&(v>=-1e-6)&(u+v<=1+1e-6)&(t>0); t=np.where(ok,t,-1); j=t.argmax(1); out[i:i+chunk]=t[np.arange(len(d)),j]; idx[i:i+chunk]=np.where(out[i:i+chunk]>0,j,-1)
    return out,idx
def closest(P,A,B,C,N,chunk=256):
    """nearest surface point (sampled at triangles) with smooth normal: -> point, normal"""
    ab,ac=B-A,C-A; Q=np.empty_like(P); M=np.empty_like(P)
    for i in range(0,len(P),chunk):
        p=P[i:i+chunk][:,None]; ap=p-A; d1=(ab*ap).sum(2); d2=(ac*ap).sum(2); a11=(ab*ab).sum(1); a22=(ac*ac).sum(1); a12=(ab*ac).sum(1); den=np.maximum(a11*a22-a12**2,1e-20); v=(a22*d1-a12*d2)/den; w=(a11*d2-a12*d1)/den
        v=np.clip(v,0,1); w=np.clip(w,0,1); k=np.maximum(v+w,1); v/=k; w/=k; q=A+ab*v[...,None]+ac*w[...,None]; d=((p-q)**2).sum(2); j=d.argmin(1); r=np.arange(len(j)); Q[i:i+chunk]=q[r,j]; M[i:i+chunk]=nz(N[j,0]*(1-v-w)[r,j][:,None]+N[j,1]*v[r,j][:,None]+N[j,2]*w[r,j][:,None])
    return Q,M
class Soup:
    def __init__(s,P,F):
        n=np.cross(P[F[:,1]]-P[F[:,0]],P[F[:,2]]-P[F[:,0]]); V=np.zeros_like(P)
        for i in range(3): np.add.at(V,F[:,i],n)
        s.A,s.B,s.C=(P[F[:,i]] for i in range(3)); s.N=nz(V)[F]
    def near(s,P):
        P=np.asarray(P,float); lo,hi=P.min(0)-.06,P.max(0)+.06; k=((np.maximum(np.maximum(s.A,s.B),s.C)>lo)&(np.minimum(np.minimum(s.A,s.B),s.C)<hi)).all(1); return closest(P,s.A[k],s.B[k],s.C[k],s.N[k])
    def out(s,P,gap):
        q,n=s.near(P); d=((P-q)*n).sum(1); far=np.linalg.norm(P-q,axis=1)>.10; k=np.where(far,0,np.maximum(0,gap-d)); return P+n*k[:,None],n
class Shell:
    NT,NP=72,144
    def __init__(s,P,F,scalp,ears,c,hairline_y,ez):
        s.c=np.array(c,float); s.th=(np.arange(s.NT)+.5)/s.NT*np.pi; s.ph=np.arange(s.NP)/s.NP*2*np.pi; T,H=np.meshgrid(s.th,s.ph,indexing="ij"); s.D=np.stack([np.sin(T)*np.cos(H),np.sin(T)*np.sin(H),np.cos(T)],2); D=s.D.reshape(-1,3)
        r,i=ray_outer(s.c,D,*(P[F[:,k]] for k in range(3))); hit=i>=0; sc=np.zeros(len(D),bool); sc[hit]=scalp[F[i[hit]]].sum(1)>=2; ea=np.zeros(len(D),bool); ea[hit]=ears[F[i[hit]]].any(1); r=np.where(hit,r,np.median(r[hit])); hp=s.c+D*r[:,None]; sc=grown(hp,sc,ez)&hit; face=hit&~sc&~ea&(hp[:,1]<hairline_y); s.r0=r.reshape(s.NT,s.NP)
        ang=np.array([np.arccos(np.clip((D[face]@d).max(),-1,1)) for d in D]); s.edge=(ang*r).reshape(s.NT,s.NP); s.scalp=sc.reshape(s.NT,s.NP); s.ear=ea.reshape(s.NT,s.NP).astype(float); R=s.r0.copy()
        for _ in range(26): Q=np.vstack([R[:1],R,R[-1:]]); R=np.maximum(R,(np.roll(R,1,1)+np.roll(R,-1,1)+Q[:-2]+Q[2:])/4)
        for _ in range(3): Q=np.vstack([R[:1],R,R[-1:]]); R=(4*R+np.roll(R,1,1)+np.roll(R,-1,1)+Q[:-2]+Q[2:])/8
        s.R=R; s.soup=Soup(P,F)
    def look(s,G,d):
        t=np.arccos(np.clip(d[:,2],-1,1))/np.pi*s.NT-.5; p=(np.arctan2(d[:,1],d[:,0])%(2*np.pi))/(2*np.pi)*s.NP; i=np.clip(np.floor(t).astype(int),0,s.NT-2); a=np.clip(t-i,0,1); j=np.floor(p).astype(int); b=p-j; j%=s.NP; k=(j+1)%s.NP; return (G[i,j]*(1-b)+G[i,k]*b)*(1-a)+(G[i+1,j]*(1-b)+G[i+1,k]*b)*a
    def thick(s,d):
        """how far the hair stands off the head"""
        e=s.look(s.edge,d); top=np.clip(d[:,2],0,1); back=np.clip(d[:,1],0,1); t=.0125+.008*top**1.5+.006*back; return t*(.16+.84*ss(-.002,.050,e)**.85)
    def at(s,d,k=1.0,add=0.0): return s.c+d*(s.look(s.R,d)+s.thick(d)*k+add)[:,None]
class Mesh:
    def __init__(s): s.P,s.N,s.U,s.F,s.W,s.n=[],[],[],[],[],0; s.tag=[]
    def add(s,P,N,U,F,w=None,tag=""):
        P=np.asarray(P,float).reshape(-1,3); s.P.append(P); s.N.append(nz(np.asarray(N,float).reshape(-1,3))); s.U.append(np.asarray(U,float).reshape(-1,2)); s.F.append(np.asarray(F,int).reshape(-1,3)+s.n); s.n+=len(P); s.tag.append((tag,len(s.F[-1])))
    def get(s,skip=()):
        P,N,U,F,K,n=[],[],[],[],[],0; o=0
        for p,q,u,f,(t,_) in zip(s.P,s.N,s.U,s.F,s.tag):
            if t not in skip: P.append(p); N.append(q); U.append(u); F.append(f-o+n); K+=[t]*len(p); n+=len(p)
            o+=len(p)
        return np.vstack(P),np.vstack(N),np.vstack(U),np.vstack(F),np.array(K)
def grid_faces(m,n,wrap=False):
    F=[]; 
    for j in range(m-1):
        for i in range(n if wrap else n-1): a,b=j*n+i,j*n+(i+1)%n; F+=[(a,b,b+n),(a,b+n,a+n)]
    return np.array(F)
def bez(ctrl,t):
    """spherical-ish Bezier through directions"""
    C=[np.asarray(c,float) for c in ctrl]; P=[np.tile(c,(len(t),1)) for c in C]; t=t[:,None]
    while len(P)>1: P=[a*(1-t)+b*t for a,b in zip(P[:-1],P[1:])]
    return nz(P[0])
def ribbon(M,C,Nrm,w,col,v0,v1,bulge=.10,roll=0.0,round_=.55,cross=3,tag="",flip=False):
    """a strip of hair along the points C with surface normals Nrm; w = width per point; col = (u0,u1) in the atlas"""
    m=len(C); T=nz(np.gradient(C,axis=0)); S=nz(np.cross(T,Nrm)); N=nz(np.cross(S,T)); roll=np.broadcast_to(roll,m); S2=S*np.cos(roll)[:,None]+N*np.sin(roll)[:,None]; N2=N*np.cos(roll)[:,None]-S*np.sin(roll)[:,None]; w=np.broadcast_to(w,m); k=np.linspace(-1,1,cross); P=[];Q=[];U=[]; s=np.concatenate([[0],np.cumsum(np.linalg.norm(np.diff(C,axis=0),axis=1))]); v=v0+(v1-v0)*s/s[-1]; u0,u1=(col[1],col[0]) if flip else col
    for j in range(m):
        for x in k: P.append(C[j]+S2[j]*x*w[j]/2+N2[j]*(1-x*x)*w[j]*bulge); Q.append(N2[j]+S2[j]*x*round_); U.append((u0+(u1-u0)*(x+1)/2,v[j]))
    F=grid_faces(m,cross); P=np.array(P); fn=np.cross(P[F[0,1]]-P[F[0,0]],P[F[0,2]]-P[F[0,0]]); F=F if fn@Q[0]>0 else F[:,::-1]; M.add(P,Q,U,F,tag=tag)


SLOTS=("daisy","cornflower","rose","buttercup","forgetme","bud","sprig","leaf","daisy2","rose2","lavender","fern","wicker","wicker2","ribbon","stem")
def slot(name,pad=.03): i=SLOTS.index(name); x,y=i%8,i//8; return (x+pad)/8,VH+(y+pad)/8,(x+1-pad)/8,VH+(y+1-pad)/8
def bloom(M,p,n,r,name,rng,cup=.25,seg=8,tag="flower"):
    """a flower head: a shallow painted cup of `seg` triangles facing n"""
    n=nz(np.asarray(n,float)); a=nz(np.cross(n,(0.3,.2,1.))); b=np.cross(n,a); u0,v0,u1,v1=slot(name); cu,cv=(u0+u1)/2,(v0+v1)/2; ro=rng.uniform(0,6.28); an=np.arange(seg)/seg*2*np.pi; k=1/np.cos(np.pi/seg)*.98; rim=np.array([p+(a*np.cos(x+ro)+b*np.sin(x+ro))*r*k+n*r*cup*rng.uniform(.6,1.3) for x in an]); P=np.vstack([p[None],rim]); N=np.vstack([n[None],nz(n[None]*.9+nz(rim-p)*.42)]); U=np.vstack([[(cu,cv)],np.stack([cu+(u1-u0)/2*k*.97*np.cos(an),cv-(v1-v0)/2*k*.97*np.sin(an)],1)]); F=np.array([(0,1+i,1+(i+1)%seg) for i in range(seg)]); f=np.cross(P[F[0,1]]-P[0],P[F[0,2]]-P[0])@n; M.add(P,N,U,F if f>0 else F[:,::-1],tag=tag)
def frond(M,p,d,n,L,name,rng,w=.5,droop=.25,tag="leaf"):
    """a sprig lying along d on a surface with normal n"""
    d=nz(np.asarray(d,float)); n=nz(np.asarray(n,float)-d*(np.asarray(n,float)@d)); s=np.cross(d,n); u0,v0,u1,v1=slot(name); P=[];N=[];U=[]
    for j,t in enumerate((0,.5,1)):
        c=p+d*L*t+n*L*(.16*np.sin(t*2.6)-droop*t*t)
        for x in (-1,1): P.append(c+s*x*L*w*.5+n*L*.05*(1-abs(x))); N.append(n+s*x*.35+d*(t-.5)*.4); U.append(((u0+u1)/2+x*(u1-u0)/2*min(1,w*1.0+.0),v1+(v0-v1)*t))
    F=grid_faces(3,2); P=np.array(P); f=np.cross(P[F[0,1]]-P[F[0,0]],P[F[0,2]]-P[F[0,0]])@n; M.add(P,N,U,F if f>0 else F[:,::-1],tag=tag)
def wreath(M,S,hl,ez,rng):
    """wild flowers and leaves on a twisted stem, resting on the hair a little behind the hairline"""
    c=S.c; f=np.array([0,hl[1]+.017,hl[2]+.017]); b=np.array([0,.055,ez+.030]); c0=(f+b)/2; ey=nz(b-f); ex=np.array([1.,0,0]); up=np.cross(ex,ey); up=up if up[2]>0 else -up; m=36; an=np.arange(m)/m*2*np.pi; dv=ex*np.sin(an)[:,None]-ey*np.cos(an)[:,None]; lo=np.full(m,.03); hi=np.full(m,.20)
    for _ in range(22): mid=(lo+hi)/2; p=c0+dv*mid[:,None]; q=p-c; r=np.linalg.norm(q,axis=1); d=q/r[:,None]; ins=r<S.look(S.R,d)+S.thick(d)*1.0+.0015; lo=np.where(ins,mid,lo); hi=np.where(ins,hi,mid)
    r=lo; 
    for _ in range(4): r=np.maximum(r,(np.roll(r,1)+np.roll(r,-1))/2)
    C=c0+dv*r[:,None]; T=nz(np.roll(C,-1,0)-np.roll(C,1,0)); Nn=nz(C-c); Nn=nz(Nn-T*(Nn*T).sum(1,keepdims=True)); Bn=np.cross(T,Nn); u0,v0,u1,v1=slot("stem")
    for w in range(1):
        ph=an*9; X=C+(Nn*np.cos(ph)[:,None]+Bn*np.sin(ph)[:,None])*.0014; k=3; V=np.array([[X[j%m]+(Nn[j%m]*np.cos(q)+Bn[j%m]*np.sin(q))*.0034 for q in np.arange(k+1)/k*2*np.pi] for j in range(0,m+1,1)]); N=np.array([[Nn[j%m]*np.cos(q)+Bn[j%m]*np.sin(q) for q in np.arange(k+1)/k*2*np.pi] for j in range(m+1)]); U=np.array([[(u0+(u1-u0)*q/k,v0+(v1-v0)*(j%8)/8) for q in range(k+1)] for j in range(m+1)]); F=grid_faces(m+1,k+1); fl=np.cross(V.reshape(-1,3)[F[0,1]]-V.reshape(-1,3)[F[0,0]],V.reshape(-1,3)[F[0,2]]-V.reshape(-1,3)[F[0,0]])@N.reshape(-1,3)[F[0,0]]; M.add(V,N,U,F if fl>0 else F[:,::-1],tag="stem")
    at=lambda x: (lambda i,w: (C[i%m]*(1-w)+C[(i+1)%m]*w,Nn[i%m],T[i%m],Bn[i%m]))(int(np.floor(x*m)),x*m-np.floor(x*m)); front=lambda x: 1-abs(((x+.5)%1)-.5)*2
    for i in range(58):
        x=(i+rng.uniform(-.3,.3))/58; p,n,t,bb=at(x%1); sg=1 if i%2 else -1; frond(M,p+n*.002+bb*sg*.002,t*(1 if x<.5 else -1)*.55+bb*sg*rng.uniform(.5,1.0)+n*rng.uniform(.1,.35),n+bb*sg*.3,rng.uniform(.026,.038),("sprig","leaf","fern","leaf")[int(rng.integers(0,4))],rng,w=.62)
    seq=["daisy","cornflower","rose","forgetme","daisy2","buttercup","rose2","cornflower","forgetme","daisy","rose","buttercup","daisy2"]; xs=[]; x=0.0
    while x<1: xs.append(x); x+=(.025 if front(x)>.40 else .036)*rng.uniform(.9,1.15)
    for i,x in enumerate(xs):
        nm=seq[i%len(seq)]; p,n,t,bb=at(x%1); r=dict(daisy=.0135,daisy2=.0118,cornflower=.0130,rose=.0140,rose2=.0145,forgetme=.0135,buttercup=.0098)[nm]*rng.uniform(.88,1.10)*(.86+.22*front(x)); o=bb*rng.uniform(-.008,.008); bloom(M,p+n*(.0065+rng.uniform(0,.004))+o,n+bb*(o@bb)*55+t*rng.uniform(-.35,.35),r,nm,rng,cup=.32 if nm!="rose2" else .18,seg=8 if r>.0115 else 6)
        if rng.random()<.45: p,n,t,bb=at((x+.014)%1); bloom(M,p+n*.006+bb*rng.choice([-1,1])*.010,n+bb*rng.uniform(-1,1)*.6,.0080,rng.choice(["bud","buttercup","daisy2"]),rng,seg=6)
    return dict(C=C,N=Nn)
def make(P,Fh,scalp,ears,wear,ez,mouth,H,SG=-1,seed=11,parts=None):
    """P,Fh: body and its head/neck triangles; wear: Soup of everything the braid may lie on; ez: eye height"""
    rng=np.random.default_rng(seed); M=Mesh(); parts=parts or {"cap","base","top","ear","frame","fly","braid","wreath"}; J=lambda s:rng.normal(0,s)
    fy=P[scalp][:,1].min(); top=P[scalp][:,2].max(); hl=P[scalp&(np.abs(P[:,0])<.012)]; hl0=hl[hl[:,1].argmin()]; hl=P[np.unique(Fh)]; hl=hl[(np.abs(hl[:,0])<.012)&(hl[:,1]<-.09)&(hl[:,2]>ez+.03)]; hl=hl[np.argsort(hl[:,2])]; hl=np.array([0,np.interp(ez+.0645,hl[:,2],hl[:,1]),ez+.0645]); c=(0,-.035,ez+.026); S=Shell(P,Fh,scalp,ears,c,-.035,ez); c=S.c; dr=lambda p: nz(np.asarray(p,float)-c)
    G=np.array([SG*.060,.026,mouth[2]-.018]); part=-SG*.014                                       # hair is parted away from the braid
    def path(d0,n,k0,k1,side,lift=1.0,lay=1.0,end=None,wob=0.0):
        """along the shell from a root to the gathering point behind the ear"""
        near=side==SG; g=G+(end if end is not None else 0); dg=dr(g); t=np.linspace(0,1,n); lo=float(ss(.25,-.05,d0[2]))
        if near: a=nz((d0*.55+np.array([SG*.55,-.02,.18]))*(1-lo)+lo*np.array([SG*.99,.03,.07])); b=nz(np.array([SG*.88,.42,-.18])); D=bez([d0,nz(d0*.7+a*.3),a,b,dg],t)
        else: a=nz((d0*.55+np.array([-SG*.55,.10,.16]))*(1-lo)+lo*np.array([-SG*.99,.05,.07])); b=nz(np.array([-SG*.74,.62,-.12])); b2=nz(np.array([-SG*.18,.86,-.50])); D=bez([d0,nz(d0*.7+a*.3),a,b,b2,dg],t)
        k=k0+(k1-k0)*ss(0,.30,t); C=S.at(D,1.0,0)*0; rs=S.look(S.R,D); th=S.thick(D); u=ss(.72,1.0,t); r=rs+th*k*lift; C=c+D*r[:,None]; C=C*(1-u)[:,None]+(np.linspace(0,1,n)[:,None]*0+g)*u[:,None] if False else C
        e=np.linalg.norm(g-c); r=r*(1-u)+e*u; C=c+D*r[:,None]; Nn=nz(np.gradient(C,axis=0)); N=nz(D-Nn*(D*Nn).sum(1,keepdims=True)); return C,N,t
    def pathb(d0,n,k0,k1,end=None):
        """down the back of the head to the gathering point"""
        g=G+(end if end is not None else 0); t=np.linspace(0,1,n); D=bez([d0,nz(d0+np.array([0,.45,-.12])),nz(np.array([d0[0]*.75+SG*.10,.86,-.30])),nz(np.array([SG*.42,.74,-.55])),dr(g)],t); k=k0+(k1-k0)*ss(0,.25,t); u=ss(.74,1.0,t); r=(S.look(S.R,D)+S.thick(D)*k)*(1-u)+np.linalg.norm(g-c)*u; C=c+D*r[:,None]; T=nz(np.gradient(C,axis=0)); return C,nz(D-T*(D*T).sum(1,keepdims=True)),t
    # --- roots along the parting (front hairline -> crown) and along the hairline
    def onpart(f):
        a=np.array([part,hl[1]+.004,hl[2]]); b=np.array([part*.4,.030,top-.012]); m=np.array([part,-.062,top+.03]); q=a*(1-f)**2+2*f*(1-f)*m+b*f*f; return dr(q)
    def fan(a,n,k0,k1,end=None,r=.17):
        k_=onpart(.80); d0=nz(k_+np.array([np.sin(a)*r,np.cos(a)*r*.75+.05,0])); C,N,t=pathb(d0,n,k0,k1,end); side=np.sign(np.sin(a)) or 1; m=float(ss(.85,2.1,abs(a)))
        if m>0: C2,N2,_=path(d0,n,k0,k1,side,1,end=end); C=C*(1-m)+C2*m; dd=nz(C-c); r_=S.look(S.R,dd)+S.thick(dd)*(k0+(k1-k0)*ss(0,.25,t)); u=ss(.74,1.0,t); C=c+dd*(r_*(1-u)+np.linalg.norm(C-c,axis=1)*u)[:,None]; N=nz(N*(1-m)+N2*m)
        return C,N,t
    face=S.D[(S.edge<.010)&S.scalp]                                                             # directions just inside the hairline
    def hairline(side,n):
        q=face[(face[:,0]*side>.02)&(face[:,1]<.15)]; an=np.arctan2(q[:,0]*side,q[:,2]); o=np.argsort(an); q=q[o]; an=an[o]; q=q[q[:,2]*.1>-.0135]; an=np.arctan2(q[:,0]*side,q[:,2]); w=np.linspace(an[0]+.03,an[-1]-.02,n); return [nz(q[np.argmin(np.abs(an-x))]+rng.normal(0,.012,3)) for x in w]
    if "cap" in parts:                                                                          # the dark mass underneath: opaque, follows the head
        nt,npx=20,56; pole=nz(dr(G)*.55+np.array([0,.8,-.1])*.45); x=nz(np.cross(pole,(0,0,1))); y=np.cross(pole,x); V=[];U=[];ok=[]
        for j in range(nt):
            th=np.pi*(.02+.80*j/(nt-1)); d=np.cos(th)*pole+np.sin(th)*(np.cos(np.arange(npx)/npx*2*np.pi)[:,None]*x+np.sin(np.arange(npx)/npx*2*np.pi)[:,None]*y); e=S.look(S.edge,d); V.append(c+d*(S.look(S.R,d)+S.thick(d)*.50-.0015*(1-ss(0,.012,e)))[:,None]); U.append(np.stack([.01+.23*((np.arange(npx)*7/npx)%1),np.full(npx,VH*(.98-.96*j/(nt-1)))],1)); q=S.look(S.edge,d)>.0035; ok.append(q&(S.look(S.ear,d)<.25)&(V[-1][:,2]>mouth[2]+.004+.034*ss(.02,-.45,d[:,0]*SG)*1.0)&((d[:,1]>.12)|(d[:,2]>-.02)))
        V=np.array(V); U=np.array(U); ok=np.array(ok).astype(int); W=[];Q=[];F=[]
        n_=nz(np.cross(np.roll(V,-1,1)-np.roll(V,1,1),np.gradient(V,axis=0))); s=np.sign((n_*(V-c)).sum()); n_*=s; n_[0]=nz(V[0]-c)
        for j in range(nt-1):
            for i in range(npx):
                k=(i+1)%npx
                if ok[j,i]+ok[j,k]+ok[j+1,i]+ok[j+1,k]<4: continue
                b=len(W); W+=[V[j,i],V[j,k],V[j+1,k],V[j+1,i]]; Q+=[n_[j,i],n_[j,k],n_[j+1,k],n_[j+1,i]]; u0=U[j,i,0]; u1=u0+.0315; U4=[(u0,U[j,i,1]),(u1,U[j,i,1]),(u1,U[j+1,i,1]),(u0,U[j+1,i,1])]; U4=[(min(a,.244),q) for a,q in U4]; F+=[(b,b+1,b+2),(b,b+2,b+3)]; Q_=None; M_=U4; UU.append(U4) if False else None
                CU.extend(U4)
        W=np.array(W);Q=np.array(Q);F=np.array(F); fn=np.cross(W[F[:,1]]-W[F[:,0]],W[F[:,2]]-W[F[:,0]]); fl=(fn*Q[F[:,0]]).sum(1)<0; F[fl]=F[fl][:,::-1]; M.add(W,Q,np.array(CU),F,tag="cap")
    if "cap" in parts:                                                                          # an opaque core where all the hair gathers behind the ear
        A=[np.array(p) for p in ((SG*.036,.010,ez+.000),(SG*.050,.017,ez-.026),(SG*.057,.021,ez-.050),(SG*.062,.028,mouth[2]-.014),(SG*.066,.026,mouth[2]-.034))]; C=np.array(A); Rr=np.array([.018,.020,.0195,.017,.013]); k=10; an=np.arange(k+1)/k*2*np.pi; T=nz(np.gradient(C,axis=0)); u=nz(np.cross(T,(0,1.,0))); v=np.cross(T,u); Nc=u[:,None]*np.cos(an)[None,:,None]+v[:,None]*np.sin(an)[None,:,None]; V=C[:,None]+Nc*Rr[:,None,None]; U=np.stack([np.tile(.01+.23*np.abs((np.arange(k+1)/k*4)%2-1),(5,1)),np.tile((VH*np.linspace(.3,.7,5))[:,None],(1,k+1))],2); F=grid_faces(5,k+1); q=V.reshape(-1,3); fl=np.cross(q[F[0,1]]-q[F[0,0]],q[F[0,2]]-q[F[0,0]])@Nc.reshape(-1,3)[F[0,0]]; M.add(V,Nc,U,F if fl>0 else F[:,::-1],tag="cap")
    wid=lambda t,w: w*(.62+.38*ss(0,.12,t))*(1-.58*ss(.55,1.0,t))
    ends=lambda: np.array([SG*(.002+rng.normal(0,.007)),rng.normal(0,.009),rng.normal(0,.006)])
    if "base" in parts:
        for i in range(23):
            a=np.linspace(-2.5,2.5,23)[i]+J(.05); C,N,t=fan(a,14,.30,.92+J(.05),ends()); w=rng.uniform(.030,.040); ribbon(M,C,N,wid(t,w),COL['dense' if i%2 else 'a' if rng.random()<.5 else 'b'],.02,VH*rng.uniform(.66,.78),bulge=.09,roll=J(.07),tag='base',flip=rng.random()<.5)
        for side,nn in ((SG,14),(-SG,16)):
            for i in range(nn):
                f=(i+.4+J(.18))/nn*.86; d0=nz(onpart(f)+np.array([side*-.004,0,0])); C,N,t=path(d0,14,.42,.90+J(.05),side,1,end=ends()); w=rng.uniform(.030,.038); ribbon(M,C,N,wid(t,w),COL["dense" if i%2 else "a" if rng.random()<.5 else "b"],.04 if i%2 else .02,VH*rng.uniform(.64,.78),bulge=.09,roll=J(.08),tag="base",flip=rng.random()<.5)
            for d0 in hairline(side,34):
                d0=nz(d0+np.array([0,.02,.02])*abs(J(1))); C,N,t=path(d0,13,.04,.80+J(.05),side,1,end=ends()); w=rng.uniform(.012,.017); ribbon(M,C,N,wid(t,w)*(.55+.45*ss(0,.16,t)),COL["a" if rng.random()<.5 else "b"],.06,VH*rng.uniform(.64,.76),bulge=.015,round_=.18,roll=J(.03),tag="base",flip=rng.random()<.5)
    if "top" in parts:
        for i in range(13):
            a=rng.uniform(-2.4,2.4); C,N,t=fan(a,14,.5,1.08+J(.07),ends(),rng.uniform(.12,.5)); w=rng.uniform(.012,.020); ribbon(M,C,N,wid(t,w),COL["lock" if rng.random()<.5 else "a"],.02,VH*.98,bulge=.12,roll=J(.14),tag="top",flip=rng.random()<.5)                                                                          # looser, narrower locks over them
        for side,nn in ((SG,15),(-SG,17)):
            for i in range(nn):
                f=np.clip((i+.5)/nn+J(.03),0,1); d0=nz(onpart(f)+np.array([side*rng.uniform(.03,.30),J(.05),0])); C,N,t=path(d0,13,.55,1.10+J(.09),side,1,end=ends()); am=rng.uniform(.0015,.0045); C=C+nz(np.cross(nz(np.gradient(C,axis=0)),N))*(am*np.sin(t*rng.uniform(5,9)+rng.uniform(0,6)))[:,None]; w=rng.uniform(.011,.019); ribbon(M,C,N,wid(t,w),COL["lock" if rng.random()<.55 else "a"],.02,VH*rng.uniform(.8,.99),bulge=.12,roll=J(.16),tag="top",flip=rng.random()<.5)
    if "hairline" in parts:                                                                     # soft beginning of the hair
        for side in (SG,-SG):
            for q in range(46):
                f=rng.beta(1,1.25)*86; q0=np.radians(f); z=np.interp(f,LINE[:,0],LINE[:,1]); down=abs(J(.0042))-.0022; d=nz(np.array([side*np.sin(q0)*.076,-np.cos(q0)*.090,ez+z-down+.035-.035])-c+np.array([0,-.035,0])); far=down>0; C,N,t=path(d,6,0,0,side); L=rng.uniform(.011,.019) if far else rng.uniform(.016,.030); C0=c+d*(S.look(S.r0,d[None])[0]+.0004); C1=c+d*(S.look(S.r0,d[None])[0]); w_=nz(C[1]-C[0]); w_=nz(w_*.55+(np.array([side*(.75+J(.3)),J(.2),-.05+J(.35)-.3*f/86]) if far else np.array([side*(.3+J(.3)),.2+J(.2),.35*(1-f/86)+J(.25)]))); tt=np.linspace(0,1,4); bend=np.array([side*J(.25),0,-abs(J(.35))])
                X=C0+w_*(L*tt)[:,None]+bend*(L*tt**2*.5)[:,None]; dd=nz(X-c); rr=S.look(S.r0,dd)+.0007+(S.thick(dd)*.55+.0022)*ss(0,1,tt); X=c+dd*rr[:,None]; vv=.5 if far else rng.choice([0,.25,.5]); ribbon(M,X,nz(dd),np.full(4,rng.uniform(.006,.010) if far else rng.uniform(.007,.010)),COL["fuzz"],vv+.005,vv+.245,bulge=.03,cross=2,round_=.3,tag="fuzz",flip=rng.random()<.5)
    if "part" in parts:                                                                         # the parting: a pale line of scalp from the forehead to the wreath
        n=9; D=np.array([onpart(f) for f in np.linspace(-.005,.42,n)]); X=S.at(D,.62); X[0]=c+D[0]*(S.look(S.r0,D[:1])[0]+.0005); X[1]=(X[0]+X[2])/2+D[1]*.0004; X[:,0]+=.0012*np.sin(np.arange(n)*1.7); ribbon(M,X,D,np.linspace(.0050,.0034,n),COL["part"],.02,VH*.98,bulge=0,cross=2,round_=.1,tag="part")
    if "frame" in parts:                                                                        # curtain locks: from the parting out over the temple, then free beside the cheek
        def lock(side,f,fall,w,z,col,tip=0.0,wave=1.0,ph=0.0,n=21,cross=3):
            """from the hairline at f degrees, up a little, out over the temple and down beside the cheek"""
            q=np.radians(f); zl=np.interp(f,LINE[:,0],LINE[:,1]); d=nz(np.array([side*np.sin(q)*.078,-.035-np.cos(q)*.088,ez+zl-.0008+J(.0012)])-c); r0=c+d*S.look(S.r0,d[None])[0]; far=.0030*z; k=float(ss(0,45,f))
            K=np.array([r0,r0+d*(.0042+far)+np.array([side*(.010+.004*(1-k)),0,.0035*(1-k)]),(side*(.050+.012*k),-.112+.018*k,ez+.050-.008*k),(side*(.0715+far*.5+J(.0015)),-.092+J(.003),ez+.024+J(.003)),(side*(.0765+far*.5+J(.0015)),-.090+J(.003),ez-.014),(side*(.0745+far*.5+tip*.4+J(.003)),-.094+J(.004),ez-.014-(fall-.014)*.5),(side*(.0685+tip+J(.005)),-.099+J(.006),ez-fall)],float); kk=np.linspace(0,len(K)-1,n); C=np.stack([np.interp(kk,range(len(K)),K[:,a]) for a in range(3)],1); t=np.linspace(0,1,n)
            for _ in range(9): C[1:-1]=(C[:-2]+2*C[1:-1]+C[2:])/4
            e=ss(.38,.72,t); am=(.0010+.0017*t)*wave; C[:,0]+=side*am*np.sin(t*11+ph)*e; C[:,1]+=am*.9*np.cos(t*11+ph)*e; g=.0016+.0010*z; C[2:]=S.soup.out(C[2:],g)[0]
            for _ in range(3): C[1:-1]=(C[:-2]+2*C[1:-1]+C[2:])/4
            N=C-np.array([0,-.030,0]); N[:,2]=(C[:,2]-c[2])*(1-ss(.25,.55,t)); N=nz(N); T=nz(np.gradient(C,axis=0)); N=nz(N-T*(N*T).sum(1,keepdims=True)); ribbon(M,C,N,w*(.42+.58*ss(0,.22,t))*(1-.62*ss(.55,1,t)),COL[col],.01,VH*.995,bulge=.04,round_=.22,roll=J(.12)+np.linspace(0,J(.15),n),cross=cross,tag="frame",flip=rng.random()<.5)
        for side,dl in ((SG,.0),(-SG,.016)):
            p0=J(1.0)
            for i in range(4): lock(side,rng.uniform(4,16),.088+dl+rng.uniform(-.016,.016),rng.uniform(.0075,.0110),i%4,("lock","b","lock","sparse")[i%4],tip=.004+J(.004),ph=p0+J(.35))                # the curtain
            for i in range(3): lock(side,rng.uniform(22,46),.066+rng.uniform(-.016,.024),rng.uniform(.0050,.0085),i%3,("lock","sparse")[i%2],tip=-.002+J(.005),wave=1.3,ph=p0+.8+J(.5))        # shorter ones against the cheek
            for i in range(2): lock(side,rng.uniform(5,40),.120+rng.uniform(-.020,.024),rng.uniform(.0040,.0065),1+i%3,("sparse","wisp")[i%2],tip=.004+J(.008),wave=1.7,ph=p0+J(.9),cross=2)     # a few long single ones
    if "ear" in parts:                                                                          # hair drawn back over the top of the ear
        for side in (SG,-SG):
            for i in range(9):
                q=i/8; f=np.radians(54+30*q+J(2)); zl=np.interp(np.degrees(f),LINE[:,0],LINE[:,1]); d=nz(np.array([side*np.sin(f)*.077,-.035-np.cos(f)*.080,ez+zl+.003])-c); r0=c+d*S.look(S.r0,d[None])[0]; h=.030-.032*q; K=[r0,r0+d*.003+np.array([side*.002,.012,.001]),(side*.078,-.045,ez+h+.003),(side*.081,-.018,ez+h-.004),(side*.077,.010,ez+h-.018)]
                K+=[(side*.069,.026,ez-.045),tuple(G+ends())] if side==SG else [(side*.060,.040,ez-.030),(side*.030,.058,ez-.048),(-side*.022,.052,ez-.062),tuple(G+ends())]
                K=np.array(K,float); n=20; kk=np.linspace(0,len(K)-1,n); C=np.stack([np.interp(kk,range(len(K)),K[:,a]) for a in range(3)],1); t=np.linspace(0,1,n)
                for _ in range(5): C[1:-1]=(C[:-2]+2*C[1:-1]+C[2:])/4
                C[1:]=S.soup.out(C[1:],.0022+.0040*rng.random())[0]
                for _ in range(3): C[1:-1]=(C[:-2]+2*C[1:-1]+C[2:])/4
                N=nz(C-np.array([0,-.030,ez+.01])*[0,1,1]-np.stack([0*t,0*t,(C[:,2]-ez-.01)*.5],1)); T=nz(np.gradient(C,axis=0)); N=nz(N-T*(N*T).sum(1,keepdims=True)); ribbon(M,C,N,rng.uniform(.014,.020)*(.45+.55*ss(0,.2,t))*(1-.55*ss(.6,1,t)),COL["b" if i%2 else "a"],.01,VH*.76,bulge=.05,roll=J(.05),tag="ear",flip=rng.random()<.5)
    if "fly" in parts:
        for i in range(30):
            side=SG if rng.random()<.5 else -SG; d0=nz(onpart(rng.uniform(.05,1))+np.array([side*rng.uniform(.02,.7),J(.12),0])); C,N,t=path(d0,12,.9,1.08+abs(J(.07)),side); a=int(rng.integers(0,3)); b=int(rng.integers(6,10)); C=C[a:b]+0; N=N[a:b]; t=np.linspace(0,1,len(C)); C=C+N*(.0012+.0028*abs(J(1))*np.sin(t*np.pi))[:,None]; ribbon(M,C,N,np.full(len(C),rng.uniform(.010,.018)),COL["sparse" if rng.random()<.6 else "wisp"],.02,VH*.98,bulge=.05,cross=2,round_=.4,roll=J(.3),tag="fly")
    # --- the braid: three thick loose strands over the shoulder to the chest
    nk=H["neck_01"]; info={}
    if "braid" in parts:
        pts=np.array([G,(SG*.074,.020,mouth[2]-.050),(SG*.086,-.004,nk[2]-.030),(SG*.090,-.050,nk[2]-.062),(SG*.088,-.095,nk[2]-.108),(SG*.082,-.125,nk[2]-.170),(SG*.076,-.140,nk[2]-.235),(SG*.072,-.145,nk[2]-.300)]); m=56; C=np.stack([np.interp(np.linspace(0,len(pts)-1,m),range(len(pts)),pts[:,a]) for a in range(3)],1); rad=.0195
        for _ in range(10):
            C[1:-1]=(C[:-2]+2*C[1:-1]+C[2:])/4; q,n=wear.near(C); d=((C-q)*n).sum(1); C+=n*np.maximum(0,rad*.80-d)[:,None]*(np.arange(m)>1)[:,None]
        q,Nn=wear.near(C); Nn=np.array([Nn[max(0,i-5):i+6].mean(0) for i in range(m)]); T=nz(np.gradient(C,axis=0)); Nn=nz(Nn-T*(Nn*T).sum(1,keepdims=True)); B=nz(np.cross(T,Nn)); s=np.concatenate([[0],np.cumsum(np.linalg.norm(np.diff(C,axis=0),axis=1))]); L=s[-1]; k=s/L; tap=(1-.42*k**1.6)*(.80+.20*ss(0,.10,k)); sides=8; info.update(C=C,s=s,N=Nn,B=B,tap=tap); pit=.074
        for a in range(3):
            ph=2*np.pi*a/3+s/pit*2*np.pi; loose=1+.12*np.sin(s*47+a*2)+.07*np.sin(s*113+a); X=C+B*(.0128*np.sin(ph)*tap*loose)[:,None]+Nn*(.0066*np.sin(2*ph)*tap)[:,None]; D=nz(np.gradient(X,axis=0)); u=nz(B-D*(B*D).sum(1,keepdims=True)); v=np.cross(D,u); r=.0116*tap*(1+.10*np.sin(s*71+a*3)); an=np.arange(sides)/sides*2*np.pi; V=(X[:,None]+u[:,None]*(np.cos(an)[None,:,None]*r[:,None,None]*1.12)+v[:,None]*(np.sin(an)[None,:,None]*r[:,None,None]*.86)); Nv=nz(V-X[:,None]); 
            V2=np.concatenate([V,V[:,:1]],1); N2=np.concatenate([Nv,Nv[:,:1]],1); U=np.zeros((m,sides+1,2)); U[...,0]=.008+.236*np.abs(((np.arange(sides+1)/sides*2+a*.3)%2)-1)[None]; U[...,1]=(VH*(.02+.96*k))[:,None]; F=grid_faces(m,sides+1); fn=np.cross(V2.reshape(-1,3)[F[0,1]]-V2.reshape(-1,3)[F[0,0]],V2.reshape(-1,3)[F[0,2]]-V2.reshape(-1,3)[F[0,0]]); F=F if fn@N2.reshape(-1,3)[F[0,0]]>0 else F[:,::-1]; M.add(V2,N2,U,F,tag="braid")
            for z in range(9):                                                                 # hairs that have worked loose
                if z>6: continue
                i0=int(rng.integers(0,m-9)); ln=int(rng.integers(5,8)); sl=slice(i0,i0+ln); fi=lambda A: np.stack([np.interp(np.linspace(0,ln-1,ln*2),range(ln),A[:,k_]) for k_ in range(3)],1); out=nz(fi(X[sl]-C[sl]+Nn[sl]*.004)); tt=np.linspace(0,1,ln*2); Y=fi(X[sl]); 
                for _ in range(4): Y[1:-1]=(Y[:-2]+2*Y[1:-1]+Y[2:])/4; out[1:-1]=nz(out[:-2]+2*out[1:-1]+out[2:])
                Y=Y+out*(np.interp(tt,np.linspace(0,1,ln),r[sl])*.92+.0010+.0030*np.sin(tt*np.pi)*rng.uniform(.3,1.3))[:,None]; ribbon(M,Y,out,np.full(ln*2,rng.uniform(.007,.012)),COL["sparse" if z%4 else "lock"],.02,VH*rng.uniform(.7,.98),bulge=.10,round_=.5,roll=J(.2),tag="bwisp",flip=rng.random()<.5)
        for z in range(2):
            tt=np.linspace(0,1,15); i0=3+z*2; an=tt*2*np.pi*1.15+z*2.4; X=np.stack([C[int(i0+q*3)] for q in tt])+ (B[i0]*np.cos(an)[:,None]+Nn[i0]*np.sin(an)[:,None])*.0215; ribbon(M,X,nz(X-C[i0]),np.full(15,.016),COL['a'],.05,VH*.9,bulge=.10,tag='wrap')
        e,t0,b,n_=C[-1],T[-1],B[-1],Nn[-1]; info["end"]=(e,t0,b,n_)
        for z in range(11):                                                                   # the loose end
            a=z/11*2*np.pi; o=b*np.cos(a)+n_*np.sin(a); tt=np.linspace(0,1,6); ln=rng.uniform(.060,.085); Y=e+t0*(tt*ln-.004)[:,None]+o*((.0055+.007*np.sin(tt*2.6))*1.0)[:,None]+np.array([0,0,-1])*(tt**2*.006)[:,None]; ribbon(M,Y,np.tile(o,(6,1)),.014*(1-.35*tt),COL["lock"],.05,VH*.99,bulge=.12,tag="tuft",flip=z%2==0)
        an=np.arange(11)/10*2*np.pi; prof=((-.004,.0088),(-.003,.0112),(.003,.0118),(.009,.0110),(.010,.0086)); V=np.array([[e+t0*z+(b*np.cos(x)+n_*np.sin(x))*r for x in an] for z,r in prof]); Nv=np.array([[b*np.cos(x)+n_*np.sin(x) for x in an] for _ in prof]); U=np.array([[(.945+.05*np.sin(x*2.5)*.5,.02+.01*i) for x in an] for i in range(5)]); F=grid_faces(5,11); fn=np.cross(V.reshape(-1,3)[F[0,1]]-V.reshape(-1,3)[F[0,0]],V.reshape(-1,3)[F[0,2]]-V.reshape(-1,3)[F[0,0]]); F=F if fn@Nv.reshape(-1,3)[F[0,0]]>0 else F[:,::-1]; M.add(V,Nv,U,F,tag="tie")
    if "wreath" in parts: info["wreath"]=wreath(M,S,hl0,ez,rng)
    info.update(S=S,G=G,c=c); return M,info
CU=[]


def tangents(P,N,U,F):
    """smooth direction of u per vertex, so that a sheen runs along a lock without breaks (glTF: v runs along cross(N,T)*w)"""
    e1,e2=P[F[:,1]]-P[F[:,0]],P[F[:,2]]-P[F[:,0]]; d1,d2=U[F[:,1]]-U[F[:,0]],U[F[:,2]]-U[F[:,0]]; det=d1[:,0]*d2[:,1]-d2[:,0]*d1[:,1]; g=np.sign(det)[:,None]; tv=nz((e2*d1[:,:1]-e1*d2[:,:1])*g); V=np.zeros_like(P); tu=nz((e1*d2[:,1:]-e2*d1[:,1:])*g); W=np.zeros_like(P)
    for i in range(3): np.add.at(V,F[:,i],tv); np.add.at(W,F[:,i],tu)
    V=nz(V-N*(V*N).sum(1,keepdims=True)); T=nz(np.cross(V,N)); s=np.where((T*W).sum(1)<0,-1.,1.); return T*s[:,None],-s*1.0


def from_head(d,**k):
    """d: what iris.py saved about the head and the clothes"""
    CU.clear(); H=dict(zip([str(b) for b in d["bones"]],d["heads"])); M,info=make(d["P"],d["Fh"],d["scalp"].astype(bool),d["ears"].astype(bool),Soup(d["wearP"],d["wearF"]),float(d["ez"]),d["mouth"],H,**k); M.info=info; return M
def weights(P,tag,bones,H,chin):
    """rigid on the head; the braid follows the neck and then the chest"""
    ix={str(b):i for i,b in enumerate(bones)}; w=np.zeros((len(P),len(bones)),np.float32); q=ss(chin,chin-.13,P[:,2]); br=np.isin(tag,("braid","bwisp","wrap","tuft","tie")); q=np.where(br,q,0); w[:,ix["head"]]=1-q*.8; w[:,ix["neck_01"]]=q*.45; w[:,ix["spine_03"]]=q*.35; k=np.where(br,ss(chin-.06,H["neck_01"][2]-.02,P[:,2]),0)[:,None]; r=np.zeros_like(w); r[:,ix["spine_03"]]=.85; s="l" if P[br][:,0].mean()>0 else "r"; r[:,ix["clavicle_"+s]]=.15; return w*(1-k)+r*k
