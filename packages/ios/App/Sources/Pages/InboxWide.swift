import ConclaveKit
import SwiftUI

/// One thing waiting on the owner in the wide Inbox list.
enum InboxEntry: Identifiable {
    case approval(ApprovalRequest)
    case question(QuestionRequest)
    case alert(AlertItem)

    var id: String {
        switch self {
        case .approval(let a): a.id
        case .question(let q): q.id
        case .alert(let a): a.id
        }
    }

    var createdAt: Int64 {
        switch self {
        case .approval(let a): a.createdAt
        case .question(let q): q.createdAt
        case .alert(let a): a.createdAt
        }
    }

    /// The chat it shows in (a subagent's ask: its root chat).
    var home: String {
        switch self {
        case .approval(let a): Asks.home(a)
        case .question(let q): Asks.home(q)
        case .alert(let a): a.sessionId
        }
    }

    /// The session that asks: its last words and tool calls show above the card.
    var asker: String {
        switch self {
        case .approval(let a): a.sessionId
        case .question(let q): q.sessionId
        case .alert(let a): a.sessionId
        }
    }
}

/// The Inbox on a wide iPad (web ApprovalsPage >= 1280): a 420 pt list on the left with checkboxes on
/// approvals for bulk Deny, the selected item on the right with the session's last message and tool
/// calls above its card. Keys: J and K move, A allow once, S allow for this chat, D deny, Esc clears.
struct InboxWide<Below: View>: View {
    let hub: HubModel
    let entries: [InboxEntry]
    let open: (String) -> Void
    @ViewBuilder var below: () -> Below
    @State private var selected: String?
    @State private var checked: Set<String> = []
    @State private var denying = false

    var body: some View {
        let current = entries.first { $0.id == selected } ?? entries.first
        HStack(alignment: .top, spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    bulkBar
                    ForEach(entries) { e in row(e, selected: e.id == current?.id) }
                    below().padding(.top, 24)
                }
                .padding(.trailing, 20).padding(.top, 8).padding(.bottom, 40)
            }
            .frame(width: 420)
            Rectangle().fill(Tone.rule).frame(width: 1)
            ScrollView {
                if let current {
                    InboxDetail(hub: hub, entry: current, open: open).id(current.id)
                        .frame(maxWidth: 860, alignment: .leading)
                        .padding(.leading, 28).padding(.top, 20).padding(.bottom, 40)
                }
            }
        }
        .overlay(alignment: .topLeading) { keys(current) }
        .onChange(of: entries.map(\.id)) { _, ids in checked.formIntersection(ids) }
        .accessibilityElement(children: .contain).accessibilityIdentifier("inbox-wide")
    }

    @ViewBuilder private var bulkBar: some View {
        if !checked.isEmpty {
            HStack(spacing: 8) {
                Text("\(checked.count) selected").font(.sans(13)).foregroundStyle(Tone.fg2)
                Spacer()
                Button("Clear") { checked = [] }.buttonStyle(CVButton(look: .quiet, height: 28, size: 12.5))
                Button(denying ? "Denying" : "Deny selected") { Task { await denySelected() } }
                    .buttonStyle(CVButton(look: .quietFault, height: 28, size: 12.5)).disabled(denying)
                    .accessibilityIdentifier("inbox-deny-selected")
            }
            .padding(.bottom, 8)
        }
    }

    private func row(_ e: InboxEntry, selected on: Bool) -> some View {
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        let w = words(e, now: now)
        return HStack(alignment: .top, spacing: 10) {
            checkbox(e).frame(width: 18).padding(.top, 2)
            Button { selected = e.id } label: {
                VStack(alignment: .leading, spacing: 2) {
                    Text(w.title).font(.sans(14)).foregroundStyle(Tone.fg).lineLimit(1)
                    Text(w.meta).font(.sans(12)).foregroundStyle(Tone.fg3).lineLimit(1)
                }
                .frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            VStack(alignment: .trailing, spacing: 2) {
                Text(Ago.short(e.createdAt, now: now)).font(.sans(12)).monospacedDigit().foregroundStyle(Tone.fg3)
                Text(w.state).font(.sans(12)).foregroundStyle(Tone.warn)
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 10)
        .background(on ? Tone.raise : Color.clear)
        .overlay(alignment: .leading) { if on { Rectangle().fill(Tone.signal).frame(width: 2) } }
        .accessibilityElement(children: .contain).accessibilityIdentifier("inbox-row:\(e.id)")
    }

    /// Only approvals can be denied in bulk (never allowed in bulk).
    @ViewBuilder private func checkbox(_ e: InboxEntry) -> some View {
        if case .approval = e {
            let on = checked.contains(e.id)
            Button { if on { checked.remove(e.id) } else { checked.insert(e.id) } } label: {
                Image(systemName: on ? "checkmark.square.fill" : "square").font(.system(size: 15)).foregroundStyle(on ? Tone.signal : Tone.fg3)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Select for bulk deny").accessibilityAddTraits(on ? .isSelected : [])
            .accessibilityIdentifier("inbox-check:\(e.id)")
        } else {
            Color.clear.frame(height: 1)
        }
    }

    private func words(_ e: InboxEntry, now: Int64) -> (title: String, meta: String, state: String) {
        let chat = hub.session(e.home).map(Panel.title) ?? "Chat"
        switch e {
        case .approval(let a):
            let lines = InboxWords.approvalLines(a.tool, a.summary, input: a.input)
            return (lines.label, Asks.askerLine(a, chat), "approve")
        case .question(let q): return (InboxWords.questionLine(q), Asks.askerLine(q, chat), "answer")
        case .alert(let a): return (InboxWords.alertLine(a, now: now), chat, a.isConflict ? "conflict" : "stuck")
        }
    }

    /// Hardware keyboard keys, as on the web: hidden buttons carry the shortcuts.
    private func keys(_ current: InboxEntry?) -> some View {
        Group {
            Button("Next") { move(1) }.keyboardShortcut("j", modifiers: [])
            Button("Previous") { move(-1) }.keyboardShortcut("k", modifiers: [])
            Button("Clear selection") { checked = [] }.keyboardShortcut(.escape, modifiers: [])
            if case .approval(let a) = current {
                Button("Allow once") { Task { await answer(a, .allowOnce) } }.keyboardShortcut("a", modifiers: [])
                if !a.noAlways { Button(Asks.sessionLabel(a)) { Task { await answer(a, .allowSession) } }.keyboardShortcut("s", modifiers: []) }
                Button("Deny") { Task { await answer(a, .deny()) } }.keyboardShortcut("d", modifiers: [])
            }
        }
        .frame(width: 0, height: 0).opacity(0).accessibilityHidden(true)
    }

    private func move(_ d: Int) {
        guard !entries.isEmpty else { return }
        let i = entries.firstIndex { $0.id == selected } ?? 0
        selected = entries[min(entries.count - 1, max(0, i + d))].id
    }

    private func answer(_ a: ApprovalRequest, _ r: ApprovalResponse) async {
        move(1)
        await hub.answer(a, r)
    }

    private func denySelected() async {
        denying = true
        for e in entries where checked.contains(e.id) {
            if case .approval(let a) = e { try? await hub.client.resolveApproval(a.id, .deny()) }
        }
        checked = []
        denying = false
        await hub.loadAsks()
    }
}

/// The selected item: its chat's title and Open chat, who asks, the session's last words and tool
/// calls (web SessionContext), then the card itself.
private struct InboxDetail: View {
    let hub: HubModel
    let entry: InboxEntry
    let open: (String) -> Void
    @State private var context: InboxContext?
    @State private var loaded = false

    var body: some View {
        let s = hub.session(entry.asker) ?? hub.session(entry.home)
        let device = s.flatMap { x in hub.devices.first { $0.id == x.device }?.name ?? x.device }
        VStack(alignment: .leading, spacing: 18) {
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 12) {
                    Text(hub.session(entry.home).map(Panel.title) ?? "Session").font(.sans(18, .semibold)).foregroundStyle(Tone.fg).lineLimit(1)
                    Spacer(minLength: 0)
                    Button("Open chat") { open(entry.home) }.buttonStyle(CVButton(look: .quiet, height: 28, size: 13))
                }
                Text([s?.agent, s?.model, device].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", "))
                    .font(.sans(12)).foregroundStyle(Tone.fg3)
            }
            contextView
            card
        }
        .task(id: entry.id) { await load() }
    }

    @ViewBuilder private var contextView: some View {
        if let c = context {
            VStack(alignment: .leading, spacing: 6) {
                if let said = c.said {
                    Text([said.model ?? said.agent ?? "Assistant", Date(timeIntervalSince1970: Double(said.createdAt) / 1000).formatted(date: .omitted, time: .shortened)].joined(separator: ", "))
                        .font(.sans(12)).foregroundStyle(Tone.fg3)
                    Text(c.saidText).font(.sans(14.5)).foregroundStyle(Tone.fg).lineLimit(10).fixedSize(horizontal: false, vertical: true)
                }
                if c.hidden > 0 { Text("\(c.hidden) earlier tool calls").font(.sans(12)).foregroundStyle(Tone.fg3).padding(.top, 6) }
                ForEach(c.tools) { t in toolLine(t) }
            }
            .accessibilityElement(children: .contain).accessibilityIdentifier("inbox-context")
        } else if loaded {
            Text("No messages in this session yet.").font(.sans(13)).foregroundStyle(Tone.fg3)
        } else {
            LoadingLine()
        }
    }

    private func toolLine(_ t: InboxContext.Tool) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Text(t.verb).font(.sans(13, .medium)).foregroundStyle(Tone.fg2).frame(width: 64, alignment: .leading)
            Text(t.target).font(.mono(12.5)).foregroundStyle(Tone.fg).lineLimit(1).truncationMode(.middle)
            Spacer(minLength: 8)
            Text(t.result).font(.sans(12)).monospacedDigit()
                .foregroundStyle(t.tone == "warn" ? Tone.warn : t.tone == "fault" ? Tone.fault : Tone.fg3)
        }
        .padding(.vertical, 6)
        .overlay(alignment: .top) { Rectangle().fill(Tone.rule).frame(height: 1) }
    }

    @ViewBuilder private var card: some View {
        switch entry {
        case .approval(let a): ApprovalCard(request: a, viewing: Asks.home(a)) { await hub.answer(a, $0) }
        case .question(let q): QuestionCard(request: q, viewing: Asks.home(q)) { await hub.answer(q, $0) }
        case .alert(let a):
            HStack(spacing: 8) {
                Image(systemName: a.isConflict ? "doc.on.doc" : "exclamationmark.triangle").font(.system(size: 13)).foregroundStyle(Tone.warn)
                Text(a.text).font(.sans(13)).foregroundStyle(Tone.fg2).lineLimit(3)
                Spacer(minLength: 0)
                ForEach(InboxWords.alertActions(a), id: \.self) { act in
                    Button(act.label) { Task { await hub.act(a, act) } }
                        .buttonStyle(CVButton(look: act == .stop ? .quiet : .solid, height: 30, size: 12.5))
                }
            }
            .padding(12)
            .panel(Tone.raise, radius: Radius.r2, border: Tone.rule)
        }
    }

    private func load() async {
        var pending: String?
        if case .approval(let a) = entry { pending = a.toolUseId }
        let list = (try? await hub.client.messages(entry.asker, limit: 40)) ?? []
        context = InboxContext.of(list, pending: pending)
        loaded = true
    }
}
