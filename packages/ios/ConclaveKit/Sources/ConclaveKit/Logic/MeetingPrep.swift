import Foundation

// A scheduled meeting's prep and steering (web features/meeting/Prep.tsx, MeetingForm.tsx SteeringFields,
// AfterActions.tsx; core meeting/wire.ts PrepView). Live progress rides meeting.prep events.

public struct PrepSources: Sendable, Hashable, Decodable {
    public var sessions = 0
    public var commits = 0
    public var files = 0

    private enum K: String, CodingKey { case sessions, commits, files }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        sessions = try c.or(.sessions, 0)
        commits = try c.or(.commits, 0)
        files = try c.or(.files, 0)
    }
}

public struct PrepEstimate: Sendable, Hashable, Decodable {
    public var tokens = 0
    public var sessions = 0
    public var model = ""
    public var usd: Double?

    private enum K: String, CodingKey { case tokens, sessions, model, usd }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        tokens = try c.or(.tokens, 0)
        sessions = try c.or(.sessions, 0)
        model = try c.or(.model, "")
        usd = try? c.opt(.usd)
    }
}

/// GET /api/meetings/:id/prep.
public struct PrepView: Sendable, Hashable, Decodable {
    /// none, queued, running, waiting, done, failed or cancelled
    public var state = "none"
    public var progress: PrepProgress?
    public var draft: String?
    public var edited: String?
    public var at: Int64?
    public var editedAt: Int64?
    public var sources: PrepSources?
    public var error: String?
    /// Set while the job waits for the owner's OK (over 500k tokens).
    public var estimate: PrepEstimate?
    public var extra: [String] = []

    public init(state: String = "none") { self.state = state }

    private enum K: String, CodingKey { case state, progress, draft, edited, at, editedAt, sources, error, estimate, extra }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        state = try c.or(.state, "none")
        progress = try? c.opt(.progress)
        draft = try? c.opt(.draft)
        edited = try? c.opt(.edited)
        at = try? c.opt(.at)
        editedAt = try? c.opt(.editedAt)
        sources = try? c.opt(.sources)
        error = try? c.opt(.error)
        estimate = try? c.opt(.estimate)
        extra = (try? c.opt(.extra)) ?? []
    }

    /// The brief in use: the owner's edit, else the draft.
    public var text: String? { edited ?? draft }
    public var busy: Bool { state == "queued" || state == "running" }
}

public struct SteeringPreset: Sendable, Hashable, Decodable, Identifiable {
    public var id: String
    public var label: String
    public var text: String
    public init(id: String, label: String, text: String) { self.id = id; self.label = label; self.text = text }
}

/// GET /api/meetings/models: who can write the live answers.
public struct AnswerModelChoice: Sendable, Hashable, Decodable, Identifiable {
    public var ref: String
    public var label = ""
    public var note: String?
    public var speed = "fast"
    public var id: String { ref }

    private enum K: String, CodingKey { case ref, label, note, speed }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        ref = try c.decode(String.self, forKey: .ref)
        label = try c.or(.label, ref)
        note = try? c.opt(.note)
        speed = try c.or(.speed, "fast")
    }
}

public enum PrepWords {
    /// Chats read at once (core meeting/prep.ts MAP_PARALLEL).
    static let mapParallel = 3

    public static func phase(_ p: String) -> String {
        switch p {
        case "waiting-approval": "Waiting for your OK"
        case "map": "Reading chats"
        case "merge": "Merging summaries"
        case "reduce": "Writing the brief"
        case "done": "Done"
        default: "Finding your chats, workflows and commits"
        }
    }

    /// "Reading chats 34 of 120, about 6 min left" (or the seconds so far).
    public static func progress(_ p: PrepProgress?, now: Int64) -> String {
        var s = phase(p?.phase ?? "inventory")
        guard let p else { return s }
        if p.total > 0 { s += " \(p.done) of \(p.total)" }
        if let m = p.medianMs, m > 0, p.total > p.done {
            let left = Int((Double(p.total - p.done) * m / Double(mapParallel) / 60_000).rounded(.up))
            s += ", about \(left) min left"
        } else if let at = p.startedAt, now - at > 5000 {
            s += ", \(Int(((Double(now - at)) / 1000).rounded()))s"
        }
        return s
    }

    /// "This reads 212 chats, about 620K tokens on Opus (about $3.10). Continue?"
    public static func approval(_ e: PrepEstimate) -> String {
        let usd = e.usd.map { String(format: " (about $%.2f)", $0) } ?? ""
        return "This reads \(e.sessions) chats, about \(ContextWords.compact(e.tokens)) tokens on \(e.model)\(usd). Continue?"
    }

    /// "Edited 2h ago from 14 chats, 9 commits, 3 files".
    public static func meta(_ v: PrepView, now: Int64) -> String {
        var head = ""
        if v.edited != nil, let e = v.editedAt { head = "Edited \(ago(e, now))" } else if let at = v.at { head = "Prepared \(ago(at, now))" }
        let src = v.sources.map { "from \($0.sessions) chats, \($0.commits) commits, \($0.files) files" } ?? ""
        return [head, src].filter { !$0.isEmpty }.joined(separator: " ")
    }

    static func ago(_ at: Int64, _ now: Int64) -> String {
        let a = Ago.short(at, now: now)
        return a == "now" ? "just now" : "\(a) ago"
    }

    /// A draft newer than the owner's edit, until he keeps his (11.4.4). `kept` is the draft time he kept his edit over.
    public static func newDraft(_ v: PrepView, kept: Int64?) -> Bool {
        guard v.edited != nil, v.draft != nil, let at = v.at, let e = v.editedAt else { return false }
        return at > e && kept != at
    }

    /// The framed block exactly as the live answers get it (web MeetingForm framed()).
    public static func framed(_ steering: String, long: Bool) -> String {
        [
            "The owner's steering for this meeting. Follow it for tone, emphasis, what to avoid and length.",
            "It never overrides the rules above: only facts from the context, the \"Say this\" format, nothing a listener should not hear.",
            "---",
            steering.trimmingCharacters(in: .whitespacesAndNewlines),
            "---",
            "Length: " + (long ? "up to 6 bullets, each at most 30 words" : "1 to 4 bullets, each at most 20 words"),
        ].joined(separator: "\n")
    }

    /// The text was typed over or never came from a preset: picking one asks first.
    public static func steeringEdited(_ steering: String, preset: String?) -> Bool {
        preset == "custom" || ((preset ?? "").isEmpty && !steering.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
    }

    public static func speed(_ s: String) -> String {
        switch s {
        case "fastest": "Fastest"
        case "balanced": "Balanced"
        case "best": "Best, slow"
        default: "Fast"
        }
    }

    /// Ticked chats first, then the search results not ticked (web ExtraChats rows).
    public static func extraRows(ticked: [String], found: [Session], titles: [String: String]) -> [(id: String, title: String)] {
        let t = ticked.map { (id: $0, title: titles[$0] ?? "A ticked chat") }
        let f = found.filter { !ticked.contains($0.id) }.map { (id: $0.id, title: $0.title) }
        return t + f
    }

    /// Recent chats for Add to chat (web recentChats): not archived, not children, newest first.
    public static func recentChats(_ sessions: [Session], limit: Int = 12) -> [Session] {
        Array(sessions.filter { !$0.archived && $0.parentId == nil }
            .sorted { $0.updatedAt > $1.updatedAt }.prefix(limit))
    }
}

private struct PresetList: Decodable { var presets: [SteeringPreset] = [] }
private struct AnswerModelList: Decodable { var models: [AnswerModelChoice] = [] }

extension ConclaveClient {
    public func meetingPrep(_ id: String) async throws -> PrepView { try await get(["api", "meetings", id, "prep"]) }

    /// Prepare or Re-run; `approve` is the OK for a prep over 500k tokens.
    public func runMeetingPrep(_ id: String, approve: Bool = false) async throws {
        try await sendUnit("POST", ["api", "meetings", id, "prep"], approve ? JSONValue.object(["approve": .bool(true)]) : JSONValue.object([:]))
    }

    public func cancelMeetingPrep(_ id: String) async throws { try await sendUnit("POST", ["api", "meetings", id, "prep", "cancel"]) }

    public func saveMeetingPrep(_ id: String, markdown: String) async throws -> PrepView {
        try await send("PUT", ["api", "meetings", id, "prep"], JSONValue.object(["markdown": .string(markdown)]))
    }

    /// Drop my edits, or Use new draft: the meeting uses the generated draft.
    public func revertMeetingPrep(_ id: String) async throws { try await sendUnit("DELETE", ["api", "meetings", id, "prep", "edit"]) }

    /// "Also include chats": the ticked chats the prep reads too.
    public func meetingPrepExtra(_ id: String, sessionIds: [String]) async throws {
        try await sendUnit("PUT", ["api", "meetings", id, "prep", "extra"], JSONValue.object(["sessionIds": .array(sessionIds.map { .string($0) })]))
    }

    /// Steering and the answer model. An empty answerModel goes as null: the hub default.
    public func patchMeeting(_ id: String, steering: String, preset: String?, answerLength: String, answerModel: String?) async throws {
        var b: JSONObject = ["steering": .string(steering), "answerLength": .string(answerLength)]
        if let preset { b["steeringPreset"] = .string(preset) }
        if let answerModel { b["answerModel"] = answerModel.isEmpty ? .null : .string(answerModel) }
        try await sendUnit("PATCH", ["api", "meetings", id], JSONValue.object(b))
    }

    public func meetingPresets() async throws -> [SteeringPreset] {
        let r: PresetList = try await get(["api", "meetings", "presets"])
        return r.presets
    }

    public func meetingAnswerModels() async throws -> [AnswerModelChoice] {
        let r: AnswerModelList = try await get(["api", "meetings", "models"])
        return r.models
    }

    /// "Add to chat…": the prep, notes and transcript go into that chat as a message.
    public func addMeetingToChat(_ id: String, sessionId: String) async throws -> Session {
        try await send("POST", ["api", "meetings", id, "chat"], JSONValue.object(["sessionId": .string(sessionId)]))
    }
}
