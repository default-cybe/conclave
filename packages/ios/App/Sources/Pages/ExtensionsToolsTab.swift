import ConclaveKit
import SwiftUI

/// Extensions > Tools (web extensions/Tools.tsx): every tool an agent can call, grouped, with a filter, a
/// kind and an agent pick. A row opens to show which agents can use it, the permission in effect with
/// its rule, and Always allow, Always ask, Deny. "Test a call" runs the session's permission check
/// (POST /api/tools/check) without running the tool.
struct ExtensionsToolsTab: View {
    let hub: HubModel
    @Binding var line: String?
    var cwd: String?
    @State private var tools: [ToolDetail]?
    @State private var error: String?
    @State private var agent = ""
    @State private var kind = "all"
    @State private var q = ""
    @State private var open: Set<String> = []
    @State private var config: JSONValue?
    @State private var busy: String?
    @State private var testTool = "Bash"
    /// MCP groups opened past their first 8 tools.
    @State private var allOf: Set<String> = []
    /// The last changed tool and the list it was in before (nil: no rule), for Undo.
    @State private var undo: (tool: String, was: String?)?

    var body: some View {
        ScrollViewReader { proxy in
            VStack(alignment: .leading, spacing: 16) {
                Text("Tools are the actions an agent can take. Built-in tools ship with Conclave; MCP tools come from servers you connect.")
                    .font(.sans(13)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
                TrustBanner(hub: hub, cwd: cwd) { await load() }
                filters(proxy)
                if let undo {
                    Button("Undo the rule change") { Task { await restore(undo.tool, to: undo.was) } }.buttonStyle(CVButton(look: .quiet, height: 30)).accessibilityIdentifier("tools-undo")
                }
                if let tools {
                    let needle = q.trimmingCharacters(in: .whitespaces).lowercased()
                    let shown = tools.filter { (kind == "all" || $0.kind == kind) && (needle.isEmpty || $0.name.lowercased().contains(needle) || $0.description.lowercased().contains(needle)) }
                    if let error { ErrorBox(message: "Could not refresh the tools. \(error)") { Task { await load() } } }
                    if shown.isEmpty {
                        Text(needle.isEmpty ? "No tools of this kind." : "No tool matches \"\(q.trimmingCharacters(in: .whitespaces))\".").font(.sans(13)).foregroundStyle(Tone.fg2)
                    }
                    ForEach(ExtensionToolWords.groups(shown), id: \.id) { g in group(g, expandAll: !needle.isEmpty, proxy: proxy) }
                } else if let error {
                    ErrorBox(message: "Could not read the tools. \(error)") { Task { await load() } }
                } else {
                    LoadingLine(text: "Reading the tools")
                }
                ToolTestForm(hub: hub, tools: tools ?? [], tool: $testTool, cwd: cwd).id("tool-test")
                if hub.me?.isMember == false, let c = config {
                    // mcp.deferAbove (core engine.ts) and documents.docling.url (core tools/docling.ts), read at each request
                    CardSection(title: "How tools load") {
                        NumberRow(label: "Load MCP tools on demand above", unit: "tools", help: "Past this many MCP tools, a request carries their names only and the model loads the ones it needs. Fewer tokens per turn. 0 to 10,000, 0 always loads them on demand.",
                                  saved: ConfigPath.value(c, "mcp.deferAbove")?.number ?? 30) { v in
                            guard v >= 0, v <= 10_000 else { return }
                            await setConfig("mcp.deferAbove", .number(v))
                        }
                        TextRow(label: "Document reader", help: "A docling-serve address. Read sends it scanned PDFs, tables and Office files from your sessions, and falls back to the built-in readers when it fails. Empty: the built-in readers only.",
                                placeholder: "http://192.168.1.50:5001", mono: true, saved: ConfigPath.value(c, "documents.docling.url")?.string ?? "") { s in
                            let t = s.trimmingCharacters(in: .whitespaces)
                            await setConfig("documents.docling.url", t.isEmpty ? .null : .string(t))
                        }
                    }
                }
            }
        }
        .task(id: "\(cwd ?? "")|\(agent)") { undo = nil; await load() }
        .task { await hub.loadAgents() }
    }

    private func filters(_ proxy: ScrollViewProxy) -> some View {
        let all = tools ?? []
        let count = { (k: String) in tools == nil ? "" : " \(k == "all" ? all.count : all.filter { $0.kind == k }.count)" }
        return HStack(spacing: 10) {
            TextField("Filter by name or description", text: $q).textInputAutocapitalization(.never).autocorrectionDisabled()
                .padding(.horizontal, 10).frame(height: 32).frame(maxWidth: 260).panel(Tone.sunk, radius: Radius.r2, border: Tone.rule2)
                .accessibilityLabel("Filter tools")
            Segmented(options: [("all", "All" + count("all")), ("builtin", "Built in" + count("builtin")), ("mcp", "MCP" + count("mcp"))], selection: $kind, id: "tools-kind")
            Spacer(minLength: 0)
            Picker("Agent", selection: $agent) {
                Text("Agent: All agents").tag("")
                ForEach(hub.agents) { Text("Agent: \($0.name)").tag($0.name) }
            }
            .pickerStyle(.menu).tint(Tone.fg).accessibilityLabel("Show access for one agent").accessibilityIdentifier("tools-agent")
            Button("Test a call") { withAnimation { proxy.scrollTo("tool-test", anchor: .top) } }.font(.sans(12.5, .medium)).foregroundStyle(Tone.fg2)
        }
    }

    private func group(_ g: ExtensionToolWords.ToolGroup, expandAll: Bool, proxy: ScrollViewProxy) -> some View {
        // an MCP server shows its first 8 tools until Show all
        let long = g.mcp && !allOf.contains(g.id) && !expandAll && g.tools.count > 8
        let title = (g.mcp ? "\(g.id) MCP server" : ExtensionToolWords.groupLabel[g.id] ?? g.id) + "  \(g.tools.count)"
        return CardSection(title: title, note: g.id == "browser" ? "Opt-in: an agent gets these only when its tools list names them." : nil) {
            ForEach(long ? Array(g.tools.prefix(8)) : g.tools) { t in row(t, proxy: proxy) }
            if long {
                Button("Show all \(g.tools.count)") { allOf.insert(g.id) }.font(.sans(12)).foregroundStyle(Tone.fg3)
                    .padding(.horizontal, 14).padding(.vertical, 10).frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }

    private func row(_ t: ToolDetail, proxy: ScrollViewProxy) -> some View {
        let isOpen = open.contains(t.name)
        return VStack(alignment: .leading, spacing: 8) {
            Button {
                if isOpen { open.remove(t.name) } else { open.insert(t.name) }
            } label: {
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(t.server.map { t.name.replacingOccurrences(of: "mcp__\($0)__", with: "") } ?? t.name).font(.mono(13)).foregroundStyle(Tone.fg)
                        Text(Self.firstSentence(t.description)).font(.sans(12.5)).foregroundStyle(Tone.fg2).lineLimit(1)
                        Text("\(t.readOnly ? "read only" : "writes"), \(ExtensionToolWords.agentsWord(t, single: agent.isEmpty ? nil : agent))").font(.sans(12)).foregroundStyle(Tone.fg3)
                    }
                    Spacer(minLength: 8)
                    Text(t.permission.decision).font(.sans(13)).foregroundStyle(t.permission.decision == "deny" ? Tone.fault : t.permission.decision == "ask" ? Tone.fg2 : Tone.fg3)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain).accessibilityIdentifier("tool-\(t.name)")
            if isOpen { panel(t, proxy: proxy) }
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .background(isOpen ? Tone.sunk.opacity(0.5) : .clear)
    }

    /// The description up to its first full stop (web firstSentence).
    static func firstSentence(_ s: String) -> String {
        guard let r = s.range(of: #"^.*?[.!?](\s|$)"#, options: .regularExpression) else { return s }
        return String(s[r]).trimmingCharacters(in: .whitespaces)
    }

    @ViewBuilder private func panel(_ t: ToolDetail, proxy: ScrollViewProxy) -> some View {
        let p = t.permission
        let perms = ConfigPath.value(config, "permissions")
        let inConfig = ExtensionToolWords.ruleList(perms, tool: t.name)
        if t.kind == "mcp" { Text(t.name).font(.mono(12.5)).foregroundStyle(Tone.fg).textSelection(.enabled) }
        Text(t.description).font(.sans(13)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
        Text([t.readOnly ? "Read only: it does not change files or state" : "Changes files or state", t.optIn ? "opt-in" : "", t.server.map { "from the \($0) MCP server" } ?? "built in"].filter { !$0.isEmpty }.joined(separator: ", ") + ".")
            .font(.sans(12)).foregroundStyle(Tone.fg3)
        Text("Which agents can use it").font(.sans(12, .medium)).foregroundStyle(Tone.fg2)
        if t.agents.isEmpty { Text("No agents loaded.").font(.sans(13)).foregroundStyle(Tone.fg3) }
        let yes = t.agents.filter(\.visible).map(\.name)
        if !yes.isEmpty { Text("Yes: " + yes.joined(separator: ", ")).font(.sans(13)).foregroundStyle(Tone.fg) }
        ForEach(t.agents.filter { !$0.visible }, id: \.name) { a in Text("\(a.name): no, \(a.why ?? "not available")").font(.sans(13)).foregroundStyle(Tone.fg3) }
        Text("Permission now").font(.sans(12, .medium)).foregroundStyle(Tone.fg2)
        (Text("\(ExtensionToolWords.decisionWord(p.decision)).").foregroundStyle(p.decision == "deny" ? Tone.fault : Tone.fg) + Text(" " + ExtensionToolWords.permissionReason(p)).foregroundStyle(Tone.fg2))
            .font(.sans(13)).fixedSize(horizontal: false, vertical: true)
        Group {
            if let rule = p.rule {
                Text("Rule ") + Text(rule).font(.mono(12)).foregroundStyle(Tone.fg2) + Text(" in \(Self.sourceWords(p.ruleSource)).")
            } else {
                Text("No rule matches a call without input, so the mode default applies.")
            }
        }
        .font(.sans(12)).foregroundStyle(Tone.fg3)
        HStack(spacing: 8) {
            ForEach([("allow", "Always allow"), ("ask", "Always ask"), ("deny", "Deny")], id: \.0) { l, label in
                Button(busy == "\(t.name):\(l)" ? "Saving" : label) { Task { await setRule(t.name, l) } }
                    .buttonStyle(CVButton(look: l == "deny" ? .quietFault : .outline, height: 30)).disabled(inConfig == l || busy != nil)
            }
            if inConfig != nil { Button("Remove rule") { Task { await setRule(t.name, nil) } }.buttonStyle(CVButton(look: .quiet, height: 30)).disabled(busy != nil) }
        }
        Text((inConfig.map { "\(t.name) is in permissions.\($0) in config.json." } ?? "Adds \(t.name) to permissions in config.json.") + " Deny beats ask, and ask beats allow." + (t.name == "Bash" ? " Dangerous commands still ask." : ""))
            .font(.sans(12)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
        let pre = t.hooks["PreToolUse"] ?? 0, post = t.hooks["PostToolUse"] ?? 0
        HStack {
            Text(pre + post == 0 ? "No hooks run for this tool." : [pre > 0 ? "\(pre) hook\(pre == 1 ? " runs" : "s run") before this tool" : nil, post > 0 ? "\(post) hook\(post == 1 ? " runs" : "s run") after this tool" : nil].compactMap { $0 }.joined(separator: ", "))
                .font(.sans(12)).foregroundStyle(Tone.fg3)
            Spacer()
            Button("Test a call with \(t.kind == "mcp" ? "this tool" : t.name)") {
                testTool = t.name
                withAnimation { proxy.scrollTo("tool-test", anchor: .top) }
            }
            .font(.sans(12.5, .medium))
        }
    }

    static func sourceWords(_ s: String?) -> String {
        switch s {
        case "config": return "~/.conclave/config.json"
        case "agent": return "the agent's own rules"
        case let p?: return ExtProject.shortPath(p)
        default: return "unknown"
        }
    }

    private func load() async {
        do {
            tools = try await hub.client.toolsDetail(cwd: cwd, agent: agent.isEmpty ? nil : agent)
            error = nil
        } catch {
            if error is CancellationError { return }
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
        config = (try? await hub.client.hubConfig()) ?? config
    }

    /// permissions lists are replaced whole, so start from what the hub has now; no config read changes nothing.
    private func setRule(_ tool: String, _ to: String?) async {
        busy = "\(tool):\(to ?? "clear")"
        defer { busy = nil }
        guard let fresh = try? await hub.client.hubConfig(), let now = ConfigPath.value(fresh, "permissions") else {
            line = "Could not read your current rules from the hub, so nothing changed. Try again."
            return
        }
        let was = ExtensionToolWords.ruleList(now, tool: tool)
        do {
            try await hub.client.patchConfig(.object(["permissions": .object(ExtensionToolWords.moveRule(now, tool: tool, to: to))]))
            line = to.map { "Added \(tool) to permissions.\($0)." } ?? "Removed the \(tool) rule."
            undo = (tool, was)
        } catch {
            line = "Could not save the rule. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription) + " Try again."
        }
        await load()
    }

    /// Moves only the one tool back, on the hub's rules as they are now: rules added since (here, on the web,
    /// in Settings) stay.
    private func restore(_ tool: String, to was: String?) async {
        undo = nil
        do {
            guard let fresh = try? await hub.client.hubConfig(), let now = ConfigPath.value(fresh, "permissions") else {
                line = "Could not read your current rules from the hub, so nothing changed. Change the rule in Settings, Permissions."
                return
            }
            try await hub.client.patchConfig(.object(["permissions": .object(ExtensionToolWords.moveRule(now, tool: tool, to: was))]))
            line = "Rules put back."
        } catch {
            line = "Could not undo. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription) + " Change the rule in Settings, Permissions."
        }
        await load()
    }

    private func setConfig(_ path: String, _ value: JSONValue) async {
        do { try await hub.client.patchConfig(ConfigPath.patch(path, value)) } catch {
            line = "Could not save. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
        config = (try? await hub.client.hubConfig()) ?? config
    }
}

/// Test a call (web TestForm): tool, agent, mode and input; Check shows the decision, rule, guard and hooks.
private struct ToolTestForm: View {
    let hub: HubModel
    let tools: [ToolDetail]
    @Binding var tool: String
    let cwd: String?
    @State private var agent = ""
    @State private var mode = "default"
    @State private var command = "git push origin main"
    @State private var json = "{}"
    @State private var err: String?
    @State private var result: ToolCheckResult?
    /// A failed check, in the web's words.
    @State private var failed: String?
    /// The command or tool the result was checked with.
    @State private var checked = ""
    @State private var busy = false

    var body: some View {
        CardSection(title: "Test a call", note: "Runs the same permission check a session runs, with the rules for \(cwd.map(ExtProject.shortPath) ?? "no project"). Nothing is executed.") {
            VStack(alignment: .leading, spacing: 10) {
                HStack(alignment: .top, spacing: 16) {
                    field("Tool") {
                        Picker("Tool", selection: $tool) {
                            let builtin = tools.filter { $0.kind == "builtin" }.map(\.name)
                            Section("Built in") { ForEach(builtin.isEmpty ? ["Bash"] : builtin, id: \.self) { Text($0).tag($0) } }
                            ForEach(Array(Set(tools.filter { $0.kind == "mcp" }.map { $0.server ?? $0.group })).sorted(), id: \.self) { s in
                                Section("\(s) MCP server") { ForEach(tools.filter { $0.kind == "mcp" && ($0.server ?? $0.group) == s }) { Text($0.name).tag($0.name) } }
                            }
                        }
                        .pickerStyle(.menu).accessibilityIdentifier("tool-test-tool")
                    }
                    field("Agent", help: "Its tools list, rules and mode apply.") {
                        Picker("Agent", selection: $agent) { Text("No agent").tag(""); ForEach(hub.agents) { Text($0.name).tag($0.name) } }.pickerStyle(.menu)
                    }
                    field("Mode") {
                        Picker("Permission mode", selection: $mode) {
                            ForEach([("default", "Asks before anything that changes state"), ("acceptEdits", "File edits run without asking"), ("plan", "Read only until a plan is approved"), ("bypass", "Runs everything except deny rules")], id: \.0) { m, d in
                                Text(m).tag(m).accessibilityHint(d)
                            }
                        }
                        .pickerStyle(.menu)
                    }
                }
                .tint(Tone.fg)
                if tool == "Bash" {
                    TextField("git push origin main", text: $command).font(.mono(13)).textInputAutocapitalization(.never).autocorrectionDisabled()
                        .padding(.horizontal, 10).frame(height: 34).panel(Tone.sunk, radius: Radius.r2, border: Tone.rule2).accessibilityIdentifier("tool-test-command")
                    HStack(spacing: 10) {
                        Text("Try").font(.sans(12)).foregroundStyle(Tone.fg3)
                        ForEach(["git push origin main", "rm -rf /", "bun test", "git status"], id: \.self) { x in Button(x) { command = x }.font(.mono(12)) }
                    }
                } else {
                    Text("Input").font(.sans(12, .medium)).foregroundStyle(Tone.fg2)
                    TextField("{}", text: $json, axis: .vertical).font(.mono(13)).lineLimit(4...14).textInputAutocapitalization(.never).autocorrectionDisabled()
                        .padding(10).panel(Tone.sunk, radius: Radius.r2, border: err == nil ? Tone.rule2 : Tone.fault)
                    if err == nil { Text("JSON, as the model would send it.").font(.sans(12)).foregroundStyle(Tone.fg3) }
                }
                if let err { Text(err).font(.sans(12.5)).foregroundStyle(Tone.fault).fixedSize(horizontal: false, vertical: true) }
                Button(busy ? "Checking" : "Check") { Task { await check() } }.buttonStyle(CVButton(look: .solid, height: 32)).disabled(busy).accessibilityIdentifier("tool-check")
                if let failed { Text(failed).font(.sans(13)).foregroundStyle(Tone.fault).fixedSize(horizontal: false, vertical: true) }
                if let r = result { resultView(r) }
            }
            .padding(14)
        }
        .onAppear { json = ExtensionToolWords.samples[tool] ?? "{}" }
        .onChange(of: tool) { json = ExtensionToolWords.samples[tool] ?? "{}"; result = nil; failed = nil; err = nil }
        // a result belongs to the agent, mode and folder it was checked with
        .onChange(of: agent) { result = nil; failed = nil }
        .onChange(of: mode) { result = nil; failed = nil }
        .onChange(of: cwd) { result = nil; failed = nil }
    }

    private func field(_ label: String, help: String? = nil, @ViewBuilder _ control: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label).font(.sans(12, .medium)).foregroundStyle(Tone.fg2)
            control()
            if let help { Text(help).font(.sans(12)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder private func resultView(_ r: ToolCheckResult) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            (Text(ExtensionToolWords.decisionWord(r.decision) + ".").font(.sans(14, .medium)).foregroundStyle(r.decision == "allow" ? Tone.ok : r.decision == "ask" ? Tone.warn : Tone.fault)
                + Text(" " + checked).font(.mono(13)).foregroundStyle(Tone.fg))
            kv("Reason", Text(ExtensionToolWords.sentence(r.reason)))
            kv("Rule", r.rule.map { Text($0).font(.mono(13)) } ?? Text("No rule matched. The mode decides.").foregroundStyle(Tone.fg2))
            if r.rule != nil { kv("Defined in", Text(ExtensionsToolsTab.sourceWords(r.ruleSource))) }
            kv("Dangerous command guard", r.dangerous.map { Text("Fired.").foregroundStyle(Tone.warn) + Text(" \(ExtensionToolWords.sentence($0)) A command like this always asks, even with an allow rule.") }
                ?? Text(tool == "Bash" ? "Did not fire." : "Only checks Bash commands.").foregroundStyle(Tone.fg2))
            kv("Hooks", r.hooks > 0 ? Text("\(r.hooks) PreToolUse hook\(r.hooks == 1 ? "" : "s") would run first. A hook can still block the call or answer the prompt.") : Text("No PreToolUse hook matches this call.").foregroundStyle(Tone.fg2))
        }
        .padding(.top, 8)
        .accessibilityIdentifier("tool-check-result")
    }

    /// One line of the result (web KV): the key in a fixed column, the value beside it.
    private func kv(_ k: String, _ v: Text) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Text(k).font(.sans(13)).foregroundStyle(Tone.fg3).frame(width: 168, alignment: .leading)
            v.fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
        }
        // from the environment, so a part that sets its own font or tone keeps it
        .font(.sans(13)).foregroundStyle(Tone.fg)
        .padding(.vertical, 4)
    }

    private func check() async {
        var input: JSONObject = [:]
        if tool == "Bash" {
            let c = command.trimmingCharacters(in: .whitespaces)
            guard !c.isEmpty else { err = "Type a command to check, for example git push origin main."; return }
            input = ["command": .string(c)]
        } else if !json.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            guard let v = try? JSONDecoder().decode(JSONValue.self, from: Data(json.utf8)) else {
                err = "This is not valid JSON. Fix it or clear the box to check a call with no input."
                return
            }
            guard case .object(let o) = v else {
                err = "The input must be a JSON object, like {\"file_path\": \"/etc/hosts\"}."
                return
            }
            input = o
        }
        err = nil
        busy = true
        defer { busy = false }
        let what = tool == "Bash" ? command.trimmingCharacters(in: .whitespaces) : tool
        do {
            result = try await hub.client.checkTool(tool: tool, input: input, agent: agent.isEmpty ? nil : agent, mode: mode, cwd: cwd)
            checked = what
            failed = nil
        } catch {
            result = nil
            failed = ExtensionToolWords.checkError(tool: tool, (error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }
}

/// Plugins > Marketplace (web plugins/Marketplace.tsx): search every added marketplace, filter by
/// category, marketplace and installed, install after a warning, and add a marketplace.
struct MarketplaceSection: View {
    let hub: HubModel
    @Binding var line: String?
    let installed: () async -> Void
    /// An installed plugin's word opens the Installed list.
    var open: () -> Void = {}
    @State private var q = ""
    @State private var total: Int?
    @State private var category = ""
    @State private var market = ""
    @State private var have = "all"
    @State private var data: MarketplaceSearch?
    @State private var categories: [String] = []
    @State private var error: String?
    @State private var tick = 0
    @State private var installing: MarketplaceSearch.Item?
    @State private var src = ""
    @State private var addErr: String?
    @State private var busy = false

    var body: some View {
        let results = (data?.results ?? []).filter { have == "all" || (have == "installed") == $0.installed }
        let filtered = !q.trimmingCharacters(in: .whitespaces).isEmpty || !category.isEmpty || !market.isEmpty || have != "all"
        let installedCount = (data?.results ?? []).filter(\.installed).count
        VStack(alignment: .leading, spacing: 16) {
            HStack(spacing: 10) {
                TextField("Search names, descriptions and categories", text: $q).textInputAutocapitalization(.never).autocorrectionDisabled()
                    .padding(.horizontal, 10).frame(height: 32).panel(Tone.sunk, radius: Radius.r2, border: Tone.rule2)
                    .accessibilityLabel("Search plugins")
                Picker("Category", selection: $category) { Text("Category: All").tag(""); ForEach(categories, id: \.self) { Text("Category: \($0)").tag($0) } }.pickerStyle(.menu)
                Picker("Marketplace", selection: $market) { Text("Marketplace: All").tag(""); ForEach(data?.marketplaces ?? [], id: \.name) { Text("Marketplace: \($0.name) (\($0.plugins))").tag($0.name) } }.pickerStyle(.menu)
            }
            .tint(Tone.fg)
            Segmented(options: [("all", "All"), ("installed", "Installed \(installedCount)"), ("available", "Not installed")], selection: $have, id: "mkt-have")
            if let error { ErrorBox(message: "Failed. Could not search the marketplaces: \(error) Check the hub's network, then retry.") { tick += 1 } }
            let count = data.map { d in filtered ? "  \(results.count) of \(total ?? d.results.count)" : "  \(d.results.count)" } ?? ""
            CardSection(title: "Plugins in your marketplaces" + count, note: data == nil ? nil : results.isEmpty ? (filtered ? "No plugins match. Clear the search or pick another category or marketplace." : "No plugins in your marketplaces yet. Add a marketplace below.") : nil) {
                if data == nil && error == nil { LoadingLine(text: "Fetching the marketplace list. The first search on a new hub clones it, which can take a minute.") }
                ForEach(results) { r in
                    HStack(alignment: .top, spacing: 10) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(r.name + (r.version.map { " \($0)" } ?? "")).font(.sans(14, .medium)).foregroundStyle(Tone.fg)
                            if let d = r.description { Text(d).font(.sans(12.5)).foregroundStyle(Tone.fg2).lineLimit(2) }
                            Text([r.category, r.marketplace, ExtensionToolWords.kindWords(r.sourceKind)].compactMap { $0 }.joined(separator: ", ")).font(.sans(12)).foregroundStyle(Tone.fg3)
                        }
                        Spacer(minLength: 8)
                        if r.installed { Button(r.enabled ? "installed" : "installed, off", action: open).font(.sans(13)).foregroundStyle(Tone.fg3) } else {
                            Button("Install") { installing = r }.buttonStyle(CVButton(look: .outline, height: 30)).accessibilityIdentifier("mkt-install-\(r.name)")
                        }
                    }
                    .padding(.horizontal, 14).padding(.vertical, 10)
                }
            }
            CardSection(title: "Add a marketplace", note: "A repo or folder with .claude-plugin/marketplace.json, the format Claude Code and Codex use." + ((data?.marketplaces ?? []).isEmpty ? "" : " Added: " + (data?.marketplaces ?? []).map { "\($0.name) (\($0.plugins) plugin\($0.plugins == 1 ? "" : "s"))" }.joined(separator: ", ") + ".")) {
                VStack(alignment: .leading, spacing: 6) {
                    HStack(spacing: 8) {
                        TextField("anthropics/skills", text: $src).font(.mono(13)).textInputAutocapitalization(.never).autocorrectionDisabled()
                            .padding(.horizontal, 10).frame(height: 34).panel(Tone.sunk, radius: Radius.r2, border: Tone.rule2).accessibilityIdentifier("mkt-source")
                        Button(busy ? "Adding" : "Add") { Task { await add() } }.buttonStyle(CVButton(look: .outline, height: 34))
                            .disabled(busy || src.trimmingCharacters(in: .whitespaces).isEmpty || ExtensionToolWords.marketplaceSourceError(src) != nil)
                    }
                    Text(ExtensionToolWords.marketplaceSourceError(src) ?? addErr ?? "owner/repo, a git URL, or a path on the hub.").font(.sans(12))
                        .foregroundStyle(ExtensionToolWords.marketplaceSourceError(src) ?? addErr != nil ? Tone.fault : Tone.fg3).fixedSize(horizontal: false, vertical: true)
                }
                .padding(14)
            }
        }
        .task(id: "\(q)|\(category)|\(market)|\(tick)") { await search() }
        // categories come from the unfiltered list
        .task(id: tick) {
            if let all = try? await hub.client.searchMarketplace(q: nil, category: nil, marketplace: nil) {
                categories = Array(Set(all.results.compactMap(\.category))).sorted()
                total = all.results.count
            }
        }
        .sheet(item: $installing) { item in
            InstallPluginSheet(hub: hub, item: item) { name in
                line = "\(name) installed."
                tick += 1
                await installed()
            }
        }
    }

    private func search() async {
        // a short pause so each key press does not ask the hub; a newer search cancels this one
        if !q.isEmpty { try? await Task.sleep(for: .milliseconds(220)) }
        if Task.isCancelled { return }
        let t = q.trimmingCharacters(in: .whitespaces)
        do {
            data = try await hub.client.searchMarketplace(q: t.isEmpty ? nil : t, category: category.isEmpty ? nil : category, marketplace: market.isEmpty ? nil : market)
            error = nil
        } catch {
            if error is CancellationError { return }
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }


    private func add() async {
        busy = true
        defer { busy = false }
        do {
            try await hub.client.addMarketplace(src.trimmingCharacters(in: .whitespaces))
            src = ""
            addErr = nil
            line = "Marketplace added. Its plugins are in the list now."
            tick += 1
        } catch {
            let m = ((error as? ConclaveAPIError)?.message ?? error.localizedDescription).replacingOccurrences(of: "\n", with: " ")
            addErr = "\(m) \(ExtensionToolWords.marketplaceErrorHint(m))"
        }
    }
}

/// Install from the marketplace (web InstallDialog): what it is, where it comes from, the warning, then Install.
private struct InstallPluginSheet: View {
    let hub: HubModel
    let item: MarketplaceSearch.Item
    let done: (String) async -> Void
    @State private var busy = false
    @State private var error: String?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    if let d = item.description { Text(d).font(.sans(14)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true) }
                    VStack(spacing: 0) {
                        CardRow("Marketplace", item.marketplace)
                        if let c = item.category { CardRow("Category", c) }
                        if let v = item.version { CardRow("Version", v) }
                        CardRow("Comes from", ExtensionToolWords.kindWords(item.sourceKind))
                        CardRow("Installs", item.install, mono: true)
                    }
                    Rectangle().fill(Tone.rule).frame(height: 1)
                    Text("A plugin can add hooks and MCP servers. Hooks run commands on the hub at session events, and MCP servers start programs on the hub. Install only plugins you trust.")
                        .font(.sans(13)).foregroundStyle(Tone.warn).fixedSize(horizontal: false, vertical: true)
                    Text("After the install you see exactly what it added, and you can turn it off there.").font(.sans(13)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
                    if let error { (Text("Failed.").foregroundStyle(Tone.fault) + Text(" " + error).foregroundStyle(Tone.fg2)).font(.sans(13)).fixedSize(horizontal: false, vertical: true) }
                }
                .padding(20)
            }
            .background(Tone.bg)
            .navigationTitle("Install \(item.name)?").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(busy ? "Installing" : "Install") { Task { await install() } }.disabled(busy).accessibilityIdentifier("mkt-install-confirm")
                }
            }
        }
    }

    private func install() async {
        busy = true
        error = nil
        defer { busy = false }
        do {
            try await hub.client.installPlugin(item.install)
            dismiss()
            await done(item.name)
        } catch {
            self.error = ((error as? ConclaveAPIError)?.message ?? error.localizedDescription) + " Check that the hub can reach the marketplace, then try again."
        }
    }
}

/// A hook's Last runs (web hooks/RunsDrawer.tsx): newest first, time, outcome, exit code, duration,
/// the session, then stderr and stdout. For an event, or one handler of it.
struct HookRunsSheet: View {
    let hub: HubModel
    let event: String
    let handler: HookEvent.Handler?
    let runs: [HookRun]
    let roots: [String: String]
    var openSession: (String) -> Void = { _ in }
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Text(handler.map { ExtensionToolWords.withPluginRoot($0.what, $0.pluginRoot) } ?? "Every handler of this event, newest first. The hub keeps the last 10.")
                        .font(handler == nil ? .sans(13) : .mono(12)).foregroundStyle(Tone.fg3)
                }
                if runs.isEmpty { Text("No runs yet. Runs show up here after a session reaches this event, or after a test.").font(.sans(14)).foregroundStyle(Tone.fg2) }
                ForEach(Array(runs.reversed().enumerated()), id: \.offset) { _, r in runRow(r) }
            }
            .navigationTitle("Last runs, \(event)").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
    }

    private func runRow(_ r: HookRun) -> some View {
        let tone = ExtensionToolWords.resultTone(r.result)
        let date = Date(timeIntervalSince1970: Double(r.at) / 1000)
        return VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Text(Calendar.current.isDateInToday(date) ? date.formatted(date: .omitted, time: .shortened) : date.formatted(date: .abbreviated, time: .shortened)).font(.mono(12)).foregroundStyle(Tone.fg3)
                Text(ExtensionToolWords.resultWord(r.result)).font(.sans(13, .medium)).foregroundStyle(tone == "fault" ? Tone.fault : tone == "neutral" ? Tone.fg2 : Tone.fg3)
                if let e = r.exitCode { Text("exit \(e)").font(.sans(13)).foregroundStyle(Tone.fg3) }
                Text(ExtensionToolWords.runTime(r)).font(.sans(13)).foregroundStyle(Tone.fg3)
                Spacer(minLength: 6)
                // a known session opens, as the web's link does
                if r.sessionId != "test", let s = hub.session(r.sessionId) {
                    Button(Panel.title(s)) { dismiss(); openSession(s.id) }.font(.sans(12)).foregroundStyle(Tone.fg2).lineLimit(1).buttonStyle(.plain)
                        .accessibilityIdentifier("hook-run-session")
                } else {
                    Text(r.sessionId == "test" ? "test run" : r.sessionId).font(r.sessionId == "test" ? .sans(12) : .mono(12)).foregroundStyle(Tone.fg3).lineLimit(1)
                }
            }
            if handler == nil {
                Text((r.type == "prompt" ? "Prompt: " : "") + ExtensionToolWords.withPluginRoot(r.label, r.plugin.flatMap { roots[$0] }) + (r.plugin.map { ", plugin \($0)" } ?? ""))
                    .font(.mono(12)).foregroundStyle(Tone.fg2).lineLimit(1)
            }
            if let n = ExtensionToolWords.runNote(r) { Text(n).font(.sans(12)).foregroundStyle(r.note != nil ? Tone.warn : Tone.fg3) }
            ForEach([("stderr", r.stderr), ("stdout", r.stdout)], id: \.0) { name, out in
                if let o = out?.trimmingCharacters(in: .newlines), !o.trimmingCharacters(in: .whitespaces).isEmpty {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(name).font(.sans(11.5)).foregroundStyle(Tone.fg3)
                        Text(o).font(.mono(11.5)).foregroundStyle(Tone.fg2).lineLimit(10).textSelection(.enabled)
                    }
                }
            }
            if (r.stderr ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, (r.stdout ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, r.type == "command", r.result != "async" {
                Text("No output.").font(.sans(12)).foregroundStyle(Tone.fg3)
            }
        }
    }
}
