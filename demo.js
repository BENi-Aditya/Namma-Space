'use strict';
const el=id=>document.getElementById(id),out=document.querySelector('output');
const points={'Lift lobby':[8.13,6.6],'Main hall':[0,-4.84],'South corridor':[0,-11],'Glazed gate':[1.55,.71],'Iris':[-1.25,.71],'Juspay PS-9':[-3.88,.71],'PS-8':[-9.85,.71]};
const floor=[[7.16,1.71,9.16,8.31],[2.16,.22,9.16,1.71],[-10.35,0,2.16,1.42],[-.63,-4.14,.63,0],[-1.9,-5.54,1.9,-4.14],[-.77,-15,.77,-5.54]];
el('floor').innerHTML=floor.map(([x,y,u,v])=>'<rect fill="#52565e" x="'+x+'" y="'+(-v)+'" width="'+(u-x)+'" height="'+(v-y)+'"/>').join('');
const from=el('from'),to=el('to'),play=el('start'),slider=el('progress'),motion=el('motion');
for(const menu of [from,to])for(const name of Object.keys(points))menu.add(new Option(name,name));
to.value='Juspay PS-9';
let parts,total,d=0,playing=false,ready=false,last=0,yaw=0,tilt=0,sensor=false,base=null,timer,drag;
function route(a,b){
 const via=p=>p[1]<0?[0,.71]:p[1]>2?[8.13,.71]:null;
 const mid=a[1]<0&&b[1]<0?[]:[via(a),via(b)].filter(Boolean);
 const path=[a,...mid,b],legs=[];let distance=0;
 for(let i=1;i<path.length;i++){
  const [x,y]=path[i-1],dx=path[i][0]-x,dy=path[i][1]-y,n=Math.hypot(dx,dy);
  if(n<.001)continue;
  legs.push({x,y,ux:dx/n,uy:dy/n,begin:distance,end:distance+n,angle:Math.atan2(dx,dy)});
  distance+=n;
 }
 return {legs,distance};
}
function stopMotion(){sensor=false;base=null;clearTimeout(timer);removeEventListener('deviceorientation',orient);motion.textContent='Motion off';el('hint').textContent='Virtual walkthrough · Drag to look around'}
function centre(){yaw=tilt=0;base=null}
function reset(){
 if(window.cameraActive)window.clearTracking();
 playing=false;d=0;centre();
 if(from.value===to.value)to.value=from.value==='Juspay PS-9'?'Lift lobby':'Juspay PS-9';
 for(const opt of to.options)opt.disabled=opt.value===from.value;
 const goal=points[to.value],r=route(points[from.value],goal);parts=r.legs;total=r.distance;
 el('goal').setAttribute('cx',goal[0]);el('goal').setAttribute('cy',-goal[1]);draw();
}
function draw(){
 const i=parts.findIndex(p=>p.end>d),k=i<0?parts.length-1:i,p=parts[k],next=parts[k+1],prev=parts[k-1];
 const x=p.x+(d-p.begin)*p.ux,y=p.y+(d-p.begin)*p.uy,rem=p.end-d;
 const turn=(a,b)=>Math.atan2(Math.sin(b.angle-a.angle),Math.cos(b.angle-a.angle));
 let angle=p.angle;
 if(next&&rem<.75)angle+=turn(p,next)*(.75-rem)/1.5;
 if(prev&&d-p.begin<.75)angle-=turn(prev,p)*(.75-d+p.begin)/1.5;
 angle+=yaw;
 const arrows=[];
 for(let s=p.begin+1.25*Math.max(1,Math.ceil((d-p.begin+.48)/1.25));s<p.end+1.25&&arrows.length<2;s+=1.25){
  const z=Math.min(s,p.end),a=z===p.end&&next?next:p;
  if(z-d>.45)arrows.push([p.x+(z-p.begin)*p.ux,p.y+(z-p.begin)*p.uy,a.ux,a.uy]);
  if(z>=p.end)break;
 }
 const arrived=d>=total;
 el('prompt').textContent=arrived?'At '+to.value:next&&rem<1.5?(turn(p,next)>0?'Turn right':'Turn left'):'Continue ahead';
 el('distance').textContent='≈ '+(total-d).toFixed(1)+' m';
 el('here').setAttribute('transform','translate('+x+' '+(-y)+') rotate('+angle*180/Math.PI+')');
 const goal=points[to.value];
 el('line').setAttribute('d','M'+x+' '+(-y)+parts.slice(k+1).map(n=>' L'+n.x+' '+(-n.y)).join('')+' L'+goal[0]+' '+(-goal[1]));
 slider.value=d/total*1000;
 if(window.cameraActive) window.cameraLabel(arrived); else play.textContent=playing?'Pause':arrived?'Replay':d?'Resume':'Start route';
 if(ready)window.showPose([x,y,Math.sin(angle),Math.cos(angle),Math.max(-1.2,Math.min(.7,-.42+tilt)),1.51,arrows]);
}
function tick(t){
 if(!playing)return;
 d=Math.min(total,d+Math.min(.1,(t-last)/1000)*1.05);last=t;
 if(d>=total)playing=false;
 draw();if(playing)requestAnimationFrame(tick);
}
function pause(){playing=false;draw()}
play.onclick=()=>{if(window.cameraActive)return window.toggleTracking();if(playing)return pause();if(d>=total)d=0;centre();playing=true;last=performance.now();tick(last)};
from.onchange=to.onchange=el('reset').onclick=reset;
slider.oninput=()=>{d=total*(slider.value/1000);centre();pause()};
el('map').onclick=()=>el('map').classList.toggle('big');
el('info').onclick=()=>{pause();el('about').showModal()};
el('close').onclick=()=>el('about').close();
document.onvisibilitychange=()=>{if(document.hidden){pause();stopMotion()}};
function orient(e){
 if(!sensor||e.alpha==null||e.beta==null)return;
 clearTimeout(timer);
 if(!base)base=[e.alpha,e.beta];
 yaw=(base[0]-e.alpha)*Math.PI/180;tilt=(e.beta-base[1])*Math.PI/180;draw()
}
motion.onclick=async()=>{
 if(sensor){stopMotion();centre();draw();return}
 try{
  const api=window.DeviceOrientationEvent;
  if(!api||api.requestPermission&&await api.requestPermission()!=='granted')throw Error();
  sensor=true;centre();motion.textContent='Motion on';addEventListener('deviceorientation',orient);
  el('hint').textContent='Turn your phone to look around · Stay seated';
  timer=setTimeout(()=>{stopMotion();el('hint').textContent='No motion data · Drag to look around'},3000)
 }catch{el('hint').textContent='Motion unavailable · Drag to look around'}
};
reset();
async function boot(){
 const load=src=>new Promise((resolve,reject)=>{const s=document.createElement('script');s.onload=resolve;s.onerror=reject;s.src=src;document.body.append(s)});
 let count=0;
 await Promise.all(['Office.js','Lifts.js','fields.js'].map(async src=>{await load(src);out.textContent='Opening Powai · '+(++count)+' / 3'}));
 out.textContent='Rendering the lobby…';
 await load('powai.js');
 for(let i=0;i<600&&!window.showPose&&!out.textContent.includes('unavailable');i++)await new Promise(r=>setTimeout(r,100));
 if(!window.showPose)throw Error();
 const c=document.querySelector('body > canvas');
 c.onpointerdown=e=>{if(window.cameraActive)return;stopMotion();drag=[e.clientX,e.clientY,yaw,tilt];c.setPointerCapture(e.pointerId);pause()};
 c.onpointermove=e=>{if(drag){yaw=drag[2]-(e.clientX-drag[0])*.006;tilt=drag[3]+(e.clientY-drag[1])*.005;draw()}};
 c.onlostpointercapture=()=>drag=null;
 ready=true;motion.disabled=slider.disabled=play.disabled=false;if(window.cameraActive)slider.disabled=true;draw()
}
boot().catch(()=>{out.hidden=false;out.innerHTML='Could not load 3D. Open in Safari or Chrome with WebGL enabled. <a href="./">Retry</a>'});
