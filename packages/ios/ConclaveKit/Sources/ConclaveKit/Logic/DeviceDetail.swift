import Foundation

// A device's own page (web features/devices/DevicesPage.tsx DeviceDetail, DaemonUpdate.tsx, Folders.tsx,
// words.ts; lib/updates.ts deviceUpdateView; features/import/OfferCard.tsx).

/// What a daemon says about itself (core DaemonSelf).
public struct DaemonSelf: Sendable, Hashable, Codable {
    public var impl = ""
    public var version = ""
    public init(impl: String = "", version: String = "") { self.impl = impl; self.version = version }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        impl = try c.or(.impl, "")
        version = try c.or(.version, "")
    }
}

/// GET /api/devices/updates: each daemon against the hub's version.
public struct DeviceUpdate: Sendable, Hashable, Decodable {
    public var deviceId = ""
    public var current: String?
    public var target = ""
    /// self, app or manual
    public var mode = "self"
    public var behind = false
    public var why: String?
    /// sent, updating, done or failed
    public var state: String?
    public var message: String?
    public var at: Int64?

    public init(deviceId: String, target: String, mode: String = "self", behind: Bool = false, state: String? = nil) {
        self.deviceId = deviceId
        self.target = target
        self.mode = mode
        self.behind = behind
        self.state = state
    }

    private enum K: String, CodingKey { case deviceId, current, target, mode, behind, why, state, message, at }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        deviceId = try c.or(.deviceId, "")
        current = try? c.opt(.current)
        target = try c.or(.target, "")
        mode = try c.or(.mode, "self")
        behind = try c.or(.behind, false)
        why = try? c.opt(.why)
        state = try? c.opt(.state)
        message = try? c.opt(.message)
        at = try? c.opt(.at)
    }
}

private struct DeviceUpdates: Decodable { var devices: [DeviceUpdate] = [] }

/// GET /api/devices/:id/folders.
public struct DeviceFolders: Sendable, Hashable, Decodable {
    public struct Location: Sendable, Hashable, Decodable {
        public var projectId = ""
        public var projectName = ""
        public var path = ""
        public var via = ""
    }
    public struct Prefix: Sendable, Hashable, Decodable {
        public var id = ""
        public var fromDevice = ""
        public var fromPrefix = ""
        public var toDevice = ""
        public var toPrefix = ""
        public var confirmations = 0
    }
    public struct Suggestion: Sendable, Hashable, Decodable {
        public var id = ""
        public var projectId = ""
        public var projectName = ""
        public var fromDevice = ""
        public var fromPath = ""
        public var toPath = ""
        public var reason = ""
    }
    public struct Syncthing: Sendable, Hashable, Decodable { public var line = "" }

    public var hubRoot: String?
    public var locations: [Location] = []
    public var prefixes: [Prefix] = []
    public var suggestions: [Suggestion] = []
    public var syncthing = Syncthing()

    private enum K: String, CodingKey { case hubRoot, locations, prefixes, suggestions, syncthing }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        hubRoot = try? c.opt(.hubRoot)
        locations = (try? c.opt(.locations)) ?? []
        prefixes = (try? c.opt(.prefixes)) ?? []
        suggestions = (try? c.opt(.suggestions)) ?? []
        syncthing = (try? c.opt(.syncthing)) ?? Syncthing()
    }
}

/// GET /api/import/offers: "Found 12 chats from Claude Code and Codex on studio. Import them?"
public struct ImportOffer: Sendable, Hashable, Decodable, Identifiable {
    public var device = ""
    public var deviceName = ""
    public var chats = 0
    public var text = ""
    public var createdAt: Int64 = 0
    public var id: String { device }
}

public enum DeviceDetailWords {
    static let harnessClis: [(cli: String, name: String)] = [
        ("claude", "Claude Code"), ("codex", "Codex"), ("opencode", "OpenCode"), ("gemini", "Gemini CLI"),
        ("cursor-agent", "Cursor"), ("cline", "Cline"), ("openhands", "OpenHands"),
    ]
    /// The four agents worth calling out as missing.
    static let main = ["Claude Code", "Codex", "OpenCode", "Gemini CLI"]

    /// Coding agents on PATH with their versions, in the web's order.
    public static func harnesses(_ d: Device) -> [(name: String, version: String)] {
        let clis = d.info?.clis ?? [:]
        return harnessClis.compactMap { h in clis[h.cli].map { (name: h.name, version: $0) } }
    }

    /// "Not installed: OpenCode and Gemini CLI." or "No coding agents found. Install Claude Code, Codex, OpenCode or Gemini CLI on box to run sessions with it."
    public static func missing(_ d: Device) -> String? {
        let found = Set(harnesses(d).map(\.name))
        let miss = main.filter { !found.contains($0) }
        guard !miss.isEmpty else { return nil }
        let list = miss.count == 1 ? miss[0] : miss.dropLast().joined(separator: ", ") + (found.isEmpty ? " or " : " and ") + miss.last!
        return found.isEmpty ? "No coding agents found. Install \(list) on \(d.name) to run sessions with it." : "Not installed: \(list)."
    }

    /// Other CLIs: everything on PATH that is not a coding agent, by name.
    public static func otherTools(_ d: Device) -> [(String, String)] {
        let skip = Set(harnessClis.map(\.cli))
        return (d.info?.clis ?? [:]).filter { !skip.contains($0.key) }.sorted { $0.key < $1.key }.map { ($0.key, $0.value) }
    }

    public static func capabilities(_ caps: [String]) -> String {
        let map = ["gpu": "GPU", "docker": "Docker", "browser": "browser", "kvm": "KVM"]
        return caps.map { map[$0] ?? $0 }.joined(separator: ", ")
    }

    public static func system(_ i: MachineInfo) -> String {
        let p = i.platform == "darwin" ? "macOS" : i.platform == "linux" ? "Linux" : i.platform
        return [p, i.arch].filter { !$0.isEmpty }.joined(separator: ", ")
    }

    public static func via(_ v: String) -> String {
        switch v {
        case "origin": "where it started"
        case "same-path": "same path"
        case "pinned": "pinned"
        case "syncthing": "Syncthing"
        case "prefix": "path pair"
        case "search": "found by search"
        case "chosen": "chosen"
        default: v
        }
    }

    /// The daemon line, its tone (ok, fault, warn, dim) and whether Update shows (web deviceUpdateView).
    public static func update(_ u: DeviceUpdate?, online: Bool) -> (words: String?, tone: String, action: Bool) {
        guard let u else { return (nil, "dim", false) }
        if u.state == "sent" || u.state == "updating" { return (u.message ?? "Updating to \(u.target).", "dim", false) }
        if u.state == "failed" { return (u.message ?? "The update failed.", "fault", u.behind && u.mode == "self" && online) }
        if !u.behind { return u.state == "done" ? (u.message ?? "Updated to \(u.current ?? u.target).", "ok", false) : (nil, "dim", false) }
        if u.mode == "app" { return ("Older than the hub (\(u.target)). The desktop app updates it with itself.", "dim", false) }
        if u.mode == "manual" { return ("Older than the hub (\(u.target)). \(u.why ?? "Update it by hand.")", "warn", false) }
        return (online ? "Older than the hub. Update to \(u.target)." : "Older than the hub. Update it when it is online.", "warn", online)
    }

    /// Sessions working on the device: running or waiting on you, not archived.
    public static func running(_ sessions: [Session], device: String) -> [Session] {
        let live: Set<SessionStatus> = [.running, .waitingApproval, .waitingInput]
        return sessions.filter { live.contains($0.status) && !$0.archived && $0.device == device }
    }

    /// "~/code on arch is ~/Developer here, confirmed 3 times" from this device's side.
    public static func pair(_ p: DeviceFolders.Prefix, here: String, name: (String) -> String) -> String {
        let mine = p.toDevice == here ? p.toPrefix : p.fromPrefix
        let other = p.toDevice == here ? p.fromDevice : p.toDevice
        let theirs = p.toDevice == here ? p.fromPrefix : p.toPrefix
        let times = p.confirmations == 1 ? "confirmed once" : "confirmed \(p.confirmations) times"
        return "\(theirs) on \(name(other)) is \(mine) here, \(times)"
    }
}

extension ConclaveClient {
    public func deviceFolders(_ id: String) async throws -> DeviceFolders { try await get(["api", "devices", id, "folders"]) }

    public func deviceUpdates() async throws -> [DeviceUpdate] {
        let r: DeviceUpdates = try await get(["api", "devices", "updates"])
        return r.devices
    }

    /// The daemon downloads the hub's version, checks its signature, replaces itself and restarts.
    public func updateDeviceDaemon(_ id: String) async throws -> DeviceUpdate { try await call("POST", ["api", "devices", id, "update"]) }

    /// Sessions on the device may only read and write inside these folders.
    public func setDeviceRoots(_ id: String, roots: [String]) async throws -> Device {
        try await send("PATCH", ["api", "devices", id], ["roots": roots])
    }

    public func pinLocation(project: String, device: String, path: String) async throws {
        try await sendUnit("PUT", ["api", "projects", project, "locations"], ["device": device, "path": path])
    }

    public func unpinLocation(project: String, device: String, path: String) async throws {
        _ = try await request("DELETE", ["api", "projects", project, "locations"], query: [("device", device), ("path", path)])
    }

    public func deletePathPrefix(_ id: String) async throws { try await sendUnit("DELETE", ["api", "path-prefixes", id]) }

    public func importOffers() async throws -> [ImportOffer] { try await get(["api", "import", "offers"]) }

    /// Not now: the hub closes the offer for good.
    public func dismissImportOffer(_ device: String) async throws { try await sendUnit("POST", ["api", "import", "offers", device, "dismiss"]) }
}
