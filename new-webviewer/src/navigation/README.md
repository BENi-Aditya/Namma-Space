# Indoor navigation

Renderer-independent. Input is the collision world, output is camera positions.

- `navgrid.ts`: walkable cells from the collision world (one level per x,z).
- `pathfinding.ts`: A* with wall-distance cost, then line-of-walk smoothing.
- `follower.ts`: accelerate, cruise, brake.
- `poi.ts`: location format, validation, search. No data is built in.

`engine/NavigationController.ts` connects these to the camera. Not yet done: multiple
storeys, stairs between levels as separate floors, routing by `Poi.level`.
