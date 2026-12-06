import Foundation

// The live view of a session's browser (web features/chat/liveBrowser.ts, BrowserLive.tsx): when the
// line shows above the composer, its words, and the hub calls behind Watch and Take over.

/// GET /api/browser/sessions/:id: whether the session has a tab open and whether the owner holds it.
public struct BrowserLive: Sendable, Hashable, Decodable {
    public var open: Bool
    /// The owner took over: the session's browser tools wait until Give back.
    public var held: Bool
    public var url: String?
    public var profile: String?

    public init(open: Bool, held: Bool, url: String? = nil, profile: String? = nil) {
        self.open = open
        self.held = held
        self.url = url
        self.profile = profile
    }
}

/// One frame of the tab: a JPEG (base64) in the page's own pixel space.
public struct BrowserFrame: Sendable, Hashable, Decodable {
    public var seq: Int
    public var url: String
    public var width: Double
    public var height: Double
    public var data: String
}

public enum LiveBrowser {
    /// The hub's browser tools, also when a harness hands them on as mcp__server__browser_x.
    public static func isBrowserTool(_ name: String) -> Bool {
        let bare = name.hasPrefix("mcp__") ? name.components(separatedBy: "__").dropFirst(2).joined(separator: "__") : name
        return bare.hasPrefix("browser_")
    }

    /// Whether the session used the browser, and whether a browser call runs now.
    public static func calls(_ messages: [Message], running: Set<String>) -> (used: Bool, running: Bool) {
        var used = false
        for m in messages {
            for case .toolUse(let u) in m.content where isBrowserTool(u.name) {
                used = true
                if running.contains(u.id) { return (true, true) }
            }
        }
        return (used, false)
    }

    /// The line shows while a browser call runs, or the session's page is open on the hub, or the owner holds it.
    public static func show(used: Bool, running: Bool, live: BrowserLive?) -> Bool {
        if live?.held == true { return true }
        guard used else { return false }
        return running || live?.open == true
    }

    /// "Browser, working on example.com" / "Browser open on example.com" / "Browser: you have it, …".
    public static func words(_ live: BrowserLive?, running: Bool) -> String {
        let host = host(live?.url)
        if live?.held == true { return "Browser: you have it, the assistant waits" }
        if running { return host.map { "Browser, working on \($0)" } ?? "Browser, working" }
        return host.map { "Browser open on \($0)" } ?? "Browser open"
    }

    static func host(_ url: String?) -> String? {
        guard let h = url.flatMap({ URL(string: $0)?.host }), !h.isEmpty else { return nil }
        return h.hasPrefix("www.") ? String(h.dropFirst(4)) : h
    }

    /// A tap on the picture: a point in the picture's box, mapped to the page's pixels (move, down, up).
    public static func click(x: Double, y: Double, box: (w: Double, h: Double), frame: BrowserFrame) -> [JSONValue] {
        let px = Double(Int((x / max(box.w, 1) * frame.width).rounded()))
        let py = Double(Int((y / max(box.h, 1) * frame.height).rounded()))
        func mouse(_ action: String, button: Bool) -> JSONValue {
            var o: JSONObject = ["type": .string("mouse"), "action": .string(action), "x": .number(px), "y": .number(py)]
            if button { o["button"] = .string("left") }
            return .object(o)
        }
        return [mouse("move", button: false), mouse("down", button: true), mouse("up", button: true)]
    }

    /// A swipe on the picture scrolls the page: a wheel at the page's centre (a phone has no wheel).
    public static func scroll(dy: Double, boxHeight: Double, frame: BrowserFrame) -> [JSONValue]? {
        guard abs(dy) >= 24 else { return nil }
        let delta = Double(Int((dy * frame.height / max(boxHeight, 1)).rounded()))
        return [.object([
            "type": .string("mouse"), "action": .string("wheel"),
            "x": .number(Double(Int(frame.width / 2))), "y": .number(Double(Int(frame.height / 2))),
            "deltaX": .number(0), "deltaY": .number(delta),
        ])]
    }

    public static func press(_ key: String) -> [JSONValue] {
        ["down", "up"].map { .object(["type": .string("key"), "action": .string($0), "key": .string(key)]) }
    }

    public static func type(_ text: String) -> [JSONValue] { [.object(["type": .string("text"), "text": .string(text)])] }

    public static func navigate(_ url: String) -> [JSONValue] { [.object(["type": .string("navigate"), "url": .string(url)])] }
}

extension ConclaveClient {
    public func browserLive(_ sessionId: String) async throws -> BrowserLive { try await get(["api", "browser", "sessions", sessionId]) }

    /// The newest frame after `after`; nil when there is none newer (204).
    public func browserLiveFrame(_ sessionId: String, after: Int) async throws -> BrowserFrame? {
        let (data, _) = try await request("GET", ["api", "browser", "sessions", sessionId, "frame"], query: [("after", String(after))])
        if data.allSatisfy({ $0 == 0x20 || $0 == 0x0A || $0 == 0x0D || $0 == 0x09 }) { return nil }
        return try Wire.decoder().decode(BrowserFrame.self, from: data)
    }

    /// Input to the tab; the hub takes it only while the owner holds the browser.
    public func browserLiveInput(_ sessionId: String, _ events: [JSONValue]) async throws {
        try await sendUnit("POST", ["api", "browser", "sessions", sessionId, "input"], JSONValue.object(["events": .array(events)]))
    }

    /// Take over (the session's browser tools wait) or give back.
    public func browserControl(_ sessionId: String, take: Bool) async throws -> BrowserLive {
        try await send("POST", ["api", "browser", "sessions", sessionId, "control"], JSONValue.object(["take": .bool(take)]))
    }

    /// Stop watching: the frames stop and a held browser goes back to the agent.
    public func closeBrowserLive(_ sessionId: String) async throws {
        try await sendUnit("DELETE", ["api", "browser", "sessions", sessionId, "frame"])
    }
}
