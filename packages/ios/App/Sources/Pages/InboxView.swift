import ConclaveKit
import SwiftUI

/// What waits on you across sessions (Android Inbox, the web's ApprovalsPage below 1280 pt): the filter
/// (All, Approvals, Questions, Alerts, Results), then one column of full cards: alerts, questions, then
/// approvals, newest first. Each card is the chat's own (answerable here), under its chat's title and an
/// "Open chat" link. Under All, Earlier today lists what finished or failed today, until Clear.
struct InboxView: View {
    let hub: HubModel
    /// Friends and Shares, from a friend row.
    var page: (SidePage) -> Void = { _ in }
    let open: (String) -> Void
    @State private var friendRows: [FriendInboxRow] = []
    @State private var offers: [ImportOffer] = []
    /// The device an import offer named: the import sheet opens on it.
    @State private var importing: String?
    @State private var failed: String?
    // -inboxFilter results opens on a filter (screenshots)
    @State private var filter = UserDefaults.standard.string(forKey: "inboxFilter").flatMap(InboxFilter.init(rawValue:)) ?? .all
    /// Clear on Earlier: when it was pressed, on this device (web conclave.inbox.cleared).
    @AppStorage("inbox.clearedAt") private var clearedAt = 0.0
    /// The page's width: at 860 pt and up (an 11" or 13" iPad in landscape, beside the sidebar) the list and the item sit side by side.
    @State private var width: CGFloat = 0

    var body: some View {
        column
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
    }

    /// Approvals, questions and alerts, newest first (the wide list).
    private var entries: [InboxEntry] {
        let a = filter.shows(.approvals) ? hub.approvals.map(InboxEntry.approval) : []
        let q = filter.shows(.questions) ? hub.questions.map(InboxEntry.question) : []
        let al = filter.shows(.alerts) ? hub.alerts.map(InboxEntry.alert) : []
        return (a + q + al).sorted { $0.createdAt > $1.createdAt }
    }

    @ViewBuilder private var column: some View {
        let list = entries
        if width >= 860, hub.loaded, filter != .results, !list.isEmpty {
            wide(list)
        } else {
            narrow
        }
    }

    private func wide(_ list: [InboxEntry]) -> some View {
        let total = hub.questions.count + hub.approvals.count + hub.alerts.count
        let dayStart = Int64(Calendar.current.startOfDay(for: Date()).timeIntervalSince1970 * 1000)
        let results = InboxWords.results(hub.sessions, dayStart: dayStart, clearedAt: Int64(clearedAt))
        return VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 4) {
                Text("Inbox").font(.sans(20, .semibold)).foregroundStyle(Tone.fg).accessibilityAddTraits(.isHeader)
                if total > 0 { Text("\(total) waiting on you").font(.sans(13)).foregroundStyle(Tone.fg3) }
            }
            filters
            Rectangle().fill(Tone.rule).frame(height: 1)
            InboxWide(hub: hub, entries: list, open: open) {
                if filter == .all {
                    ForEach(offers) { o in offerCard(o) }
                    if !friendRows.isEmpty { friendsSection }
                    if let failed { Text(failed).font(.sans(12.5)).foregroundStyle(Tone.fault) }
                    if !results.isEmpty { earlier(results) }
                }
            }
        }
        .padding(.horizontal, 28).padding(.top, 28)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(Tone.bg.ignoresSafeArea())
        .task { await loadExtras() }
        .sheet(item: Binding(get: { importing.map(OfferDevice.init) }, set: { importing = $0?.id })) { d in
            NavigationStack { MemoryImportView(hub: hub, startDevice: d.id) { importing = nil } }
        }
    }

    @ViewBuilder private var narrow: some View {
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
            } else if shown == 0, filter != .all || (friendRows.isEmpty && offers.isEmpty) {
                EmptyLine(text: filter == .all ? InboxWords.empty : filter.empty)
            }
            if filter == .all {
                ForEach(offers) { o in offerCard(o) }
                if !friendRows.isEmpty { friendsSection }
                if let failed { Text(failed).font(.sans(12.5)).foregroundStyle(Tone.fault) }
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
        .refreshable { await hub.loadAsks(); await loadExtras() }
        .task { await loadExtras() }
        .sheet(item: Binding(get: { importing.map(OfferDevice.init) }, set: { importing = $0?.id })) { d in
            NavigationStack { MemoryImportView(hub: hub, startDevice: d.id) { importing = nil } }
        }
    }

    private struct OfferDevice: Identifiable { let id: String }

    /// Friends' requests, notes, shares and project invites, and import offers (owner only; a member gets none).
    private func loadExtras() async {
        guard hub.me?.isMember != true else { return }
        async let f = try? hub.client.friends()
        async let s = try? hub.client.receivedShares()
        async let p = try? hub.client.sharedProjects()
        async let o = try? hub.client.importOffers()
        let (fs, ss, ps, os) = await (f, s, p, o)
        friendRows = FriendInboxWords.rows(friends: fs ?? [], shares: ss ?? [], projects: ps ?? [])
        offers = os ?? []
    }

    /// "Found 12 chats on MacBook Pro": Import opens the import sheet on that device; Not now hides it.
    private func offerCard(_ o: ImportOffer) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(o.text).font(.sans(14, .semibold)).foregroundStyle(Tone.fg)
            Text("Nothing is imported until you pick the chats. You see the cost first.").font(.sans(12)).foregroundStyle(Tone.fg3)
            HStack(spacing: 8) {
                Button("Import") { importing = o.device }.buttonStyle(CVButton(look: .outline, height: 32))
                Button("Not now") {
                    Task { await act { try await hub.client.dismissImportOffer(o.device) } }
                }
                .buttonStyle(CVButton(look: .quiet, height: 32))
            }
            .padding(.top, 6)
        }
        .padding(.horizontal, 16).padding(.vertical, 14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .panel(Tone.raise, radius: Radius.r2, border: Tone.rule2)
        .accessibilityElement(children: .contain).accessibilityIdentifier("inbox-offer-\(o.device)")
    }

    /// From friends: a row each, the time at the right; requests, share offers and project invites answer in place.
    private var friendsSection: some View {
        let count = friendRows.reduce(0) { $0 + $1.count }
        return VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                Text("From friends").font(.sans(12.5, .medium)).foregroundStyle(Tone.fg3)
                Text("\(count)").font(.sans(12.5, .medium)).foregroundStyle(Tone.warn)
            }
            VStack(spacing: 0) {
                ForEach(friendRows) { r in friendRow(r) }
            }
            .panel(Tone.raise, radius: Radius.r3, border: Tone.rule)
        }
        .padding(.top, 12)
        .accessibilityElement(children: .contain).accessibilityIdentifier("inbox-friends")
    }

    private func friendRow(_ r: FriendInboxRow) -> some View {
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        let tag = r.kind == .note ? "\(r.count) new" : r.kind == .request ? "Request" : r.kind == .key ? "New key" : ""
        return HStack(spacing: 10) {
            Button { page(r.kind == .share ? .shares : .friends) } label: {
                VStack(alignment: .leading, spacing: 2) {
                    Text(r.name).font(.sans(14)).foregroundStyle(Tone.fg).lineLimit(1)
                    Text(r.line).font(.sans(12)).foregroundStyle(r.kind == .key ? Tone.fault : Tone.fg2).lineLimit(2)
                }
                .frame(maxWidth: .infinity, minHeight: 40, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(QuietPress(radius: 0))
            if r.answers {
                Button("Decline") { Task { await answer(r, accept: false) } }.buttonStyle(CVButton(look: .quiet, height: 30, size: 12.5))
                Button("Accept") { Task { await answer(r, accept: true) } }.buttonStyle(CVButton(look: .solid, height: 30, size: 12.5))
                    .accessibilityIdentifier("friend-accept-\(r.id)")
            } else {
                VStack(alignment: .trailing, spacing: 2) {
                    if r.at > 0 { Text(Ago.short(r.at, now: now)).font(.sans(12)).foregroundStyle(Tone.fg3) }
                    if !tag.isEmpty { Text(tag).font(.sans(12)).foregroundStyle(Tone.warn) }
                }
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 6)
    }

    private func answer(_ r: FriendInboxRow, accept: Bool) async {
        await act {
            switch (r.kind, accept) {
            case (.request, true): _ = try await hub.client.acceptFriend(r.target)
            case (.request, false): try await hub.client.declineFriend(r.target)
            case (.share, true): _ = try await hub.client.acceptShare(r.target)
            case (.share, false): _ = try await hub.client.declineShare(r.target)
            case (.project, true): _ = try await hub.client.acceptSharedProject(r.target)
            default: _ = try await hub.client.declineSharedProject(r.target)
            }
        }
    }

    /// One answer, then the friend rows and offers again.
    private func act(_ work: () async throws -> Void) async {
        do {
            try await work()
            failed = nil
        } catch {
            failed = "Could not do that. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
        await loadExtras()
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
