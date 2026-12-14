import ConclaveKit
import SwiftUI

/// Extensions > Hooks > Recipes (web hooks/Recipes.tsx, RecipeSheet.tsx): tested hooks to add in one step,
/// by goal, plus the starter set. A recipe opens to where it goes, its tunables, the exact config and script,
/// what it needs, its cost and its tests. "This project" goes to the folder picked at the top of Extensions.
struct HookRecipesView: View {
    let hub: HubModel
    @Binding var line: String?
    var cwd: String? = nil
    let tryIt: (HookRecipe.Test) -> Void
    @State private var list: [HookRecipe]?
    @State private var err: String?
    @State private var goal = "all"
    @State private var adding: String?
    @State private var open: HookRecipe?

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            if let list { starter(list); recipes(list) } else if let err {
                Text("Could not load the recipes. " + err).font(.sans(12.5)).foregroundStyle(Tone.fault)
            } else { LoadingLine(text: "Reading the recipes") }
        }
        .task(id: cwd) { await load() }
        .sheet(item: $open) { r in
            RecipeSheet(hub: hub, row: r, cwd: cwd, changed: { Task { await load() } }, tryIt: { t in
                open = nil
                // the test runner is a sheet too; open it once this one has gone
                Task { @MainActor in
                    try? await Task.sleep(for: .milliseconds(600))
                    tryIt(t)
                }
            })
        }
    }

    private func starter(_ list: [HookRecipe]) -> some View {
        let set = list.filter { RecipeWords.starter.contains($0.id) }
        let notAdded = set.filter { r in !r.installed.contains { $0.scope == "user" } }
        let todo = notAdded.filter { $0.ready?.ok ?? true }
        let lacking = Array(Set(notAdded.filter { !($0.ready?.ok ?? true) }.flatMap { $0.ready?.missing ?? [] })).sorted()
        let label = todo.isEmpty ? (notAdded.isEmpty ? "All added" : "Nothing to add yet") : "Add \(todo.count == 1 ? "1 recipe" : "\(todo.count) recipes")"
        return CardSection(title: "Starter set", note: "Eight recipes that guard git work, secrets, Proxmox and MCP writes, catch injected instructions, trim test output, question new dependencies and check work before the agent stops. Each needs only bash and jq on the hub, and goes into config.json for every session on this hub.") {
            VStack(alignment: .leading, spacing: 8) {
                if !lacking.isEmpty {
                    Text("\(notAdded.count - todo.count) of the set need \(lacking.joined(separator: " and ")), which the hub does not have. Install it there, or open each one and pick Add it anyway.")
                        .font(.sans(12)).foregroundStyle(Tone.warn).fixedSize(horizontal: false, vertical: true)
                }
                HStack(spacing: 10) {
                    Button(adding == nil ? label : "Adding") { Task { await addStarter(todo) } }
                        .buttonStyle(CVButton(look: .outline, height: 32)).disabled(todo.isEmpty || adding != nil).accessibilityIdentifier("recipe-starter")
                    if let adding { Text(adding).font(.sans(12)).foregroundStyle(Tone.fg3).lineLimit(1) }
                }
            }
            .padding(14)
        }
    }

    private func recipes(_ list: [HookRecipe]) -> some View {
        let g = RecipeWords.goals.first { $0.value == goal }
        return CardSection(title: "Recipes", note: g.flatMap { $0.gloss.isEmpty ? nil : $0.gloss }) {
            Picker("Goal", selection: $goal) {
                ForEach(RecipeWords.goals, id: \.value) { g in
                    Text("\(g.label) \(list.filter { RecipeWords.inGoal($0, g.value) }.count)").tag(g.value)
                }
            }
            .pickerStyle(.menu).tint(Tone.fg).padding(.horizontal, 10)
            ForEach(RecipeWords.shown(list, goal: goal)) { r in row(r) }
        }
    }

    private func devName(_ id: String) -> String { hub.devices.first { $0.id == id }?.name ?? id }

    private func row(_ r: HookRecipe) -> some View {
        Button { open = r } label: {
            HStack(alignment: .top, spacing: 10) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(r.title).font(.sans(14, .medium)).foregroundStyle(Tone.fg)
                    Text(RecipeWords.meta(r, device: { devName($0) })).font(.sans(11.5)).foregroundStyle(Tone.fg4)
                    Text(r.summary).font(.sans(12.5)).foregroundStyle(Tone.fg3).lineLimit(2).multilineTextAlignment(.leading)
                    if let rd = r.ready, !rd.ok { Text("Needs \(rd.missing.joined(separator: " and ")) on the hub.").font(.sans(12)).foregroundStyle(Tone.warn) }
                }
                Spacer(minLength: 8)
                Text(r.installed.isEmpty ? "Add" : "added").font(.sans(12.5, r.installed.isEmpty ? .medium : .regular))
                    .foregroundStyle(r.installed.isEmpty ? Tone.fg : Tone.fg3)
            }
            .padding(.horizontal, 14).padding(.vertical, 10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("recipe-\(r.id)")
    }

    private func load() async {
        do { list = try await hub.client.hookRecipes(cwd: cwd); err = nil } catch { err = (error as? ConclaveAPIError)?.message ?? error.localizedDescription }
    }

    private func addStarter(_ todo: [HookRecipe]) async {
        var ok = 0, failed = 0
        var notes: [String] = []
        for r in todo {
            adding = "Adding \(r.title)"
            do {
                let res = try await hub.client.installHookRecipe(r.id, project: nil, env: [:], target: nil, force: false)
                let bad = res.tests.filter { !$0.ok }.count
                if bad > 0 { notes.append("\(r.title): \(bad) of \(res.tests.count) tests failed") }
                ok += 1
            } catch {
                failed += 1
                notes.append("\(r.title): " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription))
            }
        }
        adding = nil
        line = RecipeWords.starterLine(ok: ok, of: todo.count, failed: failed, notes: notes)
        await load()
    }
}

/// One recipe: Add to (this hub, or another CLI on a device), tunables, what it adds, needs, cost, tests,
/// where it is added with Remove. Add runs the tests through the hub's hook runner.
private struct RecipeSheet: View {
    let hub: HubModel
    let row: HookRecipe
    let cwd: String?
    let changed: () -> Void
    let tryIt: (HookRecipe.Test) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var r: HookRecipe?
    /// user (this hub), project (the picked folder) or cli (another CLI on a device), as web RecipeSheet Where.
    @State private var place = "user"
    private var toCli: Bool { place == "cli" }
    @State private var cli = "claude-code"
    @State private var device = "local"
    @State private var env: [String: String] = [:]
    @State private var busy: String?
    @State private var done: RecipeInstallResult?
    @State private var tests: [RecipeTestResult]?
    @State private var err: String?
    @State private var removing: String?

    private func devName(_ id: String) -> String { hub.devices.first { $0.id == id }?.name ?? id }
    private var targets: [String] { (r ?? row).targets.filter { $0 != "conclave" } }
    private var conclaveOK: Bool { (r ?? row).targets.contains("conclave") }
    private var changedEnv: [String: String] {
        env.filter { k, v in (r?.env ?? []).first { $0.name == k }?.default != v }
    }
    private var badEnv: String? { changedEnv.first { !RecipeWords.envOK($0.value) }?.key }
    private var same: RecipeInstall? {
        (r ?? row).installed.first { i in
            switch place {
            case "cli": return i.scope == cli && (i.device ?? "local") == device
            case "project": return i.scope == "project" && i.cwd == cwd
            default: return i.scope == "user"
            }
        }
    }

    var body: some View {
        NavigationStack {
            Form {
                Section { Text(row.summary).font(.sans(13.5)) } footer: { Text(subline) }
                outcome
                whereSection
                if let r { details(r) } else { Section { LoadingLine(text: "Reading the recipe") } }
            }
            .navigationTitle(row.title).navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(busy?.hasPrefix("Adding") == true ? "Adding" : same == nil ? "Add" : "Save changes") { Task { await add(force: false) } }
                        .disabled(r == nil || busy != nil || badEnv != nil || (toCli ? targets.isEmpty : !conclaveOK) || (place == "project" && cwd == nil))
                        .accessibilityIdentifier("recipe-add")
                }
            }
            .task { await load() }
        }
    }

    private var subline: String {
        let x = r ?? row
        let n = x.tests?.count ?? x.testCount ?? 0
        return [RecipeWords.category(x.category), x.recommended ? "recommended" : nil, n == 1 ? "1 test" : "\(n) tests", x.source.map { "idea from " + $0 }]
            .compactMap { $0 }.joined(separator: ", ")
    }

    @ViewBuilder private var outcome: some View {
        if let busy { Section { Text(busy + ".").font(.sans(13)).foregroundStyle(Tone.fg2) } }
        if let d = done {
            let passed = d.tests.filter(\.ok).count
            Section {
                Text("Added to \(d.file ?? "the hub").").font(.sans(13))
                Text(d.tests.isEmpty ? "It has no tests to run." : "\(passed) of \(d.tests.count) tests passed.").font(.sans(13, .medium))
                    .foregroundStyle(passed == d.tests.count ? Tone.ok : Tone.fault)
                if let n = d.note { Text(n).font(.sans(12.5)).foregroundStyle(Tone.fg2) }
                if passed < d.tests.count {
                    testLines(d.tests)
                    Text("The recipe stays added. Fix what the failed test names, or remove it below.").font(.sans(12)).foregroundStyle(Tone.fg3)
                }
                if let t = r?.tests?.first { Button("Try it in the test runner") { tryIt(t) } }
            }
        }
        if let err {
            Section {
                Text("Failed. " + err).foregroundStyle(Tone.fault)
                if err.range(of: "needs .* on ", options: .regularExpression) != nil { Button("Add it anyway") { Task { await add(force: true) } } }
            }
        }
    }

    private var whereSection: some View {
        Section {
            Picker("Add to", selection: $place) {
                Text("This hub").tag("user")
                if cwd != nil { Text("This project").tag("project") }
                Text("Another CLI").tag("cli")
            }
            .pickerStyle(.segmented)
            if toCli {
                Picker("CLI", selection: $cli) { ForEach(targets, id: \.self) { Text(RecipeWords.cli($0)).tag($0) } }
                Picker("Device", selection: $device) {
                    ForEach(hub.devices) { d in Text(d.name + (d.online ? "" : ", offline")).tag(d.id) }
                }
            }
        } footer: { Text(whereWords) }
    }

    private var whereWords: String {
        var s: String
        if toCli {
            let extra = cli == "gemini" ? "Gemini CLI gets its own event and tool names, and the timeout in milliseconds."
                : cli == "codex" ? "Same file format as Conclave. Codex runs a new hook only after you trust it there." : "Same file format as Conclave."
            s = "\(RecipeWords.cli(cli)) on \(devName(device)) runs it itself, with the script copied there. " + extra
            if targets.isEmpty { s = "This recipe works only in Conclave." }
            if !conclaveOK { s += " This recipe works only in " + targets.map(RecipeWords.cli).joined(separator: " and ") + "." }
        } else if place == "project" {
            s = conclaveOK ? "Runs in Conclave sessions in \(ExtProject.shortPath(cwd ?? "")) once the folder is trusted." : "This recipe works only in other CLIs. Pick Another CLI."
        } else {
            s = conclaveOK ? "Runs in every Conclave session on this hub." : "This recipe works only in other CLIs. Pick Another CLI."
            if (r ?? row).handlers.contains(where: { $0.runOn == "device" }) { s += " It reads the session's files, so until hooks run on devices it only works for sessions on the hub." }
        }
        if same != nil { s += " Already added here; Save changes replaces it with these settings." }
        return s
    }

    @ViewBuilder private func details(_ r: HookRecipe) -> some View {
        if let vars = r.env, !vars.isEmpty {
            Section("Tunables") {
                ForEach(vars, id: \.name) { e in
                    VStack(alignment: .leading, spacing: 3) {
                        Text(e.name).font(.mono(12.5))
                        TextField(e.default, text: Binding(get: { env[e.name] ?? "" }, set: { env[e.name] = $0 })).font(.mono(13)).textInputAutocapitalization(.never).autocorrectionDisabled()
                        Text(e.default.isEmpty ? "\(e.description) Empty by default." : "\(e.description) Default \(e.default).").font(.sans(11.5)).foregroundStyle(Tone.fg3)
                        if badEnv == e.name { Text("Use letters, digits and . / : , @ % + = - only.").font(.sans(11.5)).foregroundStyle(Tone.fault) }
                    }
                }
            }
        }
        Section("What it adds") {
            ForEach(Array(r.handlers.enumerated()), id: \.offset) { _, h in handlerLine(h) }
            let path = r.scriptPath ?? "~/.conclave/hooks/recipes/\(r.id).sh"
            DisclosureGroup(RecipeWords.file(where: place, cli: cli, cwd: cwd, device: devName(device))) {
                CopyLine(label: "Config", value: RecipeWords.config(r, changed: changedEnv, where: toCli ? "cli" : "user", cli: cli, scriptPath: path))
            }
            if let s = r.script {
                DisclosureGroup("\(path), \(s.utf8.count) bytes") { CopyLine(label: "Script", value: s) }
            }
        }
        Section("Needs") {
            ForEach(r.needs, id: \.self) { n in
                let missing = !toCli && (r.ready?.missing.contains(String(n.split(separator: " ").first ?? "")) ?? false)
                HStack {
                    Text(n).font(.mono(12.5))
                    Spacer()
                    Text(toCli ? "checked on \(devName(device)) when you add it" : missing ? "missing on the hub" : "found")
                        .font(.sans(12)).foregroundStyle(missing ? Tone.warn : Tone.fg3)
                }
            }
        }
        Section("Cost and limits") {
            Text(r.budget).font(.sans(13))
            Text(r.safety).font(.sans(12.5)).foregroundStyle(Tone.fg2)
        }
        testsSection(r)
        if !r.installed.isEmpty {
            Section("Added to") {
                ForEach(r.installed, id: \.self) { i in installedRow(r, i) }
            }
        }
    }

    private func handlerLine(_ h: RecipeHandler) -> some View {
        let bits = [h.type == "prompt" ? "a prompt for the small model" : "bash", h.timeout.map { "\(Int($0))s timeout" }, h.async == true ? "in the background" : nil,
                    h.runOn == "device" ? "reads the session's files" : "reads only the hook input"].compactMap { $0 }
        return VStack(alignment: .leading, spacing: 2) {
            Text(RecipeWords.handler(h) + (h.`if`.map { " if " + $0 } ?? "")).font(.mono(12.5))
            Text(bits.joined(separator: ", ")).font(.sans(12)).foregroundStyle(Tone.fg3)
        }
    }

    @ViewBuilder private func testsSection(_ r: HookRecipe) -> some View {
        let all = r.tests ?? []
        Section("Tests") {
            if all.isEmpty {
                Text("No bundled tests\(r.needs.contains("rtk") ? ": it needs rtk, which the test fixture does not have" : "").").font(.sans(12.5)).foregroundStyle(Tone.fg3)
            } else if let tests {
                testLines(tests)
            } else {
                Text(all.map(\.name).joined(separator: "; ") + ".").font(.sans(12.5)).foregroundStyle(Tone.fg2)
                Button(busy?.hasPrefix("Running") == true ? "Running" : "Run them now") { Task { await runTests(all.count) } }.disabled(busy != nil)
            }
        }
    }

    private func testLines(_ ts: [RecipeTestResult]) -> some View {
        ForEach(Array(ts.enumerated()), id: \.offset) { _, t in
            VStack(alignment: .leading, spacing: 2) {
                (Text(t.ok ? "passed " : "failed ").foregroundColor(t.ok ? Tone.ok : Tone.fault) + Text(t.name).foregroundColor(Tone.fg2)).font(.sans(13))
                if !t.ok, let w = t.why { Text(w).font(.sans(12)).foregroundStyle(Tone.fg3) }
            }
        }
    }

    private func installedRow(_ r: HookRecipe, _ i: RecipeInstall) -> some View {
        let key = RecipeWords.installed(i, device: { devName($0) })
        let tun = (i.env ?? [:]).sorted { $0.key < $1.key }.map { "\($0.key)=\($0.value)" }.joined(separator: " ")
        return HStack {
            VStack(alignment: .leading, spacing: 1) {
                Text(key).font(.sans(13))
                if !tun.isEmpty { Text(tun).font(.mono(11.5)).foregroundStyle(Tone.fg3) }
            }
            Spacer()
            Button(removing == key ? "Removing" : "Remove", role: .destructive) { Task { await remove(r, i, key) } }.disabled(removing != nil)
        }
    }

    private func load() async {
        do {
            let d = try await hub.client.hookRecipe(row.id)
            if r == nil {
                env = Dictionary((d.env ?? []).map { ($0.name, d.installed.first?.env?[$0.name] ?? $0.default) }, uniquingKeysWith: { a, _ in a })
                if !d.targets.contains("conclave") { place = "cli" }
                if let t = d.targets.first(where: { $0 != "conclave" }) { cli = t }
                if let dv = hub.devices.first(where: { $0.online && $0.id != "local" }) ?? hub.devices.first { device = dv.id }
            }
            r = d
        } catch { err = "Could not load the recipe: " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription) }
    }

    private func add(force: Bool) async {
        guard let r else { return }
        let n = r.tests?.count ?? 0
        busy = n > 0 ? "Adding, then running \(n == 1 ? "1 test" : "\(n) tests")" : "Adding"
        err = nil
        done = nil
        defer { busy = nil }
        do {
            let target: (cli: String, device: String)? = toCli ? (cli: cli, device: device) : nil
            done = try await hub.client.installHookRecipe(r.id, project: place == "project" ? cwd : nil, env: changedEnv, target: target, force: force)
            changed()
            await load()
        } catch { err = (error as? ConclaveAPIError)?.message ?? error.localizedDescription }
    }

    private func runTests(_ n: Int) async {
        busy = "Running \(n == 1 ? "1 test" : "\(n) tests")"
        defer { busy = nil }
        do { tests = try await hub.client.testHookRecipe(row.id) } catch { err = (error as? ConclaveAPIError)?.message ?? error.localizedDescription }
    }

    private func remove(_ r: HookRecipe, _ i: RecipeInstall, _ key: String) async {
        removing = key
        defer { removing = nil }
        do {
            try await hub.client.removeHookRecipe(r.id, from: i)
            done = nil
            changed()
            await load()
        } catch { err = "Could not remove it. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription) }
    }
}

/// Hooks > Built in (web hooks/BuiltIn.tsx): memory recall and extraction, compaction, file recall and the
/// scope guard. They run inside the hub. Each has On / Off (when allowed), a budget, its cost and last run.
struct BuiltinHooksView: View {
    let hub: HubModel
    @Binding var line: String?
    @State private var list: [BuiltinHook]?
    @State private var err: String?
    @State private var open: BuiltinHook?

    var body: some View {
        CardSection(title: "Built in", note: "These run inside the hub at hook points, with no script and no process per call. Each run that adds context is logged with its size, like any hook.") {
            if let list {
                ForEach(list) { b in
                    Button { open = b } label: {
                        HStack(alignment: .top, spacing: 10) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(b.label).font(.sans(14, .medium)).foregroundStyle(Tone.fg)
                                Text(Self.meta(b)).font(.sans(11.5)).foregroundStyle(Tone.fg4)
                                Text(b.description).font(.sans(12.5)).foregroundStyle(Tone.fg3).lineLimit(2).multilineTextAlignment(.leading)
                            }
                            Spacer(minLength: 8)
                            Text(b.enabled ? "on" : "off").font(.sans(12.5, .medium)).foregroundStyle(b.enabled ? Tone.ok : Tone.fg3)
                        }
                        .padding(.horizontal, 14).padding(.vertical, 10)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("builtin-\(b.id)")
                }
            } else if let err {
                Text("Could not load the built-in hooks. " + err).font(.sans(12.5)).foregroundStyle(Tone.fault).padding(14)
            } else { LoadingLine(text: "Reading the built-in hooks") }
        }
        .task { await load() }
        .sheet(item: $open) { b in BuiltinSheet(hub: hub, b: b) { n in replace(n) } }
    }

    static func last(_ b: BuiltinHook) -> String {
        guard let r = b.lastRun else { return "no runs yet" }
        let ago = AppWords.ago(r.at, now: Int64(Date().timeIntervalSince1970 * 1000))
        return "last run \(ago): \(RecipeWords.result(r.result)), \(Int(r.durationMs ?? 0)) ms"
    }

    static func meta(_ b: BuiltinHook) -> String {
        [b.event, b.tokensPerSession.map { "adds about \($0.formatted()) tokens per session" }, last(b)].compactMap { $0 }.joined(separator: ", ")
    }

    private func replace(_ n: BuiltinHook) {
        list = list?.map { $0.id == n.id ? n : $0 }
        line = n.budgetChars != nil && open?.enabled == n.enabled ? "Saved. \(n.label) adds at most \(n.budgetChars!.formatted()) chars a run." : "\(n.label) is \(n.enabled ? "on" : "off")."
        open = n
    }

    private func load() async {
        do { list = try await hub.client.builtinHooks(); err = nil } catch { err = (error as? ConclaveAPIError)?.message ?? error.localizedDescription }
    }
}

private struct BuiltinSheet: View {
    let hub: HubModel
    let b: BuiltinHook
    let saved: (BuiltinHook) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var budget = ""
    @State private var busy = false
    @State private var err: String?

    private var n: Int? { Int(budget.trimmingCharacters(in: .whitespaces)) }
    private var badBudget: Bool { !budget.trimmingCharacters(in: .whitespaces).isEmpty && !(200...50_000).contains(n ?? 0) }

    var body: some View {
        NavigationStack {
            Form {
                Section { Text(b.description).font(.sans(13.5)) } footer: { Text(b.event).font(.mono(11.5)) }
                Section {
                    if b.canDisable {
                        Toggle(b.onFor ?? "Every session on this hub", isOn: Binding(get: { b.enabled }, set: { v in Task { await patch(enabled: v) } })).disabled(busy)
                    } else {
                        Text(b.onFor ?? "Always on: long sessions would not fit the model without it").font(.sans(13)).foregroundStyle(Tone.fg2)
                    }
                }
                if b.budgetChars != nil {
                    Section {
                        HStack {
                            TextField("chars", text: $budget).keyboardType(.numberPad)
                            Button("Save") { Task { await patch(budget: n) } }.disabled(badBudget || n == nil || n == b.budgetChars || busy)
                        }
                    } header: { Text("Budget") } footer: {
                        Text(badBudget ? "Write a number from 200 to 50000." : "Most chars it adds to one message or tool result. More is cut, with a note saying so.")
                    }
                }
                Section("Cost") {
                    Text(b.tokensPerSession.map { "About \($0.formatted()) tokens per session, from recent sessions." } ?? "Nothing added in recent sessions.").font(.sans(13))
                }
                Section("Last run") {
                    Text(lastLine).font(.sans(13))
                    if let o = b.lastRun?.stdout?.trimmingCharacters(in: .whitespacesAndNewlines), !o.isEmpty { Text(o).font(.mono(11.5)).foregroundStyle(Tone.fg2).lineLimit(8) }
                }
                if let s = b.setting {
                    Section("Equivalent") { CopyLine(label: "Command", value: "conclave config set \(s) \(s == "context.compactAt" ? "0.8" : String(b.enabled))") }
                }
                if let err { Section { Text(err).foregroundStyle(Tone.fault) } }
            }
            .navigationTitle(b.label).navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .onAppear { budget = b.budgetChars.map(String.init) ?? "" }
        }
    }

    private var lastLine: String {
        guard let r = b.lastRun else { return "No runs yet." }
        let chars = r.contextChars.map { ", \($0.formatted()) chars" } ?? ""
        return BuiltinHooksView.last(b).replacingOccurrences(of: "last run", with: "Ran") + chars + "."
    }

    private func patch(enabled: Bool? = nil, budget: Int? = nil) async {
        busy = true
        defer { busy = false }
        do { saved(try await hub.client.setBuiltinHook(b.id, enabled: enabled, budgetChars: budget)); err = nil } catch {
            err = "Could not save it. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }
}

/// Discover's "Install on the hub" (web discover/HubSetup.tsx): a line under a step or the Needs block. The
/// button opens the confirm with the exact commands and the account they run as; the result shows the end
/// of the output. When the hub's commands changed meanwhile it answers 409 with new ones, shown instead.
struct HubFixLine: View {
    let hub: HubModel
    let fix: HubFix
    let itemId: String
    let itemName: String
    let ready: () -> Void
    @State private var open = false

    var body: some View {
        switch fix {
        case .done(let l): Text(l).font(.sans(12)).foregroundStyle(Tone.ok)
        case .manual(let l, let cmd):
            VStack(alignment: .leading, spacing: 4) {
                Text(l).font(.sans(12)).foregroundStyle(Tone.fg3)
                if let cmd { CopyLine(label: "Run by hand", value: cmd) }
            }
        case .run(let offer):
            Button(HubFix.label) { open = true }
                .buttonStyle(CVButton(look: .outline, height: 30)).accessibilityIdentifier("hub-setup")
                .sheet(isPresented: $open, onDismiss: ready) { HubSetupSheet(hub: hub, itemId: itemId, itemName: itemName, offer: offer) }
        }
    }
}

private struct HubSetupSheet: View {
    let hub: HubModel
    let itemId: String
    let itemName: String
    @State var offer: HubSetupOffer
    @Environment(\.dismiss) private var dismiss
    @State private var running = false
    @State private var result: CatalogSetupResult?
    @State private var err: String?

    var body: some View {
        NavigationStack {
            Form {
                if let r = result { resultSections(r) } else { confirmSections }
            }
            .navigationTitle("Install on the hub").navigationBarTitleDisplayMode(.inline)
            .interactiveDismissDisabled(running)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { if result == nil { Button("Cancel") { dismiss() }.disabled(running) } }
                ToolbarItem(placement: .confirmationAction) {
                    if result != nil { Button("Close") { dismiss() } } else if offer.runnable {
                        Button(running ? "Installing" : "Install") { Task { await run() } }.disabled(running).accessibilityIdentifier("hub-setup-run")
                    }
                }
            }
        }
    }

    @ViewBuilder private var confirmSections: some View {
        Section { Text("What \(itemName) needs. " + (offer.runnable ? HubFix.confirm(offer, hub: "the hub") : offer.why ?? "")).font(.sans(13)) }
        if let err { Section { Text(err).foregroundStyle(Tone.fault) } }
        if !offer.commands.isEmpty {
            Section("Commands") {
                ForEach(Array(offer.commands.enumerated()), id: \.offset) { i, c in
                    CopyLine(label: (offer.commands.count > 1 ? "\(i + 1). " : "") + c.say, value: c.run)
                }
            }
        }
        byHand(offer.byHand ?? [])
        if running { Section { Text("Installing on the hub. This can take a few minutes.").foregroundStyle(Tone.signal) } }
    }

    @ViewBuilder private func resultSections(_ r: CatalogSetupResult) -> some View {
        let w = HubFix.result(r, hub: "the hub")
        Section(itemName) {
            Text(w.text).font(.sans(13.5, .medium)).foregroundStyle(w.ok ? Tone.ok : Tone.fault)
            if let t = r.tail, !t.isEmpty { Text(t).font(.mono(11)).foregroundStyle(Tone.fg2).lineLimit(w.ok ? 6 : 16).textSelection(.enabled) }
        }
        byHand(r.ready?.hubSetup?.byHand ?? [])
    }

    @ViewBuilder private func byHand(_ items: [HubSetupOffer.ByHand]) -> some View {
        if !items.isEmpty {
            Section("Still by hand") {
                ForEach(items, id: \.bin) { h in
                    if let run = h.run { CopyLine(label: h.why, value: run) } else { Text(h.why).font(.sans(12.5)).foregroundStyle(Tone.fg2) }
                }
            }
        }
    }

    private func run() async {
        running = true
        err = nil
        defer { running = false }
        do { result = try await hub.client.catalogSetup(itemId, HubFix.request(offer)) } catch {
            let api = error as? ConclaveAPIError
            if let body = api?.body?.data(using: .utf8), let fresh = try? JSONDecoder().decode(Fresh.self, from: body).setup { offer = fresh }
            err = api?.message ?? error.localizedDescription
        }
    }

    private struct Fresh: Decodable { var setup: HubSetupOffer? }
}
