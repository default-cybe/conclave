import ConclaveKit
import SwiftUI

/// The free graph canvas (web features/graph/GraphCanvas.tsx in Canvas mode): the blocks where the
/// layout puts them (GraphLayout, the web's layout.ts) or where the owner dragged them, wires between
/// them, phase bands, a faint dot grid, a minimap, and Fit / zoom buttons. Drag the canvas to pan,
/// pinch to zoom, tap a block for its inspector; with `onMove`, drag a block to move it (saved to the
/// file's layout). A compact width gets the phone's one column.
struct GraphCanvasView: View {
    let graph: WorkflowGraph
    let runs: [String: CanvasWords.NodeRun]
    /// Positions the owner dragged (the layout side file).
    let saved: [String: GraphPoint]?
    /// The small word over a block's title: its catalog title or its kind.
    let kindWord: (GraphNode) -> String
    let selected: String?
    /// The failed or running block: the first view keeps it on screen.
    var focus: String?
    /// Picked while selecting (a program's Select): a check on the card.
    var picked: Set<String>?
    let tap: (String) -> Void
    /// The block's accessibility id: the list's ids (block-, step-, failed-), so the same tests find it.
    var tag: (GraphNode) -> String = { "gnode-\($0.id)" }
    /// A drop, snapped to the grid; nil: the blocks stay where they are (a run, a library workflow).
    var onMove: ((String, GraphPoint) -> Void)?

    @State private var vp = GraphLayout.Viewport(x: 24, y: 24, zoom: 1)
    @State private var fitted = false
    @State private var dragging: (id: String, at: GraphPoint)?
    @GestureState private var pan: CGSize = .zero
    @GestureState private var pinch: CGFloat = 1
    @Environment(\.horizontalSizeClass) private var sizeClass

    private var vertical: Bool { sizeClass == .compact }
    private var layout: GraphLayout.Layout {
        var s = saved ?? [:]
        if let d = dragging { s[d.id] = d.at }
        return GraphLayout.placed(graph, vertical: vertical, saved: s)
    }

    /// The viewport with a pan or pinch in progress put over it.
    private func live(_ size: CGSize) -> GraphLayout.Viewport {
        let z = min(max(vp.zoom * Double(pinch), 0.1), 1.6)
        // a pinch zooms about the canvas's middle
        let cx = Double(size.width) / 2, cy = Double(size.height) / 2
        let k = z / vp.zoom
        return GraphLayout.Viewport(x: cx - (cx - vp.x) * k + Double(pan.width), y: cy - (cy - vp.y) * k + Double(pan.height), zoom: z)
    }

    var body: some View {
        GeometryReader { geo in
            let l = layout
            let v = live(geo.size)
            ZStack(alignment: .topLeading) {
                dots(v).allowsHitTesting(false)
                Color.clear.contentShape(Rectangle())
                ForEach(Array(l.bands.enumerated()), id: \.offset) { _, b in band(b, v) }
                wires(l, v).allowsHitTesting(false)
                ForEach(graph.nodes) { n in
                    if let p = l.pos[n.id] { node(n, at: p, v) }
                }
            }
            .gesture(panGesture.simultaneously(with: pinchGesture))
            .overlay(alignment: .bottomLeading) { controls(geo.size, l) }
            .overlay(alignment: .bottomTrailing) { minimap(l, v, geo.size).padding(12) }
            .onAppear { canvasSize = geo.size; if !fitted { fit(geo.size, l); fitted = true } }
            .onChange(of: geo.size) { _, s in canvasSize = s; fit(s, layout) }
            // a blank program's first block: centre it
            .onChange(of: graph.nodes.isEmpty) { _, _ in fit(geo.size, layout) }
        }
        .clipped()
        .background(Tone.bg)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("graph-canvas")
    }

    private var panGesture: some Gesture {
        DragGesture(minimumDistance: 4)
            .updating($pan) { g, s, _ in s = g.translation }
            .onEnded { g in vp.x += Double(g.translation.width); vp.y += Double(g.translation.height) }
    }

    private var pinchGesture: some Gesture {
        MagnifyGesture()
            .updating($pinch) { g, s, _ in s = g.magnification }
            .onEnded { g in
                let z = min(max(vp.zoom * Double(g.magnification), 0.1), 1.6)
                let cx = Double(canvasSize.width) / 2, cy = Double(canvasSize.height) / 2
                vp = GraphLayout.Viewport(x: cx - (cx - vp.x) * z / vp.zoom, y: cy - (cy - vp.y) * z / vp.zoom, zoom: z)
            }
    }

    /// The canvas's size, for a pinch's end (it zooms about the middle).
    @State private var canvasSize: CGSize = .zero

    private func screen(_ p: GraphPoint, _ v: GraphLayout.Viewport) -> CGPoint { CGPoint(x: v.x + p.x * v.zoom, y: v.y + p.y * v.zoom) }

    /// The faint dot grid, 24 canvas points apart (web Background Dots gap 24).
    private func dots(_ v: GraphLayout.Viewport) -> some View {
        Canvas { ctx, size in
            let gap = 24 * v.zoom
            guard gap >= 6 else { return }
            let r = max(0.6, 0.6 * v.zoom)
            var x = v.x.truncatingRemainder(dividingBy: gap)
            if x < 0 { x += gap }
            while x < Double(size.width) {
                var y = v.y.truncatingRemainder(dividingBy: gap)
                if y < 0 { y += gap }
                while y < Double(size.height) {
                    ctx.fill(Path(ellipseIn: CGRect(x: x - r, y: y - r, width: r * 2, height: r * 2)), with: .color(Tone.rule2))
                    y += gap
                }
                x += gap
            }
        }
    }

    private func band(_ b: GraphLayout.Band, _ v: GraphLayout.Viewport) -> some View {
        VStack(alignment: .leading) {
            Text(b.title).font(.sans(13, .semibold)).foregroundStyle(Tone.fg3).padding(.horizontal, 16).padding(.top, 12)
            Spacer(minLength: 0)
        }
        .frame(width: b.w, height: b.h, alignment: .topLeading)
        .background(RoundedRectangle(cornerRadius: Radius.r3).fill(Tone.sunk.opacity(0.6)))
        .overlay(RoundedRectangle(cornerRadius: Radius.r3).strokeBorder(Tone.rule, lineWidth: 1))
        .scaleEffect(v.zoom, anchor: .topLeading)
        .frame(width: b.w * v.zoom, height: b.h * v.zoom, alignment: .topLeading)
        .offset(x: v.x + b.x * v.zoom, y: v.y + b.y * v.zoom)
        .allowsHitTesting(false)
    }

    /// Each wire from the right of its source to the left of its target (the phone's column: bottom to
    /// top), a running target's wire in signal.
    private func wires(_ l: GraphLayout.Layout, _ v: GraphLayout.Viewport) -> some View {
        let w = GraphLayout.nodeW, h = GraphLayout.nodeH
        return Canvas { ctx, _ in
            for e in graph.edges {
                guard let a = l.pos[e.from], let b = l.pos[e.to] else { continue }
                let from = screen(vertical ? GraphPoint(x: a.x + w / 2, y: a.y + h) : GraphPoint(x: a.x + w, y: a.y + h / 2), v)
                let to = screen(vertical ? GraphPoint(x: b.x + w / 2, y: b.y) : GraphPoint(x: b.x, y: b.y + h / 2), v)
                let bend = CGFloat(max(40 * v.zoom, Double(vertical ? abs(to.y - from.y) : abs(to.x - from.x)) / 2))
                var path = Path()
                path.move(to: from)
                if vertical { path.addCurve(to: to, control1: CGPoint(x: from.x, y: from.y + bend), control2: CGPoint(x: to.x, y: to.y - bend)) }
                else { path.addCurve(to: to, control1: CGPoint(x: from.x + bend, y: from.y), control2: CGPoint(x: to.x - bend, y: to.y)) }
                let hot = runs[e.to]?.state == "running"
                ctx.stroke(path, with: .color(hot ? Tone.signal : Tone.edge), lineWidth: hot ? 2 : 1.25)
            }
        }
    }

    private func tone(_ t: String) -> Color {
        switch t {
        case "signal": Tone.signal
        case "warn": Tone.warn
        case "ok": Tone.ok
        case "fault": Tone.fault
        default: Tone.fg3
        }
    }

    private func node(_ n: GraphNode, at p: GraphPoint, _ v: GraphLayout.Viewport) -> some View {
        let r = runs[n.id]
        let w = CanvasWords.word(r?.state ?? "")
        let on = n.id == selected || picked?.contains(n.id) == true
        let border = on ? Tone.signal : r?.state == "failed" ? Tone.fault : r?.state == "running" ? Tone.signal.opacity(0.6) : Tone.rule2
        let card = VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 6) {
                if let picked { Image(systemName: picked.contains(n.id) ? "checkmark.circle.fill" : "circle").foregroundStyle(picked.contains(n.id) ? Tone.signal : Tone.fg3) }
                Text(kindWord(n)).font(.mono(11)).foregroundStyle(Tone.fg3).lineLimit(1)
                Spacer(minLength: 4)
                if !w.0.isEmpty { Text(w.0).font(.sans(11.5)).foregroundStyle(tone(w.1)).lineLimit(1) }
            }
            Text(n.label.isEmpty ? n.id : n.label).font(.sans(14, .medium)).foregroundStyle(Tone.fg).lineLimit(2)
            if let e = r?.error { Text(e).font(.sans(11.5)).foregroundStyle(Tone.fault).lineLimit(1) }
            else if let val = r?.value { Text(val).font(.sans(11.5)).foregroundStyle(Tone.fg3).lineLimit(1) }
            Spacer(minLength: 0)
        }
        .padding(10)
        .frame(width: GraphLayout.nodeW, height: GraphLayout.nodeH, alignment: .topLeading)
        .background(RoundedRectangle(cornerRadius: Radius.r2).fill(Tone.raise))
        .overlay(RoundedRectangle(cornerRadius: Radius.r2).strokeBorder(border, lineWidth: on ? 2 : 1))
        .opacity(n.fn == true ? 0.7 : 1)
        .scaleEffect(v.zoom, anchor: .topLeading)
        .frame(width: GraphLayout.nodeW * v.zoom, height: GraphLayout.nodeH * v.zoom, alignment: .topLeading)
        .contentShape(Rectangle())
        .offset(x: v.x + p.x * v.zoom, y: v.y + p.y * v.zoom)
        return Group {
            if let onMove, !vertical {
                card.onTapGesture { tap(n.id) }
                    .gesture(DragGesture(minimumDistance: 6).onChanged { g in
                        // the block's place when the drag began; later changes add to it
                        let start = dragging?.id == n.id ? dragStart : p
                        if dragging?.id != n.id { dragStart = p }
                        dragging = (n.id, GraphPoint(x: start.x + Double(g.translation.width) / vp.zoom, y: start.y + Double(g.translation.height) / vp.zoom))
                    }.onEnded { _ in
                        if let d = dragging { onMove(d.id, GraphLayout.snap(d.at)) }
                        dragging = nil
                    })
            } else {
                card.onTapGesture { tap(n.id) }
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityAction { tap(n.id) }
        .accessibilityIdentifier(tag(n))
    }

    @State private var dragStart = GraphPoint(x: 0, y: 0)

    private func controls(_ size: CGSize, _ l: GraphLayout.Layout) -> some View {
        HStack(spacing: 6) {
            Button { zoom(by: 1.25, size) } label: { Image(systemName: "plus") }.accessibilityLabel("Zoom in")
            Button { zoom(by: 0.8, size) } label: { Image(systemName: "minus") }.accessibilityLabel("Zoom out")
            Button("Fit") { withAnimation(.easeOut(duration: 0.2)) { fit(size, l) } }.accessibilityIdentifier("graph-fit")
        }
        .buttonStyle(CVButton(look: .outline, height: 32))
        .padding(12)
    }

    private func zoom(by k: Double, _ size: CGSize) {
        let z = min(max(vp.zoom * k, 0.1), 1.6)
        let cx = Double(size.width) / 2, cy = Double(size.height) / 2
        withAnimation(.easeOut(duration: 0.15)) { vp = GraphLayout.Viewport(x: cx - (cx - vp.x) * z / vp.zoom, y: cy - (cy - vp.y) * z / vp.zoom, zoom: z) }
    }

    /// Readable with the start and the failed or running block on screen (web deskViewport); the
    /// phone's column centred at full size.
    private func fit(_ size: CGSize, _ l: GraphLayout.Layout) {
        guard size.width > 0, size.height > 0 else { return }
        if vertical { vp = GraphLayout.Viewport(x: max(8, (Double(size.width) - (GraphLayout.nodeW + 32)) / 2), y: 12, zoom: 1); return }
        vp = GraphLayout.deskViewport(GraphLayout.bounds(l), focus: focus.flatMap { l.pos[$0] }, canvas: (Double(size.width), Double(size.height)))
    }

    /// The whole graph small, the part on screen as a frame; a tap or drag there moves the view to it.
    @ViewBuilder private func minimap(_ l: GraphLayout.Layout, _ v: GraphLayout.Viewport, _ size: CGSize) -> some View {
        let b = GraphLayout.bounds(l)
        let mw: Double = 180, mh: Double = 120
        if !vertical, b.w > 0, b.h > 0 {
            let k = min(mw / b.w, mh / b.h) * 0.9
            let ox = (mw - b.w * k) / 2 - b.x * k, oy = (mh - b.h * k) / 2 - b.y * k
            Canvas { ctx, _ in
                for band in l.bands { ctx.stroke(Path(CGRect(x: ox + band.x * k, y: oy + band.y * k, width: band.w * k, height: band.h * k)), with: .color(Tone.rule2), lineWidth: 1) }
                for n in graph.nodes {
                    guard let p = l.pos[n.id] else { continue }
                    let s = runs[n.id]?.state
                    let c = s == "failed" ? Tone.fault : s == "running" ? Tone.signal : s == "done" || s == "cached" ? Tone.ok : Tone.fg4
                    ctx.fill(Path(CGRect(x: ox + p.x * k, y: oy + p.y * k, width: GraphLayout.nodeW * k, height: GraphLayout.nodeH * k)), with: .color(c.opacity(0.8)))
                }
                // the part on screen
                let r = CGRect(x: ox + (-v.x / v.zoom) * k, y: oy + (-v.y / v.zoom) * k, width: Double(size.width) / v.zoom * k, height: Double(size.height) / v.zoom * k)
                ctx.stroke(Path(r), with: .color(Tone.signal), lineWidth: 1.5)
            }
            .frame(width: mw, height: mh)
            .background(RoundedRectangle(cornerRadius: Radius.r2).fill(Tone.raise))
            .overlay(RoundedRectangle(cornerRadius: Radius.r2).strokeBorder(Tone.rule, lineWidth: 1))
            .contentShape(Rectangle())
            .gesture(DragGesture(minimumDistance: 0).onChanged { g in
                // the touched point becomes the canvas's middle
                let gx = (Double(g.location.x) - ox) / k, gy = (Double(g.location.y) - oy) / k
                vp = GraphLayout.Viewport(x: Double(size.width) / 2 - gx * vp.zoom, y: Double(size.height) / 2 - gy * vp.zoom, zoom: vp.zoom)
            })
            .accessibilityLabel("Minimap")
        }
    }
}
