import Foundation

/// Generation speed in tok/s (web chat speed): the exact figure of a finished reply from the hub's
/// usage (outputTokens, ttftMs, streamMs), and a live estimate from this device's streamed deltas.
public enum Speed {
    /// Settings > Appearance > Show generation speed, on by default.
    public static let settingKey = "showSpeed"
    /// The live estimate's sliding window, in seconds.
    public static let window: Double = 5

    /// "42 tok/s"; empty when the rate is not finite or under 1.
    public static func rateWords(_ rate: Double) -> String {
        guard rate.isFinite, rate >= 1 else { return "" }
        return "\(Int(rate.rounded())) tok/s"
    }

    /// Seconds: one decimal under 10 s ("4.2"), else whole ("12"). Always a '.' (String(format:) is not localized).
    public static func secs(_ ms: Double) -> String {
        ms < 10_000 ? String(format: "%.1f", ms / 1000) : "\(Int((ms / 1000).rounded()))"
    }

    public struct Turn: Sendable, Hashable {
        public var rate: Double
        public var tokens: Int64
        public var genMs: Double
        public var ttftMs: Double
        /// "1220 output tokens in 20 s, first token after 1.4 s"
        public var tooltip: String { "\(tokens) output tokens in \(Speed.secs(genMs)) s, first token after \(Speed.secs(ttftMs)) s" }
    }

    /// One reply's speed: output tokens over (streamMs - ttftMs), summed over the assistant messages that
    /// carry both timings and output; ttft is the first such message's. Nil without any, or under 250 ms.
    public static func turn(_ messages: [Message]) -> Turn? {
        var tokens: Int64 = 0
        var gen = 0.0
        var ttft: Double?
        for m in messages where m.role == .assistant {
            guard let u = m.usage, let t = u.ttftMs, let s = u.streamMs, u.outputTokens > 0 else { continue }
            tokens += u.outputTokens
            gen += s - t
            if ttft == nil { ttft = t }
        }
        guard let ttft, gen >= 250 else { return nil }
        return Turn(rate: Double(tokens) / (gen / 1000), tokens: tokens, genMs: gen, ttftMs: ttft)
    }

    /// The reply that `end` closes: its normal assistant messages after the owner's message (as SessionActions.turnText).
    public static func turn(_ messages: [Message], end: Message) -> Turn? {
        let from = SessionActions.asker(messages, before: end.seq)?.seq ?? Int64.min
        return turn(messages.filter { $0.seq > from && $0.seq <= end.seq && $0.kind == .normal })
    }
}

/// The live estimate: characters of streamed text and thinking deltas (not tool input), 4 to a token,
/// averaged over the last 5 s (from the stream's first delta while younger, at least 1 s).
/// shortcut: chars/4 is a rough token count; upgrade if the hub streams token counts.
public struct LiveRate: Sendable {
    private struct Sample: Sendable { var at: Double; var chars: Int }
    private var samples: [Sample] = []
    private var start: Double = 0

    public init() {}

    /// A text or thinking delta of `chars` characters, at `at` seconds.
    public mutating func add(_ chars: Int, at: Double) {
        guard chars > 0 else { return }
        samples.removeAll { at - $0.at > Speed.window }
        if samples.isEmpty { start = at }
        samples.append(Sample(at: at, chars: chars))
    }

    /// Tokens per second at `now` (seconds); 0 once nothing streamed for 5 s.
    public func rate(at now: Double) -> Double {
        let chars = samples.filter { now - $0.at <= Speed.window }.reduce(0) { $0 + $1.chars }
        guard chars > 0 else { return 0 }
        return Double(chars) / 4 / min(Speed.window, max(1, now - start))
    }
}
