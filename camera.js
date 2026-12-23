(()=>{
const video=document.querySelector('video'), box=el('cameraBox'), overlay=el('overlay'), pen=overlay.getContext('2d');
const scratch=document.createElement('canvas'),ctx=scratch.getContext('2d',{willReadFrequently:true});
const hint=el('hint'),camera=el('camera'),tour=el('tour'),lock=el('lock');
const instructions='Open <a href="marker.html" target="_blank">the marker</a> on a laptop. Aim at the full square.';
let stream,held=false,pending=false,cancel=0,interval,baseline,origin,samples=[],lost=0;
window.cameraActive=false;
window.clearTracking=()=>{baseline=0;samples=[];lost=0;origin=d};
window.cameraLabel=done=>{play.textContent=pending?'Opening…':!stream?'Enable camera':done?'Restart':held?'Resume':'Hold'};
function stop(){
 ++cancel;clearTimeout(interval);
 if(stream)stream.getTracks().forEach(track=>track.stop());
 stream=null;video.srcObject=null;box.hidden=true;held=pending=false;clearTracking();
}
function mode(on){
 pause();stopMotion();stop();centre();window.cameraActive=on;
 camera.classList.toggle('selected',on);tour.classList.toggle('selected',!on);
 slider.disabled=on||!ready;motion.hidden=on;
 hint.innerHTML=on?instructions:'Virtual walkthrough · Drag to look around';
 el('map').classList.remove('big');draw()
}
camera.onclick=()=>{if(!window.cameraActive)mode(true)};
tour.onclick=()=>mode(false);
function mark(q){
 const {topLeftCorner:a,topRightCorner:b,bottomRightCorner:c,bottomLeftCorner:f}=q.location;
 const edge=(u,v)=>Math.hypot(u.x-v.x,u.y-v.y);
 const sides=[edge(a,b),edge(b,c),edge(c,f),edge(f,a)];
 if(Math.min(...sides)<54||Math.max(...sides)>Math.min(...sides)*1.65)return false;
 pen.lineWidth=5;pen.strokeStyle='#ffa449';pen.beginPath();pen.moveTo(a.x,a.y);
 for(const u of [b,c,f,a])pen.lineTo(u.x,u.y);
 pen.stroke();
 if(held){lock.textContent='Held';return true}
 samples.push(sides.reduce((u,v)=>u+v)/4);if(samples.length>5)samples.shift();
 if(samples.length<3){lock.textContent='Hold steady';return true}
 const size=[...samples].sort((a,b)=>a-b)[Math.floor(samples.length/2)];
 if(!baseline){baseline=size;origin=d}
 const target=Math.max(0,Math.min(total,origin+5*Math.log(size/baseline)));
 if(Math.abs(target-d)>.05||target===total||target===0)d=target;
 lock.textContent='Tracking';hint.textContent=d>=total?'Route complete · Tap Restart to repeat':'Closer to advance · Hold to move your phone back';
 draw();return true;
}
function scan(){
 if(!stream)return;
 if(video.readyState>=2&&video.videoWidth){
 const factor=Math.min(1,560/Math.max(video.videoWidth,video.videoHeight));
 const w=Math.round(video.videoWidth*factor),h=Math.round(video.videoHeight*factor);
 if(scratch.width!==w||scratch.height!==h){overlay.width=scratch.width=w;overlay.height=scratch.height=h}
 ctx.drawImage(video,0,0,w,h);pen.clearRect(0,0,w,h);
 const q=jsQR(ctx.getImageData(0,0,w,h).data,w,h,{inversionAttempts:'dontInvert'});
 if(q&&q.data==='Terra Space | Powai | Lift lobby | Pilot calibration A | 2026-12'&&mark(q)){lost=0}
 else if(++lost>=3){clearTracking();lock.textContent='Find marker';hint.innerHTML=instructions}
 }
 interval=setTimeout(scan,80)
}
window.toggleTracking=async()=>{
 if(pending)return;
 if(stream){if(d>=total){reset();held=false}else held=!held;clearTracking();hint.textContent=held?'Move your phone back, then tap Resume':'Aim at the marker';draw();return}
 const id=++cancel;pending=true;draw();
 try{
 const loader=window.jsQR?Promise.resolve():new Promise((resolve,reject)=>{const s=document.createElement('script');s.src='jsQR.js';s.onload=resolve;s.onerror=reject;document.head.append(s)});
 const src=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:960}},audio:false});
 if(id!==cancel){src.getTracks().forEach(t=>t.stop());return}
 stream=src;video.srcObject=stream;video.muted=true;box.hidden=false;
 await Promise.all([video.play(),loader]);if(id!==cancel)return;
 pending=false;clearTracking();draw();scan()
 }catch(e){if(id!==cancel)return;stop();hint.textContent='Allow camera access in Safari or Chrome, then retry.';draw()}
};
document.addEventListener('visibilitychange',()=>{if(document.hidden&&window.cameraActive)mode(false)});
window.addEventListener('pagehide',stop);
})();
