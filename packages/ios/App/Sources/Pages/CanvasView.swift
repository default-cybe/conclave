import ConclaveKit
import SwiftUI

/// Canvas (Android CanvasScreens, web features/canvas): programs by folder, your workflows, the
/// library's and recent runs. One opens as its graph: block cards in statement order under phase
/// headers, lit by the run. A program edits here (blocks added, set, wired, renamed, removed; the hub
/// writes the .flow.ts file); a workflow edits on the web.
struct CanvasView: View {
    let hub: HubModel
    @State private var files: [CanvasWords.File]?
    @State private var queue: [CanvasQueuedRun] = []
    @State private var error: String?
    @State private var line: String?
    /// The open file; the sidebar's Canvas mode opens one here too.
    @Binding var open: CanvasWords.File?
    @State private var creating = false
    /// New in folder: the sheet, and the computer and folder picked in it.
    @State fileprivate var picking = false
    @State fileprivate var pickDevice = ""
    @State fileprivate var pickCwd = ""

    var body: some View {
        if let f = open {
            CanvasGraphView(hub: hub, file: f) { open = nil }.id(f.id)
        } else {
            list
        }
    }

    private var list: some View {
        Page(title: "Canvas", sub: "Programs and workflows as their blocks, with their runs.") {
            // a member's programs live in a folder on a computer of their own, so their New asks for one
            Button(creating ? "Making" : "New") { if hub.me?.isMember == true { picking = true } else { Task { await newProgram() } } }
                .buttonStyle(CVButton(look: .solid, height: 32)).disabled(creating)
                .accessibilityIdentifier("canvas-new")
        } content: {
            if let error { ErrorBox(message: error) { Task { await load() } } }
            if let line { Text(line).font(.sans(12.5)).foregroundStyle(Tone.fg2) }
            // one file runs at a time; the rest wait here until the last ends
            if !queue.isEmpty {
                CardSection(title: "Waiting to run") {
                    ForEach(queue) { q in
                        CardRow(label: q.title, detail: q.kind == "program" ? "Program" : "Workflow") {
                            Button("Cancel") { Task { await cancel(q) } }.buttonStyle(CVButton(look: .quietFault, height: 30))
                        }
                    }
                }
            }
            if let files {
                if files.isEmpty { EmptyLine(text: "No workflows yet.") }
                ForEach(CanvasWords.groups(files), id: \.0) { group, rows in
                    CardSection(title: group) {
                        ForEach(rows) { f in
                            Button { open = f } label: {
                                HStack(spacing: 10) {
                                    Image(systemName: f.isProgram ? "doc.text" : f.runId == nil ? "square.grid.3x1.below.line.grid.1x2" : "play.circle").foregroundStyle(Tone.fg3).frame(width: 20)
                                    Text(f.title).font(.sans(14)).foregroundStyle(Tone.fg).lineLimit(1)
                                    Spacer(minLength: 8)
                                    if f.live { Text("running").font(.sans(12)).foregroundStyle(Tone.signal) }
                                    if f.failed { Text("failed").font(.sans(12)).foregroundStyle(Tone.fault) }
                                    Image(systemName: "chevron.right").font(.system(size: 11, weight: .semibold)).foregroundStyle(Tone.fg3)
                                }
                                .padding(.horizontal, 14).frame(minHeight: 44).contentShape(Rectangle())
                            }
                            .buttonStyle(QuietPress(radius: 0))
                            .accessibilityIdentifier("canvas-\(f.id)")
                        }
                    }
                }
            } else if error == nil {
                LoadingLine()
            }
        }
        .refreshable { await load() }
        .sheet(isPresented: $picking) { folderSheet }
        // again once the sessions arrive: programs are read through each folder's newest session, and a
        // Canvas opened at launch (run 46180853271) read none
        .task(id: CanvasWords.folderSessions(hub.sessions).map(\.id)) { await load() }
    }

    /// Programs first, by folder, read through each folder's newest Code session (a folder that does
    /// not answer is left out, never an error); then workflows and recent runs.
    static func files(_ hub: HubModel) async throws -> [CanvasWords.File] {
        async let lib = hub.client.workflows()
        async let runs = hub.client.workflowRuns()
        var programs: [CanvasWords.File] = []
        for s in CanvasWords.folderSessions(hub.sessions) {
            for f in (try? await hub.client.flows(s.id)) ?? [] { programs.append(CanvasWords.program(f.name, in: s)) }
        }
        return programs + CanvasWords.files(try await lib, runs: try await runs)
    }

    private func load() async {
        do {
            files = try await Self.files(hub)
            queue = (try? await hub.client.canvasQueue()) ?? []
            error = nil
        } catch {
            if error is CancellationError { return }
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }
}

extension CanvasView {
    /// Canvas's New: a blank program in the owner's Canvas folder on the hub, opened at once. A member's
    /// programs live on a computer of their own (the hub answers 400), which the web's New picks.
    fileprivate func newProgram(device: String? = nil, cwd: String? = nil) async {
        creating = true
        defer { creating = false }
        do {
            let made = try await hub.client.newCanvasProgram(device: device, cwd: cwd)
            let name = made.view?.name ?? "untitled"
            picking = false
            open = CanvasWords.program(name, sessionId: made.sessionId, cwd: made.cwd)
            line = nil
        } catch let e as ConclaveAPIError where e.status == 400 && device == nil {
            picking = true
        } catch {
            line = "Could not make one. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }

    /// New in folder (web NewFile.tsx): a computer of yours and a folder on it; the program is
    /// flows/untitled-N.flow.ts there.
    fileprivate var folderSheet: some View {
        NavigationStack {
            Form {
                Section { Text("flows/untitled-N.flow.ts in the folder you pick, on a computer you paired.").font(.sans(13)).foregroundStyle(Tone.fg2) }
                Section("Computer") {
                    Picker("Computer", selection: $pickDevice) {
                        ForEach(hub.devices.filter { $0.id != "local" || hub.me?.isMember != true }) { d in Text(d.id == "local" ? "The hub" : d.name).tag(d.id) }
                    }
                }
                if !pickDevice.isEmpty {
                    Section("Folder") {
                        NavigationLink(pickCwd.isEmpty ? "Choose a folder" : pickCwd) {
                            FolderBrowser(client: hub.client, device: pickDevice, start: nil) { pickCwd = $0 }
                        }
                    }
                }
                if let line { Section { Text(line).foregroundStyle(Tone.fault) } }
            }
            .navigationTitle("New program in a folder").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { picking = false } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(creating ? "Making" : "Create") { Task { await newProgram(device: pickDevice, cwd: pickCwd) } }
                        .disabled(creating || pickDevice.isEmpty || pickCwd.isEmpty)
                }
            }
        }
        .onAppear { if pickDevice.isEmpty { pickDevice = hub.devices.first { $0.id != "local" && $0.online }?.id ?? "" } }
    }

    fileprivate func cancel(_ q: CanvasQueuedRun) async {
        do { try await hub.client.cancelCanvasRun(q.id); queue.removeAll { $0.id == q.id } } catch { line = error.localizedDescription }
    }
}

/// One workflow's graph, or one run's lit by its calls, or a program with its editor.
private struct CanvasGraphView: View {
    let hub: HubModel
    let file: CanvasWords.File
    let back: () -> Void
    @State private var view: WorkflowGraphView?
    @State private var flow: FlowView?
    @State private var calls: [WorkflowCall] = []
    @State private var error: String?
    @State private var line: String?
    @State private var busy = false
    /// Editing a program: the block catalog, the open block, the versions Undo goes back through, and
    /// Saving / Saved / Not saved.
    @State private var catalog: [FlowBlockSpec] = []
    @State private var editing: String?
    @State private var undo: [String] = []
    @State private var saving: String?
    /// Rename the program's file (web CanvasPage rename): a name, then back to Canvas under it.
    @State private var renaming = false
    @State private var newName = ""
    /// A workflow's agent step open for editing.
    @State private var wfEditing: String?

    private var graph: WorkflowGraph? { flow?.graph ?? view?.graph }
    private var flowLive: Bool { flow?.lastRun?.live ?? false }

    var body: some View {
        Page(title: file.title, sub: file.isProgram ? flow?.path : file.runId == nil ? "Workflow" : "Run") {
            HStack(spacing: 8) {
                if file.isProgram {
                    if flowLive { Button("Stop") { Task { await stop() } }.buttonStyle(CVButton(look: .quietFault, height: 32)).disabled(busy) }
                    else { Button("Run") { Task { await run() } }.buttonStyle(CVButton(look: .solid, height: 32)).disabled(busy) }
                } else if file.runId == nil {
                    Button("Run") { Task { await run() } }.buttonStyle(CVButton(look: .solid, height: 32)).disabled(busy)
                }
                Button(action: back) { Label("Canvas", systemImage: "chevron.left") }.buttonStyle(CVButton(look: .quiet, height: 32))
            }
        } content: {
            if file.isProgram, flow != nil { editBar }
            if let error { ErrorBox(message: error) { Task { await load() } } }
            if let line { Text(line).font(.sans(12.5)).foregroundStyle(Tone.fg2) }
            if let g = graph {
                if let e = g.error { Text(e).font(.mono(12.5)).foregroundStyle(Tone.fault) }
                if let r = view?.readOnly { Text(r).font(.sans(12.5)).foregroundStyle(Tone.fg3) }
                // each block lit by its own calls (Android nodeRuns), or by a program run's node answers
                let runs = file.isProgram ? CanvasWords.programRuns(g, flow?.lastRun) : file.runId == nil ? [:] : CanvasWords.nodeRuns(g, calls)
                if let out = flow?.lastRun?.output, !out.isEmpty, !flowLive {
                    Text(out).font(.mono(12)).foregroundStyle(Tone.fg2).lineLimit(6)
                        .padding(10).frame(maxWidth: .infinity, alignment: .leading).panel(Tone.sunk, radius: Radius.r2, border: Tone.rule)
                }
                if file.isProgram, g.nodes.isEmpty, g.error == nil { EmptyLine(text: "No blocks yet. Add one to start.") }
                ForEach(Array(CanvasWords.sections(g).enumerated()), id: \.offset) { _, s in
                    CardSection(title: s.0 ?? "Start") {
                        ForEach(s.1) { n in
                            if file.isProgram {
                                // a tap opens the block's inspector; not while it runs, the file is in use
                                Button { editing = n.id } label: { block(n, runs[n.id]).contentShape(Rectangle()) }
                                    .buttonStyle(QuietPress(radius: 0)).disabled(flowLive)
                                    .accessibilityIdentifier("block-\(n.id)")
                            } else if file.runId == nil, view?.editable == true, n.kind == "agent" {
                                // a workflow's agent step edits too: its label, model, agent and prompt
                                Button { wfEditing = n.id } label: { block(n, runs[n.id]).contentShape(Rectangle()) }
                                    .buttonStyle(QuietPress(radius: 0)).accessibilityIdentifier("step-\(n.id)")
                            } else {
                                block(n, runs[n.id])
                            }
                        }
                    }
                }
            } else if error == nil {
                LoadingLine()
            }
        }
        // a run reads again on each workflow.* event (hub.workflowTick), as the run page does
        .task(id: file.runId == nil ? 0 : hub.workflowTick) { await load() }
        .task { if file.isProgram { catalog = (try? await hub.client.flowBlocks()) ?? [] } }
        .sheet(isPresented: Binding(get: { wfEditing != nil }, set: { if !$0 { wfEditing = nil } })) {
            if let id = wfEditing, let n = view?.graph.nodes.first(where: { $0.id == id }) {
                WorkflowStepSheet(node: n, models: hub.models, agents: hub.agents, saving: saving) { field, value, part in await editStep(id, field, value, part) }
                    .presentationDetents([.large])
            }
        }
        .alert("Rename the program", isPresented: $renaming) {
            TextField("Name", text: $newName).textInputAutocapitalization(.never).autocorrectionDisabled()
            Button("Rename") { Task { await rename() } }
            Button("Cancel", role: .cancel) {}
        } message: { Text("Its file becomes flows/<name>.flow.ts in the same folder.") }
        .sheet(isPresented: Binding(get: { editing != nil }, set: { if !$0 { editing = nil } })) {
            if let id = editing, let g = flow?.graph, let n = g.nodes.first(where: { $0.id == id }) {
                CanvasBlockSheet(node: n, spec: catalog.first { $0.block == n.block }, catalog: catalog,
                                 sources: CanvasWords.wireSources(g, before: id), live: flow?.lastRun?.nodes[id], saving: saving,
                                 apply: { await apply($0) }, duplicate: { await duplicate(n) })
                    .presentationDetents([.large])
            }
        }
        // a program's run has no events: read it every 2 s while it runs (Android POLL_MS)
        .task(id: flowLive) {
            while flowLive, !Task.isCancelled {
                try? await Task.sleep(for: .seconds(2))
                await load()
            }
        }
    }

    private func rename() async {
        let to = newName.trimmingCharacters(in: .whitespaces)
        guard let sid = file.sessionId, let from = flow?.name, !to.isEmpty, to != from else { return }
        busy = true
        defer { busy = false }
        do {
            _ = try await hub.client.renameFlow(sid, from, to: to)
            // the file's name is its id: Canvas reads the list again and shows it under the new one
            back()
        } catch {
            line = "Could not rename it. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }

    /// Add block (at the end), Undo and the save state, over a program's blocks.
    private var editBar: some View {
        HStack(spacing: 8) {
            if !catalog.isEmpty {
                Menu {
                    ForEach(CanvasWords.families(catalog), id: \.0) { family, specs in
                        Section(family) {
                            ForEach(specs) { s in
                                Button(s.title) { Task { await apply(.insert(block: s.block, after: flow?.graph.nodes.last(where: { $0.fn != true })?.id)) } }
                            }
                        }
                    }
                } label: {
                    Label("Add block", systemImage: "plus")
                }
                .buttonStyle(CVButton(look: .outline, height: 32))
                .disabled(flowLive || busy)
                .accessibilityIdentifier("canvas-add")
            }
            if !undo.isEmpty {
                Button("Undo") { Task { await undoLast() } }.buttonStyle(CVButton(look: .quiet, height: 32)).disabled(flowLive || busy)
            }
            Button("Rename") { newName = flow?.name ?? ""; renaming = true }
                .buttonStyle(CVButton(look: .quiet, height: 32)).disabled(flowLive || busy)
            Spacer()
            if let saving { Text(saving).font(.sans(12)).foregroundStyle(saving.hasPrefix("Not") ? Tone.fault : Tone.fg3).lineLimit(2) }
        }
    }

    private func block(_ n: GraphNode, _ r: CanvasWords.NodeRun?) -> some View {
        let w = CanvasWords.word(r?.state ?? "")
        return VStack(alignment: .leading, spacing: 3) {
            HStack(spacing: 10) {
                // a program's block says what it is (Call AI), not its kind ("block") on every row
                Text(catalog.first { $0.block == n.block }?.title ?? n.kind).font(.mono(11)).foregroundStyle(Tone.fg3).lineLimit(1).frame(width: 64, alignment: .leading)
                Text(n.label.isEmpty ? n.id : n.label).font(.sans(14)).foregroundStyle(Tone.fg).lineLimit(2)
                Spacer(minLength: 6)
                if !w.0.isEmpty { Text(w.0).font(.sans(12)).foregroundStyle(tone(w.1)) }
            }
            if let e = r?.error { Text(e).font(.sans(12)).foregroundStyle(Tone.fault).lineLimit(3).padding(.leading, 74) }
            else if let v = r?.value { Text(v).font(.sans(12)).foregroundStyle(Tone.fg3).lineLimit(2).padding(.leading, 74) }
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
    }

    private func tone(_ t: String) -> Color {
        switch t {
        case "signal": Tone.signal
        case "warn": Tone.warn
        case "ok": Tone.ok
        case "fault": Tone.fault
        default: Tone.fg3
        }
    }

    private func run() async {
        busy = true
        defer { busy = false }
        do {
            if let sid = file.sessionId {
                _ = try await hub.client.runFlow(sid, file.workflowId)
                line = nil
                await load()
            } else {
                // a workflow waits in the hub's Canvas queue when another file runs
                try await hub.client.queueWorkflowRun(file.workflowId)
                line = "Started. It shows under Recent runs, or waits in the queue while another file runs."
            }
        } catch { line = "Did not start. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription) }
    }

    private func stop() async {
        guard let sid = file.sessionId else { return }
        busy = true
        defer { busy = false }
        do { try await hub.client.stopFlow(sid, file.workflowId); await load() } catch { line = error.localizedDescription }
    }

    /// One edit: the hub writes the file and answers with it. A file changed elsewhere (409) is read
    /// again, and the edit is not retried on the new version.
    private func apply(_ op: FlowOp) async {
        guard let sid = file.sessionId, let base = flow?.sha else { return }
        busy = true
        saving = "Saving"
        defer { busy = false }
        do {
            let r = try await hub.client.editFlow(sid, file.workflowId, op, baseSha: base)
            undo.append(base)
            show(r.view)
            if case .insert = op { editing = r.nodeId }
            if case .rename = op, let id = r.nodeId { editing = id }
            saving = "Saved"
        } catch let e as ConclaveAPIError where e.status == 409 {
            await load()
            undo = []
            saving = "Not saved: the file changed on disk, so Canvas read it again"
        } catch {
            saving = "Not saved: " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }

    /// One field of a workflow step, written into the script (POST workflows/:id/graph/edit).
    private func editStep(_ id: String, _ field: String, _ value: String, _ part: Int?) async {
        guard let base = view?.sha, !base.isEmpty else { return }
        busy = true
        saving = "Saving"
        defer { busy = false }
        do {
            let r = try await hub.client.editWorkflowGraph(file.workflowId, nodeId: id, field: field, value: value, part: part, baseSha: base)
            view = r.view
            saving = "Saved"
        } catch let e as ConclaveAPIError where e.status == 409 {
            await load()
            saving = "Not saved: the script changed, so Canvas read it again"
        } catch {
            saving = "Not saved: " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }

    /// Duplicate (web copy and paste of one block): a new block of the same kind under this one, then
    /// its settings and wires. One Undo takes back the whole duplicate.
    private func duplicate(_ n: GraphNode) async {
        guard let sid = file.sessionId, let base = flow?.sha, let block = n.block else { return }
        busy = true
        saving = "Saving"
        defer { busy = false }
        do {
            let made = try await hub.client.editFlow(sid, file.workflowId, .insert(block: block, after: n.id), baseSha: base)
            var sha = made.view.sha
            show(made.view)
            if let id = made.nodeId, let ops = CanvasWords.duplicateOps(n, newId: id) {
                for op in ops {
                    let r = try await hub.client.editFlow(sid, file.workflowId, op, baseSha: sha)
                    sha = r.view.sha
                    show(r.view)
                }
            }
            undo.append(base)
            editing = made.nodeId
            saving = "Saved"
        } catch {
            await load()
            saving = "Not saved: " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }

    private func undoLast() async {
        guard let sid = file.sessionId, let base = flow?.sha, let back = undo.last else { return }
        busy = true
        defer { busy = false }
        do {
            let r = try await hub.client.restoreFlow(sid, file.workflowId, sha: back, baseSha: base)
            undo.removeLast()
            show(r.view)
            saving = "Saved"
        } catch {
            if (error as? ConclaveAPIError)?.status == 409 { await load(); undo = [] }
            saving = "Not saved: " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }

    /// The file as an edit left it; the last run stays when the answer leaves it out.
    private func show(_ v: FlowView) {
        var v = v
        if v.lastRun == nil { v.lastRun = flow?.lastRun }
        flow = v
    }

    private func load() async {
        do {
            if let sid = file.sessionId {
                flow = try await hub.client.flowGraph(sid, file.workflowId)
            } else if let run = file.runId {
                view = try await hub.client.workflowRunGraph(run)
                calls = (try? await hub.client.workflowRun(run))?.calls ?? []
            } else {
                view = try await hub.client.workflowGraph(file.workflowId)
            }
            error = nil
        } catch {
            if error is CancellationError { return }
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }
}
