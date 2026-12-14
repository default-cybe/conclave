import Foundation

// A Code session's Preview (web features/preview/PreviewPane.tsx, hub routes-preview.ts): the app the
// session runs, live in the session's own browser on the hub. The frames come from the live browser
// (LiveBrowser.swift); these are the Preview's own state, console and pick.

/// GET /api/sessions/:id/preview.
public struct AppPreviewState: Sendable, Hashable, Decodable {
    public struct Target: Sendable, Hashable, Decodable {
        public var name: String
        public var url: String
    }
    public struct Confirm: Sendable, Hashable, Decodable {
        public var name: String
        public var command: String
    }
    public var running: Bool
    public var name: String?
    public var url: String?
    public var targets: [Target]?
    /// How many console lines the hub keeps.
    public var logs: Int?
    /// An untrusted folder's launch.json: what it would run, for the owner to confirm first.
    public var confirm: Confirm?
}

/// One console line. Page text: shown, never run.
public struct AppPreviewLog: Sendable, Hashable, Decodable, Identifiable {
    public var seq: Int
    public var kind: String
    public var level: String?
    public var text: String
    public var url: String?
    public var status: Int?
    public var id: Int { seq }

    /// Red in the console: a page error, an error log, a failed request or a 5xx.
    public var isFault: Bool { kind == "pageerror" || level == "error" || kind == "requestfailed" || (status ?? 0) >= 500 }
    /// The address after the text, except for a console line.
    public var shownURL: String? { kind == "console" ? nil : url }
}

/// POST preview/pick: the element at a point, as page data fenced by the hub, and a PNG crop.
public struct AppPreviewPick: Sendable, Hashable, Decodable {
    public struct Pick: Sendable, Hashable, Decodable {
        public var selector: String
        public var source: String?
        public var components: [String]?
        public var url: String
    }
    public var pick: Pick
    public var image: String?
    public var text: String

    /// The source file and line when the dev build tells, else the selector.
    public var place: String { pick.source?.isEmpty == false ? pick.source! : pick.selector }

    /// The tray comment: nil when nothing was written.
    public func comment(_ note: String) -> LineComment? {
        let t = note.trimmingCharacters(in: .whitespacesAndNewlines)
        return t.isEmpty ? nil : LineComment(path: place, quote: text, text: t, pick: true)
    }
}

public enum AppPreview {
    /// The widths the hub's tab takes.
    public static let widths = [390, 768, 1440]
    /// The hub is asked for the state every 4 s.
    public static let stateSeconds = 4

    public static func help(picking: Bool, held: Bool, url: String?) -> String {
        if picking { return "Tap an element to pick it." }
        if held { return "You have the page: taps and swipes go to it. Give back when you are done." }
        return "Live from \(url ?? "the dev server"). The page reaches only its own dev server."
    }
}

extension LiveBrowser {
    /// A point in the picture's box in the page's pixels.
    public static func pagePoint(x: Double, y: Double, box: (w: Double, h: Double), frame: BrowserFrame) -> (x: Double, y: Double) {
        (Double(Int((x / max(box.w, 1) * frame.width).rounded())), Double(Int((y / max(box.h, 1) * frame.height).rounded())))
    }
}

extension ConclaveClient {
    public func previewState(_ sessionId: String) async throws -> AppPreviewState { try await get(["api", "sessions", sessionId, "preview"]) }

    /// Start it. An untrusted folder answers `confirm` first; send its command back to run it.
    public func previewStart(_ sessionId: String, command: String? = nil) async throws -> AppPreviewState {
        var o: JSONObject = [:]
        if let command { o["command"] = .string(command) }
        return try await send("POST", ["api", "sessions", sessionId, "preview", "start"], JSONValue.object(o))
    }

    public func previewStop(_ sessionId: String) async throws -> AppPreviewState {
        try await send("POST", ["api", "sessions", sessionId, "preview", "stop"], JSONValue.object([:]))
    }

    public func previewReload(_ sessionId: String) async throws {
        try await sendUnit("POST", ["api", "sessions", sessionId, "preview", "reload"])
    }

    public func previewView(_ sessionId: String, width: Int, dark: Bool) async throws {
        try await sendUnit("POST", ["api", "sessions", sessionId, "preview", "view"],
                           JSONValue.object(["width": .number(Double(width)), "colorScheme": .string(dark ? "dark" : "light")]))
    }

    public func previewLogs(_ sessionId: String) async throws -> [AppPreviewLog] {
        struct Page: Decodable { var entries: [AppPreviewLog] }
        let p: Page = try await get(["api", "sessions", sessionId, "preview", "logs"], query: [("after", "0")])
        return p.entries
    }

    public func previewPick(_ sessionId: String, x: Double, y: Double) async throws -> AppPreviewPick {
        try await send("POST", ["api", "sessions", sessionId, "preview", "pick"], JSONValue.object(["x": .number(x), "y": .number(y)]))
    }
}
