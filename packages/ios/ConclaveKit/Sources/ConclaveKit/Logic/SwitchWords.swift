import Foundation

/// The words of a model switch's price step (docs/DESIGN.md 44), as the web's features/chat/switch.ts
/// and Android SwitchWords: "About $0.40 once, pays back after about 9 replies".
public enum SwitchWords {
    /// "$0.40", or "under a cent". Halves round up ($0.145 reads $0.15).
    public static func usd(_ v: Double) -> String {
        if v < 0.005 { return "under a cent" }
        let cents = Int64((v * 100 + 1e-9).rounded())
        return String(format: "$%lld.%02lld", cents / 100, cents % 100)
    }

    public static func priceLine(_ m: SwitchMath) -> String {
        let once = "About \(usd(m.onceUsd)) once"
        guard let n = m.paybackReplies else { return once + ", and each reply costs more than staying" }
        if n == 0 { return once + ", cheaper than staying from the first reply" }
        return once + ", pays back after about \(n) \(n == 1 ? "reply" : "replies")"
    }

    public static func sizeLine(_ e: SwitchEstimate, name: String) -> String {
        "This chat holds about \(WorkflowWords.tokens(e.tokens)) tokens. \(name) reads them with no cache on its first reply."
    }

    /// The quiet line under the choices, or nil when there is nothing to suggest.
    public static func suggestion(_ e: SwitchEstimate, briefPicked: Bool) -> String? {
        guard let b = e.brief, e.suggestBrief, !briefPicked else { return nil }
        return "A short handover would save about \(usd(max(0, e.full.onceUsd - b.onceUsd))) here."
    }

    public static func askLine(_ e: SwitchEstimate, name: String) -> String { "One answer from \(name), about \(usd(e.askUsd))" }

    /// What a switch does when its price check fails.
    public enum EstimateFailure: Sendable, Equatable {
        /// The pick was cancelled: nothing happens.
        case stop
        /// An older hub without the check (404): switch with the full history, as before.
        case switchFull
        /// Anything else: ask, with the cost unknown.
        case ask
    }

    public static func onEstimateError(_ error: any Error) -> EstimateFailure {
        if error is CancellationError || (error as? URLError)?.code == .cancelled { return .stop }
        if (error as? ConclaveAPIError)?.status == 404 { return .switchFull }
        return .ask
    }

    public static let unknownLine = "Could not check what this switch costs. A long chat read again in full on a new model can cost a lot."

    public static let briefDetail = "A summary and the recent turns, with old tool output cleared. The full chat stays stored."
}
