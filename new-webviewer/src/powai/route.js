import nav from '../../../Juspay-AR/Architectural-Reconstruction/V3/navigation.json'
export const rooms = {
 'powai-lifts':{title:'Lift lobby',file:'Lifts.glb',views:{
  'Lift lobby':[8.11,-1.97,0,-3], 'Lift doors':[8.84,-4.45,66,-8], 'COWRKS':[7.54,-5.01,-90,6], 'Booths':[6.78,-.93,96,-6]}},
 'powai-corridors':{title:'Hall & corridors',file:'Office.glb',views:{
  'Main hall':[0,4.04,0,-2], 'Iris':[-1.18,-1.147,151,-6], 'Juspay':[-4.49,-.38,-25,-7], 'South corridor':[0,4.82,180,-2]}}
}
export function walkZone(id){
 const areas=Object.entries(nav.areas).filter(([k])=>['booths','lifts'].includes(k)===(id==='powai-lifts'))
 const inside=(x,z)=>areas.some(([, [a,b,c,d]])=>x>=a&&x<=c&&-z>=b&&-z<=d)
  &&nav.bounds.every(([a,b,c,d])=>Math.hypot(Math.max(0,Math.min(a,c)-x,x-Math.max(a,c)),Math.max(0,Math.min(b,d)+z,-z-Math.max(b,d)))>.22)
 return {inside,constrainMove([x,y,z],[u,,v]){
  const count=Math.max(1,Math.ceil(Math.hypot(u-x,v-z)/.05)),dx=(u-x)/count,dz=(v-z)/count
  for(let i=0;i<count;i++){
   if(inside(x+dx,z)) x+=dx
   if(inside(x,z+dz)) z+=dz
  }
  return [x,y,z]
 }}
}
