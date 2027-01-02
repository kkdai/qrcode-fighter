"Close-ups of one fighter: the HUD portrait (colour + recolour mask) and the six special-move icon figures."
import sys,os;sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from anim import *
name=sys.argv[-1];out=f'{W}/icons';os.makedirs(out,exist_ok=True);acts=MOVES[name]();r=scene(name);sc=bpy.context.scene;rig=r.o;cam=sc.camera;g=acts['idle'][0][0]
def head():bpy.context.view_layer.update();return rig.matrix_world@rig.pose.bones['head'].head
def frame(size,c,el,dx,dz):
    e=rad(el);cam.data.ortho_scale=size;cam.rotation_euler=(rad(90)-e,0,0);cam.location=Vector((c.x+dx,c.y,c.z+dz))+Vector((0,-math.cos(e),math.sin(e)))*8
def shot(f,px):sc.render.resolution_x=sc.render.resolution_y=px;sc.render.filepath=f;bpy.ops.render.render(write_still=True)
PORT=P(g,twist=10,lean=0,head=-2,ra=((10,18),(25,5)),la=((10,18),(25,5)),z=-.02)
SZ,DZ={'druid':(.56,.12),'priestess':(.50,.06)}.get(name,(.40,.05))
def portrait(f):
    for o in bpy.data.objects:
        if o.parent_bone.startswith('hand_'):o.hide_render=True
    rig.rotation_euler=(0,0,rad(38));r.pose(PORT);frame(SZ,head(),3,.01,DZ);shot(f,232)
for i in range(6):
    fr=acts[f'special{i}'][0];rig.rotation_euler=(0,0,rad(56));r.pose(fr[1]);h=head();frame(1.5,h,10,.28,-.22);shot(f'{out}/{name}-{i}.png',400)
portrait(f'{out}/{name}-portrait.png')
to_mask();portrait(f'{out}/{name}-portrait.mask.png')
# hand the portrait to pack.mjs as a 19th action: one frame inside the normal cell
d=f'{W}/frames/{name}'
for suf in('','.mask'):
    im=bpy.data.images.load(f'{out}/{name}-portrait{suf}.png');n=im.size[0];src=list(im.pixels);dst=[0.]*(FW*FH*4)
    for y in range(n):a=((FH-n-4+y)*FW+4)*4;dst[a:a+n*4]=src[y*n*4:(y+1)*n*4]
    o=bpy.data.images.new('p',FW,FH,alpha=True);o.pixels=dst;o.filepath_raw=f'{d}/portrait-0{suf}.png';o.file_format='PNG';o.save()
m=json.load(open(f'{d}/meta.json'));m['portrait']=[1,8];json.dump(m,open(f'{d}/meta.json','w'))
