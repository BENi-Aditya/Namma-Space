from pathlib import Path
import base64,json,cv2 as cv,numpy as np
from landmarks import root,out,rows
checks=json.loads((out/'replay.json').read_text())
zones=[]
for zone,title,sub in [('lift','Lift lobby','pilot'),('glass','Glass hallway','corridor'),('art','Art corridor','hallway2'),('gate','Juspay entrance','gate')]:
    path=root/sub/'sparse'/('1' if zone=='gate' else '0')
    info=json.loads((out/(zone+'.json')).read_text())
    raw=np.array([r[1:7] for r in rows(path/'points3D.txt') if len(r)>=14],float)
    xyz=(raw[:,:3]-info['origin'])@np.array(info['basis']).T
    xyz-=np.median(xyz,axis=0);xyz/=np.percentile(np.linalg.norm(xyz,axis=1),93)
    pts=[[round(float(x),4) for x in p]+['#%02x%02x%02x'%tuple(c.astype(int))] for p,c in zip(xyz,raw[:,3:]) if np.linalg.norm(p)<2]
    frames=[]
    for q in checks:
        if q['zone']!=zone:continue
        im=cv.imread(str(root/sub/'images'/q['frame']))
        jpeg=cv.imencode('.jpg',cv.resize(im,(800,450)),[cv.IMWRITE_JPEG_QUALITY,84])[1]
        frames.append(dict(img=base64.b64encode(jpeg).decode(),hit=q['hits'].get(zone),frame=q['frame']))
    zones.append(dict(title=title,pts=pts,frames=frames))
html=Path(__file__).with_name('preview.html').read_text()
(root/'Juspay-Replay.html').write_text(html.replace('/*DATA*/',json.dumps(zones,separators=(',',':'))))
