import ConclaveKit
import SwiftUI

/// The iPad inspector for the open chat, as the web's right sidebar (ContextPanel): Details (the
/// session's cards), Files and Tasks behind a segmented switch. A sheet on iPhone.
struct InspectorView: View {
    let sessionId: String
    let hub: HubModel
    /// Manage connectors and Edit memory open their pages.
    var openPage: ((SidePage) -> Void)?
    @AppStorage("inspectorTab") private var tab = "details"

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Segmented(options: [("details", "Details"), ("files", "Files"), ("tasks", "Tasks")], selection: $tab)
                .padding(.horizontal, 14).padding(.top, 12).padding(.bottom, 10)
            Rectangle().fill(Tone.rule).frame(height: 1)
            switch tab {
            case "tasks": TasksPane(sessionId: sessionId, hub: hub)
            // the transcript's length is the refresh: a new file in the chat lists at once (web FilesTab)
            case "files": FilesPane(sessionId: sessionId, client: hub.client, tick: hub.chat(sessionId).transcript.messages.count)
            default: DetailsPane(sessionId: sessionId, hub: hub, openPage: openPage)
            }
        }
        .frame(maxHeight: .infinity, alignment: .top)
        .background(Tone.side.ignoresSafeArea())
        .inspectorColumnWidth(min: 280, ideal: 320, max: 420)
    }
}

/// The web's Files tab (features/chat/FilesTab.tsx): generated, screenshots and uploaded, each
/// under a 12 pt fg-3 heading; pictures in a 3-column grid of squares, other files as rows with
/// their icon, name and "size, time". A picture opens the viewer, any other file Quick Look.
struct FilesPane: View {
    let sessionId: String
    let client: ConclaveClient
    var tick = 0
    @State private var files: [SessionFile]?
    @State private var error: String?
    @State private var viewer = MediaPresenter()
    /// The group filter (web FilesTab): All, or one group.
    @State private var only: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                if let files {
                    if files.isEmpty {
                        Text("Files shared in this chat, pictures from tools and what you attach show up here.")
                            .font(.sans(12.5)).foregroundStyle(Tone.fg3).padding(.top, 8)
                    }
                    let groups = FileWords.groups(files)
                    if groups.count > 1 {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 6) {
                                ForEach(["All"] + groups.map(\.title), id: \.self) { t in
                                    let on = (only ?? "All") == t
                                    Button { only = t == "All" ? nil : t } label: {
                                        Text(t).font(.sans(12.5)).foregroundStyle(on ? Tone.fg : Tone.fg3)
                                            .padding(.horizontal, 10).frame(height: 28)
                                            .background(Capsule().fill(on ? Tone.raise : Color.clear))
                                            .overlay(Capsule().stroke(Tone.rule2, lineWidth: 1))
                                    }
                                    .buttonStyle(.plain)
                                    .accessibilityAddTraits(on ? .isSelected : [])
                                }
                            }
                        }
                        .accessibilityIdentifier("files-filter")
                    }
                    ForEach(groups.filter { only == nil || $0.title == only }, id: \.title) { g in
                        VStack(alignment: .leading, spacing: 8) {
                            Text(g.title).font(.sans(12, .medium)).foregroundStyle(Tone.fg3)
                            let pics = g.files.filter(Self.tile)
                            if !pics.isEmpty {
                                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 6), count: 3), spacing: 6) {
                                    ForEach(pics) { f in
                                        GeometryReader { geo in PictureView(media: media(f), client: client, square: geo.size.width) }
                                            .aspectRatio(1, contentMode: .fit)
                                    }
                                }
                            }
                            ForEach(g.files.filter { !Self.tile($0) }) { f in FileRow(file: f, media: media(f), client: client) }
                        }
                    }
                } else if let error {
                    Text(error).font(.sans(12.5)).foregroundStyle(Tone.fault)
                } else {
                    ProgressView().frame(maxWidth: .infinity).padding(.top, 20)
                }
            }
            .padding(14)
        }
        .mediaViewer(viewer, client: client)
        .task(id: "\(sessionId)-\(tick)") { await load() }
        .refreshable { await load() }
        .accessibilityIdentifier("files-pane")
    }

    private func load() async {
        do {
            let list = try await client.files(sessionId)
            files = list
            error = nil
            // the viewer swipes through every file it can show: pictures, video, audio, PDF and text
            let shown = list.filter { FileWords.viewerKind($0.mediaType, name: $0.name) != nil }.map { Self.media($0, sessionId) }
            viewer.gallery = { shown }
        } catch {
            self.error = error.localizedDescription
        }
    }

    private static func tile(_ f: SessionFile) -> Bool { FileWords.isTile(f.mediaType) }

    /// Where a file's bytes are: a tool's file route, else its block (and part) of the transcript.
    private func media(_ f: SessionFile) -> MediaBlock { Self.media(f, sessionId) }

    private static func media(_ f: SessionFile, _ sessionId: String) -> MediaBlock {
        let url = f.toolUseId.map { MediaBytes.fileURL(session: sessionId, toolUseId: $0, image: f.image) }
            ?? BlockRef(sessionId: sessionId, messageId: f.messageId, index: f.index, part: f.part).url
        return MediaBlock(mediaType: f.mediaType, url: url, title: f.name)
    }
}

/// A file row of the Files tab: 44 pt, its icon, the name in 13 pt and "size, time" in 12 pt fg-3.
private struct FileRow: View {
    let file: SessionFile
    let media: MediaBlock
    let client: ConclaveClient
    @State private var opener = FileOpener()
    @Environment(\.media) private var presenter

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: FileIcon.of(file.mediaType)).font(.system(size: 14)).foregroundStyle(Tone.fg3).frame(width: 18)
            VStack(alignment: .leading, spacing: 1) {
                Text(file.name).font(.sans(13)).foregroundStyle(Tone.fg).lineLimit(1)
                Text([file.size.map(FileWords.size), file.at > 0 ? Date(timeIntervalSince1970: Double(file.at) / 1000).formatted(date: .abbreviated, time: .shortened) : nil]
                    .compactMap { $0 }.joined(separator: ", "))
                    .font(.sans(12)).foregroundStyle(Tone.fg3).lineLimit(1)
            }
            Spacer(minLength: 0)
            if opener.busy { ProgressView().controlSize(.small) }
            Button { Task { await opener.download(media, name: file.name, client: client) } } label: {
                Image(systemName: "arrow.down.to.line").font(.system(size: 13, weight: .medium)).foregroundStyle(Tone.fg3)
                    .frame(width: 28, height: 28).contentShape(Rectangle())
            }
            .buttonStyle(QuietPress(radius: Radius.r2))
            .accessibilityLabel("Download \(file.name)")
        }
        .padding(.horizontal, 6)
        .frame(minHeight: 44)
        .contentShape(Rectangle())
        .onTapGesture {
            if let presenter, FileWords.viewerKind(file.mediaType, name: file.name) != nil { presenter.open(media) }
            else { Task { await opener.open(media, name: file.name, client: client) } }
        }
        .fileOpener(opener)
    }
}

/// The session's background work, as Android's running-task rows (ui/conversation/Tasks.kt): the
/// agent's glyph, "Subagent explore: what it does", and its state in a word, running in signal,
/// waiting in amber, failed in fault. A tap opens the subagent's own transcript.
struct TasksPane: View {
    let sessionId: String
    let hub: HubModel
    @State private var children: [Session]?
    @State private var hubShells: [ShellInfo]?
    @State private var open: Session?
    @Environment(\.accessibilityReduceMotion) private var reduce

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 2) {
                if let children {
                    Text(TaskKinds.summary(children)).font(.sans(12, .medium)).foregroundStyle(Tone.fg3).padding(.horizontal, 6).padding(.bottom, 6)
                    if children.isEmpty {
                        Text("Subagents and delegated jobs this chat starts show up here, with what each is doing.")
                            .font(.sans(12.5)).foregroundStyle(Tone.fg3).padding(.horizontal, 6)
                    }
                    ForEach(TaskKinds.sorted(children)) { s in
                        TaskRow(session: s) { open = s }.rise()
                    }
                    ShellList(shells: SessionPanel.shells(hub.chat(sessionId).transcript.messages, hub: hubShells))
                } else {
                    ProgressView().frame(maxWidth: .infinity).padding(.top, 20)
                }
            }
            .padding(8).padding(.top, 6)
        }
        .task(id: "\(sessionId)-\(hub.childTick)") {
            children = (try? await hub.client.children(sessionId)) ?? children ?? []
            hubShells = (try? await hub.client.shells(sessionId)) ?? hubShells
        }
        .sheet(item: $open) { s in
            NavigationStack {
                ChatView(chat: hub.chat(s.id), hub: hub, title: s.title.isEmpty ? TaskKinds.who(s) : s.title)
                    .toolbar { ToolbarItem(placement: .topBarTrailing) { Button("Done") { open = nil }.font(.sans(14, .medium)).foregroundStyle(Tone.fg2) } }
            }
        }
        .accessibilityIdentifier("tasks-pane")
    }
}

/// The shells the session started with Bash run_in_background (web ContextPanel TasksCard): running
/// ones with how long they run, then the ones that ended. The hub has no route to stop one; the
/// agent stops it with KillShell, as on the web.
private struct ShellList: View {
    let shells: [BackgroundShell]

    var body: some View {
        if !shells.isEmpty {
            let live = shells.filter { $0.state == .running }
            Text(live.isEmpty ? "Background shells" : "Background shells, \(live.count) running")
                .font(.sans(12, .medium)).foregroundStyle(Tone.fg3).padding(.horizontal, 6).padding(.top, 14).padding(.bottom, 4)
            ForEach(live + shells.filter { $0.state != .running }) { sh in row(sh) }
        }
    }

    private func row(_ sh: BackgroundShell) -> some View {
        let live = sh.state == .running
        let since = Ago.short(sh.startedAt, now: Int64(Date().timeIntervalSince1970 * 1000))
        return HStack(alignment: .top, spacing: 10) {
            Image(systemName: "terminal").font(.system(size: 13)).foregroundStyle(live ? Tone.signal : Tone.fg3).frame(width: 18).padding(.top, 2)
            VStack(alignment: .leading, spacing: 2) {
                Text(sh.description ?? sh.command).font(.mono(12.5)).foregroundStyle(Tone.fg).lineLimit(2)
                HStack(spacing: 6) {
                    Text(sh.word).foregroundStyle(live ? Tone.signal : sh.state == .failed ? Tone.fault : Tone.fg3)
                    Text(since).foregroundStyle(Tone.fg4)
                    Text(sh.id).font(.mono(11)).foregroundStyle(Tone.fg4)
                }
                .font(.sans(12))
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 8).padding(.vertical, 8)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("shell-row")
    }
}

private struct TaskRow: View {
    let session: Session
    let action: () -> Void

    var body: some View {
        let (word, tone) = TaskKinds.state(session)
        let color: Color = switch tone { case .live: Tone.signal; case .waits: Tone.warn; case .failed: Tone.fault; case .quiet: Tone.fg3 }
        Button(action: action) {
            HStack(alignment: .top, spacing: 10) {
                Image(systemName: Self.symbol(TaskKinds.glyph(agent: session.agent)))
                    .font(.system(size: 14)).foregroundStyle(tone == .live ? Tone.signal : Tone.fg3).frame(width: 18).padding(.top, 2)
                VStack(alignment: .leading, spacing: 2) {
                    (Text(TaskKinds.who(session) + ": ").foregroundStyle(Tone.fg2) + Text(session.title.isEmpty ? "Working" : session.title).foregroundStyle(Tone.fg))
                        .font(.sans(13)).lineLimit(2)
                    HStack(spacing: 6) {
                        Text(word).foregroundStyle(color)
                        if session.updatedAt > 0 {
                            Text(Ago.short(session.updatedAt, now: Int64(Date().timeIntervalSince1970 * 1000))).foregroundStyle(Tone.fg4)
                        }
                    }
                    .font(.sans(12))
                }
                Spacer(minLength: 0)
                Image(systemName: "chevron.right").font(.system(size: 11, weight: .semibold)).foregroundStyle(Tone.fg4).padding(.top, 3)
            }
            .padding(.horizontal, 8).padding(.vertical, 8)
            .contentShape(Rectangle())
        }
        .buttonStyle(QuietPress(fill: Tone.sideHover))
        .accessibilityIdentifier("task-row")
    }

    static func symbol(_ g: TaskGlyph) -> String {
        switch g {
        case .flow: "point.3.connected.trianglepath.dotted"
        case .device: "desktopcomputer"
        case .search: "magnifyingglass"
        case .build: "hammer"
        case .test: "checkmark.seal"
        case .review: "eye"
        case .debug: "ant"
        case .research: "books.vertical"
        case .design: "paintbrush"
        case .verify: "checkmark.shield"
        case .bot: "cpu"
        }
    }
}
