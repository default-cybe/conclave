import ConclaveKit
import SceneKit
import SwiftUI

/// Memory > Map > 3D (web HoloCanvas.tsx, drawn with SceneKit instead of WebGL): every item a dot in its
/// area's ball around the core, links as lines, area names that face the camera. Drag turns it, pinch
/// zooms, a tap picks an item. Items written after the time cut fade back.
struct MemoryHoloView: UIViewRepresentable {
    let graph: MemoryGraph
    /// Layout: Clusters (false) or Timeline (web MemoryMap space toggle).
    var timeline = false
    let cut: Int64?
    let picked: Int?
    let colors: (String) -> Color
    let pick: (Int?) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(pick: pick) }

    func makeUIView(context: Context) -> SCNView {
        let v = SCNView()
        v.backgroundColor = .clear
        v.antialiasingMode = .multisampling4X
        v.allowsCameraControl = true
        v.defaultCameraController.interactionMode = .orbitTurntable
        v.addGestureRecognizer(UITapGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.tap(_:))))
        build(v, context.coordinator)
        return v
    }

    func updateUIView(_ v: SCNView, context: Context) {
        context.coordinator.pick = pick
        if context.coordinator.graph != graph || context.coordinator.timeline != timeline { build(v, context.coordinator) }
        // fade items after the cut, ring the picked one
        for (i, node) in context.coordinator.dots.enumerated() {
            node.opacity = graph.isAfter(i, cut) ? 0.12 : 1
            node.childNode(withName: "ring", recursively: false)?.isHidden = picked != i
        }
    }

    private func build(_ v: SCNView, _ c: Coordinator) {
        let h = timeline ? MemoryHolo.timeline(graph) : MemoryHolo.layout(graph)
        let scene = SCNScene()
        let root = scene.rootNode
        c.graph = graph
        c.timeline = timeline
        if timeline { root.addChildNode(axis(h)) }
        c.dots = graph.nodes.indices.map { i in dot(graph.nodes[i], at: h.pos[i], index: i) }
        c.dots.forEach(root.addChildNode)
        root.addChildNode(lines(h))
        for a in h.areas { root.addChildNode(label(a.name, at: a.center, above: a.radius)) }
        let camera = SCNNode()
        camera.camera = SCNCamera()
        camera.camera?.zFar = h.extent * 8
        camera.position = SCNVector3(0, Float(h.extent * 0.35), Float(h.extent * 2.3))
        camera.look(at: SCNVector3(0, 0, 0))
        root.addChildNode(camera)
        v.scene = scene
        v.pointOfView = camera
    }

    private func dot(_ n: MemoryGraphNode, at p: HoloPoint, index: Int) -> SCNNode {
        let r = CGFloat(min(3 + Double(n.degree) * 0.8, 9))
        let s = SCNSphere(radius: r)
        s.segmentCount = 12
        s.firstMaterial?.diffuse.contents = UIColor(colors(n.kind))
        s.firstMaterial?.lightingModel = .constant
        let node = SCNNode(geometry: s)
        node.position = SCNVector3(Float(p.x), Float(p.y), Float(p.z))
        node.name = "\(index)"
        // the billboard turns the holder to the camera; the torus inside stands up to face it
        let torus = SCNNode(geometry: SCNTorus(ringRadius: r + 4, pipeRadius: 0.9))
        torus.geometry?.firstMaterial?.diffuse.contents = UIColor(Tone.fg)
        torus.geometry?.firstMaterial?.lightingModel = .constant
        torus.eulerAngles.x = .pi / 2
        let ring = SCNNode()
        ring.name = "ring"
        ring.isHidden = true
        ring.constraints = [SCNBillboardConstraint()]
        ring.addChildNode(torus)
        node.addChildNode(ring)
        return node
    }

    /// Timeline: the time spine, oldest left, with its month labels.
    private func axis(_ h: HoloLayout) -> SCNNode {
        let half = Float(MemoryHolo.span / 2)
        let geo = SCNGeometry(sources: [SCNGeometrySource(vertices: [SCNVector3(-half, 0, 0), SCNVector3(half, 0, 0)])],
                              elements: [SCNGeometryElement(indices: [Int32(0), 1], primitiveType: .line)])
        geo.firstMaterial?.diffuse.contents = UIColor(Tone.fg3)
        geo.firstMaterial?.lightingModel = .constant
        let node = SCNNode(geometry: geo)
        // a label every few months so they do not pile up
        let every = max(1, h.ticks.count / 12)
        for (k, t) in h.ticks.enumerated() where k % every == 0 {
            node.addChildNode(label(t.label, at: HoloPoint(t.x, -24, 0), above: 0))
        }
        return node
    }

    /// Every link in one line geometry.
    private func lines(_ h: HoloLayout) -> SCNNode {
        var verts: [SCNVector3] = []
        var idx: [Int32] = []
        for (a, b) in graph.links {
            let pts = MemoryHolo.link(h, graph, a, b)
            let base = Int32(verts.count)
            verts += pts.map { SCNVector3(Float($0.x), Float($0.y), Float($0.z)) }
            for k in 0..<(pts.count - 1) { idx += [base + Int32(k), base + Int32(k) + 1] }
        }
        let geo = SCNGeometry(sources: [SCNGeometrySource(vertices: verts)], elements: [SCNGeometryElement(indices: idx, primitiveType: .line)])
        geo.firstMaterial?.diffuse.contents = UIColor(Tone.fg4).withAlphaComponent(0.45)
        geo.firstMaterial?.lightingModel = .constant
        return SCNNode(geometry: geo)
    }

    private func label(_ text: String, at c: HoloPoint, above r: Double) -> SCNNode {
        let t = SCNText(string: text, extrusionDepth: 0)
        t.font = UIFont.systemFont(ofSize: 10, weight: .semibold)
        t.flatness = 0.2
        t.firstMaterial?.diffuse.contents = UIColor(Tone.fg2)
        t.firstMaterial?.lightingModel = .constant
        let node = SCNNode(geometry: t)
        let (lo, hi) = node.boundingBox
        node.pivot = SCNMatrix4MakeTranslation((hi.x - lo.x) / 2 + lo.x, lo.y, 0)
        node.position = SCNVector3(Float(c.x), Float(c.y + r + 6), Float(c.z))
        node.scale = SCNVector3(1.6, 1.6, 1.6)
        node.constraints = [SCNBillboardConstraint()]
        return node
    }

    @MainActor final class Coordinator: NSObject {
        var pick: (Int?) -> Void
        var graph: MemoryGraph?
        var timeline = false
        var dots: [SCNNode] = []
        init(pick: @escaping (Int?) -> Void) { self.pick = pick }

        @objc func tap(_ g: UITapGestureRecognizer) {
            guard let v = g.view as? SCNView else { return }
            let hit = v.hitTest(g.location(in: v), options: [.searchMode: SCNHitTestSearchMode.closest.rawValue])
            let i = hit.lazy.compactMap { r in (r.node.name.flatMap(Int.init) ?? r.node.parent?.name.flatMap(Int.init)) }.first
            pick(i)
        }
    }
}

/// The memory map's time: a slider over the months memory spans. Items written after the handle step
/// back; the right end is everything (web TimeScrubber.tsx).
struct MemoryTimeScrubber: View {
    let lo: Int64
    let hi: Int64
    @Binding var cut: Int64?
    let existed: Int

    var body: some View {
        HStack(spacing: 10) {
            Slider(value: Binding(
                get: { Double((cut ?? hi) - lo) / Double(max(1, hi - lo)) },
                set: { v in cut = MemoryTimeWords.settle(lo + Int64(v * Double(hi - lo)), lo: lo, hi: hi) }
            ))
            .tint(Tone.fg2)
            .accessibilityLabel("Show memory as it was on a day")
            .accessibilityValue(MemoryTimeWords.label(cut))
            .accessibilityIdentifier("memory-time")
            VStack(alignment: .trailing, spacing: 1) {
                Text(cut == nil ? "All time" : MemoryTimeWords.label(cut)).font(.sans(12.5, .medium)).foregroundStyle(cut == nil ? Tone.fg3 : Tone.fg)
                if cut != nil {
                    Button("Show all") { cut = nil }.font(.sans(12.5)).foregroundStyle(Tone.signal).buttonStyle(.plain)
                }
            }
            .frame(minWidth: 112, alignment: .trailing)
        }
        if cut != nil {
            Text("\(existed) existed then").font(.sans(12)).foregroundStyle(Tone.fg3)
        }
    }
}
