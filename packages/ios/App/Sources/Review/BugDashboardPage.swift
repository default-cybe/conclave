import ConclaveKit
import SwiftUI

/// The Bug dashboard (web features/review/BugDashboard.tsx): every bug you found and where its report
/// stands. Read only: a change is asked for in a chat.
struct BugDashboardPage: View {
    let hub: HubModel
    @State private var bugs: [SecurityBug]?
    /// The last read failed; `bugs` may be old.
    @State private var failed: String?
    @State private var oldHub = false
    @State private var modeError: String?
    @State private var status: String?
    @State private var query = ""
    @State private var sort = BugBoard.Sort.status
    @State private var opened: Set<String> = []
    @Environment(\.dynamicTypeSize) private var textSize

    var body: some View {
        Page(title: "Bug dashboard", sub: bugs.flatMap { $0.isEmpty ? nil : BugBoard.summary($0) }) {} content: {
            VStack(alignment: .leading, spacing: 10) {
                if hub.me?.modeOn("security") == false { modeOff }
                if oldHub {
                    EmptyLine(text: "This hub has no Bug dashboard yet. Update the hub to see your bugs here.")
                } else {
                    if let failed {
                        ErrorBox(message: bugs == nil ? "The bugs could not be read: \(failed)." : "The last read failed, so this may be old: \(failed).") { Task { await load() } }
                    }
                    if let bugs {
                        if bugs.isEmpty {
                            EmptyLine(text: "No bugs yet. Tell the Security agent about one, for example: add the acme invoice bug, high, CWE-639, reported today.")
                        } else {
                            list(bugs)
                        }
                    } else if failed == nil {
                        LoadingLine()
                    }
                }
            }
        }
        .refreshable { await load() }
        .task { await load() }
    }

    private func load() async {
        if bugs == nil { failed = nil }
        do {
            bugs = try await hub.client.bugs()
            (failed, oldHub) = (nil, false)
        } catch {
            if error is CancellationError || (error as? URLError)?.code == .cancelled { return }
            if ReviewSupport.missing(error) { oldHub = true } else { failed = ReviewStore.words(error).trimmingCharacters(in: CharacterSet(charactersIn: ".")) }
        }
    }

    private var modeOff: some View {
        HStack {
            Text(modeError.map { "Could not save. " + $0 } ?? "Security is off in Settings.").font(.sans(13)).foregroundStyle(modeError == nil ? Tone.fg3 : Tone.fault)
            Spacer(minLength: 8)
            Button("Turn it on") {
                Task {
                    do {
                        try await hub.client.updateMe(["modes": .object(["security": .bool(true)])])
                        hub.setMe(try await hub.client.me())
                    } catch { modeError = ReviewStore.words(error) }
                }
            }
            .buttonStyle(CVButton(look: .quiet, height: 44))
        }
    }

    @ViewBuilder private func list(_ bugs: [SecurityBug]) -> some View {
        let filters = BugBoard.filters(bugs)
        // the last bug of the picked status can move on between reads
        let picked = filters.contains { $0.status == status } ? status : nil
        let shown = BugBoard.shown(bugs, status: picked, query: query, by: sort)
        LineTabs(options: filters.map { ($0.status, $0.label, $0.count) }, selection: Binding(get: { picked }, set: { status = $0 }), id: "bugs")
        let tools = textSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4)) : AnyLayout(HStackLayout(spacing: 14))
        tools {
            SearchBox(prompt: "Search bugs", text: $query)
            Menu {
                Picker("Sort", selection: $sort) { ForEach(BugBoard.Sort.allCases, id: \.self) { Text($0.rawValue).tag($0) } }
            } label: {
                HStack(spacing: 5) {
                    Text(sort.rawValue).font(.sans(13.5, .medium))
                    Image(systemName: "arrow.up.arrow.down").font(.system(size: 10, weight: .semibold))
                }
                .foregroundStyle(Tone.fg2).frame(minHeight: 44).contentShape(Rectangle())
            }
            .accessibilityLabel("Sort by").accessibilityValue(sort.rawValue)
        }
        if shown.isEmpty { EmptyLine(text: "No bugs match.") }
        LazyVStack(spacing: 0) { ForEach(shown) { b in RuledRow { row(b) } } }
    }

    private func row(_ b: SecurityBug) -> some View {
        let more = BugBoard.link(b) != nil || WeaknessCatalogue.name(b.cwe) != nil || ![b.note, b.reward, b.reportedAt].allSatisfy(\.isEmpty)
        let open = more && opened.contains(b.id)
        return VStack(alignment: .leading, spacing: 0) {
            if more {
                Button { opened.formSymmetricDifference([b.id]) } label: { words(b, chevron: open ? "chevron.up" : "chevron.down") }
                    .buttonStyle(QuietPress(radius: Radius.r2))
                    .accessibilityValue(open ? "Open" : "Closed")
                    .accessibilityIdentifier("bug-" + b.id)
            } else {
                words(b, chevron: nil).accessibilityElement(children: .combine)
            }
            if open { BugFacts(bug: b).padding(.horizontal, 8).padding(.bottom, 8) }
        }
    }

    private func words(_ b: SecurityBug, chevron: String?) -> some View {
        let place = [b.target, b.vendor].filter { !$0.isEmpty }.joined(separator: ", ")
        let reference = BugBoard.reference(b)
        // one text, so large sizes wrap it
        let dot = Text(verbatim: "  ·  ").foregroundStyle(Tone.fg4)
        var facts = Text(verbatim: BugBoard.word(b.severity)).foregroundStyle(b.severityTone)
        if let cvss = BugBoard.cvss(b) { facts = facts + Text(verbatim: " " + cvss).foregroundStyle(Tone.fg3) }
        facts = facts + dot + Text(verbatim: b.statusWord).foregroundStyle(b.statusTone)
        if !b.cwe.isEmpty { facts = facts + dot + Text(verbatim: b.cwe).foregroundStyle(Tone.fg2) }
        return HStack(alignment: .firstTextBaseline, spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                Text(verbatim: b.title).font(.sans(15, .semibold)).foregroundStyle(Tone.fg)
                if !place.isEmpty { Text(verbatim: place).font(.sans(13)).foregroundStyle(Tone.fg3) }
                facts.font(.sans(13)).monospacedDigit()
                if !reference.isEmpty { Text(verbatim: reference).font(.mono(12)).foregroundStyle(Tone.fg3) }
            }
            .multilineTextAlignment(.leading)
            Spacer(minLength: 0)
            if let chevron { Image(systemName: chevron).font(.system(size: 11, weight: .semibold)).foregroundStyle(Tone.fg3).accessibilityHidden(true) }
        }
        .padding(.horizontal, 8).padding(.vertical, 10)
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(Rectangle())
    }
}
