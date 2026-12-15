import ConclaveKit
import SwiftUI

/// What a fan-out card needs from the chat: the index, the session's subagents, and where to go.
struct FanContext {
    var index = FanOut.Index()
    /// The session's subagents by id (GET /api/sessions?parentId=).
    var children: [String: Session] = [:]
    /// The parent works: a line with no result yet still runs.
    var parentLive = false
    /// The session's workflow runs, for a Workflow call's row.
    var runs: [WorkflowRun] = []
    var open: ((String) -> Void)?
    /// A notice's "Show": the card's message into view.
    var show: ((String) -> Void)?
}

/// One line of a card, worked out from the call, its result, the index and the child session.
struct FanLine: Identifiable {
    let id: String
    let label: String
    let meta: String
    let state: FanOut.LineState
    let detail: (text: String, warn: Bool?)
    let report: String?
    let child: String?
    let startedAt: Int64?
    let took: Int64?

    @MainActor init(_ u: ToolUseBlock, transcript: Transcript, fan: FanContext) {
        let result = transcript.toolResults[u.id]
        let news = fan.index.byTool[u.id]
        let label = news?.label ?? FanOut.label(u)
        // a subagent is titled with its description, cut at 60
        let byTitle = fan.children.values.filter { $0.title == label || $0.title == String(label.prefix(60)) }.max { $0.createdAt < $1.createdAt }?.id
        let childId = news?.child ?? result?.meta?["sessionId"]?.string ?? byTitle
        let child = childId.flatMap { fan.children[$0] }
        let state = FanOut.lineState(FanOut.live(result: result, child: child, parentLive: fan.parentLive), news)
        let background = result?.meta?["background"]?.bool == true
        let own = result.flatMap { r in !background && state != .limited ? r.text.trimmingCharacters(in: .whitespacesAndNewlines) : nil }
        let report = news?.report ?? (own?.isEmpty == false ? own : nil)
        let delegated = u.name.hasSuffix("Delegate")
        var who = result?.meta?["agent"]?.string ?? u.input["subagent_type"]?.string ?? child?.agent
        if delegated {
            let place = result?.meta?["delegate"]?["deviceName"]?.string ?? child?.meta?["delegate"]?["deviceName"]?.string ?? u.input["device"]?.string
            let to = u.input["to"]?.string == "assistant" ? "Assistant" : "Code"
            who = place.map { "\(to) on \($0)" } ?? to
        }
        let model = (child?.model).flatMap { $0.isEmpty ? nil : $0 } ?? u.input["model"]?.string
        let round = (news?.round ?? 1) > 1 ? "round \(news!.round)" : nil
        id = u.id
        self.label = label
        meta = [who, model.map { ModelRefs.displayName($0) }, round].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", ")
        self.state = state
        detail = FanOut.detail(state, report: report, now: transcript.toolProgress[u.id] ?? (child != nil ? "Working" : nil))
        self.report = report
        self.child = childId
        startedAt = child.flatMap { $0.createdAt > 0 ? $0.createdAt : nil }
        // to the hub's notice: an older hub's notice has no time, then there is none
        took = news?.finishedAt.flatMap { end in child.map { end - $0.createdAt } }.flatMap { $0 > 0 ? $0 : nil }
    }
}

/// The Task and Delegate calls of a message as one card (web FanOutCard): "3 subagents, 1 running"
/// with the time, then a line per subagent under a rule. A tap opens the report and Open session.
struct FanOutCard: View {
    let calls: [ToolUseBlock]
    let transcript: Transcript
    let fan: FanContext
    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        let compact = Metrics(sizeClass).compact
        let lines = calls.map { FanLine($0, transcript: transcript, fan: fan) }
        let running = lines.contains { $0.state == .running }
        let since = lines.compactMap(\.startedAt).min()
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 8) {
                Text(FanOut.words(lines.map(\.state))).font(.sans(compact ? 15 : 13.5)).foregroundStyle(Tone.fg2).lineLimit(1)
                Spacer(minLength: 8)
                if running, let since {
                    Ticker(since: since).foregroundStyle(Tone.signal)
                } else if let longest = lines.compactMap(\.took).max() {
                    Text(SessionLive.duration(longest)).foregroundStyle(Tone.fg3)
                }
            }
            .font(.sans(compact ? 13.5 : 12))
            .frame(minHeight: compact ? 36 : 26)
            VStack(alignment: .leading, spacing: 0) {
                ForEach(lines) { FanOutLine(line: $0, open: fan.open) }
            }
            .padding(.leading, 12)
            .overlay(alignment: .leading) { Rectangle().fill(Tone.rule2).frame(width: 1) }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("fanout")
    }
}

private struct FanOutLine: View {
    let line: FanLine
    var open: ((String) -> Void)?
    @State private var expanded = false
    @Environment(\.horizontalSizeClass) private var sizeClass
    @Environment(\.accessibilityReduceMotion) private var reduce

    var body: some View {
        let compact = Metrics(sizeClass).compact
        VStack(alignment: .leading, spacing: 6) {
            Button {
                withAnimation(Motion.of(Motion.ease(0.2), reduce: reduce)) { expanded.toggle() }
            } label: {
                row(compact)
            }
            .buttonStyle(.plain)
            .accessibilityValue(expanded ? "Open" : "Closed")
            if expanded { opened(compact).transition(.opacity) }
        }
        .padding(.vertical, 4)
        .id("tool-" + line.id)
    }

    private var tone: Color {
        switch line.state {
        case .running: Tone.signal
        case .failed: Tone.fault
        case .limited: Tone.warn
        case .done, .pending: Tone.fg3
        }
    }

    private func row(_ compact: Bool) -> some View {
        let detailTone = line.detail.warn.map { $0 ? Tone.warn : Tone.fault } ?? Tone.fg3
        return HStack(alignment: .firstTextBaseline, spacing: 10) {
            Text(FanOut.stateWord(line.state)).font(.sans(compact ? 14 : 12.5, .medium)).foregroundStyle(tone)
                .frame(minWidth: compact ? 62 : 52, alignment: .leading)
            VStack(alignment: .leading, spacing: 2) {
                (Text(line.label).foregroundStyle(Tone.fg2) + Text(line.meta.isEmpty ? "" : ", " + line.meta).foregroundStyle(Tone.fg3))
                    .font(.sans(compact ? 15 : 13.5)).lineLimit(1)
                Text(line.detail.text).font(.sans(compact ? 14 : 12.5)).foregroundStyle(detailTone).lineLimit(1)
            }
            Spacer(minLength: 6)
            Group {
                if line.state == .running, let s = line.startedAt { Ticker(since: s).foregroundStyle(Tone.signal) }
                else if let t = line.took { Text(SessionLive.duration(t)).foregroundStyle(Tone.fg3) }
            }
            .font(.sans(compact ? 13 : 12))
            Image(systemName: "chevron.right").font(.system(size: 9, weight: .semibold)).foregroundStyle(Tone.fg4)
                .rotationEffect(.degrees(expanded ? 90 : 0))
        }
        .frame(minHeight: compact ? 44 : 32)
        .contentShape(Rectangle())
    }

    private func opened(_ compact: Bool) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            if let r = line.report, !r.isEmpty {
                MarkdownView(r, scrollId: "fan-" + line.id)
            } else {
                Text(line.state == .running ? "No report yet." : "The report is not in this view.").font(.sans(compact ? 14 : 12.5)).foregroundStyle(Tone.fg3)
            }
            if let c = line.child, let open {
                Button("Open session") { open(c) }.buttonStyle(CVButton(look: .outline, height: compact ? 44 : 28))
            }
        }
        .padding(.leading, compact ? 72 : 62)
        .padding(.bottom, 6)
    }
}
