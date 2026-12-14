import Foundation

// Code from GitHub and Run in a worktree (web features/github/RepoPicker.tsx, home/SessionStart.tsx;
// core client github.ts): a repository the hub's token sees, a branch to start from, an open issue,
// or a worktree of a git folder. The session gets its own worktree on a new conclave/ branch.

public struct GithubRepo: Sendable, Hashable, Decodable, Identifiable {
    public var fullName: String
    public var defaultBranch = ""
    public var description: String?
    public var `private` = false
    public var id: String { fullName }

    public init(fullName: String, defaultBranch: String = "", description: String? = nil) {
        self.fullName = fullName
        self.defaultBranch = defaultBranch
        self.description = description
    }

    enum CodingKeys: String, CodingKey { case fullName, defaultBranch, description, `private` }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        fullName = try c.decodeIfPresent(String.self, forKey: .fullName) ?? ""
        defaultBranch = try c.decodeIfPresent(String.self, forKey: .defaultBranch) ?? ""
        description = try c.decodeIfPresent(String.self, forKey: .description)
        `private` = try c.decodeIfPresent(Bool.self, forKey: .private) ?? false
    }
}

public struct GithubBranches: Sendable, Hashable, Decodable {
    public var defaultBranch = ""
    public var branches: [String] = []
}

public struct GithubIssue: Sendable, Hashable, Decodable, Identifiable {
    public var number: Int
    public var title = ""
    public var labels: [String] = []
    public var id: Int { number }

    enum CodingKeys: String, CodingKey { case number, title, labels }

    public init(number: Int, title: String = "", labels: [String] = []) {
        self.number = number
        self.title = title
        self.labels = labels
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        number = try c.decode(Int.self, forKey: .number)
        title = try c.decodeIfPresent(String.self, forKey: .title) ?? ""
        labels = try c.decodeIfPresent([String].self, forKey: .labels) ?? []
    }
}

public struct FolderGit: Sendable, Hashable, Decodable {
    public var git = false
    public var root: String?
    public var branch: String?
    public var github: String?
}

public enum GithubStartWords {
    /// web SessionStart worktreeDetail.
    public static func worktreeDetail(_ g: FolderGit?) -> String {
        "A new branch\(g?.branch.map { " from \($0)" } ?? ""), so sessions do not clash. Merge or discard it when done."
    }

    /// "#12 Fix the login redirect".
    public static func issueLine(_ i: GithubIssue) -> String { "#\(i.number) \(i.title)" }

    /// web RepoPicker: an issue link pasted into a search picks the repository and the issue.
    public static func issueLink(_ text: String) -> (repo: String, number: Int)? {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let r = t.range(of: #"^https?://github\.com/([\w.-]+)/([\w.-]+)/issues/(\d+)"#, options: .regularExpression) else { return nil }
        let parts = t[r].split(separator: "/")
        guard parts.count >= 6, let n = Int(parts[5]) else { return nil }
        return ("\(parts[2])/\(parts[3])", n)
    }

    /// The JSON body of POST /api/github/sessions.
    public static func repoBody(repo: String, base: String?, issue: Int?, device: String, agent: String) -> JSONValue {
        var b: JSONObject = ["repo": .string(repo), "device": .string(device), "agent": .string(agent)]
        if let base, !base.isEmpty { b["base"] = .string(base) }
        if let issue { b["issue"] = .number(Double(issue)) }
        return .object(b)
    }
}

/// The GitHub start's picks (web RepoPicker and IssuePicker): the repository, its branches and open
/// issues as they load, the branch to start from and the issue.
public struct RepoChoice: Sendable, Hashable {
    public var repo: GithubRepo?
    public var branches: [String] = []
    public var base: String?
    public var issues: [GithubIssue] = []
    public var issue: GithubIssue?

    public init() {}

    /// Another repository (or none): the old one's lists, branch and issue go at once. The same one
    /// again keeps them, as its lists do not load again.
    public mutating func pick(_ r: GithubRepo?) {
        guard r?.fullName != repo?.fullName else { return }
        repo = r
        branches = []
        issues = []
        base = nil
        issue = nil
    }

    /// The lists for `repo` arrived; an answer for a repository no longer picked is dropped. A pasted
    /// issue gets its title once the list knows it.
    public mutating func loaded(_ repo: String, branches b: [String]? = nil, issues i: [GithubIssue]? = nil) {
        guard self.repo?.fullName == repo else { return }
        if let b { branches = b }
        if let i {
            issues = i
            if let n = issue?.number, let known = i.first(where: { $0.number == n }) { issue = known }
        }
    }

    /// An issue link picks its repository (the token's own entry when listed) and the issue; false
    /// when the text is not a link.
    @discardableResult
    public mutating func paste(_ text: String, repos: [GithubRepo]) -> Bool {
        guard let link = GithubStartWords.issueLink(text) else { return false }
        let name = link.repo.lowercased()
        if repo?.fullName.lowercased() != name { pick(repos.first { $0.fullName.lowercased() == name } ?? GithubRepo(fullName: link.repo)) }
        issue = issues.first { $0.number == link.number } ?? GithubIssue(number: link.number)
        return true
    }
}

extension ConclaveClient {
    public func githubRepos(_ q: String = "") async throws -> [GithubRepo] {
        try await get(["api", "github", "repos"], query: [("q", q.isEmpty ? nil : q)])
    }

    public func githubBranches(_ repo: String) async throws -> GithubBranches {
        let p = repo.split(separator: "/").map(String.init)
        return try await get(["api", "github", "repos", p.first ?? "", p.count > 1 ? p[1] : "", "branches"])
    }

    public func githubIssues(_ repo: String, q: String = "") async throws -> [GithubIssue] {
        let p = repo.split(separator: "/").map(String.init)
        return try await get(["api", "github", "repos", p.first ?? "", p.count > 1 ? p[1] : "", "issues"], query: [("q", q.isEmpty ? nil : q)])
    }

    public func createRepoSession(repo: String, base: String?, issue: Int?, device: String, agent: String) async throws -> Session {
        try await send("POST", ["api", "github", "sessions"], GithubStartWords.repoBody(repo: repo, base: base, issue: issue, device: device, agent: agent))
    }

    public func folderGit(device: String, path: String) async throws -> FolderGit {
        try await get(["api", "worktrees", "folder"], query: [("device", device), ("path", path)])
    }

    public func createWorktreeSession(folder: String, device: String, agent: String) async throws -> Session {
        try await send("POST", ["api", "worktrees", "sessions"], JSONValue.object(["folder": .string(folder), "device": .string(device), "agent": .string(agent)]))
    }
}
