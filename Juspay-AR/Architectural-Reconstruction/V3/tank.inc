 for z,dia,h,m in [(.08,.174,.016,'rubber'),(.41,.165,.012,'ink'),(.022,.19,.022,'steel'),(.06,.179,.011,'chrome'),(.498,.134,.005,'tank')]:rod('Retaining hoop',0,0,z,dia,h,m,group)
 for signum in [-1,1]:
  mesh('Cradle','graphite',tube([(signum*.086,.03,.012),(signum*.087,.03,.169),(signum*.084,.014,.247)],.006,8))
  for u in [-.087,.087]:
   b('Safety chevron',u,.11*signum,.014,.079,.044,.002,'yellow',group,0)
   S[-1]['yaw']=angle+signum*33
 for j in range(12):
  a=2*pi*j/12;rod('Dial tick',.014*cos(a),-.044,.554+.014*sin(a),.0018,.0015,'ink',group,'y')
 rod('Ferrule',-.056,0,.55,.025,.031,'chrome',group,'x')
 mesh('Inspection seal','yellow',tube([(.044,-.018,.563),(.072,-.043,.508),(.08,-.024,.433)],.0017,6,12))
 # Independent cylindrical UVs for the real printed label
 ang=np.linspace(-1.16,1.21,45);h0=.109;h1=.401
 mesh('Cylinder wrap','CylinderLabel',grid([[(.0833*sin(a),-.0833*cos(a),v) for a in ang] for v in [h0,h1]]))
 wrap[S[-1]['shape']]=grid([[(t,1-v,0) for t in np.linspace(0,1,45)] for v in [0,1]]).reshape(-1,3)[:,:2]
 b('Stand',0,0,.006,.29,.28,.012,'rubber',group)
