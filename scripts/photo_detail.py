"""Bake signed RGB detail from registered, undistorted training views into PLY row order."""
import argparse
import hashlib
import os
from pathlib import Path

os.environ["OPENBLAS_NUM_THREADS"] = "1"
import numpy as np
from PIL import Image, ImageFilter


def bake(model, scene, images, step):
    with model.open("rb") as stream:
        header = stream.read(65536).split(b"end_header\n")[0]
    lines = header.decode().splitlines()
    props = [line.split()[-1] for line in lines if line.startswith("property float ")]
    count = int(next(line.split()[-1] for line in lines if line.startswith("element vertex ")))
    if "format binary_little_endian 1.0" not in lines or model.stat().st_size != len(header)+11+4*count*len(props):
        raise ValueError("Expected a float32 Gaussian PLY")
    data = np.memmap(model, mode="r", dtype="<f4", offset=len(header)+11, shape=(count,len(props)))
    xyz = np.ascontiguousarray(data[:, [props.index(k) for k in "xyz"]])
    base = (data[:, [props.index(f"f_dc_{i}") for i in range(3)]] * .28209479 + .5) * 255
    opaque = data[:,props.index("opacity")] > -4
    poses = np.load(scene, allow_pickle=False)
    names, views, intrinsics = poses["names"], poses["w2c"], poses["K"]
    total = np.zeros((count,3),np.float32)
    square = np.zeros_like(total)
    weights = np.zeros(count,np.float32)
    seen = np.zeros(count,np.int32)
    errors = []
    for i in range(1, len(names), step):
        path = (images / str(names[i])).resolve()
        if not path.is_relative_to(images.resolve()):
            raise ValueError("Invalid frame path")
        with Image.open(path) as source:
            image = source.convert("RGB")
        w,h = image.size
        K = intrinsics[i] if intrinsics.ndim == 3 else intrinsics
        projection = (K @ views[i,:3]).astype(np.float32)
        u,v,z = (projection[:,:3] @ xyz.T) + projection[:,3,None]
        rows = np.flatnonzero((z>.001)&(u>z)&(v>z)&(u<(w-1)*z)&(v<(h-1)*z)&opaque)
        if len(rows)<100:
            continue
        depth = z[rows]
        x,y = np.rint(u[rows]/depth).astype(int), np.rint(v[rows]/depth).astype(int)
        # Depth buffer at one cell per 10x10 pixels. Ignore points behind another surface.
        cell = y//10*((w+9)//10)+x//10
        front = np.full(((h+9)//10)*((w+9)//10),np.inf,np.float32)
        np.minimum.at(front,cell,depth)
        mask = depth <= 1.045*front[cell]
        rows,x,y = rows[mask],x[mask],y[mask]
        rgb = np.asarray(image)[y,x].astype(np.float32)
        low = np.asarray(image.filter(ImageFilter.BoxBlur(3)))[y,x]
        diff = rgb-base[rows]
        error = np.abs(diff).mean(1)
        control = np.abs(np.asarray(image)[y,(x+48)%w].astype(np.float32)-base[rows]).mean(1)
        if np.median(control)-np.median(error)<3 or np.median(error)>35:
            continue
        errors.append(float(np.median(error)))
        # Prefer nearby views. Suppress exposure changes, moving objects and bad poses.
        weight = np.maximum(0,1-error/55)**2 / np.maximum(depth[mask],.3)
        detail = (.55*diff + .95*(rgb-low)).clip(-48,48)
        total[rows] += weight[:,None]*detail
        square[rows] += weight[:,None]*detail**2
        weights[rows] += weight
        seen[rows] += error<40
        if (i-1)//step % 25 == 0:
            print(i, len(rows), round(errors[-1],1), flush=True)
    denom = np.maximum(weights[:,None],1e-8)
    mean = total/denom
    variance = np.maximum(square/denom-mean**2,0).mean(1)
    valid = (seen>=2)&(variance<400)
    print(len(errors), valid.mean(),flush=True)
    if not errors or np.median(errors)>35 or valid.mean()<.1:
        raise ValueError("Insufficient registered photo support")
    result = np.rint(mean/(1+variance[:,None]/400)).astype(np.int8)
    result[~valid] = 0
    out = model.with_suffix(".detail")
    temp = out.with_suffix(".detail.tmp")
    with temp.open("wb") as f:
        f.write(b"NSD1")
        f.write(hashlib.sha256(xyz.tobytes()).digest())
        result.tofile(f)
    temp.replace(out)
    print("frames",len(errors),"supported",valid.sum(),"nonzero",np.any(result,axis=1).sum(),"median error",np.median(errors))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("model","scene","images"):
        parser.add_argument(key,type=Path)
    parser.add_argument("--step",type=int,default=13)
    bake(**vars(parser.parse_args()))
