import Foundation

/// Side by side (web chat/split.ts): up to four sessions, left to right, kept on the account
/// (PATCH /api/me splitView) so the list follows the person between devices.
public enum Split {
    /// core client/people.ts SPLIT_MAX
    public static let max = 4

    /// `id` at the right; already there, it moves right. A fifth drops the leftmost.
    public static func add(_ ids: [String], _ id: String) -> [String] { Array((ids.filter { $0 != id } + [id]).suffix(max)) }

    public static func remove(_ ids: [String], _ id: String) -> [String] { ids.filter { $0 != id } }

    /// The saved ids that are still sessions here; a deleted one or a chat leaves the view.
    public static func shown(_ ids: [String]?, _ sessions: [Session]) -> [String] {
        let here = Set(sessions.filter { !$0.isChat }.map(\.id))
        return Array((ids ?? []).filter(here.contains).prefix(max))
    }

    /// Add session: the recent sessions not on screen yet.
    public static func picks(_ sessions: [Session], _ ids: [String], limit: Int = 30) -> [Session] {
        Array(sessions.filter { !$0.archived && !$0.isIncognito && !$0.isChat && !ids.contains($0.id) }
            .sorted { $0.updatedAt > $1.updatedAt }.prefix(limit))
    }
}
