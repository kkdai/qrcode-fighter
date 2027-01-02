import sys,os;sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from chars import *
import anim
n=int(sys.argv[-1])
F=lambda age,race,**k:dict(gender=0,age=age,muscle=.5,weight=k.pop('weight',.5),height=k.pop('height',.5),proportions=.6,cupsize=.45,race=race)
G=lambda age,race,**k:dict(gender=1,age=age,muscle=.55,weight=k.pop('weight',.5),height=k.pop('height',.55),proportions=.6,race=race)
tun='rehmanpolanski_viking_tunic.mhclo';pan='rehmanpolanski_viking_pants.mhclo';vb='rehmanpolanski_viking_boots.mhclo';robe='donitz_monk_robe.mhclo';sw='toigo_fisherman_sweater.mhclo';wp='toigo_wool_pants.mhclo';ab='toigo_ankle_boots_male.mhclo';hoodd='donitz_monk_robe_hood_down.mhclo'
tee='toigo_basic_tucked_t-shirt.mhclo';polo='namuhekam_male_polo_shirt.mhclo';jn='cortu_cargo_pants.mhclo';sh='cortu_jeans_shorts.mhclo';bt='toigo_ankle_boots_male.mhclo';fl='toigo_flats.mhclo';drs='toigo_shift_dress.mhclo';tun='rehmanpolanski_viking_tunic.mhclo'
V=[(G(.6,(.9,.1,.0),weight=.75),'middleage_asian_male','short02.mhclo',(.12,.11,.11),[(polo,(.16,.28,.5)),(wp,(.2,.2,.22)),(bt,(.2,.18,.17))]),
 (F(.5,(.9,.1,.0)),'young_asian_female','bob01.mhclo',(.12,.09,.09),[(tee,(.75,.72,.66)),(jn,(.16,.24,.42)),(fl,(.5,.5,.5))]),
 (G(.5,(.1,.1,.8)),'young_african_male','short01.mhclo',(.1,.09,.08),[(sw,(.75,.4,.05)),(jn,(.2,.2,.22)),(bt,(.3,.27,.25))]),
 (F(.8,(.9,.1,.0),weight=.65),'old_asian_female','bob02.mhclo',(.62,.60,.58),[(sw,(.5,.14,.25)),(wp,(.22,.2,.26)),(fl,(.2,.2,.2))]),
 (G(.5,(.9,.1,.0),height=.6),'young_asian_male','short04.mhclo',(.14,.1,.09),[(tee,(.12,.13,.15)),(jn,(.35,.33,.28)),(bt,(.5,.48,.45))]),
 (F(.5,(.5,.4,.1),height=.6),'young_caucasian_female','ponytail01.mhclo',(.3,.18,.1),[(sw,(.12,.42,.42)),(wp,(.16,.16,.2)),(fl,(.6,.6,.6))]),
 (G(.85,(.9,.1,.0),weight=.4),'old_asian_male','short04.mhclo',(.62,.61,.6),[(polo,(.5,.46,.38)),(wp,(.24,.22,.2)),(bt,(.2,.17,.15))]),
 (F(.55,(.9,.1,.0)),'middleage_asian_female','long01.mhclo',(.14,.1,.09),[(drs,(.5,.1,.1)),(fl,(.2,.2,.2))])]
m,skin,hair,hc,wear=V[n];SPEC['v']=dict(m=m,skin=skin+'.mhmat',hair=hair,haircol=hc,brow='eyebrow001.mhclo',wear=wear)
body,rig,parts=build('v');studio();r=anim.Rig(rig);sc=bpy.context.scene
c=cam((0,-10,1.15),(0,0,1.15),2.3);sc.render.resolution_x=112;sc.render.resolution_y=184;c.data.ortho_scale=2.3;c.location=(0,-10,0);c.rotation_euler=(math.pi/2,0,0);c.location.z=(176-92)/80
sc.render.film_transparent=True;rig.rotation_mode='XYZ';rig.rotation_euler=(0,0,math.radians((n*37)%50-25))
B=anim.P(lean=2,head=2,z=-.005,wide=-.02,rf=(0,0,0),lf=(0,0,0),rw=None,rg=.4,lg=.4)
rest=[((10,12),(20,2)),((14,14),(75,-38)),((8,14),(12,6)),((30,10),(120,-30))]
for l in[o for o in bpy.data.objects if o.type=='LIGHT']:l.data.energy*=.6
for i,p in enumerate((anim.P(B,ra=rest[n%4],la=rest[(n+1)%4]),anim.P(B,lean=-4,head=-6,ra=((150+n*3,22),(168,8)),la=((140 if n%2 else 158,26),(165,12)),rg=.9,lg=.9))):
    r.pose(p);bpy.context.view_layer.update();shoot(f'{W}/out/v{n}-{i}.png')
