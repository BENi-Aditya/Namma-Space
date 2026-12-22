# Rectified faces are mapped on the physical front only.
for m,t,quad,w,h in [
 ('KeySwitch',402,[(44,222),(69,221),(70,263),(45,263)],128,192),
 ('BreakGlass',402,[(77,225),(113,225),(113,260),(78,261)],180,180),
 ('Reader',393,[(584,169),(598,169),(598,196),(584,196)],80,152),
 ('Release',393,[(607,174),(632,174),(631,197),(607,197)],124,120),
 ('Chime',399,[(462,92),(536,91),(535,128),(463,131)],320,166),
 ('Instructions',402,[(401,57),(473,54),(475,169),(406,170)],306,445)]:
 crop(m,t,quad,w,h,True)
im=cv.imread(str(root/'Office/frames/283.2_2816.jpg'))
# Inverse projection of the cylindrical wrap from four pairs of corner marks
rows=np.float32([[324,194,278,247],[343,225,287,279],[362,236,306,289],[388,242,329,293],[400,242,351,286]])
coord=CubicSpline(np.linspace(0,1,len(rows)),rows)(np.linspace(0,1,440))
t=np.linspace(0,1,364)[:,None,None];uv=4.4*((1-t)*coord[:,:2]+t*coord[:,2:])
cv.imwrite(str(maps/'CylinderLabel.jpg'),cv.remap(im,np.float32(uv),None,cv.INTER_CUBIC))
colors.update(graphite='292c2d',meshcloth='45474a',lcd='152128',enamel='e0dfd9',satin='828784',canvas='dbcab7',led='e80b13',webbing='252525')
frame(0,0,0,[393,402])
for x,face,w,h,mat in [(-.653,'KeySwitch',.063,.106,'satin'),(-.559,'BreakGlass',.087,.087,'tank'),(.68,'Reader',.051,.102,'graphite'),(.785,'Release',.089,.087,'green')]:
 y=1.388 if x<0 else 1.42
 b('Mount recess',x,y-.004,1.123,w+.01,.009,h+.01,'enamel','Doors',.002)
 b('Bevel housing',x,y-.024,1.123,w,.036,h,mat,'Doors',.006)
 b(face,x,y-.0423,1.123,w-.004,.001,h-.004,face,'Doors',0)
 if face=='KeySwitch':
  rod('Switch bezel',x,y-.046,1.122,.023,.007,'chrome','Doors','y')
  b('Key slot',x,y-.05,1.122,.012,.001,.003,'rubber','Doors')
 if face=='Reader':b('Status strip',x,y-.0435,1.169,.022,.001,.003,'led','Doors')
 if face=='BreakGlass':b('Reset lip',x,y-.044,1.087,.061,.005,.005,'rubber','Doors')
b('Alarm grille',.34,1.358,2.245,.179,.002,.084,'Chime','Doors')
b('Maglock',.338,1.369,2.069,.224,.032,.041,'satin','Doors',.004)
b('Lock indicator',.261,1.352,2.058,.013,.002,.005,'green','Doors')
for x in [-.318,.478]:
 rod('Pivot washer',x,1.341,1.139,.024,.013,'satin','Doors','y')
 b('Slot',x,1.333,1.139,.003,.002,.013,'rubber','Doors')
for o in S.copy():
 if o['name'] in ['Rule','Access control','Socket']:S.remove(o)
 elif o['name']=='Schedule':o['material']='Instructions'
 elif o['name'].endswith('stretcher'):o['material']='canvas'
 elif o['name']=='Outlet plate':
  frame(*o['center'][:2],o['yaw'],o['seconds'])
  b('Outlet surround',0,-.006,0.27,.069,.005,.063,'enamel','Structure',.002)
  for x,z,d0 in [(0,.282,.009),(-.012,.263,.006),(.012,.263,.006)]:
   rod('Socket rim',x,-.009,z,d0+.003,.002,'satin','Structure','y')
   rod('Socket core',x,-.0103,z,d0,.001,'rubber','Structure','y')
 elif o['name']=='Work surface':
  x,y,z=o['center'];frame(x,y,0,[350,354])
  b('Desk edge',0,0,.723,o['size'][0]-.008,.585,.009,'wood',group)
  o['material']='Veneer'
  b('Monitor surround',0,.116,1.094,.47,.01,.276,'graphite',group,.004)
  b('Display',0,.109,1.099,.456,.005,.25,'lcd',group,.002)
  b('Footplate',0,.135,.773,.225,.16,.014,'satin',group,.006)
  b('Cable slot',.351,.222,.766,.078,.036,.004,'graphite',group)
  mesh('Braided lead','rubber',tube([(.1,.173,1.02),(.19,.23,.837),(.351,.222,.763)],.004,6,14))
  b('Keyboard',-.054,-.114,.772,.357,.129,.015,'graphite',group,.005)
  for i in range(5):b('Keys',-.054,-.162+.024*i,.782,.343,.021,.008,'meshcloth',group,.002)
  b('Mouse',.226,-.14,.781,.062,.11,.042,'graphite',group,0,'sphere')
  for i in [-1,1]:
   mesh('Armrest','graphite',tube([(i*.183,-.5,.453),(i*.257,-.49,.516),(i*.253,-.465,.652)],.016,8,11))
   b('Arm pad',i*.251,-.483,.662,.058,.227,.029,'rubber',group,.012)
  def curve(t,z0):return (t*.222,-.737+.054*t*t+.027*cos(6*z0),z0-.044*t*t)
  for z0 in [.539,.603,.977]:mesh('Lumbar support','graphite',tube([curve(t,z0) for t in np.linspace(-1,1,17)],.018))
  for i in [-1,1]:mesh('Upright','graphite',tube([curve(i,h) for h in np.linspace(.49,.977,12)],.017))
  mesh('Chair fabric','meshcloth',grid([[curve(t,z0) for t in np.linspace(-1,1,19)] for z0 in np.linspace(.539,.977,12)]))
  b('Drawer body',.39,.057,.292,.301,.427,.558,'graphite',group,.009)
  for i in range(3):
   b('Drawer front',.39,-.163,.119+.179*i,.292,.018,.171,'meshcloth',group,.004)
   b('Pull rail',.39,-.18,.168+.179*i,.171,.022,.011,'satin',group)
 elif o['name']=='Mesh back':S.remove(o)
 elif o['name']=='Task seat':o['material']='meshcloth'
