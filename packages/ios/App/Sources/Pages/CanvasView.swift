import ConclaveKit
import SwiftUI

/// Canvas (Android CanvasScreens, web features/canvas): programs by folder, your workflows, the
/// library's and recent runs. One opens as its graph: block cards in statement order under phase
/// headers, lit by the run; on an iPad's full width, the free graph canvas (GraphCanvasView). A program
/// edits here (blocks added, set, wired, renamed, removed; the hub writes the .flow.ts file), and a
/// workflow of yours its steps; Ask the agent edits either file in a Code session.
struct CanvasView: View {
    let hub: HubModel
    @State private var files: [CanvasWords.File]?
    @State private var queue: [CanvasQueuedRun] = []
    @State private var error: String?
    @State private var line: String?
    /// The open file; the sidebar's Canvas mode opens one here too.
    @Binding var open: CanvasWords.File?
    /// Ask the agent's Open the session.
    var openSession: (String) -> Void = { _ in }
    @State private var creating = false
    /// New in folder: the sheet, and the computer and folder picked in it.
    @State fileprivate var picking = false
    @State fileprivate var pickDevice = ""
    @State fileprivate var pickCwd = ""
    /// Copied blocks; kept here so they paste into another program.
    @State private var clip: CanvasWords.Clip?

    var body: some View {
        if let f = open {
            CanvasGraphView(hub: hub, file: f, clip: $clip, openSession: openSession) { open = nil }.id(f.id)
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
        // one row per id: the lists' ForEach traps on a repeated one (a workflow id from two sources)
        var seen = Set<String>()
        return (programs + CanvasWords.files(try await lib, runs: try await runs)).filter { seen.insert($0.id).inserted }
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
    @Binding var clip: CanvasWords.Clip?
    let openSession: (String) -> Void
    let back: () -> Void
    @State private var view: WorkflowGraphView?
    /// A failed block's Ask the agent (web AgentPanel): the sheet, its words, and a send on its way.
    @State private var asking = false
    @State private var askText = ""
    @State private var askBusy = false
    /// The failed block last tapped: its Re-run and Ask the agent show, not only the first one's.
    @State private var failedPick: String?
    /// Select: blocks picked for Copy or Delete (web canvas multi-select).
    @State private var selecting = false
    @State private var picked: Set<String> = []
    @State private var confirmDelete = false
    @State private var flow: FlowView?
    @State private var calls: [WorkflowCall] = []
    @State private var error: String?
    @State private var line: String?
    @State private var busy = false
    /// Editing a program: the block catalog, the open block, and Saving / Saved / Not saved.
    @State private var catalog: [FlowBlockSpec] = []
    @State private var editing: String?
    @State private var saving: String?
    /// Rename the program's file (web CanvasPage rename): a name, then back to Canvas under it.
    @State private var renaming = false
    @State private var newName = ""
    /// A workflow's agent step open for editing.
    @State private var wfEditing: String?
    /// The free canvas's positions (the hub's layout with each drag over it) and the steps Undo goes back
    /// through: file versions, with the positions an insert or remove moved, and drags.
    @State private var ed = CanvasEdits()
    /// The layout PUTs, one at a time and the newest waiting map only.
    @State private var layoutSaver = SerialSave<[String: GraphPoint]>()
    /// A workflow's script path (Ask the agent works in its folder) and the Code session it started.
    @State private var wfPath: String?
    @State private var agentSid: String?
    @Environment(\.horizontalSizeClass) private var sizeClass

    private var graph: WorkflowGraph? { flow?.graph ?? view?.graph }
    private var flowLive: Bool { flow?.lastRun?.live ?? false }
    /// Ask the agent: a program, or a workflow of yours (web: view.editable).
    private var canAsk: Bool { file.isProgram || (file.runId == nil && view?.editable == true) }
    /// The file Ask the agent names, and the key its session is kept under (web agentSessionOf).
    private var agentFile: String { file.isProgram ? "flows/\(flow?.name ?? file.workflowId).flow.ts" : wfPath ?? file.workflowId }
    /// Each block's state: a program's last run, or the calls of a run (a workflow of yours: its last run).
    private var runs: [String: CanvasWords.NodeRun] {
        guard let g = graph else { return [:] }
        return file.isProgram ? CanvasWords.programRuns(g, flow?.lastRun) : CanvasWords.nodeRuns(g, calls)
    }
    /// Send waits for the script's folder as the file is now (after Duplicate, the copy's).
    private var askReady: Bool { CanvasWords.askReady(program: file.isProgram, path: wfPath) }

    var body: some View {
        Group {
            if sizeClass == .compact { listPage } else { canvasPage }
        }
        // a run reads again on each workflow.* event (hub.workflowTick), as the run page does
        .task(id: file.runId == nil ? 0 : hub.workflowTick) { await load() }
        .task { if file.isProgram { catalog = (try? await hub.client.flowBlocks()) ?? [] } }
        .sheet(isPresented: $asking) { askSheet }
        .sheet(isPresented: Binding(get: { wfEditing != nil }, set: { if !$0 { wfEditing = nil } })) {
            if let id = wfEditing, let n = view?.graph.nodes.first(where: { $0.id == id }) {
                WorkflowStepSheet(node: n, models: hub.models, agents: hub.agents, saving: saving,
                                  save: { field, value, part in await editStep(id, field, value, part) },
                                  addBelow: { kind in await addStep(kind, after: id) },
                                  remove: { await removeStep(id) })
                    .presentationDetents([.large])
            }
        }
        .confirmationDialog("Delete \(Self.blocks(picked.count))?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("Delete", role: .destructive) { Task { await deletePicked() } }
        } message: { Text("Undo puts them back.") }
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

    /// The iPad's Canvas (web Canvas mode): the bars and notes above, the free graph canvas filling the rest.
    private var canvasPage: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(file.title).font(.sans(20, .semibold)).foregroundStyle(Tone.fg).accessibilityAddTraits(.isHeader)
                    if let sub = pageSub { Text(sub).font(.sans(13)).foregroundStyle(Tone.fg3) }
                }
                Spacer(minLength: 0)
                headerButtons
            }
            .padding(.horizontal, 24).padding(.top, 20)
            VStack(alignment: .leading, spacing: 10) { notes(canvas: true) }.padding(.horizontal, 24)
            if let g = graph {
                let rs = runs
                GraphCanvasView(graph: g, runs: rs, saved: ed.positions, kindWord: kindWord, selected: editing ?? wfEditing ?? failedPick,
                                focus: CanvasWords.firstFailed(g, rs)?.node.id ?? rs.first { $0.value.state == "running" }?.key,
                                picked: selecting ? picked : nil, tap: { tapNode($0, rs) }, tag: { nodeTag($0, rs) }, onMove: movable ? { id, p in move(id, p) } : nil)
                    .overlay(Rectangle().frame(height: 1).foregroundStyle(Tone.rule), alignment: .top)
            } else {
                Spacer()
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(Tone.bg.ignoresSafeArea())
        .navigationBarTitleDisplayMode(.inline)
    }

    private var pageSub: String? { file.isProgram ? flow?.path : file.runId == nil ? "Workflow" : "Run" }
    /// Blocks move on a program that is not running, and on a workflow of yours; a run stays as laid out.
    private var movable: Bool { file.isProgram ? !flowLive && !selecting : file.runId == nil && view?.editable == true }

    /// A tap on the canvas does what a tap on the list's row does.
    private func tapNode(_ id: String, _ runs: [String: CanvasWords.NodeRun]) {
        guard let n = graph?.nodes.first(where: { $0.id == id }) else { return }
        if file.isProgram { if !flowLive { tapBlock(id) } }
        else if file.runId == nil, view?.editable == true, n.fn != true {
            // a failed step of yours also picks the failed card's step
            if runs[id]?.state == "failed" { failedPick = id }
            wfEditing = id
        }
        else if runs[id]?.state == "failed" { failedPick = id }
    }

    private func nodeTag(_ n: GraphNode, _ runs: [String: CanvasWords.NodeRun]) -> String {
        if file.isProgram { return "block-\(n.id)" }
        if file.runId == nil, view?.editable == true, n.fn != true { return "step-\(n.id)" }
        return runs[n.id]?.state == "failed" ? "failed-\(n.id)" : "gnode-\(n.id)"
    }

    private func kindWord(_ n: GraphNode) -> String { catalog.first { $0.block == n.block }?.title ?? n.kind }

    /// A dragged block: shown where it was let go, then the whole map saved; one Undo puts it back.
    private func move(_ id: String, _ p: GraphPoint) { saveLayout(ed.moved(id, to: p)) }

    /// The whole map to the file's layout (PUT graph/layout), through the one saver: a slow PUT can
    /// never land after a newer drag's.
    private func saveLayout(_ m: [String: GraphPoint]) {
        let client = hub.client, sid = file.sessionId, name = file.workflowId, saver = layoutSaver
        Task {
            do {
                try await saver.save(m) { m in
                    if let sid { try await client.saveFlowLayout(sid, name, m) } else { try await client.saveWorkflowLayout(name, m) }
                }
            } catch { saving = "Not saved: " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription) }
        }
    }

    private var listPage: some View {
        Page(title: file.title, sub: pageSub) {
            headerButtons
        } content: {
            notes(canvas: false)
            if let g = graph {
                // the run map once per render, not once per row
                let rs = runs
                ForEach(Array(CanvasWords.sections(g).enumerated()), id: \.offset) { _, s in
                    CardSection(title: s.0 ?? "Start") {
                        ForEach(s.1) { n in
                            if file.isProgram {
                                // a tap opens the block's inspector, or picks it while selecting; not while it runs
                                Button { tapBlock(n.id) } label: { block(n, rs[n.id], picked: selecting ? picked.contains(n.id) : nil).contentShape(Rectangle()) }
                                    .buttonStyle(QuietPress(radius: 0)).disabled(flowLive)
                                    .accessibilityIdentifier("block-\(n.id)")
                            } else if file.runId == nil, view?.editable == true, n.fn != true {
                                // a workflow's step opens: add a step below, remove it; an agent step also edits
                                Button { tapNode(n.id, rs) } label: { block(n, rs[n.id]).contentShape(Rectangle()) }
                                    .buttonStyle(QuietPress(radius: 0)).accessibilityIdentifier("step-\(n.id)")
                            } else if rs[n.id]?.state == "failed" {
                                // a failed block of a run picks the card's block
                                Button { failedPick = n.id } label: { block(n, rs[n.id]).contentShape(Rectangle()) }
                                    .buttonStyle(QuietPress(radius: 0)).accessibilityIdentifier("failed-\(n.id)")
                            } else {
                                block(n, rs[n.id])
                            }
                        }
                    }
                }
            }
        }
    }

    /// The bars, notes and failed card over the blocks; the list adds the blocks, the iPad the canvas.
    @ViewBuilder private func notes(canvas: Bool) -> some View {
        if file.isProgram, flow != nil { editBar }
        if file.runId == nil, view?.editable == true { stepBar }
        if let error { ErrorBox(message: error) { Task { await load() } } }
        if let line { Text(line).font(.sans(12.5)).foregroundStyle(Tone.fg2) }
        if let g = graph {
            if let e = g.error { Text(e).font(.mono(12.5)).foregroundStyle(Tone.fault) }
            if let r = view?.readOnly { Text(r).font(.sans(12.5)).foregroundStyle(Tone.fg3) }
            if let out = flow?.lastRun?.output, !out.isEmpty, !flowLive {
                Text(out).font(.mono(12)).foregroundStyle(Tone.fg2).lineLimit(canvas ? 2 : 6)
                    .padding(10).frame(maxWidth: .infinity, alignment: .leading).panel(Tone.sunk, radius: Radius.r2, border: Tone.rule)
            }
            if let f = CanvasWords.firstFailed(g, runs, selected: failedPick) { failedCard(f.node, f.run) }
            if file.isProgram, g.nodes.isEmpty, g.error == nil { EmptyLine(text: "No blocks yet. Add one to start.") }
        } else if error == nil {
            LoadingLine()
        }
    }

    private var headerButtons: some View {
            HStack(spacing: 8) {
                if file.isProgram {
                    if flowLive { Button("Stop") { Task { await stop() } }.buttonStyle(CVButton(look: .quietFault, height: 32)).disabled(busy) }
                    else { Button("Run") { Task { await run() } }.buttonStyle(CVButton(look: .solid, height: 32)).disabled(busy) }
                } else if file.runId == nil {
                    // a library workflow (web CanvasPage duplicate): the copy is yours and opens under the same id
                    if let v = view, !v.editable, v.source == "builtin" || v.source == "plugin" {
                        Button("Duplicate") { Task { await duplicateFlow() } }.buttonStyle(CVButton(look: .outline, height: 32)).disabled(busy)
                            .fixedSize()
                            .accessibilityIdentifier("workflow-duplicate")
                    }
                    Button("Run") { Task { await run() } }.buttonStyle(CVButton(look: .solid, height: 32)).disabled(busy)
                }
                // a phone has no room for "Canvas" beside Duplicate and Run (it read "Duplic…" and "Can…")
                Button(action: back) {
                    if sizeClass == .compact { Image(systemName: "chevron.left") } else { Label("Canvas", systemImage: "chevron.left") }
                }
                .buttonStyle(CVButton(look: .quiet, height: 32))
                .accessibilityLabel("Canvas")
                .accessibilityIdentifier("canvas-back")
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

    static func blocks(_ n: Int) -> String { n == 1 ? "1 block" : "\(n) blocks" }

    /// A failed block (web CanvasPage inspector): its error, Re-run (a program runs the whole file; a
    /// workflow run replays from this node) and, for a program, Ask the agent.
    private func failedCard(_ n: GraphNode, _ r: CanvasWords.NodeRun) -> some View {
        let live = flowLive || busy
        return VStack(alignment: .leading, spacing: 10) {
            Text(n.label.isEmpty ? n.id : n.label).font(.sans(13, .semibold)).foregroundStyle(Tone.fg)
            Text(r.error ?? "failed").font(.mono(12)).foregroundStyle(Tone.fault).lineLimit(6).fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 8) {
                if file.isProgram {
                    Button("Re-run") { Task { await run() } }.buttonStyle(CVButton(look: .outline, height: 32)).disabled(live)
                } else if let runId = file.runId, !r.seqs.isEmpty {
                    Button("Re-run from here") { Task { await rerun(runId, r.seqs) } }.buttonStyle(CVButton(look: .outline, height: 32)).disabled(live)
                }
                if canAsk {
                    Button("Ask the agent") { askText = ""; asking = true }.buttonStyle(CVButton(look: .outline, height: 32))
                        .accessibilityIdentifier("canvas-ask")
                }
            }
        }
        .padding(14).frame(maxWidth: .infinity, alignment: .leading)
        .panel(Tone.raise, radius: Radius.r3, border: Tone.fault.opacity(0.5))
    }

    /// What Ask the agent sends with the words: the failed block (or the open one) and its error.
    private var askAbout: (node: GraphNode?, error: String?) {
        guard let g = graph else { return (nil, nil) }
        if let f = CanvasWords.firstFailed(g, runs, selected: failedPick) { return (f.node, f.run.error) }
        return (g.nodes.first { $0.id == (editing ?? wfEditing) }, nil)
    }

    /// The Code session Ask the agent sends to: a program's folder session; a workflow's own, kept per file.
    private var askSession: String? { file.sessionId ?? agentSid ?? CanvasWords.agentSession(agentFile) }

    /// Ask the agent (web AgentPanel): the words go to a Code session with the file, the block and the
    /// last error; the canvas reads the file again while it runs.
    private var askSheet: some View {
        let path = agentFile
        let about = askAbout
        return NavigationStack {
            VStack(alignment: .leading, spacing: 12) {
                Text("Say what to change, such as \u{201C}add a step that summarises the results\u{201D}. The agent edits \(path) in a Code session there, and the canvas shows the new file when it is done.")
                    .font(.sans(13)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
                Text(CanvasWords.agentWith(file: path, label: about.node.flatMap { $0.label.isEmpty ? nil : $0.label }, error: about.error != nil))
                    .font(.sans(12)).foregroundStyle(Tone.fg3).lineLimit(1)
                TextField("Ask the agent to change this file", text: $askText, axis: .vertical).lineLimit(3...8)
                    .font(.sans(14)).padding(10).panel(Tone.raise, radius: Radius.r2, border: Tone.rule2)
                    .accessibilityLabel("Ask the agent")
                    .accessibilityIdentifier("canvas-ask-text")
                if !askReady { Text("Finding the script's folder. Send waits for it.").font(.sans(12)).foregroundStyle(Tone.fg3) }
                HStack {
                    if let sid = askSession, hub.sessions.contains(where: { $0.id == sid }) {
                        Button("Open the session") { asking = false; openSession(sid) }.font(.sans(12.5)).foregroundStyle(Tone.fg3).buttonStyle(.plain)
                    }
                    Spacer()
                    Button("Send") { Task { await ask(path, about.node, about.error) } }.buttonStyle(CVButton(look: .solid, height: 32))
                        .disabled(askText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || askBusy || !askReady)
                        .accessibilityIdentifier("canvas-ask-send")
                }
                Spacer()
            }
            .padding(20)
            .navigationTitle("Ask the agent").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { asking = false } } }
        }
        .presentationDetents([.medium, .large])
        // the lookup failed or has not come back: ask for the folder again, never use an old one
        .task { if !askReady { await readWorkflow() } }
    }

    private func ask(_ path: String, _ n: GraphNode?, _ error: String?) async {
        guard askReady else { return }
        askBusy = true
        defer { askBusy = false }
        // a workflow: its own Code session in the script's folder, made on the first ask (web AgentPanel)
        var sid = askSession.flatMap { id in file.sessionId != nil || hub.sessions.contains(where: { $0.id == id }) ? id : nil }
        if sid == nil {
            guard let id = await hub.create(CreateSessionInput(cwd: CanvasWords.folderOf(wfPath), title: CanvasWords.agentTitle(path))) else {
                line = "Did not send. " + (hub.error ?? "")
                return
            }
            CanvasWords.rememberAgentSession(path, id)
            agentSid = id
            sid = id
        }
        guard let sid else { return }
        let msg = CanvasWords.agentMessage(askText, file: path, selection: n.map { [(label: $0.label, lines: "lines \($0.start) to \($0.end)")] } ?? [], error: error)
        do {
            _ = try await hub.client.send(sid, SendInput(text: msg, whenBusy: "queue"))
            asking = false
            line = "Sent. The canvas shows the new file when the agent is done."
            // the agent edits the file: read it again a few times while its turn goes on
            for _ in 0..<30 where !Task.isCancelled {
                try? await Task.sleep(for: .seconds(2))
                await load()
            }
        } catch {
            line = "Did not send. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }

    private func rerun(_ runId: String, _ seqs: [Int]) async {
        busy = true
        defer { busy = false }
        do {
            _ = try await hub.client.rerunWorkflow(runId, seqs: seqs)
            line = "Started. It shows under Recent runs."
        } catch { line = "Did not start. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription) }
    }

    private func tapBlock(_ id: String) {
        guard selecting else { failedPick = id; editing = id; return }
        if picked.contains(id) { picked.remove(id) } else { picked.insert(id) }
    }

    /// Add block (at the end), Select, Paste, Undo and the save state, over a program's blocks.
    @ViewBuilder private var editBar: some View {
        if selecting { selectBar } else { addBar }
    }

    /// Selecting: Copy and Delete over the picked blocks, and Done.
    private var selectBar: some View {
        HStack(spacing: 8) {
            Button("Copy \(picked.count)") { copyPicked() }
                .buttonStyle(CVButton(look: .outline, height: 32)).disabled(picked.isEmpty)
                .accessibilityIdentifier("canvas-copy")
            Button("Delete \(picked.count)") { confirmDelete = true }
                .buttonStyle(CVButton(look: .quietFault, height: 32)).disabled(picked.isEmpty || busy)
            Button("Done") { selecting = false; picked = [] }.buttonStyle(CVButton(look: .quiet, height: 32))
            Spacer()
            Text(picked.isEmpty ? "Tap blocks to pick them" : "\(Self.blocks(picked.count)) picked").font(.sans(12)).foregroundStyle(Tone.fg3)
        }
    }

    private var addBar: some View {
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
            if let c = clip, !c.blocks.isEmpty {
                Button("Paste \(Self.blocks(c.blocks.count))") { Task { await paste(c) } }
                    .buttonStyle(CVButton(look: .outline, height: 32)).disabled(flowLive || busy)
                    .accessibilityIdentifier("canvas-paste")
            }
            if !ed.undo.isEmpty {
                Button("Undo") { Task { await undoLast() } }.buttonStyle(CVButton(look: .quiet, height: 32)).disabled(flowLive || busy)
                    .accessibilityIdentifier("canvas-undo")
            }
            Button("Select") { selecting = true }
                .buttonStyle(CVButton(look: .quiet, height: 32)).disabled(flowLive || busy || (flow?.graph.nodes.isEmpty ?? true))
                .accessibilityIdentifier("canvas-select")
            Button("Rename") { newName = flow?.name ?? ""; renaming = true }
                .buttonStyle(CVButton(look: .quiet, height: 32)).disabled(flowLive || busy)
            Spacer()
            if let saving { Text(saving).font(.sans(12)).foregroundStyle(saving.hasPrefix("Not") ? Tone.fault : Tone.fg3).lineLimit(2) }
        }
    }

    /// A workflow of yours: Add step (before its return), Undo and the save state.
    private var stepBar: some View {
        HStack(spacing: 8) {
            Menu {
                ForEach(CanvasWords.stepKinds, id: \.kind) { k in Button(k.title) { Task { await addStep(k.kind, after: nil) } } }
            } label: {
                Label("Add step", systemImage: "plus")
            }
            .buttonStyle(CVButton(look: .outline, height: 32)).disabled(busy)
            .accessibilityIdentifier("canvas-addstep")
            if !ed.undo.isEmpty {
                Button("Undo") { Task { await undoLast() } }.buttonStyle(CVButton(look: .quiet, height: 32)).disabled(busy)
                    .accessibilityIdentifier("workflow-undo")
            }
            // web: the Agent tab of a workflow of yours; a new Code session per file, in the script's folder
            Button("Ask the agent") { askText = ""; asking = true }.buttonStyle(CVButton(look: .quiet, height: 32))
                .accessibilityIdentifier("workflow-ask")
            Spacer()
            if let saving { Text(saving).font(.sans(12)).foregroundStyle(saving.hasPrefix("Not") ? Tone.fault : Tone.fg3).lineLimit(2) }
        }
    }

    private func block(_ n: GraphNode, _ r: CanvasWords.NodeRun?, picked: Bool? = nil) -> some View {
        let w = CanvasWords.word(r?.state ?? "")
        return VStack(alignment: .leading, spacing: 3) {
            HStack(spacing: 10) {
                if let picked {
                    Image(systemName: picked ? "checkmark.circle.fill" : "circle").foregroundStyle(picked ? Tone.signal : Tone.fg3)
                        .accessibilityLabel(picked ? "Picked" : "Not picked")
                }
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

    private func duplicateFlow() async {
        busy = true
        defer { busy = false }
        do {
            try await hub.client.copyWorkflow(file.workflowId)
            // the library's path is not the copy's: Ask waits until load reads the copy's
            wfPath = nil
            line = "Duplicated. The copy is yours to edit."
            await load()
        } catch { line = "Did not duplicate. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription) }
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
        let before = ed.positions
        busy = true
        saving = "Saving"
        defer { busy = false }
        do {
            let r = try await hub.client.editFlow(sid, file.workflowId, op, baseSha: base)
            show(r.view)
            ed.wrote(base: base, before: before)
            if case .insert = op { editing = r.nodeId }
            if case .rename = op, let id = r.nodeId { editing = id }
            saving = "Saved"
        } catch let e as ConclaveAPIError where e.status == 409 {
            await load()
            ed.undo = []
            saving = "Not saved: the file changed on disk, so Canvas read it again"
        } catch {
            saving = "Not saved: " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }

    /// One field of a workflow step, written into the script (POST workflows/:id/graph/edit).
    private func editStep(_ id: String, _ field: String, _ value: String, _ part: Int?) async {
        _ = await stepEdit { try await hub.client.editWorkflowGraph(file.workflowId, nodeId: id, field: field, value: value, part: part, baseSha: $0) }
    }

    /// A new step under `after` (or before the script's return); its sheet opens on it.
    private func addStep(_ kind: String, after: String?) async {
        let r = await stepEdit { try await hub.client.insertWorkflowStep(file.workflowId, kind: kind, after: after, baseSha: $0) }
        if let id = r?.nodeId { wfEditing = id }
    }

    private func removeStep(_ id: String) async {
        if await stepEdit({ try await hub.client.removeWorkflowStep(file.workflowId, nodeId: id, baseSha: $0) }) != nil { wfEditing = nil }
    }

    /// One write to a workflow's script on the version shown; each is one Undo (`record`: not Undo's
    /// own restore). The hub's answer carries the positions an insert or remove renumbered. A script
    /// changed elsewhere (409) is read again and its Undo steps dropped.
    private func stepEdit(record: Bool = true, _ write: (String) async throws -> WorkflowEditResult) async -> WorkflowEditResult? {
        guard let base = view?.sha, !base.isEmpty else { return nil }
        let before = ed.positions
        busy = true
        saving = "Saving"
        defer { busy = false }
        do {
            let r = try await write(base)
            view = r.view
            ed.took(r.view.layout)
            if record { ed.wrote(base: base, before: before) }
            saving = "Saved"
            return r
        } catch let e as ConclaveAPIError where e.status == 409 {
            await load()
            ed.undo = []
            saving = "Not saved: the script changed, so Canvas read it again"
        } catch {
            saving = "Not saved: " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
        return nil
    }

    private func copyPicked() {
        guard let g = flow?.graph else { return }
        clip = CanvasWords.copyClip(file: file.workflowId, g, ids: picked)
        let c = clip?.skipped ?? 0
        saving = "Copied \(Self.blocks(clip?.blocks.count ?? 0))" + (c > 0 ? "; \(Self.blocks(c)) built in code left out" : "")
        selecting = false
        picked = []
    }

    /// One op on the version `sha`, shown at once; `sha` moves to the new version.
    private func send(_ op: FlowOp, _ sha: inout String) async throws -> FlowEditResult {
        let r = try await hub.client.editFlow(file.sessionId ?? "", file.workflowId, op, baseSha: sha)
        sha = r.view.sha
        show(r.view)
        return r
    }

    /// Paste (web pasteClip): each block at the end with a fresh name, then its settings and wires; a
    /// wire to another pasted block follows its copy. The whole paste is one Undo.
    private func paste(_ c: CanvasWords.Clip) async {
        guard file.sessionId != nil, let base = flow?.sha else { return }
        let before = ed.positions
        busy = true
        saving = "Saving"
        defer { busy = false }
        var sha = base
        var renamed: [String: String] = [:]
        do {
            for n in c.blocks {
                guard let block = n.block, let id = try await send(.insert(block: block, after: nil), &sha).nodeId else { continue }
                if let name = n.declares.first { renamed[name] = id }
                for op in CanvasWords.pasteOps(n, newId: id, renamed: renamed) { _ = try await send(op, &sha) }
            }
            ed.wrote(base: base, before: before)
            saving = "Pasted \(Self.blocks(c.blocks.count))"
        } catch {
            if sha != base { ed.wrote(base: base, before: before) }
            saving = "Not saved: " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }

    /// Delete the picked blocks, last first; one Undo puts them all back.
    private func deletePicked() async {
        guard file.sessionId != nil, let g = flow?.graph, let base = flow?.sha else { return }
        let before = ed.positions
        busy = true
        saving = "Saving"
        defer { busy = false }
        var sha = base
        do {
            for op in CanvasWords.removeOps(g, ids: picked) { _ = try await send(op, &sha) }
            ed.wrote(base: base, before: before)
            saving = "Deleted \(Self.blocks(picked.count))"
            selecting = false
            picked = []
        } catch {
            if sha != base { ed.wrote(base: base, before: before) }
            saving = "Not saved: " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }

    /// Duplicate (web copy and paste of one block): a new block of the same kind under this one, then
    /// its settings and wires. One Undo takes back the whole duplicate.
    private func duplicate(_ n: GraphNode) async {
        guard let sid = file.sessionId, let base = flow?.sha, let block = n.block else { return }
        let before = ed.positions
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
            ed.wrote(base: base, before: before)
            editing = made.nodeId
            saving = "Saved"
        } catch {
            await load()
            saving = "Not saved: " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }

    /// The last step back (web useEditor undo): a drag puts the old map back; an edit puts the file's
    /// version back, and the positions from before it when the edit moved them.
    private func undoLast() async {
        guard let step = ed.undo.last else { return }
        if case .move(let layout) = step {
            ed.undo.removeLast()
            ed.positions = layout
            saveLayout(layout)
            return
        }
        guard case .edit(let back, let prev) = step else { return }
        if file.sessionId == nil {
            // a workflow's script: put back the version before the last step
            guard await stepEdit(record: false, { try await hub.client.restoreWorkflowGraph(file.workflowId, sha: back, baseSha: $0) }) != nil else { return }
        } else {
            guard let sid = file.sessionId, let base = flow?.sha else { return }
            busy = true
            defer { busy = false }
            do {
                let r = try await hub.client.restoreFlow(sid, file.workflowId, sha: back, baseSha: base)
                show(r.view)
                saving = "Saved"
            } catch {
                if (error as? ConclaveAPIError)?.status == 409 { await load(); ed.undo = [] }
                saving = "Not saved: " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
                return
            }
        }
        ed.undo.removeLast()
        if let prev {
            ed.positions = prev
            saveLayout(prev)
        }
    }

    /// The file as an edit left it; the last run stays when the answer leaves it out.
    private func show(_ v: FlowView) {
        var v = v
        if v.lastRun == nil { v.lastRun = flow?.lastRun }
        flow = v
        ed.took(v.layout)
    }

    private func load() async {
        do {
            if let sid = file.sessionId {
                flow = try await hub.client.flowGraph(sid, file.workflowId)
                ed.took(flow?.layout)
            } else if let run = file.runId {
                view = try await hub.client.workflowRunGraph(run)
                calls = (try? await hub.client.workflowRun(run))?.calls ?? []
            } else {
                view = try await hub.client.workflowGraph(file.workflowId)
                ed.took(view?.layout)
                await readWorkflow()
            }
            error = nil
        } catch {
            if error is CancellationError { return }
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }

    /// A workflow's script path and its last run's calls (GET /api/workflows/:id), read with the file:
    /// Ask works in that folder, and a failed step of yours shows its card and Ask. A failed lookup
    /// leaves no path, so Send waits instead of using an old one (the library's, before Duplicate).
    private func readWorkflow() async {
        guard !file.isProgram, file.runId == nil else { return }
        let info = try? await hub.client.workflowInfo(file.workflowId)
        wfPath = info?.path
        if let rid = info?.lastRunId { calls = (try? await hub.client.workflowRun(rid))?.calls ?? [] } else { calls = [] }
    }
}
