import type { PoseSample } from './poseSource';
import type { Vec3Tuple } from '../utils/math';

export type Fix = { position: Vec3Tuple; yaw: number; pitch: number };
type RawView = XRView & {camera?: {width:number; height:number}};

// The camera texture is opaque and only valid during the current XR animation
// frame. Sample it into our own reduced framebuffer; never export camera data.
export function hallCamera(session: XRSession, gl: WebGLRenderingContext,
  result: (fix: Fix | null, sample: PoseSample) => void, fail: () => void, model = 'auditorium_30k_room_only') {
  const binding = new XRWebGLBinding(session,gl) as XRWebGLBinding & {
    getCameraImage(camera: NonNullable<RawView['camera']>): WebGLTexture;
  };
  if (!binding.getCameraImage) throw Error('Raw AR camera access unavailable');
  const program=gl.createProgram()!;
  function shader(type:number,code:string) {
    const s=gl.createShader(type)!;
    gl.shaderSource(s,code);
    gl.compileShader(s);
    gl.attachShader(program,s);
  }
  shader(gl.VERTEX_SHADER,`attribute vec2 p; varying vec2 uv;
    void main(){gl_Position=vec4(p,0.,1.);uv=vec2(.5+.5*p.x,.5-.5*p.y);}`);
  shader(gl.FRAGMENT_SHADER,`precision mediump float; varying vec2 uv; uniform sampler2D frame;
    void main(){gl_FragColor=texture2D(frame,uv);}`);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error('Camera shader failed');
  gl.useProgram(program);
  const loc=gl.getAttribLocation(program,'p');
  gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc,2,gl.FLOAT,false,0,0);
  const fb=gl.createFramebuffer(), color=gl.createTexture();
  const worker=new Worker(new URL('./locate.worker.js',import.meta.url),{type:'module'});
  worker.postMessage({model});
  let pending: PoseSample | null=null, stopped=false;
  worker.onerror=()=>{if(!stopped) fail();};
  worker.onmessage=({data})=>{
    const sample=pending;
    pending=null;
    if(stopped || !sample)return;
    if(data?.failed)fail();
    else result(data,sample);
  };
  return {
    stop(){stopped=true;worker.terminate();gl.deleteFramebuffer(fb);gl.deleteTexture(color);gl.deleteProgram(program);},
    capture(sample:PoseSample) {
      if(stopped || pending || sample.emulated || sample.missing || Math.abs(sample.heading.pitch)>40)return;
      const view=sample.view as RawView;
      const camera=view?.camera;
      if(!camera){fail();return;}
      const m=view.projectionMatrix;
      const ratio=445/(m[5]*camera.height/2);
      const shrink=Math.min(ratio,900/Math.max(camera.width,camera.height));
      const width=Math.round(camera.width*shrink),height=Math.round(camera.height*shrink);
      const k=[m[0]*width/2,0,(1-m[8])*width/2,0,m[5]*height/2,(1+m[9])*height/2,0,0,1];
      try {
        gl.bindFramebuffer(gl.FRAMEBUFFER,fb);
        // Preserve all eight bits per channel. RGBA4 destroys weak ORB corners.
        gl.bindTexture(gl.TEXTURE_2D,color);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,width,height,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
        gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,color,0);
        gl.viewport(0,0,width,height);
        gl.bindTexture(gl.TEXTURE_2D,binding.getCameraImage(camera));
        gl.drawArrays(gl.TRIANGLES,0,3);
        const rgba=new Uint8Array(width*height*4),pixels=new Uint8Array(width*height);
        gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
        if(gl.getError()!==gl.NO_ERROR)throw Error('Camera read failed');
        for(let i=0;i<pixels.length;i++)pixels[i]=.299*rgba[i*4]+.587*rgba[i*4+1]+.114*rgba[i*4+2];
        pending={...sample,view:undefined};
        worker.postMessage({pixels,width,height,k},[pixels.buffer]);
      } catch {fail();}
      finally {gl.bindTexture(gl.TEXTURE_2D,null);gl.bindFramebuffer(gl.FRAMEBUFFER,null);}
    }
  };
}
