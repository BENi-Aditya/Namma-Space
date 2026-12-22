# Raised letter profiles based on lift frames 288 and 294. Coordinates in cap heights.
import shapely as sh
from shapely.ops import triangulate
from shapely.geometry.polygon import orient
def stroke(points,width=.127):
 return sh.LineString(points).buffer(width/2,cap_style=2,join_style=2)
def bezier(a,b,c,d):
 t=np.linspace(0,1,28)[:,None]
 return (1-t)**3*a+3*(1-t)**2*t*b+3*(1-t)*t*t*c+t**3*d
def crescent(side):
 a=np.linspace(-pi/2,pi/2,64)
 edge=[(.485+side*.485*cos(t),.5+.512*sin(t)) for t in a]
 inner=[(.485+side*(.485-.167*cos(t))*cos(t),.5+.512*sin(t)) for t in a[::-1]]
 return sh.Polygon(edge+inner).buffer(0)
C=stroke([(.515+.445*cos(t),.5+.45*sin(t)) for t in np.linspace(.76,2*pi-.76,75)])
O=sh.union_all([crescent(-1),crescent(1)])
W=sh.Polygon([(0,1),(.145,1),(.402,.25),(.54,.655),(.415,1),(.563,1),(.82,.25),(1.077,1),(1.20,1),(.846,-.014),(.792,-.014),(.602,.485),(.428,-.014),(.376,-.014)])
R=sh.union_all([stroke([(.064,0),(.064,.94),(.255,.94),*bezier((.255,.94),(.64,.94),(.64,.526),(.255,.526)),(.07,.526)]),stroke([(.238,.535),(.575,.027)])])
K=sh.union_all([stroke([(.064,0),(.064,1)]),stroke([(.09,.435),(.547,.96)]),stroke([(.23,.593),(.603,.039)])])
S_letter=stroke([*bezier((.545,.835),(.394,1.075),(-.057,.919),(.102,.646)),*bezier((.102,.646),(.18,.501),(.535,.49),(.547,.271)),*bezier((.547,.271),(.563,.028),(.211,-.043),(.043,.184))])
faces=[]
for letter,offset in [(C,0),(O,.87),(W,1.87),(R,3.15),(K,3.85),(S_letter,4.55)]:
 for p in sh.get_parts(letter):
  p=orient(p,1)
  def xyz_sign(point,depth):
   x,z=point
   return ((x+offset-2.58)*.319,depth,1.524+z*.346)
  for tri in triangulate(p):
   part=tri.intersection(p)
   for piece in sh.get_parts(part):
    if piece.area<1e-10:continue
    for f in triangulate(piece):
     if not piece.covers(f.representative_point()):continue
     coords=list(orient(f,1).exterior.coords)[:3]
     faces.extend([[xyz_sign(a,-.037) for a in coords],[xyz_sign(a,-.001) for a in coords[::-1]]])
  for ring in [p.exterior,*p.interiors]:
   faces.extend(grid([[xyz_sign(a,y) for a in ring.coords] for y in [-.037,-.001]]))
colors['signage']='f6ebd6'
mesh('Raised COWRKS','signage',faces)
