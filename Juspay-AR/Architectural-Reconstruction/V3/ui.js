$('frost').oninput=e=>{frost.value=+e.target.value/100;$('frostval').textContent=e.target.value+'%';dirty=true}
$('ev').oninput=e=>{renderer.toneMappingExposure=1.28*2**(+e.target.value);$('evval').textContent=e.target.value+' EV';dirty=true}
$('detail').onclick=()=>{go(.02,.055,.04);pitch=-.16;look();$('opts').style.display='none'}
$('cylinder').onclick=()=>{go(1.28,-.424,.63);cam.position.y=.94;pitch=-.56;look();$('opts').style.display='none'}
