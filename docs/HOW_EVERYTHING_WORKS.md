# How everything works

The complete guide to this project: Namma Space, shown on the website as Terra Space. It follows one phone video from the moment it is filmed until a visitor is being guided through a whole college in a browser, and explains the technology and the algorithms at every step.

It was written from the code, not from plans. Where something has a limit, the limit is stated.

**If you only have five minutes**, read sections 1, 2 and 9. Section 9 is the one about finding the way, including Dijkstra's algorithm with a real example from your college.

## Contents

1. [What this project does](#1-what-this-project-does)
2. [The whole journey on one page](#2-the-whole-journey-on-one-page)
3. [From video to 3D model](#3-from-video-to-3d-model)
4. [What a Gaussian splat is](#4-what-a-gaussian-splat-is)
5. [How a video travels through the system](#5-how-a-video-travels-through-the-system)
6. [The viewer](#6-the-viewer)
7. [Walking without going through walls](#7-walking-without-going-through-walls)
8. [Automate: how the computer finds the floor and walls](#8-automate-how-the-computer-finds-the-floor-and-walls)
9. [Finding the way: A*, Dijkstra and the rest](#9-finding-the-way-a-dijkstra-and-the-rest)
10. [Points of interest (POIs)](#10-points-of-interest-pois)
11. [Cleaning a model](#11-cleaning-a-model)
12. [The Super Editor](#12-the-super-editor)
13. [The designed 3D college](#13-the-designed-3d-college)
14. [Visiting the building](#14-visiting-the-building)
15. [The Space Concierge](#15-the-space-concierge)
16. [Live 3D navigation on a phone (AR)](#16-live-3d-navigation-on-a-phone-ar)
17. [The website, the server and security](#17-the-website-the-server-and-security)
18. [Publishing to the internet](#18-publishing-to-the-internet)
19. [Where everything is stored](#19-where-everything-is-stored)
20. [Every algorithm in one table](#20-every-algorithm-in-one-table)
21. [The technology list](#21-the-technology-list)
22. [Tests](#22-tests)
23. [Honest limits](#23-honest-limits)
24. [Running it](#24-running-it)
25. [Words explained](#25-words-explained)

---

## 1. What this project does

You film a room with a phone. The system turns that video into a photorealistic 3D model that anyone can walk through in a web browser, with nothing to install.

On top of that it can:

- work out by itself where the floor, walls and furniture are, so visitors cannot walk through them
- mark places (POIs) and guide visitors to them, with a map and "turn left, 9 m"
- join many separate room scans into one building with floors, doors and lifts
- show that building as a clean, designed 3D model before anyone goes inside
- answer questions such as "where can I sit and relax?" and take the visitor there
- follow a real person's movement with an Android phone and guide them through the real building

The main example is the **New SAC** (the New Student Activity Centre at IIT Bombay): six separately filmed rooms, joined into one building. Reception, the Lobby and the Auditorium are on its ground floor. The other three rooms were placed on upper floors by us, to show how a building is put together.

## 2. The whole journey on one page

```
 1. FILM          Phone video of a room
        |
 2. FRAMES        Pick still pictures from the video (FFmpeg / OpenCV)
        |
 3. CAMERAS       Work out where the phone was for each picture (COLMAP)
        |
 4. TRAIN         Grow about a million coloured blobs until they look
        |         like the pictures (Splatfacto on a GPU)
        |
 5. EXPORT        One file: splat.ply, about 200 to 750 MB
        |
 6. LIBRARY       models.json lists it; the website shows a card
        |
 7. MODEL EDITOR  Level it, crop it, clean it, run Automate, add POIs
        |
 8. SUPER EDITOR  Place rooms on floors, join their doors, publish
        |
 9. VISIT         Whole building first, then walk, ask, be guided
```

Each step uses the result of the one before it, and no step changes the original file.

| Step | Where it runs |
|---|---|
| Training | A GPU server, reached over SSH |
| Uploads, saving, Automate | A Python server on the laptop |
| Everything a visitor sees | The visitor's own browser |
| The public site | Vercel, as plain files with no server behind them |

## 3. From video to 3D model

The main script is [`scripts/pipeline/reconstruct.py`](../scripts/pipeline/reconstruct.py).

### 3.1 Picking the pictures

A video is thousands of nearly identical pictures. Training needs a few hundred good ones. There are three ways to choose them:

| Method | Used for | How it chooses |
|---|---|---|
| Evenly spaced | Preview and Balanced | Asks Nerfstudio for about 300 frames |
| [`select_frames_opencv.py`](../scripts/pipeline/select_frames_opencv.py) | Best | Sharp frames that overlap the previous one |
| [`select_sharpest_windows.py`](../scripts/pipeline/select_sharpest_windows.py) | Shaky video, by hand | The sharpest frame in every 0.7 seconds |

**How sharpness is measured.** The picture is made grey, then a Laplacian filter is applied. It reacts strongly to edges. If the result varies a lot (high variance), there are many crisp edges and the picture is sharp. A blurred picture scores low.

**How overlap is measured.** ORB finds up to 2,500 distinctive corners in each picture and describes each with a short code. Codes from two pictures are compared. A match is kept only if it is clearly better than the second-best match (Lowe's ratio test, 0.75). RANSAC then tests whether the matches agree on one consistent movement. A frame is kept when:

- at least 20 matches remain
- at least 20% of them agree
- the picture moved between 5 and 120 pixels (measured at 960 x 540)

So two kept frames always see some of the same things, but are never copies. If nothing matches for 8 seconds, the selector starts again from the sharpest frame it saw, instead of giving up.

**Why the third method exists.** On a shaky 8-minute video, the overlap method lost track and kept only 145 of 2,172 candidates. Cutting the video into short windows and keeping the sharpest of each gives even coverage, whatever the shaking.

### 3.2 Finding where the camera was (COLMAP)

A picture does not say where it was taken. COLMAP works it out. This is called **structure from motion**:

1. Find distinctive points in every picture.
2. Match the same point across different pictures.
3. From the matches, work out how the camera must have moved.
4. Where two cameras see the same point, draw a line from each. Where the lines cross is the point's 3D position (triangulation).
5. Adjust every camera and every point together until the errors are smallest (bundle adjustment).

The result is a position and direction for each picture, plus a rough cloud of 3D points.

Two matching strategies are used:

- **Sequential**: compare each picture with its neighbours in time. Fast. The normal choice.
- **Exhaustive**: compare every picture with every other. Slow but robust. On the shaky video this raised the solved cameras from 19% to 50.8%.

The log line to look at is *"COLMAP found poses for NN% of the images"*. Above about 85% is good. Below about 50%, film again. The website's pipeline refuses to train with fewer than 20 solved pictures.

### 3.3 Training

Training uses **Splatfacto**, Nerfstudio's version of 3D Gaussian Splatting:

1. Put a small coloured blob at each rough 3D point.
2. Pick one of the pictures. Draw the blobs as seen from that picture's camera.
3. Compare the drawing with the real picture.
4. Change every blob slightly so the drawing gets closer to the picture (gradient descent).
5. Every so often, split or copy blobs where detail is missing, and delete ones that are almost invisible.
6. Repeat thousands of times.

The comparison mixes two measures: the plain difference of each pixel, and a structural score (SSIM) that notices blur and lost texture.

| Preset | Steps | GPU time limit |
|---|---|---|
| Preview | 1,000 | 30 minutes |
| Balanced | 7,000 | 90 minutes |
| Best | 50,000 | 240 minutes |

"Best" also uses tuned settings: a lower threshold for splitting blobs (0.0002, more detail), a lower cut-off for deleting faint ones (0.005), and no more splitting after five sixths of the steps, so the rest is spent polishing.

**Why a special GPU is needed.** Splatfacto's drawing code is written for NVIDIA's CUDA. On a Mac, the project can instead train **Nerfacto**, a neural radiance field. That one is exported as a coloured point cloud, which is useful but not photorealistic.

## 4. What a Gaussian splat is

Older 3D models are made of triangles with pictures stuck on them. A splat model has no surfaces at all. It is a huge collection of soft, coloured, see-through ellipsoids. Seen together, they look like a photograph.

Each splat stores 62 numbers, which is 248 bytes:

| Numbers | Meaning |
|---|---|
| `x y z` | Where it is |
| `nx ny nz` | Unused by splats, kept for the file format |
| `f_dc_0..2` | Its basic colour |
| `f_rest_0..44` | How its colour changes with the direction you look from |
| `opacity` | How solid it is |
| `scale_0..2` | Its size along three axes |
| `rot_0..3` | How it is turned (a quaternion) |

A few are stored in a form that is easier to train, so code must convert them:

```
real opacity = 1 / (1 + e^(-opacity))        always between 0 and 1
real size    = e^(scale)                     always positive
base colour  = 0.5 + 0.2821 x f_dc
```

**The shape.** A splat is strongest in the middle and fades smoothly outwards, following a bell curve. Its shape matrix is `S = R x D x D^T x R^T`: stretch by the sizes `D`, then turn by the rotation `R`.

**The colour.** The 45 extra colour numbers are *spherical harmonics*. They are what make a shiny floor or a window look right as you move.

**Drawing.** For every frame the graphics card:

1. flattens each 3D blob into a 2D ellipse on the screen
2. sorts the blobs by distance
3. blends them: each one adds its colour, times its opacity, times whatever light the blobs in front let through

```
pixel colour = sum of  colour_i x opacity_i x (1 - opacity_1) x (1 - opacity_2) ... x (1 - opacity_(i-1))
```

**What this means for the rest of the project.** A splat file has no idea what a "wall" or a "floor" is. It is only blobs. That is why sections 7 and 8 exist: walls, floors and rooms have to be worked out from where solid-looking blobs are.

The rooms of the college, for scale:

| Room | Splats | File |
|---|---|---|
| Reception | 2,999,539 | 744 MB |
| Auditorium | 2,999,714 | 744 MB |
| Lobby | 2,397,786 | 595 MB |
| Scaler Innovation Lab | 1,652,844 | 410 MB |
| Living Room | 1,032,828 | 256 MB |
| Seminar Hall | 853,567 | 212 MB |

## 5. How a video travels through the system

This is what happens behind the "Create from video" page.

```
 Browser  --pieces-->  Laptop server  --2 MB pieces, 8 at once-->  GPU server
                             |                                          |
                             |  <---- state.json and log, every 4 s ----|
                             |  <---------------- splat.ply ------------|
                             v
                      Added to the library
```

1. **Upload.** The browser sends the video in pieces. Each request says how far it has got, and the server answers with how much it really has. A dropped connection costs one piece, not the whole video.
2. **Checks.** Up to 3 GB, at least 5 seconds, a real video stream (checked with `ffprobe`), enough disk space. A SHA-256 fingerprint spots the same video being sent twice.
3. **To the GPU server.** [`remote_gpu.py`](../scripts/remote_gpu.py) copies it over SSH, retrying each piece up to 8 times.
4. **The job runs detached.** [`runner.py`](../scripts/gpu/runner.py) keeps going even if the laptop goes offline. Cameras are solved on the CPU. Only training waits for the shared GPU.
5. **Progress.** The runner writes what it is really doing to `state.json`. The laptop reads it every 4 seconds. Nothing on the progress page is simulated.
6. **Back home.** The finished file is checked, downloaded and added to the library.

The stages you see are: queued, sending, frames, cameras, waiting for GPU, training, exporting, validating, downloading, registering, completed.

**Retry is careful.** If the job is still running on the server, the laptop reconnects to it. If the video already arrived, it is not sent again.

## 6. The viewer

The viewer is in [`new-webviewer/`](../new-webviewer/): React and TypeScript, with PlayCanvas's `supersplat-viewer` doing the actual splat drawing. The project does not write its own splat renderer. It controls that one, and adds walking, maps, routes and editing.

### 6.1 The parts

| Part | File | Job |
|---|---|---|
| `ViewerSession` | `engine/ViewerSession.ts` | The boss: loads a scene and connects everything |
| `SplatRenderer` | `engine/SplatRenderer.ts` | Talks to the PlayCanvas renderer |
| `CameraController` | `camera/CameraController.ts` | Where the eye is and where it looks |
| `GeometryController` | `engine/GeometryController.ts` | The invisible floor and walls |
| `NavigationController` | `engine/NavigationController.ts` | Walking by click or keys |
| `Navigator` | `navigation/navigator.ts` | The route to a chosen place |
| `PoiController` | `pois/controller.ts` | The list of places |

React draws the buttons and panels. The parts that run 60 times a second (camera, collision, drawing) stay out of React, so the interface never slows the picture.

### 6.2 Which way is up

Tools disagree about which direction is "up". The viewer always uses Y as up, and turns each file to match:

| File | Up in the file |
|---|---|
| Nerfstudio exports (all of yours) | +Z |
| Original 3DGS and COLMAP files | -Y |
| `.spz` files | +Y |

Only a rotation is applied. The splats themselves are never moved or scaled, and POIs are stored in the file's own coordinates. So if you level a model later, its POIs stay on the right spots.

### 6.3 The camera

One formula covers both modes:

```
eye = anchor - (looking direction) x distance
```

- **Walkthrough**: distance is 0, so dragging turns your head.
- **Inspection**: distance is above 0, so dragging circles around the anchor.

Switching mode rewrites the same eye position in the other form, so the picture never jumps.

**Why it feels smooth.** Every value (position, turn, tilt, distance, lens) is driven by a *critically damped spring*. It moves towards its goal as fast as possible without overshooting. It is solved exactly rather than step by step, so it behaves the same at 30 or 144 frames per second. Normal movement settles in about 0.12 s, and bigger moves in about 0.7 s.

### 6.4 Opening view

If a model has no saved view, the viewer finds a good one. It makes a coarse grid of what is solid at eye height, measures how far each spot is from anything solid, prefers spots that are enclosed and central, and then looks down the longest open stretch.

### 6.5 Hiding the ceiling

In the overview the ceiling is lifted off so you can see in. This is done on the graphics card by a small shader that makes splats outside a box invisible. Nothing is deleted. Walking inside always shows every splat, because shiny floors are partly built from splats behind the surface.

### 6.6 Controls

| Input | Action |
|---|---|
| Drag | Look around |
| Click the floor | Walk there |
| `W A S D` | Walk; hold `Shift` to go faster |
| Wheel | Move forward and back |
| `Shift` + wheel | Zoom the lens |
| `O` | Switch between walkthrough and inspection |
| `R` | Back to the start view |
| `F`, `I`, `Esc` | Fullscreen, information, close (normal models) |
| `Enter`, `M` | Go through the door, whole building (building visits) |

## 7. Walking without going through walls

The splats are only a picture. Walking happens on a second, invisible model made of simple triangles labelled floor, wall, ceiling, obstacle or restricted.

### 7.1 Where the invisible model comes from

The viewer uses the first of these that exists:

1. A walkable map approved in **Automate**
2. A walkable map that came with the model
3. The model's own network of walkways
4. An automatic guess made in the browser (`spatial/autoFloor.ts`)

You can also draw a floor plan by hand, or import a `.glb` mesh. Drawn rooms are cut into triangles by **ear clipping**: repeatedly slice off a corner that has nothing inside it.

A walkable map is a grid of yes/no cells. To save space each cell is one bit, so 8 cells fit in a byte.

### 7.2 Making the floor fit

A scan's floor is often slightly sloped or offset. If the invisible floor sat below the visible one, every click would land too far away. So the viewer finds the densest horizontal layer in each of many small tiles and fits a plane through them with **iteratively reweighted least squares**. Table tops do not fit the plane, so they count for less each round until they no longer matter.

### 7.3 Collision

The visitor is a stack of spheres with eyes at 1.6 m, able to step up 0.35 m. The radius is 0.25 m on a hand-drawn plan, and 0.1 m on a model's walkable map, whose edges already keep clear of walls. In halls with narrow rows it is 0.07 m. For each movement (`spatial/collision.ts`):

1. Cut it into steps no longer than 0.4 of the radius.
2. After each step, find the nearest triangles.
3. If a sphere overlaps one, push it out sideways. Being pushed sideways is what makes you **slide along a wall** instead of sticking.
4. Fire a ray from the old position to the new one. If it hits anything, cancel the step. This guarantees nobody ever ends up on the far side of a wall.
5. Drop a ray to the floor. No floor there, or too big a step, and the move is refused.

**Making it fast: the BVH.** Testing thousands of triangles on every step would be slow. A *bounding volume hierarchy* puts triangles in boxes, those boxes in bigger boxes, and so on. If you miss the big box, you skip everything inside it. Ray hits use the Möller-Trumbore method.

### 7.4 Walking by clicking

A click becomes a ray into the scene. Where it meets the floor is the goal. A* (section 9) finds a path, and a `PathFollower` walks it: accelerating gently, and never going faster than it could still stop in the distance left.

```
top speed allowed = square root of (2 x braking x distance left)
```

Normal walking is 1.4 m/s, and 1.8 m/s inside a building visit.

### 7.5 The floor circles

Circles appear about 2 to 3 metres apart. They are placed by **farthest-point sampling**: keep adding a circle in the biggest gap, favouring the middle of open floor. They stay away from walls and furniture, and all of them can be reached.

## 8. Automate: how the computer finds the floor and walls

Automate reads the splats and builds a walkable map with no labels and no AI model. It is measurement, not recognition. The code is [`scripts/automation/analysis.py`](../scripts/automation/analysis.py).

It works on a top-down grid with cells of 10 cm.

| Stage | What it does | How |
|---|---|---|
| 1. Prepare | Reads position, opacity and size of each splat | NumPy |
| 2. Analyse | Finds the floor and the real-world scale | Histogram of heights, then a plane fit that ignores outliers |
| 3. Clean up | Marks fog and blobs outside the building | Density from above, and lines of sight |
| 4. Floor plan | Where floor was actually seen | Fills pinholes up to 40 cm |
| 5. Walkable | Where a person can stand | Floor, minus obstacles, minus a 10 cm margin |
| 6. Collision | Separate obstacles, with a guess at what each is | Connected components |
| 7. Rooms | Splits the space where it narrows | Distance transform |
| 8. Graph | A network of reachable points | Nodes every 1.2 m, joined where the line is clear |
| 9. Validate | Lists anything suspicious | Checks against your POIs |

The important ideas:

**Finding the floor.** Count how many solid splats lie at each height. Floors and ceilings are large and flat, so they show up as tall spikes. The floor is the strongest spike in the lower two thirds. A plane is then fitted, dropping points that disagree and refitting, 8 times.

**Finding the scale.** A scan has no metres in it. The scale comes from the best evidence available: the eye height saved with an existing map, then an assumed 2.9 m ceiling, then the start view being 1.6 m above the floor. The result says which one was used and how far to trust it.

**Finding obstacles.** Add up the opacity of small, solid splats between 0.3 m and 1.6 m above the floor. A cell with enough of them is blocked. Lone cells are treated as floating noise.

**Closing leaks.** Where a wall was scanned thinly, a gap may appear. The free area is first shrunk by 30 cm, so thin leaks close. The part joined to the start is kept, then grown back.

**Finding rooms.** The distance transform gives each cell its distance to the nearest obstacle. Where that is above 60 cm you are in the middle of a room. Each such core is a room. The cores grow until they touch, and the line where two meet is a doorway.

**Sloping halls.** An auditorium floor rises in steps, so one plane does not fit. Automate then follows the lowest solid layer in half-metre patches, smooths it, and measures every height from the local floor.

**Guessing what an obstacle is.** Under 1.3 m tall is called furniture. Long and tall is a wall. Anything else is a pillar or cabinet. These are guesses, and are marked for review when the evidence is weak.

### Accepting and going back

Nothing changes until you approve it. Each approval becomes a numbered version that is never overwritten. You can return to an earlier version, or to the built-in setup.

### Running with no server

On the public site there is no Python server. The **same Python files** run inside the visitor's browser through Pyodide (Python compiled to WebAssembly). Only 7 of the 62 numbers per splat are kept, so it fits in memory. The result stays in that visitor's browser.

## 9. Finding the way: A*, Dijkstra and the rest

There are two different questions, and each has its own algorithm:

| Question | Algorithm | Works on |
|---|---|---|
| "How do I walk across **this room** without hitting a table?" | **A\*** | A fine grid of floor cells |
| "Which **doors and lifts** do I take to reach another room?" | **Dijkstra** | A small network of doors |

Think of driving to another city. Dijkstra chooses the motorways. A* steers you around the car park.

### 9.1 The grid inside a room

[`navigation/navgrid.ts`](../new-webviewer/src/navigation/navgrid.ts) tests a grid of points: could a person stand here? Cells are half a body radius wide, or larger in a big room, with about 300,000 cells at most.

Each cell also stores its **clearance**: how many cells away the nearest obstacle is, up to 8. This comes from a *breadth-first search* that starts at every blocked cell at once and spreads outwards, like ripples.

### 9.2 A* inside a room

Code: [`navigation/pathfinding.ts`](../new-webviewer/src/navigation/pathfinding.ts).

A* explores cells in order of:

```
f = g + h

g = the real cost of getting to this cell so far
h = the least it could still cost to reach the goal
```

Because of `h`, the search leans towards the goal instead of spreading in every direction.

**The estimate `h`.** You can move in 8 directions. A straight step costs 1, a diagonal step costs 1.414. So the cheapest possible way between two cells is:

```
h = max(dx, dz) + 0.414 x min(dx, dz)        (the octile distance)
```

This never overestimates, and that is the condition that makes A* give the cheapest path.

**The cost of a step.** It is not only distance:

```
cost = step length x (1 + wall penalty + furniture penalty)

wall penalty      = 0.35 for every cell closer than 4 cells to a wall
furniture penalty = 3 where the scan shows furniture
```

So routes keep away from walls, and go around a table if there is any way to do so.

**Rules.** A diagonal step needs both neighbouring cells to be free, so a path never cuts a corner. A height change larger than one step is not allowed.

**A binary heap** always hands over the cheapest open cell quickly, without searching the whole list.

**Smoothing.** A grid path zigzags. From each point, the code looks for the farthest later point that can be reached in a straight line, and skips everything between. A shortcut is refused if it runs closer to walls, or through more furniture, than the part it replaces.

### 9.3 Ending beside the right side of a table

A POI may sit on a desk, where nobody can stand. If the target is more than 0.5 m from any floor, the code measures the walking distance from you to every cell, then picks the spot near the desk that is quickest for *you* to reach. This uses a simpler relative of Dijkstra that spreads outwards in waves and corrects distances as it goes.

### 9.4 Dijkstra across the building

Code: [`concierge/route.ts`](../new-webviewer/src/concierge/route.ts).

**The idea in plain words.** You are standing at a point with a map of doors. Dijkstra always asks: *"Of all the places I know how to reach, which is the cheapest?"* It goes there, marks it as finished, and looks at what can be reached from it. It repeats this until it has been everywhere. Because it always takes the cheapest next place, the first time it finishes a place it has found the best way there.

**The network.**

- **A node** is a door: a POI that is one side of a connection you made in the Super Editor.
- **A link** is "walk across this room to a door, then go through it".
- **The cost** is:

```
cost = metres from where I am to the door  +  the price of going through it
```

| Connection | Price, as if it were metres |
|---|---|
| Open passage | 1 |
| Door | 2 |
| Corridor | 3 |
| Lift | 12 |
| Stairs | 15 |

The prices make a lift "cost" about as much as a 12 metre walk, because waiting and riding take time. That is why a longer route on one floor can beat a shorter one that uses the lift twice.

**The steps.**

```
start with "where the visitor is", cost 0
look at every door in this room and write down the cost of going through it

repeat until nothing is left:
    take the cheapest place not finished yet
    mark it finished
    for every door in that room:
        new cost = cost so far + walk to that door + price of the door
        if this is cheaper than what was written down, replace it
              and remember which door we came from

to get the route: start at the destination and follow
"which door did I come from" backwards to the start
```

### 9.5 A real example: from the Auditorium stage to the Seminar Hall

These are the New SAC's real numbers, from its published file.

You stand on the Auditorium stage, at (6.1, 6.3) on the building plan. The only door out is at "Stage view", at (15.0, 9.3).

```
walk  = square root of ((15.0 - 6.1)^2 + (9.3 - 6.3)^2) = 9.4 m
door  = 2
total = 11.4      -> now in Reception, at its Auditorium door (-2.3, 0.4)
```

From there, Dijkstra prices every other door in Reception:

| Door in Reception | Walk | Price | Total so far | Leads to |
|---|---|---|---|---|
| Lobby 1 | 8.4 | 2 | 11.4 + 10.4 = **21.8** | Lobby |
| Lift Area | 9.5 | 12 | 11.4 + 21.5 = **32.9** | Seminar Hall, first floor |
| Resting Room | 11.3 | 12 | 11.4 + 23.3 = **34.7** | Living Room, third floor |
| Scaler Innovation Lab | 12.9 | 12 | 11.4 + 24.9 = **36.2** | Innovation Lab, second floor |

It then finishes places in order of cost:

| Order | Place finished | Cost |
|---|---|---|
| 1 | Reception, by the Auditorium door | 11.4 |
| 2 | Lobby | 21.8 |
| 3 | **Seminar Hall** | **32.9** |
| 4 | Living Room | 34.7 |
| 5 | Innovation Lab | 36.2 |

(The search also looks at walking straight back through each door, for example back into the Auditorium at 13.4. None of those gives a cheaper way, so they are left out of the table.)

Following the remembered doors backwards gives the answer, which the Concierge turns into words:

```
1. Head to Stage view
2. Go through the door, into Reception
3. Head to Lift Area
4. Take the lift to First Floor, into Seminar Hall
```

**Why this is always the cheapest.** No cost is ever negative. So when a place is the cheapest one left, any other way to it would have to pass through something that already costs more. It cannot be beaten.

**How fast it is.** This version scans a simple list to find the cheapest place, instead of using a heap. With `n` doors that is roughly `n x n` work. A building has tens of doors, not millions, so it takes well under a blink. It is worked out again as you move more than about 2 metres.

**Safety rules built in.**

- Only connections you made are used. If two rooms are not joined, it says so. It never guesses a door.
- Doors whose POI name says "Restricted" or "No entrance" are never used.
- One-way connections are only used in their own direction.

### 9.6 A* and Dijkstra compared

| | Dijkstra | A* |
|---|---|---|
| Looks at | The cheapest place so far | Cheapest so far **plus** the estimate to the goal |
| Finds | The best way to **everywhere** | The best way to **one** goal |
| Good when | Few places, many possible destinations | Many cells, one destination |
| Used here for | Doors, lifts, "nearest washroom", tours | Walking across a room |

A* with an estimate of zero *is* Dijkstra. Dijkstra is the right choice between rooms because one run gives the cost to every room, which is exactly what "nearest washroom" needs.

### 9.7 Both together

A trip from the Auditorium to the Seminar Hall:

1. **Dijkstra** gives the list of doors.
2. In the Auditorium, **A\*** finds the path to the "Stage view" door, around the seats.
3. You press Enter. Reception loads.
4. In Reception, **A\*** finds the path to the Lift Area.
5. You press Enter. The Seminar Hall loads. You have arrived.

### 9.8 Live directions

`Navigator` watches where you are:

- **The next instruction** comes from a point 1.5 m ahead on the route, compared with where you are looking. Under 25 degrees is "Go straight", under 60 is "Bear left", under 135 is "Turn left", more is "Turn around".
- **Leaving the route** by more than 0.6 m plans a new one.
- **Arriving** means being within 1.2 m.

### 9.9 Other searches

| Where | Method |
|---|---|
| Can every room be reached? (Super Editor checks) | Breadth-first search: fewest doors, ignoring distance |
| The order of tour stops | Nearest neighbour: always go to the closest stop left. Good, but not guaranteed to be the shortest tour |
| Is the Automate graph in one piece? | Union-find |

An older Dijkstra function, `graphRoute` in `library/convert.ts`, is still in the code but nothing uses it.

## 10. Points of interest (POIs)

A POI is a named spot: "Lift Area", "Ladies Washrooms", "Stage".

- **Placing one.** In the Model Editor, click on the picture. The viewer reads the depth of the splats under the mouse, so the POI lands on the visible surface and not behind it.
- **Storing it.** Saved in `apps/viewer/pois/<model>.json`, in the file's own coordinates.
- **Two people editing.** Each save says which version it started from. If someone else changed it meanwhile, the server refuses with "changed elsewhere" instead of overwriting. This is *optimistic locking*.
- **On the public site** there is no server to save to, so changes stay in that visitor's own browser.

POIs are made in one place only, the Model Editor. The Super Editor, the Concierge and the designed college all read the same list.

## 11. Cleaning a model

Scans contain "floaters": stray blobs in mid-air. There are three tools, and none of them changes the original file.

**Clean up floating splats.** Marks a splat for removal if it is too faint, too large, outside the room, or isolated. *Isolated* is found by dropping all splats into a 3D grid, joining neighbouring filled cells, and marking small separate groups. This runs in a background thread so the page stays responsive.

**Eraser brush.** You paint over a blob. The stroke is saved as *a shape seen from a viewpoint*, not as a list of splats, because the renderer reorders splats. The same stroke can then be shown, undone, and applied to a copy of the file. It erases through everything under the brush, so turn the view first, or tick "Keep small splats".

**Automate's outer blobs.** Hidden only in the overview (section 8).

Saving makes a new model in the library. The kept splats are copied byte for byte, so there is no loss of quality.

## 12. The Super Editor

This joins separate scans into one building. It opens at `super-editor.html`.

### 12.1 What a building is

A small text file. It contains no 3D data, only references:

- **Floors**: a name, a height, and where visitors start on it
- **Placed rooms**: which model, where, how it is turned, tilted and scaled
- **Connections**: this POI in this room leads to that POI in that room
- **Visitor information**: descriptions and other names

Because it only points to the models, the original scans are never touched, and improving a model improves every building that uses it.

### 12.2 Measuring a room

When a model is first used, the server measures it once ([`scripts/buildings.py`](../scripts/buildings.py)) and saves the real size, the outline, a picture from above and a light 45,000 point version. It reads at most 1.5 million splats, spread evenly, straight from disk, so it does not need much memory.

### 12.3 Three coordinate systems

```
 FILE    the model's own numbers. POIs live here.
   |     turn upright, subtract the centre, divide by units per metre
   v
 LOCAL   metres from the middle of the room's floor
   |     scale, rotate, move
   v
 PLAN    metres in the building, seen from above
```

The last step, for a room at `(X, Y)` turned by `a` and scaled by `s`:

```
plan x = X + s x (x cos a - y sin a)
plan y = Y + s x (x sin a + y cos a)
```

Every part of the system (the plan, the 3D building, the small map, the routes) uses these same functions, so they always agree.

### 12.4 Tools

- Drag, rotate, scale, tilt, duplicate, hide and lock rooms
- Snapping: edges and middles line up with neighbouring rooms, with guide lines
- **Connect**: click one POI, then another. The type (door, lift, stairs) is suggested from the names and floors
- Undo and redo. One drag is one undo step
- A live list of problems: missing models, unreachable rooms, doors that lead nowhere
- **Preview** and **Publish**

### 12.5 Saving

Changes are saved about 0.7 s after you stop, both in the browser and on the server. If the same building is open in two windows, the second save is refused and you choose which to keep.

Drafts and published copies are separate files. Visitors only see what was published.

## 13. The designed 3D college

The whole-building view is not made of scans. It is an architect's model that the code builds by itself, in about a third of a second, so it appears at once while no scan is loaded.

### 13.1 From a ragged scan to clean walls

Code: [`building/shape.ts`](../new-webviewer/src/building/shape.ts). A scan's outline is jagged.

1. Draw the outline on a 25 cm grid.
2. Remove thin spikes, then fill small nicks (morphological opening and closing).
3. Trace the edge.
4. Find the direction of the walls: try every angle from -45 to 45 degrees and see at which one the edge points stack up into the fewest lines.
5. If the room nearly fills a rectangle, make it a rectangle.
6. Otherwise simplify the line (Ramer-Douglas-Peucker) and snap the walls to right angles.
7. A hall that widens evenly to both sides is kept as a fan, with the narrow end as the stage.

### 13.2 Furniture from your POIs

Code: [`building/maquette.ts`](../new-webviewer/src/building/maquette.ts) and `furniture.ts`.

- Each POI becomes an object near its real position: "Reception" a desk, "Gredo Vending Machine" a vending machine, "Robotics Lab" a robot arm, "Meeting room" a table with chairs.
- Halls get a stage, a screen and rising rows of seats. The stage end comes from the "Stage" POIs, or from the narrow end of a fan.
- Other free space is filled to suit the kind of room. Every piece is checked so it stays inside the walls, off other furniture and out of doorways.
- Corridors are drawn **only** where you made a connection. Several simple shapes are tried, and the one that is short and does not cut through other rooms wins.
- A lift connection becomes a glass shaft between the two floors.

**What is real and what is not.** Room positions, sizes, shapes and connections are real. POI objects stand near the real spot. Trees, people, extra furniture and the exact path of corridors are decoration.

The "random" decoration uses a fixed seed taken from the building's id, so it looks the same on every visit.

### 13.3 Drawing it

Code: [`building/maquetteView.ts`](../new-webviewer/src/building/maquetteView.ts). Written directly in WebGL 2:

- **Sun shadows.** The floor is first drawn from the sun's point of view, keeping only distances. When drawing for real, a point is in shadow if the sun saw something nearer. 16 samples are averaged for soft edges.
- **Corner shading (ambient occlusion).** The floor is also drawn from straight above, keeping heights. Each point then checks 20 spots around it for taller things that block the sky. This is what gives it the look of a physical model.
- **Each floor is lit separately**, so lifting the first floor off does not darken the ground floor.
- Wood, tiles, carpet and grass are small formulas in the shader, not picture files.

Shadows are worked out once, because nothing inside a floor moves. That keeps it fast on a laptop.

### 13.4 The New SAC tower and the exploded view

Code: [`building/sac.ts`](../new-webviewer/src/building/sac.ts). A building can wear a real outside instead of open rooms and a garden. This one was modelled by hand from four views published by its architects, Somaya Sampat: the orange spiral stair, the orange cube with round windows, the set-back floor and the top block that juts out.

- **Every storey is made of three kinds of parts**: the skin (walls and windows), the stair, and the inside.
- **The exploded view** lifts the storeys apart while the skin fades and slides outwards. Storey height goes from 8 m to 21 m.
- **Closed**, the insides are not drawn at all, as nobody can see them.
- **The outside is lit as one object**, so the top block throws its shadow on the cube. Each floor inside has its own light.
- **Night** turns the sun down and lights most of the windows.
- **A slow graphics card** gets fewer pixels, so movement stays smooth.

It is drawn larger than life so that scanned rooms fit on its floors at their real size. The front and right side follow the architects' views. The back, the grounds, the furniture and the insides of floors 4 to 6 are our own design.

Turn it on for any building in the Super Editor: **Building**, **Outside**.

## 14. Visiting the building

1. **The whole building appears.** Only small files load: the building, the room outlines and the POIs.
2. **You choose a room.** The floors above lift away and the camera flies down while that one scan loads.
3. **The camera lands exactly** where you will stand, facing the same way, and the picture fades to the real scan.
4. **You walk.** Within 2.5 m of a connected door, **Enter** appears. Nothing changes until you press it.
5. **Enter** flies through the model to the next room and loads it.

**Only one scan is in memory at a time.** The old one is removed before the new one is loaded.

**Why going back is quick.** A 744 MB file can be too much for a laptop's memory. It is streamed straight to the browser's private disk storage (the Origin Private File System), then read from there. Returning to a room does not download it again.

**Arriving the right way round.** A door can have a view you set by hand. If not, the code looks in 48 directions over the walkable floor and faces you down the longest open stretch.

**Stuck on furniture.** If "Walk for me" stops moving for 1.5 seconds, you are placed at the door instead.

**On the screen**: the building map, then the floor map of this room below it, the Concierge on the right, and a blue line on the real floor when a route is active.

**Links that start somewhere.** `viewer.html?building=ID&start=seminar-hall` opens there. Make it a QR code with `python scripts/make_qr.py "<link>" <name>` and put it on a wall.

## 15. The Space Concierge

Visitors type what they want. The Concierge answers and can take them there.

**It is not a chatbot and uses no AI service.** It is a set of rules and a search over your building's own records, running in the page. It is free, private, works on the public site, and cannot invent a room. The cost is that it cannot hold an open conversation.

### 15.1 What it knows

`knowledge.ts` collects every room and POI with its floor, category, description and other names. One useful trick: the name on a door also becomes another name for the room behind it. Your Reception has a door called "Resting Room" that leads to the Living Room, so asking for the resting room finds the Living Room.

It also knows everyday words for kinds of places. "Tired", "relax" and "sofa" all mean a resting area. These only widen the search. They never add a place.

### 15.2 Understanding a question

`understand.ts` turns a sentence into a small form:

```
"Hey, I need to find the seminar hall. Can you take me there?"

  intent:  navigate          (from "take me")
  subject: seminar hall      (filler words removed)
  floor:   none
  from:    where I am
```

It recognises: go there, where is it, what is on this floor, nearest, from A to B, where am I, tours, stop, and questions about facts it does not have.

### 15.3 Scoring the matches

Each word you typed is compared with each place:

| Match | Points |
|---|---|
| The exact word | 20 |
| The word with a typing slip | 15 |
| The same kind of place | 14 |
| Mentioned in the description | 8 |
| The whole name matches | +60 |
| The name is part of the phrase, or the reverse | +30 |
| It is a room, not a POI | +6 |
| Its name says restricted | -12 |

Places with at least 55% of the best score are kept. If the best leads by 12 points, it is the answer. If not, it asks which one you meant.

**Typing slips** use *edit distance*: how many letters must be added, removed, changed or swapped to turn one word into another. Words of 5 to 7 letters may have one slip, and longer words two. The table is filled in by dynamic programming.

### 15.4 Answering

- **"Nearest"** sorts the matches by Dijkstra cost, not by straight-line distance, so a washroom through a wall does not win.
- **Facts it lacks** (opening hours, capacity, prices) get "the building's information does not include that".
- **Restricted places** are described, but it will not guide anyone there.
- **No connection** gets "navigation there is not set up yet".

Adding a description and "Also called" names in the Super Editor makes it noticeably better.

### 15.5 Tours

Tours are built from places that exist, are open and can be reached. The next stop is always the nearest one left. A tour can be paused, skipped forward or ended.

## 16. Live 3D navigation on a phone (AR)

Here the visitor walks in the **real** building, and the view moves with them. It needs an Android phone with ARCore, and Chrome. iPhones cannot do this in any browser.

The phone tracks its own movement with its camera and motion sensors, through WebXR. No GPS is used, as it does not work indoors.

### 16.1 Matching the phone to the model

The phone only knows "I moved 2 metres from where I started". Once, the visitor stands on a known spot and faces a shown direction. That fixes the link between the two worlds:

```
model position = scale x (rotate by angle) x phone position + offset
```

The angle and offset come from that one step. The scale comes from the model's walkable map. Walking between two known points can check the scale.

### 16.2 Keeping it steady

- **One Euro filter**: smooths strongly while you stand still and hardly at all while you move, so it neither shakes nor lags.
- **Jump detection**: moving faster than 4 m/s is impossible for a walker, so it is treated as a tracking error and reported, not followed.
- **Off-route patience**: you must be 1.5 m off for 2.5 seconds before a new route is planned, so small errors do not change your directions.
- **Fix position** re-aligns at a known point if it has drifted.

The camera follows on every frame. Directions update 10 times a second, so the phone keeps up.

It works on one floor of one model. It is separate from the building visit.

## 17. The website, the server and security

### 17.1 The pages

| Page | What it is |
|---|---|
| `index.html` | The opening page: film, features, links |
| `models.html` | The library |
| `viewer.html?model=ID` | Explore one model |
| `viewer.html?edit=1&model=ID` | Model Editor |
| `editor.html?model=ID` | Automate |
| `super-editor.html` | Super Editor |
| `viewer.html?building=ID` | Visit a building |
| `admin.html` | Create from video |

### 17.2 The server

The server is plain Python, using the standard library's web server. There is no database. Everything is saved as JSON files.

Files are written to a temporary name first, then swapped in, so a crash can never leave half a file. A lock file stops two saves from colliding.

| Address | Purpose |
|---|---|
| `GET /api/status` | Token, jobs, presets |
| `GET /api/models` | The library, with which files exist |
| `GET /api/buildings`, `/api/building`, `/api/space` | Buildings and measured rooms |
| `POST /api/buildings` | Save, publish, unpublish, delete |
| `POST /api/pois` | Save or delete a POI |
| `POST /api/view-state` | Save a model's view, levelling and crop |
| `POST /api/add-model`, `/api/rename`, `/api/erase-copy` | Library changes |
| `GET` and `POST /api/automation/...` | Automate |
| `POST /api/upload`, `/api/upload-chunk`, `/api/cancel`, `/api/retry` | Videos |
| `GET /api/log/<job>` | The live training log |

### 17.3 Two doors into the same house

| Port | For | Rules |
|---|---|---|
| 8080 | You, on this laptop | Everything allowed. Only answers to this computer |
| 8090 | The public, through a secure tunnel | Everything refused unless listed |

### 17.4 Protections

- **Default deny.** The public port has a list of files anyone may read. Anything not on it is refused, so a forgotten file stays private.
- **Password** for anything that changes something, compared in constant time. At most 8 tries a minute.
- **Signed sessions.** The sign-in cookie carries an HMAC signature, so it cannot be forged. It lasts 12 hours.
- **Page token.** Every change must carry a secret that only the real page has, so another website cannot act for you.
- **Paths are never built from user text.** Only ids already in the library become file names.
- **Training is reached only by SSH key.** The GPU server has no public port.
- **Secrets stay out of Git**, in `namma-space-project/.work/`.

## 18. Publishing to the internet

```
 git commit  -->  hook compresses the models into chunks
 git push    -->  GitHub Actions restores them, runs the tests, builds the site
             -->  Vercel builds and publishes
```

- **Why chunks?** Models are too large for normal Git. They are compressed and cut into 40 MB parts, named by their SHA-256 fingerprint. An unchanged model is not stored twice.
- **Checked at both ends.** The build rebuilds each file and compares fingerprints. If one byte differs, publishing stops.
- **Fresh files.** Addresses carry a version, so browsers fetch changes at once.
- **Laptop-only models.** Reception and Auditorium are marked `"hosted": "backend"`. They are not uploaded to Vercel. A building is only published there if **all** its models are on the site, so the New SAC is currently shown from the laptop, not from Vercel.

## 19. Where everything is stored

```
apps/viewer/
  models.json                 the library
  models/<id>/splat.ply       the 3D models (not in Git directly)
  pois/<id>.json              points of interest
  boundaries/<id>.json        walkable maps that came with a model
  spatial/<id>/
    runs/                     Automate working files
    versions/v1, v2 ...       approved results, never overwritten
    approved.json             which version is active
  buildings/
    drafts/                   what the Super Editor saves
    published/                what visitors see, with the library picture
    spaces/                   measured size, outline, picture, light points
    deleted/                  a copy of anything deleted
  home/                       films and 3D for the opening page
  viewer-assets/              the built viewer

new-webviewer/                the viewer's source code
scripts/                      the Python: server, pipeline, Automate
namma-space-project/.work/    videos, training, passwords (never in Git)
deployment/assets/            compressed models for publishing
```

In a visitor's browser: their own edits on the public site, saved views, unsaved building drafts (`localStorage`), and downloaded models (private disk storage).

## 20. Every algorithm in one table

| Algorithm | What it does here | Where |
|---|---|---|
| **Dijkstra** | Cheapest way between rooms and floors | `concierge/route.ts` |
| **A\*** | Path across a room | `navigation/pathfinding.ts` |
| Octile distance | A*'s estimate | same |
| Binary heap | Quickly gives A* the next cell | same |
| String pulling | Straightens the path | same |
| Breadth-first search | Clearance, reachable area, fewest doors | `navgrid.ts`, `markers.ts`, `building/model.ts` |
| Wave-style distance search | Best side of a table to stand on | `navigation/route.ts` |
| Nearest neighbour | Order of tour stops | `concierge/route.ts` |
| Union-find | Is the network in one piece? | `automation/analysis.py` |
| Farthest-point sampling | Floor circles | `navigation/markers.ts` |
| Bounding volume hierarchy | Fast collision and rays | `spatial/bvh.ts` |
| Möller-Trumbore | Ray against triangle | same |
| Sphere sweep with sliding | Walking along walls | `spatial/collision.ts` |
| RANSAC | Floor plane; agreeing on frame matches | `spatial/floorDetect.ts`, `select_frames_opencv.py` |
| Reweighted least squares | Fitting the visible floor | `spatial/floorFit.ts` |
| Histogram peaks | Floor and ceiling heights | `floorDetect.ts`, `analysis.py` |
| Distance transform | Rooms and doorways | `automation/analysis.py` |
| Morphology (open, close) | Closing holes, removing spikes | `analysis.py`, `building/shape.ts` |
| Connected components | Obstacles, floaters | `analysis.py`, `cleanup/filters.ts` |
| Ray casting on a grid | What can be seen; which way to face | `analysis.py`, `SpaceStage.tsx` |
| Convex hull | Shape of fan halls, area around seats | `shape.ts`, `analysis.py` |
| Ramer-Douglas-Peucker | Simplifying outlines | `shape.ts`, `analysis.py` (OpenCV) |
| Ear clipping | Polygons into triangles | `spatial/plan.ts`, `shape.ts` |
| Point in polygon | Is this inside the room? | several |
| Edit distance | Typing mistakes | `concierge/understand.ts` |
| Critically damped spring | Smooth camera | `camera/spring.ts` |
| One Euro filter | Steady phone tracking | `live/filter.ts` |
| Shadow mapping | Sun shadows in the designed model | `building/maquetteView.ts` |
| Ambient occlusion | Soft shade in corners | same |
| Laplacian variance | Is this frame sharp? | `select_frames_opencv.py` |
| ORB and Lowe's ratio test | Do two frames overlap? | same |
| Structure from motion | Where the camera was | COLMAP |
| 3D Gaussian Splatting | The model itself | Nerfstudio Splatfacto |
| SHA-256, HMAC | Fingerprints and signed sessions | `release_assets.py`, `public_gate.py` |

## 21. The technology list

| Technology | Used for |
|---|---|
| FFmpeg, FFprobe | Reading videos |
| OpenCV | Choosing frames, tracing outlines |
| COLMAP | Camera positions |
| Nerfstudio, PyTorch, CUDA | Training |
| Python, NumPy, SciPy | Server, Automate, measuring |
| React 19, TypeScript | The interface |
| Vite, Vitest | Building and testing |
| PlayCanvas and supersplat-viewer | Drawing splats |
| WebGPU, with WebGL 2 as a fallback | The graphics card |
| WebXR and ARCore | Phone tracking |
| Pyodide (WebAssembly) | Python in the browser |
| Web Workers | Heavy work without freezing the page |
| Origin Private File System | Large models on the visitor's disk |
| Segno | QR codes |
| SSH over Tailscale | Private link to the GPU server and the public tunnel |
| GitHub Actions, Vercel | Checking and publishing |

## 22. Tests

```powershell
cd new-webviewer; npm test
```

```powershell
python -m unittest discover -s scripts/tests -p "test_p*.py"
```

```powershell
python scripts/check_project.py
```

When this guide was written, the viewer had 224 passing tests and the Python group above had 17. They cover routes, collision, Automate, buildings, the Concierge, the designed model, phone tracking maths, and what the public may and may not read.

Tests prove that the logic works. They do not prove that a reconstruction looks good. That still needs a person to look.

## 23. Honest limits

- **Distances are estimates.** A scan has no built-in scale. Metres come from eye height or ceiling height, not a tape measure.
- **Glass and mirrors** scan badly. Check walkable areas beside them.
- **Thin or unfilmed areas** look blurry. No software can show what was not filmed.
- **The Concierge is rules, not AI.** It can miss unusual wording. There is no voice input.
- **The designed college is partly decoration** (section 13.2).
- **Straight lines between doors.** Dijkstra measures door to door in a straight line. The walk itself goes around furniture, so it can be a little longer.
- **Room shapes** come from what was scanned, and may differ from real walls.
- **AR navigation** works on one floor of one model, on supported Android phones only, and drifts over long walks.
- **Large downloads.** Rooms are 200 to 750 MB. The first visit to each takes time on a slow connection.
- **The laptop must be on** for the college, uploads and saving.

## 24. Running it

Start everything:

```powershell
python scripts\serve_viewer.py --public-port 8090
```

Open http://127.0.0.1:8080. Keep the window open, and press `Ctrl+C` to stop. Restart it after any change to the Python code.

After changing the viewer's source:

```powershell
cd new-webviewer; npm run build
```

**Adding a new room, start to finish:**

1. Film slowly, with steady hands and plenty of overlap. See [capture_sop.md](capture_sop.md).
2. Create from video, choose **Best**, and wait.
3. Open the Model Editor. Level it, set the start view, save.
4. Run Automate. Check it, approve it.
5. Add POIs, especially one at every door.
6. Open the Super Editor. Place the room, connect its doors, publish.

## 25. Words explained

| Word | Meaning |
|---|---|
| **Splat** | One soft coloured blob. Millions make a model |
| **PLY** | The file type that stores them |
| **Pose** | A position plus a direction |
| **POI** | Point of interest: a named place in a room |
| **Grid, cell** | The floor cut into small squares |
| **Node, link** | A place in a network, and the way between two |
| **Heuristic** | A quick estimate that guides a search |
| **Shader** | A small program that runs on the graphics card |
| **Floater** | A stray splat in mid-air |
| **Instance** | One placed copy of a model in a building |
| **Digital twin** | A digital copy of a real place |

---

**More detail on single topics:** [WORKFLOW.md](WORKFLOW.md) (running the project day to day), [PUBLISHING.md](PUBLISHING.md), [LIVE_NAVIGATION.md](LIVE_NAVIGATION.md), [TRAINING_STUDIO.md](TRAINING_STUDIO.md), [VIDEO_TO_TRAINING_GUIDE.md](VIDEO_TO_TRAINING_GUIDE.md).
