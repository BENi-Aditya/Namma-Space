from pathlib import Path
from base64 import b64encode
import json
v=Path('../V3')
s=(v/'app_loader.js').read_text().replace('path,world,cam,renderer','path,world,cam,renderer,pack').replace('const response=await fetch(path)','const response=path instanceof Blob?new Response(path):await fetch(path)')
html=(v/'Powai.html').read_text()
geom=html[html.index('let materials=gltf'):html.index('for(let [x,y,u,v] of nav.bounds')].replace('world.add(o)','root.add(o)')
fields=(v/'field.js').read_text().replace("Uint8Array.from(atob('__FIELD__'),c=>c.charCodeAt(0))","pack.fields.subarray(0,4194304)").replace("Uint8Array.from(atob('__BOUNCE__'),c=>c.charCodeAt(0))","pack.fields.subarray(4194304,5242880)")
for key,val in [('FIELDS',fields),('LIGHTS','pack.settings.lights'),('GEOMETRY',geom),('FURNITURE',(v/'furniture.js').read_text()),('REFLECTIONS',(v/'mirrors.js').read_text())]:
 s=s.replace('__'+key+'__',val)
Path('load.js').write_text(s)
