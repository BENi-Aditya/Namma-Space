# Namma Space · Powai iPhone pilot

This is an uncalibrated field prototype. Use a stationary test first. Do not let visitors rely on the route. Geometry is estimated, the glazed threshold is a proposed connection, and mesh occlusion cannot establish physical clearance.

## First run away from Powai

Testing opens on Lift lobby → Juspay PS-9. Select Hall & corridors to start in South corridor. The origin menu also offers Main hall, Glazed gate, Iris, PS-8 and Juspay PS-9. Selecting a starting model pauses tracking and resets the virtual position. Stay seated with space to move your phone. Tap Start, hold the phone upright and pan slowly in good light. ARKit tracks the real room while the screen shows the virtual model. The first tracked heading faces along the initial route. Tilt down to see the arrows. Move forward, backward or sideways and turn to steer. Movement scales of 1×, 3× and 6× affect horizontal displacement only.

For short reaches tap Pause before drawing the phone back, then Resume. The new starting direction aligns with your last virtual heading. Restart returns to the chosen origin. Changing destination keeps the current position. Virtual walls constrain the viewpoint. Your actual surroundings are hidden, so avoid walking with this view.

Run `python3 Preview/pack.py` after changing the models or renderer (set ESBUILD to your esbuild executable). The generated scripts contain private model data and stay local.

Live AR uses the real camera. Save map and Load map operate on the local Powai snapshot. Rescan abandons relocalization.

## Powai device test

1. Run `python3 prepare.py` in this folder to regenerate the local image references from the private architectural study. Reference JPGs stay local. All matching in the app is on-device.
2. Open PowaiAR.xcodeproj in Xcode. Select your signing team and a connected iPhone with Developer Mode enabled. Run PowaiAR. The unsigned output of `bash compile.sh` is only a compile and link check.
3. Switch to Live AR. Print Pilot.html at actual size. Check the scale bar. For a stationary bench test place it upright with the centre 1.45 m above the floor. Point the camera from about a metre away. The test represents a person facing the right wall opposite P1. Stay still and rotate the phone to check the heading and anchor stability. The printed code is a reference image, not an app installation link.
4. For a site trial measure and confirm the physical landmark positions before enabling a route. Pilot assumes x 9.15, y 2.81, facing west. Update prepare.py if it moves. The artwork, directory and plate are provisional references. Repeated lift signs are excluded. Map coordinates use metres with north along +Y and height along +Z.
5. The app waits for a stable AR image anchor and ARKit tracking. It hides cues after tracking loss, conflicting alignment or 20 seconds without a new tracked image. Tap Rescan to restart. Select a destination and tap the minimap to expand it. Manually confirm the gate is passable. No dynamic obstacle avoidance.

## Development

- `bash test.sh` exercises all 20 directed destination pairs, wall visibility, arrival, alignment and tracking loss on macOS.
- `bash build.sh` runs the unsigned Xcode build. If Xcode's simulator plug-in is incompatible with installed system frameworks, finish Xcode's first-launch components before deploying. `bash compile.sh` uses swiftc and the iPhoneOS SDK directly.
- `python3 replay.py` is a desktop SIFT planar reference probe, not ARKit. Its source frames overlap the images used to create textures. It cannot predict on-device recognition rates.
- `python3 localize.py` builds an office-only SIFT/FLANN 3D index under ../work and estimates poses using PnP. Its 800 × 450 intrinsics are for the original recording only. Descriptor queries and database frames are disjoint but share COLMAP geometry. The lift clip also sees the common gate. One cross-clip match near the gate requires review. This matcher is not yet in the iPhone app.
- `ruby project.rb` regenerates the project using xcodeproj. It preserves the selected development team per configuration but replaces other project settings.

For field validation collect fresh uncut walks both ways, include each lift and the turn at the gate, and record measured checkpoints with headings. Measure independent spans along both axes and physical widths of the reference images. Test rejection in an unrelated corridor and after camera interruptions. Keep raw imagery private.
