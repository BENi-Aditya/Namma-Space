from pathlib import Path
import json
root=Path(__file__).resolve().parent/'work/finals'
for i in ['3598','3597','3594']:
    d=root/i
    print(i, len(list(d.glob('*/frame_*.jpg'))),'HDR frames prepared')
    for step in ('features','match','map'):
        p=d/(step+'.log')
        if p.exists():
            print(step,'complete' if p.with_suffix('.ok').exists() else p.read_text(errors='ignore').splitlines()[-1:])
    if (d/'coverage.json').exists():print((d/'coverage.json').read_text())
for d in (root/'sections').glob('*/stats.json'):
    print(d.parent.name,json.loads(d.read_text()))
