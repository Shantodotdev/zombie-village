import sys
from PIL import Image, ImageDraw
out=sys.argv[1]; cols=int(sys.argv[2]); files=sys.argv[3:]
ims=[Image.open(f).convert('RGBA') for f in files]
w,h=ims[0].size
rows=(len(ims)+cols-1)//cols
S=Image.new('RGB',(cols*w,rows*h),(100,120,140)); d=ImageDraw.Draw(S)
for i,im in enumerate(ims):
    bg=Image.new('RGBA',im.size,(100,120,140,255)); bg.alpha_composite(im)
    S.paste(bg.convert('RGB'),((i%cols)*w,(i//cols)*h)); d.text(((i%cols)*w+4,(i//cols)*h+4),files[i].split('/')[-1],fill=(255,255,0))
S.save(out)
