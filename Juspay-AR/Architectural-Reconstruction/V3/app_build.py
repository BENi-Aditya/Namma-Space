from pathlib import Path
import json,shutil,base64,re
d=Path(__file__).resolve().parent
app=d.parents[2]/'apps/viewer'
dst=app/'models/powai-v3'
dst.mkdir(exist_ok=True)
html=(d/'Powai.html').read_text()
loader=(d/'app_loader.js').read_text()
geom=html[html.index('let materials=gltf'):html.index('for(let [x,y,u,v] of nav.bounds')].replace('world.add(o)','root.add(o)')
fields=html[html.index('// Offline light visibility'):html.index('function look(){cam.rotation')]
for tag,src in [('LIGHTS',(d/'lights.json').read_text()),('GEOMETRY',geom),('FURNITURE',(d/'furniture.js').read_text()),('REFLECTIONS',(d/'mirrors.js').read_text()),('FIELDS',fields)]:
 loader=loader.replace('__'+tag+'__',src)
(dst/'load.js').write_text(loader)
entries=[]
for ident,name,file,eye,target in [
 ('powai-lifts','Powai · Lift lobby','Lifts.glb',[8.11,1.51,-1.97],[8.15,1.38,-5.15]),
 ('powai-corridors','Powai · Hall & corridors','Office.glb',[0,1.49,4.04],[0,1.38,-.67])]:
 shutil.copyfile(d/file,dst/file)
 entries.append(dict(id=ident,name=name,method='Architecture',defaultAsset='powai',glb='models/powai-v3/'+file,eye=eye,target=target,cameraUp=[0,1,0],movementSpeedScale=.6))
manifest=app/'models.json'
data=json.loads(manifest.read_text())
data['models']=[m for m in data['models'] if m['id'] not in {e['id'] for e in entries}]+entries
manifest.write_text(json.dumps(data,indent=2,ensure_ascii=False)+'\n')
# Standalone copies of the actual app, including its controls, modules and both GLBs.
def uri(f,typ='text/javascript'):
 return 'data:'+typ+';base64,'+base64.b64encode(f.read_bytes()).decode()
page=(app/'viewer.html').read_text()
imports={'three':uri(app/'lib/three.module.js'),'@mkkellogg/gaussian-splats-3d':uri(app/'lib/gaussian-splats-3d.module.js'),'powai-loader':uri(dst/'load.js')}
for name in re.findall(r"from '(three/addons/[^']+)'",page):
 imports[name]=uri(app/name.replace('three/addons/','lib/three-addons/'))
page=re.sub(r'<script type="importmap">.*?</script>','<script type="importmap">'+json.dumps(dict(imports=imports))+'</script>',page,flags=re.S)
page=page.replace("import('./models/powai-v3/load.js')","import('powai-loader')").replace('const PUBLIC_VIEW = false','const PUBLIC_VIEW = true')
start=page.index("const res = await fetch('models.json'")
end=page.index("dropdown.innerHTML = ''",start)
assets={m['glb']:uri(app/m['glb'],'model/gltf-binary') for m in entries}
page=page[:start]+"""if (true) {
                    const data={models:"""+json.dumps(entries)+""",latest:location.hash.slice(1)||'powai-lifts'};
                    if (true) {
                        availableModels=data.models;
                        for (const model of availableModels) model.available=true;
                        """+page[end:]
page=page.replace('await loadPowai(path, scene','await loadPowai(offlineModels[path], scene')
page=page.replace('let architecture = null;','const offlineModels='+json.dumps(assets)+';let architecture = null;')
(d/'Namma-Space.html').write_text(page)
page=page.replace('<a href="./" class="models-link">← Models</a>', '')
(d/'Namma-Space.html').write_text(page)
