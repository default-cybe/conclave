import ConclaveKit
import SwiftUI

/// The word at a tool row's right (web ToolRow result): the running time in signal, "+3 −1" in
/// green and red, "exit 2" and "failed" in red, "waiting on you" in amber.
struct EndWord: View {
    let end: ToolRowWords.End

    var body: some View {
        switch end {
        case .text(let s): Text(s).foregroundStyle(Tone.fg3)
        case .fault(let s): Text(s).foregroundStyle(Tone.fault)
        case .warn(let s): Text(s).foregroundStyle(Tone.warn)
        case .counts(let a, let r): (Text("+\(a)").foregroundColor(Tone.ok) + Text(" −\(r)").foregroundColor(Tone.fault)).monospacedDigit()
        case .running(let since):
            if let since { Ticker(since: since).foregroundStyle(Tone.signal) } else { Text("running").foregroundStyle(Tone.signal) }
        }
    }
}

/// A command's output (web Terminal): over 40 lines the first and last 16 around "Show N more lines",
/// red when it failed, and "Exited with N." for a nonzero exit.
struct TerminalView: View {
    let output: String
    var fault = false
    var exitCode: Int?
    @State private var all = false

    var body: some View {
        let t = ToolRowWords.terminal(output, all: all)
        VStack(alignment: .leading, spacing: 2) {
            ForEach(Array(t.lines.enumerated()), id: \.offset) { _, l in
                if let l {
                    Text(l.isEmpty ? " " : l).font(.mono(12)).foregroundStyle(fault ? Tone.fault : Tone.fg2).fixedSize(horizontal: true, vertical: false)
                } else {
                    Button("Show \(t.hidden) more lines") { all = true }.font(.sans(12)).foregroundStyle(Tone.fg3).buttonStyle(.plain)
                }
            }
            if let exitCode, exitCode != 0 { Text("Exited with \(exitCode).").font(.sans(12)).foregroundStyle(Tone.fault).padding(.top, 2) }
        }
        .textSelection(.enabled)
        .padding(.horizontal, 12).padding(.vertical, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .panel(Tone.sunk, radius: Radius.r2, border: Tone.rule)
        .accessibilityIdentifier("terminal")
    }
}

/// A memory call's line (web Reply.tsx): what a search found, the fact a save kept with Undo and
/// Edit, the note a forget retired struck through.
struct MemoryLine: View {
    let row: MemoryRows.Row
    let client: ConclaveClient
    @State private var undone = false
    @State private var error: String?
    @State private var editing: MemoryEntry?

    var body: some View {
        switch row {
        case .hidden: EmptyView()
        case .line(let s): line(s)
        case .failed(let s, let detail):
            Fold(title: s, tone: Tone.fault) { Text(detail).font(.mono(12)).foregroundStyle(Tone.fg2).textSelection(.enabled) }
        case .found(let s, let notes):
            Fold(title: s) {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(notes, id: \.id) { n in Text(n.text).font(.sans(13)).foregroundStyle(Tone.fg2).textSelection(.enabled) }
                }
            }
            .accessibilityIdentifier("memory-found")
        case .saved(let fact, let id):
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(undone ? "Saved to memory, then removed" : "Saved to memory").foregroundStyle(Tone.fg3)
                if !fact.isEmpty { Text(fact).strikethrough(undone).foregroundStyle(undone ? Tone.fg3 : Tone.fg2).lineLimit(2) }
                if let id, !undone {
                    Button("Undo") { Task { await undo(id) } }.foregroundStyle(Tone.signal).buttonStyle(.plain)
                        .accessibilityIdentifier("memory-undo")
                    Button("Edit") { Task { await edit(id) } }.foregroundStyle(Tone.fg3).buttonStyle(.plain)
                        .accessibilityIdentifier("memory-edit")
                }
                if let error { Text(error).foregroundStyle(Tone.fault).lineLimit(1) }
            }
            .font(.sans(13))
            .sheet(item: $editing) { m in
                MemoryEditSheet(entry: m, save: { input in
                    do { _ = try await client.updateMemory(m.id, input); return nil } catch { return error.localizedDescription }
                }, delete: {
                    do { try await client.deleteMemory(m.id); undone = true; return nil } catch { return error.localizedDescription }
                })
            }
        case .retired(let text):
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text("Retired a note").foregroundStyle(Tone.fg3)
                if let text { Text(text).strikethrough().foregroundStyle(Tone.fg3).lineLimit(2) }
            }
            .font(.sans(13))
        }
    }

    private func line(_ s: String) -> some View { Text(s).font(.sans(13)).foregroundStyle(Tone.fg3) }

    private func undo(_ id: String) async {
        do {
            try await client.deleteMemory(id)
            undone = true
        } catch { self.error = error.localizedDescription }
    }

    /// The web's Edit opens the note on the Memory page; here its edit sheet opens in place.
    /// shortcut: the hub has no GET /api/memory/:id, so the note is found among the newest 200; add the route if older notes need it.
    private func edit(_ id: String) async {
        do {
            guard let m = try await client.memories().first(where: { $0.id == id }) else { error = "Could not find this note."; return }
            editing = m
        } catch { self.error = error.localizedDescription }
    }
}

/// A Workflow call's row (web WorkflowRow): "Workflow deep-research, 3 of 6 agents running" and its
/// time while it runs; "Workflow deep-research: Use Caddy." and "done in 4m" once it ended.
struct WorkflowLine: View {
    let use: ToolUseBlock
    let result: ToolResultBlock?
    let runs: [WorkflowRun]
    var since: Int64?

    var body: some View {
        let run = WorkflowRow.runId(use, result, runs: runs).flatMap { id in runs.first { $0.id == id } }
        let st = WorkflowRow.state(run: run, result: result)
        let name = WorkflowRow.name(use.input)
        let start = run.map { $0.startedAt ?? $0.createdAt } ?? since
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text("Workflow").foregroundStyle(st.running ? Tone.signal : Tone.fg2)
            (Text(name).foregroundColor(Tone.fg2) + Text(st.detail.map { st.sep + $0 } ?? "").foregroundColor(st.fault ? Tone.fault : Tone.fg3)).lineLimit(1)
            Spacer(minLength: 8)
            if st.running, let start { Ticker(since: start).foregroundStyle(Tone.signal) }
            else if let w = st.word { Text(w).foregroundStyle(color(st.tone)) }
        }
        .font(.sans(13))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("workflow-row")
    }

    private func color(_ t: RunTone) -> Color {
        switch t {
        case .signal: Tone.signal
        case .warn: Tone.warn
        case .fault: Tone.fault
        case .dim: Tone.fg3
        }
    }
}

/// A GenerateImage call (web Reply.tsx): "Making an image" while it runs, then "Made 2 images" and
/// its pictures, read from the result's meta.files. Inside a work group the group draws the grid
/// outside its fold (`grid` false).
struct GeneratedLine: View {
    let use: ToolUseBlock
    let result: ToolResultBlock?
    let running: Bool
    let session: String
    let client: ConclaveClient
    var grid = true

    var body: some View {
        let pics = GeneratedImages.of(use, result)
        let failed = result?.isError == true
        VStack(alignment: .leading, spacing: 8) {
            Text(GeneratedImages.words(running: running && result == nil, failed: failed, count: pics.count))
                .font(.sans(13)).foregroundStyle(failed ? Tone.fault : running ? Tone.signal : Tone.fg3)
            if grid { GeneratedGrid(pictures: pics, session: session, client: client) }
        }
        .accessibilityIdentifier("generated-images")
    }
}

/// The pictures GenerateImage made, as thumbnails that open the viewer.
struct GeneratedGrid: View {
    let pictures: [GeneratedImages.Picture]
    let session: String
    let client: ConclaveClient

    var body: some View {
        if !pictures.isEmpty {
            ToolThumbRow(thumbs: pictures.map { p in
                ToolPictures.Thumb(media: MediaBlock(mediaType: p.mediaType, url: MediaBytes.fileURL(session: session, toolUseId: p.toolUseId, image: p.index)),
                                   caption: p.title)
            }, client: client)
        }
    }
}
