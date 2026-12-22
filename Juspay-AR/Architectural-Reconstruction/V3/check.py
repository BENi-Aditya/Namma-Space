from pathlib import Path
import json,struct,numpy as np
for p in Path('V3').glob('*.glb'):
 data=p.read_bytes();magic,version,size,n=struct.unpack_from('<4sIII',data)
 assert magic==b'glTF' and size==len(data) and version==2
 g=json.loads(data[20:20+n]);assert all('bufferView' in i for i in g['images'])
 for a in g['accessors']:
  b=g['bufferViews'][a['bufferView']];v=np.frombuffer(data,'<f4',b['byteLength']//4,28+n+b['byteOffset'])
  assert np.isfinite(v).all()
 assert all('KHR_materials_transmission' in m['extensions'] for m in g['materials'] if m['name'] in ['glass','mist'])
 print(p.name,len([o for o in g['nodes'] if 'mesh'in o]),len(g['images']))
