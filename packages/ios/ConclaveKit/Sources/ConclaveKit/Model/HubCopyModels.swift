import Foundation

// Move to hub and Move back (core client/projects.ts HubCopyPreview, HubBackPreview; web chat/HubCopy.tsx),
// and Send to friend (core client/friends.ts FriendSharePreview; web friends/SendDialog.tsx). Optional fields:
// the hub leaves out what does not apply, and an app never fails a sheet on a missing one.

/// meta.hubCopy of a session copied to the hub: where it came from, for Move back.
public struct HubCopyRecord: Sendable, Hashable, Decodable {
    public var device: String?
    public var deviceName: String?
    public var root: String?
    public var hubPath: String?
    /// Double: meta comes back through JSONValue, which holds numbers as Double.
    public var copiedAt: Double?

    public static func of(_ s: Session) -> HubCopyRecord? {
        guard let v = s.meta?["hubCopy"], v.object != nil, let d = try? JSONEncoder().encode(v) else { return nil }
        return try? JSONDecoder().decode(HubCopyRecord.self, from: d)
    }
}

/// GET /api/sessions/:id/hub-copy: what Move to hub would copy, and where.
public struct HubCopyPreview: Sendable, Hashable, Decodable {
    public var deviceName: String?
    public var path: String?
    public var target: String?
    public var fits: Bool?
    /// "1.2 GB, 48,113 files to /srv/conclave-projects/pc/portfolio", or why it cannot.
    public var line: String?
    public var running: Bool?
}

public struct HubBackFile: Sendable, Hashable, Decodable, Identifiable {
    public var path: String
    /// added, changed or deleted
    public var change: String?
    public var conflict: Bool?
    public var diff: String?
    public var id: String { path }
}

/// GET /api/sessions/:id/hub-copy/back: what changed on the hub since the copy.
public struct HubBackPreview: Sendable, Hashable, Decodable {
    public var deviceName: String?
    public var online: Bool?
    public var devicePath: String?
    public var files: [HubBackFile]?
    public var conflicts: Int?
    public var deviceOnly: Int?
    public var truncated: Bool?
    public var line: String?
}

/// The hubcopy.progress event.
public struct HubCopyProgress: Sendable, Hashable, Decodable {
    public var sessionId: String
    /// to-hub or back
    public var direction: String?
    /// measuring, copying, manifest, done, failed or cancelled
    public var phase: String
    public var bytes: Int64?
    public var files: Int?
    public var totalBytes: Int64?
    public var line: String?

    public var finished: Bool { ["done", "failed", "cancelled"].contains(phase) }

    /// "Copying: 120 MB of about 1.2 GB, 4,210 files", "Failed. Disk full."
    public var words: String {
        let names = ["measuring": "Measuring", "copying": "Copying", "manifest": "Recording what was copied", "done": "Done", "failed": "Failed", "cancelled": "Cancelled"]
        var s = names[phase] ?? phase.capitalized
        let size = { (b: Int64) in ByteCountFormatter.string(fromByteCount: b, countStyle: .file) }
        if phase == "copying" {
            s += ": \(size(bytes ?? 0))"
            if let t = totalBytes, t > 0 { s += " of about \(size(t))" }
            if let f = files, f > 0 { s += ", \(f.formatted()) files" }
        }
        if let l = line, !l.isEmpty, phase == "failed" || phase == "done" { s += ". \(l)" }
        return s
    }
}

/// One value a text rule found, which the sender may keep anyway.
public struct RedactionItem: Sendable, Hashable, Decodable, Identifiable {
    public var id: String
    /// secret, path, privateIp, email or hostname
    public var rule: String?
    public var original: String?
}

/// POST /api/shares/preview: what a share would carry.
public struct FriendSharePreview: Sendable, Hashable, Decodable {
    public var title: String?
    public var messages: Int?
    public var total: Int?
    public var sessions: Int?
    public var items: [RedactionItem]?
    public var bytes: Int64?
    public var warnings: [String]?
}

/// The review's choices (web lib/shares.ts reviewStart, reviewOptions).
public struct ShareChoices: Sendable, Hashable {
    /// full, summary or none
    public var toolOutput = "full"
    public var attachments = true
    public var thinking = false
    /// none, diff or git-bundle; a chat carries no code
    public var code: String
    public var keep: Set<String> = []

    public init(chat: Bool) { code = chat ? "none" : "diff" }

    /// The body of preview and send, keep sorted so the same choices ask the same question.
    public func body(_ sessionId: String) -> JSONObject {
        var o: JSONObject = ["sessionId": .string(sessionId), "toolOutput": .string(toolOutput), "attachments": .bool(attachments), "thinking": .bool(thinking), "code": .string(code)]
        if !keep.isEmpty { o["keep"] = .array(keep.sorted().map { .string($0) }) }
        return o
    }
}

public enum SessionMenuRules {
    /// A delegated or subagent session, or a friend's reference copy, is not sent on (web canSend).
    public static func canSend(_ s: Session) -> Bool {
        s.parentId == nil && s.meta?["friendShare"]?["role"]?.string != "reference"
    }

    /// A Code session with a real folder (web meeting/links.ts canScheduleHere).
    /// shortcut: the kit reads kind "meeting" as agent, so a meeting session also offers it; upgrade when SessionKind gets meeting.
    public static func canScheduleHere(_ s: Session) -> Bool {
        !s.isChat && !s.cwd.isEmpty && s.cwd != "~" && s.cwd != "/"
    }

    /// "Send to Sam's hub", "Send to Sam's hub and Lab server", "Send to 3 friends".
    public static func sendLabel(_ names: [String]) -> String {
        switch names.count {
        case 0: return "Send"
        case 1: return "Send to \(names[0])"
        case 2: return "Send to \(names[0]) and \(names[1])"
        default: return "Send to \(names.count) friends"
        }
    }
}

extension ConclaveClient {
    public func hubCopyPreview(_ id: String) async throws -> HubCopyPreview { try await get(["api", "sessions", id, "hub-copy"]) }

    /// Starts the copy; hubcopy.progress events follow.
    public func moveToHub(_ id: String) async throws {
        try await sendUnit("POST", ["api", "sessions", id, "move"], JSONValue.object(["device": .string("local"), "copy": .bool(true)]))
    }

    public func cancelHubCopy(_ id: String) async throws { try await sendUnit("DELETE", ["api", "sessions", id, "hub-copy"]) }

    public func hubBackPreview(_ id: String) async throws -> HubBackPreview { try await get(["api", "sessions", id, "hub-copy", "back"]) }

    public func moveBack(_ id: String, skipConflicts: Bool, deleteRemoved: Bool) async throws {
        try await sendUnit("POST", ["api", "sessions", id, "hub-copy", "back"], JSONValue.object(["skipConflicts": .bool(skipConflicts), "deleteRemoved": .bool(deleteRemoved)]))
    }

    public func previewShare(_ sessionId: String, _ c: ShareChoices) async throws -> FriendSharePreview {
        try await send("POST", ["api", "shares", "preview"], JSONValue.object(c.body(sessionId)))
    }

    public func sendShare(_ sessionId: String, _ c: ShareChoices, to: [String], title: String, note: String) async throws {
        var b = c.body(sessionId)
        b["to"] = .array(to.map { .string($0) })
        if !title.isEmpty { b["title"] = .string(title) }
        if !note.isEmpty { b["note"] = .string(note) }
        try await sendUnit("POST", ["api", "shares"], JSONValue.object(b))
    }
}
