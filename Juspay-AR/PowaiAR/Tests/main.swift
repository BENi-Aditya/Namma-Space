import Foundation
import simd

let plan = try JSONDecoder().decode(
  Plan.self, from: Data(contentsOf: URL(fileURLWithPath: "Resources/Plan.json")))
var tested = 0
for a in plan.destinations.values.map(point) {
  for b in plan.destinations.values.map(point) where a != b {
    let path = plan.route(a, b)
    precondition(path.count >= 2, "Unreachable \(a) to \(b)")
    var g = Guidance()
    for (u, v) in zip(path, path.dropFirst()) {
      let f = normalize(v - u)
      for t in stride(from: Float(0), to: distance(u, v), by: 0.15) {
        let eye = u + f * t
        g.update(eye, f, b, plan)
        precondition(
          g.cues.count <= 2
            && g.cues.allSatisfy {
              plan.clear(eye, $0.position, radius: 0) && dot($0.position - eye, f) > 0
            })
        precondition(!g.path.isEmpty || g.message == "At destination")
        tested += 1
      }
    }
    g.update(b, Point(1, 0), b, plan)
    precondition(g.message == "At destination" && g.cues.isEmpty)
  }
}
precondition(!plan.clear(Point(8, 5), Point(0, 0)))
precondition(plan.route(Point(50, 50), Point(0, 0)).isEmpty)
print(tested, "route samples passed")
let testRef = plan.landmarks.first { $0.name == "Pilot" }!
let t = simd_float4x4(
  columns: (SIMD4(0, 0, 1, 0), SIMD4(-1, 0, 0, 0), SIMD4(0, -1, 0, 0), SIMD4(9.15, 1.45, -2.81, 1)))
let pose = Alignment(testRef, t)!
precondition(length(pose.origin) < 0.001 && abs(pose.yaw) < 0.001)
var lock = Lock()
for i in 0...6 { lock.observe(pose, time: Double(i) / 10) }
precondition(lock.valid(1) != nil)
precondition(lock.valid(22) == nil)
for i in 0...6 { lock.observe(pose, time: 23 + Double(i) / 10) }
var conflict = pose
conflict.origin.x += 1
lock.observe(conflict, time: 24)
precondition(lock.valid(24) == nil)
precondition(Alignment(testRef, matrix_identity_float4x4) == nil)
print("Anchor, loss and conflicting fix checks passed")
let testEye: SIMD3<Float> = [0, 1.5, 0]
precondition(FloorTrial(eye: testEye, target: [0, 1.2, -3]) == nil)
precondition(FloorTrial(eye: testEye, target: [0, 0, -9]) == nil)
let trial = FloorTrial(eye: testEye, target: [0, 0, -4])!
let north = Point(0, 1)
let a = trial.guidance(at: .zero, facing: north)
let b = trial.guidance(at: north, facing: north)
precondition(a.cues.count == 2 && b.cues.count == 2 && a.cues[1] == b.cues[0])
precondition(trial.guidance(at: north, facing: -north).cues.isEmpty)
precondition(trial.guidance(at: Point(1, 1), facing: north).cues.isEmpty)
precondition(trial.guidance(at: trial.goal, facing: north).cues.isEmpty)
print("Floor test placement, handoff, direction, deviation and arrival passed")
for angle: Float in [-2.4, -1.1, 0, 0.7, 2.8] {
  let m = simd_float4x4(simd_quatf(angle: angle, axis: [0, 1, 0]))
  let pose = Alignment(savedOrigin: [3, 1, -2], right: m.columns.0)
  let p = Point(8.13, 2.81)
  precondition(distance(pose.plan(pose.world(p)), p) < 0.0001 && abs(pose.yaw - angle) < 0.0001)
}
print("Saved map coordinate transforms passed")
let intrinsics = simd_float3x3(columns: ([800, 0, 0], [0, 800, 0], [640, 360, 1]))
func pixel(_ v: SIMD3<Float>) -> SIMD2<Int>? {
  Visibility.pixel(v, intrinsics: intrinsics, resolution: [1280, 720], size: [256, 144])
}
precondition(pixel([0, 0, -2]) == SIMD2(128, 72))
precondition(pixel([0.5, 0.5, -2]) == SIMD2(168, 32))
precondition(pixel([0, 0, 1]) == nil && pixel([4, 0, -1]) == nil)
precondition(Visibility.blocked([1, 1.1, 0.9, 2, .nan], target: 2))
precondition(!Visibility.blocked([1, 1.98, 2.01, 2, 0], target: 2))
print("Depth projection and occlusion tests passed")
var previewCount = 0
for start in [Point(8.13, 6.6), Point(0, -4.84), Point(0, -11), Point(1.55, 0.71)] {
  for goal in plan.destinations.values.map(point) where goal != start {
    let tour = Tour(plan, from: start, to: goal)
    for i in 0...100 {
      previewCount += 1
      let (p, f, g) = tour.frame(Float(i) / 100, plan)!
      precondition(plan.inside(p) && f.x.isFinite && g.cues.count <= 2)
      if i == 100 { precondition(distance(p, goal) < 0.001 && g.message == "At destination") }
    }
  }
}
print(previewCount, "Powai preview positions passed")

do {
  let start = Point(8.13, 6.6)
  var v = VirtualPose(start, [0, -1])
  let front = SIMD3<Float>(0, 0, -1)
  func move(_ x: Float, _ z: Float, _ f: SIMD3<Float> = front, _ gain: Float = 1) {
    precondition(v.sample([x, 0, z], f, gain: gain, plan: plan))
  }
  move(0, 0)
  move(0, -0.25)
  precondition(distance(v.position, [8.13, 6.35]) < 0.001)
  move(0, 0)
  precondition(distance(v.position, start) < 0.001)
  move(0, -0.2, front, 3)
  let before = v.position
  precondition(abs(before.y - 6) < 0.001)
  v.freeze()
  move(0, 0)
  precondition(v.position == before)
  move(0.4, 0, [1, 0, 0], 6)
  precondition(
    v.heading.x < -0.99 && v.position.x < before.x && plan.clear(v.position, v.position)
      && !plan.clear(v.position, v.position + Point(-0.04, 0)))
  precondition(!v.sample([10, 0, 0], front, gain: 6, plan: plan))
  let goal = point(plan.destinations["Juspay PS-9"]!)
  let path = plan.route(start, goal)
  var guide = Guidance()
  for gain: Float in [1, 3, 6] {
    let direction = normalize(path[1] - start)
    v = VirtualPose(start, direction)
    v.freeze()
    var count = 0
    for (a, b) in zip(path, path.dropFirst()) {
      let d = normalize(b - a)
      let steps = Int(ceil(distance(a, b) / 0.035))
      for i in 0...steps {
        let target = a + (b - a) * Float(i) / Float(steps)
        move((target.x - start.x) / gain, -(target.y - start.y) / gain, [d.x, 0, -d.y], gain)
        precondition(distance(v.position, target) < 0.002)
        guide.update(v.position, v.heading, goal, plan)
        precondition(guide.cues.count <= 2 && plan.inside(v.position))
        count += 1
      }
    }
    precondition(guide.message == "At destination")
    print("Motion to Juspay passed", gain, count)
  }
}

// Seated test. Each reach starts from a fresh local camera origin.
// A right turn must steer west when the initial route points south.
do {
  var v = VirtualPose([8.13, 6.6], [0, -1])
  let goal = point(plan.destinations["Juspay PS-9"]!)
  var g = Guidance()
  for metres: Float in [5.89, 12.01] {
    var remaining = metres
    while remaining > 0.0001 {
      v.freeze()
      let reach = min(remaining, 1.5)
      for i in 0...15 {
        let z = -reach * Float(i) / 90
        precondition(v.sample([0, 0, z], [0, 0, -1], gain: 6, plan: plan))
        g.update(v.position, v.heading, goal, plan)
        precondition(g.cues.count <= 2 && plan.inside(v.position))
      }
      remaining -= reach
    }
    if metres < 6 {
      v.freeze()
      precondition(v.sample(.zero, [0, 0, -1], gain: 6, plan: plan))
      precondition(v.sample(.zero, [1, 0, 0], gain: 6, plan: plan))
      precondition(v.heading.x < -0.99)
    }
  }
  precondition(distance(v.position, goal) < 0.01 && g.message == "At destination")
  print("Seated reaches, pause/resume, right turn and arrival passed")
}
