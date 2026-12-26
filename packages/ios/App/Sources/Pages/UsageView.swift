import ConclaveKit
import SwiftUI

/// Plans and spend (Android UsageScreen, web Usage): the range (Today, 7, 30, 90 days), what plans saved
/// this month, the vendors no plan can serve now and where their calls go, each plan's limit windows with
/// a bar and the reset, then totals with the change on the range before, the 14-day recap, value or
/// requests per hour or day as a chart or a table, by model, account, source, purpose and device, by
/// chat, the automatic switches in the range and the recent requests.
struct UsageView: View {
    let hub: HubModel
    var open: (String) -> Void = { _ in }
    @State private var range = UsageRange.month
    /// The range's totals, comparison and By chat, read together; shown only while its range is picked.
    @State private var data: UsageRangeData?
    /// This calendar month, for the savings line whatever the range.
    @State private var month: UsageSummary?
    @State private var limits: [LimitState]?
    /// The newest calls (GET /api/usage/recent), for the Recap whatever the range.
    @State private var recent: [UsageRecord]?
    @State private var accounts: AccountsStatus?
    /// The first model of an on Usage fallback list: where a blocked vendor's calls go.
    @State private var fallback: String?
    @State private var requests = false
    @State private var table = false
    @State private var showRecent = false
    @State private var allModels = false
    @State private var pageError: String?
    @State private var reading = false
    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        Page(title: "Usage") {
            Button(reading ? "Reading" : "Refresh limits") { Task { await readLimits() } }
                .buttonStyle(CVButton(look: .outline))
                .disabled(reading)
                .accessibilityIdentifier("usage-refresh")
        } content: {
            let shown = data?.shown(for: range)
            let rangeError = shown?.error
            Segmented(options: UsageRange.allCases.map { ($0, $0.label) }, selection: $range)
            if let error = rangeError ?? pageError { ErrorBox(message: error) { Task { await loadPage(); await loadRange() } } }
            if shown?.summary == nil && limits == nil {
                if (rangeError ?? pageError) == nil { LoadingLine() }
            } else {
                if let totals = month?.totals, let line = ApiValue.savedSentence(totals) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(line).font(.sans(14, .medium)).foregroundStyle(Tone.fg)
                        Text(ApiValue.savedDetail(totals)).font(.sans(12.5)).foregroundStyle(Tone.fg3)
                    }
                }
                if let limits, !limits.isEmpty {
                    TimelineView(.periodic(from: .now, by: 30)) { ctx in
                        let now = Int64(ctx.date.timeIntervalSince1970 * 1000)
                        ForEach(accounts?.blockedLines(fallback: fallback, now: now) ?? [], id: \.self) { l in
                            Text(l).font(.sans(13)).foregroundStyle(Tone.warn).fixedSize(horizontal: false, vertical: true)
                        }
                        CardSection(title: "Limits") {
                            ForEach(UsageWords.sorted(limits)) { PlanBlock(limit: $0, now: now) }
                        }
                    }
                }
                if let shown, let s = shown.summary { totals(s, prev: shown.prev, chats: shown.chats) } else if shown == nil { LoadingLine() }
            }
        }
        // a pull re-reads the plans' limits too, as Refresh limits does (Android's pull)
        .refreshable { await loadPage(); await loadRange(); await readLimits() }
        // what does not depend on the range is read once; a range change reads only its own three
        .task { await loadPage() }
        .task(id: range) { await loadRange() }
    }

    @ViewBuilder private func totals(_ s: UsageSummary, prev: UsageSummary?, chats: UsageByChat?) -> some View {
        let columns = Array(repeating: GridItem(.flexible(), spacing: 8), count: Metrics(sizeClass).compact ? 2 : 4)
        VStack(alignment: .leading, spacing: 8) {
            Heading(text: "Totals")
            LazyVGrid(columns: columns, spacing: 8) {
                ForEach(UsageWords.tiles(s, prev: prev), id: \.label) { t in
                    VStack(alignment: .leading, spacing: 4) {
                        Text(t.label).font(.sans(12)).foregroundStyle(Tone.fg3).lineLimit(1)
                        Text(t.value).font(.sans(18, .semibold)).monospacedDigit().foregroundStyle(Tone.fg).lineLimit(1).minimumScaleFactor(0.7)
                        if let d = t.delta { Text(d).font(.sans(11.5)).foregroundStyle(Tone.fg3).lineLimit(2) }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(12)
                    .panel(Tone.raise, radius: Radius.r3, border: Tone.rule)
                    .accessibilityElement(children: .combine)
                }
            }
        }
        if let recent {
            let recap = UsageBreakdown.recap(recent, now: Date())
            if !recap.providers.isEmpty { RecapSection(recap: recap, wide: !Metrics(sizeClass).compact) }
        }
        let slots = UsageBreakdown.slots(s, range: range, from: s.from, to: s.to)
        let unit = range == .today && s.byHour != nil ? "hour" : "day"
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 10) {
                Heading(text: requests ? "Requests per \(unit)" : "Value per \(unit)")
                Spacer(minLength: 8)
                Segmented(options: [(false, "Value $"), (true, "Requests")], selection: $requests, id: "usage-metric").frame(maxWidth: 220)
                Button(table ? "Chart" : "Table") { table.toggle() }.buttonStyle(CVButton(look: .quiet, height: 30, size: 12.5))
                    .accessibilityIdentifier("usage-table")
            }
            if table { SlotTable(slots: slots, unit: unit) } else { CostChart(slots: slots, requests: requests) }
        }
        if !s.byModel.isEmpty {
            // plans bill $0: rank by what the calls are worth, then by calls
            let every = UsageWords.modelRows(s.byModel, limit: .max)
            let models = allModels ? every : Array(every.prefix(12))
            let top = Self.top(models)
            CardSection(title: "By model") {
                ForEach(models, id: \.key) { m in
                    VStack(alignment: .leading, spacing: 6) {
                        HStack {
                            Text(m.key).font(.sans(14)).foregroundStyle(Tone.fg).lineLimit(1)
                            Spacer(minLength: 8)
                            Text(UsageWords.usd(m.costUsd)).font(.sans(14)).monospacedDigit().foregroundStyle(Tone.fg)
                        }
                        Bar(fraction: ApiValue.worth(m.costUsd, m.apiValueUsd) / top, fill: Tone.fg3, height: 3)
                        Text(UsageWords.modelLine(m)).font(.sans(12)).monospacedDigit().foregroundStyle(Tone.fg3)
                    }
                    .padding(.horizontal, 14).padding(.vertical, 10)
                }
                if every.count > 12 {
                    Button(allModels ? "Show the top 12" : "Show all \(every.count) models") { allModels.toggle() }
                        .buttonStyle(CVButton(look: .quiet, height: 32)).padding(.horizontal, 8)
                }
            }
        }
        // plan accounts bill $0: each one's bill beside what its calls are worth at API prices
        let accounts = s.byAccount.filter { !$0.key.isEmpty && ($0.calls > 0 || $0.costUsd > 0) }
            .sorted { ApiValue.worth($0.costUsd, $0.apiValueUsd) > ApiValue.worth($1.costUsd, $1.apiValueUsd) }
        if !accounts.isEmpty {
            CardSection(title: "By account") {
                ForEach(accounts, id: \.key) { a in
                    CardRow(label: a.key, detail: UsageWords.accountLine(a)) { EmptyView() }
                }
            }
        }
        let sources = UsageBreakdown.rows(s.bySource)
        if !sources.isEmpty {
            CardSection(title: "By source") {
                ForEach(sources, id: \.key) { b in
                    let name = UsageBreakdown.source(b.key)
                    ShareRow(name: name.name, help: name.help, bucket: b, top: Self.top(sources))
                }
            }
        }
        let purposes = UsageBreakdown.purposes(s.byPurpose)
        if !purposes.isEmpty {
            CardSection(title: "By purpose") {
                ForEach(purposes, id: \.bucket.key) { p in
                    ShareRow(name: p.label, help: nil, bucket: p.bucket, top: Self.top(purposes.map(\.bucket)))
                }
            }
        }
        let devices = UsageBreakdown.rows(s.byDevice ?? [])
        if !devices.isEmpty {
            CardSection(title: "By device") {
                ForEach(devices, id: \.key) { b in
                    ShareRow(name: b.key.isEmpty ? "Unknown device" : hub.devices.first { $0.id == b.key }?.name ?? b.key, help: nil, bucket: b, top: Self.top(devices))
                }
            }
        }
        if let chats, !chats.chats.isEmpty {
            CardSection(title: "By chat") {
                ForEach(chats.chats.prefix(10)) { c in
                    let share = chats.totalTokens > 0 ? Double(c.tokens) / Double(chats.totalTokens) : 0
                    Button { if let id = c.sessionId { open(id) } } label: {
                        CardRow(label: c.title.isEmpty ? "Untitled" : c.title,
                                detail: "\(UsageWords.tokens(c.tokens)) tokens, \(UsageWords.percent(share)), \(c.calls) calls, \(UsageWords.usd(c.costUsd)) billed") {
                            if c.sessionId != nil { Image(systemName: "chevron.right").font(.sans(12)).foregroundStyle(Tone.fg4) }
                        }
                    }
                    .buttonStyle(.plain).disabled(c.sessionId == nil)
                }
            }
        }
        let switches = UsageBreakdown.autoSwitches(hub.sessions, from: s.from, to: max(s.to, Int64(Date().timeIntervalSince1970 * 1000)))
        if !switches.isEmpty {
            let now = Int64(Date().timeIntervalSince1970 * 1000)
            CardSection(title: "Automatic switches") {
                ForEach(Array(switches.enumerated()), id: \.offset) { _, a in
                    let w = UsageBreakdown.switchWords(a, now: now)
                    Button { open(a.sessionId) } label: {
                        CardRow(label: w.title, detail: w.detail) { Image(systemName: "chevron.right").font(.sans(12)).foregroundStyle(Tone.fg4) }
                    }
                    .buttonStyle(.plain)
                    .accessibilityHint("Opens the session")
                }
            }
        }
        if let recent, !recent.isEmpty {
            CardSection(title: "Recent requests") {
                Button(showRecent ? "Hide" : "Show recent requests") { showRecent.toggle() }
                    .buttonStyle(CVButton(look: .quiet, height: 32)).padding(.horizontal, 8).accessibilityIdentifier("usage-recent-toggle")
                if showRecent {
                    ForEach(recent.prefix(25), id: \.self) { r in
                        Button { if let id = r.sessionId { open(id) } } label: {
                            CardRow(label: ModelRefs.displayName(r.model.isEmpty ? r.provider : r.model),
                                    detail: "\(Date(timeIntervalSince1970: Double(r.ts) / 1000).formatted(date: .omitted, time: .shortened)), \(UsageBreakdown.source(r.source).name), worth \(UsageWords.usd(ApiValue.worth(r.costUsd, r.apiValueUsd)))") {
                                Text(UsageWords.usd(r.costUsd)).font(.sans(13)).monospacedDigit().foregroundStyle(Tone.fg)
                            }
                        }
                        .buttonStyle(.plain).disabled(r.sessionId == nil)
                    }
                }
            }
        }
    }

    /// The biggest row's worth, the full width of a share bar.
    private static func top(_ rows: [UsageBucket]) -> Double {
        max(rows.map { ApiValue.worth($0.costUsd, $0.apiValueUsd) }.max() ?? 0, 0.000_001)
    }

    /// The page-wide reads, whatever the range: this month, limits, recent calls, accounts, the fallback.
    private func loadPage() async {
        let client = hub.client
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        let monthStart = Int64((Calendar.current.dateInterval(of: .month, for: Date())?.start ?? Date()).timeIntervalSince1970 * 1000)
        // the sign of JavaScript's getTimezoneOffset
        let tz = -TimeZone.current.secondsFromGMT() / 60
        async let m = attempt { try await client.usage(from: monthStart, to: now, tzOffset: tz) }
        async let l = attempt { try await client.limits() }
        async let r = attempt { try await client.usageRecent() }
        async let a = attempt { try await client.accounts() }
        async let c = attempt { try await client.hubConfig() }
        let (rm, rl, rr, ra, rc) = await (m, l, r, a, c)
        if Task.isCancelled { return }
        // the rest is extra: a hub without one just leaves it out
        if case .success(let v) = rr { recent = v }
        if case .success(let v) = ra { accounts = v }
        if case .success(let v) = rc {
            let lf = v["models"]?["limitFallback"]
            fallback = lf?["enabled"]?.bool == true ? lf?["models"]?.arrayStrings?.first { $0.contains("/") } : nil
        }
        // a failed read keeps the last value and says why; the others still show
        var failed: String?
        switch rm { case .success(let v): month = v; case .failure(let e): failed = failed ?? e.localizedDescription }
        switch rl { case .success(let v): limits = v; case .failure(let e): failed = failed ?? e.localizedDescription }
        pageError = failed
    }

    /// The range's own reads: its totals, the same length before it, by chat. Dropped when the range moved on.
    private func loadRange() async {
        let client = hub.client
        let asked = range
        let b = asked.bounds(now: Date())
        let tz = -TimeZone.current.secondsFromGMT() / 60
        async let s = attempt { try await client.usage(from: b.from, to: b.to, tzOffset: tz) }
        async let p = attempt { try await client.usage(from: b.prevFrom, to: b.prevTo, tzOffset: tz) }
        async let ch = attempt { try await client.usageByChat(from: b.from, to: b.to) }
        let (rs, rp, rch) = await (s, p, ch)
        guard !Task.isCancelled, asked == range else { return }
        data = UsageRangeData(asked, summary: rs, prev: rp, chats: rch, last: data)
    }

    /// The hub reads every plan again (up to 8 s). A member gets 403 and keeps the stored values quietly.
    private func readLimits() async {
        reading = true
        defer { reading = false }
        do {
            limits = try await hub.client.refreshLimits()
        } catch let e as ConclaveAPIError where e.status == 403 {
        } catch {
            pageError = error.localizedDescription
        }
    }
}

private func attempt<T: Sendable>(_ f: @Sendable () async throws -> T) async -> Result<T, any Error> {
    do { return .success(try await f()) } catch { return .failure(error) }
}

private struct Heading: View {
    let text: String
    var body: some View {
        Text(text).font(.sans(12.5, .semibold)).foregroundStyle(Tone.fg3).padding(.leading, 2).accessibilityAddTraits(.isHeader)
    }
}

/// A plan: its name and where the numbers come from, then each window.
private struct PlanBlock: View {
    let limit: LimitState
    let now: Int64

    var body: some View {
        let source = UsageWords.source(limit, now: now)
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(UsageWords.planName(limit)).font(.sans(14, .medium)).foregroundStyle(Tone.fg).lineLimit(1)
                Spacer(minLength: 8)
                Text(source.text).font(.sans(12)).foregroundStyle(limit.blocked == true ? Tone.warn : source.fault ? Tone.fault : Tone.fg3).lineLimit(1)
            }
            if limit.windows.isEmpty {
                Text(limit.note ?? "No limit windows reported").font(.sans(12.5)).foregroundStyle(Tone.fg3)
            } else {
                ForEach(Array(limit.windows.enumerated()), id: \.offset) { _, w in
                    WindowRow(window: w, blocked: limit.blocked == true && (w.usedPercent ?? 0) >= 99, now: now)
                }
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 12)
    }
}

/// One window: label and percent, the bar (neutral, warn from 70%), the reset.
private struct WindowRow: View {
    let window: LimitWindow
    let blocked: Bool
    let now: Int64

    var body: some View {
        let pct = UsageWords.used(window, blocked: blocked)
        let tone: Color = switch UsageWords.level(pct) {
        case .normal: Tone.fg2
        case .warn: Tone.warn
        case .fault: Tone.fault
        }
        let label = UsageWords.windowLabel(window.name)
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text(label).font(.sans(13)).foregroundStyle(Tone.fg2)
                Spacer(minLength: 8)
                Text(UsageWords.balance(window) ?? pct.map { "\($0)%" } ?? "n/a").font(.sans(13, .medium)).monospacedDigit().foregroundStyle(pct == nil ? Tone.fg3 : tone)
            }
            if UsageWords.balance(window) == nil { Bar(fraction: Double(pct ?? 0) / 100, fill: tone, height: 6) }
            if let reset = UsageWords.reset(window, now: now) {
                Text(reset).font(.sans(12)).monospacedDigit().foregroundStyle(Tone.fg3)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel([label, pct.map { "\($0)% used" } ?? UsageWords.balance(window) ?? "", UsageWords.reset(window, now: now) ?? ""].filter { !$0.isEmpty }.joined(separator: ", "))
    }
}

private struct Bar: View {
    let fraction: Double
    let fill: Color
    let height: CGFloat

    var body: some View {
        GeometryReader { g in
            ZStack(alignment: .leading) {
                Capsule().fill(Tone.rule)
                if fraction > 0 { Capsule().fill(fill).frame(width: max(height, g.size.width * min(fraction, 1))) }
            }
        }
        .frame(height: height)
    }
}

/// A source or purpose: name and help, the bill, a share bar by worth, and the calls and tokens line.
private struct ShareRow: View {
    let name: String
    let help: String?
    let bucket: UsageBucket
    let top: Double

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline) {
                VStack(alignment: .leading, spacing: 1) {
                    Text(name).font(.sans(14)).foregroundStyle(Tone.fg).lineLimit(1)
                    if let help { Text(help).font(.sans(12)).foregroundStyle(Tone.fg3).lineLimit(1) }
                }
                Spacer(minLength: 8)
                Text(UsageWords.usd(bucket.costUsd)).font(.sans(14)).monospacedDigit().foregroundStyle(Tone.fg)
            }
            Bar(fraction: ApiValue.worth(bucket.costUsd, bucket.apiValueUsd) / top, fill: Tone.fg3, height: 3)
            Text(UsageWords.modelLine(bucket)).font(.sans(12)).monospacedDigit().foregroundStyle(Tone.fg3)
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .accessibilityElement(children: .combine)
    }
}

/// Last 14 days (web Recap): spend at API prices and requests, stacked per provider per day.
private struct RecapSection: View {
    let recap: UsageBreakdown.Recap
    let wide: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Heading(text: "Last 14 days")
            let layout = wide ? AnyLayout(HStackLayout(alignment: .top, spacing: 12)) : AnyLayout(VStackLayout(spacing: 12))
            layout {
                Stacked(recap: recap, spend: true)
                Stacked(recap: recap, spend: false)
            }
            Text("Plans you pay for monthly bill $0 per call, so spend reads at API prices."
                 + (recap.truncated ? " Earlier days may be missing: this view reads the last \(UsageBreakdown.recentCap) requests." : ""))
                .font(.sans(12)).foregroundStyle(Tone.fg3)
        }
        .accessibilityIdentifier("usage-recap")
    }
}

private struct Stacked: View {
    let recap: UsageBreakdown.Recap
    let spend: Bool

    /// Strongest provider first, so the biggest name gets the clearest shade.
    static func shade(_ j: Int) -> Color { Tone.fg2.opacity(max(0.2, 0.85 - Double(j) * 0.17)) }

    private func value(_ p: UsageBreakdown.RecapProvider, _ i: Int) -> Double { spend ? p.spend[i] : Double(p.calls[i]) }

    private func peakValue() -> Double {
        var best = 1e-6
        for i in recap.days.indices {
            var sum = 0.0
            for p in recap.providers { sum += value(p, i) }
            best = max(best, sum)
        }
        return best
    }

    private func legend(_ p: UsageBreakdown.RecapProvider) -> String {
        let name = ModelRefs.providerName(p.provider)
        return spend ? "\(name): \(UsageWords.usd(p.totalSpend))" : "\(name): \(p.totalCalls) \(p.totalCalls == 1 ? "request" : "requests")"
    }

    var body: some View {
        let peak = peakValue()
        VStack(alignment: .leading, spacing: 8) {
            Text(spend ? "Spend per provider, per day (at API prices)" : "Requests per provider, per day").font(.sans(12)).foregroundStyle(Tone.fg3)
            HStack(alignment: .bottom, spacing: 3) {
                ForEach(recap.days.indices, id: \.self) { i in
                    VStack(spacing: 0) {
                        ForEach(Array(recap.providers.enumerated().reversed()), id: \.offset) { j, p in
                            let v = value(p, i)
                            if v > 0 { Rectangle().fill(Self.shade(j)).frame(height: max(0.5, 96 * v / peak)) }
                        }
                    }
                    .frame(maxWidth: .infinity)
                }
            }
            .frame(height: 96, alignment: .bottom)
            .overlay(alignment: .bottom) { Rectangle().fill(Tone.rule).frame(height: 1) }
            .accessibilityHidden(true)
            HStack {
                Text(recap.days.first.map(Self.day) ?? "")
                Spacer()
                Text(recap.days.last.map(Self.day) ?? "")
            }
            .font(.sans(11.5)).monospacedDigit().foregroundStyle(Tone.fg4)
            FlowLegend(items: legendItems())
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .panel(Tone.raise, radius: Radius.r3, border: Tone.rule)
        .accessibilityElement(children: .contain)
    }

    private func legendItems() -> [(Color, String)] {
        var out: [(Color, String)] = []
        for (j, p) in recap.providers.enumerated() { out.append((Self.shade(j), legend(p))) }
        return out
    }

    static func day(_ d: Date) -> String { d.formatted(.dateTime.month(.abbreviated).day()) }
}

/// The recap's legend: a swatch and "anthropic: $41.20" per provider, wrapping.
private struct FlowLegend: View {
    let items: [(Color, String)]

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                HStack(spacing: 6) {
                    RoundedRectangle(cornerRadius: 2).fill(item.0).frame(width: 8, height: 8)
                    Text(item.1).font(.sans(12)).monospacedDigit().foregroundStyle(Tone.fg2)
                }
            }
        }
    }
}

/// Value (paid plus plan at API prices) or requests per slot as bars, the first and last slot under.
private struct CostChart: View {
    let slots: [UsageBreakdown.Slot]
    let requests: Bool

    private func value(_ b: UsageBucket) -> Double { requests ? Double(b.calls) : ApiValue.worth(b.costUsd, b.apiValueUsd) }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            let total = slots.reduce(0) { $0 + value($1.bucket) }
            Text(requests ? "\(Int64(total)) requests in total" : "\(UsageWords.usd(total)) in total, plans at API prices").font(.sans(12.5)).monospacedDigit().foregroundStyle(Tone.fg3)
            if let first = slots.first, let last = slots.last, total > 0 {
                let top = max(slots.map { value($0.bucket) }.max() ?? 0, 0.000_001)
                HStack(alignment: .bottom, spacing: 2) {
                    ForEach(Array(slots.enumerated()), id: \.offset) { _, d in
                        UnevenRoundedRectangle(topLeadingRadius: 2, topTrailingRadius: 2)
                            .fill(d.future ? Tone.rule : Tone.fg3)
                            .frame(maxWidth: .infinity)
                            .frame(height: max(0, 120 * value(d.bucket) / top))
                    }
                }
                .frame(height: 120, alignment: .bottom)
                .overlay(alignment: .bottom) { Rectangle().fill(Tone.rule).frame(height: 1) }
                .accessibilityHidden(true)
                HStack {
                    Text(first.label)
                    Spacer()
                    Text(last.label)
                }
                .font(.sans(11.5)).monospacedDigit().foregroundStyle(Tone.fg4)
            } else {
                Text("No usage in this range").font(.sans(13)).foregroundStyle(Tone.fg3)
            }
        }
        .padding(14)
        .panel(Tone.raise, radius: Radius.r3, border: Tone.rule)
    }
}

/// The chart as a table (web PerDay table): newest first, requests, paid and plan value per slot.
private struct SlotTable: View {
    let slots: [UsageBreakdown.Slot]
    let unit: String

    var body: some View {
        VStack(spacing: 0) {
            row(unit.prefix(1).uppercased() + unit.dropFirst(), "Requests", "Paid", "Plan").foregroundStyle(Tone.fg3)
            ForEach(Array(slots.filter { !$0.future }.reversed().enumerated()), id: \.offset) { _, s in
                let b = s.bucket
                row(s.label, "\(b.calls)", UsageWords.usd(b.costUsd), UsageWords.usd(ApiValue.saved(b.costUsd, b.apiValueUsd))).foregroundStyle(Tone.fg2)
            }
        }
        .padding(.vertical, 6)
        .panel(Tone.raise, radius: Radius.r3, border: Tone.rule)
    }

    private func row(_ a: String, _ b: String, _ c: String, _ d: String) -> some View {
        HStack {
            Text(a).frame(maxWidth: .infinity, alignment: .leading)
            Text(b).frame(width: 80, alignment: .trailing)
            Text(c).frame(width: 80, alignment: .trailing)
            Text(d).frame(width: 80, alignment: .trailing)
        }
        .font(.sans(12.5)).monospacedDigit().padding(.horizontal, 14).padding(.vertical, 4)
        .accessibilityElement(children: .combine)
    }
}
