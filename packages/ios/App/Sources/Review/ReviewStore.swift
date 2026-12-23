import ConclaveKit
import Foundation
import Observation

/// The Security desk's hub data for one hub and account (web features/review/hubRows.ts): finding rows
/// read a page at a time, one session's rows, notes saved with their revision, unsaved drafts, the
/// in-memory notes of imported files and incognito sessions, and where a session's desk should open.
/// It lives on HubModel, so another account or hub never sees it. Only the hub API is called.
@MainActor @Observable
final class ReviewStore {
    enum Status: Equatable { case idle, loading, ready, unavailable, error(String) }

    struct InboxLoad: Equatable {
        var status = Status.idle
        var ids: [String] = []
        var next: String?
        var more = false
        var moreError: String?
    }

    struct SessionLoad: Equatable {
        var status = Status.idle
        var ids: [String] = []
        /// Every page was read; false when ReviewBoard.sessionPages ran out first.
        var complete = false
    }

    enum Where { case review, chat }

    private let client: ConclaveClient
    private(set) var byId: [String: ReviewRow] = [:]
    private(set) var inbox = InboxLoad()
    private(set) var sessions: [String: SessionLoad] = [:]
    /// Unsaved notes per row id; this app run only.
    var drafts: [String: ReviewBoard.Draft] = [:]
    /// Notes of an import or an incognito session: per session, in memory, never sent.
    private(set) var local: [String: [String: ReviewDesk.Note]] = [:]
    /// The tab each session's switch was left on, in memory.
    var views: [String: ReviewDesk.View] = [:]
    /// A finding a session's desk opens next (from the inbox or another session's desk).
    var focus: [String: (messageId: String, to: Where)] = [:]
    @ObservationIgnored private var reading: [String: Task<SessionLoad, Never>] = [:]

    init(client: ConclaveClient) { self.client = client }

    func rows(_ ids: [String]) -> [ReviewRow] { ids.compactMap { byId[$0] } }

    func put(_ rows: [ReviewRow]) {
        for r in rows { byId[r.id] = ReviewBoard.merge(byId[r.id], r) }
    }

    /// The newest page again or, with `more`, the next one. One read at a time.
    func loadInbox(more: Bool = false) async {
        if inbox.status == .loading || inbox.more || (more && inbox.next == nil) { return }
        if more { inbox.more = true; inbox.moreError = nil } else { inbox.status = .loading }
        do {
            let page = try await client.reviewFindings(cursor: more ? inbox.next : nil)
            put(page.items)
            let ids = page.items.map(\.id)
            var seen = Set<String>()
            inbox.ids = ((more ? inbox.ids : []) + ids).filter { seen.insert($0).inserted }
            inbox.next = page.next
            inbox.status = .ready
            inbox.more = false
        } catch {
            if ReviewSupport.missing(error) {
                inbox = InboxLoad(status: .unavailable)
            } else if more {
                // a failed Load more keeps the rows already shown
                inbox.more = false
                inbox.moreError = Self.words(error)
            } else {
                inbox.status = .error(Self.words(error))
            }
        }
    }

    /// Every row of one session, up to ReviewBoard.sessionPages pages; `complete` says whether that was all.
    @discardableResult
    func loadSession(_ id: String, force: Bool = false) async -> SessionLoad {
        if let t = reading[id] { return await t.value }
        if let held = sessions[id], !force, held.status == .ready || held.status == .unavailable { return held }
        let t = Task { [self] () -> SessionLoad in
            sessions[id] = SessionLoad(status: .loading, ids: sessions[id]?.ids ?? [])
            var ids: [String] = []
            var cursor: String?
            do {
                for _ in 0..<ReviewBoard.sessionPages {
                    let page = try await client.reviewFindings(cursor: cursor, sessionId: id)
                    // a hub that ignores sessionId must not mix other sessions in
                    let mine = page.items.filter { $0.sessionId == id }
                    put(mine)
                    ids += mine.map(\.id)
                    cursor = page.next
                    if cursor == nil { break }
                }
                var seen = Set<String>()
                return SessionLoad(status: .ready, ids: ids.filter { seen.insert($0).inserted }, complete: cursor == nil)
            } catch {
                return ReviewSupport.missing(error) ? SessionLoad(status: .unavailable) : SessionLoad(status: .error(Self.words(error)), ids: ids)
            }
        }
        reading[id] = t
        let l = await t.value
        reading[id] = nil
        sessions[id] = l
        return l
    }

    enum Saved { case ok(ReviewRow), conflict, failed(String), unavailable }

    /// Saves over the revision the draft was typed on. 409: someone saved first; the latest is read.
    /// `status` closes the finding or opens it again; nil leaves it.
    func save(_ row: ReviewRow, _ d: ReviewBoard.Draft, status: ReviewStatus? = nil, reason: String? = nil) async -> Saved {
        do {
            let saved = try await client.saveReviewFinding(row.id, ReviewPatch(note: d.note, fix: d.fix, revision: d.rev, status: status, statusReason: reason))
            guard saved.id == row.id else { return .failed("The hub sent back something else. Nothing was changed here.") }
            put([saved])
            return .ok(saved)
        } catch {
            if ReviewSupport.stale(error) {
                await loadSession(row.sessionId, force: true)
                return .conflict
            }
            if ReviewSupport.missing(error) { return .unavailable }
            return .failed(Self.words(error))
        }
    }

    func keepDraft(_ id: String, _ d: ReviewBoard.Draft) { drafts[id] = d.dirty ? d : nil }

    func localNotes(_ sessionId: String) -> [String: ReviewDesk.Note] { local[sessionId] ?? [:] }

    func setLocal(_ sessionId: String, _ key: String, _ n: ReviewDesk.Note) {
        local[sessionId, default: [:]][key] = n.isEmpty ? nil : n
    }

    /// An import's notes go with the import.
    func dropLocal(_ sessionId: String, prefix: String) {
        local[sessionId] = local[sessionId]?.filter { !$0.key.hasPrefix(prefix) }
    }

    static func words(_ e: Error) -> String { (e as? ConclaveAPIError)?.message ?? e.localizedDescription }
}
