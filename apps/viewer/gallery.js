const PUBLIC_VIEW = false;
if(new URLSearchParams(location.search).has('model')) location.replace('viewer.html'+location.search);
let token=null;
async function load(){
 try{if(PUBLIC_VIEW)throw Error('Public library');const r=await fetch('/api/status');if(r.ok){const s=await r.json();token=s.token;document.querySelector('#admin').hidden=false;}}catch{}
 try{let data; if(token){data=await (await fetch('/api/models')).json();}else{data=await(await fetch('models.json', {cache:'no-store'})).json();await Promise.all(data.models.map(async m=>{const key={powai:'ply',gaussian:'splat',pointcloud:'pointcloud',stl:'stl'}[m.defaultAsset]||'pointcloud';try{m.ready=!!m[key]&&(await fetch(m[key],{method:'HEAD'})).ok;}catch{m.ready=false;}}));}
 document.querySelector('#add').hidden=!token;
 const ready=data.models.filter(m=>m.ready);document.querySelector('#count').textContent=`${ready.length} AVAILABLE SPACES`;
 const root=document.querySelector('#models');root.replaceChildren();
 for(const m of ready){const card=document.createElement('article');card.className='card';const art=document.createElement('div');art.className='model-art';art.textContent='◇';drawThumbnail(m,art);const title=document.createElement('h2');title.textContent=m.name;const description=document.createElement('p');description.textContent=m.defaultAsset==='powai'?'Textured architectural walkthrough':m.method==='splatfacto'?'Gaussian splat reconstruction':'Point cloud / reconstructed geometry';const row=document.createElement('div');row.className='row';const link=document.createElement('a');link.className='button primary';link.href='viewer.html?model='+encodeURIComponent(m.id);link.textContent='Explore space ↗';row.append(link);
 if(token){const rename=document.createElement('button');rename.textContent='Rename';rename.onclick=async()=>{const name=prompt('Model name',m.name);if(name===null)return;const r=await fetch('/api/rename',{method:'POST',headers:{'Content-Type':'application/json','X-Namma-Token':token},body:JSON.stringify({id:m.id,name})});const result=await r.json();if(!r.ok){alert(result.error);return;}load();};row.append(rename);}
 if(m.defaultAsset==='gaussian'){const edit=document.createElement('a');edit.className='button';edit.href='viewer.html?edit=1&model='+encodeURIComponent(m.id);edit.textContent='Model Editor';row.append(edit);}
 if(m.method==='architecture' && m.ply && m.splat){
  description.textContent='Approx. '+m.bounds.map(v=>v.toFixed(2)).join(' × ')+' m · width × depth × height';
 }
 card.append(art,title,description,row);root.append(card);}
 await addBuildings(root);
 if(!root.childElementCount){root.className='empty';root.textContent='No exported models are available yet. Complete a training run in the local training studio.';}
 }catch(e){document.querySelector('#message').textContent='Could not load the model library: '+e.message;}}
document.querySelector('#add-file').onchange=async event=>{
 const file=event.target.files[0];event.target.value='';if(!file)return;
 const name=prompt('Model name',file.name.replace(/\.ply$/i,''));if(!name)return;
 const message=document.querySelector('#message');message.textContent=`Adding ${name}…`;
 try{const r=await fetch('/api/add-model?name='+encodeURIComponent(name),{method:'POST',headers:{'X-Namma-Token':token},body:file});
  const result=await r.json();if(!r.ok)throw Error(result.error);await load();message.textContent=`Added ${result.name}.`;}
 catch(e){message.textContent='Could not add the model: '+e.message;}};
load().then(connectBackend);
// A picture taken inside the model, else its plan from above, else the plain symbol.
async function drawThumbnail(m,art){
 const at='buildings/spaces/'+encodeURIComponent(m.id);
 const show=(src,fit)=>new Promise((done,fail)=>{const im=new Image();im.alt='';im.style.cssText=`width:100%;height:100%;display:block;object-fit:${fit}`;im.onload=()=>{art.replaceChildren(im);done();};im.onerror=fail;im.src=src;});
 try{await show(at+'.webp','cover');}catch{try{const r=await fetch(at+'.json');if(r.ok)await show((await r.json()).image,'contain');}catch{}}}
// Buildings published from the Super Editor, first in the grid.
async function addBuildings(root){
 let list=[];try{const r=await fetch('buildings/published/index.json',{cache:'no-store'});if(r.ok)list=(await r.json()).buildings;}catch{}
 const cards=list.map(b=>{const card=document.createElement('article');card.className='card building';const art=document.createElement('div');art.className='model-art';art.textContent='◇';const title=document.createElement('h2');title.textContent=b.name;const about=document.createElement('p');about.textContent=`Building · ${b.floors} floor${b.floors===1?'':'s'}, ${b.spaces} space${b.spaces===1?'':'s'}`;const row=document.createElement('div');row.className='row';const enter=document.createElement('a');enter.className='button primary';enter.href='viewer.html?building='+encodeURIComponent(b.id);enter.textContent='Enter building ↗';row.append(enter);
  if(token){const edit=document.createElement('a');edit.className='button';edit.href='super-editor.html?project='+encodeURIComponent(b.id);edit.textContent='Super Editor';row.append(edit);}
  card.append(art,title,about,row);drawBuilding(b,art);return card;});
 root.prepend(...cards);}
// The picture made of the designed model when it was published, else a plan.
function drawBuilding(b,art){const im=new Image();im.alt='';im.style.cssText='width:100%;height:100%;display:block;object-fit:cover;background:linear-gradient(#6f9fc6,#dfe4e2)';im.onload=()=>art.replaceChildren(im);im.onerror=()=>drawPlan(b.id,art);im.src=`buildings/published/${encodeURIComponent(b.id)}.webp?v=${encodeURIComponent(b.publishedAt||'')}`;}
// The busiest floor from above, placed as in the Super Editor.
async function drawPlan(id,art){try{
 const get=async u=>{const r=await fetch(u);if(!r.ok)throw Error(u);return r.json();};
 const b=await get(`buildings/published/${encodeURIComponent(id)}.json`);const on=f=>b.instances.filter(i=>i.visible&&i.floorId===f.id);
 const placed=on([...b.floors].sort((x,y)=>on(y).length-on(x).length)[0]);const spaces=await Promise.all(placed.map(i=>get(`buildings/spaces/${encodeURIComponent(i.modelId)}.json`)));
 const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');let x0=1e9,y0=1e9,x1=-1e9,y1=-1e9;
 placed.forEach((i,n)=>{const s=spaces[n],a=i.rotation*Math.PI/180,w=s.width*i.scale/2,d=s.depth*i.scale/2,W=Math.abs(w*Math.cos(a))+Math.abs(d*Math.sin(a)),D=Math.abs(w*Math.sin(a))+Math.abs(d*Math.cos(a));x0=Math.min(x0,i.x-W);x1=Math.max(x1,i.x+W);y0=Math.min(y0,i.y-D);y1=Math.max(y1,i.y+D);
  const im=document.createElementNS(ns,'image');for(const[k,v]of Object.entries({href:s.image,x:-s.width/2,y:-s.depth/2,width:s.width,height:s.depth,preserveAspectRatio:'none',transform:`translate(${i.x} ${i.y}) rotate(${i.rotation}) scale(${i.scale})`}))im.setAttribute(k,v);svg.append(im);});
 svg.setAttribute('viewBox',`${x0-2} ${y0-2} ${x1-x0+4} ${y1-y0+4}`);svg.setAttribute('role','img');svg.setAttribute('aria-label','Plan of the building');art.replaceChildren(svg);}catch{}}
// The video backend (backend.json): a button to upload, and the models made from uploads.
async function connectBackend(){
 let url='';try{url=(await(await fetch('backend.json',{cache:'no-store'})).json()).url.replace(/\/$/,'');}catch{}
 if(!/^https:\/\//.test(url)||token)return;
 const add=document.createElement('a');add.className='button primary';add.href=url+'/admin.html';add.textContent='Create from video';
 const holder=document.createElement('p');holder.append(add);document.querySelector('#models').before(holder);
 if(new URL(url).origin===location.origin)return;
 try{const data=await(await fetch(url+'/models.json',{cache:'no-store'})).json();
  for(const m of data.models.filter(m=>m.hosted==='backend')){const card=document.createElement('article');card.className='card';const art=document.createElement('div');art.className='model-art';art.textContent='◇';const title=document.createElement('h2');title.textContent=m.name;const description=document.createElement('p');description.textContent='Made from an uploaded video';const link=document.createElement('a');link.className='button primary';link.href=url+'/viewer.html?model='+encodeURIComponent(m.id);link.textContent='Explore space ↗';card.append(art,title,description,link);document.querySelector('#models').prepend(card);}
 }catch{document.querySelector('#message').textContent='Uploading is offline right now; the spaces below still open.';}
}
