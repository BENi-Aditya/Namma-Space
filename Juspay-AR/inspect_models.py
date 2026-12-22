import struct,cv2 as cv, numpy as np
from pathlib import Path
def registered(d):
 with (d/'images.bin').open('rb') as f:
  read=lambda:struct.unpack('<Q',f.read(8))[0]
  for i in range(read()):
   f.read(64); name=bytearray()
   while (ch:=f.read(1))!=b'\0':
    assert ch;name.extend(ch)
   yield name.decode()
   f.seek(24*read(),1)
if __name__=='__main__':
 rows=[]
 for folder in ['maps/3594','maps/3597','hallway2','gate','corridor']:
  root=Path('work')/folder
  for dd in sorted((root/'sparse').iterdir(),key=lambda p:int(p.name)):
   names=sorted(registered(dd))
   if len(names)<30 and folder!='gate':continue
   print(folder,dd.name,len(names),names[0],names[-1])
   rows.append(np.hstack([cv.resize(cv.imread(str(root/'images'/names[i])),(142,80)) for i in np.linspace(0,len(names)-1,5).astype(int)]))
 cv.imwrite('work/finals/sections.jpg',np.vstack(rows))
