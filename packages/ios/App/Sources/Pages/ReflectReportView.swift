import ConclaveKit
import SwiftUI

/// Reflect's report (web settings/reflectReport.tsx): your week, month or last 3, 6 or 12 months.
/// Headline and big numbers, what you worked on, when you work (a heatmap), the four AI Fluency habits,
/// models and agents, fun stats, suggestions, and a question with Talk it through. Kept per range.
struct ReflectReportSection: View {
    let hub: HubModel
    let open: (String) -> Void
    @State private var range = "week"
    @State private var byRange: [String: ReflectReport] = [:]
    @State private var error: String?
    @State private var busy = false

    var body: some View {
        let r = byRange[range]
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .firstTextBaseline) {
                Text("Your report").font(.sans(17, .semibold)).foregroundStyle(Tone.fg)
                if let r { Text(ReflectReportWords.range(r)).font(.sans(14)).foregroundStyle(Tone.fg3) }
                Spacer(minLength: 8)
            }
            Segmented(options: ReflectReportWords.ranges, selection: $range, id: "report-range")
            if let error {
                Text("Could not load the report. \(error)").font(.sans(13)).foregroundStyle(Tone.fault)
            } else if let r {
                head(r)
                if !r.isEmpty { ReportBody(r: r, open: open, talk: { Task { await talk(r) } }) }
            } else {
                LoadingLine()
            }
        }
        .task(id: range) { await load() }
    }

    private func head(_ r: ReflectReport) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(r.headline).font(.sans(19)).foregroundStyle(Tone.fg).fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 10) {
                Text(ReflectReportWords.made(r, now: Int64(Date().timeIntervalSince1970 * 1000))).font(.sans(12)).foregroundStyle(Tone.fg3)
                    .fixedSize(horizontal: false, vertical: true)
                if !r.isEmpty {
                    Button(busy ? "Making it" : "Refresh") { Task { await refresh() } }.buttonStyle(CVButton(look: .outline, height: 30)).disabled(busy)
                }
            }
            if let note = r.insightsNote { Text(note).font(.sans(12)).foregroundStyle(Tone.warn) }
        }
    }

    private func load() async {
        guard byRange[range] == nil else { return }
        error = nil
        do { byRange[range] = try await hub.client.reflectReport(range) } catch {
            if error is CancellationError { return }
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }

    private func refresh() async {
        busy = true
        defer { busy = false }
        do { byRange[range] = try await hub.client.reflectRefresh(range) } catch {
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }

    private func talk(_ r: ReflectReport) async {
        if let id = await hub.newSession(.chat, prompt: ReflectReportWords.talk(r)) { open(id) }
    }
}

/// The report's sections, each left out when there is too little to say.
private struct ReportBody: View {
    let r: ReflectReport
    let open: (String) -> Void
    let talk: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 26) {
            numbers
            work
            if r.rhythm.messages >= 5 { rhythm }
            if !r.habits.isEmpty { habits }
            if !r.models.models.isEmpty { models }
            fun
            if !r.suggestions.isEmpty { suggestions }
            if !r.question.isEmpty { question }
            if let f = ReflectReportWords.excluded(r) { Text(f).font(.sans(12)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true) }
        }
    }

    private func heading(_ s: String) -> some View { Text(s).font(.sans(15, .medium)).foregroundStyle(Tone.fg) }

    private var numbers: some View {
        HStack(alignment: .top, spacing: 0) {
            ForEach(ReflectReportWords.big(r.totals), id: \.1) { b in
                VStack(alignment: .leading, spacing: 2) {
                    Text(b.0).font(.sans(24, .semibold)).monospacedDigit().foregroundStyle(Tone.fg)
                    Text(b.1).font(.sans(12)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }

    @ViewBuilder private var work: some View {
        let rows = r.topics.isEmpty ? r.projects : r.topics
        if !rows.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                heading("What you worked on")
                ForEach(rows, id: \.name) { t in
                    VStack(alignment: .leading, spacing: 2) {
                        HStack {
                            Text(t.name).font(.sans(14, .medium)).foregroundStyle(Tone.fg)
                            Spacer()
                            if r.topics.isEmpty, let n = t.sessions { Text(n == 1 ? "1 session" : "\(n) sessions").font(.sans(13)).foregroundStyle(Tone.fg3) }
                        }
                        if let e = t.example, !e.isEmpty { Text(e).font(.sans(13)).foregroundStyle(Tone.fg3).lineLimit(1) }
                    }
                }
                if !r.topics.isEmpty, !r.projects.isEmpty {
                    Text("Projects: " + r.projects.map { "\($0.name) \($0.sessions ?? 0)" }.joined(separator: ", ") + ".").font(.sans(14)).foregroundStyle(Tone.fg2)
                }
                if !r.newThisPeriod.isEmpty { Text("New this period: \(r.newThisPeriod.joined(separator: ", ")).").font(.sans(14)).foregroundStyle(Tone.fg2) }
            }
        }
    }

    private var rhythm: some View {
        VStack(alignment: .leading, spacing: 8) {
            heading("When you work")
            Heatmap(rows: r.rhythm.heatmap)
            Text(ReflectReportWords.rhythm(r.rhythm)).font(.sans(14)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
            if let l = ReflectReportWords.late(r.rhythm.lateNightShare, messages: r.rhythm.messages) { Text(l).font(.sans(14)).foregroundStyle(Tone.fg) }
        }
    }

    private var habits: some View {
        VStack(alignment: .leading, spacing: 12) {
            heading("How you work with AI")
            ForEach(r.habits, id: \.key) { h in
                let w = ReflectReportWords.habits[h.key] ?? (h.key.capitalized, "")
                VStack(alignment: .leading, spacing: 3) {
                    (Text(w.0).font(.sans(14, .semibold)) + Text("  " + w.1.lowercased()).font(.sans(14)).foregroundColor(Tone.fg3)).foregroundStyle(Tone.fg)
                    Text(h.observation).font(.sans(14)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
                    if let e = h.example { Text(e).font(.sans(13)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true) }
                }
            }
        }
    }

    private var models: some View {
        VStack(alignment: .leading, spacing: 8) {
            heading("Your models and agents")
            ForEach(r.models.models.prefix(5), id: \.name) { m in
                HStack(spacing: 12) {
                    Text(ModelRefs.displayName(m.name)).font(.sans(13.5, .medium)).foregroundStyle(Tone.fg).lineLimit(1)
                    Spacer()
                    Text(UsageWords.tokens(m.tokens ?? 0)).font(.sans(13)).monospacedDigit().foregroundStyle(Tone.fg2)
                    Text((m.costUsd ?? 0) > 0 ? UsageWords.usd(m.costUsd ?? 0) : "plan").font(.sans(13)).monospacedDigit().foregroundStyle(Tone.fg3).frame(width: 64, alignment: .trailing)
                }
            }
            let line = ReflectReportWords.modelsLine(r.models)
            if !line.isEmpty { Text(line).font(.sans(14)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true) }
        }
    }

    @ViewBuilder private var fun: some View {
        let rows = ReflectReportWords.fun(r.fun)
        if rows.count >= 2 {
            VStack(alignment: .leading, spacing: 8) {
                heading("Fun stats")
                ForEach(rows, id: \.0) { row in
                    HStack(alignment: .firstTextBaseline, spacing: 14) {
                        Text(row.0).font(.sans(13)).foregroundStyle(Tone.fg3).frame(width: 130, alignment: .leading)
                        if row.0 == "Longest chat", let id = r.fun.longestChat?.sessionId {
                            Button { open(id) } label: { Text(row.1).underline() }.buttonStyle(.plain).font(.sans(14)).foregroundStyle(Tone.fg)
                        } else {
                            Text(row.1).font(.sans(14)).foregroundStyle(Tone.fg)
                        }
                    }
                }
            }
        }
    }

    private var suggestions: some View {
        VStack(alignment: .leading, spacing: 10) {
            heading("Suggestions")
            ForEach(Array(r.suggestions.enumerated()), id: \.offset) { i, s in
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text("\(i + 1).").font(.sans(14)).foregroundStyle(Tone.fg3)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(s.text).font(.sans(14, .medium)).foregroundStyle(Tone.fg).fixedSize(horizontal: false, vertical: true)
                        if let w = s.why { Text(w).font(.sans(13)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true) }
                    }
                }
            }
        }
    }

    private var question: some View {
        VStack(alignment: .leading, spacing: 10) {
            heading("A question for you")
            Text(r.question).font(.sans(17)).foregroundStyle(Tone.fg).fixedSize(horizontal: false, vertical: true)
            Button("Talk it through", action: talk).buttonStyle(CVButton(look: .solid, height: 32)).accessibilityIdentifier("report-talk")
        }
    }
}

/// Your messages by weekday (Monday first) and hour, five shades against the busiest hour.
private struct Heatmap: View {
    let rows: [[Int]]

    var body: some View {
        let max = rows.flatMap { $0 }.max() ?? 0
        VStack(alignment: .leading, spacing: 2) {
            ForEach(Array(rows.prefix(7).enumerated()), id: \.offset) { d, row in
                HStack(spacing: 2) {
                    Text(ReflectReportWords.days[d]).font(.sans(11)).foregroundStyle(Tone.fg3).frame(width: 30, alignment: .leading)
                    ForEach(Array(row.prefix(24).enumerated()), id: \.offset) { _, v in
                        RoundedRectangle(cornerRadius: 2).fill(shade(ReflectReportWords.heat(v, max: max))).frame(height: 14)
                    }
                }
            }
            HStack(spacing: 2) {
                Color.clear.frame(width: 30, height: 1)
                ForEach(0..<24, id: \.self) { h in
                    Text(h % 6 == 0 ? String(format: "%02d", h) : "").font(.sans(10)).foregroundStyle(Tone.fg4).frame(maxWidth: .infinity)
                }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Your messages by weekday and hour")
    }

    private func shade(_ level: Int) -> Color {
        level == 0 ? Tone.sunk : Tone.fg.opacity([0, 0.15, 0.3, 0.55, 0.8][level])
    }
}
