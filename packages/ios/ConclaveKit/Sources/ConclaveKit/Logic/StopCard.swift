import Foundation

/// "Why this turn stopped": the reason a session is not working, from its status, its last reply's
/// stop reason and its newest notice, with the evidence and the next step (web features/chat/stopCard.ts,
/// Android logic/StopCard.kt, same words).
public struct StopCard: Sendable, Hashable {
    /// stalled, provider, limit, refusal, stopped or interrupted.
    public var kind: String
    public var title: String
    public var evidence: String
    public var next: String
    /// The notice the card is about (a provider error's canRetry, a refusal's canTryNext).
    public var notice: Message?

    public init(_ kind: String, _ title: String, _ evidence: String, _ next: String, notice: Message? = nil) {
        (self.kind, self.title, self.evidence, self.next, self.notice) = (kind, title, evidence, next, notice)
    }

    /// The card for a session that stopped; nil while it works, waits on you or has nothing to say.
    /// `clock` words a time in epoch ms ("14:05").
    public static func of(_ session: Session, _ messages: [Message], stuckSince: Int64? = nil, clock: (Int64) -> String) -> StopCard? {
        let notices = messages.filter { $0.kind == .notice }
        func text(_ m: Message) -> String { m.content.compactMap { if case .text(let t) = $0 { t } else { nil } }.joined() }
        func type(_ m: Message) -> String? { m.meta?["type"]?.string }
        func level(_ m: Message) -> String? { m.meta?["level"]?.string }
        if session.status == .running, let stuckSince {
            return StopCard("stalled", "Stalled", "No progress since \(clock(stuckSince)).", "Stop it, or keep waiting, from the Inbox.")
        }
        if session.status == .error {
            let n = notices.last { level($0) == "error" || type($0) == "provider_error" || text($0).range(of: #"^error\b"#, options: [.regularExpression, .caseInsensitive]) != nil }
            let raw = n.map(text) ?? session.error ?? "The provider failed."
            let evidence = cut(raw.replacingOccurrences(of: #"^error:?\s*"#, with: "", options: [.regularExpression, .caseInsensitive]))
            let retry = n?.meta?["canRetry"]?.bool == true
            return StopCard("provider", "Provider error", evidence, retry ? "Retry with another model." : "Send a message to try again, or switch model.", notice: n)
        }
        if session.status == .waitingReset {
            let n = notices.last { ((type($0) ?? "") + " " + text($0)).range(of: "limit", options: .caseInsensitive) != nil }
            let next = session.resumeAt.map { "It resumes at \(clock($0)). Or switch model." } ?? "It resumes when the limit resets. Or switch model."
            return StopCard("limit", "Usage limit", cut(n.map(text) ?? "The model hit its usage limit."), next, notice: n)
        }
        guard session.status == .idle else { return nil }
        let last = messages.last { $0.kind == .normal && ($0.role == .assistant || $0.content.contains { if case .text = $0 { true } else { false } }) }
        if let last, last.role == .assistant, last.stopReason == "refusal" {
            let offer = notices.last { $0.seq > last.seq && type($0) == "refusal" }
            let said = text(last).trimmingCharacters(in: .whitespacesAndNewlines)
            return StopCard("refusal", "Refused", cut(said.isEmpty ? "The model declined to continue." : said),
                            offer?.meta?["canTryNext"]?.bool == true ? "Try the next model." : "Rephrase, or switch model.", notice: offer)
        }
        let stopped = StopCard("stopped", "Stopped by you", "The turn was cut before it finished.", "Send a message to go on.")
        // only the owner's Stop writes the "Stopped" notice; a hub restart also sets stoppedTurn but writes none
        let after = notices.filter { last == nil || $0.seq > last!.seq }
        let byYou = after.contains { text($0) == "Stopped" }
        if session.meta?["stoppedTurn"]?.bool == true {
            return byYou ? stopped : StopCard("interrupted", "Interrupted", "The hub restarted during this turn.", "Resume to go on.")
        }
        if byYou { return stopped }
        // the harness writes "aborted" for every stop that is not a clean end, not only your Stop
        if let last, last.role == .assistant, last.stopReason == "aborted",
           let n = after.last(where: { level($0) == "error" || level($0) == "warning" }) {
            return StopCard("provider", level(n) == "error" ? "Provider error" : "Stopped early", cut(text(n)), "Send a message to try again, or switch model.", notice: n)
        }
        return nil
    }

    private static func cut(_ s: String, _ n: Int = 160) -> String {
        s.count > n ? String(s.prefix(n - 1)).trimmingCharacters(in: .whitespaces) + "…" : s
    }
}
