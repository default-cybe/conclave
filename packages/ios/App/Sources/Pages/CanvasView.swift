import ConclaveKit
import SwiftUI

/// Canvas, read only (Android CanvasScreens, web features/canvas): your workflows, the library's and
/// recent runs. One opens as its graph: block cards in statement order under phase headers, each
/// phase lit by the run when it is a run. Editing stays on the web; the mode switch leaves Canvas out
/// until this has been seen working.
struct CanvasView: View {
    let hub: HubModel
    @State private var files: [CanvasWords.File]?
    @State private var error: String?
    @State private var open: CanvasWords.File?

    var body: some View {
        if let f = open {
            CanvasGraphView(hub: hub, file: f) { open = nil }
        } else {
            list
        }
    }

    private var list: some View {
        Page(title: "Canvas", sub: "Workflows as their blocks. Edit them on the web.") {
            EmptyView()
        } content: {
            if let error { ErrorBox(message: error) { Task { await load() } } }
            if let files {
                if files.isEmpty { EmptyLine(text: "No workflows yet.") }
                ForEach(CanvasWords.groups(files), id: \.0) { group, rows in
                    CardSection(title: group) {
                        ForEach(rows) { f in
                            Button { open = f } label: {
                                HStack(spacing: 10) {
                                    Image(systemName: f.runId == nil ? "square.grid.3x1.below.line.grid.1x2" : "play.circle").foregroundStyle(Tone.fg3).frame(width: 20)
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
        .task { await load() }
    }

    private func load() async {
        do {
            async let lib = hub.client.workflows()
            async let runs = hub.client.workflowRuns()
            files = CanvasWords.files(try await lib, runs: try await runs)
            error = nil
        } catch {
            if error is CancellationError { return }
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }
}

/// One workflow's graph, or one run's lit by its calls.
private struct CanvasGraphView: View {
    let hub: HubModel
    let file: CanvasWords.File
    let back: () -> Void
    @State private var view: WorkflowGraphView?
    @State private var calls: [WorkflowCall] = []
    @State private var error: String?

    var body: some View {
        Page(title: file.title, sub: file.runId == nil ? "Workflow" : "Run") {
            Button(action: back) { Label("Canvas", systemImage: "chevron.left") }.buttonStyle(CVButton(look: .quiet, height: 32))
        } content: {
            if let error { ErrorBox(message: error) { Task { await load() } } }
            if let v = view {
                if let e = v.graph.error { Text(e).font(.mono(12.5)).foregroundStyle(Tone.fault) }
                if let r = v.readOnly { Text(r).font(.sans(12.5)).foregroundStyle(Tone.fg3) }
                ForEach(Array(CanvasWords.sections(v.graph).enumerated()), id: \.offset) { _, s in
                    let state = file.runId == nil ? nil : CanvasWords.phaseState(s.0, calls: calls)
                    CardSection(title: (s.0 ?? "Start") + (state.map { "  \($0)" } ?? "")) {
                        ForEach(s.1) { n in
                            HStack(spacing: 10) {
                                Text(n.kind).font(.mono(11)).foregroundStyle(Tone.fg3).frame(width: 64, alignment: .leading)
                                Text(n.label.isEmpty ? n.id : n.label).font(.sans(14)).foregroundStyle(Tone.fg).lineLimit(2)
                                Spacer(minLength: 0)
                            }
                            .padding(.horizontal, 14).padding(.vertical, 10)
                        }
                    }
                }
            } else if error == nil {
                LoadingLine()
            }
        }
        .task { await load() }
    }

    private func load() async {
        do {
            if let run = file.runId {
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
