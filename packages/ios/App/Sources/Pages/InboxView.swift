import ConclaveKit
import SwiftUI

/// What waits on you across sessions (Android Inbox, the web's ApprovalsPage below 1280 pt): the filter
/// (All, Approvals, Questions, Alerts, Results), then one column of full cards: alerts, questions, then
/// approvals, newest first. Each card is the chat's own (answerable here), under its chat's title and an
/// "Open chat" link. Under All, Earlier today lists what finished or failed today, until Clear.
struct InboxView: View {
    let hub: HubModel
    let open: (String) -> Void
    // -inboxFilter results opens on a filter (screenshots)
    @State private var filter = UserDefaults.standard.string(forKey: "inboxFilter").flatMap(InboxFilter.init(rawValue:)) ?? .all
    /// Clear on Earlier: when it was pressed, on this device (web conclave.inbox.cleared).
    @AppStorage("inbox.clearedAt") private var clearedAt = 0.0

    var body: some View {
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        let questions = filter.shows(.questions) ? hub.questions.sorted { $0.createdAt > $1.createdAt } : []
        let approvals = filter.shows(.approvals) ? hub.approvals.sorted { $0.createdAt > $1.createdAt } : []
        let alerts = filter.shows(.alerts) ? hub.alerts.sorted { $0.createdAt > $1.createdAt } : []
        let total = hub.questions.count + hub.approvals.count + hub.alerts.count
        let shown = questions.count + approvals.count + alerts.count
        let dayStart = Int64(Calendar.current.startOfDay(for: Date()).timeIntervalSince1970 * 1000)
        let results = InboxWords.results(hub.sessions, dayStart: dayStart, clearedAt: Int64(clearedAt))
        Page(title: "Inbox", sub: total == 0 ? nil : "\(total) waiting on you") {
            filters
            if !hub.loaded {
                LoadingLine()
            } else if filter == .results {
                if results.isEmpty { EmptyLine(text: InboxFilter.results.empty) }
                ForEach(results) { s in resultRow(s) }
            } else if shown == 0 {
                EmptyLine(text: filter == .all ? InboxWords.empty : filter.empty)
            }
            ForEach(alerts) { a in alertItem(a, now: now) }
            ForEach(questions) { q in
                item(Asks.home(q), line: InboxWords.questionLine(q), at: q.createdAt) {
                    QuestionCard(request: q, viewing: Asks.home(q)) { await hub.answer(q, $0) }
                }
            }
            ForEach(approvals) { a in
                let lines = InboxWords.approvalLines(a.tool, a.summary, input: a.input)
                item(Asks.home(a), line: Asks.askerLine(a, lines.label), at: a.createdAt) {
                    ApprovalCard(request: a, viewing: Asks.home(a)) { await hub.answer(a, $0) }
                }
            }
            if filter == .all, hub.loaded, !results.isEmpty { earlier(results) }
        }
        .refreshable { await hub.loadAsks() }
    }

    private var filters: some View {
        let counts: [InboxFilter: Int] = [.approvals: hub.approvals.count, .questions: hub.questions.count, .alerts: hub.alerts.count]
        let options: [(InboxFilter, String)] = InboxFilter.allCases.map { f in (f, counts[f].map { $0 > 0 ? "\(f.label) \($0)" : f.label } ?? f.label) }
        return ScrollView(.horizontal) { Segmented(options: options, selection: $filter) }
            .scrollIndicators(.hidden)
            .accessibilityIdentifier("inbox-filter")
    }

    /// The chat's title and what it wants, the time, "Open chat", then the card.
    private func item<Card: View>(_ home: String, line: String, at: Int64, @ViewBuilder card: () -> Card) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(hub.session(home).map(Panel.title) ?? "Chat").font(.sans(14, .semibold)).foregroundStyle(Tone.fg).lineLimit(1)
                    Text(line).font(.sans(12.5)).foregroundStyle(Tone.fg3).lineLimit(1)
                }
                Spacer(minLength: 0)
                if at > 0 { Text(Ago.short(at, now: Int64(Date().timeIntervalSince1970 * 1000))).font(.sans(12)).foregroundStyle(Tone.fg4) }
                Button("Open chat") { open(home) }.buttonStyle(CVButton(look: .quiet, height: 28, size: 12.5))
            }
            card()
        }
        .padding(.top, 4)
        .rise()
    }

    /// An alert: the chat's title, what is wrong, and its answers (Dismiss; or Stop and Keep waiting).
    private func alertItem(_ a: AlertItem, now: Int64) -> some View {
        item(a.sessionId, line: InboxWords.alertLine(a, now: now), at: a.createdAt) {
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
            .accessibilityIdentifier("alert-\(a.id)")
        }
    }

    private func earlier(_ results: [Session]) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text("Earlier today").font(.sans(12.5, .medium)).foregroundStyle(Tone.fg3)
                Spacer()
                Button("Clear done") { clearedAt = Date().timeIntervalSince1970 * 1000 }
                    .buttonStyle(CVButton(look: .quiet, height: 26, size: 12.5))
            }
            ForEach(results) { s in resultRow(s) }
        }
        .padding(.top, 16)
    }

    /// "Fix login redirect", then "Failed, coder, MacBook, 10:20".
    private func resultRow(_ s: Session) -> some View {
        let device = hub.devices.first { $0.id == s.device }?.name ?? s.device
        let time = Date(timeIntervalSince1970: Double(s.updatedAt) / 1000).formatted(date: .omitted, time: .shortened)
        let fail = s.status == .error
        return Button { open(s.id) } label: {
            VStack(alignment: .leading, spacing: 2) {
                Text(Panel.title(s)).font(.sans(14)).foregroundStyle(Tone.fg).lineLimit(1)
                (Text(InboxWords.resultWord(s)).foregroundStyle(fail ? Tone.fault : Tone.fg3) + Text(", " + [s.agent, device, time].filter { !$0.isEmpty }.joined(separator: ", ")).foregroundStyle(Tone.fg3))
                    .font(.sans(12)).lineLimit(1)
            }
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(QuietPress(radius: Radius.r1))
    }
}
