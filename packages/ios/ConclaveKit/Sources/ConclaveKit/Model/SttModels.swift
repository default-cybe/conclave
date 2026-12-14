import Foundation

// Settings > Meetings: where a meeting's speech becomes text (config meetings.stt; web settings/meetings.tsx).
// The key stays on the hub as secret stt.<provider>; the desktop app streams on a short-lived token.

public enum SttWords {
    public struct Choice: Sendable, Hashable, Identifiable {
        public let id: String
        public let name: String
        public let line: String
        public let free: String?
        public let signup: String?
        public let recommended: Bool
    }

    public static let choices: [Choice] = [
        Choice(id: "deepgram", name: "Deepgram", line: "Nova-3. About 0.3 s behind speech, the fastest finals. About $0.46 per audio hour.", free: "$200 free credit for a new account, no card.", signup: "https://console.deepgram.com/signup", recommended: true),
        Choice(id: "assemblyai", name: "AssemblyAI", line: "Universal-Streaming. About 0.3 s behind speech, strong on names and accents. About $0.15 per audio hour.", free: "$50 free credit for a new account, no card.", signup: "https://www.assemblyai.com/dashboard/signup", recommended: false),
        Choice(id: "local", name: "Local", line: "Slower, uses your computer. Parakeet runs in the desktop app: free, private, works offline, but about 1 to 2 s behind speech, it loads your CPU, and it is a 650 MB download before the first meeting. Never used unless you pick it.", free: nil, signup: nil, recommended: false),
    ]

    public static func secret(_ p: String) -> String { "stt.\(p)" }

    /// A member's meetings, or an unset choice: their first saved key, else Deepgram (web memberStt).
    public static func fallback(_ saved: [String]) -> String {
        saved.contains(secret("assemblyai")) && !saved.contains(secret("deepgram")) ? "assemblyai" : "deepgram"
    }

    /// "In use": what the desktop app will use (web sttInUse).
    public static func inUse(_ chosen: String, keyed: (String) -> Bool) -> String {
        if chosen == "local" { return "Local, on this computer (slower, uses your computer)." }
        let name = choices.first { $0.id == chosen }?.name ?? chosen
        if !keyed(chosen) { return "\(name), once you save a key. Until then the overlay says no key is set; it never switches to Local by itself." }
        return "\(name). If it cannot connect, the overlay says why with a Retry and keeps trying; it never switches to Local by itself."
    }
}

public struct SttTestResult: Sendable, Hashable, Decodable {
    public var ok = false
    public var message = ""

    public init(ok: Bool, message: String) {
        self.ok = ok
        self.message = message
    }
}

extension ConclaveClient {
    public func sttTest(_ provider: String) async throws -> SttTestResult {
        try await send("POST", ["api", "meetings", "stt-test"], JSONValue.object(["provider": .string(provider)]))
    }
}
