import ConclaveKit
import SwiftUI

/// Chat folders in the side panel (web features/next/side/FoldersBlock.tsx), Next look only: folders the
/// owner makes, each holding chats from any project folder or device. A filed chat leaves the regular
/// list and shows under its folder. Rename, colour, icon, order and delete are in a folder's menu;
/// a chat's menu has Move to folder. Deleting a folder keeps its chats.
struct NextFolders: View {
    let hub: HubModel
    @Binding var selection: String?
    @Binding var page: SidePage?
    let m: Metrics
    var query = ""
    /// Open folders, kept on this device.
    @AppStorage("nextOpenFolders") private var openWire = ""
    @State private var deleting: ChatFolder?
    @Environment(\.accessibilityReduceMotion) private var reduce

    var body: some View {
        // one block, so the delete dialog is mounted once (a modifier on a ForEach would repeat per folder)
        VStack(alignment: .leading, spacing: 1) { block }
            .confirmationDialog(deleting.map { "Delete \($0.name)?" } ?? "", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), titleVisibility: .visible) {
                Button("Delete folder", role: .destructive) {
                    guard let f = deleting else { return }
                    Task { await hub.folderChange { try await hub.client.deleteChatFolder(f.id) } }
                }
            } message: {
                Text("Its chats stay. They go back to the regular list.")
            }
    }

    @ViewBuilder private var block: some View {
        HStack(spacing: 4) {
            Text("Folders").font(.sans(m.compact ? 14 : 12.5, .semibold)).foregroundStyle(Tone.fg)
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: 0)
            Button { hub.folderPrompt = FolderPrompt() } label: {
                Image(systemName: "plus").font(.system(size: 11, weight: .semibold)).foregroundStyle(Tone.fg3)
                    .frame(width: m.compact ? 32 : 24, height: m.compact ? 32 : 24).contentShape(Rectangle())
            }
            .buttonStyle(QuietPress(fill: Tone.sideHover))
            .hoverEffect(.highlight)
            .accessibilityLabel("New folder")
            .accessibilityIdentifier("folder-new")
        }
        .frame(height: m.compact ? 32 : 24, alignment: .bottom)
        .padding(.leading, 10).padding(.bottom, 2)
        if hub.folders.isEmpty {
            Text("Folders hold chats from any project or device. Long-press a chat for Move to folder.")
                .font(.sans(m.compact ? 13 : 12)).foregroundStyle(Tone.fg4)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.horizontal, 10).padding(.bottom, 6)
        }
        ForEach(hub.folders) { f in
            let rows = ChatFolders.rows(f, sessions: hub.sessions, waiting: hub.waiting, query: query)
            let shown = isOpen(f.id) || (!query.isEmpty && !rows.isEmpty)
            if query.isEmpty || !rows.isEmpty {
                folderRow(f, count: rows.count, shown: shown)
                if shown {
                    ForEach(rows) { item in
                        SideRow(item: item, on: page == nil && selection == item.id, m: m, topic: hub.session(item.id)?.meta?["icon"]?.string) {
                            withAnimation(Motion.of(Motion.ease(Motion.dur2), reduce: reduce)) { selection = item.id }
                        }
                        .padding(.leading, 16)
                        .modifier(DragOut(id: item.id))
                        .contextMenu { MoveToFolderMenu(hub: hub, sessionId: item.id) }
                        .transition(.opacity.combined(with: .offset(y: reduce ? 0 : -4)))
                    }
                }
            }
        }
    }

    private func folderRow(_ f: ChatFolder, count: Int, shown: Bool) -> some View {
        Button { toggle(f.id) } label: {
            HStack(spacing: 8) {
                Image(systemName: FolderLook.symbol(f.icon)).font(.system(size: m.compact ? 14 : 12.5, weight: .medium))
                    .foregroundStyle(FolderLook.color(f.color))
                    .frame(width: 16)
                    .symbolEffect(.bounce, value: f.sessions.count)
                Text(f.name).font(.sans(m.compact ? 16 : m.row)).foregroundStyle(m.compact ? Tone.fg : Tone.fg2).lineLimit(1)
                Spacer(minLength: 0)
                Text("\(count)").font(.sans(m.compact ? 13 : 11.5)).monospacedDigit().foregroundStyle(Tone.fg4)
                Image(systemName: "chevron.right").font(.system(size: 8, weight: .bold)).foregroundStyle(Tone.fg4)
                    .rotationEffect(.degrees(shown ? 90 : 0))
            }
            .padding(.horizontal, 10)
            .frame(minHeight: m.compact ? 44 : 32)
            .contentShape(Rectangle())
        }
        .buttonStyle(QuietPress(fill: Tone.sideHover, radius: m.compact ? 10 : Radius.row))
        .hoverEffect(.highlight)
        .accessibilityLabel("\(f.name) folder, \(count) chats, \(shown ? "open" : "folded")")
        .accessibilityIdentifier("folder-\(f.id)")
        .contextMenu {
            Button("Rename", systemImage: "pencil") { hub.folderPrompt = FolderPrompt(folderId: f.id, name: f.name) }
            Menu("Colour", systemImage: "paintpalette") {
                ForEach(ChatFolder.colors, id: \.self) { c in
                    Button { patch(f, ["color": .string(c)]) } label: { Label(c.capitalized, systemImage: (f.color ?? "violet") == c ? "checkmark" : "circle.fill") }
                }
            }
            Menu("Icon", systemImage: "square.grid.2x2") {
                ForEach(ChatFolder.icons, id: \.self) { i in
                    Button { patch(f, ["icon": .string(i)]) } label: { Label(i.capitalized, systemImage: FolderLook.symbol(i)) }
                }
            }
            if hub.folders.first?.id != f.id { Button("Move up", systemImage: "arrow.up") { move(f, -1) } }
            if hub.folders.last?.id != f.id { Button("Move down", systemImage: "arrow.down") { move(f, 1) } }
            Button("Delete folder…", systemImage: "trash", role: .destructive) { deleting = f }
        }
    }

    private func isOpen(_ id: String) -> Bool { openWire.split(separator: "\n").contains { $0 == id } }

    private func toggle(_ id: String) {
        var ids = openWire.split(separator: "\n").map(String.init)
        if let i = ids.firstIndex(of: id) { ids.remove(at: i) } else { ids.append(id) }
        withAnimation(Motion.of(.spring(response: 0.28, dampingFraction: 0.9), reduce: reduce)) { openWire = ids.joined(separator: "\n") }
    }

    private func patch(_ f: ChatFolder, _ p: JSONObject) {
        Task { await hub.folderChange { _ = try await hub.client.updateChatFolder(f.id, p) } }
    }

    private func move(_ f: ChatFolder, _ by: Int) {
        Task { await hub.moveFolder(f.id, by: by) }
    }
}

/// A chat's Move to folder: each folder (the one it is in checked), New folder…, and Remove from folder.
struct MoveToFolderMenu: View {
    let hub: HubModel
    let sessionId: String

    var body: some View {
        let inside = ChatFolders.folderOf(hub.folders, sessionId)?.id
        Menu("Move to folder", systemImage: "folder") {
            ForEach(hub.folders) { f in
                Button { file(f.id) } label: { Label(f.name, systemImage: inside == f.id ? "checkmark" : FolderLook.symbol(f.icon)) }
                    .disabled(inside == f.id)
            }
            Button("New folder…", systemImage: "folder.badge.plus") { hub.folderPrompt = FolderPrompt(fileChat: sessionId) }
            if inside != nil {
                Button("Remove from folder", systemImage: "folder.badge.minus") { file(nil) }
            }
        }
    }

    private func file(_ id: String?) {
        Task { await hub.file(sessionId, in: id) }
    }
}

/// New folder (and file a chat in it) or Rename: one name field.
struct FolderPrompt: Equatable {
    var folderId: String?
    var fileChat: String?
    var name = ""
}

/// Asks for a folder's name; mounted once on the side panel so a chat's menu anywhere can open it.
struct FolderPromptHost: ViewModifier {
    let hub: HubModel

    func body(content: Content) -> some View {
        content.alert(hub.folderPrompt?.folderId == nil ? "New folder" : "Rename folder", isPresented: Binding(get: { hub.folderPrompt != nil }, set: { if !$0 { hub.folderPrompt = nil } })) {
            TextField("Name", text: Binding(get: { hub.folderPrompt?.name ?? "" }, set: { hub.folderPrompt?.name = String($0.prefix(60)) }))
            Button("Cancel", role: .cancel) { hub.folderPrompt = nil }
            Button(hub.folderPrompt?.folderId == nil ? "Create" : "Rename") { save() }
        } message: {
            if hub.folderPrompt?.folderId == nil { Text("It can hold chats from any project or device.") }
        }
    }

    private func save() {
        guard let p = hub.folderPrompt else { return }
        hub.folderPrompt = nil
        let name = p.name.trimmingCharacters(in: .whitespaces)
        guard !name.isEmpty else { return }
        Task {
            if let id = p.folderId {
                await hub.folderChange { _ = try await hub.client.updateChatFolder(id, ["name": .string(name)]) }
            } else {
                var made: ChatFolder?
                await hub.folderChange { made = try await hub.client.createChatFolder(name: name, color: ChatFolder.colors[hub.folders.count % ChatFolder.colors.count]) }
                if let chat = p.fileChat, let made { await hub.file(chat, in: made.id) }
            }
        }
    }
}

/// A folder's glyph: an SF Symbol per hub icon, in the folder's colour (web .nx-folder, glyph only, never a tinted tile).
enum FolderLook {
    static func symbol(_ icon: String?) -> String {
        switch icon {
        case "book": "book.closed"
        case "home": "house"
        case "code": "chevron.left.forwardslash.chevron.right"
        case "shield": "checkmark.shield"
        case "flask": "flask"
        case "briefcase": "briefcase"
        case "star": "star"
        case "image": "photo"
        case "music": "music.note"
        default: "folder"
        }
    }

    private static let colors: [String: Color] = [
        "violet": Tone.pair(0x7B4FB8, 0xC4A8F5), "blue": Tone.pair(0x2F62B5, 0x9CC0FF), "teal": Tone.pair(0x0F6E6A, 0x7EDBD3),
        "green": Tone.pair(0x3C7A2A, 0xA6DE8C), "amber": Tone.pair(0x8A5A00, 0xFFD17A), "red": Tone.pair(0xA33A2E, 0xFFADA3),
    ]

    static func color(_ name: String?) -> Color { colors[name ?? "violet"] ?? Tone.fg3 }
}
