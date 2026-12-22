from pathlib import Path
d=Path('V3');p=d/'viewer.py';s=p.read_text().replace("base64.b64encode((d/'contact.bin').read_bytes())","base64.b64encode(np.stack([np.fromfile(d/i,np.uint8) for i in ['contact.bin','shadow.bin']],axis=1).tobytes())").replace("src=d/'Lift/frames'","src=Path('V2/Lift/frames')").replace('refs={}','refs={};stills={}').replace("('PS9',171,0)","('PS9',171,0),('ExitDetail',393,0),('Cylinder',282,0)").replace(" refs[name+", """ stills[name+' · '+str(t)]=base64.b64encode((d/(name+'.jpg')).read_bytes()).decode()
 refs[name+""")
s=s.replace("s=s.replace('__THREE__'",'''s=s.replace('POWAI &nbsp; / &nbsp; PS-9','POWAI &nbsp; / &nbsp; V3').replace('<div id="opts">','<div id="opts">'+(d/'ui.inc').read_text()).replace('</style>',"""
#opts{width:198px;max-height:74vh;overflow:auto;padding:11px}
#opts label{font-size:12px;color:#cce8e6;display:block;padding:5px 6px}output{float:right}input[type=range]{width:100%;accent-color:#abe2d7}
#compare{top:50%;transform:translate(-50%,-50%);max-height:92vh;overflow:auto}
#compare img{max-height:68vh;object-fit:contain}
</style>""")
s=s.replace('Video &nbsp; / &nbsp; Mesh','<span id="caption">Video / Cycles</span>').replace('let times=', 'let stillMode=false;const stills='+json.dumps(stills)+';let times=').replace("function show(i){","function show(i){$('caption').textContent=stillMode?'Blender Cycles · Rendered still':'Video / Cycles · Approximate angle';").replace('+refs[sel.value]','+(stillMode?stills:refs)[sel.value]').replace("$('refs').onclick=()=>{","$('refs').onclick=()=>{stillMode=false;").replace('onkeydown=e=>',(d/'ui.js').read_text()+'onkeydown=e=>')
s=s.replace('0xddd5cb,1.39','0xeddbc8,1.65').replace('x<-2||y<-5?0xe0f5ff:0xffe5c7','x>7&&y>1.71?0xfff7ed:w>=46?0xfff1de:0xffdfbb').replace('length:8','length:12').replace('1.48:2.08','1.76:2.56').replace('l.distance=3.8','l.distance=4.25')
s=s.replace('__THREE__' ''').replace("replace('808','1537')","replace('808','1746')").replace("'times.length,9'","'times.length,11'")
s=s.replace("(d/'test.mjs').write_text(test)",'''test=test.replace("assert.equal(objs.length,1746)", """assert.equal(objs.length,1746)
assert.equal(fieldTex.image.data.length,4194304)
assert(!objs.some(o=>o.material.name==='glass'))
assert(objs.filter(o=>o.material.name==='mist').length>=40)
for(const o of objs){
 let shader={vertexShader:ShaderLib.standard.vertexShader,fragmentShader:ShaderLib.standard.fragmentShader,uniforms:{}}
 o.material.onBeforeCompile(shader)
 if(o.material.name==='mist')assert(shader.fragmentShader.includes('behindTex'))
 if(o.material.name==='sand')assert(shader.fragmentShader.includes('proximityField'))
}
$('frost').oninput({target:{value:140}});assert.equal(frost.value,1.4)
$('ev').oninput({target:{value:1}});assert.equal(renderer.toneMappingExposure,2.56)
$('cylinder').onclick();assert(legal(cam.position.x,cam.position.z))
$('detail').onclick();assert(legal(cam.position.x,cam.position.z))
assert.equal(Object.keys(stills).length,11)
""")
(d/'test.mjs').write_text(test)''')
p.write_text(s)
