const $=s=>document.querySelector(s);
let token,selected,offset=0,busy=false,polling=false;
const REMOTE=[['uploaded','Uploaded'],['transferring','Sending to GPU server'],['queued','Queued'],['frames','Processing frames'],['cameras','Estimating cameras'],['waiting_gpu','Waiting for GPU'],['training','Training Gaussian splats'],['exporting','Exporting'],['validating','Validating output'],['downloading','Downloading result'],['registering','Adding to library'],['completed','Completed']];
const LOCAL=[['queued','Queued'],['processing','Processing'],['training','Training'],['exporting','Exporting'],['completed','Completed']];
const stepsOf=job=>job.remote?REMOTE:LOCAL;
const stageName=job=>{if(job.state==='completed')return'Completed';if(job.state==='cancelled')return'Cancelled';if(job.state==='failed')return'Failed';if(job.state==='interrupted')return'Interrupted';return(stepsOf(job).find(s=>s[0]===job.stage)||[0,job.stage])[1];};

function message(text){$('#uploadStatus').textContent=text;}
function select(id){if(selected!==id){selected=id;offset=0;$('#log').textContent='';}poll();}
async function post(path,data){const r=await fetch(path,{method:'POST',headers:{'X-Namma-Token':token,'Content-Type':'application/json'},body:JSON.stringify(data)});const body=await r.json();if(!r.ok)throw Error(body.error);return body;}

$('#upload').onclick=()=>{const file=$('#video').files[0];if(!file){message('Choose a video first.');return;}upload(file);};
const drop=$('#drop');drop.ondragover=e=>{e.preventDefault();drop.classList.add('over');};drop.ondragleave=()=>drop.classList.remove('over');
drop.ondrop=e=>{e.preventDefault();drop.classList.remove('over');const file=e.dataTransfer.files[0];if(file){const list=new DataTransfer();list.items.add(file);$('#video').files=list.files;message(`${file.name} selected. Name it, then press Upload.`);}};

const PIECE=40*1024*1024;
// one piece, with real progress
function send(url,body,progress){return new Promise((resolve,reject)=>{const xhr=new XMLHttpRequest();xhr.open('POST',url);xhr.setRequestHeader('X-Namma-Token',token);if(progress)xhr.upload.onprogress=e=>progress(e.loaded);
 xhr.onload=()=>{let data=null;try{data=JSON.parse(xhr.responseText);}catch{}if(xhr.status===200||xhr.status===201)resolve(data);else reject(Object.assign(Error(data?.error||`The server answered ${xhr.status}.`),{refused:true}));};
 xhr.onerror=()=>reject(Error('The connection dropped.'));xhr.send(body);});}

async function upload(file){
 if(busy||!token)return;
 if(!/\.(mp4|mov|mkv|avi|webm|m4v)$/i.test(file.name)){message('That is not a supported video. Use MP4 or MOV.');return;}
 if(file.size>3*1024**3){message('The video is larger than 3 GB. Record a shorter one or export it at 1080p.');return;}
 busy=true;$('#upload').disabled=true;$('#uploadProgress').classList.remove('hidden');$('#uploadProgress').value=0;message('Uploading…');
 const id=[...crypto.getRandomValues(new Uint8Array(16))].map(b=>b.toString(16).padStart(2,'0')).join('');
 const shown=sent=>{const p=100*sent/file.size;$('#uploadProgress').value=p;message(`Uploading ${Math.floor(p)}% of ${(file.size/1048576).toFixed(0)} MB`);};
 try{
  let have=0,failures=0;
  while(have<file.size){
   try{const out=await send(`/api/upload-chunk?id=${id}&offset=${have}`,file.slice(have,have+PIECE),loaded=>shown(Math.min(file.size,have+loaded)));have=out.have;failures=0;}
   catch(e){if(e.refused||++failures>6)throw e;message('Connection dropped; continuing…');await new Promise(r=>setTimeout(r,2000*failures));}
  }
  message('Checking the video…');
  const query=new URLSearchParams({filename:file.name,name:$('#name').value||file.name.replace(/\.[^.]+$/,''),preset:$('#preset').value,part:id});
  const data=await send('/api/upload?'+query,null);
  message(data.duplicate?'This video is already being reconstructed; showing that run.':`Uploaded. Job ID ${data.id}`);select(data.id);
 }catch(e){message(e.message);}
 finally{finish();}
}
function finish(){busy=false;$('#upload').disabled=false;$('#uploadProgress').classList.add('hidden');}
addEventListener('beforeunload',e=>{if(busy)e.preventDefault();});

function link(text,url){const a=document.createElement('a');a.className='button';a.textContent=text;a.href=url;return a;}

function show(job){
 $('#runTitle').textContent=job.name;
 const running=job.state==='processing'||job.state==='queued';
 const failed=['failed','cancelled','interrupted'].includes(job.state);
 $('#runError').textContent=job.error||'';
 $('#cancel').classList.toggle('hidden',!running);
 $('#retry').classList.toggle('hidden',!failed);
 $('#cancel').onclick=async()=>{if(!confirm('Cancel this reconstruction?'))return;try{await post('/api/cancel',{id:job.id});poll();}catch(e){$('#runError').textContent=e.message;}};
 $('#retry').onclick=async()=>{try{await post('/api/retry',{id:job.id});offset=0;$('#log').textContent='';poll();}catch(e){$('#runError').textContent=e.message;}};
 let detail=`${stageName(job)} · Job ${job.id.slice(0,12)}`;
 if(running&&job.message)detail+=` — ${job.message}`;
 if(job.stage==='training'&&job.step)detail+=` · step ${job.step} of ${job.iterations}`;
 if(job.finished&&job.started)detail+=` · took ${Math.max(1,Math.round((job.finished-job.started)/60))} min`;
 $('#progressText').textContent=detail;
 const steps=stepsOf(job),now=steps.findIndex(s=>s[0]===job.stage);
 $('#steps').replaceChildren(...steps.map(([id,label],i)=>{const li=document.createElement('li');li.textContent=label;li.className=job.state==='completed'||i<now?'done':i===now?(failed?'bad':'now'):'';return li;}));
 // a bar only where there is a real measure
 const measured=job.percent!==undefined&&job.percent!==null;
 $('#progress').classList.toggle('hidden',!running);
 if(measured)$('#progress').value=job.percent;else $('#progress').removeAttribute('value');
 const actions=$('#actions');actions.replaceChildren();
 if(job.state==='completed'){const id=encodeURIComponent(job.model_id);actions.append(link('Explore space ↗','viewer.html?model='+id),link('Model Editor','viewer.html?edit=1&model='+id));}
}

async function poll(){
 if(polling)return;polling=true;
 try{
  const response=await fetch('/api/status');if(!response.ok)throw Error();const data=await response.json();token=data.token;
  $('#connection').textContent='Server connected';$('#target').textContent=data.gpu?'College GPU server':'This computer';
  if(!selected&&data.jobs.length){selected=data.jobs[0].id;offset=0;$('#log').textContent='';}
  const jobs=$('#jobs');jobs.replaceChildren();jobs.className='';
  if(!data.jobs.length){jobs.textContent='Nothing yet. Upload a video to begin.';jobs.className='muted';}
  for(const job of data.jobs){const b=document.createElement('button');b.className='job'+(job.id===selected?' selected':'');const n=document.createElement('span');n.textContent=job.name;const s=document.createElement('span');s.className='tag';s.textContent=stageName(job);b.append(n,s);b.onclick=()=>select(job.id);jobs.append(b);}
  $('#history').replaceChildren(...data.history.map(h=>{const p=document.createElement('p');p.textContent=`${h.name} · ${h.state} (${h.checkpoints})`;return p;}));
  const job=data.jobs.find(j=>j.id===selected);
  if(job){show(job);const log=await(await fetch('/api/log/'+job.id+'?offset='+offset)).json();offset=log.offset;if(log.text){const el=$('#log');const bottom=el.scrollTop+el.clientHeight>=el.scrollHeight-40;el.textContent=((el.textContent==='Waiting for a run.'?'':el.textContent)+log.text).slice(-250000);if(bottom)el.scrollTop=el.scrollHeight;}}
 }catch(e){$('#connection').textContent='Disconnected · reconnecting';}
 finally{polling=false;}
}
poll();setInterval(poll,2500);
