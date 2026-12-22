from pathlib import Path
import base64,os,shutil,subprocess
here=Path(__file__).resolve().parent
root=here.parents[2]
src=here.parents[1]/'Architectural-Reconstruction/V4'
out=here.parent/'Resources'
es=os.getenv('ESBUILD') or shutil.which('esbuild') or '/tmp/terra-competition-deps/node_modules/@esbuild/darwin-arm64/bin/esbuild'
subprocess.run([es,str(here/'scene.js'),'--bundle','--minify','--alias:three='+str(root/'apps/viewer/lib/three.module.js'),'--outfile='+str(out/'powai.js')],check=True)
for key,file in [('Lifts','Lifts.glb'),('Office','Office.glb'),('fields','fields.bin')]:
 (out/(key+'.js')).write_text('window.'+key+'="'+base64.b64encode((src/file).read_bytes()).decode()+'";')
(out/'preview.html').write_text('''<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src blob: data:; style-src 'unsafe-inline'; connect-src blob: data:; script-src 'self' file:"><style>body{background:#09090b;color:#ddd;margin:0;overflow:hidden}output{position:fixed;top:50%;width:100%;text-align:center;font:14px system-ui}</style><body><output>Loading Powai…</output><script src="Lifts.js"></script><script src="Office.js"></script><script src="fields.js"></script><script src="powai.js"></script>''')
