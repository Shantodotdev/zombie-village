"""
Atlas of Iris's hair mesh: strands (upper three quarters), the flowers and leaves of wreath and basket below.
  python3 tools/villagers/iris_strands.py <outdir>      -> iris_hair_diff.webp (colour + coverage), iris_hair_nor.jpg
"""
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
f32=np.float32
ss=lambda a,b,x:(lambda t:t*t*(3-2*t))(np.clip((x-a)/(b-a),0,1))
from iris_hair import COL,VH
DARK,MID,LIGHT=f32((48,28,20)),f32((101,59,40)),f32((160,106,72))
def ramp(t):
    t=np.clip(t,0,1)[...,None]; return np.where(t<.5,DARK+(MID-DARK)*t*2,MID+(LIGHT-MID)*(t*2-1))
class Canvas:
    def __init__(s,size=1024,sc=2): s.S=size*sc; s.sc=sc; s.c=np.zeros((s.S,s.S,3),f32); s.c[:]=MID*.8; s.a=np.zeros((s.S,s.S),f32); s.n=np.zeros((s.S,s.S,2),f32)
    def strands(s,col,rng,n,kind,v=(0,VH)):
        S=s.S; x0,x1=col[0]*S,col[1]*S; y0,y1=int(v[0]*S),int(v[1]*S); H=y1-y0; t=(np.arange(H)+.5)/H; W=x1-x0; lockf=rng.uniform(0,6,8); lk=lambda x,tt: .5+.5*np.sin(x*9+lockf[0]+1.2*np.sin(tt*3+lockf[1]))*np.sin(x*23+lockf[2]+tt*2)
        order=np.argsort(rng.random(n)); 
        for q in range(n):
            u=(order[q]+rng.uniform(0,1))/n if kind=="dense" else rng.uniform(0,1); depth=q/n                      # later strands lie on top
            wave=rng.normal(0,.010)*np.sin(t*rng.uniform(3,9)+rng.uniform(0,6))+rng.normal(0,.006)*np.sin(t*rng.uniform(12,20)+rng.uniform(0,6)); e0,e1=0.,2.; hw=rng.uniform(.75,1.35)*s.sc*.62
            if kind=="dense": x=u+wave*2
            elif kind in("a","b"):
                e=abs(u-.5)*2; u=.5+(u-.5)*(1 if rng.random()<.85 else 1.0); gather=1-.35*t**2; x=.5+(u-.5)*.90*gather+wave*(1+2*t)+rng.normal(0,.03)*t; e0=rng.uniform(0,.13)+(.12*rng.random() if e>.8 else 0); e1=(1.05-rng.random()**2*.55*(.35+.65*e) if rng.random()<.75 else rng.uniform(.45,.95)) if kind=='a' else 1.02-rng.random()**1.2*.62*(.45+.55*e)
            elif kind=="lock": x=.5+(u-.5)*.84*(1-.80*t**1.4)*(1-.25*(1-t)**3)+wave*(1+3*t)+rng.normal(0,.05)*t**2; e0=rng.uniform(0,.12); e1=rng.uniform(.62,1.02)
            elif kind=="sparse": x=.5+(u-.5)*.9*(1-.3*t)+wave*3+rng.normal(0,.10)*t; e0=rng.uniform(0,.30); e1=rng.uniform(.5,1.0)
            elif kind=="wisp": x=.5+(u-.5)*.45*(1-.4*t)+wave*3+rng.normal(0,.22)*t**1.5; e0=0; e1=rng.uniform(.55,1.0)
            elif kind=="fuzz": x=u+rng.normal(0,.12)*t; e0=rng.uniform(0,.45); e1=e0+rng.uniform(.25,.6); hw*=.8
            x=np.clip(x,.02,.98); tone=.16+.62*depth*.75+.30*(lk(u,t)-.5)+rng.normal(0,.10)+.10*(t-.4); xc=x0+x*W; wd=hw*np.clip((e1-t)/.18,0,1)**.6*np.clip((t-e0)/.03+.0,0,1)
            for o in range(-3,4):
                xi=np.floor(xc).astype(int)+o; d=xi+.5-xc; cov=np.clip(wd+.5-np.abs(d),0,1)*(wd>.05); ok=(xi>=x0)&(xi<x1)&(cov>0)
                if not ok.any(): continue
                yy=np.arange(y0,y1)[ok]; xx=xi[ok]; cv=cov[ok][:,None]; sh=1-.35*np.clip(np.abs(d[ok])/np.maximum(wd[ok],.3),0,1)**2; c=ramp(tone[ok] if np.ndim(tone) else np.full(ok.sum(),tone))*sh[:,None]; a0=s.a[yy,xx][:,None]; out=cv+a0*(1-cv); s.c[yy,xx]=np.where(out>1e-4,(c*cv+s.c[yy,xx]*a0*(1-cv))/np.maximum(out,1e-4),c); s.a[yy,xx]=out[:,0]; nn=np.stack([np.clip(d[ok]/np.maximum(wd[ok],.5),-1,1),0*yy],1); s.n[yy,xx]=nn*cv+s.n[yy,xx]*(1-cv)
    def finish(s,nk=.55):
        a=s.a; c=s.c.copy(); f=a>.02
        for _ in range(24):
            for sh,ax in((1,0),(-1,0),(1,1),(-1,1)): r=np.roll(f,sh,ax)&~f; c[r]=np.roll(c,sh,ax)[r]; f|=r
        k=s.sc; S=s.S//k; box=lambda z:z.reshape(S,k,S,k,-1).mean((1,3)); A=box(a[...,None])[...,0]; C=box(c*np.maximum(a,.004)[...,None])/box(np.maximum(a,.004)[...,None]); n=box(s.n); N=np.dstack([n[...,0]*nk,n[...,1]*nk,np.ones((S,S))]); N/=np.linalg.norm(N,axis=2,keepdims=True)
        return np.dstack([np.clip(C,0,255),np.clip(A*1.12,0,1)*255]).astype(np.uint8),((N*.5+.5)*255).astype(np.uint8)
SLOT={k:(i%8,i//8) for i,k in enumerate(("daisy","cornflower","rose","buttercup","forgetme","bud","sprig","leaf","daisy2","rose2","lavender","fern","wicker","wicker2","ribbon","stem"))}   # 128 px squares under the strands


def slot(name,pad=.03):
    """u0, v0, u1, v1 of a flower in the atlas"""
    i,j=SLOT[name]; return (i+pad)/8,VH+(j+pad)/8,(i+1-pad)/8,VH+(j+1-pad)/8


def petals(X,Y,rng,n,r0,r1,w,cols,shape=2.2,notch=0.0,layers=1,curl=.25,dark=.55):
    """painted flower head: n petals per layer, seen from the front -> rgb, alpha, height"""
    c=np.zeros(X.shape+(3,),f32); a=np.zeros(X.shape,f32); h=np.zeros(X.shape,f32)
    for l in range(layers):
        s=1-.30*l; off=rng.uniform(0,6.28)
        for k in rng.permutation(n):
            an=off+2*np.pi*(k+rng.normal(0,.10))/n; L=r1*s*rng.uniform(.90,1.06); u=X*np.cos(an)+Y*np.sin(an); v=-X*np.sin(an)+Y*np.cos(an)+.05*np.sin(u*4+k); t=(u-r0*s)/(L-r0*s); wd=w*s*rng.uniform(.9,1.1)*np.clip(t,0,1)**.55*np.clip(1-np.clip(t,0,1)**(shape*3),0,1)**(1/shape); wd=wd*(1-notch*np.exp(-(v/(w*.28))**2)*ss(.75,1,t)); d=(wd-np.abs(v)); cov=np.clip(d/.018+.5,0,1)*(t>0)*(t<1.02)
            col=cols[0]+(cols[1]-cols[0])*np.clip(t,0,1)[...,None]; vein=.94+.06*np.sin(v*140+k*3)*ss(.1,.5,t); sh=(dark+(1-dark)*ss(0,.55,t))*vein*rng.uniform(.90,1.05)*(1-curl*np.clip(np.abs(v)/np.maximum(wd,.01),0,1)**3)*(1-.12*l); c=c*(1-cov[...,None])+col*sh[...,None]*cov[...,None]; a=np.maximum(a,cov); h=np.where(cov>.5,l*.3+.25*t+.2*(1-np.clip(np.abs(v)/np.maximum(wd,.01),0,1)**2),h)
    return c,a,h
def disc(c,a,h,X,Y,r,col,rng,rough=1.0):
    q=np.hypot(X,Y)/r; cov=np.clip((1-q)/.10,0,1); dots=.5+.5*np.sin(X/r*22+3*np.sin(Y/r*9))*np.sin(Y/r*22+2*np.sin(X/r*8)); s=(.62+.55*np.sqrt(np.clip(1-q*q,0,1)))*(1-.28*dots*rough); return c*(1-cov[...,None])+f32(col)*s[...,None]*cov[...,None],np.maximum(a,cov),np.where(cov>.5,1+.6*np.sqrt(np.clip(1-q*q,0,1)),h)
def leaves(X,Y,rng,pairs,cols,width=.16,length=.5,stem=(96,104,60)):
    c=np.zeros(X.shape+(3,),f32); a=np.zeros(X.shape,f32); h=np.zeros(X.shape,f32)
    def leaf(x0,y0,an,L,W):
        nonlocal c,a,h
        u=(X-x0)*np.cos(an)+(Y-y0)*np.sin(an); v=-(X-x0)*np.sin(an)+(Y-y0)*np.cos(an)+.10*L*np.sin(u/L*2.4); t=u/L; wd=W*np.sin(np.pi*np.clip(t,0,1)**.75)**.9; cov=np.clip((wd-np.abs(v))/.018+.5,0,1)*(t>0)*(t<1); rib=np.exp(-(v/.010)**2); side=np.abs(np.sin((u-np.abs(v)*1.2)/L*24))**6*.18; col=cols[0]+(cols[1]-cols[0])*np.clip(t*.6+.4*rng.random(),0,1)[...,None]; s=(.80+.20*np.clip(np.abs(v)/np.maximum(wd,.01),0,1))*(1-side)+.22*rib; c=c*(1-cov[...,None])+col*s[...,None]*cov[...,None]; a=np.maximum(a,cov); h=np.where(cov>.5,.3+.3*np.abs(v)/np.maximum(W,.01)-.2*rib,h)
    st=np.clip((.022-np.abs(X-.05*np.sin(Y*3)))/.014+.5,0,1)*(Y>-.95)*(Y<.75); c=c*(1-st[...,None])+f32(stem)*st[...,None]; a=np.maximum(a,st)
    for k in range(pairs):
        y=-.78+1.45*k/pairs
        for sg in (1,-1): leaf(.05*np.sin(y*3),y+sg*.04,np.pi/2-sg*rng.uniform(.75,1.15),length*rng.uniform(.8,1.1)*(1-.35*k/pairs),width*(1-.3*k/pairs))
    leaf(0.03,.55,np.pi/2,length*.8,width); return c,a,h
def flowers(cv,rng):
    S=cv.S; q=S//8; y,x=np.mgrid[0:q,0:q]; X=((x+.5)/q*2-1).astype(f32); Y=-((y+.5)/q*2-1).astype(f32); C=lambda *k:[f32(z) for z in k]
    def put(name,r):
        i,j=SLOT[name]; y0=int(VH*S)+j*q; sl=(slice(y0,y0+q),slice(i*q,(i+1)*q)); c,a,h=r; cv.c[sl]=c; cv.a[sl]=a; gx=np.gradient(h,axis=1)*q*.03; gy=np.gradient(h,axis=0)*q*.03; cv.n[sl]=np.clip(np.stack([-gx,gy],2),-1.5,1.5)
    for n_,pet,sc in (("daisy",17,1.0),("daisy2",14,.9)): c,a,h=petals(X,Y,rng,pet,.12,.93*sc,.155,C((206,202,190),(238,234,224)),shape=2.6,layers=1,curl=.18,dark=.72); put(n_,disc(c,a,h,X,Y,.27*sc,(214,158,38),rng))
    c,a,h=petals(X,Y,rng,9,.10,.93,.26,C((58,74,150),(94,122,204)),shape=1.2,notch=.75,layers=2,curl=.25,dark=.60); put("cornflower",disc(c,a,h,X,Y,.18,(70,46,110),rng))
    c,a,h=petals(X,Y,rng,5,.03,.93,.46,C((226,196,186),(214,142,146)),shape=1.7,notch=.35,layers=1,curl=.22,dark=.78); put("rose",disc(c,a,h,X,Y,.17,(206,168,70),rng))
    c,a,h=petals(X,Y,rng,6,.05,.92,.44,C((206,122,126),(228,172,168)),shape=1.8,notch=.2,layers=3,curl=.34,dark=.62); put("rose2",disc(c,a,h,X,Y,.10,(198,150,84),rng))
    c,a,h=petals(X,Y,rng,5,.03,.80,.42,C((206,160,36),(236,196,62)),shape=2.0,notch=.15,layers=1,curl=.25,dark=.74); put("buttercup",disc(c,a,h,X,Y,.18,(196,150,40),rng))
    c=np.zeros(X.shape+(3,),f32); a=np.zeros(X.shape,f32); h=a.copy()                             # a spray of forget-me-nots
    for k in range(9):
        x0,y0=rng.uniform(-.62,.62),rng.uniform(-.62,.62); r=.30; c1,a1,h1=petals((X-x0)/r,(Y-y0)/r,rng,5,.02,.95,.46,C((108,140,196),(142,170,216)),shape=2.2,curl=.2,dark=.8); c1,a1,h1=disc(c1,a1,h1,(X-x0)/r,(Y-y0)/r,.22,(226,196,96),rng); c=c*(1-a1[...,None])+c1*a1[...,None]; a=np.maximum(a,a1); h=np.where(a1>.5,h1*.5+.1*k,h)
    put("forgetme",(c,a,h)); c,a,h=petals(X,Y-.1,rng,5,.0,.62,.30,C((150,120,110),(214,150,150)),shape=1.6,layers=2,curl=.4,dark=.6); put("bud",(c,a,h))
    put("sprig",leaves(X,Y,rng,5,C((62,84,44),(108,130,70)),.13,.50)); put("leaf",leaves(X,Y,rng,3,C((56,80,42),(98,124,64)),.20,.62)); put("fern",leaves(X,Y,rng,9,C((70,94,48),(122,142,78)),.055,.46))
    c=np.zeros(X.shape+(3,),f32); a=np.zeros(X.shape,f32); h=a.copy(); st=np.clip((.020-np.abs(X-.04*np.sin(Y*3)))/.014+.5,0,1)*(Y<.3); c[:]=f32((98,112,72)); a=st                # lavender
    for k in range(46): yy=-.30+1.15*k/46; xx=.04*np.sin(yy*3)+rng.normal(0,.10)*(1-.55*max(0,yy)); r=rng.uniform(.05,.085); d=np.hypot((X-xx)/r,(Y-yy)/(r*1.4)); cov=np.clip((1-d)/.25,0,1); col=f32((112,96,158))*rng.uniform(.72,1.2); c=c*(1-cov[...,None])+col*(1.1-.35*d)[...,None]*cov[...,None]; a=np.maximum(a,cov); h=np.where(cov>.5,1-d,h)
    put("lavender",(c,a,h))
    for n_,f in (("wicker",7),("wicker2",5)):                                                    # woven willow, ribbon, stems
        row=np.floor((Y+1)*f); ph=(X+1)*f*np.pi+row*np.pi; w=np.sin(ph); lay=np.cos(((Y+1)*f%1-.5)*np.pi); t=(.72+.28*lay)*(.84+.16*w); g_=.9+.1*np.sin(X*160+row*9)*np.sin(Y*60); put(n_,(f32((158,118,72))*(t*g_)[...,None],np.ones_like(X),t*.8))
    t=.86+.10*np.sin((X+Y*.3)*90)*.5+.06*np.sin(Y*140); put("ribbon",(f32((206,196,174))*t[...,None],np.ones_like(X),t*.2)); t=.7+.3*np.cos(X*np.pi*4); put("stem",(f32((104,118,66))*(t*(.9+.1*np.sin(Y*30)))[...,None],np.ones_like(X),t*.4))


def atlas(seed=4):
    cv=Canvas(); r=np.random.default_rng(seed)
    cv.a[:int(VH*cv.S),int(COL["dense"][0]*cv.S):int(COL["dense"][1]*cv.S)]=1; cv.c[:int(VH*cv.S),:int(.25*cv.S)]=DARK
    cv.strands(COL["dense"],r,900,"dense"); cv.strands(COL["a"],r,430,"a"); cv.strands(COL["b"],r,360,"b"); cv.strands(COL["lock"],r,230,"lock"); cv.strands(COL["sparse"],r,75,"sparse"); cv.strands(COL["wisp"],r,13,"wisp"); cv.strands(COL["fuzz"],r,60,"fuzz",(0,.25)); cv.strands(COL["fuzz"],r,40,"fuzz",(.25,.5)); cv.strands(COL["fuzz"],r,26,"fuzz",(.5,.75))
    x0,x1=int(COL["part"][0]*cv.S),int(COL["part"][1]*cv.S); H=int(VH*cv.S); w=x1-x0; x=(np.arange(w)+.5)/w*2-1; y=np.arange(H)[:,None]; e=.42+.16*np.sin(y*.021)+.10*np.sin(y*.063+1)+r.normal(0,.10,(H,1)); cv.a[:H,x0:x1]=np.clip((e-np.abs(x))/.35+.5,0,1); cv.c[:H,x0:x1]=f32((176,126,102))*(1-.45*np.clip(np.abs(x)/.6,0,1)**2)[None,:,None]
    flowers(cv,r); return cv


if __name__=="__main__":
    import sys, os
    out=sys.argv[1]; d,n=atlas().finish(); f=os.path.join(out,"iris_hair_diff.webp"); Image.fromarray(d).save(f,quality=80,exact=True,method=5); Image.fromarray(n).save(os.path.join(out,"iris_hair_nor.jpg"),quality=76,subsampling=2); print("STRANDS",os.path.getsize(f)//1024,os.path.getsize(os.path.join(out,"iris_hair_nor.jpg"))//1024,"KB")
