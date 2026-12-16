import ConclaveKit
import SwiftUI

/// Memory > Map (Android MemoryMapScreen, web /memory/map), Tree or Rings. Tree is the mind map as an
/// outline: the brain's areas, each opening to its items (8, then 20 more at a time); an item becomes the
/// centre, its links grouped by label, and any of them can be the next centre. Rings: every item on one
/// circle, grouped by kind, links drawn through the middle. Owner only: a member gets the hub's 403 as
/// a line. 3D: the web's Clusters view drawn with SceneKit. A time slider under every view steps back
/// the items written after its handle.
struct MemoryMapView: View {
    let hub: HubModel
    let back: () -> Void
    @State private var graph: MemoryGraph?
    @State private var error: String?
    @State private var picked: Int?
    /// The view, remembered on this device as on the web.
    @AppStorage("memoryMapView") private var mode = "tree"
    /// Tree: the item in the middle (nil: the brain), the areas open, and how many items each shows.
    @State private var center: Int?
    @State private var open: Set<String> = []
    @State private var shown: [String: Int] = [:]
    /// Time: show memory as it was then (nil: everything).
    @State private var cut: Int64?
    /// 3D layout: "clusters" or "timeline" (web MemoryMap space).
    @State private var space = "clusters"

    var body: some View {
        Page(title: "Memory map", sub: graph.map { "\($0.nodes.count) items, \($0.links.count) links" }) {
            Button(action: back) { Label("Memory", systemImage: "chevron.left") }.buttonStyle(CVButton(look: .quiet, height: 32))
        } content: {
            if let error { ErrorBox(message: error) { Task { await load() } } }
            if let g = graph {
                if g.nodes.isEmpty {
                    EmptyLine(text: "No memory yet. Items show here once sessions save what they learn.")
                } else {
                    // its own width, at the left edge: in a 260 frame it sat centred, indented from the page
                    Segmented(options: [("tree", "Tree"), ("rings", "Rings"), ("3d", "3D")], selection: $mode, id: "mapview").fixedSize()
                    if let s = g.timeSpan { MemoryTimeScrubber(lo: s.lo, hi: s.hi, cut: $cut, existed: g.existed(cut)) }
                    if mode == "3d" {
                        Segmented(options: [("clusters", "Clusters"), ("timeline", "Timeline")], selection: $space, id: "maplayout").fixedSize()
                            .accessibilityLabel("Layout")
                        holo(g)
                        Text(space == "clusters"
                             ? "Each point is an item, bigger the more it links, higher the newer; each cluster an area; each line a real link, bent through the middle when it crosses areas."
                             : "Time runs left to right, oldest first; each lane around the axis is an area; each line a real link, bent through the time axis when it crosses areas.")
                            .font(.sans(12.5)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
                        if let i = picked, g.nodes.indices.contains(i) { detail(g, i) }
                        legend(g)
                    } else if mode == "rings" {
                        rings(g)
                        if let i = picked, g.nodes.indices.contains(i) { detail(g, i) }
                        legend(g)
                    } else {
                        tree(g)
                    }
                }
            } else if error == nil {
                LoadingLine()
            }
        }
        .task { await load() }
    }

    private func holo(_ g: MemoryGraph) -> some View {
        MemoryHoloView(graph: g, timeline: space == "timeline", cut: cut, picked: picked, colors: kindColor) { picked = $0 }
            .aspectRatio(1, contentMode: .fit)
            .frame(maxWidth: 720)
            .frame(maxWidth: .infinity)
            .panel(Tone.raise, radius: Radius.r3, border: Tone.rule)
            .accessibilityLabel("Memory in 3D, \(g.existed(cut)) items")
            .accessibilityIdentifier("memory-holo")
    }

    private func rings(_ g: MemoryGraph) -> some View {
        let angles = g.ringAngles()
        return GeometryReader { geo in
            let side = min(geo.size.width, geo.size.height)
            let c = CGPoint(x: geo.size.width / 2, y: geo.size.height / 2)
            let r = side / 2 - 18
            let at = { (i: Int) in CGPoint(x: c.x + r * cos(angles[i]), y: c.y + r * sin(angles[i])) }
            ZStack {
                // links bend through the middle, so a busy map still reads
                Canvas { ctx, _ in
                    for (a, b) in g.links {
                        var p = Path()
                        p.move(to: at(a))
                        p.addQuadCurve(to: at(b), control: c)
                        let lit = picked == a || picked == b
                        ctx.stroke(p, with: .color(lit ? Tone.signal : Tone.fg4.opacity(0.35)), lineWidth: lit ? 1.4 : 0.6)
                    }
                }
                ForEach(g.nodes.indices, id: \.self) { i in
                    let n = g.nodes[i]
                    Circle().fill(kindColor(n.kind)).frame(width: dotSize(n), height: dotSize(n))
                        .opacity(g.isAfter(i, cut) ? 0.15 : 1)
                        .overlay { if picked == i { Circle().stroke(Tone.fg, lineWidth: 2).frame(width: dotSize(n) + 6, height: dotSize(n) + 6) } }
                        .frame(width: 28, height: 28).contentShape(Rectangle())
                        .position(at(i))
                        .onTapGesture { picked = picked == i ? nil : i }
                        .accessibilityLabel(n.title.isEmpty ? n.kind : n.title)
                        .accessibilityAddTraits(.isButton)
                }
            }
        }
        .aspectRatio(1, contentMode: .fit)
        .frame(maxWidth: 640)
        .frame(maxWidth: .infinity)
        .panel(Tone.raise, radius: Radius.r3, border: Tone.rule)
    }

    @ViewBuilder private func tree(_ g: MemoryGraph) -> some View {
        if let c = center, g.nodes.indices.contains(c) {
            let n = g.nodes[c]
            HStack(spacing: 8) {
                Button { center = nil } label: { Label("The brain", systemImage: "chevron.left") }.buttonStyle(CVButton(look: .quiet, height: 30))
                Text(n.area.isEmpty ? n.kind : "\(n.area), \(n.kind)").font(.sans(12.5)).foregroundStyle(Tone.fg3)
            }
            Text(n.title.isEmpty ? "Untitled" : n.title).font(.sans(17, .semibold)).foregroundStyle(Tone.fg).fixedSize(horizontal: false, vertical: true)
            let groups = g.linkGroups(c)
            if groups.isEmpty { EmptyLine(text: "No links yet.") }
            ForEach(groups, id: \.label) { grp in
                CardSection(title: "\(grp.label), \(grp.items.count)") { itemRows(g, grp.items, key: "g:\(c):\(grp.label)") }
            }
        } else {
            let areas = g.areas()
            Text("\(g.nodes.count) items in \(areas.count) areas. Open an area, or tap an item to see what it links to.")
                .font(.sans(13)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
            CardSection(title: "The brain") {
                ForEach(areas, id: \.name) { a in
                    Button { if open.contains(a.name) { open.remove(a.name) } else { open.insert(a.name) } } label: {
                        CardRow(label: a.name) {
                            HStack(spacing: 8) {
                                Text("\(a.items.count)").font(.sans(13)).monospacedDigit().foregroundStyle(Tone.fg3)
                                Image(systemName: open.contains(a.name) ? "chevron.down" : "chevron.right").font(.system(size: 11, weight: .semibold)).foregroundStyle(Tone.fg3)
                            }
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(QuietPress(radius: 0))
                    .accessibilityHint(open.contains(a.name) ? "Closes the area" : "Opens the area")
                    if open.contains(a.name) { itemRows(g, a.items, key: "a:\(a.name)").padding(.leading, 16) }
                }
            }
        }
    }

    /// Up to 8 items, then "N more" adds 20 at a time (MemoryGraphModel CAP_AREA, MORE_STEP).
    @ViewBuilder private func itemRows(_ g: MemoryGraph, _ items: [Int], key: String) -> some View {
        let items = items.filter { !g.isAfter($0, cut) }
        let cap: Int = shown[key] ?? 8
        ForEach(items.prefix(cap), id: \.self) { i in
            let n = g.nodes[i]
            Button { center = i; picked = i } label: {
                CardRow(label: n.title.isEmpty ? n.kind : n.title, detail: n.degree > 0 ? "\(n.kind), \(n.degree) links" : n.kind) {
                    Circle().fill(kindColor(n.kind)).frame(width: 8, height: 8)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(QuietPress(radius: 0))
        }
        if items.count > cap {
            Button("\(items.count - cap) more") { shown[key] = cap + 20 }
                .font(.sans(13.5, .medium)).foregroundStyle(Tone.signal).padding(.horizontal, 14).padding(.vertical, 10)
        }
    }

    private func detail(_ g: MemoryGraph, _ i: Int) -> some View {
        let n = g.nodes[i]
        let links = g.neighbours(i)
        return CardSection(title: n.kind.capitalized, note: links.isEmpty ? "No links." : nil) {
            CardRow(label: n.title.isEmpty ? "Untitled" : n.title, detail: n.area.isEmpty ? nil : n.area) { EmptyView() }
            ForEach(Array(links.prefix(12).enumerated()), id: \.offset) { _, l in
                Button { picked = g.nodes.firstIndex(of: l.0) } label: {
                    CardRow(label: l.0.title.isEmpty ? l.0.kind : l.0.title, detail: l.1.isEmpty ? l.0.kind : "\(l.1) · \(l.0.kind)") {
                        Image(systemName: "chevron.right").font(.system(size: 11, weight: .semibold)).foregroundStyle(Tone.fg3)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(QuietPress(radius: 0))
            }
        }
    }

    private func legend(_ g: MemoryGraph) -> some View {
        let kinds = Array(Set(g.nodes.map(\.kind))).sorted()
        // a grid, not one row: five kinds in a row on a phone broke words ("procedur / e 1")
        return LazyVGrid(columns: [GridItem(.adaptive(minimum: 96), spacing: 10, alignment: .leading)], alignment: .leading, spacing: 6) {
            ForEach(kinds, id: \.self) { k in
                HStack(spacing: 5) {
                    Circle().fill(kindColor(k)).frame(width: 8, height: 8)
                    Text("\(k) \(g.nodes.filter { $0.kind == k }.count)").font(.sans(12)).foregroundStyle(Tone.fg3).lineLimit(1).fixedSize()
                }
            }
        }
    }

    private func dotSize(_ n: MemoryGraphNode) -> CGFloat { min(6 + CGFloat(n.degree) * 1.5, 16) }

    private func kindColor(_ kind: String) -> Color {
        switch kind {
        case "fact": Tone.signal
        case "profile": Tone.ok
        case "procedure": Tone.warn
        case "episode": Tone.fault
        case "session": Tone.fg2
        default: Tone.fg4
        }
    }

    private func load() async {
        do {
            graph = try await hub.client.memoryGraph()
            error = nil
        } catch let e as ConclaveAPIError where e.status == 403 {
            error = "The memory map is the hub owner's."
        } catch {
            if error is CancellationError { return }
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }
}
