import ConclaveKit
import SwiftUI
import UIKit

/// "Preview" on the live line's row of a Code or Security session (web BrowserLive PreviewButton).
/// iPad: toggles the right column beside the chat (web PreviewDock, MainSplitView draws it); a phone: a sheet.
struct AppPreviewButton: View {
    let chat: ChatModel
    @State private var sheet = false
    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        let compact = Metrics(sizeClass).compact
        let open = sheet || chat.previewOpen
        Button { if compact { sheet = true } else { chat.previewOpen.toggle() } } label: {
            HStack(spacing: 6) {
                Image(systemName: "display").font(.system(size: compact ? 13 : 11.5)).foregroundStyle(open ? Tone.signal : Tone.fg4)
                Text("Preview").font(.sans(compact ? 14 : 12.5)).foregroundStyle(open ? Tone.fg : Tone.fg3)
            }
            .padding(.horizontal, compact ? 8 : 6)
            .frame(height: compact ? 36 : 28)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("preview-open")
        .sheet(isPresented: $sheet) { AppPreviewSheet(chat: chat) }
        #if DEBUG
        .task {
            guard ProcessInfo.processInfo.arguments.contains("-openPreview") else { return }
            try? await Task.sleep(for: .seconds(1))
            if compact { sheet = true } else { chat.previewOpen = true }
        }
        #endif
    }
}

/// The app the session runs, live from the session's browser on the hub (web PreviewPane): Start and
/// Stop, width, theme, Reload, Pick an element into the comment tray, the console, Take over.
struct AppPreviewSheet: View {
    let chat: ChatModel
    /// The iPad column's Close; a sheet dismisses itself.
    var close: (() -> Void)? = nil
    @State private var st: AppPreviewState?
    @State private var busy: String?
    @State private var problem: String?
    @State private var width = 1440
    @State private var dark = false
    @State private var picking = false
    @State private var held = false
    @State private var pick: AppPreviewPick?
    @State private var note = ""
    @State private var confirm: AppPreviewState.Confirm?
    @State private var consoleOpen = false
    @State private var entries: [AppPreviewLog] = []
    @State private var frame: BrowserFrame?
    @State private var picture: UIImage?
    @Environment(\.dismiss) private var dismiss
    @Environment(\.horizontalSizeClass) private var sizeClass

    private var id: String { chat.sessionId }
    private var client: ConclaveClient { chat.client }
    private var running: Bool { st?.running == true }

    var body: some View {
        let compact = Metrics(sizeClass).compact
        NavigationStack {
            VStack(spacing: 0) {
                if running { tools(compact) }
                ScrollView {
                    VStack(alignment: .leading, spacing: 12) {
                        if running { live(compact) } else { idle(compact) }
                        if let pick { pickCard(pick, compact) }
                    }
                    .padding(compact ? 16 : 20)
                }
                if running && consoleOpen { console(compact) }
                if running { footer(compact) }
            }
            .background(Tone.bg.ignoresSafeArea())
            .navigationTitle(st?.name.map { "Preview \u{00B7} \($0)" } ?? "Preview").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { if let close { close() } else { dismiss() } } } }
            .alert("Run this command?", isPresented: Binding(get: { confirm != nil }, set: { if !$0 { confirm = nil } }), presenting: confirm) { c in
                Button("Cancel", role: .cancel) { confirm = nil }
                Button("Run") { start(command: c.command) }
            } message: { c in
                Text("launch.json configuration \u{201C}\(c.name)\u{201D} runs this on the session\u{2019}s device. This folder is not trusted, so it does not run until you say so.\n\n\(c.command)")
            }
        }
        .presentationDetents([.large])
        .onAppear { width = compact ? 390 : 1440 }
        .task(id: id) { await pollState() }
        .task(id: running) { if running { await pollFrames() } }
        .task(id: "\(consoleOpen) \(st?.logs ?? 0)") { if consoleOpen { entries = (try? await client.previewLogs(id)) ?? entries } }
        .onDisappear { Task { try? await client.closeBrowserLive(id) } }
    }

    // MARK: parts

    private func tools(_ compact: Bool) -> some View {
        let h: CGFloat = compact ? 36 : 28
        let widths = AppPreview.widths.map { ($0, String($0)) }
        return HStack(spacing: 8) {
            Segmented(options: widths, selection: Binding(get: { width }, set: { view($0, dark) }), id: "preview-width").fixedSize()
            Spacer(minLength: 0)
            Button { view(width, !dark) } label: { Image(systemName: dark ? "sun.max" : "moon") }
                .buttonStyle(CVButton(look: .quiet, height: h)).accessibilityLabel(dark ? "Light theme" : "Dark theme")
            Button { act("Reloading") { try await client.previewReload(id) } } label: { Image(systemName: "arrow.clockwise") }
                .buttonStyle(CVButton(look: .quiet, height: h)).accessibilityLabel("Reload")
            Button { picking.toggle() } label: { Image(systemName: "cursorarrow.click.2").foregroundStyle(picking ? Tone.signal : Tone.fg2) }
                .buttonStyle(CVButton(look: picking ? .outline : .quiet, height: h))
                .disabled(held)
                .accessibilityLabel(picking ? "Stop picking" : "Pick an element")
                .accessibilityIdentifier("preview-pick")
        }
        .padding(.horizontal, compact ? 12 : 16).padding(.vertical, 8)
        .overlay(alignment: .bottom) { Rectangle().fill(Tone.rule).frame(height: 1) }
    }

    private func idle(_ compact: Bool) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Run the app from .conclave/launch.json or .claude/launch.json and see it here. The agent can screenshot and click it too.")
                .font(.sans(compact ? 15 : 13.5)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
            if let problem { Text(problem).font(.sans(13)).foregroundStyle(Tone.fault) }
            Button(busy == "Starting" ? "Starting" : "Start") { start(command: nil) }
                .buttonStyle(CVButton(look: .solid, height: compact ? 44 : 32)).disabled(busy != nil)
                .accessibilityIdentifier("preview-start")
        }
        .padding(.vertical, 12)
    }

    @ViewBuilder private func live(_ compact: Bool) -> some View {
        if let picture, let frame {
            let ratio = CGFloat(frame.width / max(frame.height, 1))
            Image(uiImage: picture).resizable().aspectRatio(ratio, contentMode: .fit)
                .overlay { GeometryReader { g in Color.clear.contentShape(Rectangle()).gesture(touch(g.size, frame)) } }
                .clipShape(RoundedRectangle(cornerRadius: Radius.r2))
                .overlay(RoundedRectangle(cornerRadius: Radius.r2).stroke(picking ? Tone.signal : Tone.rule2, lineWidth: picking ? 2 : 1))
                .accessibilityLabel("The app, live from the hub")
                .accessibilityIdentifier("preview-page")
        } else {
            Text("Opening the page").font(.sans(13)).foregroundStyle(Tone.fg3)
                .frame(maxWidth: .infinity, minHeight: 220)
                .background(RoundedRectangle(cornerRadius: Radius.r2).fill(Tone.sunk))
        }
        Text(problem ?? AppPreview.help(picking: picking, held: held, url: st?.url))
            .font(.sans(compact ? 13 : 12)).foregroundStyle(problem == nil ? Tone.fg3 : Tone.fault)
    }

    private func pickCard(_ p: AppPreviewPick, _ compact: Bool) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(p.place).font(.mono(12)).foregroundStyle(Tone.fg2).lineLimit(1).truncationMode(.head)
                Spacer(minLength: 0)
                if let c = p.pick.components, !c.isEmpty { Text(c.joined(separator: " < ")).font(.sans(12)).foregroundStyle(Tone.fg3).lineLimit(1) }
            }
            if let img = p.image.flatMap({ Data(base64Encoded: $0) }).flatMap(UIImage.init(data:)) {
                Image(uiImage: img).resizable().scaledToFit().frame(maxHeight: 160, alignment: .leading)
                    .clipShape(RoundedRectangle(cornerRadius: Radius.r1))
                    .overlay(RoundedRectangle(cornerRadius: Radius.r1).stroke(Tone.rule, lineWidth: 1))
                    .accessibilityLabel("The picked element")
            }
            TextField("What should change here?", text: $note, axis: .vertical)
                .font(.sans(compact ? 15 : 13)).lineLimit(2...6)
                .padding(8).panel(Tone.sunk, radius: Radius.r1, border: Tone.rule)
                .accessibilityIdentifier("pick-note")
            HStack(spacing: 8) {
                Spacer(minLength: 0)
                Button("Discard") { pick = nil; note = "" }.buttonStyle(CVButton(look: .quiet, height: compact ? 36 : 28))
                Button("Add to comments") {
                    if let c = p.comment(note) { chat.addComment(c) }
                    pick = nil; note = ""
                }
                .buttonStyle(CVButton(look: .solid, height: compact ? 36 : 28))
                .disabled(note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
        }
        .padding(12)
        .panel(Tone.raise, radius: Radius.r2, border: Tone.rule)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("pick-card")
    }

    private func console(_ compact: Bool) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 2) {
                if entries.isEmpty { Text("No errors or warnings yet.").font(.sans(12)).foregroundStyle(Tone.fg3) }
                ForEach(entries) { e in consoleLine(e) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 12).padding(.vertical, 8)
        }
        .frame(maxHeight: compact ? 140 : 220)
        .background(Tone.sunk)
        .overlay(alignment: .top) { Rectangle().fill(Tone.rule).frame(height: 1) }
        .accessibilityIdentifier("preview-console")
    }

    private func consoleLine(_ e: AppPreviewLog) -> some View {
        let words = e.shownURL.map { e.text + "  " + $0 } ?? e.text
        return Text(words).font(.mono(12)).foregroundStyle(e.isFault ? Tone.fault : Tone.fg2).fixedSize(horizontal: false, vertical: true)
    }

    private func footer(_ compact: Bool) -> some View {
        let h: CGFloat = compact ? 44 : 30
        let logs = st?.logs ?? 0
        return HStack(spacing: 8) {
            Button(busy == "Stopping" ? "Stopping" : "Stop") { act("Stopping") { st = try await client.previewStop(id) } }
                .buttonStyle(CVButton(look: .quiet, height: h))
            Button(logs > 0 ? "Console (\(logs))" : "Console") { consoleOpen.toggle() }
                .buttonStyle(CVButton(look: consoleOpen ? .outline : .quiet, height: h))
                .accessibilityIdentifier("preview-console-toggle")
            Spacer(minLength: 0)
            Button(held ? "Give back" : "Take over") { take(!held) }
                .buttonStyle(CVButton(look: .outline, height: h)).disabled(busy != nil)
        }
        .padding(.horizontal, compact ? 12 : 16).padding(.vertical, 8)
        .overlay(alignment: .top) { Rectangle().fill(Tone.rule).frame(height: 1) }
    }

    // MARK: actions

    private func act(_ what: String, _ fn: @escaping () async throws -> Void) {
        busy = what
        problem = nil
        Task {
            do { try await fn() } catch { problem = (error as? ConclaveAPIError)?.message ?? error.localizedDescription }
            busy = nil
        }
    }

    private func start(command: String?) {
        let w = width, d = dark
        act("Starting") {
            let s = try await client.previewStart(id, command: command)
            if let c = s.confirm { confirm = c; return }
            confirm = nil
            st = s
            try await client.previewView(id, width: w, dark: d)
        }
    }

    private func view(_ w: Int, _ d: Bool) {
        width = w
        dark = d
        if running { act("Resizing") { try await client.previewView(id, width: w, dark: d) } }
    }

    private func take(_ on: Bool) {
        act(on ? "Taking over" : "Giving back") {
            held = try await client.browserControl(id, take: on).held
            if on { picking = false }
        }
    }

    /// Picking, a tap picks the element under it; held, a tap clicks and a swipe scrolls.
    private func touch(_ box: CGSize, _ frame: BrowserFrame) -> some Gesture {
        DragGesture(minimumDistance: 0).onEnded { v in
            let t = v.translation
            let tap = abs(t.width) < 8 && abs(t.height) < 8
            let b = (w: Double(box.width), h: Double(box.height))
            if picking && !held && tap {
                let p = LiveBrowser.pagePoint(x: v.location.x, y: v.location.y, box: b, frame: frame)
                act("Picking") { pick = try await client.previewPick(id, x: p.x, y: p.y) }
            } else if held {
                let events: [JSONValue]? = tap ? LiveBrowser.click(x: v.location.x, y: v.location.y, box: b, frame: frame)
                    : LiveBrowser.scroll(dy: -t.height, boxHeight: box.height, frame: frame)
                if let events { Task { try? await client.browserLiveInput(id, events) } }
            }
        }
    }

    private func pollState() async {
        while !Task.isCancelled {
            if let s = try? await client.previewState(id) {
                st = s
                #if DEBUG
                if s.running, pick == nil, ProcessInfo.processInfo.arguments.contains("-previewPick") {
                    pick = try? await client.previewPick(id, x: 720, y: 420)
                    note = "Use the accent colour and say Continue with a passkey"
                    consoleOpen = true
                }
                #endif
            }
            try? await Task.sleep(for: .seconds(AppPreview.stateSeconds))
        }
    }

    private func pollFrames() async {
        var seq = 0
        while !Task.isCancelled {
            if let f = try? await client.browserLiveFrame(id, after: seq) {
                seq = f.seq
                frame = f
                picture = Data(base64Encoded: f.data).flatMap(UIImage.init(data:))
            }
            try? await Task.sleep(for: .milliseconds(450))
        }
    }
}
