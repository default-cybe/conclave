import ConclaveKit
import SwiftUI

/// The iPad map (web map/MapCanvas.tsx, without WebGL): the hub in the middle, devices and
/// projects in columns to each side, curved links from each mark to its parent. Drag to pan,
/// pinch to zoom, Fit shows it all; a tap on a mark picks it.
struct MapCanvasView: View {
    let places: [MapPlace]
    /// The same marks all on the right, for a canvas narrower than both sides need.
    var narrow: [MapPlace] = []
    /// Files two agents change at once: a dashed fault link with the file's name.
    var conflicts: [MapConflict] = []
    /// Streams: full, quiet or lines (MapWords.streamModes).
    var streams = "full"
    let selected: String?
    let select: (String) -> Void
    @State private var offset: CGSize = .zero
    @State private var scale: CGFloat = 1
    /// Rows spread further than columns when the canvas is taller than the tree.
    @State private var stretch: CGFloat = 1
    /// Set by layout(for:) from the canvas width.
    @State private var shown: [MapPlace] = []
    @GestureState private var drag: CGSize = .zero
    @GestureState private var pinch: CGFloat = 1
    @State private var fitted = false
    @Environment(\.accessibilityReduceMotion) private var reduce
    /// Screenshots get the dots standing still, so the shot settles.
    private static let still = ProcessInfo.processInfo.arguments.contains("-mockHub")

    var body: some View {
        GeometryReader { geo in
            let k = min(max(scale * pinch, 0.3), 2.5)
            let c = CGPoint(x: geo.size.width / 2 + offset.width + drag.width, y: geo.size.height / 2 + offset.height + drag.height)
            ZStack(alignment: .topLeading) {
                Color.clear.contentShape(Rectangle())
                links(c, k)
                ForEach(shown) { p in mark(p, at: point(p, c, k), k: k) }
                conflictLabels(c, k)
            }
            .gesture(pan.simultaneously(with: zoom))
            .overlay(alignment: .bottomTrailing) {
                Button("Fit") { fit(geo.size) }.buttonStyle(CVButton(look: .outline)).padding(16).accessibilityIdentifier("map-fit")
            }
            .onAppear { if !fitted { fit(geo.size); fitted = true } }
            // the node column opening or a rotation changes the room: lay out and fit again
            .onChange(of: geo.size) { _, size in fit(size) }
            .onChange(of: places) { _, _ in shown = layout(for: geo.size.width) }
        }
        .clipped()
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("map-canvas")
    }

    private func point(_ p: MapPlace, _ c: CGPoint, _ k: CGFloat) -> CGPoint {
        CGPoint(x: c.x + p.x * k, y: c.y + p.y * k * stretch)
    }

    private func layout(for width: CGFloat) -> [MapPlace] {
        width < 720 && !narrow.isEmpty ? narrow : places
    }

    private func links(_ c: CGPoint, _ k: CGFloat) -> some View {
        let byId = Dictionary(shown.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        let paused = reduce || Self.still
        return TimelineView(.animation(minimumInterval: 1 / 30, paused: paused)) { tl in
            let t = paused ? 0.35 : tl.date.timeIntervalSinceReferenceDate
            Canvas { ctx, _ in drawLinks(ctx, byId, c, k, t: t) }
        }
        .allowsHitTesting(false)
    }

    /// Links, the streams on live ones (web map/streams.ts: dots flow from an agent up to its
    /// project and on to the hub, more of them with more tokens a second), and the conflicts.
    private func drawLinks(_ ctx: GraphicsContext, _ byId: [String: MapPlace], _ c: CGPoint, _ k: CGFloat, t: Double) {
            for p in shown {
                guard let parentId = p.parent, let q = byId[parentId] else { continue }
                let a = point(p, c, k), b = point(q, c, k)
                let mx = (a.x + b.x) / 2
                let c1 = CGPoint(x: mx, y: a.y), c2 = CGPoint(x: mx, y: b.y)
                var path = Path()
                path.move(to: a)
                path.addCurve(to: b, control1: c1, control2: c2)
                let live = p.state == "running" || p.state == "waiting"
                let tone = mapTone(p.state)
                ctx.stroke(path, with: .color(live ? tone.opacity(0.55) : Tone.rule2), lineWidth: live ? 1.5 : 1)
                let n = MapWords.streamDots(flow: p.flow, state: p.state, mode: streams)
                for i in 0..<n {
                    // one trip along the link takes 1.6 s; dots are spread evenly over it
                    let u = (t / 1.6 + Double(i) / Double(n)).truncatingRemainder(dividingBy: 1)
                    let at = bezier(a, c1, c2, b, u)
                    let r = 1.8 * (1 - u * 0.4)
                    let dot = Path(ellipseIn: CGRect(x: at.x - r, y: at.y - r, width: 2 * r, height: 2 * r))
                    ctx.fill(dot, with: .color(tone.opacity(0.9 - u * 0.5)))
                }
            }
            for x in conflicts {
                guard let ends = conflictEnds(x, byId, c, k) else { continue }
                var path = Path()
                path.move(to: ends.a)
                path.addQuadCurve(to: ends.b, control: ends.top)
                ctx.stroke(path, with: .color(Tone.fault), style: StrokeStyle(lineWidth: 1.25, dash: [4, 3]))
            }
    }

    private func bezier(_ p0: CGPoint, _ p1: CGPoint, _ p2: CGPoint, _ p3: CGPoint, _ u: Double) -> CGPoint {
        let v = 1 - u
        let w0 = v * v * v, w1 = 3 * v * v * u, w2 = 3 * v * u * u, w3 = u * u * u
        let x = w0 * p0.x + w1 * p1.x + w2 * p2.x + w3 * p3.x
        let y = w0 * p0.y + w1 * p1.y + w2 * p2.y + w3 * p3.y
        return CGPoint(x: x, y: y)
    }

    /// The two marks and the curve's control point, raised as the web's (MapCanvas conflicts).
    private func conflictEnds(_ x: MapConflict, _ byId: [String: MapPlace], _ c: CGPoint, _ k: CGFloat) -> (a: CGPoint, b: CGPoint, top: CGPoint)? {
        guard let p = byId[x.a], let q = byId[x.b] else { return nil }
        let a = point(p, c, k), b = point(q, c, k)
        let lift = min(60, abs(a.x - b.x) * 0.2 + 18)
        return (a, b, CGPoint(x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 - lift))
    }

    private func conflictLabels(_ c: CGPoint, _ k: CGFloat) -> some View {
        let byId = Dictionary(shown.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        return ForEach(conflicts, id: \.self) { x in
            if let ends = conflictEnds(x, byId, c, k) {
                // a quadratic curve's middle is halfway between the chord and the control point
                let mid = CGPoint(x: ends.top.x, y: ((ends.a.y + ends.b.y) / 2 + ends.top.y) / 2)
                Text(x.file).font(.mono(11)).foregroundStyle(Tone.fault).lineLimit(1)
                    .padding(.horizontal, 5).padding(.vertical, 1)
                    .background(Tone.bg, in: RoundedRectangle(cornerRadius: 3))
                    .overlay(RoundedRectangle(cornerRadius: 3).strokeBorder(Tone.fault.opacity(0.6), lineWidth: 1))
                    .fixedSize()
                    .position(mid)
                    .accessibilityLabel("Both change \(x.file)")
            }
        }
    }

    private func mark(_ p: MapPlace, at pt: CGPoint, k: CGFloat) -> some View {
        let on = p.id == selected
        let r: CGFloat = p.kind == .hub ? 9 : p.kind == .node ? 5 : 7
        // a leaf's label sits beside it on the outer side; a parent's above it
        let beside = p.leaf && p.side != 0
        // a label never runs into the next column's marks
        let w: CGFloat = min(180, max(96, MapLayout.column * k - 24))
        let lx = beside ? pt.x + CGFloat(p.side) * (r + 10 + w / 2) : pt.x
        let ly = beside ? pt.y : pt.y - r - 20
        let align: HorizontalAlignment = beside ? (p.side > 0 ? .leading : .trailing) : .center
        let frameAlign: Alignment = beside ? (p.side > 0 ? .leading : .trailing) : .center
        let weight: Font.Weight = on || p.kind != .node ? .semibold : .medium
        let fill: Color = p.kind == .node || p.kind == .hub ? mapTone(p.state) : Tone.raise
        let ring: Color = on ? Tone.fg : (p.kind == .node ? .clear : Tone.edge)
        let metaTint: Color = p.state == "waiting" && p.kind == .node ? Tone.warn : Tone.fg3
        let d = r * 2 + (on ? 4 : 0)
        return ZStack(alignment: .topLeading) {
            Circle()
                .fill(fill)
                .overlay(Circle().strokeBorder(ring, lineWidth: on ? 2 : 1))
                .frame(width: d, height: d)
                .position(pt)
                .accessibilityHidden(true)
            Button { select(p.id) } label: {
                VStack(alignment: align, spacing: 1) {
                    Text(p.title).font(.sans(13, weight)).foregroundStyle(Tone.fg).lineLimit(1)
                    if MapLayout.row * k * stretch >= 36, !p.meta.isEmpty {
                        Text(p.meta).font(.sans(11)).foregroundStyle(metaTint).lineLimit(1)
                    }
                }
                .frame(width: w, alignment: frameAlign)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .position(x: lx, y: ly)
            .accessibilityLabel([p.title, p.meta].filter { !$0.isEmpty }.joined(separator: ", "))
            .accessibilityAddTraits(on ? .isSelected : [])
            .accessibilityIdentifier("map-node-\(p.id)")
        }
    }

    private var pan: some Gesture {
        DragGesture(minimumDistance: 4)
            .updating($drag) { v, s, _ in s = v.translation }
            .onEnded { v in offset.width += v.translation.width; offset.height += v.translation.height }
    }

    private var zoom: some Gesture {
        MagnifyGesture()
            .updating($pinch) { v, s, _ in s = v.magnification }
            .onEnded { v in scale = min(max(scale * v.magnification, 0.3), 2.5) }
    }

    /// Everything in sight, labels included (they keep their size, so their room is in points),
    /// at most a little larger than life; rows spread out to use a tall canvas.
    private func fit(_ size: CGSize) {
        let ps = layout(for: size.width)
        shown = ps
        guard !ps.isEmpty, size.width > 0, size.height > 0 else { return }
        let xs = ps.map(\.x), ys = ps.map(\.y)
        let x0 = xs.min()!, x1 = xs.max()!, y0 = ys.min()!, y1 = ys.max()!
        // a leaf's label sits outside its mark; the hub's is centred over it
        let padL: CGFloat = ps.contains { $0.side < 0 } ? 200 : 100
        let padR: CGFloat = 200
        let kx = min(1.2, max(0.3, (size.width - padL - padR) / max(x1 - x0, 1)))
        let ky = min(1.8, max(kx, (size.height - 100) / max(y1 - y0, 1)))
        scale = kx
        stretch = ky / kx
        let left = x0 * kx - padL, right = x1 * kx + padR
        offset = CGSize(width: -(left + right) / 2, height: -(y0 + y1) / 2 * ky)
    }
}
