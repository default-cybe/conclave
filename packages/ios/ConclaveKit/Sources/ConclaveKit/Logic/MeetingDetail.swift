import Foundation

// One meeting's page (web features/meeting/MeetingPage.tsx): answer timings, "The calendar event
// moved", Edit meeting / Reschedule, and the bytes of an attached file.

public struct MeetingCalendarEvent: Sendable, Hashable, Decodable {
    public var id = ""
    public var start: Int64 = 0
    private enum K: String, CodingKey { case id, start }
    public init(id: String, start: Int64) { self.id = id; self.start = start }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        id = try c.or(.id, "")
        start = try c.or(.start, 0)
    }
}

private struct CalendarEvents: Decodable { var events: [MeetingCalendarEvent] = [] }

public enum MeetingPageWords {
    static let day: Int64 = 86_400_000

    /// "0.8 s" under ten seconds, "14 s" above (web overlay/model.ts seconds).
    public static func seconds(_ ms: Int64) -> String {
        ms < 10_000 ? String(format: "%.1f s", Double(ms) / 1000) : "\(Int((Double(ms) / 1000).rounded())) s"
    }

    /// "First word 0.8 s after they stopped, done in 2.4 s, llama-4-scout" (web answerTimings).
    public static func timings(_ a: MeetingAnswer) -> String? {
        var parts: [String] = []
        let spoken = a.speechEndAt != nil || a.segmentEndAt != nil
        let first: Int64? = if let p = a.paintedAt, let s = a.speechEndAt { max(0, p - s) }
            else if let f = a.firstTokenAt { max(0, f - (a.segmentEndAt ?? a.createdAt)) } else { nil }
        if let first { parts.append("First word \(seconds(first)) after \(spoken ? "they stopped" : "you asked")") }
        if let d = a.doneAt { parts.append("done in \(seconds(max(0, d - (a.segmentEndAt ?? a.createdAt))))") }
        if let m = a.model, let last = m.split(separator: "/").last { parts.append(String(last)) }
        return parts.isEmpty ? nil : parts.joined(separator: ", ")
    }

    /// The window the page reads the calendar in: a week either side of the meeting's start.
    public static func calendarWindow(_ m: Meeting) -> (from: Int64, to: Int64)? {
        guard m.calendarEventId != nil, m.status == "scheduled", let at = m.scheduledAt else { return nil }
        return (at - 7 * day, at + 7 * day)
    }

    /// The linked event's new start when it moved and is still ahead (web useMovedEvent).
    public static func movedTo(_ m: Meeting, events: [MeetingCalendarEvent], now: Int64) -> Int64? {
        guard calendarWindow(m) != nil, let e = events.first(where: { $0.id == m.calendarEventId }) else { return nil }
        return e.start != m.scheduledAt && e.start > now ? e.start : nil
    }

    /// Edit meeting before it starts, Reschedule once it was not held (web MeetingPage actions).
    public static func editWord(_ m: Meeting, now: Int64) -> String? {
        guard m.startedAt == nil else { return nil }
        if MeetingWords.notHeld(m, now: now) { return "Reschedule" }
        return m.status == "scheduled" ? "Edit meeting" : nil
    }

    /// "12 KB": a file's size as the web's bytes().
    public static func bytes(_ n: Int) -> String {
        ByteCountFormatter.string(fromByteCount: Int64(n), countStyle: .file)
    }
}

extension ConclaveClient {
    /// PATCH the title, what it's for, and when (Edit meeting, Reschedule, Move to the event's time).
    public func editMeeting(_ id: String, title: String? = nil, agenda: String? = nil, scheduledAt: Int64? = nil, durationMin: Int? = nil) async throws {
        var b: JSONObject = [:]
        if let title { b["title"] = .string(title) }
        if let agenda { b["agenda"] = .string(agenda) }
        if let scheduledAt { b["scheduledAt"] = .number(Double(scheduledAt)) }
        if let durationMin { b["durationMin"] = .number(Double(durationMin)) }
        try await sendUnit("PATCH", ["api", "meetings", id], JSONValue.object(b))
    }

    /// GET /api/meetings/calendar: the events of the calendars the hub reads, 31 days at most.
    public func meetingCalendar(from: Int64, to: Int64) async throws -> [MeetingCalendarEvent] {
        let r: CalendarEvents = try await get(["api", "meetings", "calendar"], query: [("from", String(from)), ("to", String(to))])
        return r.events
    }
}
