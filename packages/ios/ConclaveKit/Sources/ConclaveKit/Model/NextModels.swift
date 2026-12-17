import Foundation

// The Next look (owner only, on a hub with ui.next): core client/people.ts NextPrefs and
// client/folders.ts ChatFolder. Everyone else's /api/me has no `next`, so none of this shows.

/// MePreferences.next: the owner's Next look prefs, shared with the web. A field the hub leaves out keeps its default.
public struct NextPrefs: Sendable, Hashable, Codable {
    /// The palettes after Classic (core NEXT_PALETTES); Classic is look "classic", not a palette.
    public static let palettes = ["magenta", "black", "dusk", "orbit", "bindery", "cyanotype", "persimmon", "lichen"]

    public var look = "classic"
    public var theme = "orbit"
    /// The accent follows the open mode (Chat, Assistant, Code, Security, Canvas).
    public var adaptive = false
    /// The web's pet: on, quiet or off. Kept so a save from here never resets it.
    public var pet = "on"
    public var petHidden: [String] = []
    /// The theme pack (r8 DESIGN 4.1); nil: the palette's built-in pack. Only a hub with packs sends it.
    public var pack: String?

    public init(look: String = "classic", theme: String = "orbit", adaptive: Bool = false) {
        self.look = look
        self.theme = theme
        self.adaptive = adaptive
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let l: String? = try? c.opt(.look)
        let t: String? = try? c.opt(.theme)
        let a: Bool? = try? c.opt(.adaptive)
        let p: String? = try? c.opt(.pet)
        let h: [String]? = try? c.opt(.petHidden)
        let k: String? = try? c.opt(.pack)
        look = l == "next" ? "next" : "classic"
        theme = t.flatMap { Self.palettes.contains($0) ? $0 : nil } ?? "orbit"
        adaptive = a ?? false
        pet = p ?? "on"
        petHidden = h ?? []
        pack = k
    }

    public var on: Bool { look == "next" }

    /// The PATCH /api/me body: `{ next: { look, theme, adaptive } }`, the fields this app changes; `pack` only when set.
    public var patch: JSONObject {
        var n: JSONObject = ["look": .string(look), "theme": .string(theme), "adaptive": .bool(adaptive)]
        if let pack { n["pack"] = .string(pack) }
        return ["next": .object(n)]
    }
}

/// GET /api/chat-folders: a folder of chats from any project folder or device. A chat sits in one folder at most.
public struct ChatFolder: Sendable, Hashable, Codable, Identifiable {
    /// The colours this app offers (the web's FOLDER_SWATCHES); the hub takes a longer list.
    public static let colors = ["violet", "blue", "teal", "green", "amber", "red"]
    public static let icons = ["folder", "book", "home", "code", "shield", "flask", "briefcase", "star"]

    public var id: String
    public var name: String
    public var color: String?
    public var icon: String?
    public var position = 0
    /// Session ids, newest added first.
    public var sessions: [String] = []

    public init(id: String, name: String, color: String? = nil, icon: String? = nil, position: Int = 0, sessions: [String] = []) {
        self.id = id
        self.name = name
        self.color = color
        self.icon = icon
        self.position = position
        self.sessions = sessions
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.or(.name, "")
        let col: String? = try? c.opt(.color)
        let ic: String? = try? c.opt(.icon)
        color = col
        icon = ic
        position = (try? c.or(.position, 0)) ?? 0
        sessions = (try? c.or(.sessions, [String]())) ?? []
    }
}

/// The side panel's folder helpers (web features/next/side/folders.ts).
public enum ChatFolders {
    /// Every chat id that sits in a folder: those leave the regular list.
    public static func filed(_ list: [ChatFolder]) -> Set<String> { Set(list.flatMap(\.sessions)) }

    public static func folderOf(_ list: [ChatFolder], _ sessionId: String) -> ChatFolder? {
        list.first { $0.sessions.contains(sessionId) }
    }

    /// The list after moving a chat into a folder (nil: out of every folder), first in its new folder.
    public static func moved(_ list: [ChatFolder], _ sessionId: String, to folderId: String?) -> [ChatFolder] {
        list.map { f in
            var f = f
            let rest = f.sessions.filter { $0 != sessionId }
            f.sessions = f.id == folderId ? [sessionId] + rest : rest
            return f
        }
    }

    /// A folder's rows, in its own order: the chats this device has loaded, from any mode, project or
    /// device; a filter keeps the titles that contain it.
    public static func rows(_ f: ChatFolder, sessions: [Session], waiting: Set<String> = [], query: String = "") -> [Recent] {
        let byId = Dictionary(sessions.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        let needle = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return f.sessions.compactMap { byId[$0] }
            .filter { !$0.archived && (needle.isEmpty || Panel.title($0).lowercased().contains(needle)) }
            .map { Recent(id: $0.id, title: Panel.title($0), isChat: $0.isChat, dot: Panel.dot($0, asked: waiting.contains($0.id)), unread: Panel.unread($0)) }
    }

    /// The ids with `id` moved `by` places (clamped).
    public static func shifted(_ ids: [String], _ id: String, by: Int) -> [String] {
        guard let i = ids.firstIndex(of: id) else { return ids }
        var rest = ids
        rest.remove(at: i)
        rest.insert(id, at: min(max(i + by, 0), rest.count))
        return rest
    }
}
