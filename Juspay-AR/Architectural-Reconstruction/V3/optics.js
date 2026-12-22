const grainBytes=new Uint8Array(512*512*4)
let seed=107
function randomUnit(){seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296}
for(let j=0;j<512;j++)for(let i=0;i<512;i++){
 const offset=4*(j*512+i)
 grainBytes[offset]=255*randomUnit();grainBytes[offset+1]=255*randomUnit()
 grainBytes[offset+2]=128+38*Math.sin(i*.0245437+Math.cos(j*.0613592))+31*Math.cos(j*.0368155+Math.sin(i*.0859029))+48*(randomUnit()-.5);grainBytes[offset+3]=255
}
const grainTex=new DataTexture(grainBytes,512,512,RGBAFormat)
grainTex.wrapS=grainTex.wrapT=RepeatWrapping;grainTex.minFilter=LinearMipmapLinearFilter;grainTex.magFilter=LinearFilter;grainTex.generateMipmaps=true;grainTex.needsUpdate=true
const transmitted=new WebGLRenderTarget(960,540,{generateMipmaps:true,minFilter:LinearMipmapLinearFilter})
const frost={value:1.0},canRefract={value:0}
renderer.toneMapping=AgXToneMapping;renderer.toneMappingExposure=1.28
