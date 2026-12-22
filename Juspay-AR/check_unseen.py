"""Stress test: 6-second samples outside the pilot windows. No true location labels."""
from landmarks import cv, np, root, out, read, locate, json
maps={z:read(z) for z in ('lift','glass','art','gate')}
windows={'3594':[30],'3597':[348],'3598':[30,155]}
records=[]
for clip,starts in windows.items():
    for f in sorted((root/('IMG_'+clip)).glob('*.jpg')):
        sec=6*(int(f.stem)-.5)
        if any(t-8<=sec<=t+32 for t in starts):continue
        image=cv.imread(str(f),0)
        img=cv.resize(image,(900,506))
        hits={}
        for zone,blocks in maps.items():
            # Approximate, uncalibrated intrinsics for the recall probe only.
            K=np.array([[1130.,0,450],[0,1130.,253],[0,0,1.]])
            result=locate(blocks,img,K)
            if result:hits[zone]=result[2]
        records.append(dict(file=str(f.relative_to(root)),hits=hits))
(out/'unseen.json').write_text(json.dumps(records,indent=2))
print(len(records),[r for r in records if r['hits']][:15],sum(bool(r['hits']) for r in records))
