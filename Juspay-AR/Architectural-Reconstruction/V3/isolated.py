import bpy as B, math, json,traceback,os
from pathlib import Path
from mathutils import Vector
d=Path(__file__).resolve().parent
def build():
 assert B.context.mode=='OBJECT'
 assert B.data.filepath==str(d.parent/'V2/Powai.blend')
 sc=B.data.scenes.new('Powai Frost')
 B.context.window.scene=sc
 assert B.context.scene==sc
 B.ops.import_scene.gltf(filepath=str(d/'Powai.glb'))
 sc.world=B.data.worlds.new('Indirect sky');sc.world.color=(.32,.37,.44)
 sc.render.engine='CYCLES';sc.cycles.device='CPU';sc.cycles.samples=14;sc.cycles.use_denoising=True;sc.cycles.max_bounces=9;sc.cycles.transmission_bounces=8;sc.cycles.transparent_max_bounces=12;sc.cycles.sample_clamp_indirect=5
 sc.render.threads_mode='FIXED';sc.render.threads=3
 sc.render.resolution_x=800;sc.render.resolution_y=450;sc.render.resolution_percentage=100
 sc.render.image_settings.file_format='JPEG';sc.render.image_settings.quality=96
 sc.view_settings.view_transform='AgX';sc.view_settings.look='AgX - Medium High Contrast';sc.view_settings.exposure=-.63
 for mat in B.data.materials:
  if mat in prior or not mat.use_nodes:continue
  m=mat.name.split('.')[0];t=mat.node_tree;N=t.nodes;link=t.links.new;bs=next((v for v in N if v.type=='BSDF_PRINCIPLED'),None)
  if not bs:continue
  p=bs.inputs
  def node(kind,x,y):
   n=N.new('ShaderNode'+kind);n.location=(x,y);return n
  if m in ['glass','mist']:
   p['Base Color'].default_value=(.866,.956,.975,1) if m=='glass' else (.803,.902,.901,1)
   p['IOR'].default_value=1.55;p['Transmission Weight'].default_value=1 if m=='glass' else .92;p['Roughness'].default_value=.016 if m=='glass' else .266
   micro=node('TexNoise',-1320,-340);micro.inputs['Scale'].default_value=420
   coords=node('TexCoord',-1600,-330);link(coords.outputs['Object'],micro.inputs[0])
   rough=node('MapRange',-960,-330);rough.inputs[3].default_value=.192;rough.inputs[4].default_value=.344
   link(micro.outputs[0],rough.inputs[0]);link(rough.outputs[0],p['Roughness'])
   bs.location=(-300,250);mix=node('MixShader',90,250);tr=node('BsdfTransparent',-296,540);lp=node('LightPath',-622,770)
   link(lp.outputs['Is Shadow Ray'],mix.inputs[0]);link(bs.outputs[0],mix.inputs[1]);link(tr.outputs[0],mix.inputs[2]);out=next(n for n in N if n.type=='OUTPUT_MATERIAL');out.location=(351,250);link(mix.outputs[0],out.inputs[0]);continue
  if m in ['opal','aqua']:
   p['Emission Strength'].default_value=6 if m=='opal' else 2;continue
  if m in ['etch','Juspay']:continue
  metal=m in ['metal','steel','chrome','brass'];fabric=m in ['canvas','meshcloth','webbing','linen','Carpet','Cross','taupe','Jacquard']
  tex=node('TexCoord',-1540,-500);mapping=node('Mapping',-1300,-520);noise=node('TexNoise',-1050,-520);bump=node('Bump',-375,-495);r=node('MapRange',-690,-880)
  link(tex.outputs['Object'],mapping.inputs[0]);link(mapping.outputs[0],noise.inputs[0])
  mapping.inputs['Scale'].default_value=(1,1,44) if metal else ((1,4,11) if m in ['walnut','larch','honey'] else (1,1,1))
  noise.inputs['Scale'].default_value=16 if metal else 198 if fabric else 34 if m in ['walnut','larch','honey'] else 146
  noise.inputs['Detail'].default_value=3
  link(noise.outputs[0],bump.inputs['Height']);link(bump.outputs[0],p['Normal'])
  bump.inputs['Strength'].default_value=.18 if fabric else .075 if not metal else .025;bump.inputs['Distance'].default_value=.002 if fabric else .00058
  base=p['Roughness'].default_value;r.inputs[3].default_value=max(.035,base-.135);r.inputs[4].default_value=min(1,base+.115);link(noise.outputs[0],r.inputs[0]);link(r.outputs[0],p['Roughness'])
  if m in ['chalk','sand','ivory','canvas','meshcloth','satin','enamel','walnut','honey','linen','larch','silk','taupe','limestone','slate','steel','rubber','black','trim','graphite','metal']:
   tint=node('ValToRGB',-690,-1220);basecol=p['Base Color'].default_value[:]
   for element,factor in zip(tint.color_ramp.elements,(.77 if fabric else .874,1.09)):
    element.color=tuple(c*factor for c in basecol[:3])+(1,)
   link(noise.outputs[0],tint.inputs[0]);link(tint.outputs[0],p['Base Color'])
  if metal:p['Anisotropic'].default_value=.43
  if fabric:p['Sheen Weight'].default_value=.19
  if m in ['tank','forest','fern','lime','Marble','Travertine','silk']:p['Coat Weight'].default_value=.24
 for ob in sc.objects:
  if ob.type=='MESH' and ob.active_material and ob.active_material.name.startswith('opal'):ob.visible_shadow=False
 def add(data,loc):
  o=B.data.objects.new(data.name,data);sc.collection.objects.link(o);o.location=loc;return o
 for x,y,z,powr in json.load(open(d/'lights.json')):
  area=powr in [46,52,26,24,14]
  l=B.data.lights.new('Recess' if area else 'Opal','AREA' if area else 'POINT')
  l.energy=powr*((.48 if powr in [46,52] else 1.22) if area else .95);l.color=(.94,.96,1) if x>7 and y>1.71 else (1,.875,.735) if powr<46 else (1,.935,.844)
  if area:l.size=.73
  else:l.shadow_soft_size=.105
  add(l,(x,y,z))
 views=[("ExitDetail",(0,-.055,1.41),(.08,1.42,1.268),25),("Cylinder",(1.282,.424,.867),(1.87,1.23,.32),35),('PS9',(-4.49,.38,1.48),(-3.74,1.95,1.275),21),('Lift',(8.08,1.92,1.51),(8.135,7.92,1.31),19),('Booths',(6.78,.928,1.45),(2.92,.44,1.12),19),('Iris',(-1.18,1.147,1.45),(-2.12,-.52,1.24),22),('Gate',(.364,.53,1.39),(2.074,.87,1.05),22),('South',(0,-4.82,1.48),(0,-9.5,1.34),19),('Entry',(8.095,5.21,1.52),(8.26,.23,1.29),21),('Steel',(8.84,4.45,1.49),(7.22,5.17,1.22),20),('Gallery',(0,-3.97,1.49),(0,.66,1.38),19)]
 cams=[]
 for name,pos,aim,lens in views:
  cam=add(B.data.cameras.new(name),pos);cam.rotation_euler=(Vector(aim)-Vector(pos)).to_track_quat('-Z','Y').to_euler();cam.data.lens=lens;cam.data.clip_start=.012;cams.append(cam)
 sc.camera=cams[2];B.ops.object.select_all(action='DESELECT')
 sc.render.filepath='//Preview.jpg';B.data.libraries.write(str(d/'Powai.blend'),{sc},compress=True)
 for cam,(label,_,__,___) in zip(cams,views):
  sc.camera=cam;sc.render.filepath=str(d/(label+'.jpg'));B.ops.render.render(write_still=True)
 sc.camera=cams[2];sc.render.filepath='//Preview.jpg';sc.cycles.samples=64;sc.render.resolution_percentage=200
 report=dict(meshes=len([o for o in sc.objects if o.type=='MESH']),images=[i.name for i in B.data.images if i.type=='IMAGE' and not i.packed_file and i not in prior],materials=[m.name for m in B.data.materials if m not in prior])
 B.data.libraries.write(str(d/'Powai.blend'),{sc},compress=True)
 (d/'verified.json').write_text(json.dumps(report))

window=B.context.window
original=window.scene
def datablocks():
 return {ob for collection in [B.data.scenes,B.data.objects,B.data.lights,B.data.cameras,B.data.collections,B.data.meshes,B.data.materials,B.data.worlds,B.data.images] for ob in collection if not isinstance(ob,B.types.Image) or ob.type=='IMAGE'}
old=datablocks()
prior=set(B.data.materials)|set(B.data.images)
try:
 build();(d/'status.txt').write_text('complete')
except Exception:(d/'status.txt').write_text(traceback.format_exc())

finally:
 if window.scene!=original:window.scene=original
 if window.scene==original:B.data.batch_remove(datablocks()-old)
