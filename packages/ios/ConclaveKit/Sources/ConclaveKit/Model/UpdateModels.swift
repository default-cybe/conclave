import Foundation

// Settings > Updates (core client/updates.ts UpdateStatusDto; web settings/updates.tsx, lib/updates.ts).

public struct HubUpdateStatus: Sendable, Hashable, Decodable {
    public struct Latest: Sendable, Hashable, Decodable {
        public var version = ""
        public var notes = ""
        public var signed = false
    }

    public struct Install: Sendable, Hashable, Decodable {
        public var kind = "manual"
        public var canUpdate = false
        public var why: String?
        public var command: String?
        public var dir: String?
    }

    public struct Auto: Sendable, Hashable, Decodable {
        public var on = false
        /// idle or night
        public var window = "idle"
        public var hours = "03:00 to 05:00"
    }

    public struct Job: Sendable, Hashable, Decodable {
        public var version = ""
        /// downloading, checking, installing, restarting, verifying, done, rolled-back or failed
        public var phase = "done"
        public var message: String?
        public var done: Double?
        public var total: Double?
    }

    public var current = ""
    public var latest: Latest?
    public var available = false
    public var checkedAt: Int64?
    public var checking = false
    public var checkError: String?
    public var install = Install()
    public var keyMissing = false
    public var auto = Auto()
    public var job: Job?
}

public enum UpdateWords {
    public static func latest(_ s: HubUpdateStatus) -> String {
        if s.checking { return "Checking" }
        if let e = s.checkError, s.latest == nil { return "Could not check. \(e)" }
        guard let l = s.latest else { return "Not checked yet" }
        return s.available ? "\(l.version) is out" : "\(s.current) is the newest"
    }

    /// Why Update now is not there, when it is not.
    public static func cannot(_ s: HubUpdateStatus) -> String? {
        guard s.available, let l = s.latest else { return nil }
        if s.keyMissing { return "This hub has no update key yet, so it installs no updates. Update it by hand this time." }
        if !l.signed { return "This release is unsigned, so it is not installed from here. Update by hand, or wait for a signed release." }
        if !s.install.canUpdate { return s.install.why ?? "This hub cannot update itself." }
        return nil
    }

    public static func running(_ j: HubUpdateStatus.Job?) -> Bool {
        guard let j else { return false }
        return !["done", "rolled-back", "failed"].contains(j.phase)
    }

    public static func job(_ j: HubUpdateStatus.Job) -> String {
        switch j.phase {
        case "downloading":
            let pct = j.total.flatMap { $0 > 0 ? Int(((j.done ?? 0) / $0) * 100) : nil }
            return "Downloading Conclave \(j.version)" + (pct.map { ", \($0)%" } ?? "") + "."
        case "checking": return "Checking the signature of Conclave \(j.version)."
        case "installing": return "Installing Conclave \(j.version)."
        case "restarting": return "Restarting on Conclave \(j.version)."
        case "verifying": return "Checking that Conclave \(j.version) runs."
        case "done": return "Updated to Conclave \(j.version)."
        case "rolled-back": return j.message ?? "Conclave \(j.version) did not start, so the hub went back."
        default: return j.message ?? "The update to \(j.version) failed."
        }
    }

    public static func install(_ i: HubUpdateStatus.Install) -> String {
        switch i.kind {
        case "systemd-user": return "Install script, as a service of your user"
        case "systemd-system": return "Container or VM, as a system service"
        case "docker": return "Docker"
        case "desktop": return "The desktop app"
        case "source": return "A source checkout"
        default: return "By hand"
        }
    }
}

extension ConclaveClient {
    public func updateStatus() async throws -> HubUpdateStatus { try await get(["api", "update"]) }
    public func checkUpdate() async throws -> HubUpdateStatus { try await call("POST", ["api", "update", "check"]) }
    /// whenIdle: install once nothing runs; force: install now even with work running.
    public func applyUpdate(_ version: String, force: Bool = false, whenIdle: Bool = false) async throws -> HubUpdateStatus {
        var b: JSONObject = ["version": .string(version)]
        if force { b["force"] = .bool(true) }
        if whenIdle { b["when"] = .string("idle") }
        return try await send("POST", ["api", "update", "apply"], JSONValue.object(b))
    }
    public func setAutoUpdate(_ patch: JSONObject) async throws -> HubUpdateStatus { try await send("PUT", ["api", "update", "settings"], JSONValue.object(patch)) }
}
