import AVFoundation
import ConclaveKit
import SwiftUI
import UIKit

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
            case "files": FilesPane(sessionId: sessionId, hub: hub)
            default: DetailsPane(sessionId: sessionId, hub: hub, openPage: openPage)
            }
        }
        .frame(maxHeight: .infinity, alignment: .top)
        .background(Tone.side.ignoresSafeArea())
        .inspectorColumnWidth(min: 280, ideal: 320, max: 420)
    }
}

/// The web's Files tab (features/chat/FilesTab.tsx): an All / Generated / Screenshots / Uploaded
/// switch (a group with no files greyed), then each group under a 12 pt fg-3 heading; pictures and
/// videos in a 3-column grid of squares, other files as rows with their icon, name and "size, time".
/// A tap opens the media viewer, whose swipe moves through this list and which has Jump to message;
/// a file it cannot show opens in Quick Look. It reads the list again as the chat grows.
struct FilesPane: View {
    let sessionId: String
    let hub: HubModel
    @State private var files: [SessionFile]?
    @State private var error: String?
    @State private var viewer = MediaPresenter()
    /// The group filter (web FilesTab): "all", or one group's raw value.
    @State private var group = "all"
    /// The type filter (web FilesTab TypeChips): "all", or a FileTypes id.
    @State private var type = "all"
    private var client: ConclaveClient { hub.client }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                if let all = files {
                    let files = shown(all)
                    FilterBar(files: files, group: $group)
                    TypeBar(files: all, type: typed(all), pick: { type = FileTypes.next(typed(all), $0) })
                    if all.isEmpty {
                        Text("Files shared in this chat, pictures from tools and what you attach show up here.")
                            .font(.sans(12.5)).foregroundStyle(Tone.fg3).padding(.top, 8)
                    }
                    ForEach(FileWords.filtered(files, group), id: \.title) { g in
                        VStack(alignment: .leading, spacing: 8) {
                            if !g.title.isEmpty { Text(g.title).font(.sans(12, .medium)).foregroundStyle(Tone.fg3) }
                            let tiles = g.files.filter { FileWords.isGridMedia($0.mediaType) }
                            if !tiles.isEmpty {
                                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 6), count: 3), spacing: 6) {
                                    ForEach(tiles) { f in
                                        GeometryReader { geo in
                                            if FileWords.isPicture(f.mediaType) {
                                                PictureView(media: media(f), client: client, square: geo.size.width)
                                            } else {
                                                VideoThumb(media: media(f), client: client, side: geo.size.width) { viewer.open(media(f)) }
                                            }
                                        }
                                        .aspectRatio(1, contentMode: .fit)
                                    }
                                }
                            }
                            ForEach(g.files.filter { !FileWords.isGridMedia($0.mediaType) }) { f in
                                FileRow(file: f, media: media(f), client: client) {
                                    if FileWords.viewKind(f.mediaType, name: f.name) != .other { viewer.open(media(f)); return true }
                                    return false
                                }
                            }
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
        // the swipe follows the filter: a filtered tab's viewer holds only what it shows
        .onChange(of: group) { setGallery(files ?? []) }
        .onChange(of: type) { setGallery(files ?? []) }
        // read again as the chat's transcript grows: a new file in the chat lists at once (web FilesTab)
        .task(id: "\(sessionId)|\(hub.chat(sessionId).transcript.messages.count)") { await load() }
        .refreshable { await load() }
        .accessibilityIdentifier("files-pane")
    }

    private func load() async {
        do {
            let list = try await client.files(sessionId)
            files = list
            error = nil
            // the viewer swipes through every file it can show: pictures, video, audio, PDF and text
            setGallery(list)
        } catch {
            self.error = error.localizedDescription
        }
    }

    /// The viewer's swipe: what the pane shows under the current filter, in its order, but files it cannot show.
    private func setGallery(_ list: [SessionFile]) {
        let shown = FileWords.viewerOrder(self.shown(list), group)
        let items = shown.map { Self.media($0, sessionId) }
        viewer.gallery = { items }
        let byMedia = Dictionary(zip(items, shown), uniquingKeysWith: { a, _ in a })
        let chat = hub.chat(sessionId)
        viewer.info = { m in
            guard let f = byMedia[m] else { return MediaInfo() }
            // the chat scrolls to the row that draws it (Work.anchor), or says it is not there
            return MediaInfo(size: f.size, jump: f.messageId.isEmpty ? nil : { chat.focus = f.messageId })
        }
    }

    /// The type on: one the list no longer has shows All, not an empty tab.
    private func typed(_ all: [SessionFile]) -> String { FileTypes.counts(all).contains { $0.id == type } ? type : "all" }
    private func shown(_ all: [SessionFile]) -> [SessionFile] { FileTypes.filter(all, typed(all)) }

    /// Where a file's bytes are: a tool's file route, else its block (and part) of the transcript.
    private func media(_ f: SessionFile) -> MediaBlock { Self.media(f, sessionId) }

    private static func media(_ f: SessionFile, _ sessionId: String) -> MediaBlock {
        let url = f.toolUseId.map { MediaBytes.fileURL(session: sessionId, toolUseId: $0, image: f.image) }
            ?? BlockRef(sessionId: sessionId, messageId: f.messageId, index: f.index, part: f.part).url
        return MediaBlock(mediaType: f.mediaType, url: url, title: f.name)
    }
}

/// The Files tab's switch: All, then each group, one with no files greyed out (web FilesTab Segmented).
private struct FilterBar: View {
    let files: [SessionFile]
    @Binding var group: String

    var body: some View {
        let opts: [(String, String)] = [("all", "All"), (FileGroup.generated.rawValue, "Generated"), (FileGroup.screenshot.rawValue, "Screenshots"), (FileGroup.uploaded.rawValue, "Uploaded")]
        HStack(spacing: 2) {
            ForEach(opts, id: \.0) { value, label in
                let empty = value != "all" && !files.contains { $0.group.rawValue == value }
                Button(label) { group = value }
                    .font(.sans(12, group == value ? .medium : .regular))
                    .foregroundStyle(group == value ? Tone.fg : Tone.fg3)
                    .frame(maxWidth: .infinity, minHeight: 26)
                    .background(group == value ? Tone.raise : .clear, in: RoundedRectangle(cornerRadius: Radius.r1, style: .continuous))
                    .buttonStyle(.plain)
                    .disabled(empty)
                    .opacity(empty ? 0.45 : 1)
                    .accessibilityAddTraits(group == value ? .isSelected : [])
            }
        }
        .padding(2)
        .panel(Tone.sunk, radius: Radius.r2, border: Tone.rule)
        .accessibilityIdentifier("files-filter")
    }
}

/// The type filter (web FilesTab TypeChips): All, then only the types the list has with their counts,
/// in one row that scrolls sideways; a tap on the type already on goes back to All. Hidden with one type.
private struct TypeBar: View {
    let files: [SessionFile]
    let type: String
    let pick: (String) -> Void

    var body: some View {
        let types = FileTypes.counts(files)
        if types.count > 1 {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach([(id: "all", label: "All", count: files.count)] + types, id: \.id) { t in
                        let on = type == t.id
                        Button { pick(t.id) } label: {
                            HStack(spacing: 4) {
                                Text(t.label).foregroundStyle(on ? Tone.fg : Tone.fg3)
                                Text("\(t.count)").monospacedDigit().foregroundStyle(Tone.fg3)
                            }
                            .font(.sans(12, on ? .medium : .regular))
                            .padding(.horizontal, 10)
                            .frame(minHeight: 26)
                            .background(on ? Tone.raise : .clear, in: Capsule())
                            .overlay(Capsule().strokeBorder(on ? Tone.fg3 : Tone.rule, lineWidth: 1))
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(on ? .isSelected : [])
                    }
                }
            }
            .accessibilityIdentifier("files-types")
        }
    }
}

/// A video in the Files grid: its first frame (AVAssetImageGenerator) with a play mark; a tap opens the viewer.
private struct VideoThumb: View {
    let media: MediaBlock
    let client: ConclaveClient
    let side: CGFloat
    let open: () -> Void
    @State private var frame: UIImage?
    @State private var failed = false

    var body: some View {
        Button(action: open) {
            ZStack {
                Tone.sunk
                if let frame {
                    Image(uiImage: frame).resizable().scaledToFill()
                } else if failed {
                    Text("Not loaded").font(.sans(11.5)).foregroundStyle(Tone.fg3)
                } else {
                    Image(systemName: "film").font(.system(size: 16)).foregroundStyle(Tone.fg4)
                }
                Image(systemName: "play.fill").font(.system(size: 13)).foregroundStyle(.white)
                    .padding(7).background(.black.opacity(0.5), in: Circle())
            }
            .frame(width: side, height: side)
            .clipShape(RoundedRectangle(cornerRadius: Radius.r1, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Open \(media.title ?? "video")")
        .task { await load() }
    }

    private func load() async {
        guard frame == nil, let data = await MediaBytes.load(media, client),
              let url = MediaBytes.file(data, name: media.title ?? "conclave-video", mediaType: media.mediaType) else { failed = true; return }
        let gen = AVAssetImageGenerator(asset: AVURLAsset(url: url))
        gen.appliesPreferredTrackTransform = true
        gen.maximumSize = CGSize(width: 480, height: 480)
        if let cg = try? await gen.image(at: .zero).image { frame = UIImage(cgImage: cg) } else { failed = true }
    }
}

/// A file row of the Files tab: 44 pt, its icon, the name in 13 pt and "size, time" in 12 pt fg-3.
private struct FileRow: View {
    let file: SessionFile
    let media: MediaBlock
    let client: ConclaveClient
    /// Opens it in the pane's viewer; false when the viewer cannot show it, and Quick Look opens it.
    var view: () -> Bool = { false }
    @State private var opener = FileOpener()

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
        .onTapGesture { if !view() { Task { await opener.open(media, name: file.name, client: client) } } }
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
        .task(id: "\(sessionId)-\(hub.childTicks[sessionId] ?? 0)-\(hub.syncTick)") {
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
