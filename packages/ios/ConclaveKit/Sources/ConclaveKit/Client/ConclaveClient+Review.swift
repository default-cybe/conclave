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

    /// The Bug dashboard's list: every bug of the account. An older hub answers 404.
    public func bugs() async throws -> [SecurityBug] {
        let l: SecurityBugList = try await get(["api", "bugs"])
        return l.items
    }

    // MARK: Security projects; an older hub answers 404 to all of them

    public func securityProjects() async throws -> [SecurityProjectItem] {
        let l: SecurityProjectList = try await get(["api", "security", "projects"])
        return l.items
    }

    public func securityProject(_ id: String) async throws -> SecurityProjectDetail { try await get(["api", "security", "projects", id]) }

    public func createSecurityProject(_ input: SecurityProjectInput) async throws -> SecurityProject { try await send("POST", ["api", "security", "projects"], input) }

    public func updateSecurityProject(_ id: String, _ patch: SecurityProjectPatch) async throws -> SecurityProject {
        try await send("PATCH", ["api", "security", "projects", id], patch)
    }

    /// Adds a role login, or changes `loginId`. The answer names what is saved, never a value.
    public func saveSecurityLogin(_ projectId: String, _ input: SecurityLoginInput, loginId: String? = nil) async throws -> SecurityLogin {
        let path = ["api", "security", "projects", projectId, "logins"]
        if let loginId { return try await send("PATCH", path + [loginId], input) }
        return try await send("POST", path, input)
    }

    public func removeSecurityLogin(_ projectId: String, _ loginId: String) async throws {
        try await sendUnit("DELETE", ["api", "security", "projects", projectId, "logins", loginId])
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
