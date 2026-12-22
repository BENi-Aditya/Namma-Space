import os;os.chdir(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import bpy as B,math,json,os,sys
from mathutils import Vector
from math import radians as rad
assert not B.data.filepath and not B.data.is_dirty and set(B.data.objects.keys()) <= {'Camera','Cube','Light'}, 'Use a fresh General scene'
for old in list(B.data.objects):B.data.objects.remove(old,do_unlink=True)
sc=B.context.scene
sc.world=B.data.worlds.new('Fill');sc.world.color=(.24,.226,.21)
sc.render.engine='CYCLES';sc.cycles.samples=12;sc.cycles.use_denoising=True;sc.cycles.max_bounces=4;sc.cycles.transparent_max_bounces=10
sc.render.resolution_x=640;sc.render.resolution_y=360;sc.render.resolution_percentage=150
sc.render.image_settings.file_format='JPEG';sc.render.image_settings.quality=95
sc.view_settings.view_transform='AgX';sc.view_settings.exposure=.45
def col(g):
 if g not in B.data.collections:sc.collection.children.link(B.data.collections.new(g))
 return B.data.collections[g]
def move(o,g):
 for c in list(o.users_collection):c.objects.unlink(o)
 col(g).objects.link(o)
colors=dict(chalk='f7f4ee',sand='d5aa82',trim='eee9df',black='212126',steel='b5b4b3',red='ce171a',yellow='efc74d',green='258054',blue='43556e',pink='eb9c98',glass='b6d7da',mist='bad7d6',etch='e0e6d9',opal='fff9ef',paper='eee9e1',stone='aaa69e',walnut='534138',honey='d9aa6d',linen='e2d7c2',leaf='42734d',ivory='eee1ca',pattern='a1afb2',aqua='a1e8ec')
def material(m):
 if m in B.data.materials:return B.data.materials[m]
 mat=B.data.materials.new(m);mat.use_nodes=True;tree=mat.node_tree;bs=tree.nodes.get('Principled BSDF');p=bs.inputs
 rgb=tuple((i/255)**2.2 for i in bytes.fromhex(colors.get(m,'ffffff')))+(1,)
 p['Base Color'].default_value=rgb;mat.diffuse_color=rgb
 p['Roughness'].default_value={'steel':.25,'glass':.085,'mist':.45,'black':.31,'Carpet':.96,'Cross':.92}.get(m,.76)
 if m=='steel':p['Metallic'].default_value=.85
 if m in ['opal','aqua']:
  p['Emission Color'].default_value=rgb;p['Emission Strength'].default_value=4 if m=='opal' else .75
 if m in ['glass','mist','etch']:
  p['Alpha'].default_value=dict(glass=.105,mist=.76,etch=.48)[m];mat.surface_render_method='BLENDED'
 if m not in colors:
  n=tree.nodes.new('ShaderNodeTexImage');n.location=(-540,240)
  n.extension='MIRROR';n.image=B.data.images.load(os.path.abspath('04_Textures/'+m+('.png' if m=='Juspay' else '.jpg')))
  tree.links.new(n.outputs[0],p['Base Color'])
  if m=='Juspay':tree.links.new(n.outputs[1],p['Alpha']);mat.surface_render_method='BLENDED'
 if m in ['sand','chalk','Carpet','Cross']:
  n=tree.nodes.new('ShaderNodeTexNoise');n.inputs['Scale'].default_value=280;n.location=(-590,-350)
  b=tree.nodes.new('ShaderNodeBump');b.inputs['Strength'].default_value=.22;b.inputs['Distance'].default_value=.002 if m in ['Carpet','Cross'] else .00035;b.location=(-270,-300)
  tree.links.new(n.outputs['Fac'],b.inputs['Height']);tree.links.new(b.outputs[0],p['Normal'])
 return mat
cache={}
def obj(n,loc,size,a,m,g,r=0,s='box'):
 key=(tuple(size),m,s,r)
 w,d,h=size
 if key in cache:
  o=cache[key].copy();col(g).objects.link(o)
 else:
  if s=='box':
   B.ops.mesh.primitive_cube_add(size=1);o=B.context.object
  elif s=='sphere':
   B.ops.mesh.primitive_uv_sphere_add(segments=24,ring_count=14,radius=.5);o=B.context.object
  else:
   B.ops.mesh.primitive_cylinder_add(vertices=24,radius=.5,depth=1);o=B.context.object
  move(o,g);mesh=o.data
  for v in mesh.vertices:v.co.x*=w;v.co.y*=d;v.co.z*=h
  mesh.update()
  if s=='box':
   uv=mesh.uv_layers.active.data
   for f in mesh.polygons:
    for j in f.loop_indices:
     x,y,z=mesh.vertices[mesh.loops[j].vertex_index].co
     if abs(f.normal.z)>.9:
      u,v=x/w+.5,y/d+.5
      if m in ['Carpet','Cross']:u,v=x/1.26+.5,y/1.16+.5
      if m=='Cross':u,v=v,x/1.6+.5
     elif abs(f.normal.y)>.9:u,v=x/w+.5,z/h+.5
     else:u,v=y/d+.5,z/h+.5
     if m=='Oak':u,v=(x+loc[0])/.94+.5,(z+loc[2])/1.35
     uv[j].uv=(u,v)
   if r:
    mod=o.modifiers.new('Radius','BEVEL');mod.width=min(r,min(size)*.36);mod.segments=3;mod.harden_normals=True
    o.modifiers.new('Normals','WEIGHTED_NORMAL')
  else:
   for f in mesh.polygons:f.use_smooth=s=='sphere' or abs(f.normal.z)<.9
  mesh.materials.append(material(m));cache[key]=o
 o.location=loc;o.rotation_euler=(rad(90) if s=='y' else 0,rad(90) if s=='x' else 0,rad(a));o.name=n
 return o
S=json.load(open('01_Source_Analysis/inventory.json'))
for i in S:
 o=obj(i['name'],i['center'],i['size'],i['yaw'],i['material'],i['group'],i['edge'],i['shape']);o['seconds']=i['seconds']
for x,y,z,e in json.load(open('03_Geometry/lights.json')):
 l=B.data.lights.new('Diffuse','POINT');l.energy=e;l.shadow_soft_size=.22;l.color=(1,.89,.76) if y<0 or x>-.7 else (.84,.95,1)
 o=B.data.objects.new('Spill',l);col('Lights').objects.link(o);o.location=x,y,z
for o in col('Structure').objects:
 if o.name.startswith('Opal'):o.visible_shadow=False
P=json.load(open('02_Floor_Plan/layout.json'))
for n,(x,y,z,t) in P['pins'].items():
 o=B.data.objects.new(n,None);col('Landmarks').objects.link(o);o.location=x,y,z;o.empty_display_size=.09
walls=[[-10.35,1.42,2.08,1.42],[-10.35,0,-.63,0],[.63,0,2.08,0],[-10.35,0,-10.35,1.42],[2.08,0,2.08,1.42],[-.77,-15,.77,-15]]
for s in [-1,1]:
 for x,y,u,v in [(.63,0,.63,-4.14),(.63,-4.14,1.9,-4.14),(1.9,-4.14,1.9,-5.54),(.77,-5.54,1.9,-5.54),(.77,-5.54,.77,-15)]:walls.append([s*x,y,s*u,v])
for x,y in [(1.87,1.23),(.605,-7.14)]:walls.append([x-.135,y-.13,x+.135,y+.13])
for x,y,u,v in walls:obj('Wall boundary',((x+u)/2,(y+v)/2,1.3),(max(abs(x-u),.04),max(abs(y-v),.04),2.6),0,'blue','Collision')
for x,y,u,v in P['areas'].values():obj('Walkable',((x+u)/2,(y+v)/2,-.01),(u-x,v-y,.02),0,'green','Navigation')
P['bounds']=walls;P['restricted']=[];P['scale']=1;json.dump(P,open('08_Navigation_Data/navigation.json','w'),indent=2)
# x,y,z, heading clockwise from +Y, pitch, focal pixels at 640
views=json.load(open('01_Source_Analysis/cameras.json'))
views={int(k):v for k,v in views.items()}
cams={}
for t,(x,y,z,a,p,f) in views.items():
 l=B.data.cameras.new(str(t));l.lens=f*36/640;o=B.data.objects.new('Frame '+str(t),l);o.location=x,y,z;o.rotation_euler=(rad(90+p),0,-rad(a));col('Reference cameras').objects.link(o);cams[t]=o
sc.camera=cams[11]

for g in ['Navigation','Collision','Landmarks','Lights','Reference cameras']:
 col(g).hide_render=g not in ['Lights','Reference cameras']
 col(g).hide_viewport=g not in ['Lights','Reference cameras']
for area in B.context.screen.areas:
 if area.type=='VIEW_3D':
  a=area.spaces.active;a.overlay.show_overlays=False;a.shading.color_type='TEXTURE';a.region_3d.view_perspective='CAMERA'
B.ops.file.pack_all()
B.ops.wm.save_as_mainfile(filepath=os.path.abspath('05_Final_Model/Powai.blend'))
