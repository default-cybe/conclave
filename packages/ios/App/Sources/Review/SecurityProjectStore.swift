import ConclaveKit
import Foundation
import Observation

/// Security projects of one hub and account (web features/review/projects.ts): the list, each project as
/// last read, and the saves. A read that began before a save never puts the old values back.
@MainActor @Observable
final class SecurityProjectStore {
    enum Status: Equatable { case idle, loading, ready, unavailable, gone, error(String) }

    struct Loaded {
        var status = Status.idle
        var detail: SecurityProjectDetail?
        /// The last read failed; what is shown is older.
        var stale: String?
    }

    private(set) var status = Status.idle
    private(set) var items: [SecurityProjectItem] = []
    private(set) var stale: String?
    private(set) var details: [String: Loaded] = [:]

    /// The project the desk was left on, and the tab each was left on, in memory: back from a chat they open again.
    @ObservationIgnored var last: String?
    @ObservationIgnored var tabs: [String: SecurityProjectPage.Tab] = [:]

    private let client: ConclaveClient
    private let review: ReviewStore
    /// The newest copy of each project the hub sent, from a read or a save.
    @ObservationIgnored private var newest: [String: SecurityProject] = [:]
    /// Reads are numbered: an answer older than the one shown is dropped.
    @ObservationIgnored private var asked = 0
    @ObservationIgnored private var listShown = 0
    @ObservationIgnored private var shown: [String: Int] = [:]
    /// Bumped by each login save: a read that began before it keeps the logins shown.
    @ObservationIgnored private var loginSaves: [String: Int] = [:]

    init(client: ConclaveClient, review: ReviewStore) {
        self.client = client
        self.review = review
    }

    func load() async {
        asked += 1
        let n = asked
        if items.isEmpty { status = .loading }
        do {
            let read = try await client.securityProjects()
            guard n > listShown else { return }
            listShown = n
            items = read.map { var i = $0; i.project = keep(i.project); return i }
            status = .ready
            stale = nil
        } catch {
            guard n > listShown, !Self.cancelled(error) else { return }
            if ReviewSupport.missing(error) { status = .unavailable } else if items.isEmpty { status = .error(ReviewStore.words(error)) } else { stale = ReviewStore.words(error) }
        }
    }

    func load(_ id: String, incognito: @MainActor (String) -> Bool) async {
        asked += 1
        let n = asked
        let logins = loginSaves[id]
        if details[id]?.detail == nil { details[id] = Loaded(status: .loading) }
        do {
            let read = try await client.securityProject(id)
            guard n > shown[id] ?? 0 else { return }
            let hidden = Set(read.sessions.map(\.id).filter { incognito($0) })
            guard var d = SecurityProjects.own(read, id: id, incognito: { hidden.contains($0) }) else {
                fail(id, "The hub sent back another project")
                return
            }
            shown[id] = n
            d.project = keep(d.project)
            if loginSaves[id] != logins { d.logins = details[id]?.detail?.logins }
            review.put(d.findings)
            details[id] = Loaded(status: .ready, detail: d)
        } catch {
            guard n > shown[id] ?? 0, !Self.cancelled(error) else { return }
            if ReviewSupport.missing(error) { details[id] = Loaded(status: .gone) } else { fail(id, ReviewStore.words(error)) }
        }
    }

    func create(_ input: SecurityProjectInput) async throws -> SecurityProject {
        let made = keep(try await client.createSecurityProject(input))
        await load()
        return made
    }

    /// Nil when it was saved, else why not. After a 409 the project is read again, so the form shows what it holds now.
    func save(_ id: String, _ patch: SecurityProjectPatch, incognito: @MainActor (String) -> Bool) async -> String? {
        do {
            let saved = try await client.updateSecurityProject(id, patch)
            guard saved.id == id else { return "The hub sent back another project. Nothing was changed here." }
            let p = keep(saved)
            details[id]?.detail?.project = p
            if let i = items.firstIndex(where: { $0.id == id }) { items[i].project = p }
            return nil
        } catch {
            if ReviewSupport.stale(error) { await load(id, incognito: incognito) }
            return ReviewStore.words(error)
        }
    }

    func saveLogin(_ id: String, _ input: SecurityLoginInput, loginId: String?) async -> String? {
        do {
            let saved = try await client.saveSecurityLogin(id, input, loginId: loginId)
            changeLogins(id) { list in
                if let i = list.firstIndex(where: { $0.id == saved.id }) { list[i] = saved } else { list.append(saved) }
            }
            return nil
        } catch { return ReviewStore.words(error) }
    }

    func removeLogin(_ id: String, _ login: SecurityLogin) async -> String? {
        do { try await client.removeSecurityLogin(id, login.id) } catch {
            // gone already is what was asked for
            if (error as? ConclaveAPIError)?.status != 404 { return "\(login.label) was not removed: \(ReviewStore.words(error))" }
        }
        changeLogins(id) { $0.removeAll { $0.id == login.id } }
        return nil
    }

    private func changeLogins(_ id: String, _ change: (inout [SecurityLogin]) -> Void) {
        loginSaves[id, default: 0] += 1
        var list = details[id]?.detail?.logins ?? []
        change(&list)
        details[id]?.detail?.logins = list
    }

    private func keep(_ p: SecurityProject) -> SecurityProject {
        let k = SecurityProjects.newer(p, held: newest[p.id])
        newest[p.id] = k
        return k
    }

    private func fail(_ id: String, _ words: String) {
        if details[id]?.detail == nil { details[id] = Loaded(status: .error(words)) } else { details[id]?.stale = words }
    }

    private static func cancelled(_ e: Error) -> Bool { e is CancellationError || (e as? URLError)?.code == .cancelled }
}
