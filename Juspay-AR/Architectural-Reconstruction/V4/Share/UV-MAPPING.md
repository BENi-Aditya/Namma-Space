# How we UV-mapped Powai

**Namma Space · Lift lobby and Hall & corridors · V4**

A photo of a corridor already contains perspective. If we paste that photo onto a wall, the 3D camera applies perspective a second time. A rectangular poster becomes a trapezoid and its lettering stretches. We solved that problem in two stages. First we made a front-facing image of each surface. Then we assigned each corner of the 3D surface a position in that image.

> **See it yourself.** Open **Powai-Walkthrough.html** in Edge or Chrome. Select **Hall & corridors → Locations → Juspay**. Drag to change the viewing angle. The lettering stays attached to the surface because the texture coordinates belong to the mesh.

## 01 · From phone footage to a flat texture

We built architectural geometry from estimated dimensions and selected reference frames by hand. The texture code uses two approaches.

| Surface | Source and processing | Output |
|---|---|---|
| Lift lobby travertine | Four corners in the 60 s frame, perspective correction | 1024 × 900 JPEG |
| Boxers artwork | 33 s reference, with 36 s and 42 s frames for coverage | 1500 × 1200 JPEG |
| Juspay lettering | 171 s frame, perspective correction, colour cleanup and a brightness-derived alpha mask | 530 × 272 PNG |
| Carpet | 368 s frame, perspective correction and a brightness adjustment | 1856 × 1700 JPEG |

For a flat surface, we marked corners in **top-left, top-right, bottom-right, bottom-left** order. OpenCV computed a homography, a transform that maps those four points to a rectangle. Our 640-pixel-wide reference images correspond to 2816-pixel-wide frames, so the source coordinates scale by **2816 / 640 = 4.4**.

This example follows the lift lobby crop in `V3/model.py`. It requires the original extracted frame.

```python
import cv2 as cv
import numpy as np

frame = cv.imread("V2/Lift/frames/60.0_2816.jpg")
corners = np.float32([(278, 73), (535, 99), (568, 351), (265, 352)]) * 4.4
target = np.float32([(0, 0), (1024, 0), (1024, 900), (0, 900)])
H = cv.getPerspectiveTransform(corners, target)
image = cv.warpPerspective(frame, H, (1024, 900), flags=cv.INTER_CUBIC)
cv.imwrite("Travertine.jpg", image)
```

For partially visible artwork, we matched SIFT features across frames with FLANN, filtered ambiguous matches using a 0.74 distance ratio and estimated a homography with USAC_MAGSAC. We aligned each extra frame to the reference before rectification. Overlapping pixels helped match brightness per colour channel. We reduced the weight near image edges, favoured the reference and inpainted any remaining holes. Those filled areas are estimates.

## 02 · From flat texture to 3D surface

**U** is the horizontal position in the image. **V** is the vertical position. Each triangle corner carries a pair of values. The renderer interpolates those pairs across the triangle to decide which pixels to sample.

The exporter works in object-local coordinates before placing the object in the room. For a box with width `w`, depth `d`, height `h`, local vertex `(x,y,z)` and face normal `N`, the default projection is:

```python
u = y / d if abs(N[0]) > 0.8 else x / w
v = y / d if abs(N[2]) > 0.8 else z / h
U, V = u + 0.5, 0.5 - v
```

A front wall uses X and Z, a side wall uses Y and Z, and a floor uses X and Y. For a front panel, the top-left vertex at `x = -w/2, z = h/2` maps to `(0, 0)`. The bottom-right maps to `(1, 1)`. The camera can move without changing those coordinates.

### Why the carpet keeps its scale

A single image stretched across the whole hall would make the pattern too large. We set repeat distances in model metres before applying the same centring and V flip.

| Material | Horizontal coordinate | Vertical coordinate |
|---|---|---|
| Carpet | x / 1.26 | y / 1.16 |
| Cross | y / 1.42 | x / 1.90 |
| Oak | x / 0.96 | z / 1.36 |

Coordinates can extend beyond 0–1. The viewer uses mirrored repeats along both axes, sRGB colour, `flipY = false` and anisotropy 4. Mirroring reduces abrupt seams but may reveal repeated patterns. Text and logos need their own fitted surfaces.

### A curved exception

The fire extinguisher label bends around a cylinder. We traced five pairs of points along the label edges and interpolated them with a cubic spline. OpenCV remapped the curved print to a 440 × 364 image. A separate strip of geometry samples 45 angles from −1.16 to 1.21 radians. U advances across the arc and V runs vertically. This keeps the print from stretching at the sides like a flat projection would.

## 03 · Keeping the texture aligned after displacement

V4 subdivides selected porcelain and carpet top faces. For each original top face we fit an affine transform from its six triangle vertices with least squares, using rows of `[x, y, 1]` to predict `[U, V]`. We apply that transform to every new grid vertex. Height changes Z, while the UV calculation still uses X and Y.

The configured displacement scales are **0.34 mm for tile** and **1.8 mm for carpet**. The effect fades over the outer 55 mm. Normals are recomputed from the height gradients. These are rendering choices, not measurements of the actual floor.

## 04 · What travels inside the PLY

The GLB meshes store UVs in `TEXCOORD_0` alongside positions and normals. Material references point to embedded images. The portable PLY has two layers.

- The standard triangle mesh carries RGB sampled at vertices. A generic viewer can show this simpler representation.
- A custom `terra_scene` element carries compressed GLB data, light fields and viewer settings. Terra Space reads this section to recover full textures. Saving through a generic PLY editor may discard it.

Use **Terra-Space.html → Import models → Powai.ply** for both spaces. The matching viewer checks the embedded payload against its supported exports. A custom rebuild that changes the payload also needs a rebuilt viewer with the updated hashes.

## 05 · Check the result

Run these commands in PowerShell from the repository root. The first check needs Python 3 and the second uses a recent Node.js runtime.

```powershell
cd Juspay-AR/Architectural-Reconstruction/V4
py -3 check_uv.py
node check.mjs
```

| Export | UV pairs | Primitives with image textures | Displaced primitives |
|---|---:|---:|---:|
| Lifts.glb | 251,370 | 23 | 1 |
| Office.glb | 376,974 | 33 | 4 |

These counts cover stored mesh primitives before scene instancing. The Python check verifies matching position and UV counts, finite coordinates and embedded base-colour images. The Node check compares the unpacked GLBs with their source files. Visual inspection still matters for mirrored text, seams and scale.

## Source guide

All paths below are relative to `Juspay-AR/Architectural-Reconstruction/`. The shared ZIP runs offline. Recreating the original crops requires the local source frames, which are excluded from the public repository.

| File | Look here for |
|---|---|
| `04_Textures/manifest.json` | Timestamps, corners, output sizes and gains |
| `04_Textures/align.py` and `bake.py` | Frame matching, warping, blending and alpha extraction |
| `03_Geometry/export.py` | Face projection, repeat scales and GLB attributes |
| `V3/model.py` | Lift crops, material assignments and the cylinder UV override |
| `V4/export.py` | Displacement, UV transfer and PLY packaging |
| `V4/load.js` and `package.js` | Texture sampling and unpacking |
