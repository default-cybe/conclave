import Foundation

// The Security review inbox (server GET /api/review/findings, PATCH /api/review/findings/:messageId).
// An older hub answers 404 to both: callers fall back to the session's transcript (ReviewSupport).
extension ConclaveClient {
    /// One page of finding rows, newest first (100 a page). `sessionId` keeps one session's rows.
    public func reviewFindings(cursor: String? = nil, sessionId: String? = nil) async throws -> ReviewPage {
        try await get(["api", "review", "findings"], query: [("cursor", cursor), ("sessionId", sessionId)])
    }

    /// Saves the note and fix on `revision`. A 409 means someone saved since: read again and merge.
    public func saveReviewFinding(_ messageId: String, _ patch: ReviewPatch) async throws -> ReviewRow {
        guard patch.note.utf16.count <= ReviewPatch.maxChars, patch.fix.utf16.count <= ReviewPatch.maxChars else {
            throw ConclaveAPIError(status: 400, message: "Notes and remediation hold at most \(ReviewPatch.maxChars) characters each.")
        }
        return try await send("PATCH", ["api", "review", "findings", messageId], patch)
    }
}

public enum ReviewSupport {
    /// The hub has no review routes (older than the inbox): 404 or 405 on the route itself.
    public static func missing(_ error: Error) -> Bool {
        guard let e = error as? ConclaveAPIError else { return false }
        return e.status == 404 || e.status == 405
    }

    /// Someone saved this row since it was read.
    public static func stale(_ error: Error) -> Bool { (error as? ConclaveAPIError)?.status == 409 }
}
