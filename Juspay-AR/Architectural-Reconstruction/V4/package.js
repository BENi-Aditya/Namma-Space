import allowed from './hashes.json'
export async function unpack(file){
 const h=new TextDecoder().decode(await file.slice(0,1024).arrayBuffer())
 const end=h.indexOf('end_header\n')+11
 const n=Number(h.match(/element vertex (\d+)/)?.[1]),f=Number(h.match(/element face (\d+)/)?.[1])
 if(!h.startsWith('ply\nformat binary_little_endian 1.0\ncomment TerraSpace Powai 4\n')||end<12||n!==3*f||n>2000000||file.size>64000000)throw Error('Select a Terra Space Powai PLY export.')
 const offset=end+15*n+13*f
 const size=new DataView(await file.slice(offset,offset+4).arrayBuffer()).getUint32(0,true)
 if(offset+4+size!==file.size)throw Error('Incomplete PLY. Copy the original export again.')
 const payload=file.slice(offset+4)
 const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await payload.arrayBuffer())),v=>v.toString(16).padStart(2,'0')).join('')
 if(!allowed.includes(hash))throw Error('This PLY is damaged or requires a different Terra Space viewer version.')
 const raw=await new Response(payload.stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer()
 let j=4+new DataView(raw).getUint32(0,true)
 const settings=JSON.parse(new TextDecoder().decode(raw.slice(4,j)))
 const assets={}
 for(const [name,length] of Object.entries(settings.rooms)){
  assets[name]=new Blob([raw.slice(j,j+length)],{type:'model/gltf-binary'})
  j+=length
 }
 return {assets,settings,fields:new Uint8Array(raw,j)}
}
