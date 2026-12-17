import cvModule from '@techstark/opencv-js';
import url from './auditorium.bin?url';
import {matcher} from './locate.mjs';
const ready = Promise.all([cvModule, fetch(url).then(res=>{
  if(!res.ok)throw Error('Cannot load landmarks');
  return res.arrayBuffer();
})]).then(([cv,data])=>matcher(cv,data));
self.onmessage=async ({data})=>{
  try {self.postMessage((await ready)(data));}
  catch(e){console.error(e);self.postMessage({failed:true});}
};
