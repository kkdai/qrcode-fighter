import bpy,math,random,sys,os,re
from mathutils import Vector
W=os.environ.get('CHARFORGE_WORK') or sys.exit('set CHARFORGE_WORK');T=W+'/tex/';R=random.Random(7)
bpy.ops.wm.read_factory_settings(use_empty=True);sc=bpy.context.scene
COL={n:bpy.data.collections.new(n) for n in('sky','near','ground','light')}
for c in COL.values():sc.collection.children.link(c)
cur='near'
def link(o,c=None):
    for k in list(o.users_collection):k.objects.unlink(o)
    COL[c or cur].objects.link(o);return o
def principled(m):return next(n for n in m.node_tree.nodes if n.type=='BSDF_PRINCIPLED')
MC={}
def tex(k,scale=1,tint=(1,1,1),wet=False,rough=1):
    key=(k,scale,tint,wet)
    if key in MC:return MC[key]
    m=bpy.data.materials.new(k);m.use_nodes=True;nt=m.node_tree;b=principled(m)
    g=nt.nodes.new('ShaderNodeNewGeometry');mp=nt.nodes.new('ShaderNodeMapping');mp.inputs['Scale'].default_value=(1/scale,)*3;nt.links.new(g.outputs['Position'],mp.inputs[0])
    def im(n,cs):
        i=nt.nodes.new('ShaderNodeTexImage');i.image=bpy.data.images.load(f'{T}{k}/{n}.jpg',check_existing=True);i.image.colorspace_settings.name=cs;i.projection='BOX';i.projection_blend=.2;nt.links.new(mp.outputs[0],i.inputs[0]);return i
    x=nt.nodes.new('ShaderNodeMix');x.data_type='RGBA';x.blend_type='MULTIPLY';x.inputs[0].default_value=1;nt.links.new(im('Diffuse','sRGB').outputs[0],x.inputs[6]);x.inputs[7].default_value=(*tint,1);nt.links.new(x.outputs[2],b.inputs['Base Color'])
    r=im('Rough','Non-Color');bw=nt.nodes.new('ShaderNodeRGBToBW');nt.links.new(r.outputs[0],bw.inputs[0])
    bp=nt.nodes.new('ShaderNodeBump');bp.inputs['Distance'].default_value=.02;bp.inputs['Strength'].default_value=.6;nt.links.new(im('Diffuse','sRGB').outputs[0],bp.inputs['Height']);nt.links.new(bp.outputs[0],b.inputs['Normal'])
    if wet:
        n=nt.nodes.new('ShaderNodeTexNoise');n.inputs['Scale'].default_value=.35;n.inputs['Detail'].default_value=3;nt.links.new(g.outputs['Position'],n.inputs[0])
        cr=nt.nodes.new('ShaderNodeMapRange');cr.inputs[1].default_value=.46;cr.inputs[2].default_value=.64;cr.inputs[3].default_value=.34;cr.inputs[4].default_value=.045;nt.links.new(n.outputs[0],cr.inputs[0]);nt.links.new(cr.outputs[0],b.inputs['Roughness'])
    else:nt.links.new(bw.outputs[0],b.inputs['Roughness'])
    MC[key]=m;return m
def flat(name,c,rough=.8,metal=0,em=0):
    k=(name,c,em)
    if k in MC:return MC[k]
    m=bpy.data.materials.new(name);m.use_nodes=True;b=principled(m);b.inputs['Base Color'].default_value=(*c,1);b.inputs['Roughness'].default_value=rough;b.inputs['Metallic'].default_value=metal
    if em:b.inputs['Emission Color'].default_value=(*c,1);b.inputs['Emission Strength'].default_value=em
    MC[k]=m;return m
def mesh(n,v,f,m,smooth=False):
    me=bpy.data.meshes.new(n);me.from_pydata(v,[],f);me.materials.append(m);o=bpy.data.objects.new(n,me);COL[cur].objects.link(o)
    for p in me.polygons:p.use_smooth=smooth
    return o
def box(x,y,z,w,d,h,m,rz=0,ry=0):
    "centre x,y; bottom z"
    a,b,c=w/2,d/2,h/2;o=mesh('box',[(i*a,j*b,k*c) for i in(-1,1) for j in(-1,1) for k in(-1,1)],[(0,1,3,2),(4,6,7,5),(0,4,5,1),(2,3,7,6),(0,2,6,4),(1,5,7,3)],m);o.location=(x,y,z+c);o.rotation_euler=(0,ry,rz)
    if min(w,d,h)>.03:q=o.modifiers.new('b','BEVEL');q.width=min(.02,min(w,d,h)*.15);q.segments=2
    return o
def light(x,y,z,e,c=(1,.52,.2),r=.12):
    l=bpy.data.lights.new('p','POINT');l.energy=e;l.color=c;l.shadow_soft_size=r;o=bpy.data.objects.new('p',l);o.location=(x,y,z);COL['light'].objects.link(o)
PROT={}
def prop(k,x,y,z,h=None,rz=None,s=None):
    if k not in PROT:
        bpy.ops.object.select_all(action='DESELECT');bpy.ops.import_scene.gltf(filepath=f'{T}{k}/{k}.gltf');ob=[o for o in bpy.context.selected_objects];ms=[o for o in ob if o.type=='MESH']
        bpy.context.view_layer.update();parts=[]
        for o in ms:me=o.data.copy();me.transform(o.matrix_world);parts.append(me)
        for o in ob:bpy.data.objects.remove(o)
        vs=[v.co for me in parts for v in me.vertices];lo=[min(v[i] for v in vs) for i in range(3)];hi=[max(v[i] for v in vs) for i in range(3)]
        from mathutils import Matrix
        for me in parts:me.transform(Matrix.Translation((-(lo[0]+hi[0])/2,-(lo[1]+hi[1])/2,-lo[2])))
        PROT[k]=(parts,hi[2]-lo[2])
    parts,H=PROT[k];q=(h/H) if h else (s or 1);rz=R.uniform(0,6.28) if rz is None else rz
    for me in parts:o=bpy.data.objects.new(k,me);COL[cur].objects.link(o);o.location=(x,y,z);o.scale=(q,)*3;o.rotation_euler=(0,0,rz)
# --- rainy back street behind a basketball court. Kerb line is y=0, 40 logical px per metre.
NEON={'red':(1,.045,.03),'amber':(1,.36,.05),'cyan':(.05,.72,1),'pink':(1,.07,.38),'green':(.08,1,.36)}
FONT=next((f for f in('/System/Library/Fonts/STHeiti Medium.ttc','/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc') if os.path.exists(f)),None)
def text(s,x,y,z,size,m,ext=.01,outline=0):
    c=bpy.data.curves.new('t','FONT');c.body=s;c.size=size;c.align_x='CENTER';c.align_y='CENTER';c.extrude=ext;c.fill_mode='NONE' if outline else 'BOTH';c.bevel_depth=outline
    if FONT:c.font=bpy.data.fonts.load(FONT,check_existing=True)
    c.materials.append(m);o=bpy.data.objects.new('t',c);o.location=(x,y,z);o.rotation_euler=(math.pi/2,0,0);COL[cur].objects.link(o);return o
def area(x,y,z,sx,sy,e,c,rot=(math.pi/2,0,0)):
    l=bpy.data.lights.new('a','AREA');l.shape='RECTANGLE';l.size=sx;l.size_y=sy;l.energy=e;l.color=c;o=bpy.data.objects.new('a',l);o.location=(x,y,z);o.rotation_euler=rot;COL['light'].objects.link(o)
def part(k,names,x,y,z,rz=0,s=1):
    "import chosen meshes of a kit, centred on x/y, standing on z"
    key=(k,names)
    if key not in PROT:
        from mathutils import Matrix
        bpy.ops.object.select_all(action='DESELECT');bpy.ops.import_scene.gltf(filepath=f'{T}{k}/{k}.gltf');ob=list(bpy.context.selected_objects);bpy.context.view_layer.update();ps=[]
        for o in ob:
            if o.type=='MESH' and any(re.fullmatch(n,o.name) for n in names):me=o.data.copy();me.transform(o.matrix_world);ps.append(me)
        for o in ob:bpy.data.objects.remove(o)
        vs=[v.co for me in ps for v in me.vertices];lo=[min(v[i] for v in vs) for i in range(3)];hi=[max(v[i] for v in vs) for i in range(3)]
        for me in ps:me.transform(Matrix.Translation((-(lo[0]+hi[0])/2,-(lo[1]+hi[1])/2,-lo[2])))
        PROT[key]=ps
    for me in PROT[key]:o=bpy.data.objects.new('inst',me);COL[cur].objects.link(o);o.location=(x,y,z);o.rotation_euler=(0,0,rz);o.scale=(s,)*3
IRON=lambda:flat('iron',(.05,.055,.06),.45,.8)
def pipe(pts,r,m):
    c=bpy.data.curves.new('p','CURVE');c.dimensions='3D';c.bevel_depth=r;s=c.splines.new('POLY');s.points.add(len(pts)-1)
    for a,b in zip(s.points,pts):a.co=(*b,1)
    c.materials.append(m);COL[cur].objects.link(bpy.data.objects.new('p',c))
def cable(a,b,sag,r=.014):
    A,B=Vector(a),Vector(b);pipe([tuple(A.lerp(B,i/20)-Vector((0,0,sag*4*(i/20)*(1-i/20)))) for i in range(21)],r,flat('cable',(.01,.01,.012),.6))
LIT=[((1,.62,.28),1.5),((1,.74,.42),1.2),((.95,.5,.18),1.3),((.62,.86,1),1.1)]
def lit_glass(i):
    c,e=LIT[i];k=('lit',i)
    if k in MC:return MC[k]
    m=bpy.data.materials.new(f'lit{i}');m.use_nodes=True;nt=m.node_tree;b=principled(m);b.inputs['Roughness'].default_value=.25;b.inputs['Base Color'].default_value=(.05,.05,.05,1)
    g=nt.nodes.new('ShaderNodeNewGeometry');n=nt.nodes.new('ShaderNodeTexNoise');n.inputs['Scale'].default_value=1.7;n.inputs['Detail'].default_value=5;nt.links.new(g.outputs['Position'],n.inputs[0]);r=nt.nodes.new('ShaderNodeMapRange');r.inputs[1].default_value=.3;r.inputs[2].default_value=.7;r.inputs[3].default_value=e*.25;r.inputs[4].default_value=e*1.5;nt.links.new(n.outputs[0],r.inputs[0]);nt.links.new(r.outputs[0],b.inputs['Emission Strength']);b.inputs['Emission Color'].default_value=(*c,1);MC[k]=m;return m
def window(x,y,z,w,h,lit,cage):
    fr=flat('alu',(.22,.23,.23),.4,.6);box(x,y+.05,z,w,.05,h,lit_glass(R.randrange(4)) if lit else flat('dark',(.012,.017,.024),.08))
    for a,b,c,d in((x-w/2,z,.06,h),(x+w/2,z,.06,h),(x,z,.05,h)):box(a,y,b,c,.08,d,fr)
    for zz in(z-.03,z+h*.66,z+h):box(x,y,zz,w+.08,.09,.05,fr)
    if lit and R.random()<.55:box(x+w*.25*R.choice((-1,1)),y+.015,z+.02,w*.46,.02,h-.04,flat('curtain',(.3,.22,.15),.9,0,.10))
    box(x,y-.13,z-.12,w+.25,.28,.09,tex('concrete_wall_004',2,(.5,.5,.5)))
    if cage:
        m=flat('cage',(.16,.15,.14),.5,.7);d=.42
        for zz in(z-.08,z+h*.35,z+h*.7,z+h+.05):
            pipe([(x-w/2-.1,y,zz),(x-w/2-.1,y-d,zz),(x+w/2+.1,y-d,zz),(x+w/2+.1,y,zz)],.014,m)
        for i in range(int(w/.14)+2):
            xx=x-w/2-.1+i*(w+.2)/(int(w/.14)+1);pipe([(xx,y-d,z-.08),(xx,y-d,z+h+.05)],.008,m)
        box(x,y-d/2,z+h+.06,w+.3,d+.15,.02,tex('corrugated_iron_02',1.5,(.45,.5,.48)))
        if R.random()<.7:
            for i in range(R.randint(1,3)):prop(R.choice(('potted_plant_02','potted_plant_04')),x-w*.3+i*w*.3,y-d*.55,z-.06,h=R.uniform(.35,.6))
def laundry(x,y,z,w):
    pipe([(x-w/2,y-.75,z),(x+w/2,y-.75,z)],.018,IRON())
    for sx in(-1,1):pipe([(x+sx*w/2,y,z),(x+sx*w/2,y-.75,z)],.014,IRON())
    k=-w/2+.15
    while k<w/2-.2:
        q=R.uniform(.28,.5);h=R.uniform(.5,.95);c=R.choice(((.5,.5,.48),(.08,.13,.25),(.35,.06,.05),(.1,.1,.11),(.45,.36,.2)))
        nx,nz=8,8;v=[(x+k+q*i/nx,y-.75+.045*math.sin(i*1.6+k*9)*(j/nz),z-h*j/nz) for j in range(nz+1) for i in range(nx+1)]
        mesh('cl',v,[(j*9+i,j*9+i+1,j*9+i+10,j*9+i+9) for j in range(nz) for i in range(nx)],flat(f'cl{c}',c,.95),True);k+=q+R.uniform(.06,.2)
def awning(x,y,z,w,d,m,drop=.55):
    n=max(8,int(w*6));v=[];f=[]
    for j in range(9):
        t=j/8
        for i in range(n+1):v.append((x-w/2+w*i/n,y-d*t,z-drop*t-.05*math.sin(math.pi*t)-.025*abs(math.sin(i*.9))*t))
    for i in range(n+1):v.append((x-w/2+w*i/n,y-d-.01,z-drop-.2-.03*(i%2)))
    for j in range(9):
        for i in range(n):a=j*(n+1)+i;f.append((a,a+1,a+n+2,a+n+1))
    o=mesh('aw',v,f,m,True);q=o.modifiers.new('t','SOLIDIFY');q.thickness=.02
    for sx in(-1,1):pipe([(x+sx*w/2,y,z-drop-.1),(x+sx*w/2,y-d,z-drop)],.02,IRON())
def stripes(c1,c2):
    k=('st',c1,c2)
    if k in MC:return MC[k]
    m=bpy.data.materials.new('st');m.use_nodes=True;nt=m.node_tree;b=principled(m);g=nt.nodes.new('ShaderNodeNewGeometry');s=nt.nodes.new('ShaderNodeSeparateXYZ');nt.links.new(g.outputs['Position'],s.inputs[0]);a=nt.nodes.new('ShaderNodeMath');a.operation='MULTIPLY';a.inputs[1].default_value=2.6;nt.links.new(s.outputs[0],a.inputs[0]);f=nt.nodes.new('ShaderNodeMath');f.operation='FRACT';nt.links.new(a.outputs[0],f.inputs[0]);gt=nt.nodes.new('ShaderNodeMath');gt.operation='GREATER_THAN';gt.inputs[1].default_value=.5;nt.links.new(f.outputs[0],gt.inputs[0])
    x=nt.nodes.new('ShaderNodeMix');x.data_type='RGBA';nt.links.new(gt.outputs[0],x.inputs[0]);x.inputs[6].default_value=(*c1,1);x.inputs[7].default_value=(*c2,1);nt.links.new(x.outputs[2],b.inputs['Base Color']);b.inputs['Roughness'].default_value=.42;b.inputs['Transmission Weight'].default_value=.0;MC[k]=m;return m
def vsign(s,x,y,z,col,size=1.0,frame=True):
    "vertical neon sign; z is its top"
    n=len(s);c=NEON[col];H=n*size*1.12+.35;W_=size*1.3
    box(x,y+.1,z-H,W_,.2,H,flat('signbox',(.035,.03,.035),.35,.4))
    for i,ch in enumerate(s):
        zz=z-.17-size*1.12*(i+.5);text(ch,x,y-.03,zz,size*.98,flat('sg'+col,c,.5,0,3.2),.02)
    if frame:
        a,b=W_/2-.07,.07;pipe([(x-a,y-.04,z-b),(x+a,y-.04,z-b),(x+a,y-.04,z-H+b),(x-a,y-.04,z-H+b),(x-a,y-.04,z-b)],.022,flat('sf'+col,c,.5,0,6))
    area(x,y-.35,z-H/2,W_,H,95*size*n/3,c)
    for zz in(z-.4,z-H+.4):pipe([(x+W_/2,y+.1,zz),(x+W_/2+.3,y+1.0,zz)],.03,IRON())
def shop(x,y,w,kind):
    "ground floor opening, 2.9 m high"
    conc=tex('concrete_wall_004',2.2,(.42,.42,.42))
    for sx in(-1,1):box(x+sx*(w/2-.12),y+.1,0,.28,.5,3.1,tex('square_tiled_wall',1.4,(.34,.42,.42)))
    if kind=='shut':
        box(x,y+.18,.05,w-.5,.08,2.6,tex('painted_metal_shutter' if R.random()<.5 else 'worn_shutter',2.4,(.42,.5,.52)));box(x,y+.05,2.6,w-.4,.35,.4,tex('rusty_corrugated_iron',1.5,(.5,.5,.5)));return
    c=(1,.66,.32) if kind!='cool' else (.72,.92,1)
    box(x,y+2.9,0,w-.4,.1,3,tex('square_tiled_wall',1.2,(.8,.78,.7)));box(x,y+1.5,2.85,w-.4,2.8,.1,conc);box(x,y+1.5,.0,w-.4,2.8,.03,tex('pavement_03',1.5,(.5,.48,.45)))
    for i in range(max(1,int(w/1.5))):xx=x-w/2+.9+i*1.5;box(xx,y+1.1,2.72,1.1,.07,.05,flat('tube'+kind,c,.5,0,26));area(xx,y+1.1,2.66,1.1,.3,70,c,(0,0,0))
    for zz in(.7,1.2,1.7,2.15):
        box(x,y+2.65,zz,w-.7,.35,.03,tex('wooden_planks',1.5,(.5,.4,.3)));k=x-w/2+.5
        while k<x+w/2-.45:q=R.uniform(.07,.34);h=R.uniform(.08,.38);box(k,y+2.6,zz+.03,q,.16,h,flat(f'g{int(k*37)%9}',[(.5,.07,.04),(.6,.4,.08),(.08,.25,.12),(.1,.2,.4),(.6,.55,.45),(.45,.2,.08),(.3,.06,.2),(.08,.3,.34),(.55,.5,.1)][int(k*37)%9],.6));k+=q+.05
    box(x-w*.16,y+.7,0,w*.5,.6,.92,tex('square_tiled_wall',.9,(.5,.56,.54)));box(x-w*.16,y+.7,.92,w*.52,.66,.05,flat('steel',(.5,.5,.5),.25,.9))
    for i in range(4):prop(R.choice(('wooden_bowl_01','jug_01','ceramic_vase_02')),x-w*.34+i*.35,y+.65,.97,h=.17)
TONES=dict(tile='rectangular_facade_tiles',mosaic='square_tiled_wall',conc='concrete_wall_007',pl='worn_plaster_wall',yel='yellow_plaster_02')
def block(x,y,w,floors,skin,tint,kind,bays=3,top=True,d=6):
    "walk-up apartment block: shop below, caged windows, AC units and balconies above"
    m=tex(TONES[skin],2.6,tint);g=3.1;fh=3.0;H=g+floors*fh;box(x,y+d/2+.3,g,w,d,H-g,m);shop(x,y+.25,w,kind);box(x,y+.35,2.95,w+.1,1.0,.35,tex('concrete_wall_004',2.2,(.4,.4,.4)))
    bw=w/bays
    for f in range(floors):
        z=g+f*fh;box(x,y+.2,z+fh-.12,w+.12,.36,.2,tex('concrete_wall_004',2,(.38,.38,.38)))
        for b in range(bays):
            bx=x-w/2+bw*(b+.5);r=R.random();lit=R.random()<.58
            if r<.24:  # balcony
                box(bx,y-.15,z+.05,bw*.9,1.0,.14,tex('concrete_wall_004',2,(.4,.4,.4)));box(bx,y+.22,z+.2,bw*.74,.06,2.2,lit_glass(R.randrange(4)) if lit else flat('dark',(.012,.017,.024),.08))
                gm=flat('rail',(.10,.16,.15),.45,.6)
                for k in range(int(bw*.9/.13)+1):xx=bx-bw*.45+k*.13;pipe([(xx,y-.62,z+.2),(xx,y-.62,z+1.1)],.009,gm)
                pipe([(bx-bw*.45,y-.62,z+1.1),(bx+bw*.45,y-.62,z+1.1)],.025,gm)
                if R.random()<.75:laundry(bx,y+.1,z+2.25,bw*.8)
                if R.random()<.6:prop('potted_plant_02',bx+bw*.3,y-.3,z+.19,h=.8)
            else:window(bx,y+.28,z+.95,min(1.55,bw*.68),1.35,lit,r<.62)
            if R.random()<.42:part('exterior_aircon_unit',('exterior_aircon_unit' if R.random()<.5 else 'exterior_aircon_unit_rusted',),bx+bw*.40*R.choice((-1,1)),y-.02,z+.15+R.uniform(0,.25),0,.85)
    for _ in range(2):xx=x+R.uniform(-.45,.45)*w;pipe([(xx,y+.2,g),(xx,y+.2,H)],.05,flat('pvc',(.28,.29,.28),.5))
    if top:
        box(x,y+.35,H,w+.15,.25,.8,tex('concrete_wall_004',2.4,(.42,.42,.42)))
        if R.random()<.8:box(x-w*.18,y+2.4,H,w*.55,3,2.3,tex('corrugated_iron_02',1.6,(.32,.44,.42)));box(x-w*.18,y+2.2,H+2.3,w*.62,3.6,.08,tex('rusty_corrugated_iron',1.6,(.55,.45,.4)));window(x-w*.2,y+.88,H+.85,1.3,.9,True,False)
        tx=x+w*.3;bpy.ops.mesh.primitive_cylinder_add(radius=.62,depth=1.5,location=(tx,y+1.6,H+1.9),vertices=32);o=link(bpy.context.object);o.data.materials.append(flat('tank',(.5,.52,.55),.28,.9))
        for sx in(-1,1):
            for sy in(-1,1):pipe([(tx+sx*.45,y+1.6+sy*.45,H),(tx+sx*.45,y+1.6+sy*.45,H+1.2)],.03,IRON())
        for k in range(2):xx=x+R.uniform(-.4,.4)*w;pipe([(xx,y+1,H),(xx,y+1,H+2.6)],.016,IRON());[pipe([(xx-.45+.08*q,y+1,H+2.5-.16*q),(xx+.45-.08*q,y+1,H+2.5-.16*q)],.01,IRON()) for q in range(4)]
Y=4.6
block(-14.6,Y+.2,5.0,4,'tile',(.42,.5,.52),'warm');block(-9.5,Y,5.0,5,'conc',(.46,.47,.48),'cool');block(-4.55,Y+.25,4.7,4,'yel',(.5,.44,.34),'warm')
block(3.4,Y+.1,5.0,5,'mosaic',(.4,.5,.5),'warm');block(8.5,Y+.3,5.0,4,'pl',(.5,.45,.42),'shut');block(13.7,Y,5.2,5,'tile',(.5,.42,.36),'warm')
# alley between the blocks: a low tin-roofed shack and a glow at the end
box(-.55,Y+7,0,4,.3,7,tex('concrete_wall_007',2.5,(.35,.36,.38)));box(-.7,Y+2.2,0,2.6,2.6,3.0,tex('rusty_corrugated_iron',1.8,(.5,.5,.5)));box(-.6,Y+2,3.0,3.2,3.4,.08,tex('corrugated_iron_02',1.5,(.4,.5,.48)));shop(-.6,Y+.7,2.9,'warm');awning(-.6,Y+.7,3.0,3.0,1.5,stripes((.5,.12,.03),(.52,.42,.3)))
for z in(5.2,7.4):window(-.3,Y+6.8,z,1.3,1.2,True,False)
OR,GR,BL=stripes((.55,.07,.01),(.42,.30,.16)),stripes((.01,.16,.07),(.30,.33,.26)),stripes((.01,.05,.22),(.28,.31,.36))
awning(-14.6,Y+.2,2.95,4.8,1.7,GR);awning(-9.5,Y,2.95,4.7,1.5,BL);awning(-4.55,Y+.25,2.95,4.5,1.8,OR);awning(3.4,Y+.1,2.95,4.8,1.8,OR);awning(13.7,Y,2.95,4.9,1.7,GR)
vsign('茶行',-10.9,Y-1.1,9.6,'cyan',.95);vsign('小吃店',-2.35,Y-.9,9.3,'amber',.92);vsign('熱炒',1.35,Y-1.3,11.6,'red',1.25);vsign('大旅社',6.25,Y-1.1,12.2,'pink',1.0);vsign('麵',11.05,Y-1.2,8.0,'green',1.15)
def hsign(s,x,y,z,w,col,bg=(.5,.5,.48)):
    y-=1.05;z-=.08
    box(x,y+.06,z,w,.12,.62,flat(f'hb{bg}',tuple(q*q for q in bg),.5,0,.5));text(s,x,y-.02,z+.3,.5,flat(f'hs{col}',col,.5),.006)
hsign('阿姨古早味麵線',-4.55,Y-.05,3.1,4.0,(.5,.03,.02),(.7,.52,.2));hsign('五金百貨',-9.5,Y-.3,3.1,3.2,(.03,.06,.3),(.5,.62,.68));hsign('深夜食堂',3.4,Y-.2,3.1,3.4,(.95,.85,.6),(.35,.03,.02));hsign('永興冰果室',13.7,Y-.3,3.1,3.6,(.02,.2,.1),(.55,.62,.5));hsign('機車行',8.5,Y+0,3.1,2.6,(.5,.03,.02),(.6,.58,.5))
# street furniture on the pavement (y 0.3..4)
part('painted_wooden_bench',('.*',),-7.3,1.5,.14);part('painted_wooden_bench',('.*',),10.2,1.5,.14)
for x,r in((-6.1,0),(8.9,.4),(-12.9,1)):part('metal_trash_can',('metal_trash_can','metal_trash_can_handle.*') if r else ('metal_trash_can_rust','metal_trash_can_rust_handle.*'),x,1.4,.14,r)
part('covered_car',('.*',),-10.6,2.3,.14,math.pi/2-.05,1.02);part('utility_box_01',('.*',),5.9,1.5,.14,0,1.1);part('fire_hydrant',('fire_hydrant',),1.2,1.1,.14)
for x,y in((-3.6,3.2),(-5.2,3.0),(2.6,3.1),(4.3,3.2),(13,3.1)):
    part('outdoor_table_chair_set_01',('.*',),x,y,.14,R.uniform(-.3,.3),.95)
for x,y in((-2.6,3.0),(5.3,2.9),(3.5,2.5),(12,2.6),(-6.1,3.3)):part('plastic_monobloc_chair_01',('.*',),x,y,.14,R.uniform(0,6),.95)
for i,(x,y) in enumerate(((7.2,3.6),(7.8,3.7),(7.3,3.5),(-7.8,3.8),(-1.9,4.2))):part(('plastic_crate_01','plastic_crate_02')[i%2],('.*',),x,y,.14+(.3 if i==2 else 0),R.uniform(-.3,.3))
for x,y in((9.4,3.9),(.55,4.4),(5.6,4.0)):part('small_lpg_tank',('.*',),x,y,.14)
for x,y,h in((-8.5,3.6,1.1),(-7.0,3.9,.9),(6.6,3.8,1.2),(10.9,3.7,1.1),(-.1,3.9,.8),(11.6,1.3,1.0)):prop('potted_plant_02',x,y,.14,h=h)
for x in(-1.35,7.7):
    part('street_lamp_01',('.*',),x,1.9,.14,0,1.5)
    light(x,1.7,5.6,420,(1,.72,.42),.18)
part('tree_small_02',('.*',),-7.9,2.6,.1,.6,1.75)
# utility poles and overhead cables
for x in(-12.2,5.1):pipe([(x,2.9,0),(x,2.9,11)],.15,tex('concrete_wall_004',2,(.4,.4,.4)));box(x,2.9,9.6,2.0,.12,.12,IRON());box(x,2.9,8.6,1.4,.12,.12,IRON());bpy.ops.mesh.primitive_cylinder_add(radius=.3,depth=.9,location=(x+.45,2.75,7.6));link(bpy.context.object).data.materials.append(flat('trafo',(.2,.22,.23),.45,.5))
for k in range(5):
    dz=9.7-.0*k if k<3 else 8.7;dx=(-.9,0,.9,-.6,.6)[k]
    cable((-12.2+dx,2.85,dz),(5.1+dx,2.85,dz),1.0+.12*k);cable((5.1+dx,2.85,dz),(20,2.85+k*.1,dz-.3),.7+.1*k);cable((-20,2.85+k*.1,dz-.2),(-12.2+dx,2.85,dz),.6)
for a,b in(((5.1,2.9,8.6),(3.4,Y,7.9)),((5.1,2.9,8.4),(8.5,Y,7.2)),((-12.2,2.9,8.4),(-9.5,Y,9)),((-12.2,2.9,8.5),(-14.6,Y,7.5)),((-12.2,2.9,8.2),(-4.55,Y,8.4))):cable(a,b,.35,.02)
# pavement slab, kerb, green mesh fence with rails
mesh('pave',[(-20,.16,.14),(20,.16,.14),(20,9,.14),(-20,9,.14)],[(0,1,2,3)],tex('pavement_03',2.4,(.34,.35,.37),True))
for i in range(28):box(-14.6+i*1.08,.08,-.04,1.06,.2,.19,tex('concrete_pavement',1.6,(.5,.5,.5)))
FG=flat('fence',(.018,.075,.06),.35,.55)
for i in range(13):x=-15+i*2.5;pipe([(x,.5,.14),(x,.5,1.42)],.035,FG)
for z in(.28,1.4):pipe([(-16,.5,z),(16,.5,z)],.026,FG)
c=bpy.data.curves.new('mesh','CURVE');c.dimensions='3D';c.bevel_depth=.0045;c.bevel_resolution=0
for s_ in(-1,1):
    for i in range(int(32/.13)):
        x=-16+i*.13;q=c.splines.new('POLY');q.points.add(1);q.points[0].co=(x,.5,.28,1);q.points[1].co=(x+s_*1.12,.5,1.4,1)
c.materials.append(FG);COL['near'].objects.link(bpy.data.objects.new('mesh',c))
# basketball hoop at the left end
hx=-8.6;pipe([(hx-.9,.9,0),(hx-.9,.9,3.2),(hx-.3,.5,3.7)],.08,IRON());box(hx,.35,2.95,1.8,.06,1.15,flat('board',(.55,.56,.55),.35));
for a,b,w_,h_ in((0,2.95,1.8,.05),(0,4.05,1.8,.05),(-.88,2.95,.05,1.15),(.88,2.95,.05,1.15),(0,3.12,.6,.04),(0,3.55,.6,.04),(-.3,3.12,.04,.46),(.3,3.12,.04,.46)):box(hx+a,.31,b,w_,.02,h_,flat('mark',(.45,.06,.03),.5))
ring=lambda z,r:[(hx+r*math.cos(t*math.pi/12),.0+r*math.sin(t*math.pi/12),z) for t in range(25)]
pipe(ring(3.08,.24),.016,flat('rim',(.75,.13,.02),.35,.5))
for i in range(12):
    a=i*math.pi/6;b=a+math.pi/12;pipe([(hx+.24*math.cos(a),.24*math.sin(a),3.08),(hx+.17*math.cos(b),.17*math.sin(b),2.85),(hx+.14*math.cos(a+math.pi/6),.14*math.sin(a+math.pi/6),2.62)],.006,flat('net',(.6,.6,.58),.8));pipe([(hx+.24*math.cos(a),.24*math.sin(a),3.08),(hx+.17*math.cos(b-math.pi/6),.17*math.sin(b-math.pi/6),2.85),(hx+.14*math.cos(a-math.pi/6),.14*math.sin(a-math.pi/6),2.62)],.006,flat('net',(.6,.6,.58),.8))
# --- ground: wet asphalt court with worn paint
cur='ground';wet=tex('worn_asphalt',2.6,(.30,.33,.37),True);mesh('gnd',[(-24,-23,-.006),(24,-23,-.006),(24,2.5,-.006),(-24,2.5,-.006)],[(0,1,2,3)],wet)
def paint(c,cover):
    "worn paint: the asphalt shader with noise-masked paint on top, so puddles continue across it"
    m=wet.copy();nt=m.node_tree;b=principled(m);l=b.inputs['Base Color'].links[0].from_socket;g=nt.nodes.new('ShaderNodeNewGeometry');n=nt.nodes.new('ShaderNodeTexNoise');n.inputs['Scale'].default_value=3.2;n.inputs['Detail'].default_value=12;n.inputs['Roughness'].default_value=.72;nt.links.new(g.outputs['Position'],n.inputs[0]);r=nt.nodes.new('ShaderNodeMapRange');r.inputs[1].default_value=.38;r.inputs[2].default_value=.60;r.inputs[3].default_value=cover;r.inputs[4].default_value=cover*.18;nt.links.new(n.outputs[0],r.inputs[0]);x=nt.nodes.new('ShaderNodeMix');x.data_type='RGBA';nt.links.new(r.outputs[0],x.inputs[0]);nt.links.new(l,x.inputs[6]);x.inputs[7].default_value=(*c,1);nt.links.new(x.outputs[2],b.inputs['Base Color']);return m
WL=paint((.50,.52,.50),.8);RD=paint((.20,.035,.03),.75);TL=paint((.02,.11,.12),.7)
def poly(p,z,m):mesh('paint',[(a,b,z) for a,b in p],[tuple(range(len(p)))],m)
def strip(x0,y0,x1,y1,w=.08):
    L=math.hypot(x1-x0,y1-y0);a,b=-(y1-y0)/L*w/2,(x1-x0)/L*w/2;poly([(x0-a,y0-b),(x1-a,y1-b),(x1+a,y1+b),(x0+a,y0+b)],.002,WL)
def arc(cx,cy,r,a0,a1,w=.08,n=72):
    v=[];
    for i in range(n+1):t=math.radians(a0+(a1-a0)*i/n);v+=[(cx+(r-w/2)*math.cos(t),cy+(r-w/2)*math.sin(t),.002),(cx+(r+w/2)*math.cos(t),cy+(r+w/2)*math.sin(t),.002)]
    mesh('arc',v,[(2*i,2*i+1,2*i+3,2*i+2) for i in range(n)],WL)
CY=-7.6
poly([(-14,CY-2.45),(-8.2,CY-2.45),(-8.2,CY+2.45),(-14,CY+2.45)],0,RD);poly([(14,CY-2.45),(8.2,CY-2.45),(8.2,CY+2.45),(14,CY+2.45)],0,RD)
poly([(1.8*math.cos(i*math.pi/36),CY+1.8*math.sin(i*math.pi/36)) for i in range(72)],0,TL)
strip(-16,-1.0,16,-1.0);strip(-16,-14.2,16,-14.2);strip(0,-14.2,0,-1.0);arc(0,CY,1.8,0,360)
for s_ in(-1,1):
    strip(s_*8.2,CY-2.45,s_*8.2,CY+2.45);strip(s_*14,CY+2.45,s_*8.2,CY+2.45);strip(s_*14,CY-2.45,s_*8.2,CY-2.45);arc(s_*8.2,CY,1.8,*((-90,90) if s_<0 else (90,270)));arc(s_*12.6,CY,6.2,*((-78,78) if s_<0 else (102,258)))
# --- far skyline
cur='sky';hz=[flat(f'tw{i}',c,.9) for i,c in enumerate(((.016,.026,.045),(.020,.032,.052),(.028,.042,.064)))]
we=[flat('w0',(1,.66,.34),1,0,1.5),flat('w1',(.75,.88,1),1,0,1.0),flat('w2',(1,.8,.5),1,0,.8)]
def tower(x,y,w,h,m):
    box(x,y,-5,w,w*.7,h+5,m);nx=int(w/1.9);nz=int(h/3.1);v=[[],[],[]]
    for i in range(nx):
        for j in range(nz):
            if R.random()<.42:v[R.randrange(3)].append((x-w/2+(i+.5)*w/nx,(j+.5)*3.1))
    for k,P in enumerate(v):
        if P:mesh('tw',[(a+dx,y-w*.35-.08,b+dz) for a,b in P for dx,dz in((-.55,-.6),(.55,-.6),(.55,.6),(-.55,.6))],[(4*i,4*i+1,4*i+2,4*i+3) for i in range(len(P))],we[k])
    if R.random()<.5:box(x,y-w*.35,h,w*.5,w*.3,3,m);box(x,y-w*.36,h+3,.25,.2,7,m);box(x,y-w*.36,h+9.8,.5,.3,.5,flat('beacon',(1,.05,.03),1,0,14))
for i in range(46):d=R.choice((0,1,2));tower(-115+i*5.1+R.uniform(-2,2),120+d*25,R.uniform(9,17),R.uniform(38,78)+d*13,hz[d])
l=bpy.data.lights.new('moon','SUN');l.energy=.32;l.color=(.42,.62,1);l.angle=.3;o=bpy.data.objects.new('moon',l);o.rotation_euler=(.6,.25,.2);COL['light'].objects.link(o)
area(0,-12,17,34,10,2500,(.42,.60,.95),(math.radians(55),0,0))
area(0,-13,9,34,12,1100,(.45,.60,.9),(0,0,0))
for x,c_ in((-14,(.35,.75,1)),(-7,(1,.72,.42)),(-1,(1,.6,.3)),(4.5,(1,.28,.2)),(9.5,(1,.66,.4)),(14,(.5,.85,1))):area(x,1.2,2.2,3.5,1,330,c_,(math.radians(135),0,0))
w=bpy.data.worlds.new('w');sc.world=w;w.use_nodes=True;nt=w.node_tree;bg=next(n for n in nt.nodes if n.type=='BACKGROUND')
tc=nt.nodes.new('ShaderNodeTexCoord');sp=nt.nodes.new('ShaderNodeSeparateXYZ');nt.links.new(tc.outputs['Generated'],sp.inputs[0]);cr=nt.nodes.new('ShaderNodeValToRGB');e=cr.color_ramp.elements;e[0].position=0;e[0].color=(.10,.115,.16,1);e[1].position=.75;e[1].color=(.008,.014,.030,1)
q=e.new(.3);q.color=(.035,.055,.095,1);nt.links.new(sp.outputs[2],cr.inputs[0]);mp=nt.nodes.new('ShaderNodeMapping');mp.inputs['Scale'].default_value=(2.2,2.2,6);nt.links.new(tc.outputs['Generated'],mp.inputs[0]);no=nt.nodes.new('ShaderNodeTexNoise');no.inputs['Scale'].default_value=1.5;no.inputs['Detail'].default_value=9;no.inputs['Roughness'].default_value=.6;nt.links.new(mp.outputs[0],no.inputs[0])
mr=nt.nodes.new('ShaderNodeMapRange');mr.inputs[1].default_value=.44;mr.inputs[2].default_value=.78;mr.inputs[4].default_value=.8;nt.links.new(no.outputs[0],mr.inputs[0]);mx=nt.nodes.new('ShaderNodeMix');mx.data_type='RGBA';nt.links.new(mr.outputs[0],mx.inputs[0]);nt.links.new(cr.outputs[0],mx.inputs[6]);mx.inputs[7].default_value=(.075,.08,.11,1);nt.links.new(mx.outputs[2],bg.inputs[0]);bg.inputs[1].default_value=.9
# --- camera: horizon at logical y=110; the picture covers logical y -760..1150
c=bpy.data.cameras.new('c');o=bpy.data.objects.new('c',c);sc.collection.objects.link(o);o.location=(0,-22.5,3);o.rotation_euler=(math.pi/2,0,0);c.sensor_fit='HORIZONTAL';c.sensor_width=36;c.lens=36*900/1120;c.shift_y=-85/1120;c.clip_end=600;sc.camera=o
q=float(os.environ.get('Q','1'));sc.render.resolution_x=int(2240*q);sc.render.resolution_y=int(3820*q);sc.render.engine='CYCLES';cy=sc.cycles
pr=bpy.context.preferences.addons['cycles'].preferences
try:
    pr.compute_device_type='METAL';pr.get_devices()
    for d in pr.devices:d.use=d.type=='METAL'
    cy.device='GPU'
except Exception as ex:print('cpu',ex)
cy.samples=int(os.environ.get('SPP','96'));cy.use_denoising=True;cy.max_bounces=5;cy.sample_clamp_indirect=6;sc.view_settings.view_transform='AgX';sc.view_settings.look='AgX - Medium High Contrast';sc.view_settings.exposure=float(os.environ.get('EXP','.6'))
sc.render.image_settings.file_format='PNG'
ROW={'sky':(-760,240),'near':(-700,234),'ground':(228,1150),'full':(-760,1150)}
def vis(show,transparent,out):
    for k,cc in COL.items():
        for ob in cc.objects:
            if ob.type!='LIGHT':ob.visible_camera=k in show
            elif ob.data.type=='AREA':ob.visible_camera=False;ob.visible_glossy=False
    a,b=ROW[out];r=sc.render;r.use_border=True;r.use_crop_to_border=True;r.border_min_x=0;r.border_max_x=1;r.border_max_y=1-(a+760)/1910;r.border_min_y=1-(b+760)/1910
    r.film_transparent=transparent;r.image_settings.color_mode='RGBA' if transparent else 'RGB';r.filepath=f'{W}/out/stage-{out}.png';bpy.ops.render.render(write_still=True)
if os.environ.get('SAVE'):bpy.ops.wm.save_as_mainfile(filepath=f'{W}/stage.blend')
for p in os.environ.get('PASS','sky,near,ground').split(','):vis(('sky','near','ground') if p=='full' else (p,),p=='near',p)
