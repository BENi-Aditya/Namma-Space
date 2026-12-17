import { fileToEngine } from '../aiclean/order';
import { readVertices } from './cleanPly';

self.onmessage = async ({ data }) => {
  try {
    const { file, engine, url } = data;
    const response = await fetch(url, { cache: 'no-store' });
    if (!response.ok || response.headers.get('content-type')?.includes('text/html')) {
      return self.postMessage(null);
    }
    const bytes = await response.arrayBuffer();
    const { count, headerBytes, stride, offset } = await readVertices(file);
    if (bytes.byteLength !== 36 + count * 3 || new DataView(bytes).getUint32(0) !== 0x4e534431) throw Error();
    const xyz = new Float32Array(count * 3);
    const x = new Float32Array(count), y = new Float32Array(count), z = new Float32Array(count);
    const [a,b,c] = ['x','y','z'].map(offset);
    for (let start = 0; start < count; start += 65536) {
      const end = Math.min(count, start + 65536);
      const view = new DataView(await file.slice(headerBytes + start*stride, headerBytes + end*stride).arrayBuffer());
      for (let i = start; i < end; i++) {
        const j = (i-start)*stride;
        xyz[3*i] = x[i] = view.getFloat32(j+a,true);
        xyz[3*i+1] = y[i] = view.getFloat32(j+b,true);
        xyz[3*i+2] = z[i] = view.getFloat32(j+c,true);
      }
    }
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256',xyz.buffer));
    const expected = new Uint8Array(bytes,4,32);
    if (!hash.every((v,i) => expected[i] === v)) throw Error();
    const order = fileToEngine(engine,{x,y,z});
    const detail = new Int8Array(count*3);
    const src = new Int8Array(bytes,36);
    for (let i=0; i<count; i++) for (let k=0; k<3; k++) detail[3*order[i]+k] = src[3*i+k];
    self.postMessage(detail, { transfer: [detail.buffer] });
  } catch {
    self.postMessage(false);
  }
};
