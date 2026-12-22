import {readFileSync} from 'node:fs'
import {strict as assert} from 'node:assert'
import vm from 'node:vm'
const viewer=readFileSync('Share/Powai-Walkthrough.html','utf8')
const scripts=Array.from(viewer.matchAll(/<script>([\s\S]*?)<\/script>/g),m=>m[1])
assert.equal(scripts.length,2)
new vm.Script(scripts[1])
const context={window:{},Blob,Uint8Array,atob}
vm.runInNewContext(scripts[0],context)
const data=readFileSync('Share/Powai.ply')
assert.deepEqual(Buffer.from(await context.window.terraFile.arrayBuffer()),data)
const {unpack}=await import('./check-parser.mjs')
for(const name of ['Powai','Powai-Lifts','Powai-Corridors']){
 const pkg=await unpack(new Blob([readFileSync('Share/'+name+'.ply')]))
 assert.equal(pkg.settings.focalMM,26)
 assert.equal(pkg.fields.length,7340032)
 for(const [filename,blob] of Object.entries(pkg.assets)){
  assert.deepEqual(Buffer.from(await blob.arrayBuffer()),readFileSync(filename))
 }
 console.log(name,Object.keys(pkg.assets))
}
await assert.rejects(unpack(new Blob([data.subarray(0,-1)])))
