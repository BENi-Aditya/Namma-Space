import ARKit
import Combine
import RealityKit
import SwiftUI

struct Camera: UIViewRepresentable {
  let driver: Driver
  func makeUIView(context: Context) -> ARView {
    let view = ARView(frame: .zero, cameraMode: .ar, automaticallyConfigureSession: false)
    driver.view = view
    view.session.delegate = driver
    DispatchQueue.main.async { [weak view] in
      guard let view, driver.view === view else { return }
      driver.start()
    }
    return view
  }
  func updateUIView(_ view: ARView, context: Context) {}
  func makeCoordinator() -> Driver { driver }
  static func dismantleUIView(_ view: ARView, coordinator: Driver) {
    view.session.delegate = nil
    view.session.pause()
    coordinator.detach(view)
  }
}
struct Display {
  var status = "Point at the pilot code or corridor artwork"
  var position: Point?
  var heading = Point(0, 1)
  var guide = Guidance()
}
final class Driver: NSObject, ObservableObject, ARSessionDelegate {
  let plan = try! JSONDecoder().decode(
    Plan.self, from: Data(contentsOf: Bundle.main.url(forResource: "Plan", withExtension: "json")!))
  weak var view: ARView?
  @Published var large = false
  @Published var display = Display()
  @Published var destination = "Juspay PS-9" {
    didSet {
      guide = Guidance()
      hide()
    }
  }
  private var lock = Lock(), guide = Guidance()
  private var arrows: [AnchorEntity] = []
  private var tick = 0.0
  @Published var mapNote = ""
  @Published var saving = false
  private var generation = 0
  private var restoring = false
  private var mapURL: URL {
    FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
      .appendingPathComponent("powai-v1.map")
  }
  private var tag: String { "terra.powai.v1" }
  func detach(_ old: ARView) {
    guard view === old else { return }
    generation += 1
    for anchor in arrows { old.scene.removeAnchor(anchor) }
    arrows.removeAll()
    view = nil
  }
  func saveMap() {
    guard !saving, let session = view?.session, let frame = session.currentFrame,
      case .normal = frame.camera.trackingState, frame.worldMappingStatus == .mapped
    else {
      mapNote = "Scan more of the room before saving"
      return
    }
    var transform = matrix_identity_float4x4
    if let pose = lock.valid(frame.timestamp) {
      transform = simd_float4x4(simd_quatf(angle: pose.yaw, axis: [0, 1, 0]))
      transform.columns.3 = SIMD4(pose.origin, 1)
    } else {
      mapNote = "Locate a landmark first"
      return
    }
    let marker = ARAnchor(name: tag, transform: transform)
    let version = generation
    let url = mapURL
    saving = true
    mapNote = "Saving locally…"
    session.getCurrentWorldMap { [weak self] map, error in
      DispatchQueue.main.async {
        guard let self, self.generation == version else { return }
        self.saving = false
        guard let map else {
          self.mapNote = error?.localizedDescription ?? "Mapping failed"
          return
        }
        do {
          map.anchors = [marker]
          let data = try NSKeyedArchiver.archivedData(
            withRootObject: map, requiringSecureCoding: true)
          try FileManager.default.createDirectory(
            at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
          try data.write(to: url, options: [.atomic, .completeFileProtection])
          var file = url
          var flags = URLResourceValues()
          flags.isExcludedFromBackup = true
          try file.setResourceValues(flags)
          self.mapNote = "Map saved on this iPhone"
        } catch { self.mapNote = error.localizedDescription }
      }
    }
  }
  func loadMap() {
    guard let data = try? Data(contentsOf: mapURL),
      let map = try? NSKeyedUnarchiver.unarchivedObject(ofClass: ARWorldMap.self, from: data),
      map.anchors.contains(where: { $0.name == tag })
    else {
      mapNote = "No saved map for this mode"
      return
    }
    start(map)
  }
  func start(_ map: ARWorldMap? = nil) {
    generation += 1
    saving = false
    restoring = map != nil
    mapNote = restoring ? "Look at the same surfaces to relocalize" : ""
    guard let view = view else { return }
    guard ARWorldTrackingConfiguration.isSupported else {
      display.status = "Use an ARKit iPhone"
      return
    }
    let config = ARWorldTrackingConfiguration()
    config.initialWorldMap = map
    var images = Set<ARReferenceImage>()
    // Repeating door labels cannot safely distinguish the three lifts.
    for ref in plan.landmarks
    where ["Pilot", "Fans", "Boxers", "Wayfinding", "Plate"].contains(ref.name) {
      guard let cg = UIImage(named: ref.name + (ref.name == "Pilot" ? ".png" : ".jpg"))?.cgImage
      else { continue }
      let image = ARReferenceImage(cg, orientation: .up, physicalWidth: CGFloat(ref.width))
      image.name = ref.name
      images.insert(image)
    }
    if ARWorldTrackingConfiguration.supportsFrameSemantics(.sceneDepth) {
      config.frameSemantics.insert(.sceneDepth)
    }
    config.planeDetection = [.horizontal]
    config.detectionImages = images
    config.maximumNumberOfTrackedImages = 2
    if ARWorldTrackingConfiguration.supportsSceneReconstruction(.mesh) {
      config.sceneReconstruction = .mesh
      view.environment.sceneUnderstanding.options.insert(.occlusion)
    }
    tick = 0
    reset()
    view.session.run(config, options: [.resetTracking, .removeExistingAnchors])
    if !arrows.isEmpty { return }
    arrows = (0..<2).map { _ in
      let anchor = AnchorEntity(world: SIMD3<Float>.zero)
      let mat = UnlitMaterial(color: .systemOrange)
      for side: Float in [-1, 1] {
        let bar = ModelEntity(
          mesh: .generateBox(size: [0.085, 0.024, 0.31], cornerRadius: 0.012), materials: [mat])
        bar.position = [side * 0.095, 0, 0]
        bar.orientation = simd_quatf(angle: side * 0.73, axis: [0, 1, 0])
        anchor.addChild(bar)
      }
      anchor.isEnabled = false
      view.scene.addAnchor(anchor)
      return anchor
    }
  }
  private func visible(_ world: SIMD3<Float>, _ frame: ARFrame) -> Bool {
    guard let map = frame.sceneDepth?.depthMap,
      CVPixelBufferGetPixelFormatType(map) == kCVPixelFormatType_DepthFloat32
    else { return true }
    let camera = frame.camera
    let v = camera.transform.inverse * SIMD4(world, 1)
    let w = CVPixelBufferGetWidth(map)
    let h = CVPixelBufferGetHeight(map)
    let resolution = camera.imageResolution
    guard
      let pixel = Visibility.pixel(
        [v.x, v.y, v.z], intrinsics: camera.intrinsics,
        resolution: [Float(resolution.width), Float(resolution.height)], size: [w, h])
    else { return false }
    guard CVPixelBufferLockBaseAddress(map, .readOnly) == kCVReturnSuccess else { return true }
    defer { CVPixelBufferUnlockBaseAddress(map, .readOnly) }
    guard let base = CVPixelBufferGetBaseAddress(map) else { return true }
    var samples: [Float] = []
    for y in max(0, pixel.y - 1)...min(h - 1, pixel.y + 1) {
      let row = base.advanced(by: y * CVPixelBufferGetBytesPerRow(map)).assumingMemoryBound(
        to: Float.self)
      for x in max(0, pixel.x - 1)...min(w - 1, pixel.x + 1) { samples.append(row[x]) }
    }
    return !Visibility.blocked(samples, target: -v.z)
  }
  func hide() { for arrow in arrows { arrow.isEnabled = false } }
  func reset() {
    lock = Lock()
    guide = Guidance()
    hide()
    display = Display()
  }
  func sessionWasInterrupted(_ session: ARSession) { if session === view?.session { reset() } }
  func sessionInterruptionEnded(_ session: ARSession) { if session === view?.session { start() } }
  func session(_ session: ARSession, didFailWithError error: Error) {
    guard session === view?.session else { return }
    reset()
    display.status = error.localizedDescription
  }
  func poll() {
    guard let frame = view?.session.currentFrame, frame.timestamp - tick > 0.08 else { return }
    tick = frame.timestamp
    guard case .normal = frame.camera.trackingState else {
      reset()
      display.status = "Tracking paused · Slowly scan the room"
      return
    }
    let cam = frame.camera.transform
    let eye = SIMD3<Float>(cam.columns.3.x, cam.columns.3.y, cam.columns.3.z)
    let forward = SIMD3<Float>(-cam.columns.2.x, 0, -cam.columns.2.z)
    guard length(forward) > 0.32 else {
      hide()
      display = Display(status: "Raise your phone")
      return
    }
    if restoring {
      guard let saved = frame.anchors.first(where: { $0.name == tag }) else {
        hide()
        display = Display(status: "Finding saved map…")
        return
      }
      let t = saved.transform.columns.3
      do {
        let fix = Alignment(savedOrigin: [t.x, t.y, t.z], right: saved.transform.columns.0)
        guard plan.inside(fix.plan(eye)), (0.75...2.25).contains(eye.y - fix.origin.y) else {
          hide()
          display = Display(status: "Map mismatch · Rescan")
          return
        }
        lock.observe(fix, time: tick)
        guard lock.valid(tick) != nil else {
          hide()
          return
        }
        restoring = false
      }
      mapNote = "Saved map located"
    }
    for anchor in frame.anchors.compactMap({ $0 as? ARImageAnchor }) where anchor.isTracked {
      guard let ref = plan.landmarks.first(where: { $0.name == anchor.referenceImage.name }),
        let fix = Alignment(ref, anchor.transform), plan.inside(fix.plan(eye)),
        (0.75...2.25).contains(eye.y - fix.origin.y)
      else { continue }
      lock.observe(fix, time: tick)
    }
    guard let pose = lock.valid(tick) else {
      hide()
      guide = Guidance()
      display = Display()
      return
    }
    let p = pose.plan(eye)
    let f = normalize(pose.plan(eye + forward) - p)
    guard plan.inside(p) else {
      reset()
      display.status = "Position uncertain · Rescan landmark"
      return
    }
    guide.update(p, f, point(plan.destinations[destination]!), plan)
    for (i, anchor) in arrows.enumerated() {
      guard i < guide.cues.count else {
        anchor.isEnabled = false
        continue
      }
      let cue = guide.cues[i]
      let d = pose.rotate(cue.direction)
      anchor.transform = Transform(
        rotation: simd_quatf(angle: atan2(-d.x, d.y), axis: [0, 1, 0]),
        translation: pose.world(cue.position, 0.045))
      anchor.isEnabled = visible(anchor.transform.translation, frame)
    }
    display = Display(status: guide.message, position: p, heading: f, guide: guide)
  }
}
struct FloorPlan: View {
  let plan: Plan
  let state: Display
  let goal: Point
  var body: some View {
    Canvas { context, size in
      let k = min(size.width / 21, size.height / 25)
      func xy(_ p: Point) -> CGPoint {
        CGPoint(
          x: size.width / 2 + CGFloat(p.x + 0.5) * k, y: size.height / 2 - CGFloat(p.y + 3.4) * k)
      }
      for a in plan.areas + plan.obstacles {
        let rect = CGRect(
          origin: xy(Point(a[0], a[3])),
          size: CGSize(width: CGFloat(a[2] - a[0]) * k, height: CGFloat(a[3] - a[1]) * k))
        context.fill(
          Path(rect), with: .color(plan.obstacles.contains(a) ? .black : .white.opacity(0.32)))
      }
      func dot(_ p: Point, _ color: Color, _ radius: CGFloat) {
        let v = xy(p)
        context.fill(
          Path(
            ellipseIn: CGRect(
              x: v.x - radius, y: v.y - radius, width: radius * 2, height: radius * 2)),
          with: .color(color))
      }
      if let p = state.position {
        var route = Path()
        route.move(to: xy(p))
        for next in state.guide.path.dropFirst(state.guide.segment + 1) {
          route.addLine(to: xy(next))
        }
        context.stroke(route, with: .color(.cyan), lineWidth: 3)
        var heading = Path()
        heading.move(to: xy(p))
        heading.addLine(to: xy(p + state.heading * 1.65))
        context.stroke(heading, with: .color(.white), lineWidth: 3)
        dot(p, .white, 6)
        dot(p, .blue, 4)
      }
      dot(goal, .orange, 5)
    }
    .background(.black.opacity(0.78), in: RoundedRectangle(cornerRadius: 20))
  }
}
@main struct NammaSpaceApp: App {
  @StateObject private var driver = Driver()
  var body: some SwiftUI.Scene { WindowGroup { Explorer(driver: driver) } }
}
