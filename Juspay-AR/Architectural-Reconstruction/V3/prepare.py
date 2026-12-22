from pathlib import Path
p=Path('V3/native.py');s=p.read_text().replace("d.parent/'05_Final_Model/Powai.blend'","d.parent/'V2/Powai.blend'").replace("(.55,.769,.793,1)","(.803,.902,.901,1)").replace('else .84;p','else .92;p').replace('else .31\n','else .266\n').replace("   bs.location=", """   micro=node('TexNoise',-1320,-340);micro.inputs['Scale'].default_value=420
   coords=node('TexCoord',-1600,-330);link(coords.outputs['Object'],micro.inputs[0])
   rough=node('MapRange',-960,-330);rough.inputs[3].default_value=.192;rough.inputs[4].default_value=.344
   link(micro.outputs[0],rough.inputs[0]);link(rough.outputs[0],p['Roughness'])
   bs.location=""").replace("fabric=m in ['linen'","fabric=m in ['canvas','meshcloth','webbing','linen'").replace('else 91','else 146').replace("  if metal:p", """  if m in ['chalk','sand','ivory','canvas','meshcloth','satin','enamel','walnut','honey','linen','larch','silk','taupe','limestone','slate','steel','rubber','black','trim','graphite','metal']:
   tint=node('ValToRGB',-690,-1220);basecol=p['Base Color'].default_value[:]
   for element,factor in zip(tint.color_ramp.elements,(.77 if fabric else .874,1.09)):
    element.color=tuple(c*factor for c in basecol[:3])+(1,)
   link(noise.outputs[0],tint.inputs[0]);link(tint.outputs[0],p['Base Color'])
  if metal:p""")
s=s[:s.index("))+[[-3.86")]+")):"+s[s.index("\n  area=powr"):]
s=s[:s.index(';l.color=')]+";l.color=(.94,.96,1) if x>7 and y>1.71 else (1,.875,.735) if powr<46 else (1,.935,.844)"+s[s.index('\n  if area:l.size'):]
s=s.replace('views=[','views=[("ExitDetail",(0,-.055,1.41),(.08,1.42,1.268),25),("Cylinder",(1.282,.424,.867),(1.87,1.23,.32),35),')
s=s.replace('sc.camera=cams[0]','sc.camera=cams[2]').replace('sc.cycles.samples=13','sc.cycles.samples=14')
s=s.replace("sc.render.resolution_percentage=200;B.ops.wm.save_as_mainfile(filepath=str(d/'Powai.blend'))","sc.render.resolution_percentage=200\n"+""" report=dict(meshes=len([o for o in sc.objects if o.type=='MESH']),images=[i.name for i in B.data.images if i.type=='IMAGE' and not i.packed_file],materials=list(B.data.materials.keys()))
"""+Path('V2/finish.py').read_text().split(' for a in B.context.screen.areas:')[0][-0:0]+ ' for a in B.context.screen.areas:'+Path('V2/finish.py').read_text().split(' for a in B.context.screen.areas:')[1].split('try:finish')[0])
p.write_text(s)
