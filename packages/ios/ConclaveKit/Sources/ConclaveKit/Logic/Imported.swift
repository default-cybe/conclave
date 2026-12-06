import Foundation

/// Imported chats (hub core/src/session/imported.ts, Android logic/Imported.kt): a chat copied in
/// from claude.ai, ChatGPT, Claude Code, Codex or Gemini CLI is stored archived and tagged
/// "imported", with meta.import saying where it came from. Until the owner writes in it, it sits in
/// an "Imported" group, newest first by its original date, with its source and that date. The first
/// message sent unarchives it and stamps meta.import.continuedAt.
public enum Imported {
    public static let key = "imported"
    public static let words = "Imported"
    /// How many rows the sidebar lists at most.
    public static let limit = 30

    private static let sources = [
        "claude-code": "Claude Code", "codex": "Codex", "gemini": "Gemini CLI",
        "opencode": "OpenCode", "claude-ai": "claude.ai", "chatgpt": "ChatGPT",
    ]

    private static func mark(_ s: Session) -> JSONValue? { s.meta?["import"] }

    /// Imported, archived as the import left it, never written in here, not a merge's duplicate.
    public static func inImported(_ s: Session) -> Bool {
        guard s.tags.contains("imported"), s.archived else { return false }
        return (mark(s)?["continuedAt"]?.number ?? 0) == 0 && mark(s)?["duplicateOf"]?.string == nil
    }

    /// Where it came from, by name: "claude.ai". Nil with no import record.
    public static func source(_ s: Session) -> String? {
        guard let src = mark(s)?["source"]?.string ?? s.tags.first(where: { sources[$0] != nil }) else { return nil }
        return sources[src] ?? src
    }

    /// When the chat started at its source; the group sorts by it, newest first.
    public static func date(_ s: Session) -> Int64 {
        if let c = mark(s)?["createdAt"]?.number, c > 0 { return Int64(c) }
        return s.createdAt > 0 ? s.createdAt : s.updatedAt
    }

    /// "claude.ai, 2 May" this year, "ChatGPT, Sep 2025" before.
    public static func label(_ s: Session, now: Int64 = nowMs(), zone: TimeZone = .current) -> String {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = zone
        let day = Date(timeIntervalSince1970: Double(date(s)) / 1000)
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_GB")
        f.timeZone = zone
        let sameYear = cal.component(.year, from: day) == cal.component(.year, from: Date(timeIntervalSince1970: Double(now) / 1000))
        f.dateFormat = sameYear ? "d MMM" : "MMM yyyy"
        let d = f.string(from: day)
        return source(s).map { "\($0), \(d)" } ?? d
    }
}

/// Delegated work (docs/DESIGN.md 43, hub core/src/session/delegated.ts, Android Drawer.kt
/// Delegated): a session a Delegate call started runs under its caller, tagged "delegated", with
/// meta.delegate saying where it ran. Move to main list clears the marks and keeps meta.delegate as
/// meta.movedFrom; from then on it is a normal session.
public enum Delegated {
    public static let key = "delegated"
    public static let words = "Delegated work"
    public static let limit = 30

    public static func moved(_ s: Session) -> Bool { s.meta?["movedFrom"]?.object != nil }

    /// A Delegate call's session still in Delegated work.
    public static func isDelegated(_ s: Session) -> Bool {
        !moved(s) && (s.meta?["delegate"]?.object != nil || s.tags.contains("delegated"))
    }

    /// It runs under another session; a moved one stands on its own.
    public static func underParent(_ s: Session) -> Bool { s.parentId != nil && !moved(s) }

    private static func mark(_ s: Session) -> JSONValue? { s.meta?["delegate"] ?? s.meta?["movedFrom"] }

    /// "Code on MadX Arch", "Assistant on homelab": the device by its name now, else the name the call saw.
    public static func who(_ s: Session, devices: [String: Device]) -> String {
        let to = mark(s)?["to"]?.string
        let who = to == "assistant" || (to == nil && StartMode.of(s) == .assistant) ? "Assistant" : "Code"
        let named = devices[s.device]?.name.trimmingCharacters(in: .whitespaces)
        let saw = mark(s)?["deviceName"]?.string
        let where_ = [named, saw, s.device].compactMap { $0 }.first { !$0.trimmingCharacters(in: .whitespaces).isEmpty }
        return where_.map { "\(who) on \($0)" } ?? who
    }

    /// "from Capstone chat", "from Plan my week in Assistant", "from Fix auth in Code"; nil when it is gone.
    public static func from(_ parent: Session?) -> String? {
        guard let p = parent else { return nil }
        let mode = StartMode.of(p)
        let t = p.title.trimmingCharacters(in: .whitespacesAndNewlines)
        let title = t.isEmpty ? (mode == .chat ? "a chat" : "a session") : t
        switch mode {
        case .chat: return title.range(of: #"\bchat$"#, options: [.regularExpression, .caseInsensitive]) != nil ? "from \(title)" : "from \(title) chat"
        case .assistant: return "from \(title) in Assistant"
        case .code, .security: return "from \(title) in Code"
        }
    }
}
