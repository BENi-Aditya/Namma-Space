  m.userData.map=m.map;m.side=FrontSide;m.transparent=kind!==2;m.depthWrite=kind===2;m.opacity=kind===2?1:.73;m.metalness=kind===2?.37:0;m.forceSinglePass=true
  m.onBeforeCompile=s=>{
   Object.assign(s.uniforms,{reflectionTex:mirror,screenRes:{value:screenSize},useMirror:active,surfaceType:{value:kind},behindTex:{value:transmitted.texture},frostAmount:frost,glassGrain:{value:grainTex},canRefract})
   s.vertexShader='varying vec3 panePoint;\n'+s.vertexShader.replace('#include <project_vertex>','#include <project_vertex>\npanePoint=(modelMatrix*vec4(transformed,1.)).xyz;')
   s.fragmentShader='varying vec3 panePoint;uniform sampler2D reflectionTex,behindTex,glassGrain;uniform vec2 screenRes;uniform float useMirror,surfaceType,frostAmount,canRefract;\n'+s.fragmentShader.replace('#include <opaque_fragment>',`
    vec2 screenUV=gl_FragCoord.xy/max(screenRes,vec2(1.));
    float grazing=pow(1.-clamp(abs(dot(normalize(vViewPosition),normal)),0.,1.),5.);
    vec2 glassUV=vec2(panePoint.x+panePoint.z,panePoint.y);
    vec3 fleck=texture2D(glassGrain,glassUV*1.65).rgb-.5;
    float patchiness=texture2D(glassGrain,glassUV*.082).b-.5;
    vec3 bounce=vec3(.44,.425,.39);
    if(useMirror>.5)bounce=textureLod(reflectionTex,vec2(1.-screenUV.x,screenUV.y)+fleck.xy*.0019,surfaceType>1.5?5.6:1.85).rgb;
    if(surfaceType<1.5 && canRefract>.5){
      vec2 px=1./vec2(textureSize(behindTex,0));
      float f=frostAmount;
      float lod=clamp(3.86+log2(f)+patchiness*.48-.49*log2(max(.42,length(vViewPosition))),1.3,5.25);
      vec2 spread=px*exp2(lod)*.82;
      vec2 q=screenUV+fleck.rg*spread*.43;
      vec3 room=textureLod(behindTex,q,lod).rgb*.32;
      room+=.17*(textureLod(behindTex,q+spread*vec2(.81,.41),lod).rgb+textureLod(behindTex,q-spread*vec2(.81,.41),lod).rgb+textureLod(behindTex,q+spread*vec2(-.41,.81),lod).rgb+textureLod(behindTex,q-spread*vec2(-.41,.81),lod).rgb);
      vec3 scattered=mix(room*vec3(.84,.949,.975),outgoingLight*.56+vec3(.15,.20,.21),clamp(.26*f,.13,.51));
      outgoingLight=mix(scattered,bounce,.085+.59*grazing)+fleck.b*.033+fleck.r*.028;
      diffuseColor.a=1.;
    }else if(surfaceType>1.5){
      vec3 brush=texture2D(glassGrain,glassUV*vec2(.27,5.)).rgb-.5;
      outgoingLight=mix(outgoingLight,bounce*vec3(.86,.84,.78),useMirror*.105)+.032*brush.r+.016*patchiness;
    }
    #include <opaque_fragment>`)
  }
