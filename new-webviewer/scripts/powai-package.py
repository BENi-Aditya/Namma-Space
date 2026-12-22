from pathlib import Path
import json,shutil
here=Path(__file__).resolve().parents[1]
app=here.parent/'apps/viewer'
share=here.parent/'Juspay-AR/Architectural-Reconstruction/V4/Share'
out=app/'models/powai-v4'
out.mkdir(exist_ok=True)
shutil.copyfile(share/'Powai.ply',out/'Powai.ply')
manifest=app/'models.json'
data=json.loads(manifest.read_text())
for m in data['models']:
 if m['id'] in ('powai-lifts','powai-corridors'):
  m['ply']='models/powai-v4/Powai.ply'
manifest.write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n')
js=(app/'viewer-assets/powai.js').read_text().replace('</script','<\\/script')
css=(app/'viewer-assets/powai.css').read_text()
page='<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Terra Space · Import models</title><style>'+css+'</style><div id="root"></div><script>'+js+'</script></html>'
(share/'Terra-Space.html').write_text(page)
