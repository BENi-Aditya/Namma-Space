# Spatial boundaries and collision

Renderer-independent. Splats are never used as collision geometry.

- `types.ts`: triangle soup with a category per triangle; the floor-plan format.
- `glb.ts` / `plan.ts`: the two geometry sources, both producing the same triangle soup.
- `bvh.ts`, `collision.ts`: ray / box queries, sphere sweep with sliding, walking constraint
  (plugs into `camera/constraints.ts`).
- `floorDetect.ts`: floor / ceiling height and tilt suggestion only.

To add automatic geometry generation later, produce a `SpatialMesh` or a `FloorPlan`;
nothing downstream needs to change. See the root README for authoring.
