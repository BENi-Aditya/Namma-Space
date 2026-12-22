import Foundation
import simd

typealias Point = SIMD2<Float>
func point(_ a: [Float]) -> Point { Point(a[0], a[1]) }
struct Landmark: Decodable {
  let name: String
  let center: [Float]
  let width, height, yaw: Float
}
struct Cue: Equatable {
  let position, direction: Point
}
struct Plan: Decodable {
  let areas, obstacles, nodes: [[Float]]
  let landmarks: [Landmark]
  let destinations: [String: [Float]]
  func inside(_ p: Point) -> Bool {
    func contains(_ b: [Float]) -> Bool { p.x >= b[0] && p.x <= b[2] && p.y >= b[1] && p.y <= b[3] }
    return areas.contains(where: contains) && !obstacles.contains(where: contains)
  }
  func clear(_ a: Point, _ b: Point, radius: Float = 0.19) -> Bool {
    let n = max(1, Int(ceil(distance(a, b) / 0.04)))
    let offsets: [Point] =
      radius == 0
      ? [.zero]
      : [
        .zero, Point(radius, 0), Point(-radius, 0), Point(0, radius), Point(0, -radius),
        Point(radius, radius), Point(-radius, radius), Point(radius, -radius),
        Point(-radius, -radius),
      ]
    for i in 0...n {
      let p = a + (b - a) * (Float(i) / Float(n))
      if !offsets.allSatisfy({ inside(p + $0) }) { return false }
    }
    return true
  }
  // A* over corridor waypoints. Each edge must fit entirely inside walkable space.
  func route(_ start: Point, _ goal: Point) -> [Point] {
    guard inside(start), inside(goal) else { return [] }
    let v = [start, goal] + nodes.map(point)
    var cost = [Float](repeating: .infinity, count: v.count)
    var parent = [Int](repeating: -1, count: v.count)
    cost[0] = 0
    var open: Set<Int> = [0]
    func rank(_ i: Int) -> Float { cost[i] + distance(v[i], goal) }
    while let i = open.min(by: { rank($0) < rank($1) }) {
      if i == 1 {
        var path = [goal]
        var j = i
        while parent[j] >= 0 {
          j = parent[j]
          path.append(v[j])
        }
        return path.reversed()
      }
      open.remove(i)
      for j in v.indices {
        let c = cost[i] + distance(v[i], v[j])
        if c < cost[j] && clear(v[i], v[j]) {
          parent[j] = i
          cost[j] = c
          open.insert(j)
        }
      }
    }
    return []
  }
}
struct Guidance {
  var path: [Point] = []
  var segment = 0
  var cues: [Cue] = []
  var message = "Locating"
  var remaining: Float = 0
  mutating func update(_ p: Point, _ forward: Point, _ goal: Point, _ plan: Plan) {
    cues = []
    remaining = 0
    guard plan.inside(p) else {
      message = "Check position"
      path = []
      return
    }
    if distance(goal, p) < 0.7 && plan.clear(p, goal, radius: 0) {
      message = "At destination"
      path = []
      return
    }
    if path.last != goal || segment + 1 >= path.count
      || !plan.clear(p, path[segment + 1], radius: 0.10)
    {
      path = plan.route(p, goal)
      segment = 0
    }
    guard path.count >= 2 else {
      message = "Move to the centre of the passage"
      return
    }
    while segment + 2 < path.count && distance(p, path[segment + 1]) < 0.55
      && plan.clear(p, path[segment + 2])
    { segment += 1 }
    let a = path[segment]
    let b = path[segment + 1]
    let len = distance(a, b)
    guard len > 0.001 else {
      path = []
      message = "Checking route"
      return
    }
    let dir = (b - a) / len
    let along = dot(p - a, dir)
    remaining = distance(p, b)
    for i in (segment + 1)..<(path.count - 1) { remaining += distance(path[i], path[i + 1]) }
    let onward = segment + 2 < path.count ? normalize(path[segment + 2] - b) : dir
    let toward = distance(p, b) > 0.05 ? normalize(b - p) : onward
    let turn = distance(p, b) < 1.3 ? onward : toward
    let side = forward.x * turn.y - forward.y * turn.x
    if dot(forward, turn) < -0.55 {
      message = "Turn around"
    } else if abs(side) > 0.48 {
      message = side > 0 ? "Turn left" : "Turn right"
    } else {
      message = "Continue ahead"
    }
    // Fixed slots on the current leg. Never render a future leg around a corner.
    var slot = max(1, Int(floor((along + 0.5) / 1.25)) + 1)
    while cues.count < 2 {
      let d = min(Float(slot) * 1.25, len)
      let at = a + dir * d
      if distance(at, p) > 0.45 && distance(at, p) < 3.4 && dot(at - p, forward) > 0.1
        && plan.clear(p, at, radius: 0.10)
      {
        cues.append(Cue(position: at, direction: d == len ? onward : dir))
      }
      if d >= len || d > along + 3.4 { break }
      slot += 1
    }
  }
}

// Use the live planner and fixed cue positions when replaying a route.
struct Tour {
  let points: [Point]
  let metres: Float
  init(_ plan: Plan, from: Point, to: Point) {
    points = plan.route(from, to)
    metres = zip(points, points.dropFirst()).reduce(Float.zero) { $0 + distance($1.0, $1.1) }
  }
  func frame(_ fraction: Float, _ plan: Plan) -> (Point, Point, Guidance)? {
    guard points.count > 1, let goal = points.last else { return nil }
    var left = max(0, min(1, fraction)) * metres
    for i in 0..<(points.count - 1) {
      let a = points[i]
      let b = points[i + 1]
      let len = distance(a, b)
      if left > len && i + 2 < points.count {
        left -= len
        continue
      }
      let dir = normalize(b - a)
      let p = a + dir * min(len, left)
      var forward = dir
      if i + 2 < points.count && len - left < 0.85 {
        let next = normalize(points[i + 2] - b)
        let t = min(1, max(0, 1 - (len - left) / 0.85))
        forward = normalize(dir * (1 - t) + next * t)
      }
      var g = Guidance(path: points, segment: i)
      g.update(p, forward, goal, plan)
      return (p, forward, g)
    }
    return nil
  }
}

// Both coordinate systems use east and north. The phone's initial forward
// direction maps onto the first route leg. Keep that rotation through turns.
struct VirtualPose {
  var position: Point
  var heading: Point
  var height: Float = 1.51
  var pitch: Float = -0.32
  private var previous: SIMD3<Float>?
  private var basis = Point(1, 0)
  init(_ start: Point, _ forward: Point) {
    position = start
    heading = forward
  }
  mutating func freeze() { previous = nil }
  private func rotate(_ p: Point) -> Point {
    p * basis.x + Point(-p.y, p.x) * basis.y
  }
  mutating func sample(_ eye: SIMD3<Float>, _ forward: SIMD3<Float>, gain: Float, plan: Plan)
    -> Bool
  {
    let flat = Point(forward.x, -forward.z)
    guard eye.x.isFinite, eye.y.isFinite, eye.z.isFinite,
      length(flat) > 0.12, forward.y.isFinite
    else {
      freeze()
      return false
    }
    let f = normalize(flat)
    pitch = atan2(forward.y, length(flat))
    guard let last = previous else {
      basis = [dot(f, heading), f.x * heading.y - f.y * heading.x]
      previous = eye
      return true
    }
    let delta = eye - last
    guard length(delta) < 0.45 else {
      freeze()
      return false
    }
    previous = eye
    heading = normalize(rotate(f))
    height = min(2.0, max(0.85, height + delta.y))
    let move = rotate(Point(delta.x, -delta.z)) * gain
    // Small swept steps prevent tunnelling. Slide along a blocked wall.
    let count = max(1, Int(ceil(length(move) / 0.035)))
    let step = move / Float(count)
    for _ in 0..<count {
      for offset in [Point(step.x, 0), Point(0, step.y)] {
        let next = position + offset
        if plan.clear(next, next) { position = next }
      }
    }
    return true
  }
}
