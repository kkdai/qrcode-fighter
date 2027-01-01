import sys,os;sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from chars import *
import anim
n=int(sys.argv[-1])
F=lambda age,race,**k:dict(gender=0,age=age,muscle=.5,weight=k.pop('weight',.5),height=k.pop('height',.5),proportions=.6,cupsize=.45,race=race)
G=lambda age,race,**k:dict(gender=1,age=age,muscle=.55,weight=k.pop('weight',.5),height=k.pop('height',.55),proportions=.6,race=race)
tun='rehmanpolanski_viking_tunic.mhclo';pan='rehmanpolanski_viking_pants.mhclo';vb='rehmanpolanski_viking_boots.mhclo';robe='donitz_monk_robe.mhclo';sw='toigo_fisherman_sweater.mhclo';wp='toigo_wool_pants.mhclo';ab='toigo_ankle_boots_male.mhclo';hoodd='donitz_monk_robe_hood_down.mhclo'
V=[(G(.6,(.1,.8,.1),weight=.75),'middleage_caucasian_male','short02.mhclo',(.5,.35,.2),[(sw,(.5,.28,.1)),(pan,(.35,.3,.25)),(vb,(.5,.4,.3)),('rehmanpolanski_beard_viking.mhclo',(.45,.3,.18))]),
 (F(.5,(.1,.7,.2)),'young_caucasian_female','braid01.mhclo',(.6,.3,.12),[('toigo_halter_dress_midi.mhclo',(.5,.16,.12)),(ab,(.4,.3,.2))]),
 (G(.5,(.1,.1,.8)),'young_african_male','short01.mhclo',(.2,.15,.1),[(tun,(.55,.42,.25)),(pan,(.3,.28,.3)),(vb,(.4,.3,.2))]),
 (F(.8,(.2,.6,.2),weight=.65),'old_caucasian_female','bob02.mhclo',(.8,.78,.74),[(robe,(.4,.5,.85)),(ab,(.3,.25,.2))]),
 (G(.5,(.8,.1,.1),height=.6),'young_asian_male','ponytail01.mhclo',(.2,.15,.12),[(sw,(.16,.34,.2)),(wp,(.45,.38,.3)),(vb,(.45,.35,.25))]),
 (F(.5,(.2,.1,.7),height=.6),'young_african_female','bob01.mhclo',(.25,.15,.1),[(sw,(.75,.5,.16)),(wp,(.3,.2,.3)),(vb,(.5,.35,.25))]),
 (G(.85,(.2,.6,.2),weight=.4),'old_caucasian_male','short04.mhclo',(.75,.74,.7),[(robe,(.75,.62,.45)),(ab,(.3,.25,.2)),('rehmanpolanski_beard_viking.mhclo',(.9,.88,.82))]),
 (F(.55,(.8,.1,.1)),'middleage_asian_female','long01.mhclo',(.22,.14,.1),[('toigo_halter_dress_midi.mhclo',(.16,.3,.4)),(ab,(.35,.28,.2))])]
m,skin,hair,hc,wear=V[n];SPEC['v']=dict(m=m,skin=skin+'.mhmat',hair=hair,haircol=hc,brow='eyebrow001.mhclo',wear=wear)
body,rig,parts=build('v');studio();r=anim.Rig(rig);sc=bpy.context.scene
c=cam((0,-10,1.15),(0,0,1.15),2.3);sc.render.resolution_x=112;sc.render.resolution_y=184;c.data.ortho_scale=2.3;c.location=(0,-10,0);c.rotation_euler=(math.pi/2,0,0);c.location.z=(176-92)/80
sc.render.film_transparent=True;rig.rotation_mode='XYZ';rig.rotation_euler=(0,0,math.radians((n*37)%50-25))
B=anim.P(lean=2,head=2,z=-.005,wide=-.02,rf=(0,0,0),lf=(0,0,0),rw=None,rg=.4,lg=.4)
rest=[((10,12),(20,2)),((14,14),(75,-38)),((8,14),(12,6)),((30,10),(120,-30))]
for l in[o for o in bpy.data.objects if o.type=='LIGHT']:l.data.energy*=.6
for i,p in enumerate((anim.P(B,ra=rest[n%4],la=rest[(n+1)%4]),anim.P(B,lean=-4,head=-6,ra=((150+n*3,22),(168,8)),la=((140 if n%2 else 158,26),(165,12)),rg=.9,lg=.9))):
    r.pose(p);bpy.context.view_layer.update();shoot(f'{W}/out/v{n}-{i}.png')
