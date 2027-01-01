import bpy,math,sys,os,json
from mathutils import Vector,Quaternion,Matrix
W=os.environ.get('CHARFORGE_WORK') or sys.exit('set CHARFORGE_WORK')
rad=math.radians
FW,FH,ANCH=576,456,(230,400)   # cell size, feet position in the cell
PXM=128                         # pixels per metre
def D(p,o,s): # p: 0 down, 90 forward, 180 up; o: outwards
    return Vector((s*math.sin(rad(o)),-math.sin(rad(p))*math.cos(rad(o)),-math.cos(rad(p))*math.cos(rad(o))))
class Rig:
    def __init__(s,o):
        s.o=o;s.b={b.name:b for b in o.data.bones};s.rest={n:b.matrix_local.copy() for n,b in s.b.items()}
        s.h={n:b.head_local.copy() for n,b in s.b.items()};s.t={n:b.tail_local.copy() for n,b in s.b.items()}
        s.g={}
        for x in'lr':
            i,p,m,w,th=[s.h[f'{n}_{x}'] for n in('index_01','pinky_01','middle_01','hand','thumb_02')]
            z=(i-p).normalized();y=(m-w).normalized();z=(z-y*z.dot(y)).normalized();pa=y.cross(z);pa=pa if (th-m).dot(pa)>0 else -pa
            s.g[x]=(y,z,pa)
        s.L=(s.h['thigh_l']-s.h['calf_l']).length+(s.h['calf_l']-s.h['foot_l']).length
        s.order=[];q=[b for b in o.data.bones if not b.parent]
        while q:b=q.pop(0);s.order.append(b.name);q+=b.children
        for pb in o.pose.bones:pb.rotation_mode='QUATERNION'
    def pose(s,p):
        q={};X=Vector((1,0,0));Z=Vector((0,0,1))
        tilt=Quaternion(X,rad(-p['tilt']))  # + = falls backwards
        tw=lambda a:Quaternion(Z,rad(a));ln=lambda a:Quaternion(X,rad(a))
        pel=tilt@tw(p['hip'])@ln(p['lean']*.25);q['Root']=Quaternion();q['pelvis']=pel
        for i,n in enumerate(('spine_01','spine_02','spine_03')):
            f=(i+1)/3;q[n]=tilt@tw(p['hip']+(p['twist']-p['hip'])*f)@ln(p['lean']*(.25+.75*f))
        ch=q['spine_03'];q['neck_01']=tilt@tw(p['twist']*.4)@ln((p['lean']+p['head'])*.6);q['head']=tilt@tw(p['twist']*.1-22)@ln(p['head'])
        al=lambda b,base,d:(base@(s.t[b]-s.h[b]) if not isinstance(b,tuple) else base@(s.h[b[1]]-s.h[b[0]])).rotation_difference(d)@base
        for x,sg in(('r',-1),('l',1)):
            u,f=[tilt@D(*a,sg) for a in p[x+'a']]
            cl=al(f'clavicle_{x}',ch,ch@(s.t[f'clavicle_{x}']-s.h[f'clavicle_{x}']));full=al((f'upperarm_{x}',f'lowerarm_{x}'),ch,u)
            q[f'clavicle_{x}']=ch.slerp(full@ch.inverted()@ch,.12);q[f'upperarm_{x}']=full
            fo=al((f'lowerarm_{x}',f'hand_{x}'),full,f);q[f'lowerarm_{x}']=fo
            y0,z0,pa=s.g[x];w=p.get(x+'w')
            if w is not None:
                wz=tilt@Vector((sg*math.sin(rad(w[1])),-math.sin(rad(w[0]))*math.cos(rad(w[1])),math.cos(rad(w[0]))*math.cos(rad(w[1]))))
                y=f-wz*f.dot(wz)
                if y.length<.35:y=y+(tilt@Vector((0,-.25,-.6)));y-=wz*y.dot(wz)
                y.normalize();A=Matrix((y0,z0,y0.cross(z0))).transposed();B=Matrix((y,wz,y.cross(wz))).transposed();h=(B@A.transposed()).to_quaternion()
            else:h=fo
            q[f'hand_{x}']=h;grip=p.get(x+'g',1.)
            for fn in('index','middle','ring','pinky'):
                for k in(1,2,3):
                    b=f'{fn}_0{k}_{x}';ax=y0.cross(pa).normalized();q[b]=h@Quaternion(ax,rad((70,160,215)[k-1]*grip))
            for k in(1,2,3):q[f'thumb_0{k}_{x}']=h@Quaternion(y0,rad((25,45,70)[k-1]*grip*(-1 if x=='r' else 1)))
        # body position: pelvis offset; legs by IK to foot targets
        H=s.h['pelvis']+Vector((0,-p['x'],p['z']))*s.L;pos={'Root':s.h['Root'],'pelvis':H}
        for x,sg in(('r',-1),('l',1)):
            a=H+pel@(s.h[f'thigh_{x}']-s.h['pelvis']);ft=p[x+'f'];hipx=s.h[f'thigh_{x}'].x
            l1=(s.h[f'calf_{x}']-s.h[f'thigh_{x}']).length;l2=(s.h[f'foot_{x}']-s.h[f'calf_{x}']).length
            if p['fk']:d1,d2=[tilt@D(v,6,sg) for v in ft[:2]]
            else:
                tg=Vector((hipx*1.25+sg*p['wide'],-ft[0]*s.L,s.h[f'foot_{x}'].z+ft[1]*s.L));v=tg-a;d=min(v.length,(l1+l2)*.995);v.normalize()
                kd=Vector((sg*.25,-1,0));kd=(kd-v*kd.dot(v)).normalized();c=(l1*l1+d*d-l2*l2)/(2*l1*d);c=max(-1,min(1,c));d1=(v*c+kd*math.sqrt(1-c*c)).normalized();d2=((a+v*d)-(a+d1*l1)).normalized()
            q[f'thigh_{x}']=al((f'thigh_{x}',f'calf_{x}'),pel,d1);q[f'calf_{x}']=al((f'calf_{x}',f'foot_{x}'),q[f'thigh_{x}'],d2)
            q[f'foot_{x}']=q[f'ball_{x}']=(tilt if p['fk'] else Quaternion())@tw(sg*14)@Quaternion(X,rad(ft[2])) if not p['fk'] else q[f'calf_{x}']@Quaternion(X,rad(ft[2]))
            if ft[2]>0 and not p['fk']:q[f'ball_{x}']=tw(sg*14)
        M={}
        for n in s.order:
            b=s.b[n];pn=b.parent.name if b.parent else None
            if n not in q:q[n]=q[pn] if pn else Quaternion()
            if n not in pos:pos[n]=pos[pn]+q[pn]@(s.h[n]-s.h[pn])
            M[n]=Matrix.Translation(pos[n])@q[n].to_matrix().to_4x4()@s.rest[n].to_3x3().to_4x4()
            rel=(s.rest[pn].inverted()@s.rest[n]) if pn else s.rest[n]
            s.o.pose.bones[n].matrix_basis=rel.inverted()@((M[pn].inverted()@M[n]) if pn else M[n])
BASE=dict(tilt=0,hip=0,twist=0,lean=8,head=4,x=0,z=-.07,wide=.05,fk=False,ra=((35,18),(95,5)),la=((45,15),(110,-15)),rw=(35,5),lw=None,rf=(-.28,0,8),lf=(.28,0,0))
def P(b=None,**k):d=dict(b or BASE);d.update(k);return d
def mix(a,b,t):
    o={}
    for k in a:
        u,v=a[k],b[k]
        f=lambda u,v:u+(v-u)*t if isinstance(u,(int,float)) and not isinstance(u,bool) else (tuple(f(i,j) for i,j in zip(u,v)) if isinstance(u,tuple) and isinstance(v,tuple) else (u if t<.5 else v))
        o[k]=f(u,v)
    return o
def gait(g,stride,lift,bounce,n,arm,**k):
    out=[]
    for i in range(n):
        t=i/n;fs=[]
        for ph in(0,.5):
            u=(t+ph)%1
            if u<.5:fs.append((stride*(1-4*u),0,-14*max(0,1-8*u)+35*max(0,(u-.36)/.14)))
            else:v=(u-.5)*2;fs.append((-stride+2*stride*(v*v*(3-2*v)),lift*math.sin(math.pi*v),35*(1-v)**1.5-14*v*v))
        s=math.sin(2*math.pi*t+math.pi/2)
        out.append(P(g,rf=fs[0],lf=fs[1],z=g['z']-bounce*.5*math.cos(4*math.pi*t),hip=-9*s,twist=g['twist']+8*s,la=((g['la'][0][0]+arm*s,g['la'][0][1]),(g['la'][1][0]+arm*s,g['la'][1][1])),ra=((g['ra'][0][0]-arm*.5*s,g['ra'][0][1]),(g['ra'][1][0]-arm*.5*s,g['ra'][1][1])),**k))
    return out
def common(g):
    "actions every fighter shares; g is the guard pose"
    br=[P(g,z=g['z']-.018*(1-math.cos(2*math.pi*i/6)),lean=g['lean']+1.5*math.sin(2*math.pi*i/6)) for i in range(6)]
    run=P(g,lean=24,head=2,z=-.1,ra=((-20,20),(50,10)),la=((15,14),(95,-5)),rw=(120,15))
    hurt=P(g,lean=-20,head=-28,x=-.1,z=-.12,twist=20,ra=((20,50),(60,40)),la=((60,45),(95,30)),rw=(60,40),rf=(-.42,0,5),lf=(.2,0,-8))
    return dict(idle=(br,8),walk=(gait(P(g,z=-.05),.34,.10,.03,8,16),4),run=(gait(run,.62,.30,.06,8,38),3),
      jump=([P(g,z=.16,lean=14,rf=(-.15,.30,35),lf=(.25,.50,10),ra=((60,30),(110,10)),la=((100,25),(140,0))),P(g,z=.10,lean=4,rf=(-.25,.16,35),lf=(.12,.24,20),ra=((75,40),(110,20)),la=((80,40),(110,10)))],10),
      hurt=([P(hurt,lean=-12,head=-18),hurt],8),
      fall=([P(hurt,tilt=32,lean=-22,z=.02,rf=(.1,.14,-10),lf=(.5,.32,-20)),P(g,fk=True,tilt=72,z=-.35,x=-.1,lean=-8,head=-15,ra=((95,40),(110,40)),la=((120,35),(130,30)),rf=(40,0,10),lf=(65,15,10)),P(g,fk=True,tilt=90,z=-.90,x=-.1,lean=-2,head=-4,ra=((20,55),(20,50)),la=((10,40),(35,30)),rw=(165,60),rf=(6,0,15),lf=(28,-16,10))],10),
      getup=([P(g,fk=True,tilt=48,z=-.84,x=-.05,lean=28,head=25,ra=((-50,25),(-40,25)),la=((60,25),(60,5)),rw=(140,50),rf=(78,-10,10),lf=(100,-45,10)),P(g,z=-.50,lean=34,head=12,ra=((30,25),(45,10)),la=((45,15),(40,-5)),rw=(110,15),rf=(-.35,0,40),lf=(.3,0,0))],10),
      ko=([P(g,z=-.52,lean=38,head=45,ra=((15,20),(15,15)),la=((15,20),(15,10)),rw=(120,30),rf=(-.4,0,45),lf=(.05,.0,40)),P(g,fk=True,tilt=90,z=-.90,x=-.1,lean=-2,head=-6,ra=((20,70),(10,75)),la=((20,60),(60,50)),rw=(165,80),rf=(4,0,20),lf=(18,-12,15))],16))
def knight():
    g=P(lean=10,twist=-12,ra=((30,16),(92,2)),la=((50,14),(118,-22)),rw=(28,0),la_=0);g.pop('la_')
    a=common(g)
    w1=P(g,twist=-38,lean=2,ra=((120,35),(165,15)),rw=(-45,10),x=-.05);h1=P(g,twist=32,lean=20,x=.12,ra=((72,5),(78,-8)),rw=(95,-8),lf=(.45,0,0),rf=(-.38,0,30),la=((10,25),(60,10)))
    w2=P(g,twist=34,lean=14,x=.08,ra=((45,-25),(70,-45)),rw=(40,-70),lf=(.4,0,0));h2=P(g,twist=-28,lean=14,x=.14,ra=((80,22),(88,14)),rw=(98,14),lf=(.45,0,0),rf=(-.4,0,30),la=((-15,25),(40,15)))
    w3=P(g,twist=-20,lean=-10,x=-.05,ra=((165,10),(200,0)),la=((150,5),(185,-15)),rw=(-70,0));h3=P(g,twist=18,lean=36,x=.2,z=-.22,ra=((58,2),(62,-6)),la=((60,5),(72,-22)),rw=(108,0),lf=(.6,0,0),rf=(-.5,0,38))
    low=P(h3,lean=40,ra=((38,2),(40,-4)),rw=(125,0))
    a['punch']=([w1,h1,w2,h2,w3,h3],5)
    thrust=P(g,twist=38,lean=22,x=.25,z=-.2,ra=((84,0),(90,-5)),rw=(91,0),la=((-30,20),(10,10)),lf=(.66,0,0),rf=(-.6,0,38))
    a['runAttack']=([P(w1,lean=18,rf=(-.3,.1,35),lf=(.5,.12,-10)),P(thrust),P(low,lean=30)],6)
    a['airAttack']=([P(w3,z=.12,rf=(-.25,.4,40),lf=(.15,.45,20)),P(h3,z=.1,lean=32,rf=(-.3,.3,40),lf=(.25,.3,10)),P(low,z=-.3)],6)
    blk=P(g,twist=-6,lean=6,z=-.12,ra=((75,12),(135,-25)),la=((70,10),(140,-28)),rw=(8,-38))
    a['defend']=([mix(g,blk,.5),blk],8)
    rec=lambda h:mix(h,g,.6)
    a['special0']=([P(w3,z=-.15),h3,rec(h3)],8)                          # overhead smash
    up=P(g,twist=-30,lean=20,z=-.16,ra=((-25,25),(-10,15)),rw=(160,10));upH=P(g,twist=25,lean=-4,x=.1,ra=((120,10),(140,0)),rw=(50,0),la=((0,30),(40,20)),lf=(.42,0,0),rf=(-.36,0,30))
    a['special1']=([up,upH,rec(upH)],8)                                  # rising cut, throws sparks
    sh=P(g,twist=-50,lean=22,z=-.18,ra=((-10,25),(40,10)),la=((70,8),(150,-40)),rw=(-10,10));shH=P(sh,twist=-65,x=.25,lean=30,lf=(.6,0,0),rf=(-.6,0,38))
    a['special2']=([sh,shH,rec(shH)],8)                                  # shoulder charge
    a['special3']=([P(w2,lean=6,ra=((55,-30),(80,-60)),rw=(-20,-60)),P(h2,lean=22,x=.2,z=-.15),rec(h2)],8)
    leap=P(w3,z=.05,lean=-16,ra=((175,8),(205,0)),la=((165,5),(195,-10)),rw=(-95,0),rf=(-.3,0,30))
    a['special4']=([leap,P(h3,z=-.38,lean=46,rw=(112,0)),rec(low)],8)
    a['special5']=([w1,thrust,rec(thrust)],8)
    return a
def rec(h,g,t=.6):return mix(h,g,t)
def kick(g,h,reach,ang,**k): # front leg planted, rear (near) leg kicks
    return P(g,x=.08,z=-.03,lean=-14,twist=18,rf=(reach,h,ang),lf=(.05,0,0),la=((70,40),(120,10)),**k)
def archer():
    g=P(lean=6,twist=22,ra=((48,20),(112,-10)),la=((58,12),(84,-4)),rw=None,lw=(-4,0),rg=.8)
    a=common(g)
    draw=P(g,twist=48,lean=-2,x=-.05,la=((88,2),(90,0)),ra=((86,62),(118,-62)),rg=.9,lw=(0,0));loose=P(draw,x=.04,ra=((60,80),(85,55)),rg=.3,lw=(12,0))
    sw=P(g,twist=-34,lean=4,x=-.04,la=((70,-25),(120,-45)),lw=(-30,-30));swH=P(g,twist=26,lean=18,x=.14,la=((80,8),(86,6)),lw=(70,5),lf=(.45,0,0),rf=(-.4,0,30),ra=((-20,30),(40,20)))
    kn=P(g,rf=(.1,.35,20),lf=(.05,0,0),lean=4);kH=kick(g,.62,.74,-65,ra=((20,50),(60,30)),lw=(-20,10))
    hk=P(g,rf=(-.2,.3,40),lf=(.05,0,0),lean=14,twist=-10);hkH=P(kick(g,1.0,.72,-60),lean=-28,twist=30,ra=((-10,60),(20,50)))
    a['punch']=([sw,swH,kn,kH,hk,hkH],5)
    a['runAttack']=([P(kn,z=.08,lean=14),P(kick(g,.55,.85,-70),z=.06,x=.15,lf=(-.3,.35,40)),P(g,z=-.28,lean=20)],6)
    a['airAttack']=([P(kn,z=.14,lf=(-.1,.4,30)),P(kick(g,.25,.75,-40),z=.14,lean=6,lf=(-.1,.45,40)),P(g,z=-.3,lean=22)],6)
    bl=P(g,twist=10,z=-.12,la=((70,0),(115,-20)),lw=(4,0),ra=((70,15),(125,-25)));a['defend']=([mix(g,bl,.5),bl],8)
    a['special0']=([draw,loose,rec(loose,g)],8);low=P(draw,z=-.2,lean=8);a['special1']=([low,P(loose,z=-.2,lean=8),rec(loose,g)],8)
    pt=P(g,z=-.5,lean=34,head=-5,ra=((20,15),(40,10)),la=((20,40),(50,40)),rf=(-.3,0,42),lf=(.35,0,0),lw=(-60,30));a['special2']=([P(g,ra=((-40,20),(60,20)),z=-.2),pt,rec(pt,g)],8)
    a['special3']=([P(sw,twist=-60),P(swH,twist=44,lw=(95,20),x=.2),rec(swH,g)],8)
    sh=P(bl,z=-.24,lean=14,lf=(.5,0,0),rf=(-.45,0,30));a['special4']=([mix(g,sh,.5),sh,rec(sh,g)],8)
    up=P(draw,lean=-22,head=-28,la=((138,5),(140,0)),ra=((120,70),(150,-50)),lw=(-48,0));a['special5']=([up,P(up,ra=((90,80),(110,60)),rg=.3),rec(up,g)],8)
    return a
def ranger():
    g=P(lean=16,twist=-16,z=-.1,ra=((28,24),(98,6)),la=((62,16),(112,-14)),rw=(20,10),lw=(35,-10),rf=(-.34,0,12),lf=(.3,0,0))
    a=common(g)
    w1=P(g,twist=36,la=((70,30),(150,-50)),lw=(-30,-40));h1=P(g,twist=-36,x=.14,lean=20,la=((84,10),(88,4)),lw=(92,-8),lf=(.46,0,0),rf=(-.42,0,32))
    w2=P(g,twist=-44,ra=((70,40),(140,20)),rw=(-40,20));h2=P(g,twist=40,x=.18,lean=22,ra=((86,2),(88,-6)),rw=(94,-4),lf=(.5,0,0),rf=(-.44,0,34),la=((-10,40),(40,30)))
    w3=P(g,rf=(-.15,.3,40),lf=(.05,0,0),twist=-20,lean=18);h3=P(kick(g,1.05,.66,-62),lean=-30,twist=36,ra=((-10,60),(10,50)),rw=(150,30),lw=(40,0))
    a['punch']=([w1,h1,w2,h2,w3,h3],5)
    dash=P(g,x=.3,z=-.26,lean=40,head=-10,twist=10,ra=((88,10),(90,4)),la=((88,10),(90,4)),rw=(90,4),lw=(90,4),lf=(.7,0,0),rf=(-.75,0,42))
    a['runAttack']=([P(w2,lean=26),dash,P(dash,z=-.32,ra=((40,20),(50,10)),la=((-20,40),(20,30)))],6)
    fl=P(kick(g,.5,.7,-60),z=.14,lean=-8,lf=(-.25,.5,40),ra=((10,60),(40,40)))
    a['airAttack']=([P(w2,z=.14,rf=(-.1,.45,35),lf=(.2,.45,20)),fl,P(g,z=-.34,lean=26)],6)
    bl=P(g,twist=0,lean=6,z=-.14,ra=((70,8),(135,-30)),la=((70,8),(135,-30)),rw=(15,-40),lw=(15,-40));a['defend']=([mix(g,bl,.5),bl],8)
    sp=P(kick(g,.9,.62,-50),lean=-22,twist=70,hip=40,ra=((40,80),(40,80)),la=((60,80),(60,80)),rw=(90,80),lw=(90,80));a['special0']=([P(g,twist=-70,hip=-30,z=-.2),sp,rec(sp,g)],8)
    a['special1']=([P(g,z=-.3,lean=34,twist=-30),dash,rec(dash,g)],8)
    th=P(g,twist=-46,lean=-6,ra=((150,30),(190,10)),rw=(-40,10));thH=P(g,twist=34,lean=26,x=.16,ra=((80,0),(76,-4)),rw=(80,0),lf=(.5,0,0),rf=(-.42,0,34));a['special2']=([th,thH,rec(thH,g)],8)
    x0=P(g,twist=0,lean=0,ra=((110,-20),(150,-55)),la=((110,-20),(150,-55)),rw=(-30,-40),lw=(-30,-40));x1=P(g,twist=0,lean=24,x=.15,z=-.2,ra=((60,45),(66,40)),la=((60,45),(66,40)),rw=(100,40),lw=(100,40),lf=(.5,0,0),rf=(-.45,0,34));a['special3']=([x0,x1,rec(x1,g)],8)
    a['special4']=([P(g,z=-.36,lean=30),P(fl,z=.05),P(g,z=-.28,lean=20)],8);a['special5']=([w1,h2,rec(h1,g)],8)
    return a
def priestess():
    g=P(lean=4,twist=-10,z=-.05,ra=((34,20),(88,6)),la=((48,16),(100,-10)),rw=(6,2),lg=.25,rf=(-.22,0,6),lf=(.24,0,0))
    a=common(g)
    th=P(g,twist=34,lean=18,x=.14,ra=((78,2),(86,-4)),rw=(84,0),la=((-10,30),(50,20)),lf=(.45,0,0),rf=(-.4,0,30));palm=P(g,twist=-36,lean=14,x=.14,la=((86,4),(90,0)),lg=0.,ra=((10,30),(70,20)),rw=(0,15),lf=(.45,0,0),rf=(-.38,0,30))
    sm=P(g,lean=28,x=.16,z=-.16,ra=((64,2),(70,-4)),rw=(100,0),la=((50,10),(70,-20)),lf=(.5,0,0),rf=(-.42,0,34));up=P(g,lean=-10,ra=((150,12),(178,0)),rw=(-30,0),la=((110,15),(160,-10)))
    a['punch']=([P(g,twist=-34,ra=((-10,25),(70,10)),rw=(70,0)),th,P(g,twist=30,la=((40,30),(140,-10))),palm,up,sm],5)
    a['runAttack']=([P(g,lean=18,twist=-30),P(th,x=.22,z=-.2),P(th,z=-.24,rw=(115,0),ra=((45,4),(60,0)))],6)
    a['airAttack']=([P(up,z=.14,rf=(-.2,.4,35),lf=(.15,.45,20)),P(sm,z=.12,rf=(-.3,.35,40),lf=(.2,.38,15)),P(g,z=-.28,lean=20)],6)
    bl=P(g,lean=0,z=-.1,ra=((72,8),(100,-14)),rw=(-4,-25),la=((75,12),(115,-20)),lg=0.);a['defend']=([mix(g,bl,.5),bl],8)
    a['special0']=([P(g,twist=36,la=((20,35),(130,10)),lg=.1),palm,rec(palm,g)],8)
    pl=P(g,z=-.34,lean=26,ra=((52,6),(70,0)),rw=(4,0),la=((40,30),(70,10)),lg=0.,lf=(.42,0,0),rf=(-.3,0,38));a['special1']=([P(up,rw=(0,0),ra=((120,10),(140,0))),pl,rec(pl,g)],8)
    fo=P(g,z=-.3,lean=34,head=24,ra=((60,-10),(110,-40)),la=((60,-10),(110,-40)),rw=(0,-10));a['special2']=([fo,P(palm,lean=8),rec(palm,g)],8)
    a['special3']=([P(g,twist=-40,lean=-6,ra=((-20,20),(60,10)),rw=(60,0),la=((30,20),(90,0))),P(th,la=((80,20),(90,10)),lg=0.),rec(th,g)],8)
    sh=P(g,lean=-4,head=-8,ra=((100,30),(135,10)),rw=(0,0),la=((100,35),(135,15)),lg=0.);a['special4']=([mix(g,sh,.5),sh,rec(sh,g)],8)
    hi=P(g,lean=-16,head=-24,ra=((160,12),(178,4)),rw=(0,0),la=((130,40),(155,25)),lg=0.);a['special5']=([hi,P(sm,rw=(60,0)),rec(sm,g)],8)
    return a
def druid():
    a=priestess();g=a['idle'][0][0];th=a['punch'][0][1];sm=a['punch'][0][5];up=a['punch'][0][4];pl=a['special1'][0][1];palm=a['punch'][0][3]
    wh=P(th,x=.2,lean=22);a['special0']=([P(g,twist=-50,lean=-6,ra=((130,40),(170,25)),rw=(-50,20)),wh,rec(wh,g)],8)
    sw=P(palm,lean=10,la=((90,14),(95,10)));a['special1']=([P(g,twist=36,la=((10,20),(60,-20)),lg=.9),sw,rec(sw,g)],8)
    a['special2']=([up,pl,rec(pl,g)],8)
    bl=P(g,lean=12,head=-6,la=((95,20),(120,0)),lg=0.,ra=((60,30),(90,20)),rw=(-10,20));a['special3']=([P(g,lean=-14,la=((60,-10),(150,-30)),lg=.2),bl,rec(bl,g)],8)
    sl=P(sm,x=.25,lean=34,rw=(108,0),lf=(.62,0,0),rf=(-.55,0,40));a['special4']=([P(up,twist=-30),sl,rec(sl,g)],8)
    pr=P(g,z=-.5,lean=12,head=14,ra=((62,4),(92,-14)),la=((62,4),(98,-22)),rw=(0,0),lg=.3,rf=(-.35,0,45),lf=(.22,0,0));a['special5']=([mix(g,pr,.6),P(pr,head=-22,lean=2,la=((110,20),(140,5)),lg=0.),rec(pr,g)],8)
    return a
def raider():
    a=knight();g=P(lean=14,twist=-14,z=-.1,wide=.09,ra=((20,24),(84,6)),la=((58,18),(118,-16)),rw=(10,8),lg=.7);old=a
    c=common(g)
    for k in c:a[k]=c[k]
    grab=P(g,twist=-30,lean=28,x=.22,z=-.16,la=((86,8),(90,0)),lg=.2,lf=(.55,0,0),rf=(-.5,0,36));thr=P(g,twist=40,lean=34,x=.1,z=-.2,ra=((70,5),(60,-5)),rw=(110,0),la=((40,20),(50,-20)),lf=(.5,0,0),rf=(-.4,0,32))
    pn=P(g,twist=-36,lean=18,x=.14,la=((86,4),(88,0)),lg=1.,lf=(.46,0,0),rf=(-.4,0,30));a['punch'][0][0]=P(g,twist=34,la=((-10,30),(110,0)));a['punch'][0][1]=pn
    hook=P(old['runAttack'][0][1]);a['special0']=([P(g,twist=-46,lean=-6,ra=((130,40),(185,20)),rw=(-60,10)),hook,rec(grab,g)],8)
    ps=P(g,twist=0,lean=18,x=.12,la=((86,10),(90,4)),ra=((70,20),(84,10)),rw=(0,20),lg=0.);a['special1']=([P(g,lean=-6,twist=24,la=((20,20),(110,-20)),lg=.1),ps,rec(ps,g)],8)
    dv=P(g,z=-.46,lean=44,head=10,ra=((-30,30),(-20,20)),la=((-30,30),(-20,20)),rw=(140,20));a['special3']=([dv,a['punch'][0][5],rec(a['punch'][0][5],g)],8)
    a['special4']=([P(g,twist=-44,lean=6,ra=((-20,20),(70,0)),rw=(80,0)),P(hook,lean=16),rec(hook,g)],8)
    a['special5']=([grab,thr,rec(thr,g)],8);return a
MOVES=dict(knight=knight,archer=archer,ranger=ranger,priestess=priestess,druid=druid,raider=raider)
ORDER=['idle','walk','run','jump','punch','runAttack','airAttack','defend','hurt','fall','getup','ko']+[f'special{i}' for i in range(6)]
COLS=8
def scene(name):
    bpy.ops.wm.open_mainfile(filepath=f'{W}/{name}.blend')
    rig=next(o for o in bpy.data.objects if o.type=='ARMATURE')
    for o in[o for o in bpy.data.objects if o.type=='CAMERA']:bpy.data.objects.remove(o)
    rig.rotation_mode='XYZ';rig.rotation_euler=(0,0,rad(66))
    c=bpy.data.cameras.new('c');c.type='ORTHO';c.ortho_scale=FW/PXM;o=bpy.data.objects.new('c',c);sc=bpy.context.scene;sc.collection.objects.link(o)
    el=rad(8);o.rotation_euler=(rad(90)-el,0,0)
    cx=(FW/2-ANCH[0])/PXM;cz=(ANCH[1]-FH/2)/PXM  # screen-space centre relative to the feet
    o.location=Vector((cx,0,0))+Vector((0,math.sin(el),math.cos(el)))*cz+Vector((0,-math.cos(el),math.sin(el)))*8
    sc.camera=o;sc.render.resolution_x=FW;sc.render.resolution_y=FH;sc.render.film_transparent=True;sc.render.image_settings.file_format='PNG';sc.render.image_settings.color_mode='RGBA'
    sc.view_settings.look=next((i for i in('AgX - Medium High Contrast',) ),'None')
    try:sc.eevee.taa_render_samples=24
    except Exception:pass
    return Rig(rig)
MASK=dict(primary=(1,0,0,1),secondary=(0,1,0,1),hair=(0,0,1,1))
def to_mask():
    for m in bpy.data.materials:
        if not m.node_tree:continue
        for n in[n for n in m.node_tree.nodes if n.type=='BSDF_PRINCIPLED']:
            for k,v in(('Base Color',(0,0,0,1)),('Metallic',0),('Roughness',1),('Specular IOR Level',0),('Subsurface Weight',0),('Coat Weight',0),('Emission Color',MASK.get(m.get('region'),(0,0,0,1))),('Emission Strength',1)):
                if k in n.inputs:
                    for l in list(n.inputs[k].links):m.node_tree.links.remove(l)
                    n.inputs[k].default_value=v
    sc=bpy.context.scene;sc.view_settings.view_transform='Raw';sc.view_settings.look='None';sc.world.node_tree.nodes['Background'].inputs[1].default_value=0
    for o in bpy.data.objects:
        if o.type=='LIGHT':o.hide_render=True
if __name__=='__main__':
    name=sys.argv[-1];only=[a for a in sys.argv[sys.argv.index('--')+1:-1]]
    acts=MOVES[name]();r=scene(name);d=f'{W}/frames/{name}';os.makedirs(d,exist_ok=True)
    for suf in('','.mask'):
        if suf:to_mask()
        for a in(only or ORDER):
            for i,p in enumerate(acts[a][0]):
                r.pose(p);bpy.context.view_layer.update();bpy.context.scene.render.filepath=f'{d}/{a}-{i}{suf}.png';bpy.ops.render.render(write_still=True)
    json.dump({a:[len(acts[a][0]),acts[a][1]] for a in ORDER},open(f'{d}/meta.json','w'))
