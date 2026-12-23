import ConclaveKit
import SwiftUI

// The tabs of a Security project (web features/review/ProjectPage.tsx), and what a row of each opens.

/// The bundled weakness names (web classification.ts): cwe.json, made from MITRE's list. Read on first use.
enum WeaknessCatalogue {
    static let names: [Int: String] = {
        var out: [Int: String] = [:]
        for r in file["rows"] as? [[Any]] ?? [] where r.count > 1 {
            if let id = r[0] as? Int, let name = r[1] as? String { out[id] = name }
        }
        return out
    }()
    static let huntClasses: [String] = (file["hunt"] as? [String: Any] ?? [:]).keys.sorted()

    /// The name of "CWE-639"; nil for a hunt class or an unknown id.
    static func name(_ weakness: String) -> String? {
        weakness.hasPrefix("CWE-") ? Int(weakness.dropFirst(4)).flatMap { names[$0] } : nil
    }

    private static var file: [String: Any] {
        guard let url = Bundle.main.url(forResource: "cwe", withExtension: "json"), let data = try? Data(contentsOf: url) else { return [:] }
        return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
    }
}

extension SecurityTest.Result {
    var tone: Color {
        switch self {
        case .vulnerable: Tone.fault
        case .unclear: Tone.warn
        case .blocked: Tone.fg2
        case .clean: Tone.ok
        }
    }
}

// MARK: - Overview

struct ProjectOverview: View {
    let hub: HubModel
    let d: SecurityProjectDetail
    let rows: [ReviewRow]
    let endpoints: [SecurityProjects.Endpoint]
    let roomy: Bool
    let show: (ReviewRow) -> Void
    let open: (String) -> Void
    let go: (SecurityProjectPage.Tab) -> Void
    private static let few = 5
    @Environment(\.dynamicTypeSize) private var textSize

    var body: some View {
        if d.sessions.isEmpty, rows.isEmpty {
            VStack(alignment: .leading, spacing: 16) {
                EmptyLine(text: "No chats yet. Start one in this folder: it gets the brief and the scope, and the entry points and findings it records show here.")
                if !d.project.brief.isEmpty { brief }
            }
        } else {
            VStack(alignment: .leading, spacing: 24) {
                counts
                if roomy, !textSize.isAccessibilitySize {
                    HStack(alignment: .top, spacing: 40) {
                        VStack(alignment: .leading, spacing: 24) { work; brief }.frame(maxWidth: .infinity)
                        VStack(alignment: .leading, spacing: 24) { chats; sweeps }.frame(maxWidth: .infinity)
                    }
                } else {
                    work
                    brief
                    chats
                    sweeps
                }
            }
        }
    }

    private var counts: some View {
        let open = rows.filter { $0.status == .open }
        let c = ReviewBoard.counts(open)
        let untested = d.tests == nil ? endpoints.count { $0.rows.isEmpty } : endpoints.count { $0.tests.isEmpty }
        let columns = roomy ? 6 : textSize.isAccessibilitySize ? 2 : 3
        return LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 12, alignment: .topLeading), count: columns), alignment: .leading, spacing: 14) {
            figure(c[.confirmed] ?? 0, "confirmed", .findings)
            figure(c[.partial] ?? 0, "partial", .findings)
            figure(c[.refuted] ?? 0, "refuted", .findings)
            figure(rows.count - open.count, "closed", .findings)
            figure(endpoints.count, endpoints.count == 1 ? "entry point" : "entry points", .endpoints)
            figure(untested, d.tests == nil ? "no finding yet" : "not tested", .endpoints)
        }
    }

    private func figure(_ n: Int, _ label: String, _ tab: SecurityProjectPage.Tab) -> some View {
        Button { go(tab) } label: {
            VStack(alignment: .leading, spacing: 1) {
                Text(verbatim: "\(n)").font(.sans(22, .semibold)).monospacedDigit().foregroundStyle(n == 0 ? Tone.fg4 : Tone.fg)
                Text(label).font(.sans(12.5)).foregroundStyle(Tone.fg3).lineLimit(2).multilineTextAlignment(.leading)
            }
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .topLeading).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(n) \(label)")
    }

    private var work: some View {
        let work = SecurityProjects.needsWork(rows)
        let repeats = rows.count { $0.status == .open && $0.state != .refuted } - work.count
        return DeskSection(title: "Needs work now", count: work.count, action: work.count > Self.few ? ("All findings", { go(.findings) }) : nil) {
            if work.isEmpty { quiet("No open finding that is confirmed or partial.") }
            ForEach(work.prefix(Self.few)) { r in RuledRow { ReviewRowItem(row: r, selected: false, project: false) { show(r) } } }
            if repeats > 0 { quiet("\(plural(repeats, "earlier record")) of the same findings left out.") }
        }
    }

    private var brief: some View {
        DeskSection(title: "Brief", action: ("Setup", { go(.setup) })) {
            if d.project.brief.isEmpty { quiet("No brief yet. New chats start with it: the goal, and what to leave alone.") }
            else { Text(verbatim: d.project.brief).font(.sans(14)).foregroundStyle(Tone.fg2).lineLimit(8).padding(.top, 12) }
        }
    }

    private var chats: some View {
        DeskSection(title: "Chats", count: d.sessions.count, action: d.sessions.count > Self.few ? ("All chats", { go(.chats) }) : nil) {
            ProjectChats(hub: hub, chats: Array(d.sessions.prefix(Self.few)), open: open)
        }
    }

    private var sweeps: some View {
        let ran = Set(d.sweeps.map(\.huntClass))
        let left = WeaknessCatalogue.huntClasses.filter { !ran.contains($0) }
        return DeskSection(title: "Sweeps", count: d.sweeps.count) {
            ForEach(d.sweeps) { s in
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    Text(verbatim: s.huntClass).font(.mono(12.5)).foregroundStyle(Tone.fg)
                    Spacer(minLength: 0)
                    if s.checked < s.sites { StateWord(text: "partial", color: Tone.warn) }
                    Text(verbatim: "\(s.checked) of \(s.sites) sites, \(plural(s.leads, "lead"))").font(.sans(12.5)).monospacedDigit().foregroundStyle(Tone.fg3)
                }
                .padding(.vertical, 10)
                .overlay(alignment: .bottom) { Rectangle().fill(Tone.rule).frame(height: 1) }
                .accessibilityElement(children: .combine)
            }
            if !left.isEmpty { quiet("\(d.sweeps.isEmpty ? "No hunt class has run yet" : "Not run yet"): \(left.joined(separator: ", ")).") }
        }
    }

    private func quiet(_ s: String) -> some View {
        Text(verbatim: s).font(.sans(13.5)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true).padding(.top, 12)
    }
}

struct ProjectChats: View {
    let hub: HubModel
    let chats: [SecurityProjectChat]
    let open: (String) -> Void

    var body: some View {
        VStack(spacing: 0) {
            ForEach(chats) { c in
                let live = hub.session(c.id)
                let title = live?.title.isEmpty == false ? live!.title : c.title
                RuledRow { Button { open(c.id) } label: {
                    VStack(alignment: .leading, spacing: 3) {
                        HStack(alignment: .firstTextBaseline) {
                            Text(verbatim: title.isEmpty ? "Untitled chat" : title).font(.sans(14, .medium)).foregroundStyle(Tone.fg).lineLimit(2).multilineTextAlignment(.leading)
                            Spacer(minLength: 8)
                            if let (word, tone) = Self.state(live?.status.rawValue ?? c.status) { StateWord(text: word, color: tone) }
                            else { Text(verbatim: ago(max(c.updatedAt, live?.updatedAt ?? 0))).font(.sans(12.5)).foregroundStyle(Tone.fg3) }
                        }
                        Text(verbatim: [plural(c.findings, "finding"), c.model.isEmpty ? "" : ModelRefs.displayName(c.model)].filter { !$0.isEmpty }.joined(separator: " · "))
                            .font(.sans(12.5)).foregroundStyle(Tone.fg3).lineLimit(1)
                    }
                    .padding(8).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(Rectangle())
                }
                .buttonStyle(QuietPress(radius: Radius.r2))
                .accessibilityIdentifier("project-chat-" + c.id) }
            }
        }
    }

    private static func state(_ s: String) -> (String, Color)? {
        switch s {
        case "running": ("running", Tone.signal)
        case "waiting_approval", "waiting_input": ("waiting", Tone.warn)
        case "waiting_reset": ("paused", Tone.warn)
        case "error": ("error", Tone.fault)
        default: nil
        }
    }
}

// MARK: - Endpoints

enum EndpointFilter: Hashable { case all, untested, quiet }

struct ProjectEndpoints: View {
    let list: [SecurityProjects.Endpoint]
    /// The hub records tests; false for an older one.
    let tested: Bool
    let picked: SecurityProjectPage.Pick?
    @Binding var filter: EndpointFilter
    let pick: (String) -> Void

    var body: some View {
        if list.isEmpty { EmptyLine(text: "No entry points yet. A hunt adds them when its recon ends.") } else {
            let untested = list.filter(\.tests.isEmpty), quiet = list.filter(\.rows.isEmpty)
            let shown = filter == .all ? list : filter == .untested ? untested : quiet
            VStack(alignment: .leading, spacing: 6) {
                ViewThatFits(in: .horizontal) {
                    filters(untested.count, quiet.count)
                    ScrollView(.horizontal) { filters(untested.count, quiet.count) }.scrollIndicators(.hidden)
                }
                if filter == .quiet { Text("No finding yet does not mean it was tested or is safe.").font(.sans(13)).foregroundStyle(Tone.fg3) }
                if shown.isEmpty { EmptyLine(text: filter == .untested ? "Every entry point has a test." : "Every entry point has a finding.") }
                LazyVStack(spacing: 0) { ForEach(shown) { e in RuledRow { row(e) } } }
            }
        }
    }

    private func filters(_ untested: Int, _ quiet: Int) -> some View {
        var options: [(EndpointFilter, String)] = [(.all, "All \(list.count)"), (.quiet, "No finding yet \(quiet)")]
        if tested { options.insert((.untested, "Not tested \(untested)"), at: 1) }
        return FilterWords(options: options, selection: $filter, id: "endpoint-filter").fixedSize()
    }

    private func row(_ e: SecurityProjects.Endpoint) -> some View {
        let on = picked == .endpoint(e.id)
        return Button { pick(e.id) } label: {
            VStack(alignment: .leading, spacing: 4) {
                EntryText(endpoint: e, size: 13).lineLimit(2)
                HStack(spacing: 0) {
                    if tested { coverage(e.tests) }
                    let n = e.rows.isEmpty ? (tested ? "" : "no finding yet") : plural(e.rows.count, "finding")
                    if !n.isEmpty { Text(verbatim: (tested ? " · " : "") + n).foregroundStyle(Tone.fg3) }
                }
                .font(.sans(12.5)).lineLimit(1)
            }
            .padding(8).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .background(on ? Tone.sideActive : .clear, in: RoundedRectangle(cornerRadius: Radius.r2)).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
        .accessibilityIdentifier("endpoint-" + e.entry)
    }

    /// The vulnerable count is the one to see first; it comes first, in fault.
    private func coverage(_ tests: [SecurityTest]) -> Text {
        let words = SecurityProjects.coverage(tests)
        guard tests.first?.result == .vulnerable else { return Text(verbatim: words).foregroundStyle(tests.isEmpty ? Tone.fg2 : Tone.fg3) }
        let first = words.prefix { $0 != "," }
        return Text(verbatim: String(first)).foregroundStyle(Tone.fault) + Text(verbatim: String(words.dropFirst(first.count))).foregroundStyle(Tone.fg3)
    }
}

/// "GET /users/{id}", the method quieter than the path.
struct EntryText: View {
    let endpoint: SecurityProjects.Endpoint
    let size: CGFloat
    var body: some View {
        let p = endpoint.parts
        (Text(verbatim: p.method.isEmpty ? "" : p.method + " ").foregroundStyle(Tone.fg3) + Text(verbatim: p.path).foregroundStyle(Tone.fg))
            .font(.mono(size)).multilineTextAlignment(.leading)
    }
}

struct EndpointDetail: View {
    let endpoint: SecurityProjects.Endpoint
    let tested: Bool
    let show: (ReviewRow) -> Void
    let open: (String) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            VStack(alignment: .leading, spacing: 6) {
                EntryText(endpoint: endpoint, size: 16).textSelection(.enabled).accessibilityAddTraits(.isHeader)
                Text(verbatim: endpoint.places.isEmpty ? "Handler not recorded" : endpoint.places.joined(separator: "\n"))
                    .font(endpoint.places.isEmpty ? .sans(13) : .mono(12.5)).foregroundStyle(Tone.fg3).textSelection(.enabled)
            }
            if tested {
                DeskSection(title: "Tests", count: endpoint.tests.count) {
                    if endpoint.tests.isEmpty { Text("Not tested yet.").font(.sans(13.5)).foregroundStyle(Tone.fg3).padding(.top, 12) }
                    ForEach(endpoint.tests) { t in test(t) }
                }
            }
            if !endpoint.rows.isEmpty {
                DeskSection(title: "Findings", count: endpoint.rows.count) {
                    ForEach(endpoint.rows) { r in RuledRow { ReviewRowItem(row: r, selected: false, project: false) { show(r) } } }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func test(_ t: SecurityTest) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .firstTextBaseline) {
                (Text(verbatim: t.weakness).fontWeight(.medium).foregroundStyle(Tone.fg) + Text(verbatim: WeaknessCatalogue.name(t.weakness).map { " " + $0 } ?? "").foregroundStyle(Tone.fg2))
                    .font(.sans(14))
                Spacer(minLength: 8)
                StateWord(text: t.result.rawValue, color: t.result.tone)
            }
            Text(verbatim: "\(t.role.isEmpty ? "without a login" : "as \(t.role)")\(t.at > 0 ? ", \(ago(t.at))" : "")").font(.sans(12.5)).foregroundStyle(Tone.fg3)
            Text(verbatim: t.evidence.isEmpty ? "No evidence was recorded." : t.evidence).font(.sans(14)).foregroundStyle(Tone.fg2).textSelection(.enabled).padding(.top, 2)
            if !t.sessionId.isEmpty {
                Button("Open the chat") { open(t.sessionId) }.buttonStyle(CVButton(look: .quiet, height: 44)).padding(.leading, -8)
            }
        }
        .padding(.top, 12).padding(.bottom, t.sessionId.isEmpty ? 12 : 0)
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(alignment: .bottom) { Rectangle().fill(Tone.rule).frame(height: 1) }
    }
}

// MARK: - Weaknesses

struct ProjectWeaknesses: View {
    let groups: [SecurityProjects.Weakness]
    let picked: String?
    let pick: (String) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 22) {
            if groups.isEmpty { EmptyLine(text: "No weaknesses yet. They come from the CWE of each confirmed or partial finding.") }
            ForEach(groups) { g in
                VStack(alignment: .leading, spacing: 0) {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        (Text(verbatim: g.cwe ?? "No weakness named").fontWeight(.semibold).foregroundStyle(Tone.fg)
                            + Text(verbatim: g.cwe.flatMap(WeaknessCatalogue.name).map { "  " + $0 } ?? "").foregroundStyle(Tone.fg2))
                            .font(.sans(14.5)).accessibilityAddTraits(.isHeader)
                        Spacer(minLength: 0)
                        Text(verbatim: "\(g.rows.count)").font(.sans(13)).monospacedDigit().foregroundStyle(Tone.fg3).accessibilityLabel(plural(g.rows.count, "finding"))
                    }
                    .padding(.bottom, 8)
                    .overlay(alignment: .bottom) { Rectangle().fill(Tone.rule).frame(height: 1) }
                    ForEach(g.rows) { r in RuledRow { ReviewRowItem(row: r, selected: r.id == picked, project: false) { pick(r.id) } } }
                }
            }
        }
    }
}

// MARK: - Bugs

extension SecurityBug {
    var statusWord: String { BugBoard.word(status) }
    var severityTone: Color {
        switch severity {
        case "critical": Tone.fault
        case "high": Tone.warn
        case "medium": Tone.fg2
        default: Tone.fg3
        }
    }
    var statusTone: Color {
        switch status {
        case "to-report": Tone.warn
        case "reported": Tone.signal
        case "accepted", "fixed": Tone.ok
        default: Tone.fg3
        }
    }
}

struct ProjectBugs: View {
    let d: SecurityProjectDetail
    let picked: SecurityProjectPage.Pick?
    let pick: (String) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(verbatim: "Bugs whose target is named \(d.project.name) on the Bug dashboard. Upper and lower case do not matter.")
                .font(.sans(13)).foregroundStyle(Tone.fg3)
            if d.bugs.isEmpty { EmptyLine(text: "No bug has this target. Ask a chat to add one with \(d.project.name) as its target.") }
            LazyVStack(spacing: 0) { ForEach(d.bugs) { b in RuledRow { row(b) } } }
        }
    }

    private func row(_ b: SecurityBug) -> some View {
        let on = picked == .bug(b.id)
        let retest = SecurityProjects.retests(d.retests, of: b.id).first
        return Button { pick(b.id) } label: {
            VStack(alignment: .leading, spacing: 3) {
                HStack(alignment: .firstTextBaseline) {
                    Text(verbatim: b.title).font(.sans(14, .medium)).foregroundStyle(Tone.fg).lineLimit(2).multilineTextAlignment(.leading)
                    Spacer(minLength: 8)
                    StateWord(text: b.statusWord, color: b.statusTone)
                }
                Text(verbatim: [b.severity.capitalized, b.cwe, retest.map { "retest: \($0.result.words)" } ?? ""].filter { !$0.isEmpty }.joined(separator: " · "))
                    .font(.sans(12.5)).foregroundStyle(Tone.fg3).lineLimit(1)
            }
            .padding(8).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .background(on ? Tone.sideActive : .clear, in: RoundedRectangle(cornerRadius: Radius.r2)).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
        .accessibilityIdentifier("bug-" + b.id)
    }
}

struct BugDetail: View {
    let bug: SecurityBug
    let retests: [SecurityRetest]

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(alignment: .firstTextBaseline) {
                Text(verbatim: bug.title).font(.sans(17, .semibold)).foregroundStyle(Tone.fg).textSelection(.enabled).accessibilityAddTraits(.isHeader)
                Spacer(minLength: 8)
                StateWord(text: bug.statusWord, color: bug.statusTone)
            }
            VStack(alignment: .leading, spacing: 0) {
                BugFact(label: "Severity", value: bug.severity.capitalized + (BugBoard.cvss(bug).map { ", CVSS " + $0 } ?? ""))
                BugFact(label: "Vendor", value: bug.vendor)
                if BugBoard.link(bug) == nil { BugFact(label: "Reference", value: bug.ref) }
                BugFacts(bug: bug)
            }
            if !retests.isEmpty { RetestList(list: retests) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// What a bug's row leaves out, here and under an open row of the Bug dashboard. A bug's text can quote
/// a hostile target: always plain text.
struct BugFacts: View {
    let bug: SecurityBug

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            BugFact(label: "Weakness", value: [bug.cwe, WeaknessCatalogue.name(bug.cwe) ?? ""].filter { !$0.isEmpty }.joined(separator: " "))
            BugFact(label: "Reported", value: bug.reportedAt)
            BugFact(label: "Reward", value: bug.reward)
            if let url = BugBoard.link(bug) {
                Link(destination: url) {
                    Label { Text(verbatim: "Open " + BugBoard.reference(bug)).multilineTextAlignment(.leading) } icon: { Image(systemName: "arrow.up.right").font(.system(size: 11, weight: .semibold)) }
                        .font(.sans(14, .medium)).foregroundStyle(Tone.fg).frame(minHeight: 44).contentShape(Rectangle())
                }
                .accessibilityIdentifier("bug-link")
            }
            if !bug.note.isEmpty { Text(verbatim: bug.note).font(.sans(14)).foregroundStyle(Tone.fg2).textSelection(.enabled).padding(.vertical, 6) }
        }
    }
}

struct BugFact: View {
    let label: String
    let value: String
    @Environment(\.dynamicTypeSize) private var textSize

    var body: some View {
        if !value.isEmpty {
            let line = textSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2)) : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 12))
            line {
                Text(label).foregroundStyle(Tone.fg3).frame(minWidth: 88, alignment: .leading)
                Text(verbatim: value).foregroundStyle(Tone.fg).textSelection(.enabled)
            }
            .font(.sans(14)).padding(.vertical, 6)
            .accessibilityElement(children: .combine)
        }
    }
}
