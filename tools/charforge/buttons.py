"The button icons: a glowing crystal shield and an armoured fist."
import bpy,math,os,sys
W=os.environ.get('CHARFORGE_WORK') or sys.exit('set CHARFORGE_WORK')
bpy.ops.wm.read_factory_settings(use_empty=True);sc=bpy.context.scene
def outline(s,n=14):
    half=[(0,1.02),(.34,.93),(.72,.90),(.80,.84),(.80,.25),(.72,-.18),(.52,-.58),(.24,-.92),(0,-1.1)]
    return [(x*s,z*s) for x,z in half]+[(-x*s,z*s) for x,z in half[-2:0:-1]]
def mat(c,r,m,e=0,ec=None):
    k=bpy.data.materials.new('m');k.use_nodes=True;b=next(n for n in k.node_tree.nodes if n.type=='BSDF_PRINCIPLED');b.inputs['Base Color'].default_value=(*c,1);b.inputs['Roughness'].default_value=r;b.inputs['Metallic'].default_value=m;b.inputs['Emission Color'].default_value=(*(ec or c),1);b.inputs['Emission Strength'].default_value=e;return k
def add(v,f,m,bev=0):
    me=bpy.data.meshes.new('x');me.from_pydata(v,[],f);me.materials.append(m);o=bpy.data.objects.new('x',me);sc.collection.objects.link(o)
    if bev:q=o.modifiers.new('b','BEVEL');q.width=bev;q.segments=3
    return o
def ring(a,b,y0,y1,m):
    A,B=outline(a),outline(b);n=len(A);v=[(x,y0,z) for x,z in A]+[(x,y1,z) for x,z in B]+[(x,y0+.2,z) for x,z in A]+[(x,y0+.15,z) for x,z in B]
    add(v,[(i,(i+1)%n,n+(i+1)%n,n+i) for i in range(n)]+[(i,2*n+i,2*n+(i+1)%n,(i+1)%n) for i in range(n)]+[(n+i,n+(i+1)%n,3*n+(i+1)%n,3*n+i) for i in range(n)],m,.012)
ring(1,.86,0,-.12,mat((.55,.68,.85),.18,1));ring(.86,.80,-.10,-.02,mat((.1,.5,1),.3,0,6,(.12,.5,1)))
P=outline(.80);n=len(P);gl=[mat((.01,.05+.03*i,.28+.1*i),.08,.25,.35+.2*i,(.03,.25,.9)) for i in range(4)]
c=(0,-.34,.02)
for i in range(n):a,b=P[i],P[(i+1)%n];mid=((a[0]+b[0])*.3,-.20,(a[1]+b[1])*.3);A=(a[0],-.03,a[1]);B=(b[0],-.03,b[1]);add([A,B,mid,c],[(0,1,2),(1,3,2),(3,0,2)],gl[(i*5)%4])
s=[];
for i in range(8):r=.50 if i%2==0 else .13;r*=(1 if i%4==0 else .78);t=i*math.pi/4;s.append((r*math.sin(t),-.37,r*math.cos(t)))
add(s+[(0,-.50,0)],[(i,(i+1)%8,8) for i in range(8)],mat((.7,.9,1),.2,.2,5,(.45,.8,1)))
for loc,e,col,z in(((-2.5,-3,3),420,(.8,.9,1),1.4),((3,-2,-1),260,(.15,.45,1),2),((0,2,2),300,(.4,.7,1),2)):
    l=bpy.data.lights.new('l','AREA');l.energy=e;l.color=col;l.size=z;o=bpy.data.objects.new('l',l);sc.collection.objects.link(o);o.location=loc
    from mathutils import Vector;o.rotation_euler=(-Vector(loc)).to_track_quat('-Z','Y').to_euler()
k=bpy.data.cameras.new('c');k.lens=70;o=bpy.data.objects.new('c',k);sc.collection.objects.link(o);o.location=(1.5,-5.4,.35);o.rotation_euler=(Vector((0,0,-.02))-o.location).to_track_quat('-Z','Y').to_euler();sc.camera=o
sc.render.engine='CYCLES';sc.cycles.samples=96;sc.cycles.use_denoising=True;sc.view_settings.view_transform='AgX';sc.view_settings.look='AgX - Medium High Contrast';sc.render.film_transparent=True;sc.render.resolution_x=sc.render.resolution_y=400;sc.render.filepath=f'{W}/icons/defend.png';bpy.ops.render.render(write_still=True)
# --- fist, thrown towards lower left
for o_ in[o_ for o_ in bpy.data.objects if o_.type!='CAMERA']:bpy.data.objects.remove(o_)
ST=mat((.34,.36,.40),.27,1);DK=mat((.06,.06,.07),.45,.9);BR=mat((.55,.33,.10),.3,1);LE=mat((.07,.035,.02),.6,0);root=bpy.data.objects.new('r',None);sc.collection.objects.link(root)
def box(c,d,m,rot=(0,0,0),bev=.05):
    a,b,h=[x/2 for x in d];o=add([(i*a,j*b,k*h) for i in(-1,1) for j in(-1,1) for k in(-1,1)],[(0,1,3,2),(4,6,7,5),(0,4,5,1),(2,3,7,6),(0,2,6,4),(1,5,7,3)],m,bev);o.location=c;o.rotation_euler=rot;o.parent=root;return o
for i in range(4):
    x=-.54+i*.36;k=(.92,1,.97,.86)[i];box((x,-.42,.16*k),(.33,.34,.46*k),ST,(.12,0,0),.075);box((x,-.40,-.20),(.31,.36,.34),ST,(-.18,0,0),.07);box((x,-.12,.36*k),(.33,.50,.20),ST,(-.10,0,0),.07);box((x,-.62,.20*k),(.13,.12,.16),BR,(.1,0,.785),.03)
box((0,.28,.02),(1.5,.72,.92),ST,bev=.14);box((0,.20,.50),(1.2,.5,.10),BR,(-.06,0,0),.04);box((-.34,-.56,-.40),(.74,.28,.27),ST,(0,-.16,-.12),.10);box((-.70,-.22,-.32),(.28,.66,.32),ST,(0,0,.25),.10)
def tube(y0,y1,r0,r1,m):
    n=40;v=[(r*math.cos(t*2*math.pi/n)*1.1,y,r*math.sin(t*2*math.pi/n)) for y,r in((y0,r0),(y1,r1)) for t in range(n)];o=add(v,[(t,(t+1)%n,n+(t+1)%n,n+t) for t in range(n)],m);q=o.modifiers.new('s','SOLIDIFY');q.thickness=.07;q=o.modifiers.new('b','BEVEL');q.width=.02;o.parent=root
    for f in o.data.polygons:f.use_smooth=True
tube(.55,1.0,.58,.62,DK);tube(.9,2.6,.66,.95,ST);tube(.88,1.02,.70,.72,BR);tube(1.7,1.82,.83,.85,BR);tube(2.5,3.6,.7,.9,LE)
root.rotation_euler=(-.35,.12,-.62);root.location=(-.28,0,-.10)
for loc,e,col,z in(((-3,-3.5,3),520,(1,.82,.6),1.6),((3.5,-2,-1.5),420,(1,.28,.05),2),((1,2.5,3),700,(1,.45,.12),2),((-3,-1,-3),160,(1,.2,.05),2)):
    l=bpy.data.lights.new('l','AREA');l.energy=e;l.color=col;l.size=z;o=bpy.data.objects.new('l',l);sc.collection.objects.link(o);o.location=loc;o.rotation_euler=(-Vector(loc)).to_track_quat('-Z','Y').to_euler()
o=sc.camera;o.location=(0,-6.2,.9);o.rotation_euler=(Vector((0,0,-.02))-o.location).to_track_quat('-Z','Y').to_euler();o.data.lens=62
sc.render.filepath=f'{W}/icons/attack.png';bpy.ops.render.render(write_still=True)
