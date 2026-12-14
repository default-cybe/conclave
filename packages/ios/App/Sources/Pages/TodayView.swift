import ConclaveKit
import SwiftUI

/// The Assistant's home (web features/home AssistantHome, Android home/TodayScreen.kt): the day plan
/// the assistant saved, the tasks due, active goals with their next step, and today's calendar.
struct TodayView: View {
    let hub: HubModel
    let page: (SidePage) -> Void
    let open: (String) -> Void
    @State private var today: Today?
    @State private var goals: [Goal] = []
    @State private var error: String?
    @State private var answering: String?
    @State private var proposals: [Proposal] = []
    @State private var answerLine: String?
    /// When to leave home for today's events with a place (web maps/LeaveBy.tsx).
    @State private var leave: LeaveBy?

    var body: some View {
        Page(title: "Today", sub: today.map { dateWords($0.date) }) {
            Button("Message assistant") { Task { if let id = await hub.newSession(.assistant) { open(id) } } }
                .buttonStyle(CVButton(look: .solid))
        } content: {
            if let error { ErrorBox(message: error) { Task { await load() } } }
            if let t = today {
                // proposals wait on you, first (web home: the one filled card on the page)
                ForEach(proposals) { p in ProposalCard(hub: hub, proposal: p, zone: t.timezone) }
                plan(t)
                if t.dueToday + t.overdue > 0 {
                    CardSection(title: "Tasks") {
                        Button { page(.tasks) } label: {
                            CardRow(label: [t.dueToday > 0 ? "\(t.dueToday) due today" : nil, t.overdue > 0 ? "\(t.overdue) overdue" : nil].compactMap { $0 }.joined(separator: ", ")) {
                                Image(systemName: "chevron.right").font(.system(size: 12)).foregroundStyle(Tone.fg4)
                            }.contentShape(Rectangle())
                        }
                        .buttonStyle(QuietPress(radius: 0))
                    }
                }
                let top = goals.filter { $0.parentId == nil }
                if !top.isEmpty {
                    CardSection(title: "Goals") {
                        ForEach(top) { g in
                            CardRow(label: g.title, detail: g.nextStep) {
                                if let d = g.targetDate { RowValue(text: d) }
                            }
                        }
                    }
                }
                if let events = t.events {
                    CardSection(title: "Calendar", note: events.isEmpty ? "Nothing in the calendar today." : nil) {
                        ForEach(events) { e in
                            CardRow(label: e.title, detail: e.calendar) { RowValue(text: e.allDay ? "All day" : range(e, t.timezone)) }
                        }
                    }
                }
                if let l = leave, !(l.items.isEmpty && l.reason == nil) { travel(l) }
                if let err = t.calendarError { Text("Could not read a calendar: \(err)").font(.sans(12.5)).foregroundStyle(Tone.fg3) }
            } else if error == nil {
                LoadingLine(text: "Reading your day")
            }
        }
        .refreshable { await load() }
        .task { await load() }
    }

    @ViewBuilder private func plan(_ t: Today) -> some View {
        if let p = t.plan, !(p.summary.isEmpty && p.items.isEmpty) {
            VStack(alignment: .leading, spacing: 10) {
                if !p.summary.isEmpty { Text(p.summary).font(.sans(15)).foregroundStyle(Tone.fg).fixedSize(horizontal: false, vertical: true) }
                if let f = p.focus, !f.text.isEmpty {
                    HStack(spacing: 8) {
                        Image(systemName: "scope").foregroundStyle(Tone.signal)
                        Text("\(f.start)–\(f.end)  \(f.text)").font(.sans(13.5, .medium)).foregroundStyle(Tone.fg)
                    }
                    .padding(.horizontal, 12).padding(.vertical, 8)
                    .panel(Tone.signal.opacity(0.08), radius: Radius.r2, border: Tone.signal.opacity(0.3))
                }
                if !p.items.isEmpty {
                    CardSection(title: "Plan") {
                        ForEach(Array(p.items.enumerated()), id: \.offset) { _, i in
                            HStack(alignment: .firstTextBaseline, spacing: 12) {
                                Text(i.time ?? "").font(.sans(12.5)).monospacedDigit().foregroundStyle(Tone.fg3).frame(width: 48, alignment: .leading)
                                Text(i.text).font(.sans(14)).foregroundStyle(Tone.fg).fixedSize(horizontal: false, vertical: true)
                                Spacer(minLength: 0)
                            }
                            .padding(.horizontal, 14).padding(.vertical, 10)
                        }
                    }
                }
                if let q = p.question, !q.options.isEmpty { question(q) }
            }
        } else {
            EmptyLine(text: "No plan for today yet. Ask the assistant to plan your day.")
        }
    }

    /// Travel: "17:36  Leave for Dentist at 18:00, 24 min by transit", the place under it.
    private func travel(_ l: LeaveBy) -> some View {
        CardSection(title: "Travel", note: l.items.isEmpty ? l.reason : nil) {
            ForEach(l.items, id: \.self) { i in
                HStack(alignment: .firstTextBaseline, spacing: 12) {
                    Text(i.leaveByText ?? "").font(.sans(12.5, .medium)).monospacedDigit().foregroundStyle(Tone.fg).frame(width: 48, alignment: .leading)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(LeaveBy.words(i)).font(.sans(14)).foregroundStyle(Tone.fg).fixedSize(horizontal: false, vertical: true)
                        Text(i.location).font(.sans(12)).foregroundStyle(Tone.fg3).lineLimit(1)
                    }
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, 14).padding(.vertical, 10)
            }
        }
        .accessibilityElement(children: .contain).accessibilityIdentifier("today-travel")
    }

    /// The plan's one question (web home/today.tsx): tap an option, the assistant takes it from there.
    private func question(_ q: PlanQuestion) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(q.text).font(.sans(14)).foregroundStyle(Tone.fg).fixedSize(horizontal: false, vertical: true)
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 8) { options(q) }
                VStack(alignment: .leading, spacing: 6) { options(q) }
            }
            if let answerLine { Text(answerLine).font(.sans(12.5)).foregroundStyle(Tone.fg2) }
        }
        .padding(.top, 4)
    }

    @ViewBuilder private func options(_ q: PlanQuestion) -> some View {
        ForEach(q.options, id: \.self) { o in
            let picked = q.answer == o
            Button(answering == o ? "Sending" : picked ? "\(o), picked" : o) { Task { await answer(o) } }
                .buttonStyle(CVButton(look: picked ? .solid : .outline, height: 34))
                .disabled(q.answer != nil || answering != nil)
                .accessibilityAddTraits(picked ? .isSelected : [])
        }
    }

    private func answer(_ option: String) async {
        answering = option
        defer { answering = nil }
        do {
            let r = try await hub.client.answerToday(option)
            today?.plan = r.plan
            answerLine = "Sent to the plan."
        } catch {
            answerLine = "Could not send it. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }

    private func load() async {
        do {
            async let t = hub.client.today()
            async let g = try? hub.client.goals()
            let (day, list) = try await (t, g)
            today = day
            goals = list ?? []
            // no calendar or mail account: the hub answers with none, and an older hub with 404
            proposals = (try? await hub.client.proposals()) ?? []
            // no maps, home or calendar: none; an older hub answers 404
            leave = try? await hub.client.leaveBy()
            error = nil
        } catch {
            if (error as? URLError)?.code == .cancelled { return }
            self.error = error.localizedDescription
        }
    }

    private func dateWords(_ ymd: String) -> String {
        guard let d = try? Date(ymd + "T12:00:00Z", strategy: .iso8601) else { return ymd }
        return d.formatted(.dateTime.weekday(.wide).month(.wide).day())
    }

    private func range(_ e: TodayEvent, _ zone: String) -> String {
        var f = Date.FormatStyle(date: .omitted, time: .shortened)
        f.timeZone = TimeZone(identifier: zone) ?? .current
        let a = Date(timeIntervalSince1970: Double(e.start) / 1000), b = Date(timeIntervalSince1970: Double(e.end) / 1000)
        return "\(a.formatted(f))–\(b.formatted(f))"
    }
}
