// hashes.json
var hashes_default = ["1f6cb6d7cdc17878bbb81e52fbcfd832887269fe96202097be85d7c4fc438ecb", "e4ae2ab16996677e9ae243c2964c925b4dd82e345f0ae7a2da813a36a6d637da", "b9b1a49c0fbcde2b1ce8260fb19a3958b0c44928f38ee3c8bdee45a3cc8fc373"];

// package.js
async function unpack(file) {
  const h = new TextDecoder().decode(await file.slice(0, 1024).arrayBuffer());
  const end = h.indexOf("end_header\n") + 11;
  const n = Number(h.match(/element vertex (\d+)/)?.[1]), f = Number(h.match(/element face (\d+)/)?.[1]);
  if (!h.startsWith("ply\nformat binary_little_endian 1.0\ncomment TerraSpace Powai 4\n") || end < 12 || n !== 3 * f || n > 2e6 || file.size > 64e6) throw Error("Select a Terra Space Powai PLY export.");
  const offset = end + 15 * n + 13 * f;
  const size = new DataView(await file.slice(offset, offset + 4).arrayBuffer()).getUint32(0, true);
  if (offset + 4 + size !== file.size) throw Error("Incomplete PLY. Copy the original export again.");
  const payload = file.slice(offset + 4);
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", await payload.arrayBuffer())), (v) => v.toString(16).padStart(2, "0")).join("");
  if (!hashes_default.includes(hash)) throw Error("This PLY is damaged or requires a different Terra Space viewer version.");
  const raw = await new Response(payload.stream().pipeThrough(new DecompressionStream("deflate"))).arrayBuffer();
  let j = 4 + new DataView(raw).getUint32(0, true);
  const settings = JSON.parse(new TextDecoder().decode(raw.slice(4, j)));
  const assets = {};
  for (const [name, length] of Object.entries(settings.rooms)) {
    assets[name] = new Blob([raw.slice(j, j + length)], { type: "model/gltf-binary" });
    j += length;
  }
  return { assets, settings, fields: new Uint8Array(raw, j) };
}
export {
  unpack
};
