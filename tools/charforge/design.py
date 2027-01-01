import sys,os;sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from gear import *
n=sys.argv[-1];body,rig,parts=dress(n)
bpy.context.preferences.filepaths.save_version=0
studio();cam((1.9,-4,1.3),(0,0,1.0),2.35);shoot(f'{W}/out/{n}-front.png')
h=bone(rig,'head');cam((1.2,-4,h.z+.15),(0,0,h.z+.08),.62);shoot(f'{W}/out/{n}-face.png')
bpy.ops.file.pack_all();bpy.ops.wm.save_as_mainfile(filepath=f'{W}/{n}.blend',compress=True)
