import type { FileCamera } from '../aiclean/pixel';

// Reception frame a/00001, calibrated in the PLY coordinate system.
const origin = [-2.05357055,-2.18690828,-.13046968];
const right = [-.06148569,-.9980916,-.00571626];
const down = [.02954263,.00390472,-.99955589];
const forward = [.99767066,-.06162725,.02924616];
const f = 1285.28971, cx = 799.5, cy = 449;
const dot = (a:number[], b:number[]) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
export interface Paint { path:number[]; radius:number; strength:number }

export function nearFrame(c:FileCamera) {
  return Math.hypot(...origin.map((v,i)=>v-c.position[i])) < .035 && dot(c.forward,forward) > .55;
}

export function paintFrame(c:FileCamera,path:number[],radius:number,strength:number): Paint | undefined {
  if (!nearFrame(c)) return;
  const points:number[]=[];
  let inside=false;
  for(let i=0;i<path.length;i+=2){
    const ray=c.forward.map((v,j)=>v+c.right[j]*(path[i]-c.width/2)/c.focal-c.up[j]*(path[i+1]-c.height/2)/c.focal);
    const z=dot(ray,forward);
    if(z<=.1) return;
    const x=cx+f*dot(ray,right)/z,y=cy+f*dot(ray,down)/z;
    if(x>=0&&x<1599&&y>=0&&y<898) inside=true;
    points.push(x,y);
  }
  if(inside) return {path:points,radius:radius*f/c.focal,strength};
}

// Project the source photo onto the current camera while rotating or zooming in place.
export function transformFrame(c:FileCamera) {
  const matrix:number[]=[];
  for(const ray of [right,down,null,forward.map((v,i)=>v*f-right[i]*cx-down[i]*cy)]){
    if(!ray){matrix.push(0,0,1,0);continue;}
    const z=dot(ray,c.forward);
    matrix.push((c.width/2*z+c.focal*dot(ray,c.right))/f,(c.height/2*z-c.focal*dot(ray,c.up))/f,0,z/f);
  }
  return 'matrix3d('+matrix.join(',')+')';
}

export function composite(canvas:HTMLCanvasElement,image:ImageBitmap,strokes:Paint[]){
  const g=canvas.getContext('2d')!;
  canvas.width=1599;canvas.height=898;
  g.lineCap=g.lineJoin='round';
  for(const {path,radius,strength} of strokes){
    g.globalAlpha=Math.min(1,strength/.7);
    g.filter='blur('+Math.max(1,radius*.09)+'px)';
    g.lineWidth=radius*1.85;
    g.beginPath();g.moveTo(path[0],path[1]);g.lineTo(path[0]+.01,path[1]);
    for(let i=2;i<path.length;i+=2) g.lineTo(path[i],path[i+1]);
    g.stroke();
  }
  g.filter='none';g.globalAlpha=1;g.globalCompositeOperation='source-in';
  g.drawImage(image,0,0);
}

// Piecewise fit to the counter, canopy and wall depths measured in the capture.
// This single-view reconstruction is intended for frontal views.
function depth(x:number,y:number){
  const u=x/2.5,v=y/2.5;
  const curve=((u-290)/155)**2;
  if(v>286-10*curve) return 1.35+.05*curve;
  if(v>252-9*curve && u>138 && u<442) return 2.19+.24*curve;
  if(v<119+12*curve && u>138 && u<442) return 2.16+.26*curve;
  return 2.94+.17*Math.min(1,curve);
}

export function photoVertices(rgba:Uint8ClampedArray,stride:number,offset:(s:string)=>number){
  let n=0;
  for(let i=3;i<rgba.length;i+=4) if(rgba[i]>12)n++;
  const bytes=new ArrayBuffer(n*stride);
  const view=new DataView(bytes);
  const fields=['x','y','z','f_dc_0','f_dc_1','f_dc_2','scale_0','scale_1','scale_2','opacity','rot_0'].map(offset);
  let row=0;
  for(let i=0;i<rgba.length;i+=4){
    if(rgba[i+3]<=12)continue;
    const x=(i/4)%1599+.5,y=Math.floor(i/4/1599)+.5;
    const d=depth(x,y),scale=Math.log(.69*d/f);
    const alpha=Math.min(.995,rgba[i+3]/255);
    for(let j=0;j<3;j++){
      const dir=forward[j]+((x-cx)*right[j]+(y-cy)*down[j])/f;
      view.setFloat32(row+fields[j],origin[j]+dir*d,true);
      view.setFloat32(row+fields[j+3],(rgba[i+j]/255-.5)/.28209479,true);
      view.setFloat32(row+fields[j+6],scale,true);
    }
    view.setFloat32(row+fields[9],Math.log(alpha/(1-alpha)),true);
    view.setFloat32(row+fields[10],1,true);
    row+=stride;
  }
  return bytes;
}
