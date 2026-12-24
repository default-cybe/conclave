import ConclaveKit
import SwiftUI

/// The hub-wide rows the web has under Settings > Defaults, Notifications and Workflows (v0.4.112,
/// PR #395): models, tiers, plan fallback, limits, steps, prompt cache, stuck minutes and file
/// conflicts. Owner only; each change is a PATCH /api/config, then the config is read again so the
/// row shows what the hub kept (it range-checks every value).
struct HubSettingsSections: View {
    let hub: HubModel
    @State private var config: JSONValue?
    @State private var error: String?
    @State private var update: JSONValue?
    @State private var password: PasswordStatus?
    @State private var editingPassword = false
    @State private var newPassword = ""
    @State private var againPassword = ""
    @State private var line: String?
    /// Plans and keys, for the refusal order's account menus.
    @State private var accounts: AccountsStatus?

    var body: some View {
        Group {
            if let config {
                sections(config)
            } else if let error {
                ErrorBox(message: error) { Task { await load() } }
            } else {
                LoadingLine()
            }
        }
        .task { await load() }
    }

    @ViewBuilder private func sections(_ c: JSONValue) -> some View {
        if let error { Text(error).font(.sans(12.5)).foregroundStyle(Tone.fault) }
        // the hub itself: a new release to install and the password that backs up pairing codes
        CardSection(title: "Hub", note: line) {
            if let v = HubUpdateWords.available(update) {
                CardRow(label: "Hub update available", detail: "Conclave \(v). Update now; the hub restarts on its own.") {
                    Button("Update now") { Task { await apply(v) } }.buttonStyle(CVButton(look: .solid, height: 32))
                }
            }
            // web settings/identity.tsx: a phone that logs in with the password shows it once; the two should match
            CardRow(label: "Fingerprint", detail: "A phone that logs in with the password shows it once. Check that the two match.") {
                Text(hub.info?.fingerprint.map(PairingWords.grouped) ?? "None yet. Update the hub to give it a key.")
                    .font(hub.info?.fingerprint == nil ? .sans(13) : .mono(13)).foregroundStyle(Tone.fg2).textSelection(.enabled)
            }
            CardRow(label: "Hub password", detail: password?.set == true ? "Set. Sign in with it when a code is out of reach." : "Not set") {
                Button(password?.set == true ? "Change" : "Set") { newPassword = ""; editingPassword = true }.buttonStyle(CVButton(look: .outline, height: 32))
            }
        }
        .alert("Hub password", isPresented: $editingPassword) {
            SecureField("12 characters or more", text: $newPassword)
            SecureField("The same again", text: $againPassword)
            Button("Save") { Task { await setPassword() } }.disabled(newPassword.count < 12 || newPassword != againPassword)
            if password?.set == true { Button("Turn off", role: .destructive) { Task { await clearPassword() } } }
            Button("Cancel", role: .cancel) {}
        } message: { Text("A backup to pairing codes. 12 characters or more, typed twice.") }
        CardSection(title: "New sessions") {
            model(c, "Small model", "smallModel", help: "Titles, summaries and memory notes. Pick something fast and cheap.", empty: "Not set")
            model(c, "Model that reads images", "models.vision", help: "Turns pictures and PDFs into text for a model that cannot see them, such as GLM. Empty: the first of the small and default models that can see.", empty: "Automatic", clears: true)
            model(c, "Second opinions", "modes.reviewer", help: "The model that reviews an answer when you ask for one.", empty: "Not set")
        }
        CardSection(title: "Model tiers", note: "Workflow steps, subagents and agents ask for a tier instead of a model. Empty: the hub picks as shown.") {
            model(c, "Fast", "models.tiers.fast", help: "Quick lookups and small jobs. Empty: the small model.", empty: "Small model", clears: true)
            model(c, "Smart", "models.tiers.smart", help: "Most subagent work. Empty: the session's own model.", empty: "Session's model", clears: true)
            model(c, "Deep", "models.tiers.deep", help: "Hard reasoning and reviews. Empty: the strongest model you have set up.", empty: "Picked by the hub", clears: true)
        }
        CardSection(title: "Hidden models") {
            TextRow(label: "Hidden models", help: "One model or pattern per line, * matches anything (cliproxy/glm-*). Pickers leave them out and no tier, fallback, agent or workflow uses them.",
                    placeholder: "cliproxy/glm-*", mono: true, saved: (ConfigPath.value(c, "models.hidden")?.arrayStrings ?? []).joined(separator: "\n")) { text in
                await set("models.hidden", .array(HiddenModels.list(text).map(JSONValue.string)))
                await hub.loadModels(force: true)
            }
        }
        CardSection(title: "Per conversation") {
            toggle(c, "Same model for all work", "models.sameModel", def: false, help: "New chats and sessions start with Delegate, Task and workflow agents on the conversation's model. Each one can still turn it off in the model picker.")
        }
        CardSection(title: "When a plan runs out") {
            toggle(c, "Resume after the reset", "limits.autoResume", def: true, help: "A session that hit a limit continues on its own when the window resets.")
            toggle(c, "Wait if the reset is under 5 minutes", "limits.waitShortResets", def: true, help: "A long chat waits for a reset that close instead of switching, since the new model would read the whole chat again with no cache.")
            NumberRow(label: "Offer a handover over", unit: "tokens", help: "A model switch in a chat this long shows its price first and offers a short handover next to the full history. 0 never offers it.",
                      saved: ConfigPath.value(c, "context.switchBriefAt")?.number ?? 50_000) { await set("context.switchBriefAt", .number($0)) }
            TextRow(label: "Resume message", help: "What the session is told when it continues.", placeholder: "", mono: false,
                    saved: ConfigPath.value(c, "limits.resumePrompt")?.string ?? "") { text in
                let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
                // an empty message is not one the hub can send
                guard !t.isEmpty else { return }
                await set("limits.resumePrompt", .string(t))
            }
        }
        CardSection(title: "Spend and time limits", note: "Each chat, routine run or subagent stops when it, and everything it starts, reaches one of these. Empty or 0: no limit. A routine's own limits in its editor win.") {
            ForEach([("session", "Each chat or session"), ("routine", "Each routine run"), ("subagent", "Each subagent")], id: \.0) { kind, label in
                VStack(alignment: .leading, spacing: 8) {
                    Text(label).font(.sans(14)).foregroundStyle(Tone.fg)
                    HStack(spacing: 8) {
                        ForEach([("tokens", "Output tokens", false), ("costUsd", "Cost, USD", true), ("minutes", "Working time, min", false)], id: \.0) { field, short, fraction in
                            let path = "limits.\(kind).\(field)"
                            NumberBox(label: "\(label), \(short)", short: short, fraction: fraction, saved: ConfigPath.value(c, path)?.number ?? 0) { await set(path, .number($0)) }
                        }
                    }
                }
                .padding(.horizontal, 14).padding(.vertical, 10)
            }
        }
        CardSection(title: "Model calls per turn", note: "A turn that reaches its number wraps up with a final reply and no more tools. An agent's own maxSteps wins over both.") {
            NumberRow(label: "In a chat or session", unit: "calls", help: "Model calls in one of your turns. 1 to 2000.", saved: ConfigPath.value(c, "limits.maxSteps")?.number ?? 250) { await set("limits.maxSteps", .number($0)) }
            NumberRow(label: "In a subagent", unit: "calls", help: "Model calls in one subagent's turn. 1 to 2000.", saved: ConfigPath.value(c, "limits.subagentMaxSteps")?.number ?? 100) { await set("limits.subagentMaxSteps", .number($0)) }
        }
        // web settings/workflows.tsx SpeedGroup and BusyGroup: workflows.adaptive and models.overflow.mode
        let adaptive = ConfigPath.value(c, "workflows.adaptive")?.bool ?? true
        CardSection(title: "Speed", note: "Each plan pool or key learns how many requests it takes at once: up while it answers, down on a rate limit. Chats always go first.") {
            toggle(c, "Adaptive limits", "workflows.adaptive", def: true, help: adaptive ? "Limits learned per route, with the hub load guard and overflow." : "Fixed limits: your caps below, else 8 per run, 6 per provider, 16 on the hub.")
        }
        CardSection(title: "When a model is busy", note: "Never applies to a model you named or to Same model for all work.") {
            CardRow(label: "Run tier agents on another family when one is full or out", detail: adaptive ? "An agent asked for fast, smart or deep starts on the same tier elsewhere, never a lower one, and goes back after the reset." : "Off while adaptive limits are off.") {
                Toggle("Other families when busy", isOn: Binding(get: { adaptive && ConfigPath.value(c, "models.overflow.mode")?.string != "off" },
                                                                 set: { v in Task { await set("models.overflow.mode", .string(v ? "tier" : "off")) } }))
                    .labelsHidden().tint(Tone.signal).disabled(!adaptive)
            }
            // web BusyGroup: whether overflow may spend API credit, and how long a busy route is waited for
            if adaptive && ConfigPath.value(c, "models.overflow.mode")?.string != "off" {
                toggle(c, "Also use pay-per-token keys", "models.overflow.metered", def: false, help: "Off: only plans take overflow. On: an API key may too, within its spend limits.")
                NumberRow(label: "Wait before switching", unit: "s", help: "A home route with a shorter expected wait keeps the agent. 0 switches at once.",
                          saved: ConfigPath.value(c, "models.overflow.waitSec")?.number ?? 15) { await set("models.overflow.waitSec", .number($0)) }
            }
        }
        // web settings/workflows.tsx: the caps on workflow agents (WORKFLOW_LIMITS defaults and maxima)
        CardSection(title: "Workflow agents at once", note: "Only workflow agents count here. Extra calls wait in a queue and still finish. A higher number can hit a plan's rate limits sooner.") {
            ForEach(WorkflowCaps.rows, id: \.key) { r in
                NumberRow(label: r.label, unit: r.unit, help: "\(r.help) 1 to \(r.max.formatted()).", saved: ConfigPath.value(c, "workflows.\(r.key)")?.number ?? Double(r.def)) { v in
                    // 0 or past the max is not a cap the hub takes: the box keeps the saved one
                    guard v >= 1, v <= Double(r.max) else { return }
                    await set("workflows.\(r.key)", .number(v))
                }
            }
        }
        // web settings/github.tsx, logs.tsx and browser.tsx; ranges from core schema.ts CONFIG_NUMBERS
        CardSection(title: "GitHub") {
            TextRow(label: "Clone into", help: "The folder on each device where repositories are cloned, as <folder>/<owner>/<repo>. Empty: ~/repos.", placeholder: "~/repos", mono: true,
                    saved: ConfigPath.value(c, "github.reposRoot")?.string ?? "") { await set("github.reposRoot", .string($0.trimmingCharacters(in: .whitespaces))) }
            NumberRow(label: "Check pull requests every", unit: "seconds", help: "How often the hub reads open pull requests and their checks. 0 checks only when you ask. Up to 86,400.",
                      saved: ConfigPath.value(c, "github.pollSeconds")?.number ?? 120) { v in
                guard v <= 86_400 else { return }
                await set("github.pollSeconds", .number(v))
            }
        }
        CardSection(title: "Logs") {
            NumberRow(label: "Keep for", unit: "days", help: "Daily files older than this are deleted. 1 to 3650.", saved: ConfigPath.value(c, "logs.keepDays")?.number ?? 28) { v in
                guard v >= 1, v <= 3650 else { return }
                await set("logs.keepDays", .number(v))
            }
            NumberRow(label: "Keep at most", unit: "MB", help: "All files together stay under this. The oldest days go first. 10 to 100,000.", saved: ConfigPath.value(c, "logs.maxMB")?.number ?? 500) { v in
                guard v >= 10, v <= 100_000 else { return }
                await set("logs.maxMB", .number(v))
            }
        }
        CardSection(title: "Browser") {
            TextRow(label: "Browser program", help: "A Chromium-based browser on the hub. Empty: the bundled Chromium, else a Chrome it finds.", placeholder: "Bundled Chromium or system Chrome", mono: true,
                    saved: ConfigPath.value(c, "browser.executablePath")?.string ?? "") { await set("browser.executablePath", .string($0.trimmingCharacters(in: .whitespaces))) }
            TextRow(label: "Profile folder", help: "Where profiles keep cookies and logins between runs. Empty: inside the hub's folder.", placeholder: "Inside the hub's folder", mono: true,
                    saved: ConfigPath.value(c, "browser.profileDir")?.string ?? "") { await set("browser.profileDir", .string($0.trimmingCharacters(in: .whitespaces))) }
        }
        CardSection(title: "Prompt cache") {
            CardRow(label: "Keep the cache for", detail: "Claude models only. A 5 minute write costs 1.25x and a 1 hour write 2x; a read costs a tenth. Auto: 1 hour while you chat, 5 minutes for subagents, routines and loops.", below: true) {
                // below + fixedSize: beside the long help on iPhone it was squeezed to "A... 5... 1 hour"
                Segmented(options: [("auto", "Auto"), ("5m", "5 min"), ("1h", "1 hour")], selection: Binding(get: { ConfigPath.value(c, "cache.ttl")?.string ?? "auto" }, set: { v in Task { await set("cache.ttl", .string(v)) } }))
                    .fixedSize()
            }
        }
        CardSection(title: "Sessions that need you") {
            NumberRow(label: "Stuck after", unit: "minutes", help: "Minutes with no streamed text or tool call before a running turn counts as stuck. Slow or local models may want more. 0 turns the check off.",
                      saved: ConfigPath.value(c, "limits.stuck.minutes")?.number ?? 5) { await set("limits.stuck.minutes", .number($0)) }
            CardRow(label: "A file another chat just edited", detail: "When a chat writes a file another live chat wrote in the last 10 minutes. Warn: the write goes ahead and the Inbox shows both chats. Ask: that write waits for you.") {
                Segmented(options: [("warn", "Warn"), ("ask", "Ask")], selection: Binding(get: { ConfigPath.value(c, "permissions.onFileConflict")?.string ?? "warn" }, set: { v in Task { await set("permissions.onFileConflict", .string(v)) } }))
            }
        }
        // web settings/permissions.tsx: the default mode, the rules (deny wins over ask, ask over allow) and extra folders
        CardSection(title: "Permissions", note: PermissionWords.help(ConfigPath.value(c, "permissions.mode")?.string ?? "default") + " Each session can change it.") {
            CardRow(label: "When a session wants to act") {
                Segmented(options: PermissionWords.modes.map { ($0.0, $0.1) }, selection: Binding(get: { ConfigPath.value(c, "permissions.mode")?.string ?? "default" }, set: { v in Task { await set("permissions.mode", .string(v)) } }))
            }
        }
        RuleList(title: "Rules", note: "Claude Code syntax, such as Bash(git push:*) or mcp__github. Deny wins over ask, ask over allow.", config: c, kinds: ["deny", "ask", "allow"], placeholder: "Bash(git push:*)", valid: PermissionWords.ruleOK) { path, list in await set(path, .array(list.map(JSONValue.string))) }
        RuleList(title: "Extra folders", note: "Folders sessions may use on top of each device's roots. Paths are on the device that runs the session.", config: c, kinds: ["additionalDirectories"], placeholder: "~/notes", valid: { !$0.isEmpty }) { path, list in await set(path, .array(list.map(JSONValue.string))) }
        // web settings/security.tsx: a model and a fallback per sec-* role over the role's own
        let roles = SecurityRoles.ordered(hub.agents)
        CardSection(title: "Security roles", note: "First match wins: a model you name, then Same model for all work, then this table, then the role's own model, then the chat's model when none of those can run.") {
            if roles.isEmpty { CardRow("Roles", "No sec-* roles are installed") }
            ForEach(roles) { a in role(c, a) }
        }
        // web settings/refusal.tsx: the switches, then the order of models to try (models.refusalFallback.entries)
        CardSection(title: "When a model refuses", note: RefusalWords.markedLine(accounts)) {
            toggle(c, "Try the next model on its own", "models.refusalFallback.enabled", def: false, help: "Off: a refused reply shows Try the next model instead.")
            toggle(c, "Stay on the model that answered", "models.refusalFallback.stay", def: false, help: "Off: the next message goes to the chat's own model again.")
        }
        refusalOrder(c)
        // which notices the hub sends (notifications.on; web NOTIFY_EVENTS, every one on by default)
        CardSection(title: "Notify me about", note: "These apply to every device. Approvals and questions also wait in the Inbox.") {
            ForEach(NotifyWords.events, id: \.key) { e in
                CardRow(label: e.label, detail: e.help) {
                    Toggle(e.label, isOn: Binding(get: { ConfigPath.value(c, "notifications.on.\(e.key)")?.bool ?? true }, set: { v in Task { await set("notifications.on.\(e.key)", .bool(v)) } }))
                        .labelsHidden().tint(Tone.signal)
                }
            }
        }
        CardSection(title: "While you are here") {
            CardRow(label: "Hold notifications", detail: "While you are using Conclave on any device, only approvals, questions and failures go out. A window left alone for longer than this stops counting.", below: true) {
                let held = ConfigPath.value(c, "notifications.idleSeconds")?.number.map { String(Int($0)) } ?? "60"
                Segmented(options: NotifyWords.holds, selection: Binding(get: { held }, set: { v in Task { await set("notifications.idleSeconds", .number(Double(v) ?? 60)) } }))
            }
        }
        NotifyDevicesSection(hub: hub)
        CardSection(title: "Memory") {
            toggle(c, "Use memory", "memory.enabled", def: true, help: "Off means sessions neither read nor write notes.")
            toggle(c, "Give relevant notes", "memory.autoInject", def: true, help: "Before each turn, the notes that match the message ride along.")
            toggle(c, "Save what sessions learn", "memory.autoExtract", def: true, help: "When a session ends, the small model writes down facts worth keeping.")
            DigestRow(hub: hub, memOn: ConfigPath.value(c, "memory.enabled")?.bool ?? true)
        }
    }

    private func toggle(_ c: JSONValue, _ label: String, _ path: String, def: Bool, help: String) -> some View {
        CardRow(label: label, detail: help) {
            Toggle(label, isOn: Binding(get: { ConfigPath.value(c, path)?.bool ?? def }, set: { v in Task { await set(path, .bool(v)) } }))
                .labelsHidden().tint(Tone.signal)
        }
    }

    /// The refusal order: each step a model and, optionally, the plan or key that runs it; up, down, remove, Add a model.
    private func refusalOrder(_ c: JSONValue) -> some View {
        let entries = ConfigPath.value(c, "models.refusalFallback.entries")?.array ?? []
        let write: ([JSONValue]) -> Void = { list in _ = Task { await set("models.refusalFallback.entries", .array(list)) } }
        return CardSection(title: "Order", note: "First tried first, after the marked plans and keys. Pick an account to keep a step on that plan or key.") {
            if entries.isEmpty {
                Text("No models yet. Add the ones to try when a model refuses, in order.").font(.sans(13)).foregroundStyle(Tone.fg3).padding(14)
            }
            ForEach(Array(entries.enumerated()), id: \.offset) { i, e in
                let ref = e["model"]?.string ?? ""
                let account = e["account"]?.string
                let vendor = RefusalWords.vendor(ref)
                let mine = (accounts?.accounts ?? []).filter { $0.vendor == vendor }
                let entry: (String, String?) -> JSONValue = { m, a in
                    var o: JSONObject = ["model": .string(m)]
                    if let a { o["account"] = .string(a) }
                    return .object(o)
                }
                let moved = { (by: Int) -> [JSONValue] in var l = entries; l.swapAt(i, i + by); return l }
                HStack(spacing: 8) {
                    Text("\(i + 1)").font(.mono(12.5)).foregroundStyle(Tone.fg3).frame(width: 16, alignment: .trailing)
                    ViewThatFits(in: .horizontal) {
                        HStack(spacing: 8) { stepMenus(i, ref, account, mine, entries, entry, write, vendor) }
                        VStack(alignment: .leading, spacing: 6) { stepMenus(i, ref, account, mine, entries, entry, write, vendor) }
                    }
                    Spacer(minLength: 4)
                    Button { write(moved(-1)) } label: { Image(systemName: "chevron.up").frame(width: 32, height: 32) }
                        .buttonStyle(QuietPress()).disabled(i == 0).opacity(i == 0 ? 0.3 : 1).accessibilityLabel("Move up")
                    Button { write(moved(1)) } label: { Image(systemName: "chevron.down").frame(width: 32, height: 32) }
                        .buttonStyle(QuietPress()).disabled(i == entries.count - 1).opacity(i == entries.count - 1 ? 0.3 : 1).accessibilityLabel("Move down")
                    Button { write(entries.enumerated().filter { $0.offset != i }.map(\.element)) } label: { Image(systemName: "xmark").frame(width: 32, height: 32) }
                        .buttonStyle(QuietPress()).accessibilityLabel("Remove")
                }
                .padding(.horizontal, 14).padding(.vertical, 8)
            }
            HStack {
                modelMenu(nil, empty: "Add a model", label: "Add a model") { m in if let m { write(entries + [.object(["model": .string(m)])]) } }
                Spacer()
            }
            .padding(.horizontal, 14).padding(.vertical, 10)
        }
    }

    /// A step's model and account menus.
    @ViewBuilder private func stepMenus(_ i: Int, _ ref: String, _ account: String?, _ mine: [PlanAccount], _ entries: [JSONValue],
                                        _ entry: @escaping (String, String?) -> JSONValue, _ write: @escaping ([JSONValue]) -> Void, _ vendor: String?) -> some View {
        let replace: (JSONValue) -> Void = { v in var l = entries; l[i] = v; write(l) }
        let route: String = RefusalWords.route(ref, accounts?.accounts ?? []).0
        let picked: String = account.map { id in mine.first { $0.id == id }?.label ?? "\(id) (not found)" } ?? route
        modelMenu(ref, empty: "Pick a model", label: "Step \(i + 1) model") { m in
            // the account stays only when the new model is the same vendor's
            if let m { replace(entry(m, RefusalWords.vendor(m) == vendor ? account : nil)) }
        }
        Menu {
            Button(route) { replace(entry(ref, nil)) }
            ForEach(mine) { a in
                Button(Self.accountWords(a)) { replace(entry(ref, a.id)) }
            }
        } label: {
            HStack(spacing: 6) {
                Text(picked)
                    .font(.sans(13, .medium)).foregroundStyle(account == nil ? Tone.fg3 : Tone.fg).lineLimit(1)
                Image(systemName: "chevron.up.chevron.down").font(.system(size: 10, weight: .semibold)).foregroundStyle(Tone.fg3)
            }
            .padding(.horizontal, 10).frame(height: 28)
            .panel(.clear, radius: Radius.r2, border: Tone.rule2)
        }
        .accessibilityLabel("Step \(i + 1) account")
    }

    /// "personal · Claude Max 20x · ids as kai/": an account in the step's menu.
    private static func accountWords(_ a: PlanAccount) -> String {
        var kind = "API key"
        if a.kind != "api" { kind = a.plan.map { p in "\(a.vendorName) \(p)" } ?? "Plan" }
        let ids: String = a.prefix.map { " · ids as \($0)/" } ?? ""
        return "\(a.label) · \(kind)\(ids)"
    }

    /// One sec-* role: its model and fallback, or Use its own (security.roles.<name> = null).
    private func role(_ c: JSONValue, _ a: AgentDef) -> some View {
        let path = "security.roles.\(a.name)"
        let row = ConfigPath.value(c, path)
        let picked = row?["model"]?.string
        let fallback = row?["fallback"]?.arrayStrings ?? []
        let own = (a.resolved ?? [a.model].compactMap { $0 } + (a.fallback ?? [])).map(ModelRefs.displayName).joined(separator: ", then ")
        let write = { (model: String?, fb: [String]) in
            Task { await set(path, .object(["model": model.map(JSONValue.string) ?? .null, "fallback": .array(fb.map(JSONValue.string))])) }
        }
        return VStack(alignment: .leading, spacing: 8) {
            Text(a.name.replacingOccurrences(of: "sec-", with: "")).font(.sans(14)).foregroundStyle(Tone.fg)
            if !own.isEmpty { Text("Its own: " + own).font(.sans(12)).foregroundStyle(Tone.fg3) }
            HStack(spacing: 8) {
                modelMenu(picked, empty: "Its own", label: "\(a.name) model") { write($0, fallback) }
                modelMenu(fallback.first, empty: "No fallback", label: "\(a.name) fallback") { m in write(picked, m.map { [$0] } ?? []) }
                if let row, row != .null {
                    Button("Use its own") { Task { await set(path, .null) } }.buttonStyle(CVButton(look: .quiet, height: 28))
                }
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// A model menu that hands back the pick (nil: the empty choice).
    private func modelMenu(_ current: String?, empty: String, label: String, pick: @escaping (String?) -> Void) -> some View {
        ConfigModelMenu(hub: hub, current: current, empty: empty, label: label, pick: pick)
    }

    private func model(_ c: JSONValue, _ label: String, _ path: String, help: String, empty: String, clears: Bool = false) -> some View {
        let current = ConfigPath.value(c, path)?.string.flatMap { $0.isEmpty ? nil : $0 }
        return CardRow(label: label, detail: help) {
            Menu {
                if clears, current != nil { Button("Clear") { Task { await set(path, .null) } } }
                ForEach(hub.models.filter { $0.enabled && $0.configured }, id: \.provider) { g in
                    Section(g.name.isEmpty ? g.provider : g.name) {
                        ForEach(g.models) { m in
                            Button { Task { await set(path, .string(m.ref)) } } label: {
                                if m.ref == current { Label(m.name, systemImage: "checkmark") } else { Text(m.name) }
                            }
                        }
                    }
                }
            } label: {
                HStack(spacing: 6) {
                    Text(current.map { ref in hub.models.flatMap(\.models).first { $0.ref == ref }?.name ?? ModelRefs.displayName(ref) } ?? empty)
                        .font(.sans(13, .medium)).foregroundStyle(current == nil ? Tone.fg3 : Tone.fg).lineLimit(1)
                    Image(systemName: "chevron.up.chevron.down").font(.system(size: 10, weight: .semibold)).foregroundStyle(Tone.fg3)
                }
                .padding(.horizontal, 10).frame(height: 28)
                .panel(.clear, radius: Radius.r2, border: Tone.rule2)
            }
            .accessibilityLabel("\(label) model")
        }
    }

    private func load() async {
        do {
            config = try await hub.client.hubConfig()
            error = nil
        } catch {
            if error is CancellationError { return }
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
        // both answer only the owner; a miss leaves the row out, never an error
        update = try? await hub.client.hubUpdate()
        password = try? await hub.client.passwordStatus()
        accounts = try? await hub.client.accounts()
    }

    private func apply(_ version: String) async {
        do {
            update = try await hub.client.applyHubUpdate(version)
            line = "Updating to \(version). The hub restarts on its own; the app reconnects."
        } catch { line = "Could not update. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription) }
    }

    private func setPassword() async {
        let pw = newPassword
        newPassword = ""
        againPassword = ""
        do { password = try await hub.client.setHubPassword(pw); line = "Password saved." } catch {
            line = "Not saved. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }

    private func clearPassword() async {
        do { password = try await hub.client.clearHubPassword(); line = "Password sign-in is off." } catch {
            line = "That did not work. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }

    private func set(_ path: String, _ value: JSONValue) async {
        do {
            try await hub.client.patchConfig(ConfigPath.patch(path, value))
            error = nil
        } catch {
            self.error = "Could not save. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
        await load()
    }
}

/// The browsers the hub sends Web Push to (web notifications.tsx OtherDevice), each with Remove. This
/// app cannot get push with a free Apple ID; Settings > This device covers it while it is open.
private struct NotifyDevicesSection: View {
    let hub: HubModel
    @State private var devices: [NotifyDevice] = []
    @State private var line: String?

    var body: some View {
        CardSection(title: "Browsers that get notifications", note: line ?? (devices.isEmpty ? "None. A browser turns it on in its own Settings, Notifications." : nil)) {
            ForEach(devices) { d in
                let added: String = d.createdAt.map { " Added " + Date(timeIntervalSince1970: $0 / 1000).formatted(date: .abbreviated, time: .omitted) + "." } ?? ""
                CardRow(label: d.name ?? "A browser", detail: "Gets notifications." + added) {
                    Button("Remove") { Task { await remove(d) } }.buttonStyle(CVButton(look: .quietFault))
                }
            }
            CardRow(label: "Android app", detail: "It keeps its own connection to the hub and notifies you there, with Approve and Deny on approvals.") { EmptyView() }
        }
        .task { devices = (try? await hub.client.notifyDevices()) ?? [] }
    }

    private func remove(_ d: NotifyDevice) async {
        do {
            try await hub.client.removeNotifyDevice(d.id)
            devices.removeAll { $0.id == d.id }
            line = nil
        } catch {
            line = "Not removed. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }
}

/// The daily digest (web defaults.tsx DigestRow): a time and a switch. On installs the routine; off
/// disables it and keeps the notes already written.
private struct DigestRow: View {
    let hub: HubModel
    let memOn: Bool
    @State private var d: MemoryDigest?
    @State private var line: String?
    @State private var busy = false

    var body: some View {
        let time = d?.time ?? "02:30"
        var help = "Each night at \(time), imports the day's Claude Code, Codex and OpenCode chats from your devices, catches up on memory, and writes one daily note to Basic Memory."
        if d?.enabled == true && d?.writes == false { help += " No connection takes the note yet, so it only imports and learns." }
        if let n = d?.lastNote { help += " Last note: \(n)." }
        if let line { help += " " + line }
        return CardRow(label: "Daily digest", detail: help) {
            HStack(spacing: 10) {
                DatePicker("Daily digest time", selection: Binding(get: { Self.date(time) }, set: { v in Task { await save(time: Self.hhmm(v)) } }), displayedComponents: .hourAndMinute)
                    .labelsHidden().disabled(!memOn || busy || d == nil)
                Toggle("Daily digest", isOn: Binding(get: { d?.enabled ?? false }, set: { v in Task { await save(enabled: v) } }))
                    .labelsHidden().tint(Tone.signal).disabled(!memOn || busy || d == nil)
            }
        }
        .task { d = try? await hub.client.memoryDigest() }
    }

    private static func date(_ hhmm: String) -> Date {
        let p = hhmm.split(separator: ":").compactMap { Int($0) }
        return Calendar.current.date(bySettingHour: p.first ?? 2, minute: p.count > 1 ? p[1] : 30, second: 0, of: Date()) ?? Date()
    }

    private static func hhmm(_ d: Date) -> String {
        let c = Calendar.current.dateComponents([.hour, .minute], from: d)
        return String(format: "%02d:%02d", c.hour ?? 0, c.minute ?? 0)
    }

    private func save(enabled: Bool? = nil, time: String? = nil) async {
        if let time, time == d?.time { return }
        busy = true
        defer { busy = false }
        do {
            d = try await hub.client.setMemoryDigest(enabled: enabled, time: time)
            line = enabled.map { $0 ? "On. It runs at \(d?.time ?? "02:30")." : "Off. Notes already written stay." }
        } catch {
            line = "Could not save. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }
}

/// Lists of strings in the config (permissions.deny/ask/allow, additionalDirectories): each with
/// Remove, and an Add line with the kind to file it under. Saving writes the whole list.
private struct RuleList: View {
    let title: String
    let note: String
    let config: JSONValue
    let kinds: [String]
    let placeholder: String
    let valid: (String) -> Bool
    let save: (String, [String]) async -> Void
    @State private var text = ""
    @State private var kind = ""

    var body: some View {
        let lists = kinds.map { k in (k, (ConfigPath.value(config, "permissions.\(k)")?.arrayStrings) ?? []) }
        CardSection(title: title, note: note) {
            ForEach(lists, id: \.0) { k, items in
                ForEach(items, id: \.self) { r in
                    CardRow(label: r, detail: kinds.count > 1 ? k.capitalized : nil) {
                        Button("Remove") { Task { await save("permissions.\(k)", items.filter { $0 != r }) } }.buttonStyle(CVButton(look: .quiet, height: 30))
                    }
                }
            }
            HStack(spacing: 8) {
                TextField(placeholder, text: $text).font(.mono(13)).textInputAutocapitalization(.never).autocorrectionDisabled()
                    .padding(.horizontal, 10).frame(height: 34).panel(Tone.sunk, radius: Radius.r2, border: text.isEmpty || valid(text.trimmingCharacters(in: .whitespaces)) ? Tone.rule2 : Tone.fault)
                    .accessibilityLabel("New \(title.lowercased())")
                if kinds.count > 1 {
                    Menu(kind.isEmpty ? kinds[0].capitalized : kind.capitalized) { ForEach(kinds, id: \.self) { k in Button(k.capitalized) { kind = k } } }
                        .font(.sans(13, .medium)).accessibilityLabel("Decision")
                }
                Button("Add") {
                    let r = text.trimmingCharacters(in: .whitespaces)
                    let k = kind.isEmpty ? kinds[0] : kind
                    let cur = lists.first { $0.0 == k }?.1 ?? []
                    text = ""
                    if !cur.contains(r) { Task { await save("permissions.\(k)", cur + [r]) } }
                }
                .buttonStyle(CVButton(look: .outline, height: 34)).disabled(!valid(text.trimmingCharacters(in: .whitespaces)))
            }
            .padding(.horizontal, 14).padding(.vertical, 8)
        }
    }
}

/// A number setting as a row: label, help, and a box that saves on Return or when it loses focus.
/// A text setting (web Textarea with Save and Undo changes): the buttons show once it differs from the hub's.
struct TextRow: View {
    let label: String
    let help: String
    let placeholder: String
    let mono: Bool
    let saved: String
    let save: (String) async -> Void
    @State private var text: String?
    @State private var busy = false

    var body: some View {
        let current = text ?? saved
        VStack(alignment: .leading, spacing: 6) {
            Text(label).font(.sans(14)).foregroundStyle(Tone.fg)
            Text(help).font(.sans(12)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
            TextField(placeholder, text: Binding(get: { current }, set: { text = $0 }), axis: .vertical)
                .font(mono ? .mono(13) : .sans(14)).lineLimit(2...8)
                .textInputAutocapitalization(.never).autocorrectionDisabled()
                .padding(.horizontal, 10).padding(.vertical, 8).panel(Tone.sunk, radius: Radius.r2, border: Tone.rule2)
                .accessibilityLabel(label)
            if current != saved {
                HStack(spacing: 8) {
                    Button(busy ? "Saving" : "Save") { Task { busy = true; await save(current); busy = false; text = nil } }
                        .buttonStyle(CVButton(look: .solid, height: 30)).disabled(busy)
                    Button("Undo changes") { text = nil }.buttonStyle(CVButton(look: .quiet, height: 30))
                }
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
    }
}

struct NumberRow: View {
    let label: String
    let unit: String
    let help: String
    let saved: Double
    let save: (Double) async -> Void

    var body: some View {
        // on a phone the box goes under the words, so the unit is not squeezed to "toke ns"
        CardRow(label: label, detail: help, below: true) {
            HStack(spacing: 6) {
                NumberBox(label: label, short: nil, fraction: false, saved: saved, save: save).frame(width: 104)
                Text(unit).font(.sans(12.5)).foregroundStyle(Tone.fg3).fixedSize()
            }
        }
    }
}

/// The web's LimitInput: empty is 0, a bad number turns the line red and is not sent.
private struct NumberBox: View {
    let label: String
    let short: String?
    let fraction: Bool
    let saved: Double
    let save: (Double) async -> Void
    @State private var text = ""
    @FocusState private var focused: Bool

    var body: some View {
        let bad = ConfigPath.number(text, fraction: fraction) == nil
        VStack(alignment: .leading, spacing: 3) {
            if let short { Text(short).font(.sans(11.5)).foregroundStyle(Tone.fg3).lineLimit(1) }
            TextField(short == nil ? "" : "No limit", text: $text)
                .font(.mono(13)).monospacedDigit()
                .keyboardType(fraction ? .decimalPad : .numberPad)
                .focused($focused)
                .onSubmit(commit)
                .padding(.horizontal, 10).frame(height: 34)
                .panel(Tone.sunk, radius: Radius.r2, border: bad ? Tone.fault : Tone.rule2)
                .accessibilityLabel(label)
        }
        .onAppear { text = Self.words(saved, keepZero: short == nil) }
        .onChange(of: saved) { text = Self.words(saved, keepZero: short == nil) }
        .onChange(of: focused) { if !focused { commit() } }
    }

    private func commit() {
        guard let n = ConfigPath.number(text, fraction: fraction), n != saved else { return }
        Task { await save(n) }
    }

    /// A limit of 0 shows as the empty "No limit" box; a plain number setting shows its 0.
    static func words(_ n: Double, keepZero: Bool) -> String {
        if n == 0 && !keepZero { return "" }
        return n == n.rounded() ? String(Int(n)) : String(n)
    }
}
