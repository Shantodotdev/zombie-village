import json,struct,sys
def load(p):
    b=open(p,'rb').read()
    l=struct.unpack('<I',b[12:16])[0]
    return json.loads(b[20:20+l]), b
for p in sys.argv[1:]:
    g,b=load(p)
    print(p,len(b)//1024,'KB')
    print(' anims',[(a.get('name'),) for a in g.get('animations',[])])
    print(' nodes',len(g['nodes']),'skins',len(g.get('skins',[])),'meshes',[m.get('name') for m in g['meshes']])
    print(' materials',[(m.get('name'),m.get('alphaMode'),m.get('doubleSided')) for m in g.get('materials',[])])
    print(' images',[(i.get('name'),i.get('mimeType')) for i in g.get('images',[])])
