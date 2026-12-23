import cvModule from '@techstark/opencv-js';
import auditorium from './auditorium.bin?url';
import img2988 from './img2988.bin?url';
import campusAuditorium from './auditorium-img.bin?url';
import {matcher} from './locate.mjs';
// one landmark map per room, chosen by the first message the page sends
const maps = {auditorium_30k_room_only: auditorium, img2988, 'auditorium-img-3324-clean-fb9c67': campusAuditorium};
let ready = null;
self.onmessage=async ({data})=>{
  try {
    if (data.model) {
      ready ??= Promise.all([cvModule, fetch(maps[data.model]).then(res=>{
        if(!res.ok)throw Error('Cannot load landmarks');
        return res.arrayBuffer();
      })]).then(([cv,buffer])=>matcher(cv,buffer));
      await ready;
      return;
    }
    self.postMessage((await ready)(data));
  } catch(e){console.error(e);self.postMessage({failed:true});}
};
