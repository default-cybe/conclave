import ConclaveKit
import SwiftUI

/// Settings > Accounts (web settings/accounts/AccountsPage.tsx, SPEC §8): one page for every plan and
/// API-key account, drawn from GET /api/accounts/overview. The summary, Check now and the open health
/// alerts; Sign in, models and CLIProxyAPI and API keys (sheets on a phone, cards below the orders on an
/// iPad); then each vendor's accounts in the
/// order calls take them, with their usage, models and saved resets. Move up or down, Pause or Resume,
/// Try now, "Use when a model refuses", Remove a gone sign-in. A plan row also has its short name and,
/// on a plan with a 5-hour window, the window starter. An API key has a money budget; any row can be
/// renamed. Per model orders sit under the vendors'; the owner's model API keys close the page.
/// A member sees their own plans and order.
struct AccountsView: View {
    let hub: HubModel
    let back: () -> Void
    @State private var status: AccountsStatus?
    @State private var overview: AccountsOverview?
    @State private var resetFor: PlanAccount?
    @State private var busy: String?
    @State private var line: String?
    @State private var error: String?
    /// Short names being typed, by account id.
    @State private var names: [String: String] = [:]
    @State private var nameError: [String: String] = [:]
    /// The plan whose starter is being turned on (the once-only note) or changed.
    @State private var noting: PlanAccount?
    @State private var changing: PlanAccount?
    @AppStorage("starter.noted") private var noted = false
    @State private var budgetFor: PlanAccount?
    @State private var renameFor: PlanAccount?
    @State private var renameText = ""
    /// The card a phone opens as a sheet (web AccountsPage: a bottom sheet on a phone, stacked on a computer).
    @State private var card: SidePage?
    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        Page(title: "Accounts", sub: overview.map { AccountWords.summaryLine($0.summary) } ?? "Plans and API keys") {
            HStack(spacing: 8) {
                if !member {
                    Button(busy == "health" ? "Checking" : "Check now") { Task { await check() } }
                        .buttonStyle(CVButton(look: .quiet, height: 32)).disabled(busy != nil).accessibilityIdentifier("accounts-check")
                }
                Button(busy == "refresh" ? "Reading" : "Refresh") { Task { await run("refresh", nil) { try await hub.client.refreshAccounts() } } }
                    .buttonStyle(CVButton(look: .outline, height: 32)).disabled(busy != nil)
                SettingsBack(back: back)
            }
        } content: {
            if let error { ErrorBox(message: error) { Task { await load() } } }
            if let line { Text(line).font(.sans(12.5)).foregroundStyle(Tone.fg2) }
            if let o = overview, !o.alerts.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    ForEach(o.alerts) { a in
                        Text(a.title).font(.sans(13.5)).foregroundStyle(a.reason == "tos" || a.reason == "signin" ? Tone.fault : Tone.warn).fixedSize(horizontal: false, vertical: true)
                    }
                }
                .accessibilityElement(children: .combine).accessibilityLabel("Open problems")
            }
            if sizeClass == .compact {
                CardSection(title: "Add and set up") {
                    link(member ? "Sign in" : "Sign in, models and CLIProxyAPI", overview?.cliproxy.map(AccountWords.cliproxyLine) ?? "Sign in to a Claude, ChatGPT or Gemini plan", .subscriptions)
                    if !member {
                        link("API keys", overview.map { o in let n = o.providerKeys.reduce(0) { $0 + $1.keys.count }; return n == 1 ? "1 key" : "\(n) keys" } ?? "Anthropic, OpenAI, Z.ai and others", .providers)
                    }
                }
            }
            if let s = status {
                if !s.management { Text("CLIProxyAPI's management does not answer, so pausing, Try now and the order wait until it does.").font(.sans(13)).foregroundStyle(Tone.warn) }
                let groups = AccountWords.vendorOrders(s)
                if groups.isEmpty { EmptyLine(text: "No plans or keys yet. Sign in on Subscriptions or add a key on Providers.") }
                ForEach(Array(groups.enumerated()), id: \.element.0.vendor) { i, g in
                    CardSection(title: g.0.vendorName, note: i == 0 ? "First in the list takes the call. The next one takes over when it is at a limit, resting or paused. Signed in plans go before API keys unless you move them." : nil) {
                        ForEach(Array(g.1.enumerated()), id: \.element.id) { n, a in row(a, rank: n + 1, order: g.1.map(\.id), vendor: g.0.vendor) }
                    }
                }
                perModel(s)
                // an iPad stacks the sign-in and key cards on this page, so Back never leaves Accounts
                if sizeClass != .compact {
                    SubscriptionsView(hub: hub, back: {}, embedded: true).padding(.top, 12)
                    if !member { ProvidersView(hub: hub, back: {}, embedded: true).padding(.top, 12) }
                }
                if let keys = overview?.apiKeys { ModelApiKeys(hub: hub, keys: keys) { Task { await loadOverview() } } }
                if member { MemberProviderKeys(hub: hub) }
            } else if error == nil {
                LoadingLine()
            }
        }
        .task { await load() }
        .sheet(isPresented: Binding(get: { card != nil }, set: { if !$0 { card = nil } })) {
            NavigationStack {
                if card == .providers { ProvidersView(hub: hub) { card = nil } } else { SubscriptionsView(hub: hub) { card = nil } }
            }
            .onDisappear { Task { await load() } }
        }
        .alert("Use a saved reset on \(resetFor?.label ?? "")?", isPresented: Binding(get: { resetFor != nil }, set: { if !$0 { resetFor = nil } }), presenting: resetFor) { a in
            Button("Use reset") { Task { await useReset(a) } }
            Button("Cancel", role: .cancel) {}
        } message: { a in
            Text(AccountWords.resetAsk(a, now: Int64(Date().timeIntervalSince1970 * 1000)))
        }
        .alert("Window starter", isPresented: Binding(get: { noting != nil }, set: { if !$0 { noting = nil } }), presenting: noting) { a in
            Button("Turn on") { noted = true; Task { await starter(a, ["enabled": .bool(true)], "Window starter is on for \(a.label).") } }
            Button("Cancel", role: .cancel) {}
        } message: { _ in Text(AccountWords.starterNote) }
        .sheet(item: $changing) { a in StarterSheet(account: a) { patch in await starter(a, patch, nil) } }
        .sheet(item: $budgetFor) { a in BudgetSheet(account: a) { patch in await run(a.id, nil) { try await hub.client.updateAccount(a.id, ["budget": patch]) } } }
        .alert("Rename", isPresented: Binding(get: { renameFor != nil }, set: { if !$0 { renameFor = nil } }), presenting: renameFor) { a in
            TextField("Name", text: $renameText)
            Button("Save") { Task { await run(a.id, nil) { try await hub.client.updateAccount(a.id, ["label": .string(String(renameText.prefix(60)))]) } } }
            Button("Cancel", role: .cancel) {}
        } message: { _ in Text("Empty goes back to the email or the provider's name.") }
    }

    /// Per model orders (web accounts.tsx "Per model"): one model's own order across vendors, and Add.
    @ViewBuilder private func perModel(_ s: AccountsStatus) -> some View {
        let orders = AccountWords.modelOrders(s)
        let shared = AccountWords.sharedModels(s)
        if !orders.isEmpty || !shared.isEmpty {
            VStack(alignment: .leading, spacing: 6) {
                Text("Per model").font(.sans(15, .medium)).foregroundStyle(Tone.fg)
                Text("An order for one model. It can hold any plan that offers the model, from any vendor. Calls for that model use it instead of the vendor's order.")
                    .font(.sans(13)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
            }
            ForEach(orders, id: \.0.match) { g in
                CardSection(title: g.0.match ?? "") {
                    ForEach(Array(g.1.enumerated()), id: \.element.id) { n, a in row(a, rank: n + 1, order: g.1.map(\.id), vendor: g.0.vendor, match: g.0.match) }
                }
            }
            if !shared.isEmpty {
                Menu {
                    ForEach(shared) { m in
                        Button(m.name) { Task { await run("add", nil) { try await hub.client.setAccountOrder(vendor: "", match: m.id, order: []) } } }
                    }
                } label: {
                    Label("Add an order for a model", systemImage: "plus").font(.sans(13.5)).foregroundStyle(Tone.fg)
                }
                .accessibilityIdentifier("accounts-add-model").disabled(busy != nil)
            }
        }
    }

    private var member: Bool { hub.me?.isMember == true }

    private func link(_ label: String, _ detail: String, _ to: SidePage) -> some View {
        Button { card = to } label: {
            CardRow(label: label, detail: detail) { Image(systemName: "chevron.right").font(.system(size: 12, weight: .semibold)).foregroundStyle(Tone.fg3) }
                .contentShape(Rectangle())
        }
        .buttonStyle(QuietPress(radius: 0))
        .accessibilityIdentifier("accounts-\(to.rawValue)")
    }

    /// Usage per window, the models it reaches, cooldowns and saved resets (web accounts.tsx row body).
    @ViewBuilder private func usage(_ a: PlanAccount) -> some View {
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        let wins = AccountWords.rowWindows(a.windows)
        if !wins.isEmpty {
            VStack(alignment: .leading, spacing: 6) {
                ForEach(wins, id: \.name) { w in meter(w, now: now) }
            }
            .frame(maxWidth: 420, alignment: .leading)
        }
        if !a.models.isEmpty {
            Text("Models: " + a.models.map(\.name).joined(separator: ", ")).font(.sans(12)).foregroundStyle(Tone.fg3)
                .lineLimit(3).fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("accounts-models-\(a.id)")
        }
        if let e = a.modelError { Text("Could not read its models: \(e)").font(.sans(12)).foregroundStyle(Tone.warn).fixedSize(horizontal: false, vertical: true) }
        ForEach(a.cooldowns.filter { $0.until > now }, id: \.self) { c in
            Text("Resting\(c.model.map { " on \($0)" } ?? "") until \(AccountWords.when(c.until, now: now)): \(c.reason)").font(.sans(12)).foregroundStyle(Tone.warn)
        }
        if let r = AccountWords.resetLine(a.resets, now: now) {
            HStack(spacing: 10) {
                Text(r.text).font(.sans(12)).foregroundStyle(r.warn ? Tone.warn : Tone.fg3).fixedSize(horizontal: false, vertical: true)
                if r.use {
                    Button(a.resets?.busy == true ? "Using" : a.resets?.pending == true ? "Checking the last reset" : "Use…") { resetFor = a }
                        .buttonStyle(CVButton(look: .outline, height: 28, size: 12.5)).disabled(busy != nil || a.resets?.busy == true)
                }
                if let l = a.resets?.link, a.resets?.how == "link" || a.resets?.error != nil, let u = URL(string: l) {
                    Link("Open \(a.vendor == "anthropic" ? "Claude" : "ChatGPT") usage", destination: u).font(.sans(12.5)).foregroundStyle(Tone.fg2)
                }
            }
            if let auto = a.resets?.auto, a.resets?.how == "api" {
                Toggle(isOn: Binding(get: { auto }, set: { v in Task { await setAutoResets(v) } })) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Use saved ChatGPT resets automatically").font(.sans(13)).foregroundStyle(Tone.fg)
                        Text("Only when every ChatGPT plan is blocked 2 hours or more. You get a notice each time.").font(.sans(12)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
                    }
                }
                .tint(Tone.signal).disabled(busy != nil)
            }
        }
    }

    private func meter(_ w: LimitWindow, now: Int64) -> some View {
        let pct = UsageWords.used(w)
        let lvl = UsageWords.level(pct)
        return VStack(alignment: .leading, spacing: 3) {
            HStack {
                Text(UsageWords.windowLabel(w.name)).font(.sans(12)).foregroundStyle(Tone.fg2)
                Spacer(minLength: 6)
                Text([UsageWords.balance(w) ?? pct.map { "\($0)% used" }, UsageWords.reset(w, now: now)].compactMap { $0 }.joined(separator: " · "))
                    .font(.mono(11.5)).foregroundStyle(Tone.fg3)
            }
            GeometryReader { g in
                ZStack(alignment: .leading) {
                    Capsule().fill(Tone.rule)
                    Capsule().fill(lvl == .fault ? Tone.fault : lvl == .warn ? Tone.warn : Tone.signal).frame(width: g.size.width * CGFloat(min(100, pct ?? 0)) / 100)
                }
            }
            .frame(height: 4)
        }
        .accessibilityElement(children: .combine)
    }

    private func useReset(_ a: PlanAccount) async {
        let credit = a.resets?.credits.first { ($0.expiresAt ?? .max) > Int64(Date().timeIntervalSince1970 * 1000) }?.id
        // a failed reset keeps run's "Failed." line
        guard await run(a.id, nil, { try await hub.client.useAccountReset(a.id, credit: credit) }) else { return }
        let after = status?.accounts.first { $0.id == a.id }?.resets
        line = after?.error ?? "\(a.label): saved reset \(after?.last.map { AccountWords.resetCode($0.code) } ?? "used")."
    }

    private func setAutoResets(_ v: Bool) async {
        do {
            try await hub.client.patchConfig(.object(["models": .object(["cliproxy": .object(["autoResets": .bool(v)])])]))
            await load()
        } catch {
            line = "Failed. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }

    private func check() async {
        busy = "health"
        defer { busy = nil }
        do {
            let r = try await hub.client.checkAccountHealth()
            let bad = r.checked.filter { !$0.ok }.count
            line = r.note ?? (r.checked.isEmpty ? "Every plan looks healthy. Nothing was called." : "\(r.checked.count) checked, \(bad) failing.")
            // the plan rows as well as the counts and alerts
            await load()
        } catch {
            line = "Failed. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }

    private func loadOverview() async {
        if let o = try? await hub.client.accountsOverview() { overview = o }
    }

    private func starter(_ a: PlanAccount, _ patch: JSONObject, _ done: String?) async {
        await run(a.id, done) { try await hub.client.updateAccount(a.id, ["starter": .object(patch)]) }
    }

    /// Short name and window starter under a plan (web settings/shortname.tsx, starter.tsx).
    @ViewBuilder private func extras(_ a: PlanAccount) -> some View {
        // a plan paid with a key (Z.ai) has a 5-hour window too; the starter is for the owner's plans (routes-accounts.ts)
        if !member, let s = a.starter, a.hasWindow {
            let line = AccountWords.starterLine(s, now: Int64(Date().timeIntervalSince1970 * 1000))
            HStack(alignment: .top, spacing: 12) {
                VStack(alignment: .leading, spacing: 3) {
                    Text("Window starter").font(.sans(13, .medium)).foregroundStyle(Tone.fg)
                    Text("Start the next 5-hour window automatically: one tiny request right after each reset.").font(.sans(12)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
                    if s.enabled, !line.0.isEmpty { Text(line.0).font(.sans(12.5)).foregroundStyle(stateColor(line.1)).fixedSize(horizontal: false, vertical: true) }
                    if s.enabled {
                        HStack(spacing: 10) {
                            Text([s.model ?? s.autoModel.map { "\($0.split(separator: "/").last ?? ""), the cheapest" }, "\(s.start) to \(s.end)", s.tz].compactMap { $0 }.joined(separator: " · "))
                                .font(.sans(12)).foregroundStyle(Tone.fg3)
                            Button("Change") { changing = a }.buttonStyle(CVButton(look: .quiet, height: 26))
                        }
                    }
                }
                Spacer(minLength: 8)
                Toggle("Start the next 5-hour window automatically", isOn: Binding(get: { s.enabled }, set: { v in
                    if v, !noted { noting = a } else { Task { await starter(a, ["enabled": .bool(v)], nil) } }
                })).labelsHidden().tint(Tone.signal).disabled(busy != nil)
            }
        }
        if a.kind == "subscription" {
            let saved = a.prefix ?? ""
            let value = names[a.id] ?? saved
            VStack(alignment: .leading, spacing: 6) {
                Text("Short name").font(.sans(13, .medium)).foregroundStyle(Tone.fg)
                Text(a.prefix.map { "Ids also as \($0)/, so Conclave can pick this plan. Empty removes it." } ?? "Lets Conclave pick this plan (Refusal fallback, Window starter).")
                    .font(.sans(12)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
                HStack(spacing: 8) {
                    TextField("neu", text: Binding(get: { value }, set: { names[a.id] = String($0.lowercased().prefix(24)) }))
                        .font(.mono(13)).textInputAutocapitalization(.never).autocorrectionDisabled()
                        .padding(.horizontal, 10).frame(height: 32).panel(Tone.sunk, radius: Radius.r2, border: nameError[a.id] == nil ? Tone.rule2 : Tone.fault)
                        .frame(maxWidth: 200).accessibilityLabel("Short name for \(a.label)")
                        .onSubmit { Task { await saveName(a, value) } }
                    Button("Save") { Task { await saveName(a, value) } }.buttonStyle(CVButton(look: .outline, height: 32))
                        .disabled(value.trimmingCharacters(in: .whitespaces) == saved || busy != nil)
                }
                if let e = nameError[a.id] { Text(e).font(.sans(12)).foregroundStyle(Tone.fault) }
            }
        }
    }

    private func saveName(_ a: PlanAccount, _ value: String) async {
        let name = value.trimmingCharacters(in: .whitespaces).lowercased()
        let taken = (status?.accounts ?? []).filter { $0.id != a.id }.compactMap(\.prefix)
        if let p = AccountWords.prefixProblem(name, taken: taken) { nameError[a.id] = p; return }
        nameError[a.id] = nil
        await run(a.id, name.isEmpty ? "\(a.label) has no short name now." : "\(a.label) has the short name \(name).") { try await hub.client.setAccountPrefix(a.id, name) }
        names[a.id] = nil
    }

    private func row(_ a: PlanAccount, rank: Int, order: [String], vendor: String, match: String? = nil) -> some View {
        let w = AccountWords.state(a.enabled ? a.state : "paused")
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        // the vendor's list shows each window as a meter; a per model order keeps the fullest in words
        let window = match == nil ? nil : a.windows.compactMap { win in UsageWords.used(win).map { (win, $0) } }.max { $0.1 < $1.1 }
        let money = a.kind == "api" && (a.subscription ?? "").isEmpty ? AccountWords.budgetLine(a.budget) : nil
        let sub = [a.plan ?? (a.kind == "api" ? "API key" : nil), money, a.email, a.detail, window.map { "\($0.0.name) \($0.1)% used" + (UsageWords.reset($0.0, now: now).map { ", " + $0 } ?? "") }]
            .compactMap { $0 }.joined(separator: ". ")
        // the starter and short name sit under the whole row: beside the reorder buttons an iPhone
        // left them a column a word wide
        return VStack(alignment: .leading, spacing: 8) {
            head(a, rank: rank, order: order, vendor: vendor, match: match, w: w, sub: sub)
            // a per model order repeats the plan: its usage, starter and short name stay in the vendor's list
            if match == nil {
                VStack(alignment: .leading, spacing: 8) { usage(a) }.padding(.leading, 26)
                extras(a).padding(.leading, 26)
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
    }

    private func head(_ a: PlanAccount, rank: Int, order: [String], vendor: String, match: String?, w: (String, Providers.Tone), sub: String) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Text("\(rank)").font(.mono(12.5)).foregroundStyle(Tone.fg3).frame(width: 16, alignment: .trailing).padding(.top, 2)
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 8) {
                    Text(a.label).font(.sans(14, .medium)).foregroundStyle(Tone.fg).lineLimit(2).layoutPriority(1)
                    Text(w.0).font(.sans(12.5)).foregroundStyle(stateColor(w.1)).fixedSize()
                }
                if !sub.isEmpty { Text(sub).font(.sans(12)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true) }
            }
            Spacer(minLength: 8)
            if busy == a.id { ProgressView().controlSize(.small) }
            Button { Task { await move(a, -1, order, vendor, match) } } label: { Image(systemName: "chevron.up").frame(width: 32, height: 32) }
                .buttonStyle(QuietPress()).disabled(rank == 1 || busy != nil).opacity(rank == 1 ? 0.3 : 1).accessibilityLabel("Move \(a.label) up")
            Button { Task { await move(a, 1, order, vendor, match) } } label: { Image(systemName: "chevron.down").frame(width: 32, height: 32) }
                .buttonStyle(QuietPress()).disabled(rank == order.count || busy != nil).opacity(rank == order.count ? 0.3 : 1).accessibilityLabel("Move \(a.label) down")
            Menu {
                Button(a.enabled ? "Pause" : "Resume", systemImage: a.enabled ? "pause" : "play") {
                    Task { await run(a.id, a.enabled ? "\(a.label) is paused." : "\(a.label) is back in the order.") { try await hub.client.updateAccount(a.id, ["enabled": .bool(!a.enabled)]) } }
                }
                Button("Try now", systemImage: "arrow.clockwise") { Task { await run(a.id, "\(a.label): the next call tries it.") { try await hub.client.tryAccountNow(a.id) } } }
                // the hub refuses a member's refusal switch: their own fallback is Settings > Refusal fallback
                if !member {
                    Button(a.refusal ? "Stop using when a model refuses" : "Use when a model refuses", systemImage: "arrow.uturn.right") {
                        Task { await run(a.id, nil) { try await hub.client.updateAccount(a.id, ["refusal": .bool(!a.refusal)]) } }
                    }
                }
                if a.kind == "api", (a.subscription ?? "").isEmpty {
                    Button(a.budget == nil ? "Set a budget" : "Change budget", systemImage: "dollarsign.circle") { budgetFor = a }
                }
                Button("Rename", systemImage: "pencil") { renameText = a.label; renameFor = a }
                if a.gone { Button("Remove", systemImage: "trash", role: .destructive) { Task { await run(a.id, "\(a.label) removed.") { try await hub.client.removeAccount(a.id) } } } }
            } label: { Image(systemName: "ellipsis").frame(width: 32, height: 32) }
                .accessibilityLabel("\(a.label) actions")
        }
    }

    private func load() async {
        do {
            let o = try await hub.client.accountsOverview()
            overview = o
            status = o.accounts
            error = nil
        } catch {
            if error is CancellationError { return }
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }

    private func move(_ a: PlanAccount, _ by: Int, _ order: [String], _ vendor: String, _ match: String?) async {
        let o = AccountWords.moved(order, a.id, by: by)
        guard o != order else { return }
        await run(a.id, nil) { try await hub.client.setAccountOrder(vendor: vendor, match: match, order: o) }
    }

    @discardableResult private func run(_ id: String, _ done: String?, _ op: () async throws -> AccountsStatus) async -> Bool {
        busy = id
        defer { busy = nil }
        do {
            status = try await op()
            line = done
            // the summary and alerts follow the plans; a short name or order changes the picker's routes
            await loadOverview()
            await hub.loadModels(force: true)
            return true
        } catch {
            line = "Failed. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
            return false
        }
    }

    private func stateColor(_ t: Providers.Tone) -> Color {
        switch t {
        case .ok: Tone.ok
        case .live: Tone.signal
        case .dim: Tone.fg3
        case .warn: Tone.warn
        case .fault: Tone.fault
        }
    }
}

/// Change a window starter (web settings/starter.tsx StarterDialog): model, hours on the half hour, time zone.
private struct StarterSheet: View {
    let account: PlanAccount
    let save: (JSONObject) async -> Void
    @State private var model = ""
    @State private var start = "00:00"
    @State private var end = "23:30"
    @State private var tz = ""
    @State private var error: String?
    @State private var saving = false
    @Environment(\.dismiss) private var dismiss

    private var s: AccountStarter { account.starter ?? AccountStarter() }
    /// Every half hour, plus the saved hours when they are off the half hour.
    private var times: [String] {
        let all = (0..<48).map { String(format: "%02d:%02d", $0 / 2, ($0 % 2) * 30) }
        return Array(Set(all + [s.start, s.end])).sorted()
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                HStack {
                    Text("Window starter for \(account.label)").font(.sans(18, .semibold)).foregroundStyle(Tone.fg)
                    Spacer()
                    Button("Cancel") { dismiss() }.buttonStyle(CVButton(look: .quiet))
                }
                Text("Right after the 5-hour window resets, it asks for OK, with no tools and at most 4 tokens, so the next window starts at once.")
                    .font(.sans(13)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
                CardSection(title: "Starter") {
                    CardRow(label: "Model", detail: "The cheapest one the plan offers is enough.") {
                        Picker("Model", selection: $model) {
                            Text(s.autoModel.map { "Cheapest: \($0.split(separator: "/").last ?? "")" } ?? "Cheapest").tag("")
                            ForEach(account.models) { m in Text(m.name).tag(m.id) }
                        }.tint(Tone.fg)
                    }
                    CardRow(label: "From") { Picker("From", selection: $start) { ForEach(times, id: \.self) { Text($0).tag($0) } }.tint(Tone.fg) }
                    CardRow(label: "Until", detail: "A reset later than this waits for the start the next day.") {
                        Picker("Until", selection: $end) { ForEach(times, id: \.self) { Text($0).tag($0) } }.tint(Tone.fg)
                    }
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Time zone").font(.sans(14)).foregroundStyle(Tone.fg)
                        TextField(s.zone, text: $tz).font(.mono(13)).textInputAutocapitalization(.never).autocorrectionDisabled()
                            .padding(.horizontal, 10).frame(height: 34).panel(Tone.sunk, radius: Radius.r2, border: Tone.rule2)
                        Text("A name like Europe/Berlin. Empty uses yours: \(s.zone).").font(.sans(12)).foregroundStyle(Tone.fg3)
                    }
                    .padding(.horizontal, 14).padding(.vertical, 10)
                }
                if let error { Text(error).font(.sans(13)).foregroundStyle(Tone.fault) }
                Button(saving ? "Saving…" : "Save") {
                    guard start != end else { error = "The hours need a start and an end that differ."; return }
                    Task {
                        saving = true
                        await save(["model": .string(model), "start": .string(start), "end": .string(end), "tz": .string(tz.trimmingCharacters(in: .whitespaces))])
                        saving = false
                        dismiss()
                    }
                }
                .buttonStyle(CVButton(look: .solid, height: 40, full: true)).disabled(saving)
            }
            .padding(24).frame(maxWidth: 560).frame(maxWidth: .infinity)
        }
        .background(Tone.bg.ignoresSafeArea())
        .onAppear { model = s.model ?? ""; start = s.start; end = s.end; tz = s.tz ?? "" }
    }
}

/// An API key's budget (web accounts.tsx BudgetDialog): amount, period, reset day and hour, zone,
/// warning percent and hard stop. Remove budget sends null.
private struct BudgetSheet: View {
    let account: PlanAccount
    let save: (JSONValue) async -> Void
    @State private var usd = ""
    @State private var period = "month"
    @State private var day = 1
    @State private var hour = 0
    @State private var tz = ""
    @State private var warn = "80"
    @State private var stop = true
    @State private var error: String?
    @State private var saving = false
    @Environment(\.dismiss) private var dismiss
    private static let weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                HStack {
                    Text("Budget for \(account.label)").font(.sans(18, .semibold)).foregroundStyle(Tone.fg)
                    Spacer()
                    Button("Cancel") { dismiss() }.buttonStyle(CVButton(look: .quiet))
                }
                Text("Spend comes from Conclave's own cost records for this key. You hear once at the warning, and once when it is spent.")
                    .font(.sans(13)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
                form
                if let error { Text(error).font(.sans(13)).foregroundStyle(Tone.fault) }
                HStack(spacing: 10) {
                    if account.budget != nil {
                        Button("Remove budget") { Task { await finish(.null) } }.buttonStyle(CVButton(look: .quietFault, height: 40)).disabled(saving)
                    }
                    Spacer()
                    Button(saving ? "Saving…" : "Save") { submit() }.buttonStyle(CVButton(look: .solid, height: 40)).disabled(saving)
                }
            }
            .padding(24).frame(maxWidth: 560).frame(maxWidth: .infinity)
        }
        .background(Tone.bg.ignoresSafeArea())
        .onAppear(perform: fill)
    }

    private var form: some View {
        CardSection(title: "Budget") {
            CardRow(label: "Amount in US dollars") {
                TextField("100", text: $usd).font(.mono(13)).keyboardType(.decimalPad).multilineTextAlignment(.trailing)
                    .frame(maxWidth: 120).accessibilityIdentifier("budget-usd")
            }
            CardRow(label: "Resets every") {
                Picker("Resets every", selection: $period) { Text("Month").tag("month"); Text("Week").tag("week"); Text("Day").tag("day") }.tint(Tone.fg)
            }
            if period == "month" {
                CardRow(label: "On day", detail: "Past a short month's end it resets on its last day.") {
                    Picker("On day", selection: $day) { ForEach(1...31, id: \.self) { Text("\($0)").tag($0) } }.tint(Tone.fg)
                }
            } else if period == "week" {
                CardRow(label: "On") {
                    Picker("On", selection: $day) { ForEach(0..<7, id: \.self) { Text(Self.weekdays[$0]).tag($0) } }.tint(Tone.fg)
                }
            }
            CardRow(label: "At") {
                Picker("At", selection: $hour) { ForEach(0..<24, id: \.self) { Text(String(format: "%02d:00", $0)).tag($0) } }.tint(Tone.fg)
            }
            CardRow(label: "Time zone", detail: "A name like \(TimeZone.current.identifier). Empty uses the hub's.") {
                TextField(TimeZone.current.identifier, text: $tz).font(.mono(13)).textInputAutocapitalization(.never).autocorrectionDisabled()
                    .multilineTextAlignment(.trailing).frame(maxWidth: 180)
            }
            CardRow(label: "Tell me at", detail: "Percent of the budget.") {
                TextField("80", text: $warn).font(.mono(13)).keyboardType(.numberPad).multilineTextAlignment(.trailing).frame(maxWidth: 60)
            }
            CardRow(label: "Stop calls on this key when it is spent", detail: "Off: you are told, and calls go on.") {
                Toggle("Stop calls when spent", isOn: $stop).labelsHidden().tint(Tone.signal)
            }
        }
    }

    private func fill() {
        guard let b = account.budget else { return }
        usd = b.usd == b.usd.rounded() ? String(Int(b.usd)) : String(b.usd)
        period = b.period ?? "month"
        day = b.resetDay ?? 1
        hour = b.resetHour ?? 0
        tz = b.tz ?? ""
        warn = String(b.warnAt ?? 80)
        stop = b.hardStop ?? true
    }

    private func submit() {
        guard let amount = Double(usd.replacingOccurrences(of: ",", with: ".")), amount > 0 else { error = "Type an amount above 0."; return }
        guard let w = Int(warn), (1...100).contains(w) else { error = "Tell me at takes a percent from 1 to 100."; return }
        var b: JSONObject = ["usd": .number(amount), "period": .string(period), "resetHour": .number(Double(hour)), "warnAt": .number(Double(w)), "hardStop": .bool(stop)]
        if period != "day" { b["resetDay"] = .number(Double(day)) }
        let zone = tz.trimmingCharacters(in: .whitespaces)
        if !zone.isEmpty { b["tz"] = .string(zone) }
        Task { await finish(.object(b)) }
    }

    private func finish(_ v: JSONValue) async {
        saving = true
        await save(v)
        saving = false
        dismiss()
    }
}
