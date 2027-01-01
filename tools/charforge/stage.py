import bpy,math,random,sys,os
from mathutils import Vector
W=os.environ.get('CHARFORGE_WORK') or sys.exit('set CHARFORGE_WORK');T=W+'/tex/';R=random.Random(7)
bpy.ops.wm.read_factory_settings(use_empty=True);sc=bpy.context.scene
COL={n:bpy.data.collections.new(n) for n in('sky','near','ground','fg','light')}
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
        cr=nt.nodes.new('ShaderNodeMapRange');cr.inputs[1].default_value=.46;cr.inputs[2].default_value=.64;cr.inputs[3].default_value=.62;cr.inputs[4].default_value=.16;nt.links.new(n.outputs[0],cr.inputs[0]);nt.links.new(cr.outputs[0],b.inputs['Roughness'])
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
WOOD=lambda:tex('medieval_wood',1.6,(.5,.38,.28));PL=lambda:tex('wooden_planks',1.5,(.55,.42,.32));STONE=lambda:tex('medieval_blocks_02',2.2,(.55,.52,.5))
def window(x,y,z,w,h,lit):
    fr=WOOD();box(x,y-.02,z,w,.05,h,flat('glass',(1,.36,.07),.3,0,.95) if lit else flat('dark',(.02,.03,.05),.15))
    for a,b,c,d in((x-w/2,z,.07,h),(x+w/2,z,.07,h),(x,z,.04,h)):box(a,y-.06,b,c,.07,d,fr)
    for zz in(z-.04,z+h/2,z+h):box(x,y-.06,zz,w+.16,.08,.05,fr)
    if lit:light(x,y-.5,z+h/2,14,(1,.55,.22),.3)
def house(x,y,w,h,d,tone,roof,jet=.25,door=True):
    "half-timbered house: stone ground floor, jettied plaster upper floors, tiled gable"
    box(x,y+d/2,0,w,d,2.5,STONE());pl=tex('plastered_wall_04',2.5,tone);box(x,y+d/2-jet,2.5,w+.2,d,h-2.5,pl);fr=WOOD();yy=y-jet-.03
    fl=max(1,round((h-2.5)/2.3));fh=(h-2.5)/fl
    for i in range(fl+1):box(x,yy,2.45+i*fh,w+.3,.16,.18,fr)
    n=max(2,round(w/1.3))
    for j in range(n+1):box(x-w/2+j*w/n,yy,2.5,.15,.13,h-2.5,fr)
    for i in range(fl):
        for j in range(n):
            cx=x-w/2+(j+.5)*w/n;z=2.5+i*fh
            if R.random()<.62:window(cx,yy,z+.75,.62,.95,R.random()<.62)
            else:
                L=math.hypot(w/n,fh);box(cx,yy,z+fh/2-L/2+.1,.11,.1,L-.2,fr,0,math.atan2(w/n,fh)*R.choice((-1,1)))
    for j in range(int(w/.9)):box(x-w/2+.45+j*.9,y-jet/2-.02,2.2,.13,jet+.3,.25,fr)
    if door:box(x-w*.25,y-.03,0,1,.1,2.05,PL());window(x+w*.25,y-.02,.9,.8,.9,True)
    rh=w*.55;o=.35;v=[(x-w/2-o,y-jet-o,h-.1),(x+w/2+o,y-jet-o,h-.1),(x,y-jet-o,h+rh),(x-w/2-o,y+d,h-.1),(x+w/2+o,y+d,h-.1),(x,y+d,h+rh)]
    mesh('gable',[(v[0][0]+.3,y-jet,h-.1),(v[1][0]-.3,y-jet,h-.1),(x,y-jet,h+rh-.25)],[(0,1,2)],pl)
    r=mesh('roof',v,[(0,2,5,3),(1,4,5,2)],tex('clay_roof_tiles_02',1.6,roof));q=r.modifiers.new('t','SOLIDIFY');q.thickness=.14
    for a,b in((v[0],v[2]),(v[1],v[2])):
        A,B=Vector(a),Vector(b);L=(B-A).length;box((A.x+B.x)/2,y-jet-o,(A.z+B.z)/2-L/2,.1,.12,L,fr,0,math.atan2(B.x-A.x,B.z-A.z))
def lantern(x,y,z,s=.3,e=26):
    prop('wooden_lantern_01',x,y,z-s,h=s);light(x,y-.12,z-s*.5,e);b=mesh('flame',[(0,0,.05),(.03,0,0),(-.03,0,0),(0,.03,0),(0,-.03,0),(0,0,-.03)],[(0,1,3),(0,3,2),(0,2,4),(0,4,1),(5,3,1),(5,2,3),(5,4,2),(5,1,4)],flat('fl',(1,.55,.15),1,0,40));b.location=(x,y,z-s*.55)
def stall(x,w,c1,c2,goods):
    y=.9;fr=WOOD();d=1.3
    for sx in(-1,1):
        box(x+sx*w/2,y-.65,0,.1,.1,2.35,fr);box(x+sx*w/2,y+.65,0,.1,.1,2.85,fr);box(x+sx*w/2,y,2.5,.07,1.6,.08,fr)
    box(x,y-.45,.86,w+.1,.75,.07,PL());box(x,y-.72,.1,w,.05,.78,PL())
    for i in range(int(w/.45)+1):box(x-w/2+i*w/int(w/.45),y-.76,.06,.06,.04,.82,fr)
    n=10;nu=40;nv=10;vs,fs,mi=[],[],[]
    for j in range(nv+1):
        for i in range(nu+1):
            u=i/nu;t=j/nv;sag=.06*math.sin(math.pi*((u*n)%1))*(.4+t);vs.append((x-w/2-.15+u*(w+.3),y+.75-t*1.75,2.95-.75*t-.12*math.sin(math.pi*t)-sag))
    for i in range(nu+1):
        u=i/nu;q=abs(math.sin(math.pi*u*n));vs.append((x-w/2-.15+u*(w+.3),y-1.02,2.2-.12-.13*q))
    for j in range(nv+1):
        for i in range(nu):fs.append((j*(nu+1)+i,j*(nu+1)+i+1,(j+1)*(nu+1)+i+1,(j+1)*(nu+1)+i));mi.append(int(i/nu*n)%2)
    def cloth(c):
        m=flat(f'cloth{c}',c,.95);return m
    o=mesh('awning',vs,fs,cloth(c1),True);o.data.materials.append(cloth(c2))
    for p,k in zip(o.data.polygons,mi):p.material_index=k
    q=o.modifiers.new('t','SOLIDIFY');q.thickness=.015
    for i in range(3):lantern(x-w*.32+i*w*.32,y-.75,2.0,.27,24)
    light(x,y+.1,1.9,40,(1,.6,.28),.3)
    k=0;cx=x-w/2+.28
    while cx<x+w/2-.15:
        g=goods[k%len(goods)];k+=1
        if g.startswith('food') or g=='sweet_potato':
            prop('wicker_basket_01',cx,y-.5,.93,h=.16)
            for _ in range(11):prop(g,cx+R.uniform(-.13,.13),y-.5+R.uniform(-.13,.13),1.03+R.uniform(0,.08),h=.085)
            cx+=.46
        else:prop(g,cx,y-.5+R.uniform(-.08,.08),.93,h=R.uniform(.24,.36));cx+=.36
    box(x,y+.68,1.15,w,.25,.04,PL())
    for i in range(int(w/.35)):prop(R.choice(['jug_01','ceramic_vase_02','brass_pot_01','wooden_bowl_01']),x-w/2+.25+i*.35,y+.68,1.19,h=R.uniform(.14,.26))
# --- near
house(-12.3,4.0,4.6,5.4,4,(.75,.62,.46),(.55,.33,.25));house(-7.0,4.6,4.4,7.0,4,(.62,.55,.48),(.4,.3,.28));house(-1.9,4.2,3.6,4.9,4,(.8,.68,.5),(.55,.33,.25));house(6.9,4.4,4.8,6.6,4,(.7,.55,.42),(.45,.3,.25));house(12.5,4.0,4.8,5.2,4,(.66,.6,.52),(.55,.36,.27))
stall(-9.6,3.0,(.38,.035,.03),(.62,.52,.38),['food_apple_01','food_pomegranate_01','jug_01'])
stall(-4.4,3.2,(.03,.12,.24),(.62,.52,.38),['brass_pot_01','jug_01','ceramic_vase_02'])
stall(1.3,3.2,(.42,.2,.03),(.58,.48,.34),['sweet_potato','food_pears_asian_01','wooden_bowl_01'])
stall(6.9,3.1,(.05,.2,.1),(.62,.52,.38),['food_pears_asian_01','food_apple_01','ceramic_vase_02'])
for x,y,k,h in((-12.6,.6,'wine_barrel_01',.95),(-11.9,1.1,'wine_barrel_01',.95),(-7.4,1.6,'wooden_crate_02',.5),(-6.9,1.2,'wine_barrel_01',.9),(-2.0,1.5,'wine_barrel_01',.95),(-1.5,1.9,'wooden_crate_02',.55),(3.7,1.4,'wooden_crate_02',.5),(3.9,1.5,'wicker_basket_02',.4),(4.5,1.5,'wine_barrel_01',.95),(9.5,1.0,'wine_barrel_01',.95),(10.1,1.5,'wine_barrel_01',.95),(11.0,.8,'wooden_crate_02',.55),(12.6,.9,'potted_plant_02',1.1),(-13.3,1.2,'potted_plant_02',1.1)):prop(k,x,y,0 if k!='wicker_basket_02' else .5,h=h)
def rope(a,b,sag,n):
    A,B=Vector(a),Vector(b);P=[A.lerp(B,i/24)-Vector((0,0,sag*4*(i/24)*(1-i/24))) for i in range(25)]
    c=bpy.data.curves.new('r','CURVE');c.dimensions='3D';c.bevel_depth=.012;s=c.splines.new('POLY');s.points.add(24)
    for p,q in zip(s.points,P):p.co=(*q,1)
    c.materials.append(flat('rope',(.1,.07,.04)));COL['near'].objects.link(bpy.data.objects.new('r',c))
    for i in range(1,n):
        p=P[round(i*24/n)];box(p.x,p.y,p.z-.10,.012,.012,.1,flat('rope',(.1,.07,.04)));col=[(1,.27,.04),(1,.42,.09),(.95,.17,.04)][i%3]
        bpy.ops.mesh.primitive_uv_sphere_add(radius=.13,segments=16,ring_count=10,location=(p.x,p.y,p.z-.24));o=link(bpy.context.object);o.scale=(1,1,1.2);o.data.materials.append(flat('paper',col,.9,0,1.15));light(p.x,p.y-.25,p.z-.3,7,(1,.5,.2),.15)
rope((-14.5,2.6,4.4),(-6.9,3.2,4.9),.7,8);rope((-6.9,3.2,4.9),(-.2,2.8,4.6),.7,7);rope((-.2,2.8,4.6),(6.2,3.0,4.9),.7,7);rope((6.2,3.0,4.9),(14.5,2.6,4.4),.75,8)
mesh('pave',[(-20,-.02,0),(20,-.02,0),(20,9,0),(-20,9,0)],[(0,1,2,3)],tex('cobblestone_floor_08',2.6,(.5,.48,.46)))
for i in range(28):box(-14.6+i*1.08,0,-.10,1.05,.26,.16,STONE())
# --- ground
cur='ground';mesh('gnd',[(-20,-20,-.006),(20,-20,-.006),(20,2.5,-.006),(-20,2.5,-.006)],[(0,1,2,3)],tex('cobblestone_floor_08',2.6,(.46,.45,.46),True))
# --- far sky set: castle on a hill
cur='sky';H=flat('hill',(.035,.05,.085),1);cs=tex('castle_brick_01',9,(.55,.62,.85))
v=[];n=80
for i in range(n+1):x=-150+300*i/n;v+=[(x,150,-20),(x,150,11+7*math.exp(-((x-7)/34)**2)+3*math.sin(x*.045)+1.2*math.sin(x*.17+1))]
mesh('hill',v,[(2*i,2*i+2,2*i+3,2*i+1) for i in range(n)],H)
def tower(x,y,z,r,h,cone=True):
    bpy.ops.mesh.primitive_cylinder_add(radius=r,depth=h,location=(x,y,z+h/2),vertices=24);o=link(bpy.context.object);o.data.materials.append(cs)
    bpy.ops.mesh.primitive_cylinder_add(radius=r*1.18,depth=r*.5,location=(x,y,z+h),vertices=24);o=link(bpy.context.object);o.data.materials.append(cs)
    if cone:bpy.ops.mesh.primitive_cone_add(radius1=r*1.25,depth=r*3,location=(x,y,z+h+r*1.7),vertices=24);o=link(bpy.context.object);o.data.materials.append(flat('slate',(.05,.06,.11),.8))
    for i in range(3):box(x+R.uniform(-.4,.4)*r,y-r*1.0,z+h*(.3+.22*i),.3,.3,.55,flat('win',(1,.5,.15),1,0,5))
for x,r,h in((14,2.4,17),(22,3.2,24),(31,2.6,20),(38,4.2,31),(47,2.8,21),(54,2.2,15),(-58,2,11),(-50,2.6,15)):tower(x*.5-6 if x>0 else x*.8,140,13 if x>0 else 9,r*.5,h*.5)
box(11,141,11,21,3,8,cs);box(11,139.6,11,8,3,11,cs);box(-43,141,8,7,3,5,cs)
for i in range(17):box(1+i*1.25,139.3,19,.6,1,.8,cs)
for i in range(46):
    x=R.uniform(-75,75);y=R.uniform(85,125);w=R.uniform(4,7);h=R.uniform(4,8);z=R.uniform(-2,1);m=flat('town',(.045,.055,.085),1);box(x,y,z,w,5,h,m);mesh('rf',[(x-w/2-.3,y-2.6,z+h),(x+w/2+.3,y-2.6,z+h),(x,y-2.6,z+h+w*.5),(x-w/2-.3,y+3,z+h),(x+w/2+.3,y+3,z+h),(x,y+3,z+h+w*.5)],[(0,1,2),(0,2,5,3),(1,4,5,2)],flat('townr',(.05,.045,.065),1))
    for _ in range(R.randint(0,3)):box(x+R.uniform(-.35,.35)*w,y-2.7,z+h*R.uniform(.35,.8),.55,.2,.75,flat('win',(1,.5,.15),1,0,5))
l=bpy.data.lights.new('moon','SUN');l.energy=.55;l.color=(.5,.66,1);l.angle=.02;o=bpy.data.objects.new('moon',l);o.rotation_euler=(.75,.35,.3);COL['light'].objects.link(o)
# world: dusk gradient, clouds, stars
w=bpy.data.worlds.new('w');sc.world=w;w.use_nodes=True;nt=w.node_tree;bg=next(n for n in nt.nodes if n.type=='BACKGROUND')
tc=nt.nodes.new('ShaderNodeTexCoord');sp=nt.nodes.new('ShaderNodeSeparateXYZ');nt.links.new(tc.outputs['Generated'],sp.inputs[0]);cr=nt.nodes.new('ShaderNodeValToRGB');e=cr.color_ramp.elements
e[0].position=0;e[0].color=(.26,.13,.13,1);e[1].position=.30;e[1].color=(.012,.02,.065,1)
for p,c in((.05,(.16,.10,.15,1)),(.13,(.05,.055,.14,1))):q=e.new(p);q.color=c
nt.links.new(sp.outputs[2],cr.inputs[0]);mp=nt.nodes.new('ShaderNodeMapping');mp.inputs['Scale'].default_value=(3,3,11);nt.links.new(tc.outputs['Generated'],mp.inputs[0]);no=nt.nodes.new('ShaderNodeTexNoise');no.inputs['Scale'].default_value=1.6;no.inputs['Detail'].default_value=9;no.inputs['Roughness'].default_value=.6;nt.links.new(mp.outputs[0],no.inputs[0])
mr=nt.nodes.new('ShaderNodeMapRange');mr.inputs[1].default_value=.48;mr.inputs[2].default_value=.75;nt.links.new(no.outputs[0],mr.inputs[0]);mx=nt.nodes.new('ShaderNodeMix');mx.data_type='RGBA';nt.links.new(mr.outputs[0],mx.inputs[0]);nt.links.new(cr.outputs[0],mx.inputs[6]);mx.inputs[7].default_value=(.13,.105,.17,1)
vo=nt.nodes.new('ShaderNodeTexVoronoi');vo.inputs['Scale'].default_value=170;nt.links.new(tc.outputs['Generated'],vo.inputs['Vector']);st=nt.nodes.new('ShaderNodeMapRange');st.inputs[1].default_value=.07;st.inputs[2].default_value=.02;st.inputs[3].default_value=0;st.inputs[4].default_value=.7;nt.links.new(vo.outputs['Distance'],st.inputs[0])
ad=nt.nodes.new('ShaderNodeMix');ad.data_type='RGBA';ad.blend_type='ADD';ad.inputs[0].default_value=1;nt.links.new(mx.outputs[2],ad.inputs[6]);nt.links.new(st.outputs[0],ad.inputs[7]);nt.links.new(ad.outputs[2],bg.inputs[0]);bg.inputs[1].default_value=1.1
# --- foreground corners
cur='fg'
for x,k,h in((-4.3,'wine_barrel_01',.62),(-3.75,'wooden_crate_02',.42),(-4.9,'wooden_crate_02',.5),(3.9,'wicker_basket_02',.38),(4.45,'wine_barrel_01',.6),(5.0,'wooden_crate_02',.5)):prop(k,x,-15.3,0,h=h)
# --- camera: horizon at logical y=110, 40 px per metre on the kerb line
c=bpy.data.cameras.new('c');o=bpy.data.objects.new('c',c);sc.collection.objects.link(o);o.location=(0,-22.5,3);o.rotation_euler=(math.pi/2,0,0);c.sensor_width=36;c.lens=36*900/1120;c.shift_y=-.1;c.clip_end=600;sc.camera=o
q=float(os.environ.get('Q','1'));sc.render.resolution_x=int(2240*q);sc.render.resolution_y=int(1024*q);sc.render.engine='CYCLES';cy=sc.cycles
pr=bpy.context.preferences.addons['cycles'].preferences
try:
    pr.compute_device_type='METAL';pr.get_devices()
    for d in pr.devices:d.use=d.type=='METAL'
    cy.device='GPU'
except Exception as ex:print('cpu',ex)
cy.samples=int(os.environ.get('SPP','96'));cy.use_denoising=True;cy.max_bounces=5;sc.view_settings.view_transform='AgX';sc.view_settings.look='AgX - Medium High Contrast';sc.view_settings.exposure=.35
sc.render.image_settings.file_format='PNG'
def vis(show,transparent,out):
    for k,cc in COL.items():
        for ob in cc.objects:
            if ob.type!='LIGHT':ob.visible_camera=k in show;ob.hide_render=(k=='fg' and 'fg' not in show)
    sc.render.film_transparent=transparent;sc.render.image_settings.color_mode='RGBA' if transparent else 'RGB';sc.render.filepath=f'{W}/out/stage-{out}.png';bpy.ops.render.render(write_still=True)
for p in os.environ.get('PASS','sky,near,ground,fg').split(','):vis((p,),p in('near','fg'),p)
if os.environ.get('FULL'):vis(('sky','near','ground'),False,'full')
