import Foundation

/// The plans a chat runs on, the composer's limits chip and the near-limit line (web PlanChips.tsx,
/// lib/accounts.ts, core accounts/windows.ts; Android Limits.kt, the same simple case).
public enum ChatLimits {
    private static let hour: Int64 = 3_600_000
    private static let day: Int64 = 24 * hour
    /// Only the gateway's ids name a plan by a prefix, and only its calls go to plans (web PLAN_GATEWAY).
    private static let planGateway = "cliproxy"
    private static let modelScopes = ["opus", "sonnet", "fable", "haiku", "gemini"]
    private static let hidden = #"(?i)oauth apps|cowork|code review|credits"#
    private static let rate = #"(?i)^(requests|tokens|input-tokens|output-tokens)$|/\s*(min|minute)\b|per[- ]minute"#

    /// "7d opus" to "opus"; "5h" to nil.
    static func windowScope(_ name: String) -> String? {
        guard let r = name.range(of: #"^\s*\d+[hdmHDM]\s+"#, options: .regularExpression) else { return nil }
        let s = name[r.upperBound...].trimmingCharacters(in: .whitespaces).lowercased()
        return s.isEmpty ? nil : s
    }

    /// What a window is, from its name, when the hub did not say.
    static func windowKind(_ name: String) -> String? {
        let n = name.trimmingCharacters(in: .whitespaces).lowercased()
        if n == "budget" { return "budget" }
        if n == "extra usage" || n == "extra" { return "extra" }
        if n.range(of: rate, options: .regularExpression) != nil { return "rate" }
        if let r = n.range(of: #"^\d+[hdm]\b"#, options: .regularExpression) {
            let t = n[r]
            let num = Int64(t.dropLast()) ?? 0
            let ms = num * (t.last == "h" ? hour : t.last == "d" ? day : 60_000)
            return ms <= 6 * hour ? "session" : ms <= 8 * day ? "weekly" : "monthly"
        }
        if n.contains("week") { return "weekly" }
        if n.contains("month") { return "monthly" }
        return nil
    }

    static func kind(_ w: LimitWindow) -> String? { w.kind ?? windowKind(w.name) }

    /// Whether a window limits calls to this model. Without a model, only windows for every model do.
    static func applies(_ w: LimitWindow, model: String?) -> Bool {
        if w.kind == "extra" || (w.kind == nil && w.limit != nil && w.name.lowercased().contains("credits")) { return false }
        guard let scope = windowScope(w.name) else { return true }
        let m = model?.lowercased()
        if scope == "3p" { return m.map { $0.contains("claude") || $0.contains("gpt") } ?? false }
        guard modelScopes.contains(scope) else { return false }
        return m?.contains(scope) ?? false
    }

    /// The linear run-out estimate, when it means something (core windowPace, with the same guards).
    static func fullAt(_ w: LimitWindow, now: Int64) -> Int64? {
        guard let ms = w.windowMs, ms != 0, let resets = w.resetsAt, resets != 0 else { return nil }
        let start = resets - ms
        let elapsed = min(1, max(0, Double(now - start) / Double(ms)))
        let used = w.usedPercent ?? 0
        let k = kind(w)
        if elapsed < 0.1 || used < 20 || used >= 100 || k == "rate" || k == "budget" || k == "extra" { return nil }
        let full = Double(start) + Double(now - start) * 100 / used
        // an even pace drifts a few seconds either way: within 2% of the window before the reset says nothing new
        return full < Double(resets) - Double(ms) * 0.02 ? Int64(full) : nil
    }

    /// Percent used, rounded (web usedOf).
    public static func used(_ w: LimitWindow) -> Int? {
        if let p = w.usedPercent { return Int(p.rounded()) }
        if let l = w.limit, l != 0, let r = w.remaining { return Int(((1 - r / l) * 100).rounded()) }
        return nil
    }

    /// web rowWindows: a raw balance, else no rate, extra or informational windows.
    static func rowWindows(_ ws: [LimitWindow]) -> [LimitWindow] {
        ws.filter { w in
            (w.kind == "extra" && w.remaining != nil && w.limit == nil && w.usedPercent == nil)
                || (kind(w) != "rate" && kind(w) != "extra" && w.name.range(of: hidden, options: .regularExpression) == nil)
        }
    }

    /// The fullest window that limits this model.
    static func tightest(_ ws: [LimitWindow], model: String?) -> LimitWindow? {
        ws.filter { $0.usedPercent != nil && applies($0, model: model) }.max { ($0.usedPercent ?? 0) < ($1.usedPercent ?? 0) }
    }

    // MARK: which plan a chat runs on

    static func ready(_ a: PlanAccount) -> Bool { a.enabled && !a.gone && (a.state == "ready" || a.state == "unknown") }

    private static func bare(_ wire: String) -> String { wire.split(separator: "/").last.map(String.init) ?? wire }

    /// The model family (vendor) behind a model ref.
    static func vendor(_ model: String, _ s: AccountsStatus) -> String? {
        guard let slash = model.firstIndex(of: "/") else { return nil }
        let provider = String(model[..<slash])
        if let a = s.accounts.first(where: { $0.kind == "api" && $0.provider == provider }) { return a.vendor }
        let id = bare(model).lowercased()
        // shortcut: exact id match, not web's modelBase (dated or -thinking ids miss); upgrade when a model goes unplaced
        return s.accounts.lazy.flatMap(\.models).first { $0.vendor != nil && bare($0.id).lowercased() == id }?.vendor
    }

    /// A vendor's accounts in its route order: the order's ids first, then the rest, plans before keys.
    static func routeOrdered(_ vendor: String, _ s: AccountsStatus) -> [PlanAccount] {
        let routes = s.routes.filter { $0.vendor == vendor }
        let order = (routes.first { $0.match == nil } ?? routes.first)?.order ?? []
        func rank(_ a: PlanAccount) -> Int { order.firstIndex(of: a.id) ?? order.count + (a.kind == "api" ? 1 : 0) }
        return s.accounts.filter { $0.vendor == vendor }.enumerated().sorted { (rank($0.element), $0.offset) < (rank($1.element), $1.offset) }.map(\.element)
    }

    /// The account a model ref runs on: the key for its provider, else the plan its prefix names, else the first ready plan.
    static func account(_ model: String, _ s: AccountsStatus) -> PlanAccount? {
        guard let slash = model.firstIndex(of: "/") else { return nil }
        let provider = String(model[..<slash])
        let wire = String(model[model.index(after: slash)...])
        if let a = s.accounts.first(where: { $0.kind == "api" && $0.provider == provider }) { return a }
        guard provider == planGateway else { return nil }
        if let p = wire.lastIndex(of: "/"), let a = s.accounts.first(where: { $0.kind == "subscription" && $0.prefix == String(wire[..<p]) }) { return a }
        guard let v = vendor(model, s) else { return nil }
        let plans = routeOrdered(v, s).filter { $0.kind == "subscription" }
        return plans.first(where: ready) ?? plans.first
    }

    public enum Role: Sendable { case main, agent, next }

    public struct Use: Sendable, Hashable {
        public let account: PlanAccount
        public let model: String
        public let role: Role
    }

    public struct Family: Sendable, Hashable {
        public let vendor: String
        public let name: String
        public let uses: [Use]
    }

    /// Every model family a chat uses: `models` is the chat's model first, then its running children's.
    /// Each lists the accounts those run on, then the first other ready account of the family.
    public static func families(_ models: [String], _ s: AccountsStatus) -> [Family] {
        var order: [String] = []
        var by: [String: [Use]] = [:]
        var seen = Set<String>()
        for (i, m) in models.enumerated() where !m.isEmpty && seen.insert(m).inserted {
            guard let v = vendor(m, s), let a = account(m, s) else { continue }
            if by[v] == nil { order.append(v); by[v] = [] }
            if !by[v]!.contains(where: { $0.account.id == a.id }) { by[v]!.append(Use(account: a, model: bare(m), role: i == 0 ? .main : .agent)) }
        }
        return order.map { v in
            var list = by[v]!
            if let next = routeOrdered(v, s).first(where: { a in ready(a) && !list.contains { $0.account.id == a.id } }) {
                list.append(Use(account: next, model: list[0].model, role: .next))
            }
            return Family(vendor: v, name: list[0].account.vendorName.isEmpty ? v : list[0].account.vendorName, uses: list)
        }
    }

    private static let working: Set<SessionStatus> = [.running, .waitingApproval, .waitingInput, .waitingReset, .paused]

    /// A chat's families (web useChatFamilies): its model (else its agent's or the hub's default), the models
    /// of the agents it started that still work, and the first usage fallback model when no other plan
    /// serves the chat's model.
    public static func families(_ session: Session, children: [Session], defaultModel: String?, fallback: [String], _ s: AccountsStatus) -> [Family] {
        let main = session.model.isEmpty ? (defaultModel ?? "") : session.model
        guard !main.isEmpty else { return [] }
        let kids = children.filter { $0.parentId == session.id && working.contains($0.status) }.map(\.model)
        var fams = families([main] + kids, s)
        let chatHasNext = fams.contains { f in f.uses.contains { $0.role == .main } && f.uses.contains { $0.role == .next } }
        guard !chatHasNext, let fb = fallback.first, let v = vendor(fb, s), let a = account(fb, s) else { return fams }
        let use = Use(account: a, model: bare(fb), role: .next)
        if let i = fams.firstIndex(where: { $0.vendor == v }) {
            if !fams[i].uses.contains(where: { $0.account.id == a.id }) { fams[i] = Family(vendor: v, name: fams[i].name, uses: fams[i].uses + [use]) }
        } else {
            fams.append(Family(vendor: v, name: a.vendorName.isEmpty ? v : a.vendorName, uses: [use]))
        }
        return fams
    }

    /// The owner's usage fallback list (config models.limitFallback, web limitFallbackRoute): its models when on.
    public static func usageFallback(_ config: JSONValue?) -> [String] {
        guard let lf = config?["models"]?["limitFallback"], lf["enabled"]?.bool == true else { return [] }
        return (lf["models"]?.array ?? []).compactMap(\.string).filter { $0.contains("/") }
    }

    /// An account's windows: the live limit state the hub keeps for it, else what /api/accounts read.
    static func windows(_ a: PlanAccount, _ limits: [LimitState]) -> [LimitWindow] {
        limits.first { $0.account == a.id }?.windows ?? a.windows
    }

    public struct Tightest: Sendable, Hashable {
        public let account: PlanAccount
        public let window: LimitWindow
        public let used: Int
    }

    /// A family's fullest window across the accounts in use; nil when none is known (the chip hides, no fake 0%).
    public static func tightest(_ f: Family, _ limits: [LimitState]) -> Tightest? {
        f.uses.filter { $0.role != .next }.compactMap { u in
            tightest(rowWindows(windows(u.account, limits)), model: u.model).map { Tightest(account: u.account, window: $0, used: min(100, max(0, used($0) ?? 0))) }
        }.max { $0.used < $1.used }
    }

    /// A plan's short name, else its label (web markedName).
    public static func markedName(_ a: PlanAccount) -> String { a.kind == "subscription" ? (a.prefix ?? a.label) : a.label }

    /// The chip's words (web chipWords, one family): "neu-claude · 5h 42%", with the reset once it runs hot.
    public static func chipWords(_ t: Tightest, warn: Int = 70, now: Int64, zone: TimeZone = .current) -> String {
        if t.window.kind == "budget" { return "budget \(t.used)%" }
        let hot = t.used >= warn || fullAt(t.window, now: now) != nil
        let reset = hot ? t.window.resetsAt.map { " · " + resetWords($0, now: now, zone: zone) } ?? "" : ""
        return "\(markedName(t.account)) · \(t.window.name) \(t.used)%\(reset)"
    }

    /// The Next look's one usage line under the composer (web features/next/chat/Limits.tsx): the tightest
    /// plan in use, "Claude 38% left · resets 11:00", and how many other plans the popover lists.
    /// Nil when no window is known (no fake 0%).
    public static func usageLine(_ families: [Family], _ limits: [LimitState], now: Int64, zone: TimeZone = .current) -> (text: String, more: Int, used: Int)? {
        let known = families.compactMap { f in tightest(f, limits).map { (f, $0) } }
        guard let best = known.max(by: { $0.1.used < $1.1.used }) else { return nil }
        let f = best.0, t = best.1
        let reset = t.window.resetsAt.flatMap { $0 > now ? " · resets " + resetWords($0, now: now, zone: zone) : nil } ?? ""
        let text = t.used >= 100 ? "\(f.name) limit reached\(reset)" : "\(f.name) \(100 - t.used)% left\(reset)"
        return (text, known.count - 1, t.used)
    }

    /// "5-hour", "weekly", "week, opus" (web PlanChips windowWords).
    static func windowWords(_ name: String) -> String {
        switch name.trimmingCharacters(in: .whitespaces).lowercased() {
        case "5h": "5-hour"
        case "7d": "weekly"
        default: UsageWords.windowLabel(name).lowercased()
        }
    }

    /// "14:10" today, "Tue 10:00" within the next 7 days, "22 Nov" after that (web resetWords).
    public static func resetWords(_ ts: Int64, now: Int64, zone: TimeZone = .current) -> String {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = zone
        let d = Date(timeIntervalSince1970: Double(ts) / 1000)
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = zone
        if cal.isDate(d, inSameDayAs: Date(timeIntervalSince1970: Double(now) / 1000)) { f.dateFormat = "HH:mm" } else if ts > now && ts - now < 7 * day { f.dateFormat = "EEE HH:mm" } else { f.dateFormat = "d MMM" }
        return f.string(from: d)
    }

    /// "45s", "12m", "1h 22m", "2d 3h" (web durationShort).
    public static func durationShort(_ ms: Int64) -> String {
        let s = max(0, Int64((Double(ms) / 1000).rounded()))
        if s < 60 { return "\(s)s" }
        let m = s / 60
        if m < 60 { return "\(m)m" }
        let h = m / 60
        if h < 24 { return m % 60 != 0 ? "\(h)h \(m % 60)m" : "\(h)h" }
        let d = h / 24
        return h % 24 != 0 ? "\(d)d \(h % 24)h" : "\(d)d"
    }

    public struct HeadsUp: Sendable, Hashable {
        public let text: String
        /// Where a dismiss is kept: per plan, window and reset, so the next window brings it back.
        public let key: String
    }

    /// The near-limit line above the composer (web PlanChips headsUp, spec B #418): the first plan in use
    /// whose window is at `fault` or fills within 30 minutes at its pace. At 100% the limit notice takes over.
    public static func headsUp(_ families: [Family], _ limits: [LimitState], fault: Int = 90, now: Int64, zone: TimeZone = .current) -> HeadsUp? {
        for f in families {
            let next = f.uses.first { $0.role == .next }?.account
            for u in f.uses where u.role != .next {
                guard let w = tightest(rowWindows(windows(u.account, limits)), model: u.model), let resets = w.resetsAt, resets > now else { continue }
                let pct = used(w) ?? 0
                if pct >= 100 { continue }
                let full = fullAt(w, now: now)
                if pct < fault, !(full.map { $0 - now <= 30 * 60_000 } ?? false) { continue }
                let then = next.map { "Then calls go to \(markedName($0))." } ?? "Then this chat waits."
                let text = "\(markedName(u.account))'s \(windowWords(w.name)) limit is \(pct)% used, resets \(resetWords(resets, now: now, zone: zone)) (in \(durationShort(resets - now))). \(then)"
                return HeadsUp(text: text, key: "\(u.account.id):\(w.name):\(resets)")
            }
        }
        return nil
    }
}
