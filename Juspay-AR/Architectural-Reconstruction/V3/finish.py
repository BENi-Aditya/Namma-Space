from pathlib import Path
import bpy as B,traceback,json
d=Path(__file__).resolve().parent
def finish():
 assert B.data.filepath==str(d/'Powai.blend') and not B.data.is_dirty
 sc=B.context.scene
 report=dict(meshes=len([o for o in sc.objects if o.type=='MESH']),images=[i.name for i in B.data.images if i.type=='IMAGE' and not i.packed_file],materials=list(B.data.materials.keys()))
 assert report['meshes']==1537
 mat=B.data.materials['Marble'];n=mat.node_tree.nodes;link=mat.node_tree.links.new
 p=next(x for x in n if x.type=='BSDF_PRINCIPLED').inputs['Base Color'];src=p.links[0].from_socket
 node=n.new('ShaderNodeMixRGB');node.blend_type='MULTIPLY';node.inputs[0].default_value=1;node.inputs[2].default_value=(.72,1.06,1.25,1);node.location=(-380,380);link(src,node.inputs[1]);link(node.outputs[0],p)
 for o in sc.objects:
  if o.name.startswith('Sandstone dado'):
   if 'Limestone' not in B.data.materials:
    m=o.active_material.copy();m.name='Limestone';next(x for x in m.node_tree.nodes if x.type=='BSDF_PRINCIPLED').inputs['Base Color'].default_value=(.69,.545,.32,1)
   o.active_material=B.data.materials['Limestone']
  if o.type=='LIGHT' and o.location.x>7 and o.location.y>1.71:o.data.color=(.91,.96,1)
 sc.cycles.samples=15;sc.render.resolution_percentage=100
 for name in ['Lift','Steel','Entry']:
  sc.camera=B.data.objects[name];sc.render.filepath=str(d/(name+'.jpg'));B.ops.render.render(write_still=True)
 sc.camera=next(ob for ob in sc.objects if ob.type=='CAMERA' and ob.name.startswith('PS9'));sc.render.filepath='//Preview.jpg';sc.cycles.samples=64;sc.render.resolution_percentage=200
 for a in B.context.screen.areas:
  if a.type=='CONSOLE':a.type='VIEW_3D'
  if a.type=='VIEW_3D':
   sp=a.spaces.active;sp.overlay.show_overlays=False;sp.region_3d.view_perspective='CAMERA';sp.shading.type='SOLID';sp.shading.color_type='TEXTURE';sp.clip_start=.015
 B.ops.wm.save_as_mainfile(filepath=str(d/'Powai.blend'))
 (d/'verified.json').write_text(json.dumps(report))
try:finish()
except Exception:(d/'finish-error.txt').write_text(traceback.format_exc())
