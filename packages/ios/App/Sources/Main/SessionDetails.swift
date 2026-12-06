import ConclaveKit
import SwiftUI

/// The Details tab of the session panel, as the web's ContextPanel cards (features/chat/ContextPanel.tsx):
/// Context, Environment, Plan, Changes, Connectors and Memory used, by the session's kind
/// (SessionPanel.cards). Background tasks live in the Tasks tab, files in Files.
struct DetailsPane: View {
    let sessionId: String
    let hub: HubModel
    var openPage: ((SidePage) -> Void)?
    @State private var loaded: Session?

    private var session: Session? { hub.session(sessionId) ?? loaded }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                if let s = session {
                    ForEach(SessionPanel.cards(s), id: \.self) { card($0, s) }
                } else {
                    LoadingLine()
                }
            }
            .padding(14)
        }
        .task(id: sessionId) { if hub.session(sessionId) == nil { loaded = try? await hub.client.session(sessionId) } }
        .accessibilityIdentifier("details-pane")
    }

    @ViewBuilder private func card(_ c: PanelCard, _ s: Session) -> some View {
        switch c {
        case .context: ContextCard(session: s, hub: hub)
        case .environment: EnvironmentCard(session: s, hub: hub)
        case .plan: PlanCard(sessionId: s.id, hub: hub)
        case .changes: ChangesCard(session: s, hub: hub)
        case .tasks: EmptyView()
        case .connectors: ConnectorsCard(session: s, hub: hub) { openPage?(.extensions) }
        case .memory: MemoryUsedCard(session: s, hub: hub) { openPage?(.memory) }
        }
    }
}

/// A card's heading with its value at the right, as the web Card (title, then value in fg-3).
private struct CardHead: View {
    let title: String
    var value: String = ""
    var tone: Color = Tone.fg3
    var body: some View {
        HStack(spacing: 8) {
            Text(title).font(.sans(12.5, .semibold)).foregroundStyle(Tone.fg3).accessibilityAddTraits(.isHeader)
            Spacer(minLength: 6)
            Text(value).font(.sans(12)).monospacedDigit().foregroundStyle(tone).lineLimit(1)
        }
        .padding(.leading, 2)
    }
}

/// A raised box under a CardHead.
private struct CardBox<Content: View>: View {
    @ViewBuilder var content: () -> Content
    var body: some View {
        VStack(alignment: .leading, spacing: 0, content: content)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(12)
            .panel(Tone.raise, radius: Radius.r3, border: Tone.rule)
    }
}

/// One key and value line of a card (web KV): the key 84 pt wide in fg-3.
private struct KV<Value: View>: View {
    let key: String
    @ViewBuilder var value: () -> Value
    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(key).font(.sans(12.5)).foregroundStyle(Tone.fg3).frame(width: 84, alignment: .leading)
            value().font(.sans(13)).foregroundStyle(Tone.fg).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.vertical, 4)
    }
}

private func quiet(_ text: String) -> some View {
    Text(text).font(.sans(12.5)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
}

private func shortTime(_ ms: Int64) -> String {
    Date(timeIntervalSince1970: Double(ms) / 1000).formatted(date: .omitted, time: .shortened)
}

// MARK: Context

private struct ContextCard: View {
    let session: Session
    let hub: HubModel
    @State private var usage: ContextUsage?
    @State private var sheet = false

    private var tokensIn: Int { Int(session.stats.inputTokens + session.stats.cacheReadTokens) }
    private var total: Int { tokensIn + Int(session.stats.outputTokens) }
    private var cachePct: Int {
        tokensIn > 0 ? Int((Double(session.stats.cacheReadTokens) / Double(tokensIn) * 100).rounded()) : 0
    }
    private var pct: Int? {
        guard let u = usage, u.window > 0, u.used > 0 else { return nil }
        return Int((u.share * 100).rounded())
    }

    var body: some View {
        let p = pct ?? 0
        let tone = p >= 90 ? Tone.fault : p >= 70 ? Tone.warn : Tone.fg3
        VStack(alignment: .leading, spacing: 8) {
            CardHead(title: "Context", value: pct.map { "\($0)%" } ?? "Not measured", tone: tone)
            CardBox {
                if total == 0 {
                    quiet(session.status == .running ? "Token counts show up when the first reply finishes." : "No token counts yet.")
                } else {
                    numbers
                }
                Button("What fills it") { sheet = true }
                    .font(.sans(13, .medium)).foregroundStyle(Tone.signal).padding(.top, 10)
                    .accessibilityIdentifier("panel-context-details")
            }
        }
        .task(id: "\(session.id)-\(session.stats.messages)") { usage = try? await hub.client.contextUsage(session.id) }
        .sheet(isPresented: $sheet) { ContextPanelSheet(hub: hub, session: session).presentationDetents([.medium, .large]) }
    }

    @ViewBuilder private var numbers: some View {
        let cost = session.stats.costUsd > 0 ? UsageWords.usd(session.stats.costUsd) : "plan"
        HStack(spacing: 0) {
            stat(ContextWords.compact(tokensIn), "tokens in")
            stat(ContextWords.compact(Int(session.stats.outputTokens)), "tokens out")
            stat(cost, "cost")
        }
        meter("Context", usage.map(ContextWords.line) ?? "not measured yet", usage?.share ?? 0).padding(.top, 12)
        meter("Cache hits", "\(cachePct)%", Double(cachePct) / 100).padding(.top, 10)
    }

    private func stat(_ value: String, _ label: String) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(value).font(.sans(15, .semibold)).monospacedDigit().foregroundStyle(Tone.fg)
            Text(label).font(.sans(11.5)).foregroundStyle(Tone.fg3)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func meter(_ label: String, _ value: String, _ share: Double) -> some View {
        let fill = session.status == .running ? Tone.signal : Tone.fg3
        return VStack(alignment: .leading, spacing: 5) {
            HStack {
                Text(label)
                Spacer()
                Text(value).monospacedDigit().foregroundStyle(Tone.fg2)
            }
            .font(.sans(12)).foregroundStyle(Tone.fg3)
            GeometryReader { g in
                ZStack(alignment: .leading) {
                    Capsule().fill(Tone.hover)
                    Capsule().fill(fill).frame(width: g.size.width * min(1, max(0, share)))
                }
            }
            .frame(height: 3)
        }
        .accessibilityElement(children: .combine)
    }
}

// MARK: Environment

private struct EnvironmentCard: View {
    let session: Session
    let hub: HubModel
    @State private var tasks: [BoardTask] = []

    var body: some View {
        let device = hub.devices.first { $0.id == session.device }
        let name = device?.name ?? (session.device == "local" ? "This hub" : session.device)
        let online = device?.online ?? (session.device == "local")
        let repo = session.meta?["repo"]?["repo"]?.string
        VStack(alignment: .leading, spacing: 8) {
            CardHead(title: "Environment", value: online ? name : "\(name), offline")
            CardBox {
                KV(key: "Device") {
                    HStack(spacing: 6) {
                        Text(name)
                        Text(online ? "online" : "offline").font(.sans(12)).foregroundStyle(online ? Tone.ok : Tone.fg3)
                    }
                }
                if let repo { KV(key: "Repository") { Text(repo) } }
                KV(key: repo == nil ? "Folder" : "Worktree") { Text(Self.short(session.cwd)).font(.mono(12)).truncationMode(.head) }
                rest
            }
        }
        .task(id: session.id) { tasks = (try? await hub.client.tasks()) ?? [] }
    }

    @ViewBuilder private var rest: some View {
        let branch = session.meta?["branch"]?.string ?? session.meta?["repo"]?["branch"]?.string
        let perm = PermissionWords.modes.first { $0.0 == session.permissionMode.rawValue }?.1 ?? "Ask before edits"
        if let branch { KV(key: "Branch") { Text(branch).font(.mono(12)) } }
        KV(key: "Permissions") { Text(perm).foregroundStyle(session.permissionMode == .bypass ? Tone.fault : Tone.fg) }
        KV(key: "Task") { taskMenu(tasks.first { $0.id == session.taskId }) }
        if !session.tags.isEmpty { KV(key: "Tags") { Text(session.tags.joined(separator: ", ")) } }
    }

    private func taskMenu(_ task: BoardTask?) -> some View {
        let open = tasks.filter { $0.status != .done || $0.id == session.taskId }
        return Menu {
            Section("Link this session to") {
                Toggle("No task", isOn: Binding(get: { session.taskId == nil }, set: { _ in link("") }))
                ForEach(open) { t in
                    Toggle(t.title, isOn: Binding(get: { t.id == session.taskId }, set: { _ in link(t.id) }))
                }
            }
        } label: {
            HStack(spacing: 4) {
                Text(task?.title ?? "None").foregroundStyle(task == nil ? Tone.fg3 : Tone.fg).lineLimit(1)
                Image(systemName: "chevron.down").font(.system(size: 9, weight: .semibold)).foregroundStyle(Tone.fg4)
            }
        }
        .accessibilityIdentifier("panel-task")
    }

    private func link(_ id: String) {
        var p = SessionPatch()
        p.taskId = id
        Task { await hub.update(session.id, p) }
    }

    /// The end of the path, where the project is (web shortPath(cwd, 2)).
    static func short(_ cwd: String) -> String {
        let parts = cwd.split(separator: "/")
        guard parts.count > 2 else { return cwd.isEmpty ? "~" : cwd }
        return ".../" + parts.suffix(2).joined(separator: "/")
    }
}

// MARK: Plan

private struct PlanCard: View {
    let sessionId: String
    let hub: HubModel

    var body: some View {
        let todos = hub.chat(sessionId).transcript.todos
        if !todos.isEmpty {
            let done = todos.filter { $0.status == .completed }.count
            VStack(alignment: .leading, spacing: 8) {
                CardHead(title: "Plan", value: "\(done) of \(todos.count)")
                CardBox {
                    ForEach(Array(todos.enumerated()), id: \.offset) { i, t in row(i, t) }
                }
            }
        }
    }

    private func row(_ i: Int, _ t: Todo) -> some View {
        let now = t.status == .inProgress
        let text = now ? (t.activeForm ?? t.content) : t.content
        let word = t.status == .completed ? "done" : now ? "now" : ""
        return HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text("\(i + 1)").font(.mono(11)).foregroundStyle(Tone.fg3).frame(width: 14, alignment: .leading)
            Text(text).font(.sans(13)).foregroundStyle(t.status == .completed ? Tone.fg3 : Tone.fg).frame(maxWidth: .infinity, alignment: .leading)
            Text(word).font(.sans(12)).foregroundStyle(now ? Tone.signal : Tone.fg3)
        }
        .padding(.vertical, 3)
    }
}

// MARK: Changes

private struct ChangesCard: View {
    let session: Session
    let hub: HubModel
    @State private var diff: SessionDiff?
    @State private var checkpoints: [Checkpoint] = []
    @State private var openFile: DiffFile?
    @State private var restore: Checkpoint?

    var body: some View {
        let messages = hub.chat(session.id).transcript.messages
        let files = SessionPanel.diffFiles(diff?.diff ?? "")
        let extra = max(0, (diff?.files.count ?? 0) - files.count)
        VStack(alignment: .leading, spacing: 8) {
            CardHead(title: "Changes", value: value(files, extra))
            CardBox {
                if diff?.offline == true {
                    quiet("Device offline: its changes cannot be read until it is back.")
                } else if files.isEmpty, extra == 0, checkpoints.isEmpty {
                    quiet("Files it changes show up here, with a checkpoint before each change.")
                }
                ForEach(files) { f in fileRow(f) }
                if extra > 0 { quiet(files.isEmpty ? "\(extra) changed files, without a diff" : "and \(extra) more without a diff").padding(.top, 4) }
                if !checkpoints.isEmpty { checkpointList(messages) }
            }
        }
        .task(id: "\(session.id)-\(messages.count)") {
            diff = try? await hub.client.sessionDiff(session.id)
            checkpoints = ((try? await hub.client.checkpoints(session.id)) ?? []).sorted { $0.createdAt > $1.createdAt }
        }
        .sheet(item: $openFile) { f in diffSheet(f) }
        .sheet(item: $restore) { cp in
            RestoreSheet(session: session, hub: hub, checkpoint: cp, label: SessionPanel.checkpointLabel(cp, messages)).presentationDetents([.medium])
        }
    }

    private func value(_ files: [DiffFile], _ extra: Int) -> String {
        if diff?.offline == true { return "Device offline" }
        if !files.isEmpty {
            let added = files.reduce(0) { $0 + $1.added }
            let removed = files.reduce(0) { $0 + $1.removed }
            return "+\(added) \u{2212}\(removed)"
        }
        return extra > 0 ? "\(extra) files" : "None"
    }

    private func diffSheet(_ f: DiffFile) -> some View {
        NavigationStack {
            ScrollView { DiffView(lines: f.lines, path: f.path).padding(14) }
                .background(Tone.bg)
                .navigationTitle(f.path.split(separator: "/").last.map(String.init) ?? f.path)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { openFile = nil } } }
        }
        .environment(hub.chat(session.id))
    }

    private func fileRow(_ f: DiffFile) -> some View {
        var parts = f.path.split(separator: "/").map(String.init)
        let name = parts.popLast() ?? f.path
        let dir = parts.suffix(2).joined(separator: "/")
        let path = Text(dir.isEmpty ? "" : dir + "/").foregroundStyle(Tone.fg3) + Text(name).foregroundStyle(Tone.fg)
        let counts = Text("+\(f.added)").foregroundStyle(Tone.ok) + Text(" \u{2212}\(f.removed)").foregroundStyle(Tone.fault)
        return Button { openFile = f } label: {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                path.font(.mono(12)).lineLimit(1).truncationMode(.head).frame(maxWidth: .infinity, alignment: .leading)
                counts.font(.mono(11.5)).monospacedDigit()
            }
            .padding(.vertical, 6).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("panel-change:\(f.path)")
    }

    private func checkpointList(_ messages: [Message]) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Rectangle().fill(Tone.rule).frame(height: 1).padding(.vertical, 8)
            Text("Checkpoints").font(.sans(12)).foregroundStyle(Tone.fg3).padding(.bottom, 2)
            ForEach(checkpoints) { cp in
                let words = Text(SessionPanel.checkpointLabel(cp, messages) + ", ").foregroundStyle(Tone.fg) + Text(shortTime(cp.createdAt)).foregroundStyle(Tone.fg3)
                HStack(spacing: 8) {
                    words.font(.sans(13)).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
                    Button("Restore") { restore = cp }
                        .font(.sans(12.5, .medium)).foregroundStyle(Tone.signal)
                        .accessibilityIdentifier("panel-restore:\(cp.id)")
                }
                .padding(.vertical, 5)
            }
        }
    }
}

/// web's Restore dialog: messages after the checkpoint leave; "Restore files too" puts the files back.
private struct RestoreSheet: View {
    let session: Session
    let hub: HubModel
    let checkpoint: Checkpoint
    let label: String
    @State private var files = true
    @State private var busy = false
    @State private var failed: String?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let what = checkpoint.files > 0 ? "the \(checkpoint.files) changed files" : "the files"
        NavigationStack {
            Form {
                Section {
                    Text("\(label). Messages after this point leave the session.").font(.sans(14)).foregroundStyle(Tone.fg2)
                    Toggle(isOn: $files) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Restore files too").font(.sans(14))
                            Text("Put \(what) back as they were.").font(.sans(12)).foregroundStyle(Tone.fg3)
                        }
                    }
                    .tint(Tone.signal)
                } footer: {
                    if let failed { Text(failed).foregroundStyle(Tone.fault) }
                }
                Section {
                    Button(busy ? "Restoring" : "Restore", role: .destructive) { Task { await run() } }
                        .disabled(busy)
                        .accessibilityIdentifier("panel-restore-confirm")
                }
            }
            .navigationTitle("Restore to \(shortTime(checkpoint.createdAt))?")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
        }
    }

    private func run() async {
        busy = true
        defer { busy = false }
        do {
            // keeps the prompt the checkpoint was taken at; with files, the hub restores this checkpoint
            let s = try await hub.client.rewind(session.id, seq: checkpoint.seq, restoreFiles: files)
            hub.apply(.sessionUpdated(s))
            await hub.chat(session.id).reload()
            dismiss()
        } catch {
            failed = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }
}

// MARK: Connectors

private struct ConnectorsCard: View {
    let session: Session
    let hub: HubModel
    let manage: () -> Void
    @State private var servers: [McpServer]?
    @State private var failed: String?
    @State private var busy: String?

    var body: some View {
        let off = SessionPanel.mcpOff(session)
        VStack(alignment: .leading, spacing: 8) {
            CardHead(title: "Connectors", value: value(off))
            CardBox {
                if let failed, servers == nil { quiet("Could not load the servers. \(failed)") }
                if servers?.isEmpty == true { quiet("No MCP servers yet. Add one to give agents tools such as your notes or GitHub.") }
                ForEach(servers ?? []) { st in row(st, off) }
                Button("Manage connectors", action: manage)
                    .font(.sans(13, .medium)).foregroundStyle(Tone.signal).padding(.top, 8)
            }
        }
        .task(id: session.id) {
            do { servers = try await hub.client.mcpStatus() } catch { failed = error.localizedDescription }
        }
    }

    private func value(_ off: [String]) -> String {
        guard let servers else { return failed == nil ? "" : "Not loaded" }
        if servers.isEmpty { return "None" }
        let here = servers.filter { $0.status == "connected" && !off.contains($0.name) }
        return "\(here.count) connected"
    }

    private func row(_ st: McpServer, _ off: [String]) -> some View {
        let usable = st.status != "disabled" && st.enabled
        let on = usable && !off.contains(st.name)
        let tools = st.tools == 1 ? "1 tool" : "\(st.tools) tools"
        let detail = st.status == "connected" ? tools : st.auth == "needs-auth" ? "needs sign-in" : st.status
        let binding = Binding(get: { on }, set: { v in toggle(st.name, v, off) })
        return HStack(spacing: 8) {
            VStack(alignment: .leading, spacing: 1) {
                Text(st.name).font(.mono(12.5)).foregroundStyle(on ? Tone.fg : Tone.fg3).lineLimit(1)
                Text(detail).font(.sans(12)).foregroundStyle(st.status == "failed" ? Tone.fault : Tone.fg3).lineLimit(1)
            }
            Spacer(minLength: 6)
            Toggle("\(st.name) in this session", isOn: binding).labelsHidden().tint(Tone.signal).controlSize(.mini)
                .disabled(!usable || busy == st.name)
        }
        .padding(.vertical, 4)
        .accessibilityIdentifier("panel-mcp:\(st.name)")
    }

    private func toggle(_ name: String, _ on: Bool, _ off: [String]) {
        busy = name
        var p = SessionPatch()
        p.mcpOff = SessionPanel.mcpOff(off, name, on: on) ?? []
        Task {
            await hub.update(session.id, p)
            busy = nil
        }
    }
}

// MARK: Memory used

private struct MemoryUsedCard: View {
    let session: Session
    let hub: HubModel
    let edit: () -> Void
    @State private var all: [MemoryEntry] = []

    var body: some View {
        let messages = hub.chat(session.id).transcript.messages
        let used = SessionPanel.memoryUsed(all, messages: messages, sessionId: session.id)
        VStack(alignment: .leading, spacing: 8) {
            if !used.isEmpty {
                CardHead(title: "Memory used", value: "\(used.count)")
                CardBox {
                    ForEach(used) { m in quote(m) }
                    Button("Edit memory", action: edit)
                        .font(.sans(13, .medium)).foregroundStyle(Tone.signal).padding(.top, 4)
                }
            }
        }
        .task(id: "\(session.id)-\(messages.count)") { all = (try? await hub.client.memories(limit: 500)) ?? all }
    }

    private func quote(_ m: MemoryEntry) -> some View {
        let uses = m.useCount == 1 ? "used once" : "used \(m.useCount) times"
        let cite = m.sourceSessionId == session.id ? "Learned here" : "\(m.kind.rawValue), \(uses)"
        return HStack(alignment: .top, spacing: 10) {
            Rectangle().fill(Tone.rule).frame(width: 2)
            VStack(alignment: .leading, spacing: 3) {
                Text(m.content).font(.sans(13)).foregroundStyle(Tone.fg).fixedSize(horizontal: false, vertical: true)
                Text(cite).font(.sans(11.5)).foregroundStyle(Tone.fg3)
            }
        }
        .padding(.bottom, 10)
    }
}
