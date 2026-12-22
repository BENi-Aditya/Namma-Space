"""Serve only Juspay splats and the bundled finals viewer on loopback."""
from pathlib import Path
import shutil,json,math,os
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from urllib.parse import urlparse
from scipy.spatial.transform import Rotation
import numpy as np
base=Path(__file__).resolve().parent
app=base.parent/'finals-checkout-hAVqt3/apps/viewer'
data=base/'work/finals/sections'
public=base/'work/finals/viewer'
public.mkdir(exist_ok=True)
shutil.copy2(app/'viewer.html',public/'viewer.html')
shutil.copytree(app/'viewer-assets',public/'viewer-assets',dirs_exist_ok=True)
labels={'glass':'Glass hallway','gate':'Juspay entrance','lift':'Lift lobby','art':'Art corridor'}
def manifest():
    models=[]
    for d in sorted(data.iterdir()):
        if not (d/'stats.json').exists():continue
        try:
            stats=json.loads((d/'stats.json').read_text())
            poses=json.loads((d/'room.json').read_text())['poses']
        except (ValueError,OSError):continue
        name=d.name
        idx={'glass':12,'gate':9,'lift':1,'art':2}.get(name,1)
        p=poses[min(idx,len(poses)-1)]
        pos=np.array(p['center']);R=np.array(p['rotation']).T
        cam=dict(position=pos.tolist(),target=(pos+.3*R[:,2]).tolist(),quaternion=Rotation.from_matrix(R@np.diag([1,-1,-1])).as_quat().tolist(),fov=math.degrees(2*math.atan(180/p['f'])),near=.01,far=1000,zoom=1)
        path=public/'models'/name;path.mkdir(exist_ok=True,parents=True)
        if not (path/'splat.ply').is_symlink():(path/'splat.ply').symlink_to(d/'splat.ply')
        models.append(dict(id=name,name='Juspay · '+labels.get(name,name)+' · '+str(stats['steps'])+' steps',method='splatfacto',defaultAsset='gaussian',splat='models/'+name+'/splat.ply',cameraUp=[0,0,1],viewState=dict(camera=cam),units='uncalibrated reconstruction units'))
    return models
class Handler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control','no-store')
        super().end_headers()
    def do_GET(self):
        path=urlparse(self.path).path
        if path in ['/','/models.json']:
            models=manifest()
            if path=='/models.json':
                buf=json.dumps(dict(models=models)).encode()
                mime='application/json'
            else:
                buf=('<!doctype html><meta charset=utf-8><title>Juspay · Local 3D</title><style>body{background:#121619;color:#f4f6fa;font:18px system-ui;max-width:740px;margin:8% auto;padding:1em}a{display:block;padding:1em 0;color:#8ae4c5;border-top:1px solid #455}</style><h1>Juspay · Powai</h1><p>Local Gaussian reconstructions. Each link opens a separate section in the Terra viewer. Reload this page for new checkpoints.</p>'+''.join('<a href="/viewer.html?model='+m['id']+'">'+m['name']+'</a>' for m in models)).encode()
                mime='text/html; charset=utf-8'
            self.send_response(200);self.send_header('Content-Type',mime);self.send_header('Content-Length',str(len(buf)));self.end_headers();self.wfile.write(buf)
        else:super().do_GET()
os.chdir(public)
manifest()
ThreadingHTTPServer(('127.0.0.1',8796),Handler).serve_forever()
