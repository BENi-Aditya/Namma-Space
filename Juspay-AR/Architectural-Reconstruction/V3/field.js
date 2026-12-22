// Offline light visibility and ambient contact, packed in the same trilinear grid.
const fieldTex=new Data3DTexture(Uint8Array.from(atob('__FIELD__'),c=>c.charCodeAt(0)),256,256,32)
fieldTex.format=RGFormat;fieldTex.minFilter=fieldTex.magFilter=LinearFilter;fieldTex.unpackAlignment=1;fieldTex.needsUpdate=true
const bounceTex=new Data3DTexture(Uint8Array.from(atob('__BOUNCE__'),c=>c.charCodeAt(0)),128,128,16)
bounceTex.format=RGBAFormat
bounceTex.minFilter=bounceTex.magFilter=LinearFilter
bounceTex.needsUpdate=true
const paint=new Set(['sand','chalk','ivory','trim','enamel','black','graphite','paper','rubber'])
const woven=new Set(['Carpet','Cross','taupe','linen','Jacquard','meshcloth','canvas','webbing'])
const timber=new Set(['Veneer','walnut','honey','Oak','wood','larch'])
const brushed=new Set(['steel','satin','chrome','brass'])
for(const mat of materials){
 const name=mat.name
 if(['glass','mist','etch','opal','Juspay','tube','metal','aqua','led'].includes(name))continue
 const k=paint.has(name)?1:woven.has(name)?2:timber.has(name)?3:brushed.has(name)?4:5
 if(k===4){mat.metalness=.63;mat.roughness=.29}
 if(name==='lcd'){mat.roughness=.14;mat.metalness=.32}
 mat.onBeforeCompile=shader=>{
  shader.uniforms.proximityField={value:fieldTex}
  shader.uniforms.diffuseBounce={value:bounceTex}
  shader.uniforms.finishClass={value:k}
  shader.uniforms.grainTex={value:grainTex}
  shader.vertexShader='varying vec3 roomPosition;\n'+shader.vertexShader.replace('#include <project_vertex>','#include <project_vertex>\nroomPosition=(modelMatrix*vec4(transformed,1.)).xyz;')
  shader.fragmentShader='varying vec3 roomPosition;uniform highp sampler3D proximityField,diffuseBounce;uniform sampler2D grainTex;uniform float finishClass;\n'+shader.fragmentShader.replace('#include <roughnessmap_fragment>',`
   #include <roughnessmap_fragment>
   vec3 surfaceN = inverseTransformDirection(normalize(vNormal),viewMatrix);
   vec3 absN=abs(surfaceN);
   vec2 localP=absN.y>max(absN.x,absN.z)?roomPosition.xz:absN.x>absN.z?roomPosition.zy:roomPosition.xy;
   vec2 fq=vec2(1.4);
   if(finishClass==2.)fq=vec2(1.8);
   if(finishClass==3.)fq=vec2(.29,2.85);
   if(finishClass==4.)fq=vec2(.24,4.3);
   if(finishClass==5.)fq=vec2(.8);
   vec3 grain=texture2D(grainTex,localP*fq).rgb-.5;
   float drift=texture2D(grainTex,localP*.107).b-.5;
   float grainAmp=finishClass==2.?.38:finishClass==4.?.25:finishClass==5.?.12:.21;
   diffuseColor.rgb*=1.+grainAmp*(grain.r+grain.b*.5)+drift*.095;
   if(finishClass==2.){
     vec2 weave=localP*vec2(235.,310.);
     vec2 fade=1.-smoothstep(vec2(.18),vec2(.5),fwidth(weave));
     vec2 yarn=cos(6.2831853*weave)*fade;
     diffuseColor.rgb*=1.+.065*(yarn.x+yarn.y);
     grain.rg+=.24*yarn;
   }
   roughnessFactor=clamp(roughnessFactor+grain.g*.19+drift*.16,.08,1.);
  `).replace('#include <normal_fragment_maps>',`
   #include <normal_fragment_maps>
   vec3 dpX=dFdx(vViewPosition),dpY=dFdy(vViewPosition);
   normal=normalize(normal+(grain.r*normalize(dpX+vec3(1e-8))+grain.g*normalize(dpY+vec3(1e-8)))*(finishClass==4.?.088:.124));
  `).replace('#include <opaque_fragment>',`
   vec3 roomN=inverseTransformDirection(normal,viewMatrix);
   vec3 lookupPoint=(roomPosition+.115*roomN).xzy;
   vec3 fieldUV=(lookupPoint+vec3(13.,9.,0.))/vec3(25.6,25.6,3.2);
   vec2 litField=texture(proximityField,fieldUV).rg;
   vec3 indirectRGB=texture(diffuseBounce,fieldUV).rgb;
   indirectRGB=indirectRGB*indirectRGB*.62;
   vec3 directTerm=reflectedLight.directDiffuse+reflectedLight.directSpecular;
   outgoingLight=max(vec3(0.),(outgoingLight-directTerm)*litField.r+directTerm*litField.g);
   outgoingLight+=diffuseColor.rgb*(vec3(.035,.030,.025)+indirectRGB)*litField.r*(1.-metalnessFactor);
   #include <opaque_fragment>`)
 }
}
