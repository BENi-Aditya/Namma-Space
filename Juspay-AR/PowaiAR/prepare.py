"""Export local-only reference images and walkable geometry for the Powai pilot."""
from pathlib import Path
import json,cv2 as cv
here=Path(__file__).resolve().parent
root=here.parent/'Architectural-Reconstruction'
out=here/'Resources'
out.mkdir(exist_ok=True)
nav=json.loads((root/'V3/navigation.json').read_text())
items=json.loads((root/'V3/inventory.json').read_text())
refs=[]
for name in ('Boxers','Fans','Plate','Wayfinding','Alarm','FIRELIFTP1','P2','P3'):
    obj,=[i for i in items if i['material']==name]
    w,_,h=obj['size']
    file=next(path/(name+'.jpg') for path in (root/'04_Textures',root/'V3/Lift/maps') if (path/(name+'.jpg')).exists())
    im=cv.imread(str(file))
    k=min(1100/max(w,h),max(im.shape[:2])/max(w,h))
    assert cv.imwrite(str(out/(name+'.jpg')),cv.resize(im,(round(w*k),round(h*k)),interpolation=cv.INTER_AREA))
    refs.append(dict(name=name,center=obj['center'],width=w,height=h,yaw=obj['yaw']))
# Bridge only the glazed threshold. Do not open either entire end wall.
areas=list(nav['areas'].values())+[[2.04,.27,2.20,1.16]]
obstacles=[b for b in nav['bounds'] if b[0]<b[2] and b[1]<b[3]]
dest={'Juspay PS-9':[-3.88,.71],'Lift lobby':[8.13,2.81],'Iris':[-1.25,.71],'Main hall':[0,-4.84],'PS-8':[-9.85,.71],'South corridor':[0,-11],'Glazed gate':[1.55,.71]}
data=dict(areas=areas,obstacles=obstacles,landmarks=refs,destinations=dest,
          nodes=[[8.13,7.3],[8.13,.71],[2.65,.71],[1.55,.71],[0,.71],[0,-4.84],[0,-14.3],[-9.85,.71]])
(out/'Plan.json').write_text(json.dumps(data,indent=2))
# Pilot fixture for a controlled origin. QR data contains no secrets, URLs, or visitor data.
import numpy as np
symbol=cv.QRCodeEncoder_create().encode('Terra Space | Powai | Lift lobby | Pilot calibration A | 2026-12')
symbol=np.pad(symbol,2,constant_values=255)
cv.imwrite(str(out/'Pilot.png'),cv.resize(symbol,None,fx=22,fy=22,interpolation=cv.INTER_NEAREST))
data['landmarks'].append(dict(name='Pilot',center=[9.15,2.81,1.45],width=.18,height=.18,yaw=-90))
(out/'Plan.json').write_text(json.dumps(data,indent=2))
