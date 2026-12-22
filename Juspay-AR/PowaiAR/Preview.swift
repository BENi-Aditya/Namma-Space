import ARKit
import Combine
import SwiftUI
import WebKit

struct ModelView: UIViewRepresentable {
  let pose: [[Double]]
  @Binding var ready: Bool
  class Bridge: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
    var ready: Binding<Bool>
    var last = "", sending = false
    var pending: String?
    func send(_ json: String, to view: WKWebView) {
      if sending {
        pending = json
        return
      }
      guard last != json else { return }
      sending = true
      last = json
      view.evaluateJavaScript(
        "(()=>{const [head,...arrows]=\(json);window.showPose([...head,arrows])})()"
      ) { [weak self, weak view] _, error in
        guard let self, let view else { return }
        self.sending = false
        if error != nil { self.last = "" }
        if let next = self.pending {
          self.pending = nil
          self.send(next, to: view)
        }
      }
    }
    init(_ ready: Binding<Bool>) { self.ready = ready }
    func userContentController(
      _ controller: WKUserContentController, didReceive message: WKScriptMessage
    ) {
      ready.wrappedValue = (message.body as? String) == "ready"
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
      ready.wrappedValue = false
      last = ""
      sending = false
      webView.reload()
    }
  }
  func makeCoordinator() -> Bridge { Bridge($ready) }
  func makeUIView(context: Context) -> WKWebView {
    let config = WKWebViewConfiguration()
    config.userContentController.add(context.coordinator, name: "viewer")
    let view = WKWebView(frame: .zero, configuration: config)
    view.navigationDelegate = context.coordinator
    view.isOpaque = false
    view.backgroundColor = .black
    view.scrollView.isScrollEnabled = false
    view.scrollView.contentInsetAdjustmentBehavior = .never
    let url = Bundle.main.url(forResource: "preview", withExtension: "html")!
    view.loadFileURL(url, allowingReadAccessTo: url.deletingLastPathComponent())
    return view
  }
  func updateUIView(_ view: WKWebView, context: Context) {
    let bridge = context.coordinator
    guard ready, let data = try? JSONEncoder().encode(pose) else { return }
    let json = String(decoding: data, as: UTF8.self)
    bridge.send(json, to: view)
  }
  static func dismantleUIView(_ webView: WKWebView, coordinator: Bridge) {
    coordinator.pending = nil
    webView.stopLoading()
    webView.configuration.userContentController.removeScriptMessageHandler(forName: "viewer")
  }
}

enum Mode: String, CaseIterable {
  case testing = "Testing"
  case live = "Live AR"
}

final class Walkthrough: NSObject, ObservableObject, ARSessionDelegate {
  @Published var mode = Mode.testing
  @Published var start = "Lift lobby"
  @Published var ready = false
  @Published var running = false
  @Published var gain: Float = 1
  @Published var note = "Stay seated · Move the phone in clear space"
  @Published var pose = VirtualPose([8.13, 6.6], [0, -1])
  var guide = Guidance()
  private var session: ARSession?
  private var last = -1.0
  static let corridorStarts = [
    "South corridor", "Main hall", "Glazed gate", "Juspay PS-9", "Iris", "PS-8",
  ]
  func reset(_ plan: Plan, _ end: String) {
    stop()
    let origin = start == "Lift lobby" ? Point(8.13, 6.6) : point(plan.destinations[start]!)
    let path = plan.route(origin, point(plan.destinations[end]!))
    let direction =
      path.count > 1 && distance(origin, path[1]) > 0.001
      ? normalize(path[1] - origin) : Point(0, -1)
    pose = VirtualPose(origin, direction)
    reroute(plan, end)
    note = "Stay seated · Move the phone in clear space"
  }
  func reroute(_ plan: Plan, _ end: String) {
    guide = Guidance()
    guide.update(pose.position, pose.heading, point(plan.destinations[end]!), plan)
    objectWillChange.send()
  }
  func stop(_ reason: String = "Reposition your phone, then resume") {
    session?.delegate = nil
    session?.pause()
    session = nil
    pose.freeze()
    running = false
    note = reason
  }
  func begin() {
    guard ready, mode == .testing, !running else { return }
    guard ARWorldTrackingConfiguration.isSupported else {
      note = "World tracking unavailable"
      return
    }
    let tracker = ARSession()
    let config = ARWorldTrackingConfiguration()
    config.isLightEstimationEnabled = false
    tracker.delegate = self
    session = tracker
    last = -1
    running = true
    note = "Point forward and pan slowly to start"
    tracker.run(config)
  }
  func sessionWasInterrupted(_ session: ARSession) {
    if session === self.session { stop("Interrupted · Tap Resume") }
  }
  func session(_ session: ARSession, didFailWithError error: Error) {
    if session === self.session { stop(error.localizedDescription) }
  }
  func poll(_ plan: Plan, _ end: String) {
    guard running, ready, let frame = session?.currentFrame, frame.timestamp > last else { return }
    last = frame.timestamp
    guard case .normal = frame.camera.trackingState else {
      pose.freeze()
      note = "Tracking paused · Slowly scan a well-lit area"
      return
    }
    let t = frame.camera.transform
    let e = t.columns.3
    let z = t.columns.2
    var next = pose
    guard next.sample([e.x, e.y, e.z], [-z.x, -z.y, -z.z], gain: gain, plan: plan) else {
      stop("Tracking changed · Hold upright and resume")
      return
    }
    guide.update(next.position, next.heading, point(plan.destinations[end]!), plan)
    pose = next
    let hint = "Stay seated · Pause before pulling back to reset"
    if note != hint { note = hint }
  }
}
private let amber = Color(red: 1, green: 0.624, blue: 0.263)
extension View {
  func panel(_ radius: CGFloat = 17) -> some View {
    self.padding(12).background(
      Color(red: 0.055, green: 0.06, blue: 0.075).opacity(0.91),
      in: RoundedRectangle(cornerRadius: radius)
    )
    .overlay(RoundedRectangle(cornerRadius: radius).stroke(.white.opacity(0.13), lineWidth: 0.8))
  }
}
struct Explorer: View {
  @ObservedObject var driver: Driver
  @StateObject private var walk = Walkthrough()
  @Environment(\.scenePhase) private var phase
  private func chooseStart(_ key: String) {
    walk.start = key
    driver.large = false
    if key == driver.destination {
      driver.destination = key == "Juspay PS-9" ? "Lift lobby" : "Juspay PS-9"
    }
    walk.reset(driver.plan, driver.destination)
  }
  var demo: Bool { walk.mode == .testing }
  var body: some View {
    let p = walk.pose.position
    let heading = walk.pose.heading
    let g = walk.guide
    let state =
      demo ? Display(status: g.message, position: p, heading: heading, guide: g) : driver.display
    ZStack {
      Color.black.ignoresSafeArea()
      if demo {
        ModelView(
          pose: [
            [
              Double(p.x), Double(p.y), Double(heading.x), Double(heading.y),
              Double(walk.pose.pitch), Double(walk.pose.height),
            ]
          ]
            + g.cues.map {
              [
                Double($0.position.x), Double($0.position.y), Double($0.direction.x),
                Double($0.direction.y),
              ]
            }, ready: $walk.ready
        )
        .ignoresSafeArea().allowsHitTesting(false)
      } else {
        Camera(driver: driver).ignoresSafeArea()
      }
      VStack(alignment: .leading, spacing: 10) {
        VStack(spacing: 9) {
          HStack {
            Image("Namma").resizable().frame(width: 30, height: 30).clipShape(
              RoundedRectangle(cornerRadius: 7))
            Text("NAMMA SPACE").font(.system(size: 14, weight: .bold)).tracking(2)
            Spacer()
            if demo {
              Text(walk.running ? "TRACKING" : "VIRTUAL").font(.system(size: 10, weight: .bold))
                .tracking(1).foregroundStyle(
                  amber)
            } else {
              Menu {
                Button("Rescan") { driver.start() }
                Button("Save map") { driver.saveMap() }
                Button("Load map") { driver.loadMap() }
              } label: {
                Image(systemName: "ellipsis.circle").font(.title2)
              }.disabled(driver.saving)
            }
          }
          Picker("Mode", selection: $walk.mode) {
            ForEach(Mode.allCases, id: \.self) { Text($0.rawValue).tag($0) }
          }.pickerStyle(.segmented)
          if demo {
            Picker(
              "Starting model",
              selection: Binding(
                get: { walk.start != "Lift lobby" },
                set: { chooseStart($0 ? "South corridor" : "Lift lobby") }
              )
            ) {
              Text("Lift lobby").tag(false)
              Text("Hall & corridors").tag(true)
            }.pickerStyle(.segmented)
          }
        }.panel()
        Group {
          HStack(spacing: 7) {
            if demo {
              Menu {
                Button("Lift lobby") { chooseStart("Lift lobby") }
                Section("Hall & corridors") {
                  ForEach(Walkthrough.corridorStarts, id: \.self) { key in
                    Button(key) { chooseStart(key) }
                  }
                }
              } label: {
                Label(walk.start, systemImage: "circle.circle")
              }
              Image(systemName: "arrow.right").foregroundStyle(.secondary)
            }
            Menu {
              ForEach(driver.plan.destinations.keys.sorted(), id: \.self) { name in
                Button(name) {
                  driver.destination = name
                  if demo { walk.reroute(driver.plan, name) }
                }
              }
            } label: {
              Label(driver.destination, systemImage: "mappin").foregroundStyle(amber)
            }
            Spacer()
            Image(systemName: "chevron.down").font(.caption2)
          }.lineLimit(1).minimumScaleFactor(0.74).font(.subheadline.bold()).panel()
          if !driver.large {
            Button {
              driver.large = true
            } label: {
              FloorPlan(
                plan: driver.plan, state: state,
                goal: point(driver.plan.destinations[driver.destination]!)
              )
              .frame(width: 105, height: 125).overlay(alignment: .topTrailing) {
                Image(systemName: "arrow.up.left.and.arrow.down.right").font(.caption2).padding(9)
              }
            }
          }
        }
        Spacer()
        VStack(alignment: .leading, spacing: 10) {
          HStack {
            Text(state.status).font(.headline)
            Spacer()
            if state.guide.remaining > 0 {
              Text(String(format: "≈ %.1f m", state.guide.remaining)).monospacedDigit().font(
                .subheadline
              ).foregroundStyle(amber)
            }
          }
          if demo {
            HStack {
              Button {
                if walk.running { walk.stop() } else { walk.begin() }
              } label: {
                Label(
                  walk.running ? "Pause" : walk.note.hasPrefix("Stay seated") ? "Start" : "Resume",
                  systemImage: walk.running ? "pause.fill" : "play.fill")
              }.buttonStyle(.borderedProminent).foregroundStyle(.black).disabled(!walk.ready)
              Picker("Movement scale", selection: $walk.gain) {
                ForEach([Float(1), 3, 6], id: \.self) { value in
                  Text("\(Int(value))×").tag(value)
                }
              }.pickerStyle(.segmented).frame(maxWidth: 160)
              Spacer()
              Button {
                walk.reset(driver.plan, driver.destination)
              } label: {
                Image(systemName: "arrow.counterclockwise").frame(width: 36, height: 40)
              }.accessibilityLabel("Return to start")
            }
            Text(walk.ready ? walk.note : "Loading Powai models…").font(.caption).foregroundStyle(
              .secondary)
          } else {
            if !driver.mapNote.isEmpty { Text(driver.mapNote).font(.caption) }
            Text("Field test · Check your surroundings").font(.caption).foregroundStyle(.secondary)
          }
        }.panel()
      }.padding(.horizontal, 14).padding(.vertical, 6)
      if driver.large {
        VStack {
          HStack {
            Text("FLOOR PLAN").font(.caption.bold()).tracking(2)
            Spacer()
            Button("Close") { driver.large = false }
          }
          FloorPlan(
            plan: driver.plan, state: state,
            goal: point(driver.plan.destinations[driver.destination]!)
          ).aspectRatio(21.0 / 25, contentMode: .fit)
          Text("Powai  /  " + driver.destination).font(.subheadline)
        }.panel().padding(16)
      }
    }.foregroundStyle(.white).tint(amber).preferredColorScheme(.dark)
      .onAppear { walk.reset(driver.plan, driver.destination) }
      .onDisappear { walk.stop() }
      .onChange(of: walk.mode) { _, new in
        driver.large = false
        walk.ready = false
        if new == .testing {
          walk.reroute(driver.plan, driver.destination)
        } else {
          walk.stop()
        }
      }
      .onChange(of: walk.ready) { _, ready in if !ready && walk.running { walk.stop() } }
      .onChange(of: phase) { _, new in if new == .background { walk.stop() } }
      .onReceive(Timer.publish(every: 1 / 30.0, on: .main, in: .common).autoconnect()) { _ in
        guard phase == .active else { return }
        if demo { walk.poll(driver.plan, driver.destination) } else { driver.poll() }
      }
  }
}
