import Foundation

// A session's folder across devices (core client/projects.ts SessionLocationDto; Android logic/Locations.kt,
// web LocationBanner.tsx): what the banner above the composer says and which actions it offers.

/// GET /api/sessions/:id/location.
public struct SessionLocation: Sendable, Hashable, Decodable {
    public struct Suggestion: Sendable, Hashable, Decodable {
        public var device: String
        public var deviceName: String?
    }

    public var sessionId: String
    public var device: String
    public var deviceName = ""
    public var online = false
    public var cwd = ""
    /// Unknown (nil) while the device is offline.
    public var exists: Bool?
    public var projectName: String?
    /// ok, offline, missing, stale or mismatch; ok shows nothing.
    public var state = "ok"
    public var line: String?
    public var suggestion: Suggestion?
    public var cloneUrl: String?
    public var browseFrom: String?

    public init(sessionId: String, device: String, state: String, cwd: String = "") {
        self.sessionId = sessionId
        self.device = device
        self.state = state
        self.cwd = cwd
    }

    private enum K: String, CodingKey { case sessionId, device, deviceName, online, cwd, exists, projectName, state, line, suggestion, cloneUrl, browseFrom }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        sessionId = try c.or(.sessionId, "")
        device = try c.or(.device, "local")
        deviceName = try c.or(.deviceName, "")
        online = try c.or(.online, false)
        cwd = try c.or(.cwd, "")
        exists = try? c.opt(.exists)
        projectName = try? c.opt(.projectName)
        state = try c.or(.state, "ok")
        line = try? c.opt(.line)
        suggestion = try? c.opt(.suggestion)
        cloneUrl = try? c.opt(.cloneUrl)
        browseFrom = try? c.opt(.browseFrom)
    }
}

public enum Locations {
    public enum Action: String, Sendable, CaseIterable {
        case runOnSuggestion, runOnOther, wait, chooseFolder, cloneHere, continueWithoutFiles, lookAgain, hide, checkAgain, proceed

        /// Wait, Continue and Hide set the line aside until the state changes.
        public var hides: Bool { self == .wait || self == .proceed || self == .hide }
    }

    /// A state set aside stays hidden until its device, folder, state or line changes.
    public static func hiddenKey(_ l: SessionLocation) -> String { [l.sessionId, l.device, l.cwd, l.state, l.line ?? ""].joined(separator: ":") }

    public static func shows(_ l: SessionLocation?, sessionId: String, hidden: Set<String>) -> Bool {
        guard let l else { return false }
        return l.state != "ok" && l.sessionId == sessionId && !hidden.contains(hiddenKey(l))
    }

    /// The hub's line, else a plain one for the state.
    public static func line(_ l: SessionLocation) -> String {
        if let s = l.line, !s.isEmpty { return s }
        let name = l.deviceName.isEmpty ? l.device : l.deviceName
        switch l.state {
        case "offline": return "\(name) is offline."
        case "missing": return "The folder \(l.cwd) is not on \(name)."
        case "stale": return "The copy on \(name) may be behind."
        case "mismatch": return "The folder on \(name) has another git history."
        default: return ""
        }
    }

    /// The banner's actions, the main one first (Locations.kt bannerActions).
    public static func actions(_ l: SessionLocation, otherComputers: Int) -> [Action] {
        switch l.state {
        case "offline":
            return (l.suggestion != nil ? [.runOnSuggestion] : otherComputers > 0 ? [.runOnOther] : []) + [.wait]
        case "missing":
            var a: [Action] = [.chooseFolder]
            if l.suggestion != nil { a.append(.runOnSuggestion) }
            a += l.exists == true ? [.lookAgain, .hide] : [.continueWithoutFiles]
            if !(l.cloneUrl ?? "").isEmpty { a.append(.cloneHere) }
            return a
        case "stale": return [.proceed, .checkAgain]
        case "mismatch": return [.chooseFolder]
        default: return []
        }
    }

    public static func label(_ a: Action, _ l: SessionLocation) -> String {
        switch a {
        case .runOnSuggestion: "Run on \(l.suggestion.map { ($0.deviceName ?? "").isEmpty ? $0.device : $0.deviceName! } ?? "the other device")"
        case .runOnOther: "Run on another device"
        case .wait: "Wait"
        case .chooseFolder: "Choose folder"
        case .cloneHere: "Clone here"
        case .continueWithoutFiles: "Continue without files"
        case .lookAgain: "Look again"
        case .hide: "Hide"
        case .checkAgain: "Check again"
        case .proceed: "Continue"
        }
    }

    /// Computers a session can move to: online, not a phone, not where it is now; the hub first.
    public static func moveTargets(_ devices: [Device], current: String) -> [Device] {
        devices.filter { d in d.online && d.id != current && !["android", "ios"].contains((d.info?.platform ?? "").lowercased()) }
            .sorted { ($0.id != "local" ? 1 : 0, $0.name.lowercased()) < ($1.id != "local" ? 1 : 0, $1.name.lowercased()) }
    }

    /// Where a clone goes: the project's folder name under the chosen folder.
    public static func cloneInto(_ parent: String, _ l: SessionLocation) -> String {
        let name = (l.projectName ?? "").isEmpty ? (l.cwd.split(separator: "/").last.map(String.init) ?? "project") : l.projectName!
        return (parent.hasSuffix("/") ? String(parent.dropLast()) : parent) + "/" + name
    }
}

/// One folder a move found, with how it compares with the old copy (core FolderCandidate).
public struct FolderCandidate: Sendable, Hashable, Decodable {
    public var path = ""
    /// exact, strong, weak, none or mismatch.
    public var level = "none"
    /// "Same git history and remote as the arch-desktop copy".
    public var line = ""

    public init(path: String, level: String, line: String) {
        self.path = path
        self.level = level
        self.line = line
    }

    private enum K: String, CodingKey { case path, level, line }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        path = try c.or(.path, "")
        level = try c.or(.level, "none")
        line = try c.or(.line, "")
    }
}

/// POST /api/projects/identify: how one folder compares with the session's old copy.
public struct FolderMatch: Sendable, Hashable, Decodable {
    public var level = "none"
    public var line = ""

    private enum K: String, CodingKey { case level, line }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        level = try c.or(.level, "none")
        line = try c.or(.line, "")
    }
}

/// What Choose folder opens with (web FolderChooser ChooserRequest): from the banner, or from a move that found no folder.
public struct FolderChoice: Sendable, Hashable, Identifiable {
    public var sessionId: String
    public var device: String
    public var deviceName: String
    /// Why it opened: the hub's line ("No folder like ~/x on homelab.").
    public var line: String?
    public var candidates: [FolderCandidate] = []
    public var cloneUrl: String?
    public var browseFrom: String?
    /// Pick where to clone, not a folder to use.
    public var clone = false
    public var projectName: String?
    public var cwd = ""
    public var id: String { "\(sessionId):\(device):\(clone)" }

    public init(sessionId: String, device: String, deviceName: String, line: String? = nil, candidates: [FolderCandidate] = [], cloneUrl: String? = nil, browseFrom: String? = nil, clone: Bool = false, projectName: String? = nil, cwd: String = "") {
        self.sessionId = sessionId
        self.device = device
        self.deviceName = deviceName
        self.line = line
        self.candidates = candidates
        self.cloneUrl = cloneUrl
        self.browseFrom = browseFrom
        self.clone = clone
        self.projectName = projectName
        self.cwd = cwd
    }

    /// The banner's Choose folder or Clone here.
    public init(_ l: SessionLocation, clone: Bool) {
        self.init(sessionId: l.sessionId, device: l.device, deviceName: l.deviceName.isEmpty ? l.device : l.deviceName, line: l.line, cloneUrl: l.cloneUrl, browseFrom: l.browseFrom, clone: clone, projectName: l.projectName, cwd: l.cwd)
    }

    /// A move that found no folder opens the chooser; offline does not (nothing to browse) and a resolved one is done.
    public static func after(_ r: MoveResult, sessionId: String, device: String, deviceName: String, cwd: String = "") -> FolderChoice? {
        guard !r.resolved, r.reason != "offline" else { return nil }
        return FolderChoice(sessionId: sessionId, device: device, deviceName: deviceName, line: r.line.isEmpty ? nil : r.line, candidates: r.candidates, cloneUrl: r.cloneUrl, browseFrom: r.browseFrom, cwd: cwd)
    }

    /// The project's folder name: the hub's project name, else the last part of the old folder.
    public var folderName: String {
        if let p = projectName, !p.isEmpty { return p }
        return cwd.split(separator: "/").last.map(String.init) ?? "project"
    }

    /// The level as a word (web LEVEL_WORD).
    public static func levelWord(_ level: String) -> String {
        switch level {
        case "exact": "exact match"
        case "strong": "strong match"
        case "weak": "name only"
        case "mismatch": "different history"
        default: "no match"
        }
    }
}

extension ConclaveClient {
    /// POST /api/projects/identify: the line under the path in Choose folder.
    public func identifyFolder(device: String, path: String, sessionId: String) async throws -> FolderMatch {
        try await send("POST", ["api", "projects", "identify"], JSONValue.object(["device": .string(device), "path": .string(path), "sessionId": .string(sessionId)]))
    }

    public func sessionLocation(_ id: String, refresh: Bool = false) async throws -> SessionLocation {
        try await get(["api", "sessions", id, "location"], query: [("refresh", refresh ? "1" : nil)])
    }

    /// POST /api/sessions/:id/move with the whole MoveInput (cwd, remember, allowMismatch, withoutFiles, clone).
    public func moveSession(_ id: String, _ input: JSONObject) async throws -> MoveResult {
        try await send("POST", ["api", "sessions", id, "move"], JSONValue.object(input))
    }
}
