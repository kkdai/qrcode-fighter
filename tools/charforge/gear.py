from chars import *
import bmesh
def seg(rig,b,c):
    a,e=bone(rig,b),bone(rig,b,True);d=e-a;t=(c-a).dot(d)/d.length_squared;return t,(c-(a+d*t)).length
def obj(name,verts,faces,m,smooth=True,sub=0):
    me=bpy.data.meshes.new(name);me.from_pydata(verts,[],faces);me.materials.append(m);o=bpy.data.objects.new(name,me);bpy.context.scene.collection.objects.link(o)
    for p in me.polygons:p.use_smooth=smooth
    if sub:s=o.modifiers.new('s','SUBSURF');s.levels=s.render_levels=sub
    return o
def tube(name,pts,rad,m,n=10):
    "swept tube through pts; rad is a number or list"
    vs,fs=[],[];k=len(pts)
    for i,p in enumerate(pts):
        d=(Vector(pts[min(i+1,k-1)])-Vector(pts[max(i-1,0)])).normalized();u=d.orthogonal().normalized();w=d.cross(u);r=rad[i] if isinstance(rad,(list,tuple)) else rad
        if i and (u-lu).length>1:u=(lu-d*lu.dot(d)).normalized();w=d.cross(u)
        lu=u;vs+=[Vector(p)+(u*math.cos(a)+w*math.sin(a))*r for a in(2*math.pi*j/n for j in range(n))]
    for i in range(k-1):
        for j in range(n):fs.append((i*n+j,i*n+(j+1)%n,(i+1)*n+(j+1)%n,(i+1)*n+j))
    fs+=[tuple(range(n))[::-1],tuple(range((k-1)*n,k*n))];return obj(name,vs,fs,m)
def blade(L,w,t,m,y0=0,curve=0):
    vs,fs=[],[]
    for i in range(13):
        f=i/12;ww=w*(1-.35*f) if i<11 else w*(.45 if i==11 else .02);z=y0+L*f;c=curve*f*f
        vs+=[(c-ww,0,z),(c,-t,z),(c+ww,0,z),(c,t,z)]
    for i in range(12):
        for j in range(4):fs.append((i*4+j,i*4+(j+1)%4,i*4+4+(j+1)%4,i*4+4+j))
    return obj('blade',vs,fs,m,False)
def join(os_,name):
    bpy.ops.object.select_all(action='DESELECT')
    for o in os_:o.select_set(True)
    bpy.context.view_layer.objects.active=os_[0];bpy.ops.object.join();os_[0].name=name;return os_[0]
def inhand(o,rig,s,tilt=0):
    "put an object's +Z along the grip (towards the thumb), its origin in the palm"
    idx,pk,mid,wr,th=[bone(rig,f'{n}_{s}') for n in('index_01','pinky_01','middle_01','hand','thumb_02')]
    z=(idx-pk).normalized();y=(mid-wr).normalized();x=y.cross(z).normalized()
    palm=x if (th-mid).dot(x)>0 else -x
    from mathutils import Matrix
    zz=(z-y*z.dot(y)).normalized();xx=y.cross(zz)
    R=Matrix((xx,y,zz)).transposed().to_4x4()
    o.matrix_world=Matrix.Translation(wr.lerp(mid,.9)+palm*.035)@R@Matrix.Rotation(tilt,4,'X');bpy.context.view_layer.update();attach(o,rig,f'hand_{s}')
def cut(o,pred):
    "drop vertices of a worn garment hidden under another one"
    b=bmesh.new();b.from_mesh(o.data);bmesh.ops.delete(b,geom=[v for v in b.verts if pred(o.matrix_world@v.co)],context='VERTS');b.to_mesh(o.data);b.free()
def cutmesh(o,pred):
    if o.data.shape_keys:o.shape_key_clear()
    cut(o,pred)
def pauldron(rig,s,m,r=.1,lames=4):
    sg=1 if s=='l' else -1;a=bone(rig,f'upperarm_{s}');d=(bone(rig,f'lowerarm_{s}')-a).normalized();ps=[]
    for i in range(lames):
        c=a+d*(i*.038-.005)+Vector((0,0,.012));R=r*(1-.07*i);vs,fs=[],[];nu,nv=14,6
        out=Vector((sg*.35,0,1)).normalized();out=(out-d*out.dot(d)).normalized();side=d.cross(out)
        for v in range(nv):
            f=v/(nv-1)
            for u in range(nu):
                an=(u/(nu-1)-.5)*math.radians(215);rr=R*(1+.1*f) if i else R*math.sin(math.radians(25+75*f))
                vs.append(c+d*((f-.5)*.075 if i else -R*.75*math.cos(math.radians(25+75*f)))+(out*math.cos(an)+side*math.sin(an))*rr)
        for v in range(nv-1):
            for u in range(nu-1):fs.append((v*nu+u,v*nu+u+1,(v+1)*nu+u+1,(v+1)*nu+u))
        o=obj('paul',vs,fs,m);q=o.modifiers.new('t','SOLIDIFY');q.thickness=.006;q=o.modifiers.new('b','BEVEL');q.width=.002;ps.append(o)
    for i,o in enumerate(ps):attach(o,rig,f'clavicle_{s}' if i<1 else f'upperarm_{s}')
def cape(rig,m,z0,z1,w0,w1,name='cape',y=.13,hem=.03):
    "back cloth with folds, weighted down the spine and split to the thighs"
    nu,nv=33,22;vs,fs=[],[]
    for j in range(nv):
        f=j/(nv-1)
        for i in range(nu):
            a=i/(nu-1)*2-1;w=w0+(w1-w0)*f**.8;fold=.018*math.sin(a*17+1.3*f)*(0.2+f)
            vs.append((a*w,y+.05*f-(.10*a*a*(1-f*.5))+fold,z0+(z1-z0)*f+hem*math.sin(a*9)*f*f))
    for j in range(nv-1):
        for i in range(nu-1):fs.append((j*nu+i,j*nu+i+1,(j+1)*nu+i+1,(j+1)*nu+i))
    o=obj(name,vs,fs,m);q=o.modifiers.new('t','SOLIDIFY');q.thickness=.006
    for i,v in enumerate(o.data.vertices):
        f=(i//nu)/(nv-1);a=(i%nu)/(nu-1)*2-1
        w={'spine_03':max(0,1-f*2.2),'pelvis':min(f*2.2,1)*(1-.35*f)};l=min(f*2.2,1)*.35*f;w['thigh_l']=l*(a+1)/2;w['thigh_r']=l*(1-a)/2
        for b,k in w.items():
            if k>0:(o.vertex_groups.get(b) or o.vertex_groups.new(name=b)).add([i],k,'REPLACE')
    q=o.modifiers.new('arm','ARMATURE');q.object=rig;o.parent=rig;return o
def quiver(rig,at=(-.07,.16)):
    b=bone(rig,'spine_02');L=LEATHER((.13,.05,.03));c=Vector((at[0],at[1],b.z-.08));d=Vector((-.28,.05,1)).normalized()
    p=[tube('q',[c,c+d*.46],[.045,.058],L,16)];wood=mat('shaft',(.4,.26,.13));fl=CLOTH((.55,.12,.06))
    for i in range(8):
        a=i*.8;o=Vector((math.cos(a),math.sin(a),0))*.03*(i%3)/2;e=c+d*(.53+.03*(i%4))+o;p.append(tube('a',[c+d*.3+o,e],.0045,wood,6))
        for k in range(2):
            s=Vector((math.cos(a+k*1.57),math.sin(a+k*1.57),0))*.018;p.append(obj('f',[e-d*.07-s,e-d*.07+s,e-d*.01+s,e-s-d*.01],[(0,1,2,3)],fl))
    o=join(p,'quiver');attach(o,rig,'spine_03');return o
def bow(L=1.25):
    w=mat('bow',(.22,.1,.045),0,.45,.3,50);p=[]
    pts=[(0,.30*(1-abs(t)**1.7)+(.07*max(0,abs(t)-.82)/.18),t*L/2) for t in[i/16-1 for i in range(33)]]
    pts=[(x,y-pts[16][1],z) for x,y,z in pts];p.append(tube('limb',pts,[.008+.010*(1-abs(i/16-1)) for i in range(33)],w,10))
    p.append(tube('grip',[(0,0,-.06),(0,0,.06)],.021,LEATHER(),12));p.append(tube('string',[pts[0],pts[-1]],.0022,mat('str',(.6,.55,.45)),6));return join(p,'bow')
def sword(L=.92,w=.03,curve=0,guard=.11,g=.10):
    br=mat('brass',(.45,.3,.1),1,.35);st=mat('bladesteel',(.62,.64,.68),1,.22,.05,60,.25);p=[blade(L,w,.006,st,g,curve),tube('grip',[(0,0,-g),(0,0,g)],.014,LEATHER((.1,.03,.02)),10)]
    if guard:p+=[tube('gd',[(-guard,0,g+.015),(0,0,g),(guard,0,g+.015)],[.007,.013,.007],br,10)]
    p.append(tube('pm',[(0,0,-g-.035),(0,0,-g-.02),(0,0,-g)],[.008,.022,.01],br,12));o=join(p,'sword');o.data.transform(__import__('mathutils').Matrix.Rotation(math.pi/2,4,'Z'));return o
def staff():
    w=mat('wood',(.2,.1,.05),0,.5,.4,50);go=mat('gold',(.75,.45,.12),1,.28,.05);p=[tube('s',[(0,0,-.75),(.006,0,0),(0,0,.72)],[.011,.014,.013],w,10)]
    p.append(tube('ring',[(.1*math.sin(a),0,.86-.1*math.cos(a)) for a in[i*2*math.pi/28 for i in range(1,28)]],.009,go,8))
    for a in range(7):
        t=math.radians(-90+a*30);d=Vector((math.sin(t),0,math.cos(t)));p.append(tube('ray',[Vector((0,0,.86))+d*.1,Vector((0,0,.86))+d*.17],[.01,.002],go,6))
    g=mat('gem',(1,.35,.05),0,.1,0);b=next(n for n in g.node_tree.nodes if n.type=='BSDF_PRINCIPLED');b.inputs['Emission Color'].default_value=(1,.3,.04,1);b.inputs['Emission Strength'].default_value=3
    bpy.ops.mesh.primitive_uv_sphere_add(radius=.045,location=(0,0,.86),segments=20,ring_count=12);o=bpy.context.object;o.data.materials.append(g);p.append(o);return join(p,'staff')
def lion(body,rig,parts):
    h=bone(rig,'head');top=max((body.matrix_world@v.co).z for v in body.data.vertices if v.index<13380)
    eye=next(o for o in bpy.data.objects if 'high-poly' in o.name);ez=sum((eye.matrix_world@v.co).z for v in eye.data.vertices)/len(eye.data.vertices);ey=min((eye.matrix_world@v.co).y for v in eye.data.vertices)
    g=lambda x,s:math.exp(-(x/s)**2)
    def warp(c):
        if c.z<ez-.16:return c
        x,y,z=c;dz=z-ez;front=max(0,min(1,(ey+.075-y)/.06))
        mz=g(dz+.058,.042)*g(x,.045)*front;y-=.074*mz;x*=1+.35*mz
        x+=math.copysign(1,x)*.014*g(dz+.055,.028)*g(abs(x)-.028,.022)*front
        y-=.018*g(dz+.012,.025)*g(x,.02)*front;x*=1+.25*g(dz+.02,.022)*g(x,.02)*front
        ch=g(dz+.10,.03)*g(x,.045)*front;y-=.030*ch
        x*=1+.10*g(dz+.03,.07);z-=.018*max(0,min(1,(dz-.05)/.05));return Vector((x,y,z))
    for o in[body]+[o for o in bpy.data.objects if o.type=='MESH' and('eyelash' in o.name)]:
        if o.data.shape_keys:
            k=o.shape_key_add(name='mix',from_mix=True);co=[v.co.copy() for v in k.data];o.shape_key_clear()
            for v,c in zip(o.data.vertices,co):v.co=c
        mw=o.matrix_world;mi=mw.inverted()
        for v in o.data.vertices:
            c=mw@v.co;n=warp(c.copy())
            if abs(c.x)>.066 and -.065<c.z-ez<.045 and c.y>ey+.05:n.x=math.copysign(.066+(abs(n.x)-.066)*.12,n.x)
            v.co=mi@n
    f=mat('fur',(.52,.3,.12),0,.85,.5,260,.3);nt=f.node_tree;b=next(n for n in nt.nodes if n.type=='BSDF_PRINCIPLED')
    at=nt.nodes.new('ShaderNodeVertexColor');at.layer_name='fur';mx=nt.nodes.new('ShaderNodeMix');mx.data_type='RGBA';mx.blend_type='MULTIPLY';mx.inputs[0].default_value=1
    src=b.inputs['Base Color'].links[0].from_socket;nt.links.new(src,mx.inputs[6]);nt.links.new(at.outputs[0],mx.inputs[7]);nt.links.new(mx.outputs[2],b.inputs['Base Color'])
    vc=body.data.color_attributes.new('fur','FLOAT_COLOR','POINT')
    for i,v in enumerate(body.data.vertices):
        c=body.matrix_world@v.co;dz=c.z-ez;col=Vector((1,1,1))
        fr=c.y<ey+.02
        pale=(g(dz+.075,.03)*g(x:=c.x,.045) if fr else 0)+(.8*g(dz-.022,.01)*g(abs(c.x)-.03,.02) if fr else 0);col=col.lerp(Vector((1.7,2.4,4.2)),min(1,pale))
        if fr:
            nose=g(dz+.036,.010)*g(c.x,.016);col=col.lerp(Vector((.12,.10,.16)),min(1,nose*1.5))
            col=col.lerp(Vector((.1,.1,.12)),min(1,.9*g(dz+.073,.0035)*g(c.x,.032)+.9*g(c.x,.0025)*g(dz+.058,.012)))
            col=col.lerp(Vector((.15,.13,.15)),min(1,1.0*g(dz,.009)*g(abs(c.x)-.032,.019)+.7*g(dz+.03,.02)*g(abs(c.x)-.016,.004)))
        vc.data[i].color=(*col,1)
    for i in range(len(body.data.materials)):body.data.materials[i]=f
    inner=mat('earin',(.6,.42,.3))
    for s in(1,-1):
        c=Vector((s*.074,ey+.062,ez+.098));ps=[]
        for k,(r,mm) in enumerate([(.031,f.copy()),(.022,inner)]):
            bpy.ops.mesh.primitive_uv_sphere_add(radius=r,location=c+Vector((0,-.007*k,0)),segments=18,ring_count=12);o=bpy.context.object;o.scale=(1,.4,1.15);o.rotation_euler=(0,s*.45,0);o.data.materials.append(mm)
            for p in o.data.polygons:p.use_smooth=True
            if not k:
                vc=o.data.color_attributes.new('fur','FLOAT_COLOR','POINT')
                for q in vc.data:q.color=(.9,.85,.8,1)
            attach(o,rig,'head')
    import random
    rn=random.Random(3);mm=[mat('mane',k,0,.75,.5,200,.5) for k in((.20,.075,.022),(.30,.125,.035),(.12,.045,.018))];lk=[]
    for i in range(620):
        u=rn.uniform(-1,1);a=rn.uniform(0,2*math.pi);d=Vector((math.sqrt(1-u*u)*math.cos(a),math.sqrt(1-u*u)*math.sin(a),u))
        if d.y<-.12 and d.z>-.55 or d.y<-.55 or (d.z<-.8):continue   # leave the face open
        rt=Vector((d.x*.078,ey+.105+d.y*.085,ez+.01+d.z*.118));L=rn.uniform(.07,.13)*(1.25 if d.z<0 else 1)
        o1=(d+Vector((0,.35,-.25))).normalized();o2=(d*.5+Vector((rn.uniform(-.25,.25),.45,-.95))).normalized()
        lk.append(tube('lock',[rt-d*.01,rt+o1*L*.35,rt+o1*L*.55+o2*L*.35,rt+o1*L*.6+o2*L*.95],[.012,.016,.011,.001],mm[i%3],5))
    attach(join(lk,'mane'),rig,'head')
    for o in bpy.data.objects:
        if 'high-poly' in o.name:tint(o,(1.3,.8,.15),.6,1.5)
def torso(rig,lo,hi):
    a,b=bone(rig,lo).z,bone(rig,hi).z;return a,b
def limb(body,rig,nm,b,t0,t1,off,th,m,maxd=.13,sub=1):
    return [shell(body,rig,f'{nm}_{s}','body',lambda c,s=s:(lambda q:t0<q[0]<t1 and q[1]<maxd)(seg(rig,f'{b}_{s}',c)),off,th,m,sub) for s in'lr']
def dress(name):
    body,rig,parts=build(name);z=lambda b:bone(rig,b).z;ax=lambda s='l':abs(bone(rig,f'upperarm_{s}').x)
    knee,hip,neck=z('calf_l'),z('thigh_l'),z('neck_01');sh=ax()
    tor=lambda lo,hi,xm=1.02:(lambda c:lo<c.z<hi and abs(c.x)<sh*xm)
    if name=='knight':
        cutmesh(parts['rehmanpolanski_viking_tunic.mhclo'],lambda c:c.z<hip+.12);cutmesh(parts['culturalibre_male_boots.mhclo'],lambda c:c.z>z('foot_l')+.13)
        cutmesh(parts['rehmanpolanski_viking_pants.mhclo'],lambda c:c.z<z('foot_l')+.06)
        st=STEEL();shell(body,rig,'plate','helper-tights',lambda c:hip+.17<c.z<neck-.035-.25*max(0,.10-abs(c.x)) and abs(c.x)<sh*.93,.02,.01,st,2)
        shell(body,rig,'tassets','helper-tights',lambda c:hip+.10<c.z<hip+.2 and abs(c.x)<.3,.03,.008,st,2)
        shell(body,rig,'belt','helper-tights',lambda c:hip+.13<c.z<hip+.19 and abs(c.x)<.3,.046,.01,LEATHER(),1)
        for s in'lr':pauldron(rig,s,st,.118,4)
        limb(body,rig,'bracer','lowerarm',.25,.92,.014,.008,st);limb(body,rig,'greave','calf',-.06,.86,.036,.008,st)
        sk=CLOTH((.28,.025,.03));region(shell(body,rig,'skirt','helper-skirt',lambda c:knee+.02<c.z<hip+.17,.03,.006,sk,1),'primary');cutmesh(parts['rehmanpolanski_viking_pants.mhclo'],lambda c:c.z>hip-.10);cape(rig,sk,neck-.03,knee-.18,.17,.36)
        o=sword(.95,.034);inhand(o,rig,'r')
    elif name=='archer':
        cutmesh(parts['toigo_wool_pants.mhclo'],lambda c:c.z<knee-.06 or c.z>hip+.16)
        tint(parts['grinsegold_female_pirate_boots.mhclo'],(.30,.17,.10),0,.55)
        ind0=CLOTH((.07,.1,.24));ind0['region']='primary';L=LEATHER((.13,.055,.03));shell(body,rig,'vest','helper-tights',lambda c:hip+.09<c.z<neck-.14 and abs(c.x)<sh*.84,.02,.007,L,2)
        shell(body,rig,'belt','helper-tights',lambda c:hip+.11<c.z<hip+.17 and abs(c.x)<.3,.032,.01,LEATHER((.05,.025,.015)),1)
        shell(body,rig,'skirt','helper-skirt',lambda c:hip-.13<c.z<hip+.13,.014,.006,ind0,1)
        limb(body,rig,'bracer','lowerarm',.3,.92,.02,.006,L)
        ind=CLOTH((.06,.09,.24));ind['region']='primary';region(parts['toigo_fisherman_sweater.mhclo'],'secondary');shell(body,rig,'shawl','helper-tights',lambda c:neck-.13-.10*max(0,c.y*-1)<c.z<neck+.05 and abs(c.x)<sh*1.0,.034,.008,ind,2)
        cape(rig,ind,neck-.05,hip-.1,.15,.24,y=.12);quiver(rig);o=bow();inhand(o,rig,'l')
    elif name=='priestess':
        lion(body,rig,parts);go=mat('gold',(.75,.45,.12),1,.28,.05);te=CLOTH((.02,.2,.2));te['region']='secondary';region(parts['donitz_monk_robe.mhclo'],'primary')
        shell(body,rig,'sash','helper-tights',lambda c:hip+.1<c.z<hip+.24 and abs(c.x)<.3,.055,.008,te,1)
        shell(body,rig,'sashg','helper-tights',lambda c:hip+.155<c.z<hip+.19 and abs(c.x)<.3,.068,.006,go,1)
        shell(body,rig,'collar','helper-tights',lambda c:neck-.09<c.z<neck+.02 and abs(c.x)<sh*.75,.045,.008,go,2)
        limb(body,rig,'bangle','lowerarm',.72,.95,.03,.008,go);o=staff();inhand(o,rig,'r')
    elif name=='druid':
        region(parts['donitz_monk_robe.mhclo'],'primary');br=mat('bark',(.17,.09,.045),0,.95,.9,45,.6);mo=CLOTH((.10,.16,.05));mo['region']='secondary'
        shell(body,rig,'mantle','helper-tights',lambda c:neck-.16<c.z<neck+.02 and abs(c.x)<sh*1.05,.05,.014,mo,2);shell(body,rig,'belt','helper-tights',lambda c:hip+.13<c.z<hip+.19 and abs(c.x)<.3,.06,.012,LEATHER(),1)
        limb(body,rig,'wrap','lowerarm',.6,.95,.03,.008,LEATHER());p=[tube('s',[(0,0,-.8),(.012,.01,-.4),(-.008,0,0),(.012,.008,.4),(0,0,.7),(.05,0,.84),(.13,0,.9),(.18,0,.82),(.14,0,.75),(.09,0,.78)],[.016,.019,.017,.021,.026,.025,.021,.016,.011,.005],br,10)]
        gl=mat('seed',(.35,1,.2),0,.2,0);q=next(n for n in gl.node_tree.nodes if n.type=='BSDF_PRINCIPLED');q.inputs['Emission Color'].default_value=(.3,1,.15,1);q.inputs['Emission Strength'].default_value=2.5
        bpy.ops.mesh.primitive_uv_sphere_add(radius=.035,location=(.1,0,.83));g0=bpy.context.object;g0.data.materials.append(gl);p.append(g0)
        lf=CLOTH((.08,.2,.04))
        for i in range(9):
            a=i*1.1;e=Vector((.05+.1*math.cos(a),.05*math.sin(a*2),.80+.1*math.sin(a)));p.append(obj('lf',[e,e+Vector((.03*math.cos(a),.03,.02)),e+Vector((.08*math.cos(a),.01,.06*math.sin(a))),e+Vector((.03*math.cos(a),-.03,.02))],[(0,1,2,3)],lf))
        hd=bone(rig,'head');tp=bone(rig,'head',True).z;an=mat('antler',(.34,.25,.16),0,.7,.5,60,.5)
        for sd in(1,-1):
            q=lambda x,y,z:(sd*x,hd.y+y,tp+z);prt=[tube('ant',[q(.05,-.01,-.05),q(.11,.02,.05),q(.19,.05,.14),q(.21,.04,.25),q(.17,.0,.35)],[.015,.014,.012,.009,.003],an,8)]
            for A,B,C in((q(.10,.01,.035),q(.11,-.06,.09),q(.10,-.10,.16)),(q(.19,.05,.14),q(.26,.0,.18),q(.29,-.05,.25)),(q(.21,.04,.25),q(.26,.08,.31),q(.27,.09,.38))):prt.append(tube('tine',[A,B,C],[.010,.008,.002],an,8))
            attach(join(prt,'antler'),rig,'head')
        o=join(p,'staff');o.data.transform(__import__('mathutils').Matrix.Rotation(math.pi/2,4,'Z'));inhand(o,rig,'r')
    elif name=='raider':
        cutmesh(parts['toigo_wool_pants.mhclo'],lambda c:c.z<z('foot_l')+.16);region(parts['toigo_basic_tucked_t-shirt.mhclo'],'secondary')
        L=LEATHER((.08,.05,.04));br=mat('brass',(.45,.3,.1),1,.35);ir=mat('iron',(.16,.18,.2),1,.5,.3,50,.5);sk=CLOTH((.03,.14,.17));sk['region']='primary'
        shell(body,rig,'vest','helper-tights',lambda c:hip+.1<c.z<neck-.09 and abs(c.x)<sh*.8,.02,.009,L,2);shell(body,rig,'sash','helper-tights',lambda c:hip+.08<c.z<hip+.2 and abs(c.x)<.3,.036,.012,sk,1)
        shell(body,rig,'coat','helper-skirt',lambda c:knee+.06<c.z<hip+.12 and not(c.y<-.02 and abs(c.x)<.09),.02,.007,sk,1)
        limb(body,rig,'bracer','lowerarm',.2,.95,.014,.008,L);limb(body,rig,'cuff','lowerarm',.78,.92,.024,.006,br);pauldron(rig,'l',ir,.105,3);limb(body,rig,'greave','calf',.0,.6,.03,.008,L)
        arc=[(0,.24*math.sin(t),.62-.24*(math.cos(t)-1)*-1) for t in[i/12*2.5-1.25 for i in range(13)]]
        p=[tube('haft',[(0,0,-.22),(0,0,.64)],.016,mat('wood',(.17,.09,.05),0,.6,.4,60),10),tube('arc',arc,[.008]+[.02]*11+[.008],ir,10),tube('stock',[(-.11,0,.18),(.11,0,.18)],.013,ir,10)]
        for e in(arc[0],arc[-1]):
            sy=1 if e[1]>0 else -1;p.append(obj('fl',[(0,e[1]+sy*.055,e[2]+.01),(0,e[1]-sy*.03,e[2]-.10),(.02,e[1]-sy*.045,e[2]+.02),(-.02,e[1]-sy*.045,e[2]+.02)],[(0,1,2),(0,1,3),(0,2,3),(1,2,3)],ir,False))
        for i in range(7):
            a=i*.9;p.append(tube('ch',[(.028*math.cos(u),.028*math.sin(u)*.6,-.22-i*.04+.026*math.sin(u+a)) for u in[j*2*math.pi/10 for j in range(11)]],.005,ir,6))
        o=join(p,'anchor');inhand(o,rig,'r')
    else:
        b=parts['rehmanpolanski_viking_pants.mhclo'];cutmesh(b,lambda c:c.z<knee+.02);ct=CLOTH((.04,.11,.13));ct['region']='primary';region(parts['toigo_fisherman_sweater.mhclo'],'secondary')
        L=LEATHER((.10,.045,.03));shell(body,rig,'vest','helper-tights',lambda c:hip+.05<c.z<neck-.05-.9*max(0,.09-abs(c.x))*(c.y<0) and abs(c.x)<sh*.82,.02,.007,L,2)
        shell(body,rig,'belt','helper-tights',lambda c:hip+.11<c.z<hip+.17 and abs(c.x)<.3,.034,.01,LEATHER((.25,.13,.05)),1)
        shell(body,rig,'coat','helper-skirt',lambda c:knee+.14<c.z<hip+.14 and not(c.y<-.02 and abs(c.x)<.07),.016,.006,ct,1)
        st=STEEL();pauldron(rig,'l',st,.1,3);limb(body,rig,'bracer','lowerarm',.3,.92,.018,.006,L)
        for s in'lr':o=sword(.42,.022,.05,0,.06);inhand(o,rig,s)
    return body,rig,parts
