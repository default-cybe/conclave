import Foundation

// Listening on this device (core meeting/wire.ts; desktop src-tauri meeting/cloud.rs and upload.rs).
// The iPad or iPhone mic streams 16 kHz s16le audio straight to the provider the hub picked, with a
// short-lived token from POST stt-token, and posts the text as segments. One mic hears the room, so
// every segment is the "them" channel: the hub answers their questions.

/// POST /api/meetings/:id/stt-token. No description: it holds the token.
public struct SttToken: Sendable, Decodable {
    /// assemblyai or deepgram
    public var provider: String
    public var url: String
    public var token: String
    public var expiresAt: Double

    public init(provider: String, url: String, token: String, expiresAt: Double) {
        self.provider = provider
        self.url = url
        self.token = token
        self.expiresAt = expiresAt
    }

    /// The socket address with the audio format (and AssemblyAI's token) added where the hub left
    /// them out, and the Authorization header Deepgram wants: Bearer for a JWT, Token for a temporary key.
    public func request() -> URLRequest? {
        guard var c = URLComponents(string: url), c.scheme == "wss" || c.scheme == "ws" else { return nil }
        var items = c.queryItems ?? []
        func add(_ k: String, _ v: String) { if !items.contains(where: { $0.name == k }) { items.append(URLQueryItem(name: k, value: v)) } }
        add("sample_rate", "16000")
        var auth: String?
        if provider == "deepgram" {
            add("encoding", "linear16")
            add("channels", "1")
            auth = (token.filter { $0 == "." }.count == 2 ? "Bearer " : "Token ") + token
        } else {
            add("encoding", "pcm_s16le")
            add("token", token)
        }
        c.queryItems = items
        guard let u = c.url else { return nil }
        var r = URLRequest(url: u)
        if let auth { r.setValue(auth, forHTTPHeaderField: "Authorization") }
        return r
    }

    /// The message that ends the stream cleanly; Deepgram also wants a KeepAlive every 5 s of silence.
    public var closeMessage: String { provider == "deepgram" ? #"{"type":"CloseStream"}"# : #"{"type":"Terminate"}"# }
    public var keepAlive: String? { provider == "deepgram" ? #"{"type":"KeepAlive"}"# : nil }
}

/// One view of a spoken turn: ms from the start of this socket's audio.
public struct SttTurn: Sendable, Hashable {
    public var text: String
    public var final: Bool
    public var startMs: Int64
    public var endMs: Int64
    public init(text: String, final: Bool, startMs: Int64, endMs: Int64) {
        self.text = text
        self.final = final
        self.startMs = startMs
        self.endMs = endMs
    }
}

public struct SttError: Error, Sendable, Equatable {
    public var message: String
    public init(message: String) { self.message = message }
}

/// Provider messages to turns (desktop cloud.rs Mapper). AssemblyAI sends whole turns; Deepgram
/// finalizes pieces (is_final) and ends the utterance (speech_final or UtteranceEnd).
public struct SttMapper: Sendable {
    let deepgram: Bool
    /// AssemblyAI with format_turns=true: the final is the formatted copy of the end of turn.
    let formatted: Bool
    var done: [String] = []
    var start: Int64?
    var end: Int64 = 0

    public init(provider: String, url: URL?) {
        deepgram = provider == "deepgram"
        let q = url.flatMap { URLComponents(url: $0, resolvingAgainstBaseURL: false)?.queryItems } ?? []
        formatted = q.contains { $0.name == "format_turns" && $0.value == "true" }
    }

    public mutating func on(_ text: String) throws -> SttTurn? {
        guard let v = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any] else {
            throw SttError(message: "unreadable message from the provider")
        }
        let kind = v["type"] as? String ?? ""
        if let e = v["error"] as? String { throw SttError(message: "provider error: \(e)") }
        if kind == "Error" { throw SttError(message: "provider error: \((v["description"] ?? v["message"]) as? String ?? "unknown")") }
        return deepgram ? deepgramTurn(v, kind) : assemblyTurn(v, kind)
    }

    private func assemblyTurn(_ v: [String: Any], _ kind: String) -> SttTurn? {
        guard kind == "Turn" else { return nil }
        let endOfTurn = v["end_of_turn"] as? Bool ?? false
        let final = endOfTurn && ((v["turn_is_formatted"] as? Bool ?? false) || !formatted)
        let words = v["words"] as? [[String: Any]] ?? []
        let t = (v["transcript"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        // a partial's transcript has only its finished words; the words list has the newest too
        let w = words.compactMap { $0["text"] as? String }
        let text = final && !t.isEmpty ? t : (w.isEmpty ? t : w.joined(separator: " "))
        guard !text.trimmingCharacters(in: .whitespaces).isEmpty else { return nil }
        let s = Self.int(words.first?["start"])
        let e = words.last.map { Self.int($0["end"]) } ?? s
        return SttTurn(text: text, final: final, startMs: s, endMs: e)
    }

    private mutating func deepgramTurn(_ v: [String: Any], _ kind: String) -> SttTurn? {
        if kind == "UtteranceEnd" { return take() }
        guard kind == "Results" else { return nil }
        let alt = ((v["channel"] as? [String: Any])?["alternatives"] as? [[String: Any]])?.first
        let t = (alt?["transcript"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let s = Self.sec(v["start"])
        let e = s + Self.sec(v["duration"])
        if v["is_final"] as? Bool ?? false {
            if !t.isEmpty {
                done.append(t)
                if start == nil { start = s }
                end = e
            }
            if v["speech_final"] as? Bool ?? false { return take() }
            if done.isEmpty { return nil }
            return SttTurn(text: done.joined(separator: " "), final: false, startMs: start ?? s, endMs: end)
        }
        if t.isEmpty && done.isEmpty { return nil }
        return SttTurn(text: (done + (t.isEmpty ? [] : [t])).joined(separator: " "), final: false, startMs: start ?? s, endMs: e)
    }

    private mutating func take() -> SttTurn? {
        guard !done.isEmpty else { return nil }
        let t = SttTurn(text: done.joined(separator: " "), final: true, startMs: start ?? 0, endMs: end)
        done = []
        start = nil
        return t
    }

    static func int(_ a: Any?) -> Int64 { (a as? NSNumber)?.int64Value ?? 0 }
    static func sec(_ a: Any?) -> Int64 { max(0, Int64(((a as? NSNumber)?.doubleValue ?? 0) * 1000)) }
}

public struct MeetingSegment: Sendable, Hashable, Encodable {
    public var seq: Int
    public var channel = "them"
    public var startMs: Int64
    public var endMs: Int64
    public var text: String
    public var final: Bool
    public var speechEndAt: Int64?
    public var finalAt: Int64?

    public init(seq: Int, startMs: Int64, endMs: Int64, text: String, final: Bool, speechEndAt: Int64? = nil, finalAt: Int64? = nil) {
        self.seq = seq
        self.startMs = startMs
        self.endMs = max(startMs, endMs)
        self.text = String(text.prefix(2000))
        self.final = final
        self.speechEndAt = speechEndAt
        self.finalAt = finalAt
    }
}

/// Turns to segments: a partial keeps its seq until its final, then the next turn takes seq + 1.
public struct SegmentSeq: Sendable {
    public private(set) var next = 0
    /// The turn heard last while it is still a partial.
    private var open: MeetingSegment?
    public init() {}
    public mutating func segment(_ t: SttTurn, offsetMs: Int64, now: Int64) -> MeetingSegment {
        let s = MeetingSegment(seq: next, startMs: t.startMs + offsetMs, endMs: t.endMs + offsetMs, text: t.text, final: t.final,
                               speechEndAt: t.final ? now : nil, finalAt: t.final ? now : nil)
        if t.final { next += 1; open = nil } else { open = s }
        return s
    }

    /// Pause or End cut the mic mid-turn: the words so far become that turn's final (the notes read
    /// only finals), and the next turn takes seq + 1. Nil when the last turn already ended.
    public mutating func close(now: Int64) -> MeetingSegment? {
        guard var s = open else { return nil }
        s.final = true
        s.speechEndAt = now
        s.finalAt = now
        open = nil
        next = max(next, s.seq + 1)
        return s
    }

    /// A new listener on a meeting that already holds finals (a reopen, a relaunch): the hub ignores
    /// a seq it holds as final, so the next turn starts after its last one (-1 when none).
    public mutating func resume(after last: Int) { next = max(next, last + 1) }
}

/// The waiting segments (desktop upload.rs Outbox): a newer view of a seq replaces the waiting
/// partial; past 256 the oldest partial goes first, then the oldest final.
public struct SegmentOutbox: Sendable {
    public static let capacity = 256
    public private(set) var items: [MeetingSegment] = []
    public private(set) var dropped = 0
    public init() {}

    public mutating func push(_ s: MeetingSegment) {
        items.removeAll { !$0.final && $0.channel == s.channel && $0.seq == s.seq }
        items.append(s)
        while items.count > Self.capacity {
            items.remove(at: items.firstIndex { !$0.final } ?? 0)
            dropped += 1
        }
    }

    /// 1 to 32 segments under 48 KB, off the front.
    public mutating func take() -> [MeetingSegment] {
        var out: [MeetingSegment] = []
        var bytes = 0
        while let s = items.first {
            let size = s.text.utf8.count * 2 + 120
            if out.count == 32 || (!out.isEmpty && bytes + size > 48 * 1024) { break }
            bytes += size
            out.append(items.removeFirst())
        }
        return out
    }

    /// A failed post puts its batch back in front.
    public mutating func putBack(_ batch: [MeetingSegment]) {
        for s in batch.reversed() where !items.contains(where: { $0.seq == s.seq && $0.channel == s.channel }) { items.insert(s, at: 0) }
    }

    /// End meeting: every waiting segment, a batch at a time, each post awaited. A failed post puts
    /// its batch back, keeps the rest and throws, so nothing is lost before the notes are written.
    public mutating func drain(_ post: @Sendable ([MeetingSegment]) async throws -> Void) async throws {
        while true {
            let batch = take()
            if batch.isEmpty { return }
            do { try await post(batch) } catch {
                putBack(batch)
                throw error
            }
        }
    }
}

public struct MeetingAnswer: Sendable, Hashable, Decodable, Identifiable {
    public var id: String
    public var messageId = ""
    /// question, answer-now or speculative
    public var trigger = ""
    public var question = ""
    /// streaming, done, cancelled or failed
    public var state = ""
    public var createdAt: Int64 = 0
    public var error: String?
    public var model: String?
    /// Hub-clock times for "First word 0.8 s after they stopped, done in 2.4 s" (web answerTimings).
    public var firstTokenAt: Int64?
    public var segmentEndAt: Int64?
    public var speechEndAt: Int64?
    public var paintedAt: Int64?
    public var doneAt: Int64?

    public init(id: String, messageId: String, question: String = "", state: String = "done", createdAt: Int64 = 0) {
        self.id = id
        self.messageId = messageId
        self.question = question
        self.state = state
        self.createdAt = createdAt
    }

    private enum K: String, CodingKey { case id, messageId, trigger, question, state, createdAt, error, model, firstTokenAt, segmentEndAt, speechEndAt, paintedAt, doneAt }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        id = try c.decode(String.self, forKey: .id)
        messageId = try c.or(.messageId, "")
        trigger = try c.or(.trigger, "")
        question = try c.or(.question, "")
        state = try c.or(.state, "")
        createdAt = try c.or(.createdAt, 0)
        error = try? c.opt(.error)
        model = try? c.opt(.model)
        firstTokenAt = try? c.opt(.firstTokenAt)
        segmentEndAt = try? c.opt(.segmentEndAt)
        speechEndAt = try? c.opt(.speechEndAt)
        paintedAt = try? c.opt(.paintedAt)
        doneAt = try? c.opt(.doneAt)
    }
}

/// GET /api/meetings/:id: the meeting and its live answers, newest last.
public struct MeetingLive: Sendable, Decodable {
    public var meeting: Meeting
    public var answers: [MeetingAnswer] = []
    public var audioClientId: String?
    /// The final words heard, oldest first: the page's Transcript (Me/Them).
    public var segments: [Heard] = []
    public var files: [MeetingFile] = []
    /// Why the live answers' model is not a fast one, when it is not.
    public var liveNote: String?

    public struct Heard: Sendable, Hashable, Decodable {
        public var seq = 0
        /// me or them
        public var channel = "them"
        public var text = ""
        public init(seq: Int, channel: String, text: String) { self.seq = seq; self.channel = channel; self.text = text }
        private enum K: String, CodingKey { case seq, channel, text }
        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: K.self)
            seq = try c.or(.seq, 0)
            channel = try c.or(.channel, "them")
            text = try c.or(.text, "")
        }
    }

    public struct MeetingFile: Sendable, Hashable, Decodable, Identifiable {
        public var id = ""
        public var name = ""
        public var size = 0
        /// Why some or all of its text is missing.
        public var note: String?
        private enum K: String, CodingKey { case id, name, size, note }
        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: K.self)
            id = try c.or(.id, "")
            name = try c.or(.name, "")
            size = try c.or(.size, 0)
            note = try? c.opt(.note)
        }
    }

    private struct LiveModel: Decodable { var note: String? }
    private enum K: String, CodingKey { case answers, audioClientId, segments, files, liveModel }
    /// The highest final seq heard on a channel, -1 when none (the hub's lastSeq): the detail holds the newest finals.
    public func lastSeq(_ channel: String) -> Int { segments.filter { $0.channel == channel }.map(\.seq).max() ?? -1 }

    public init(from decoder: Decoder) throws {
        meeting = try Meeting(from: decoder)
        let c = try decoder.container(keyedBy: K.self)
        answers = (try? c.decode([MeetingAnswer].self, forKey: .answers)) ?? []
        audioClientId = try? c.opt(.audioClientId)
        segments = (try? c.decode([Heard].self, forKey: .segments)) ?? []
        files = (try? c.decode([MeetingFile].self, forKey: .files)) ?? []
        liveNote = (try? c.decode(LiveModel.self, forKey: .liveModel))?.note
    }
}

public enum ListenWords {
    /// Whether this device can start or join listening: another app holds a live meeting.
    public static func canListen(_ m: Meeting, holder: String?, me: String) -> Bool {
        switch m.status {
        case "scheduled", "preparing", "ready": return true
        case "live", "paused": return holder == nil || holder == me
        default: return false
        }
    }

    /// What a failed stt-token means: 409 is Local (speech to text on this device), else the hub's words.
    public static func tokenLocal(_ e: Error) -> Bool { (e as? ConclaveAPIError)?.status == 409 }

    /// Why Local cannot start, or nil: it never falls back to Apple's servers, so a device that cannot
    /// recognize speech on its own records nothing and the owner picks a network provider instead.
    public static func localBlock(authorized: Bool, onDevice: Bool) -> String? {
        if !authorized { return "Turn on Speech Recognition for Conclave in the Settings app." }
        if !onDevice {
            return "This device cannot turn speech into text on its own, so nothing was recorded. To use a network provider, pick AssemblyAI or Deepgram in Settings > Meetings."
        }
        return nil
    }

    /// An on-device turn ended. Silence ends a turn with an error too, so only an error that comes
    /// fast with no words, three in a row, means the recognizer is broken: true when listening should stop.
    public static func turnEnded(_ row: inout Int, failed: Bool, heard: Bool, afterMs: Int64) -> Bool {
        if !failed || heard || afterMs >= 2000 { row = 0; return false }
        row += 1
        return row >= 3
    }

    /// A segment post that means stop: the meeting ended (409) or was deleted (404).
    public static func stops(_ e: Error) -> Bool { [404, 409, 410].contains((e as? ConclaveAPIError)?.status ?? 0) }
}

/// The multipart body of POST /api/meetings/:id/files (web uploadMeetingFiles): one "file" field.
public enum MeetingFileForm {
    /// The hub's MEETING_FILE_BYTES_MAX.
    public static let maxBytes = 10 * 1024 * 1024

    /// Why a picked file cannot go up, or nil: checked before it is read into memory.
    public static func refuse(name: String, size: Int) -> String? {
        size > maxBytes ? "\(name) is over 10 MB, the most a meeting file can be." : nil
    }

    public static func body(name: String, type: String, data: Data, boundary: String) -> Data {
        // a quote or a line break in the name would end the header early; by scalar, since "\r\n" is one Character
        let safe = String(String(name.unicodeScalars.filter { $0 != "\"" && !CharacterSet.controlCharacters.contains($0) }).prefix(200))
        var b = Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"\(safe.isEmpty ? "file" : safe)\"\r\n".utf8)
        b.append(Data("Content-Type: \(type.isEmpty ? "application/octet-stream" : type)\r\n\r\n".utf8))
        b.append(data)
        b.append(Data("\r\n--\(boundary)--\r\n".utf8))
        return b
    }
}

private struct SegmentBatchBody: Encodable {
    var clientId: String
    var t0: Int64
    var segments: [MeetingSegment]
    var sentAt: Int64
}

/// The hub's answer to a batch: how many it stored, and the highest final seq per channel.
public struct SegmentAck: Sendable, Decodable {
    public var accepted = 0
    public var lastSeq: [String: Int] = [:]
    private enum K: String, CodingKey { case accepted, lastSeq }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        accepted = try c.or(.accepted, 0)
        lastSeq = (try? c.decode([String: Int].self, forKey: .lastSeq)) ?? [:]
    }
}

extension ConclaveClient {
    public func meetingLive(_ id: String) async throws -> MeetingLive { try await get(["api", "meetings", id]) }

    /// POST arm: a scheduled meeting gets ready now (prep starts if it has none).
    public func armMeeting(_ id: String) async throws -> Meeting { try await call("POST", ["api", "meetings", id, "arm"]) }

    public func sttToken(_ id: String) async throws -> SttToken { try await call("POST", ["api", "meetings", id, "stt-token"]) }

    /// The first batch binds this device and moves a ready meeting to live.
    @discardableResult
    public func postSegments(_ id: String, clientId: String, t0: Int64, segments: [MeetingSegment]) async throws -> SegmentAck {
        try await send("POST", ["api", "meetings", id, "segments"], SegmentBatchBody(clientId: clientId, t0: t0, segments: segments, sentAt: nowMs()))
    }

    /// Answer now, on what was said last (or a typed question).
    public func answerNow(_ id: String, question: String? = nil) async throws {
        var b: JSONObject = ["reason": .string("button")]
        if let q = question?.trimmingCharacters(in: .whitespacesAndNewlines), !q.isEmpty { b["question"] = .string(q) }
        try await sendUnit("POST", ["api", "meetings", id, "answer"], JSONValue.object(b))
    }

    public func cancelAnswer(_ id: String, answerId: String) async throws {
        try await sendUnit("POST", ["api", "meetings", id, "answers", answerId, "cancel"])
    }

    /// live or paused
    public func setMeetingStatus(_ id: String, _ status: String) async throws {
        try await sendUnit("PATCH", ["api", "meetings", id], JSONValue.object(["status": .string(status)]))
    }

    /// Listening stops and the hub writes the notes.
    public func endMeeting(_ id: String) async throws { try await sendUnit("POST", ["api", "meetings", id, "end"]) }
}
