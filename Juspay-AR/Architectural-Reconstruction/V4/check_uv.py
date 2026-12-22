"""Check the uncompressed, unindexed GLBs used by the Powai viewer. Standard Python 3."""
import json
import math
import struct
from pathlib import Path

def check(path):
    raw = path.read_bytes()
    magic, version, size, length, tag = struct.unpack_from("<4sIII4s", raw)
    assert (magic, version, size, tag) == (b"glTF", 2, len(raw), b"JSON")
    doc = json.loads(raw[20:20+length])
    start = 28 + length
    mapped = displaced = vertices = 0
    for mesh in doc["meshes"]:
        for prim in mesh["primitives"]:
            attrs = prim["attributes"]
            uv = doc["accessors"][attrs["TEXCOORD_0"]]
            pos = doc["accessors"][attrs["POSITION"]]
            assert uv["type"] == "VEC2" and uv["componentType"] == 5126
            assert uv["count"] == pos["count"] > 0
            view = doc["bufferViews"][uv["bufferView"]]
            assert view.get("byteStride", 8) == 8
            off = start + view.get("byteOffset", 0) + uv.get("byteOffset", 0)
            end = off + uv["count"] * 8
            assert end <= start + view.get("byteOffset", 0) + view["byteLength"] <= len(raw)
            assert all(math.isfinite(v) for (v,) in struct.iter_unpack("<f", raw[off:end]))
            vertices += uv["count"]
            mat = doc["materials"][prim["material"]]["pbrMetallicRoughness"]
            if "baseColorTexture" in mat:
                idx = mat["baseColorTexture"]["index"]
                image = doc["images"][doc["textures"][idx]["source"]]
                assert "bufferView" in image
                mapped += 1
            displaced += bool(prim.get("extras", {}).get("displacementBaked"))
    print(path.name, "UV pairs", vertices, "textured primitives", mapped, "displaced", displaced)

if __name__ == "__main__":
    for name in ("Lifts.glb", "Office.glb"):
        check(Path(__file__).with_name(name))
