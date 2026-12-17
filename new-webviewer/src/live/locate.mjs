// One reference block per rendered viewpoint. Keep each view separate for the
// descriptor ratio test: the same physical corner can occur in many views.
export function matcher(cv, data) {
  const refs = [];
  for (let offset=0; offset<data.byteLength;) {
    const n = new Uint32Array(data,offset,1)[0];
    offset+=4;
    const xyz = new Float32Array(data,offset,n*3);
    offset+=n*12;
    const mat = new cv.Mat(n,32,cv.CV_8U);
    mat.data.set(new Uint8Array(data,offset,n*32));
    offset+=n*32;
    refs.push({xyz,mat});
  }
  const orb = new cv.ORB();
  orb.setMaxFeatures(650);
  orb.setFastThreshold(10);
  const bf = new cv.BFMatcher(cv.NORM_HAMMING,false);
  return ({pixels,width,height,k}) => {
    const objects=[];
    function use(obj){objects.push(obj);return obj;}
    try {
      const image=use(new cv.Mat(height,width,cv.CV_8U));
      image.data.set(pixels);
      const keys=use(new cv.KeyPointVector()), desc=use(new cv.Mat());
      orb.detectAndCompute(image,use(new cv.Mat()),keys,desc);
      if (desc.rows<20) return null;

      const votes=new Map();
      for(const {xyz,mat} of refs){
        if(mat.rows<2)continue;
        const pairs=use(new cv.DMatchVectorVector());
        bf.knnMatch(desc,mat,pairs,2);
        for(let i=0;i<pairs.size();i++){
          const pair=pairs.get(i);
          const first=pair.get(0), second=pair.get(1);
          pair.delete();
          if(first.distance>54 || first.distance>=second.distance*.78 ||
            first.distance>=(votes.get(i)?.distance??Infinity)) continue;
          const j=first.trainIdx*3;
          votes.set(i,{distance:first.distance,xyz:xyz.subarray(j,j+3),pt:keys.get(i).pt});
        }
      }
      const matches=[...votes.values()].sort((a,b)=>a.distance-b.distance).slice(0,90);
      if(matches.length<16)return null;
      const mat=(rows,cols,type,items)=>use(cv.matFromArray(rows,cols,type,items));
      const points=mat(matches.length,1,cv.CV_32FC3,matches.flatMap(m=>Array.from(m.xyz)));
      const uv=mat(matches.length,1,cv.CV_32FC2,matches.flatMap(m=>[m.pt.x,m.pt.y]));
      const camera=mat(3,3,cv.CV_64F,k);
      const r=use(new cv.Mat()),t=use(new cv.Mat()),ids=use(new cv.Mat()),R=use(new cv.Mat());
      if(!cv.solvePnPRansac(points,uv,camera,use(new cv.Mat()),r,t,false,1200,5,.999,ids,cv.SOLVEPNP_EPNP)
        || ids.rows<14 || ids.rows<matches.length*.32)return null;
      const cells=new Set(Array.from(ids.data32S,i=>{
        const {x,y}=matches[i].pt;
        return Math.floor(4*x/width)+4*Math.floor(4*y/height);
      }));
      if(cells.size<4)return null;
      cv.Rodrigues(r,R);
      const a=R.data64F,b=t.data64F;
      const position=[0,1,2].map(i=>-a[i]*b[0]-a[i+3]*b[1]-a[i+6]*b[2]);
      if(!position.every(Number.isFinite)||a[4]>-.55)return null;
      return {position,yaw:Math.atan2(-a[6],-a[8])*180/Math.PI,pitch:Math.asin(a[7])*180/Math.PI,inliers:ids.rows};
    } finally { for(const o of objects)o.delete(); }
  };
}
