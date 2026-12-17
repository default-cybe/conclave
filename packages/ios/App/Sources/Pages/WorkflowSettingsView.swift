import ConclaveKit
import SwiftUI

/// Settings > Workflows and subagents (web settings/workflows.tsx, #419), owner only: the one-time
/// limits banner, Speed (adaptive limits and the live routes with Reset), When a model is busy
/// (overflow to other families, their order, pay-per-token keys, wait), Hub load, the runaway guards,
/// Ultra, model calls per turn and the largest upload. Routes are read again on routes.updated.
struct WorkflowSettingsView: View {
    let hub: HubModel
    @State private var config: JSONValue?
    @State private var routes: WorkflowRoutes?
    @State private var error: String?
    @State private var routesError: String?
    @State private var guardsOpen: Bool?
    @State private var busy: String?

    var body: some View {
        Page(title: "Workflows and subagents", sub: "How many agents run at once, and what happens when a model is busy") {
            if let error { Text(error).font(.sans(12.5)).foregroundStyle(Tone.fault) }
            if let c = config {
                sections(c)
            } else {
                LoadingLine()
            }
        }
        .task { await load() }
        .task(id: hub.routesTick) { await loadRoutes() }
    }

    @ViewBuilder private func sections(_ c: JSONValue) -> some View {
        let wf = ConfigPath.value(c, "workflows")
        let adaptive = wf?["adaptive"]?.bool != false
        if let m = WorkflowLimits.migrationLine(routes?.migration.prev) {
            VStack(alignment: .leading, spacing: 8) {
                Text(m).font(.sans(13)).foregroundStyle(Tone.fg).fixedSize(horizontal: false, vertical: true)
                HStack(spacing: 8) {
                    Button("Undo") { Task { await migrate(undo: true) } }.buttonStyle(CVButton(look: .quiet, height: 30))
                    Button("Keep") { Task { await migrate(undo: false) } }.buttonStyle(CVButton(look: .quiet, height: 30))
                }
            }
            .padding(14).frame(maxWidth: .infinity, alignment: .leading).panel(Tone.raise, radius: Radius.r2, border: Tone.rule)
        }
        CardSection(title: "Speed", note: "Each plan pool or key learns how many requests it takes at once: up while it answers, down on a rate limit. Chats always go first.") {
            CardRow(label: "Adaptive limits", detail: adaptive ? "Limits learned per route, with the hub load guard and overflow." : "Fixed limits, as in 0.4.116: your old caps, else 8 per run, 6 per provider, 16 on the hub.") {
                Toggle("Adaptive limits", isOn: Binding(get: { adaptive }, set: { v in Task { await set("workflows.adaptive", .bool(v)) } })).labelsHidden().tint(Tone.signal)
            }
            if adaptive {
                if let routesError {
                    Text("Could not read the routes. \(routesError)").font(.sans(12.5)).foregroundStyle(Tone.fg3).padding(.horizontal, 14).padding(.vertical, 10)
                } else if let r = routes, r.routes.isEmpty {
                    Text("No model requests since the hub started.").font(.sans(12.5)).foregroundStyle(Tone.fg3).padding(.horizontal, 14).padding(.vertical, 10)
                } else {
                    ForEach(routes?.routes ?? []) { r in routeRow(r) }
                }
            }
        }
        busyGroup(c, off: !adaptive)
        CardSection(title: "Hub load", note: "New agents wait while the hub is busy; your own turn never does. Paired computers are never held.") {
            if let h = routes?.host, let r = routes {
                let gb = { (b: Double) in String(format: "%.1f GB", b / 1_073_741_824) }
                CardRow("Load", String(format: "%.1f", h.load1) + " / \(h.cores) cores")
                CardRow("Free memory", "\(gb(h.memAvailable)) of \(gb(h.memTotal))")
                CardRow("Commands", "\(h.commands.running) / \(h.commands.cap > 0 ? String(h.commands.cap) : "no cap")" + (h.commands.waiting > 0 ? ", \(h.commands.waiting) waiting" : ""))
                CardRow("Live agents", "\(r.liveAgents) / \(r.hubMax)")
                if h.admission.busy { Text("Busy: \(h.admission.waiting) new agents waiting.").font(.sans(12.5)).foregroundStyle(Tone.warn).padding(.horizontal, 14).padding(.vertical, 8) }
            }
            number(c, "server.agentCommands", "Agent commands at once on this hub", "", "Commands agents run on the hub itself at the same time; more wait in line. Default cores x 2. 0 to 64, 0 turns the line off.", def: 4, max: 64)
            number(c, "server.heavyCommands", "Test runs and builds at once", "", "Whole test suites and builds agents run on the hub itself at the same time; more wait in line. 0 to 32, 0 turns the line off.", def: 1, max: 32)
        }
        let open = guardsOpen ?? WorkflowLimits.rows.contains { wf?[$0.key]?.number != nil }
        CardSection(title: "Runaway guards", note: "Hard ceilings for a run that goes wrong. Speed comes from the routes above; these only stop runaways. Extra calls wait in a queue and still finish. A Task subagent started from a chat is not held by these caps.") {
            Button(open ? "Hide" : "Show") { guardsOpen = !open }.buttonStyle(CVButton(look: .quiet, height: 30)).padding(.horizontal, 8)
                .accessibilityIdentifier("guards-toggle")
            if open {
                ForEach(WorkflowLimits.rows, id: \.key) { r in
                    LimitField(row: r, saved: wf?[r.key]?.number.map { Int($0) }) { v in await set("workflows.\(r.key)", v.map { .number(Double($0)) } ?? .null) }
                        .id("\(r.key):\(wf?[r.key]?.number ?? -1)")
                }
            }
        }
        CardSection(title: "Ultra") {
            let u = WorkflowLimits.ultra
            LimitField(row: u, saved: wf?[u.key]?.number.map { Int($0) }) { v in await set("workflows.\(u.key)", v.map { .number(Double($0)) } ?? .null) }
                .id("\(u.key):\(wf?[u.key]?.number ?? -1)")
        }
        CardSection(title: "Model calls per turn", note: "A turn that reaches its number wraps up with a final reply and no more tools. An agent's own maxSteps wins over both.") {
            number(c, "limits.maxSteps", "In a chat or session", "calls", "Model calls in one of your turns. 1 to 2000.", def: 250, max: 2000, min: 1)
            number(c, "limits.subagentMaxSteps", "In a subagent", "calls", "Model calls in one subagent's turn. 1 to 2000.", def: 100, max: 2000, min: 1)
        }
        CardSection(title: "This hub") {
            number(c, "server.uploadMaxMb", "Largest upload", "MB", "One file you attach. Over about 127 MB takes effect after the hub restarts. 1 to 20,480.", def: 500, max: 20_480, min: 1)
        }
    }

    private func routeRow(_ r: RouteInfo) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                Text(r.label).font(.sans(14, .medium)).foregroundStyle(Tone.fg)
                Text("Limit \(r.limit) / \(r.ceiling), \(r.inFlight) in flight, \(r.queued) waiting, p50 \(WorkflowLimits.secs(r.p50Ms)), 429s / overflows in 1 h \(r.rateLimitsHour) / \(r.overflowsHour)")
                    .font(.sans(12.5)).monospacedDigit().foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 8)
            Text(WorkflowLimits.routeState(r)).font(.sans(12.5)).foregroundStyle(Tone.fg2)
            Button(busy == r.key ? "Resetting" : "Reset") { Task { await reset(r.key) } }
                .buttonStyle(CVButton(look: .quiet, height: 28)).disabled(busy != nil).accessibilityLabel("Reset \(r.label)")
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
    }

    @ViewBuilder private func busyGroup(_ c: JSONValue, off: Bool) -> some View {
        let ov = ConfigPath.value(c, "models.overflow")
        let on = ov?["mode"]?.string != "off"
        let list = WorkflowLimits.familyOrder(ov?["order"]?.arrayStrings)
        let excluded = Set(ov?["exclude"]?.arrayStrings ?? [])
        CardSection(title: "When a model is busy", note: "Never applies to a model you named or to Same model for all work.") {
            CardRow(label: "Run tier agents on another family when one is full or out", detail: off ? "Off while adaptive limits are off." : "An agent asked for fast, smart or deep starts on the same tier elsewhere, never a lower one, and goes back after the reset.") {
                Toggle("Other families when busy", isOn: Binding(get: { on && !off }, set: { v in Task { await set("models.overflow.mode", .string(v ? "tier" : "off")) } }))
                    .labelsHidden().tint(Tone.signal).disabled(off)
            }
            if on && !off {
                Text("Family order. Tried top first. Use the arrows. Never use leaves a family out.").font(.sans(12)).foregroundStyle(Tone.fg3).padding(.horizontal, 14).padding(.top, 8)
                ForEach(Array(list.enumerated()), id: \.element.id) { i, f in
                    HStack(spacing: 10) {
                        Text("\(i + 1)").font(.sans(12.5)).monospacedDigit().foregroundStyle(Tone.fg3).frame(width: 16, alignment: .trailing)
                        Text(f.name).font(.sans(14)).strikethrough(excluded.contains(f.id)).foregroundStyle(excluded.contains(f.id) ? Tone.fg3 : Tone.fg)
                        Spacer(minLength: 8)
                        Toggle("Never use", isOn: Binding(get: { excluded.contains(f.id) }, set: { v in
                            let next = v ? Array(excluded) + [f.id] : excluded.filter { $0 != f.id }
                            Task { await set("models.overflow.exclude", .array(next.sorted().map(JSONValue.string))) }
                        }))
                        .toggleStyle(.button).font(.sans(12.5))
                        Button { move(list, i, i - 1) } label: { Image(systemName: "chevron.up") }.disabled(i == 0).accessibilityLabel("Move \(f.name) up")
                        Button { move(list, i, i + 1) } label: { Image(systemName: "chevron.down") }.disabled(i == list.count - 1).accessibilityLabel("Move \(f.name) down")
                    }
                    .buttonStyle(.borderless).padding(.horizontal, 14).padding(.vertical, 4)
                }
                CardRow(label: "Also use pay-per-token keys", detail: "Off: only plans take overflow. On: an API key may too, within its spend limits.") {
                    Toggle("Pay-per-token keys", isOn: Binding(get: { ov?["metered"]?.bool == true }, set: { v in Task { await set("models.overflow.metered", .bool(v)) } })).labelsHidden().tint(Tone.signal)
                }
                number(c, "models.overflow.waitSec", "Wait before switching", "s", "A home route with a shorter expected wait keeps the agent. 0 to 600, 0 switches at once.", def: 15, max: 600)
            }
        }
    }

    private func number(_ c: JSONValue, _ path: String, _ label: String, _ unit: String, _ help: String, def: Double, max: Double, min: Double = 0) -> some View {
        NumberRow(label: label, unit: unit, help: help, saved: ConfigPath.value(c, path)?.number ?? def) { v in
            // out of range is not a value the hub takes: the box keeps the saved one
            guard v >= min, v <= max else { return }
            await set(path, .number(v))
        }
    }

    private func move(_ list: [(id: String, name: String)], _ from: Int, _ to: Int) {
        guard to >= 0, to < list.count else { return }
        Task { await set("models.overflow.order", .array(WorkflowLimits.moveFamily(list.map(\.id), from: from, to: to).map(JSONValue.string))) }
    }

    private func load() async {
        do { config = try await hub.client.hubConfig(); error = nil } catch {
            if error is CancellationError { return }
            self.error = "Could not read the hub's settings. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }

    private func loadRoutes() async {
        do { routes = try await hub.client.workflowRoutes(); routesError = nil } catch {
            if error is CancellationError { return }
            routesError = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }

    private func set(_ path: String, _ value: JSONValue) async {
        do { try await hub.client.patchConfig(ConfigPath.patch(path, value)); error = nil } catch {
            self.error = "Could not save. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
        await load()
    }

    private func reset(_ key: String) async {
        busy = key
        defer { busy = nil }
        do { try await hub.client.resetWorkflowRoute(key) } catch { self.error = "Could not reset. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription) }
        await loadRoutes()
    }

    private func migrate(undo: Bool) async {
        do { try await hub.client.limitsMigration(undo: undo) } catch { self.error = "Could not save. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription) }
        await loadRoutes()
        await load()
    }
}

/// One guard (web LimitRow): Default or "Blank: no cap", Reset once set, Save while the text differs.
private struct LimitField: View {
    let row: LimitRow
    let saved: Int?
    let save: (Int?) async -> Void
    @State private var text: String?
    @State private var busy = false

    var body: some View {
        let current = (saved ?? row.def).map(String.init) ?? ""
        let typed = text ?? current
        let value = WorkflowLimits.limitValue(row, typed)
        let dirty = typed.trimmingCharacters(in: .whitespaces) != current
        CardRow(label: row.label, detail: "\(row.help) 1 to \(row.max.formatted()).", below: true) {
            HStack(spacing: 8) {
                Text(row.def.map { "Default \($0.formatted())" } ?? "Blank: no cap").font(.sans(12)).foregroundStyle(Tone.fg3)
                if saved != nil && !dirty { Button("Reset") { Task { await run(nil) } }.buttonStyle(CVButton(look: .quiet, height: 30)).disabled(busy) }
                TextField(row.def == nil ? "No cap" : "", text: Binding(get: { typed }, set: { text = $0 }))
                    .font(.mono(13)).keyboardType(.numberPad).frame(width: 96)
                    .padding(.horizontal, 8).frame(height: 32)
                    .panel(Tone.sunk, radius: Radius.r2, border: value == .invalid ? Tone.fault : Tone.rule2)
                    .accessibilityLabel(row.label)
                if dirty {
                    Button(busy ? "Saving" : "Save") {
                        if case .value(let n) = value { Task { await run(n) } } else if value == .clear { Task { await run(nil) } }
                    }
                    .buttonStyle(CVButton(look: .solid, height: 30)).disabled(value == .invalid || busy)
                }
            }
        }
    }

    private func run(_ v: Int?) async {
        busy = true
        await save(v)
        busy = false
        text = nil
    }
}
