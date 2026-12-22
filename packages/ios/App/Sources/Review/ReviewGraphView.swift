import ConclaveKit
import SwiftUI

/// One hunt's evidence map, the Map tab of its desk (web features/review/EvidenceGraph.tsx): its project,
/// recorded locations, findings and shared remediation in four columns, wired only where the rows record
/// a link. No attack paths: findings are never linked to each other. Pan by scrolling, pinch or the
/// buttons to zoom, tap a node to light its neighbours, tap a project to fold it, and tap a finding to
/// open it in This session.
struct ReviewGraphView: View {
    let rows: [ReviewRow]
    let pick: (ReviewRow) -> Void
    @State private var state: ReviewState?
    @State private var query = ""
    @State private var collapsed: Set<String> = []
    @State private var selected: String?
    @State private var zoom = 1.0
    @State private var pinch = 1.0
    /// The rows' identity when the folds were set: a new set of findings opens fresh.
    @State private var dataset = ""

    var body: some View {
        var f = ReviewBoard.Filter()
        f.state = state
        f.query = query
        let shown = ReviewBoard.pick(rows, f)
        let g = ReviewBoard.graph(shown, collapsed: collapsed)
        let lit = ReviewBoard.neighbours(g, selected)
        let scale = min(2, max(0.4, zoom * pinch))
        return VStack(alignment: .leading, spacing: 10) {
            Segmented(options: [(nil as ReviewState?, "All")] + ReviewBoard.states.map { (Optional($0), $0.rawValue.capitalized) }, selection: $state, id: "graph-state")
            HStack(spacing: 8) {
                TextField("Find in the map", text: $query).font(.sans(14)).autocorrectionDisabled().textInputAutocapitalization(.never)
                    .padding(8).panel(Tone.raise, radius: Radius.r2, border: Tone.rule)
                Button { zoom = max(0.4, zoom / 1.25) } label: { Image(systemName: "minus.magnifyingglass") }.buttonStyle(CVButton(look: .quiet)).accessibilityLabel("Zoom out")
                Button { zoom = min(2, zoom * 1.25) } label: { Image(systemName: "plus.magnifyingglass") }.buttonStyle(CVButton(look: .quiet)).accessibilityLabel("Zoom in")
                Button("Fit") { zoom = 1 }.buttonStyle(CVButton(look: .quiet))
            }
            Text(summary(g, shown)).font(.sans(12.5)).foregroundStyle(Tone.fg3)
            if g.nodes.isEmpty {
                EmptyLine(text: "Nothing matches these filters.")
            } else {
                ScrollView([.horizontal, .vertical]) {
                    canvas(g, lit).scaleEffect(scale, anchor: .topLeading)
                        .frame(width: g.width * scale + 24, height: g.height * scale + 24, alignment: .topLeading)
                }
                .frame(height: 460)
                .panel(Tone.sunk, radius: Radius.r3, border: Tone.rule)
                .gesture(MagnifyGesture().onChanged { pinch = $0.magnification }.onEnded { _ in zoom = scale; pinch = 1 })
                .accessibilityElement(children: .contain)
                .accessibilityLabel("Evidence map")
            }
        }
        .onAppear { refold() }
        .onChange(of: rows.map(\.id)) { _, _ in refold() }
    }

    private func summary(_ g: ReviewBoard.Graph, _ shown: [ReviewRow]) -> String {
        var s = "\(shown.count) of \(rows.count) findings. Links are only what the rows record: project, location and the same remediation text."
        if g.omitted > 0 { s += " \(g.omitted) more are not drawn (limit \(ReviewBoard.drawLimit)); filter to see them." }
        return s
    }

    /// Over ReviewBoard.collapseAt rows, projects open folded.
    private func refold() {
        let key = rows.map { $0.sessionId + "\u{1F}" + $0.id }.joined(separator: "\u{1E}")
        guard key != dataset else { return }
        dataset = key
        selected = nil
        collapsed = rows.count > ReviewBoard.collapseAt ? Set(ReviewBoard.graph(rows, collapsed: []).nodes.filter { $0.kind == .project }.map(\.id)) : []
    }

    private func canvas(_ g: ReviewBoard.Graph, _ lit: Set<String>) -> some View {
        let at = Dictionary(uniqueKeysWithValues: g.nodes.map { ($0.id, $0) })
        return ZStack(alignment: .topLeading) {
            Path { p in
                for e in g.edges {
                    guard let a = at[e.from], let b = at[e.to] else { continue }
                    let s = CGPoint(x: a.x + ReviewBoard.nodeW + 12, y: a.y + ReviewBoard.nodeH / 2 + 12)
                    let t = CGPoint(x: b.x + 12, y: b.y + ReviewBoard.nodeH / 2 + 12)
                    p.move(to: s)
                    p.addCurve(to: t, control1: CGPoint(x: (s.x + t.x) / 2, y: s.y), control2: CGPoint(x: (s.x + t.x) / 2, y: t.y))
                }
            }
            .stroke(Tone.rule2, lineWidth: 1)
            if let sel = selected {
                Path { p in
                    for e in g.edges where e.from == sel || e.to == sel {
                        guard let a = at[e.from], let b = at[e.to] else { continue }
                        let s = CGPoint(x: a.x + ReviewBoard.nodeW + 12, y: a.y + ReviewBoard.nodeH / 2 + 12)
                        let t = CGPoint(x: b.x + 12, y: b.y + ReviewBoard.nodeH / 2 + 12)
                        p.move(to: s)
                        p.addCurve(to: t, control1: CGPoint(x: (s.x + t.x) / 2, y: s.y), control2: CGPoint(x: (s.x + t.x) / 2, y: t.y))
                    }
                }
                .stroke(Tone.signal, lineWidth: 2)
            }
            ForEach(g.nodes) { n in node(n, dim: selected != nil && !lit.contains(n.id)) }
        }
        .frame(width: g.width + 24, height: g.height + 24, alignment: .topLeading)
    }

    private func node(_ n: ReviewBoard.Node, dim: Bool) -> some View {
        let tint: Color = n.kind == .finding ? (n.rows.first?.state.tone ?? Tone.fg3) : n.kind == .fix ? Tone.signal : Tone.fg3
        let kind = ["Project", "Location", "Finding", "Shared remediation"][n.kind.rawValue]
        return Button {
            if n.kind == .project, n.collapsed || selected == n.id {
                if collapsed.contains(n.id) { collapsed.remove(n.id) } else { collapsed.insert(n.id) }
            }
            selected = n.id
            if n.kind == .finding, let r = n.rows.first { pick(r) }
        } label: {
            HStack(spacing: 8) {
                RoundedRectangle(cornerRadius: 2).fill(tint).frame(width: 3)
                VStack(alignment: .leading, spacing: 2) {
                    Text(n.label).font(n.kind == .asset || n.kind == .fix ? .mono(12) : .sans(13, .medium)).foregroundStyle(Tone.fg).lineLimit(1)
                    Text(n.collapsed ? "\(n.rows.count) findings folded · \(ReviewBoard.stateWords(n.rows))" : n.sub).font(.sans(11.5)).foregroundStyle(Tone.fg3).lineLimit(1)
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 8)
            .frame(width: ReviewBoard.nodeW, height: ReviewBoard.nodeH)
            .panel(Tone.card, radius: Radius.r2, border: selected == n.id ? Tone.signal : Tone.rule)
            .opacity(dim ? 0.35 : 1)
        }
        .buttonStyle(.plain)
        .offset(x: n.x + 12, y: n.y + 12)
        .accessibilityLabel("\(kind): \(n.label), \(n.collapsed ? "folded, \(n.rows.count) findings" : n.sub)")
        .accessibilityHint(n.kind == .project ? "Tap twice to fold or unfold" : n.kind == .finding ? "Opens the finding" : "Lights its links")
    }
}
