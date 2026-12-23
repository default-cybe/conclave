import Foundation

// Security projects (core client/security-projects.ts, server GET /api/security/projects). A project is one
// target: a hunt folder on a device, whose chats share the brief, scope, findings, tests and logins.
// Lenient as ReviewModels: a missing field reads empty, and one bad row drops itself, not the answer.

/// Array elements that decode; the others are left out.
struct Lossy<T: Decodable>: Decodable {
    let items: [T]
    private struct Maybe: Decodable {
        let value: T?
        init(from decoder: Decoder) throws { value = try? T(from: decoder) }
    }
    init(from decoder: Decoder) throws { items = try [Maybe](from: decoder).compactMap(\.value) }
}

extension KeyedDecodingContainer {
    fileprivate func text(_ key: Key) -> String { (try? decodeIfPresent(String.self, forKey: key)) ?? "" }
    fileprivate func int(_ key: Key) -> Int { (try? decodeIfPresent(Int.self, forKey: key)) ?? 0 }
    fileprivate func ms(_ key: Key) -> Int64 { (try? decodeIfPresent(Int64.self, forKey: key)) ?? 0 }
    fileprivate func bool(_ key: Key) -> Bool { (try? decodeIfPresent(Bool.self, forKey: key)) ?? false }
    /// Nil when the hub did not send it, so an older hub can be told from an empty list.
    fileprivate func listIfSent<T: Decodable>(_ key: Key) -> [T]? { (try? decodeIfPresent(Lossy<T>.self, forKey: key))?.items }
    fileprivate func list<T: Decodable>(_ key: Key) -> [T] { listIfSent(key) ?? [] }
}

public struct SecurityProject: Sendable, Hashable, Decodable, Identifiable {
    public var id: String
    public var name = ""
    public var device = ""
    public var cwd = ""
    /// What every chat of the project is told first.
    public var brief = ""
    /// The mail account its chats sign test accounts up with; empty for none, nil from a hub without it.
    public var inbox: String?
    public var archived = false
    public var updatedAt: Int64 = 0

    public init(id: String, name: String = "", device: String = "", cwd: String = "", brief: String = "", inbox: String? = nil, archived: Bool = false, updatedAt: Int64 = 0) {
        self.id = id
        self.name = name
        self.device = device
        self.cwd = cwd
        self.brief = brief
        self.inbox = inbox
        self.archived = archived
        self.updatedAt = updatedAt
    }

    private enum K: String, CodingKey { case id, name, device, cwd, brief, inbox, archived, updatedAt }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        id = try c.decode(String.self, forKey: .id)
        name = c.text(.name)
        device = c.text(.device)
        cwd = c.text(.cwd)
        brief = c.text(.brief)
        inbox = try? c.opt(.inbox)
        archived = c.bool(.archived)
        updatedAt = c.ms(.updatedAt)
    }

    public static let nameMax = 80
    public static let briefMax = 4000
}

/// A row of GET /api/security/projects, last worked in first.
public struct SecurityProjectItem: Sendable, Hashable, Decodable, Identifiable {
    public var project: SecurityProject
    public var sessions = 0
    public var running = 0
    public var confirmed = 0
    public var partial = 0
    public var entries = 0
    public var lastAt: Int64 = 0
    public var id: String { project.id }

    public init(_ project: SecurityProject, sessions: Int = 0, running: Int = 0, confirmed: Int = 0, partial: Int = 0, entries: Int = 0, lastAt: Int64 = 0) {
        self.project = project
        self.sessions = sessions
        self.running = running
        self.confirmed = confirmed
        self.partial = partial
        self.entries = entries
        self.lastAt = lastAt
    }

    private enum K: String, CodingKey { case sessions, running, confirmed, partial, entries, lastAt }
    public init(from decoder: Decoder) throws {
        project = try SecurityProject(from: decoder)
        let c = try decoder.container(keyedBy: K.self)
        sessions = c.int(.sessions)
        running = c.int(.running)
        confirmed = c.int(.confirmed)
        partial = c.int(.partial)
        entries = c.int(.entries)
        lastAt = c.ms(.lastAt)
    }
}

struct SecurityProjectList: Decodable {
    let items: [SecurityProjectItem]
    private enum K: String, CodingKey { case items }
    init(from decoder: Decoder) throws { items = try decoder.container(keyedBy: K.self).list(.items) }
}

/// POST /api/security/projects. The hosts go into a new scope.yaml; one that is there is never changed.
public struct SecurityProjectInput: Sendable, Hashable, Encodable {
    public var name: String
    public var device: String
    public var cwd: String
    public var brief: String
    public var inScope: [String]
    public var outOfScope: [String]

    public init(name: String, device: String, cwd: String, brief: String = "", inScope: [String] = [], outOfScope: [String] = []) {
        self.name = name
        self.device = device
        self.cwd = cwd
        self.brief = brief
        self.inScope = inScope
        self.outOfScope = outOfScope
    }
}

/// PATCH /api/security/projects/:id. `updatedAt` is that of the copy it was made from: 409 when it changed since.
public struct SecurityProjectPatch: Sendable, Hashable, Encodable {
    public var name: String?
    public var brief: String?
    public var archived: Bool?
    public var inbox: String?
    public var updatedAt: Int64?

    public init(name: String? = nil, brief: String? = nil, archived: Bool? = nil, inbox: String? = nil, updatedAt: Int64? = nil) {
        self.name = name
        self.brief = brief
        self.archived = archived
        self.inbox = inbox
        self.updatedAt = updatedAt
    }
}

/// scope.yaml as the scope guard reads it.
public struct SecurityScope: Sendable, Hashable, Decodable {
    /// `none`: no file. `offline`: the device cannot be read now.
    public enum State: String, Sendable, Hashable { case ok, none, bad, offline }
    public var state = State.offline
    public var why = ""
    public var inScope: [String] = []
    public var outOfScope: [String] = []
    public var lab: [String] = []
    public var expires: String?

    public init(state: State = .offline, why: String = "", inScope: [String] = [], outOfScope: [String] = [], lab: [String] = [], expires: String? = nil) {
        self.state = state
        self.why = why
        self.inScope = inScope
        self.outOfScope = outOfScope
        self.lab = lab
        self.expires = expires
    }

    private enum K: String, CodingKey { case state, why, inScope, outOfScope, lab, expires }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        state = State(rawValue: c.text(.state)) ?? .offline
        why = c.text(.why)
        inScope = c.list(.inScope)
        outOfScope = c.list(.outOfScope)
        lab = c.list(.lab)
        expires = try? c.opt(.expires)
    }
}

/// One class a hunt swept: `checked` under `sites` is a partial sweep.
public struct SecuritySweep: Sendable, Hashable, Decodable, Identifiable {
    public var huntClass: String
    public var sites = 0
    public var checked = 0
    public var leads = 0
    public var sessionId = ""
    public var id: String { huntClass }

    private enum K: String, CodingKey { case huntClass, sites, checked, leads, sessionId }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        huntClass = try c.decode(String.self, forKey: .huntClass)
        sites = c.int(.sites)
        checked = c.int(.checked)
        leads = c.int(.leads)
        sessionId = c.text(.sessionId)
    }
}

public struct SecurityProjectChat: Sendable, Hashable, Decodable, Identifiable {
    public var id: String
    public var title = ""
    public var status = ""
    public var model = ""
    public var updatedAt: Int64 = 0
    public var findings = 0

    private enum K: String, CodingKey { case id, title, status, model, updatedAt, findings }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        id = try c.decode(String.self, forKey: .id)
        title = c.text(.title)
        status = c.text(.status)
        model = c.text(.model)
        updatedAt = c.ms(.updatedAt)
        findings = c.int(.findings)
    }
}

/// The entry points one hunt's recon mapped, with or without a finding on them.
public struct SecuritySurface: Sendable, Hashable, Decodable {
    public struct Entry: Sendable, Hashable, Decodable {
        public var entry: String
        /// Where it is handled.
        public var place = ""

        public init(entry: String, place: String = "") {
            self.entry = entry
            self.place = place
        }
        private enum K: String, CodingKey { case entry, place = "where" }
        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: K.self)
            entry = try c.decode(String.self, forKey: .entry)
            place = c.text(.place)
        }
    }
    public var sessionId = ""
    public var entries: [Entry] = []

    public init(sessionId: String, entries: [Entry]) {
        self.sessionId = sessionId
        self.entries = entries
    }
    private enum K: String, CodingKey { case sessionId, entries }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        sessionId = c.text(.sessionId)
        entries = c.list(.entries)
    }
}

/// The newest test of one entry point for one weakness as one role; clean results are kept too.
public struct SecurityTest: Sendable, Hashable, Decodable, Identifiable {
    /// Worst first, the order results are listed and counted in. `blocked`: a guard answered first.
    public enum Result: String, WireEnum {
        case vulnerable, unclear, blocked, clean
        public static let fallback = Result.unclear
    }
    public var entry: String
    /// A hunt class or a CWE.
    public var weakness = ""
    /// The role login's label, empty for none.
    public var role = ""
    public var result = Result.unclear
    public var evidence = ""
    public var sessionId = ""
    public var at: Int64 = 0
    /// Unique within one entry point.
    public var id: String { weakness + "\u{1F}" + role }

    public init(entry: String, weakness: String, role: String = "", result: Result, evidence: String = "", sessionId: String = "", at: Int64 = 0) {
        self.entry = entry
        self.weakness = weakness
        self.role = role
        self.result = result
        self.evidence = evidence
        self.sessionId = sessionId
        self.at = at
    }
    private enum K: String, CodingKey { case entry, weakness, role, result, evidence, sessionId, at }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        entry = try c.decode(String.self, forKey: .entry)
        weakness = c.text(.weakness)
        role = c.text(.role)
        result = Result(rawValue: c.text(.result)) ?? .unclear
        evidence = c.text(.evidence)
        sessionId = c.text(.sessionId)
        at = c.ms(.at)
    }
}

public struct SecurityRetest: Sendable, Hashable, Decodable, Identifiable {
    public enum Result: String, WireEnum {
        case still, fixed, unclear
        public static let fallback = Result.unclear
        public var words: String { self == .still ? "still there" : rawValue }
    }
    public var id: String
    /// The finding's or the bug's id.
    public var subject = ""
    public var result = Result.unclear
    public var evidence = ""
    public var at: Int64 = 0

    public init(id: String, subject: String, result: Result, evidence: String = "", at: Int64 = 0) {
        self.id = id
        self.subject = subject
        self.result = result
        self.evidence = evidence
        self.at = at
    }
    private enum K: String, CodingKey { case id, subject, result, evidence, at }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        id = try c.decode(String.self, forKey: .id)
        subject = c.text(.subject)
        result = Result(rawValue: c.text(.result)) ?? .unclear
        evidence = c.text(.evidence)
        at = c.ms(.at)
    }
}

/// GET /api/bugs: the caller's own.
struct SecurityBugList: Decodable {
    let items: [SecurityBug]
    private enum K: String, CodingKey { case items }
    init(from decoder: Decoder) throws { items = try decoder.container(keyedBy: K.self).list(.items) }
}

/// A bug dashboard row (core client/bugs.ts).
public struct SecurityBug: Sendable, Hashable, Decodable, Identifiable {
    public var id: String
    public var title = ""
    public var target = ""
    public var vendor = ""
    /// to-report, reported, accepted, fixed, duplicate, closed or parked.
    public var status = ""
    /// critical, high, medium, low or unknown.
    public var severity = ""
    public var cvss: Double?
    public var cwe = ""
    public var ref = ""
    /// https only, or "".
    public var url = ""
    /// YYYY-MM-DD, or "".
    public var reportedAt = ""
    public var reward = ""
    public var note = ""

    private enum K: String, CodingKey { case id, title, target, vendor, status, severity, cvss, cwe, ref, url, reportedAt, reward, note }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        id = try c.decode(String.self, forKey: .id)
        title = c.text(.title)
        target = c.text(.target)
        vendor = c.text(.vendor)
        status = c.text(.status)
        severity = c.text(.severity)
        cvss = try? c.opt(.cvss)
        cwe = c.text(.cwe)
        ref = c.text(.ref)
        url = c.text(.url)
        reportedAt = c.text(.reportedAt)
        reward = c.text(.reward)
        note = c.text(.note)
    }
}

/// One role login as the hub shows it: which secrets are saved, never what they are.
public struct SecurityLogin: Sendable, Hashable, Decodable, Identifiable {
    public var id: String
    public var label = ""
    public var hosts: [String] = []
    public var username = ""
    /// Header names only.
    public var headers: [String] = []
    /// A password is saved.
    public var password = false

    public init(id: String, label: String = "", hosts: [String] = [], username: String = "", headers: [String] = [], password: Bool = false) {
        self.id = id
        self.label = label
        self.hosts = hosts
        self.username = username
        self.headers = headers
        self.password = password
    }
    private enum K: String, CodingKey { case id, label, hosts, username, headers, password }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        id = try c.decode(String.self, forKey: .id)
        label = c.text(.label)
        hosts = c.list(.hosts)
        username = c.text(.username)
        headers = c.list(.headers)
        password = c.bool(.password)
    }

    public static let headersMax = 20
}

/// POST and PATCH of a login. The values are write only; one left out stays as it is on the hub.
public struct SecurityLoginInput: Sendable, Encodable {
    public enum Password: Sendable, Equatable { case keep, remove, set(String) }
    public var label: String
    public var hosts: [String]
    public var username: String
    public var password: Password
    /// Nil keeps the saved ones; a value replaces them all.
    public var headers: [String: String]?

    public init(label: String, hosts: [String], username: String = "", password: Password = .keep, headers: [String: String]? = nil) {
        self.label = label
        self.hosts = hosts
        self.username = username
        self.password = password
        self.headers = headers
    }
    private enum K: String, CodingKey { case label, hosts, username, password, headers }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: K.self)
        try c.encode(label, forKey: .label)
        try c.encode(hosts, forKey: .hosts)
        try c.encode(username, forKey: .username)
        switch password {
        case .keep: break
        case .remove: try c.encodeNil(forKey: .password)
        case .set(let p): try c.encode(p, forKey: .password)
        }
        try c.encodeIfPresent(headers, forKey: .headers)
    }
}

/// GET /api/security/projects/:id.
public struct SecurityProjectDetail: Sendable, Hashable, Decodable {
    public var project: SecurityProject
    public var scope = SecurityScope()
    public var sessions: [SecurityProjectChat] = []
    public var findings: [ReviewRow] = []
    /// More findings than were sent.
    public var more = false
    public var surface: [SecuritySurface] = []
    public var sweeps: [SecuritySweep] = []
    public var bugs: [SecurityBug] = []
    /// These three are nil from an older hub.
    public var tests: [SecurityTest]?
    public var retests: [SecurityRetest]?
    public var logins: [SecurityLogin]?

    public init(project: SecurityProject, logins: [SecurityLogin]? = nil) {
        self.project = project
        self.logins = logins
    }
    private enum K: String, CodingKey { case project, scope, sessions, findings, more, surface, sweeps, bugs, tests, retests, logins }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        project = try c.decode(SecurityProject.self, forKey: .project)
        scope = (try? c.opt(.scope)) ?? SecurityScope()
        sessions = c.list(.sessions)
        findings = c.list(.findings)
        more = c.bool(.more)
        surface = c.list(.surface)
        sweeps = c.list(.sweeps)
        bugs = c.list(.bugs)
        tests = c.listIfSent(.tests)
        retests = c.listIfSent(.retests)
        logins = c.listIfSent(.logins)
    }
}
