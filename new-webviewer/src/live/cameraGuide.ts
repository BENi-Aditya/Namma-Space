import type { Vec3Tuple } from '../utils/math';
import type { Poi } from '../navigation/poi';
import type { XrToModel } from './transform';

// WebXR matrices are column-major. Use the actual lens and full pose, including roll.
export function project([x,y,z]: Vec3Tuple, eye: Float32Array, lens: Float32Array, width: number, height: number) {
  const row = (i: number) => eye[i]*x + eye[i+4]*y + eye[i+8]*z + eye[i+12];
  const a = row(0), b = row(1), c = row(2);
  const clip = (i: number) => lens[i]*a + lens[i+4]*b + lens[i+8]*c + lens[i+12];
  const w = clip(3);
  if (!(w > 0.08) || Math.abs(clip(2)) > w) return null;
  return { x: width*(1+clip(0)/w)/2, y: height*(1-clip(1)/w)/2, depth: -c };
}

// Space markers from the fixed route origin so they stay put as the phone moves.
export function markers(path: Vec3Tuple[], segment: number, feet: Vec3Tuple, scale: number) {
  const result: Vec3Tuple[][] = [];
  let next = 0.6;
  for (let i=0; i+1<path.length; i++) {
    const [x,y,z] = path[i], [bx,by,bz] = path[i+1];
    const length = Math.hypot(bx-x,bz-z);
    if (!length) continue;
    const dx = (bx-x)/length, dz = (bz-z)/length;
    const metres = length/scale;
    for (; next < metres; next += 0.85) {
      if (i < segment) continue;
      const mx = x+dx*next*scale, mz = z+dz*next*scale;
      const distance = Math.hypot(mx-feet[0],mz-feet[2])/scale;
      if (distance < 0.45 - 1e-6 || distance > 14 || (i === segment && (mx-feet[0])*dx+(mz-feet[2])*dz < 0)) continue;
      const my = y+(by-y)*next/metres+0.025*scale;
      const point = (forward: number, side: number): Vec3Tuple =>
        [mx+(dx*forward-dz*side)*scale, my, mz+(dz*forward+dx*side)*scale];
      result.push([point(-.09,-.23),point(.13,0),point(-.09,.23),point(-.18,.23),point(.04,0),point(-.18,-.23)]);
    }
    next -= metres;
  }
  return result;
}

export function drawGuide(canvas: HTMLCanvasElement, view: XRView, transform: XrToModel,
  path: Vec3Tuple[], segment: number, feet: Vec3Tuple, pois: Poi[], destination: string | null) {
  const ctx = canvas.getContext('2d');
  const width = canvas.clientWidth, height = canvas.clientHeight;
  if (!ctx || !width || !height) return;
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  if (canvas.width !== Math.round(width*ratio)) canvas.width = Math.round(width*ratio);
  if (canvas.height !== Math.round(height*ratio)) canvas.height = Math.round(height*ratio);
  ctx.setTransform(ratio,0,0,ratio,0,0);
  const eye = view.transform.inverse.matrix, lens = view.projectionMatrix;
  const screen = (p: Vec3Tuple) => project(transform.toXr(p),eye,lens,width,height);
  ctx.lineWidth = 1.5;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#442900ab';
  ctx.fillStyle = '#ffc039';
  for (const arrow of markers(path,segment,feet,transform.scale).reverse()) {
    const points = arrow.map(screen);
    if (points.includes(null)) continue;
    ctx.beginPath();
    for (const p of points) if (p) ctx.lineTo(p.x,p.y);
    ctx.closePath();
    ctx.stroke();
    ctx.fill();
  }
  ctx.font = '600 13px system-ui';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const occupied: {x:number; y:number; half:number}[] = [];
  const labels = pois.map(p => ({p, pos:screen(p.position), goal:p.id===destination}))
    .sort((a,b) => Number(b.goal)-Number(a.goal) || (a.pos?.depth ?? Infinity)-(b.pos?.depth ?? Infinity));
  for (const {p,pos,goal} of labels) {
    if (!pos || pos.depth > 12 || pos.depth < .5 || Math.abs(p.position[1]-feet[1]) > 2.8*transform.scale) continue;
    const {x,y} = pos;
    const half = Math.min(100,ctx.measureText(p.name).width/2+12);
    if (x < half+4 || x > width-half-4 || y < 150 || y > height-125) continue;
    if (occupied.some(o => Math.abs(o.y-y)<36 && Math.abs(o.x-x)<half+o.half+6)) continue;
    ctx.beginPath();
    ctx.roundRect(x-half,y-15,half*2,30,15);
    ctx.fillStyle = goal ? '#ffc039' : '#121315da';
    ctx.strokeStyle = '#ffce73';
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = goal ? '#161616' : 'white';
    ctx.fillText(p.name,x,y,half*2-16);
    occupied.push({x,y,half});
    if (occupied.length===4) break;
  }
}
