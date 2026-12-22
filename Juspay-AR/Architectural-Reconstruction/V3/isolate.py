from pathlib import Path
p=Path('V3/native.py');s=p.read_text()
s=s[:s.index(' assert not B.data.is_dirty')]+""" assert B.context.mode=='OBJECT'
 assert B.data.filepath==str(d.parent/'V2/Powai.blend')
 sc=B.data.scenes.new('Powai Frost')
 B.context.window.scene=sc
 assert B.context.scene==sc
"""+s[s.index(' B.ops.import_scene'):]
s=s.replace('if not mat.use_nodes','if mat in prior or not mat.use_nodes').replace('m=mat.name;',"""m=mat.name.split('.')[0];""").replace("ob.active_material.name=='opal'","ob.active_material.name.startswith('opal')").replace('i.type==\'IMAGE\' and not i.packed_file',"i.type=='IMAGE' and not i.packed_file and i not in prior")
s=s.replace(' for cam in cams:', ' for cam,(label,_,__,___) in zip(cams,views):').replace("cam.name.split(\".\")[0]","label")
s=s[:s.index(' for a in B.context.screen.areas:')]+s[s.index(" (d/'verified.json'"):]
s=s.replace("B.ops.wm.save_as_mainfile(filepath=str(d/'Powai.blend'))","B.data.libraries.write(str(d/'Powai.blend'),{sc},compress=True)")
s=s.replace('try:\n build()',"""window=B.context.window
original=window.scene
prior=set(B.data.materials)|set(B.data.images)
try:
 build()""")
s+='\nfinally:\n if window.scene!=original:window.scene=original\n'
s=s.replace("materials=list(B.data.materials.keys())","materials=[m.name for m in B.data.materials if m not in prior]")
(d:=Path('V3/isolated.py')).write_text(s)
