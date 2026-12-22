import Foundation
import simd

// Plan +Y is north. ARKit axes are right, up, back.
struct Alignment {
  var origin: SIMD3<Float>
  var yaw: Float
  func rotate(_ p: Point) -> Point {
    Point(cos(yaw) * p.x - sin(yaw) * p.y, sin(yaw) * p.x + cos(yaw) * p.y)
  }
  func world(_ p: Point, _ height: Float = 0) -> SIMD3<Float> {
    let v = rotate(p)
    return origin + SIMD3(v.x, height, -v.y)
  }
  func plan(_ p: SIMD3<Float>) -> Point {
    let v = p - origin
    return Point(
      dot(Point(v.x, -v.z), rotate(Point(1, 0))), dot(Point(v.x, -v.z), rotate(Point(0, 1))))
  }
  init?(_ ref: Landmark, _ transform: simd_float4x4) {
    let right = transform.columns.0
    let top = -transform.columns.2
    guard top.y > 0.88, abs(right.y) < 0.22 else { return nil }
    yaw = atan2(-right.z, right.x) - ref.yaw * .pi / 180
    origin = .zero
    let t = transform.columns.3
    origin = SIMD3(t.x, t.y, t.z) - world(point(ref.center), ref.center[2])
  }
  func agrees(_ other: Alignment) -> Bool {
    distance(origin, other.origin) < 0.45 && cos(yaw - other.yaw) > 0.985
  }
}
struct Lock {
  var alignment: Alignment?
  private var pending: Alignment?
  private var start: Double = 0
  private var last: Double = 0
  private var observed: Double = 0
  mutating func observe(_ fix: Alignment, time: Double) {
    if let old = alignment, !old.agrees(fix) {
      alignment = nil
      pending = nil
    }
    if pending?.agrees(fix) != true || time - observed > 0.3 {
      start = time
      pending = fix
    }
    observed = time
    if time - start > 0.45 {
      if let old = alignment {
        var next = old
        next.origin += (fix.origin - old.origin) * 0.1
        next.yaw += atan2(sin(fix.yaw - old.yaw), cos(fix.yaw - old.yaw)) * 0.1
        alignment = next
      } else {
        alignment = fix
      }
      last = time
    }
  }
  mutating func valid(_ time: Double) -> Alignment? {
    if time - last > 20 { alignment = nil }
    return alignment
  }
}

// A local test uses a real AR floor hit, never a guessed position in Powai.
struct FloorTrial {
  let start: Point
  let goal: Point
  let floorY: Float
  init?(eye: SIMD3<Float>, target: SIMD3<Float>) {
    start = Point(eye.x, -eye.z)
    goal = Point(target.x, -target.z)
    floorY = target.y
    guard (0.75...2.25).contains(eye.y - floorY), (1.3...5.0).contains(distance(start, goal)) else {
      return nil
    }
  }
  func guidance(at p: Point, facing f: Point) -> Guidance {
    var result = Guidance()
    let dir = normalize(goal - start)
    let travelled = dot(p - start, dir)
    result.remaining = distance(p, goal)
    result.path = [start, goal]
    if result.remaining < 0.65 {
      result.message = "Reached the test point"
      result.remaining = 0
      return result
    }
    if distance(p, start + dir * travelled) > 0.65 || travelled < (-0.6)
      || travelled > distance(start, goal)
    {
      result.message = "Off the test line · Set a new point"
      return result
    }
    if dot(normalize(goal - p), f) < 0.55 {
      result.message = "Face the test point"
      return result
    }
    result.message = "Floor test · Check your path"
    for i in 1...5 {
      let d = min(Float(i) * 1.1, distance(start, goal))
      let at = start + dir * d
      if d - travelled > 0.40 && distance(at, p) < 3 && dot(at - p, f) > 0 {
        result.cues.append(Cue(position: at, direction: dir))
      }
      if d >= distance(start, goal) || result.cues.count == 2 { break }
    }
    return result
  }
}

extension Alignment {
  init(savedOrigin: SIMD3<Float>, right: SIMD4<Float>) {
    origin = savedOrigin
    yaw = atan2(-right.z, right.x)
  }
}

// Depth pixels and intrinsics both use the sensor's native orientation.
enum Visibility {
  static func pixel(
    _ cameraPoint: SIMD3<Float>, intrinsics: simd_float3x3,
    resolution: Point, size: SIMD2<Int>
  ) -> SIMD2<Int>? {
    let z = -cameraPoint.z
    guard z > 0.1, resolution.x > 0, resolution.y > 0 else { return nil }
    let uv = intrinsics * SIMD3(cameraPoint.x / z, -cameraPoint.y / z, 1)
    let x = uv.x / resolution.x
    let y = uv.y / resolution.y
    guard x >= 0, x < 1, y >= 0, y < 1 else { return nil }
    return SIMD2(Int(x * Float(size.x)), Int(y * Float(size.y)))
  }
  static func blocked(_ depths: [Float], target: Float) -> Bool {
    let valid = depths.filter { $0.isFinite && $0 > 0.05 }
    guard valid.count >= 3 else { return false }
    return valid.filter { $0 + max(0.14, target * 0.06) < target }.count > valid.count / 2
  }
}
