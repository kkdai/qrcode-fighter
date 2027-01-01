import bpy,importlib,math,sys,os
from mathutils import Vector,Color
W=os.environ.get('CHARFORGE_WORK') or sys.exit('set CHARFORGE_WORK');P=W+'/packs/';S=P+'makehuman_system_assets/'
M='bl_ext.user_default.mpfb.services.'
HS=importlib.import_module(M+'humanservice').HumanService
TS=importlib.import_module(M+'targetservice').TargetService
def find(name):
    for r,_,f in os.walk(P):
        for x in f:
            if x==name:return os.path.join(r,x)
    raise FileNotFoundError(name)
def find_user(name):
    for r,_,f in os.walk(W+'/user'):
        if name in f:return os.path.join(r,name)
    raise FileNotFoundError(name)
def macro(**k):
    d=TS.get_default_macro_info_dict();r=k.pop('race');d.update(k);d['race']=dict(asian=r[0],caucasian=r[1],african=r[2]);return d
def tint(o,rgb,sat=0.,bright=1.,rough=None):
    "desaturate the source texture and multiply it by rgb, keeping its detail"
    for m in o.data.materials:
        nt=m.node_tree
        for n in [n for n in nt.nodes if n.type=='BSDF_PRINCIPLED']:
            i=n.inputs['Base Color'];h=nt.nodes.new('ShaderNodeHueSaturation');h.inputs['Saturation'].default_value=sat;h.inputs['Value'].default_value=bright
            x=nt.nodes.new('ShaderNodeMix');x.data_type='RGBA';x.blend_type='MULTIPLY';x.inputs[0].default_value=1
            if i.links: nt.links.new(i.links[0].from_socket,h.inputs['Color'])
            else: h.inputs['Color'].default_value=i.default_value
            nt.links.new(h.outputs[0],x.inputs[6]);x.inputs[7].default_value=(*rgb,1);nt.links.new(x.outputs[2],i)
            if rough is not None:
                for l in list(n.inputs['Roughness'].links):nt.links.remove(l)
                n.inputs['Roughness'].default_value=rough
def mat(name,rgb,metal=0,rough=.6,bump=.15,scale=60,dirt=.5):
    m=bpy.data.materials.new(name);m.use_nodes=True;nt=m.node_tree;b=next(n for n in nt.nodes if n.type=='BSDF_PRINCIPLED')
    tc=nt.nodes.new('ShaderNodeTexCoord');a=nt.nodes.new('ShaderNodeTexNoise');a.inputs['Scale'].default_value=scale*.12;a.inputs['Detail'].default_value=8
    f=nt.nodes.new('ShaderNodeTexNoise');f.inputs['Scale'].default_value=scale;f.inputs['Detail'].default_value=4
    for t in(a,f):nt.links.new(tc.outputs['Object'],t.inputs['Vector'])
    r=nt.nodes.new('ShaderNodeValToRGB');r.color_ramp.elements[0].position=.35;r.color_ramp.elements[1].position=.62
    r.color_ramp.elements[0].color=(*[c*(1-dirt) for c in rgb],1);r.color_ramp.elements[1].color=(*rgb,1)
    nt.links.new(a.outputs[0],r.inputs[0]);nt.links.new(r.outputs[0],b.inputs['Base Color'])
    u=nt.nodes.new('ShaderNodeBump');u.inputs['Strength'].default_value=bump;u.inputs['Distance'].default_value=.01;nt.links.new(f.outputs[0],u.inputs['Height']);nt.links.new(u.outputs[0],b.inputs['Normal'])
    b.inputs['Metallic'].default_value=metal;b.inputs['Roughness'].default_value=rough;return m
def shell(body,rig,name,group,keep,offset,thick,material,subdiv=1):
    "a clothing/armour piece grown from the body surface; inherits the skin weights"
    o=body.copy();o.data=body.data.copy();o.name=name;bpy.context.scene.collection.objects.link(o)
    me=o.data
    if me.shape_keys:
        k=o.shape_key_add(name='mix',from_mix=True);co=[v.co.copy() for v in k.data];o.shape_key_clear()
        for v,c in zip(me.vertices,co):v.co=c
    for md in list(o.modifiers):
        if md.type!='ARMATURE':o.modifiers.remove(md)
    gi=o.vertex_groups[group].index
    import bmesh
    b=bmesh.new();b.from_mesh(me);dl=b.verts.layers.deform.active
    b.normal_update()
    bad=[f for f in b.faces if not all(gi in v[dl] for v in f.verts) or not keep(o.matrix_world@f.calc_center_median())]
    bmesh.ops.delete(b,geom=bad,context='FACES')
    bmesh.ops.delete(b,geom=[v for v in b.verts if not v.link_faces],context='VERTS')
    for _ in range(3):bmesh.ops.smooth_vert(b,verts=b.verts,factor=.4,use_axis_x=True,use_axis_y=True,use_axis_z=True)
    b.normal_update()
    for v in b.verts:v.co+=v.normal*offset
    for f in b.faces:f.material_index=0;f.smooth=True
    b.to_mesh(me);b.free();me.materials.clear();me.materials.append(material)
    s=o.modifiers.new('thick','SOLIDIFY');s.thickness=thick;s.offset=1
    d=o.modifiers.new('sub','SUBSURF');d.levels=d.render_levels=subdiv
    return o
def region(o,r):
    for m in o.data.materials:m['region']=r
    return o
def attach(o,rig,bone):
    mw=o.matrix_world.copy();o.parent=rig;o.parent_type='BONE';o.parent_bone=bone;bpy.context.view_layer.update();o.matrix_world=mw
def bone(rig,n,tail=False):
    b=rig.data.bones[n];return rig.matrix_world@(b.tail_local if tail else b.head_local)
STEEL=lambda:mat('steel',(.36,.37,.40),1,.36,.05,60,.65)
LEATHER=lambda c=(.16,.075,.035):mat('leather',c,0,.55,.35,90,.55)
CLOTH=lambda c:mat('cloth',c,0,.9,.35,220,.35)
SPEC={
 'knight':dict(m=dict(gender=1,age=.62,muscle=.82,weight=.6,height=.68,proportions=.75,race=(.75,.25,0)),skin='middleage_asian_male.mhmat',hair='short04.mhclo',haircol=(.35,.35,.37),brow='eyebrow006.mhclo',
   wear=[('rehmanpolanski_viking_tunic.mhclo',(.35,.36,.4)),('rehmanpolanski_viking_pants.mhclo',(.3,.24,.2)),('culturalibre_male_boots.mhclo',(.5,.4,.33)),('rehmanpolanski_beard_viking.mhclo',(.4,.4,.42))]),
 'archer':dict(m=dict(gender=0,age=.5,muscle=.68,weight=.45,height=.55,proportions=.75,cupsize=.45,race=(.1,.35,.55)),skin='young_african_female.mhmat',hair='braid01.mhclo',haircol=(.25,.16,.12),brow='eyebrow010.mhclo',
   wear=[('toigo_fisherman_sweater.mhclo',(.75,.45,.13)),('toigo_wool_pants.mhclo',(.16,.2,.35)),('grinsegold_female_pirate_boots.mhclo',(.6,.45,.35))]),
 'priestess':dict(m=dict(gender=0,age=.5,muscle=.6,weight=.5,height=.7,proportions=.7,cupsize=.4,race=(0,1,0)),skin='young_caucasian_female.mhmat',hair=None,brow=None,
   wear=[('donitz_monk_robe.mhclo',(1.5,.5,.2))]),
 'ranger':dict(m=dict(gender=1,age=.5,muscle=.62,weight=.38,height=.72,proportions=.85,race=(.3,.5,.2)),skin='young_asian_male.mhmat',hair='ponytail01.mhclo',haircol=(.1,.1,.13),brow='eyebrow001.mhclo',
   wear=[('toigo_fisherman_sweater.mhclo',(.1,.22,.3)),('rehmanpolanski_viking_pants.mhclo',(.3,.28,.3)),('cortu_floppy_overknee_shoes.mhclo',(.35,.22,.16))]),
}
SPEC['druid']=dict(m=dict(gender=1,age=.85,muscle=.5,weight=.45,height=.6,proportions=.6,race=(.1,.6,.3)),skin='old_caucasian_male.mhmat',hair='long01.mhclo',haircol=(.75,.72,.66),brow='eyebrow006.mhclo',
   wear=[('donitz_monk_robe.mhclo',(.5,.8,.28)),('rehmanpolanski_beard_viking.mhclo',(.95,.92,.85)),('toigo_ankle_boots_male.mhclo',(.5,.4,.3))])
SPEC['raider']=dict(m=dict(gender=0,age=.55,muscle=.95,weight=.62,height=.72,proportions=.7,cupsize=.4,race=(.5,.1,.4)),skin='middleage_asian_female.mhmat',hair='short01.mhclo',haircol=(.5,.2,.1),brow='eyebrow010.mhclo',
   wear=[('toigo_basic_tucked_t-shirt.mhclo',(.5,.47,.4)),('toigo_wool_pants.mhclo',(.10,.22,.28)),('rehmanpolanski_viking_boots.mhclo',(.55,.42,.32))])
def build(name):
    for o in list(bpy.data.objects):bpy.data.objects.remove(o)
    s=SPEC[name];body=HS.create_human(macro_detail_dict=macro(**s['m']))
    if name=='ranger':
        for sd in'lr':
            for t,w in(('ear-shape-pointed',1),('ear-scale-vert-incr',1),('ear-scale-incr',.6),('ear-rot-backward',.5)):TS.load_target(body,find_user(f'{sd}-{t}.target.gz'),weight=w)
    rig=HS.add_builtin_rig(body,'game_engine')
    HS.set_character_skin(find(s['skin']),body,skin_type='MAKESKIN')
    def add(f,t='Clothes'):return HS.add_mhclo_asset(find(f),body,asset_type=t,subdiv_levels=0,material_type='MAKESKIN')
    add('high-poly.mhclo','Eyes');add('eyelashes01.mhclo','Eyelashes')
    if s['brow']:add(s['brow'],'Eyebrows')
    if s['hair']:
        hr=add(s['hair'],'Hair');tint(hr,s['haircol'],.3,1.3);region(hr,'hair')
    parts={}
    for f,c in s['wear']:o=add(f);tint(o,c,0,1.9);parts[f]=o
    return body,rig,parts
def studio(w=500,h=700,samples=32):
    sc=bpy.context.scene;sc.render.engine='BLENDER_EEVEE' if 'BLENDER_EEVEE' in str(_eng()) else 'CYCLES'
    sc.render.film_transparent=True;sc.render.resolution_x=w;sc.render.resolution_y=h
    try:sc.eevee.taa_render_samples=samples
    except Exception:pass
    sc.view_settings.view_transform='AgX'
    wd=bpy.data.worlds.new('w');sc.world=wd;wd.use_nodes=True
    bg=next(n for n in wd.node_tree.nodes if n.type=='BACKGROUND');bg.inputs[0].default_value=(.35,.4,.55,1);bg.inputs[1].default_value=.6
    for loc,e,c,z in[((-3,-4,4),420,(1,.86,.68),2),((4,-2.5,2),130,(.6,.75,1),2),((1.5,4,3.5),500,(1,.6,.3),1.5),((-3,3,2.5),300,(.4,.6,1),1.5)]:
        l=bpy.data.lights.new('l','AREA');l.energy=e;l.color=c;l.size=z;o=bpy.data.objects.new('l',l);sc.collection.objects.link(o);o.location=loc;o.rotation_euler=(Vector((0,0,1))-Vector(loc)).to_track_quat('-Z','Y').to_euler()
def _eng():
    try:bpy.context.scene.render.engine='x'
    except TypeError as e:return e
def cam(loc,tgt,ortho):
    c=bpy.data.cameras.new('c');c.type='ORTHO';c.ortho_scale=ortho;o=bpy.data.objects.new('c',c);bpy.context.scene.collection.objects.link(o)
    o.location=loc;o.rotation_euler=(Vector(tgt)-Vector(loc)).to_track_quat('-Z','Y').to_euler();bpy.context.scene.camera=o;return o
def shoot(path):bpy.context.scene.render.filepath=path;bpy.ops.render.render(write_still=True)
