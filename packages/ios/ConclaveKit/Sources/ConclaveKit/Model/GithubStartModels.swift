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
