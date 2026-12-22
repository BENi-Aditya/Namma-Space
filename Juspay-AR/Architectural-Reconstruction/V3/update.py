from pathlib import Path
d=Path('V3')
for f in ['model.py','run.sh','viewer.py','check.py','shade.py']:
 p=d/f;p.write_text(p.read_text().replace('V2','V3'))
p=d/'model.py';s=p.read_text().replace("else root/'Lift/frames'","else Path('V2/Lift/frames')").replace('custom={}','wrap={};custom={}')
s=s[:s.index(' for z,h,w,m in [(.31')]+(d/'tank.inc').read_text()+s[s.index('fire(1.87'):];s=s.replace('office=len(S)',(d/'details.inc').read_text()+'\noffice=len(S)').replace('for o in S[office:]',"""for o in S:
 if o['material']=='glass':o['material']='mist'
 if o['name']=='Sandblast stripe':o['material']='etch'
 if o['name']=='Sandstone dado':o['material']='limestone'
colors.update(limestone='dfc796',mist='e6eeec')
lights.extend([[-3.86,2.33,2.12,34],[8.13,.31,2.45,24],[1.67,.69,2.42,14]])
for o in S[office:]""").replace("else .38\n   a['extensions']","else .305\n   a['extensions']").replace("else .81)","else .91)").replace("if m=='tube':","if m=='Marble':p['baseColorFactor']=[.75,1,1,1]\n  if m=='led':a['emissiveFactor']=[1,.018,.01]\n  if m=='tube':").replace("exec(ex)","""ex=ex.replace("   cache[key]=", "   if s in wrap:uv=wrap[s]\\n   cache[key]=")
exec(ex)""")
p.write_text(s)
