import * as T from 'three'
export function cameraPass(renderer,cam,settings,fields){
 const volume=new T.Data3DTexture(fields.subarray(5242880),256,256,32)
 volume.format=T.RedFormat;volume.minFilter=volume.magFilter=T.LinearFilter;volume.needsUpdate=true
 const hdr=renderer.extensions.has('EXT_color_buffer_float')?T.HalfFloatType:T.UnsignedByteType
 const scene=new T.WebGLRenderTarget(1,1,{type:hdr,depthTexture:new T.DepthTexture(1,1)})
 const bright=new T.WebGLRenderTarget(1,1,{type:hdr,generateMipmaps:true,minFilter:T.LinearMipmapLinearFilter,depthBuffer:false})
 const air=new T.WebGLRenderTarget(1,1,{type:hdr,depthBuffer:false})
 const screen=new T.OrthographicCamera(-1,1,1,-1,0,1),plane=new T.PlaneGeometry(2,2)
 const u={src:{value:scene.texture},zbuf:{value:scene.depthTexture},lightGrid:{value:volume},invProj:{value:cam.projectionMatrixInverse},eyeWorld:{value:cam.matrixWorld},haze:{value:air.texture},shine:{value:bright.texture},clock:{value:0},strength:{value:settings.volume},amount:{value:settings.bloom},noiseLevel:{value:settings.grain},threshold:{value:hdr===T.HalfFloatType?1.1:.81}}
 const quad=(body,final=false)=>new T.Mesh(plane,new T.ShaderMaterial({uniforms:u,depthTest:false,depthWrite:false,toneMapped:final,
 vertexShader:'varying vec2 st;void main(){st=uv;gl_Position=vec4(position.xy,0.,1.);}',
 fragmentShader:`varying vec2 st;
 uniform sampler2D src,zbuf,haze,shine;
 uniform highp sampler3D lightGrid;
 uniform mat4 invProj,eyeWorld;
 uniform float clock,strength,amount,noiseLevel,threshold;
 float rand(vec2 p){return fract(52.982*fract(dot(p,vec2(.06711056,.00583715))));}
 void main(){${body}
 }`}))
 const scatter=quad(`
 vec4 p=invProj*vec4(st*2.-1.,texture2D(zbuf,st).r*2.-1.,1.);
 vec3 ray=mat3(eyeWorld)*(p.xyz/p.w);
 float dist=min(14.,length(ray));
 vec3 delta=normalize(ray)*(dist/28.);
 vec3 at=eyeWorld[3].xyz+delta*rand(gl_FragCoord.xy);
 float total=0.;
 for(int j=0;j<28;j++){
  float f=texture(lightGrid,(at.xzy+vec3(13.,9.,0.))/vec3(25.6,25.6,3.2)).r;
  total+=f*f;at+=delta;
 }
 gl_FragColor=vec4(total*dist/28.*strength*vec3(1.,.846,.677),dist);`)
 const extract=quad(`vec3 c=texture2D(src,st).rgb;float l=dot(c,vec3(.2126,.7152,.0722));
 gl_FragColor=vec4(min(c,vec3(6.))*smoothstep(threshold*.78,threshold*1.26,l),1.);`)
 const finish=quad(`
 vec3 base=texture2D(src,st).rgb;
 vec4 fog=texture2D(haze,st);
 vec3 glow=textureLod(shine,st,1.3).rgb*.25+textureLod(shine,st,2.6).rgb*.32+textureLod(shine,st,3.7).rgb*.27+textureLod(shine,st,5.).rgb*.16;
 vec3 c=base*exp(-fog.a*.004)+fog.rgb+glow*amount;
 gl_FragColor=vec4(c,1.);
 #include <tonemapping_fragment>
 #include <colorspace_fragment>
 float dark=1.-smoothstep(.09,.51,dot(gl_FragColor.rgb,vec3(.213,.715,.072)));
 vec2 pixel=gl_FragCoord.xy;
 float grain=rand(pixel+floor(clock*15.)*vec2(17.,7.))+rand(pixel.yx+vec2(8.,41.))-1.;
 gl_FragColor.rgb+=noiseLevel*grain*(.035+dark);`,true)
 const points=new T.BufferGeometry(),coords=[]
 let seed=8709
 function random(){seed=Math.imul(seed,1664525)+1013904223|0;return (seed>>>0)/4294967296}
 for(let i=0;i<settings.dust;i++){
  const [x,y,z]=settings.lights[i%settings.lights.length]
  coords.push(x+random()*2-1,z-random()*1.85,-y+random()*2-1)
 }
 points.setAttribute('position',new T.Float32BufferAttribute(coords,3))
 const dust=new T.Points(points,new T.ShaderMaterial({uniforms:u,transparent:true,depthWrite:false,depthTest:false,blending:T.AdditiveBlending,
 vertexShader:`uniform float clock;varying float alpha;uniform highp sampler3D lightGrid;
 void main(){vec3 p=position;float k=p.z*43.+p.x*12.;
 p+=.11*vec3(sin(clock*.37+k),cos(clock*.29+k),sin(clock*.18-k));
 float f=texture(lightGrid,(p.xzy+vec3(13.,9.,0.))/vec3(25.6,25.6,3.2)).r;
 vec4 v=modelViewMatrix*vec4(p,1.);
 alpha=.26*f*smoothstep(.2,.68,-v.z)*(1.-smoothstep(2.,5.,-v.z));
 gl_Position=projectionMatrix*v;gl_PointSize=clamp(3.7/max(.1,-v.z),1.,5.);}`,
 fragmentShader:`uniform sampler2D zbuf;varying float alpha;
 void main(){if(gl_FragCoord.z>texture2D(zbuf,gl_FragCoord.xy/vec2(textureSize(zbuf,0))).r)discard;
 gl_FragColor=vec4(1.,.9,.76,alpha*(1.-smoothstep(.04,.5,length(gl_PointCoord-.5))));}`}))
 const size=new T.Vector2()
 return {render(world,now,changed){
  u.clock.value=now*.001
  if(changed){
   renderer.getDrawingBufferSize(size)
   scene.setSize(size.x,size.y);air.setSize(Math.ceil(size.x/2),Math.ceil(size.y/2));bright.setSize(Math.ceil(size.x/2),Math.ceil(size.y/2))
   renderer.setRenderTarget(scene);renderer.render(world,cam)
   renderer.setRenderTarget(air);renderer.render(scatter,screen)
   renderer.setRenderTarget(bright);renderer.render(extract,screen)
   renderer.setRenderTarget(null)
  }
  renderer.render(finish,screen);renderer.autoClear=false;renderer.render(dust,cam);renderer.autoClear=true
 },dispose(){for(const x of [scene,bright,air,volume,plane,points,dust.material,scatter.material,extract.material,finish.material])x.dispose()}}
}
