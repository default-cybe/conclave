import Foundation

/// Suggested routines (web features/routines/suggest.ts, core scheduler/suggest.ts): the groups,
/// the words on each row, and which devices a suggestion lands on.
public enum Suggest {
    public static let categories: [(String, String)] = [
        ("memory", "Memory"), ("homelab", "Homelab"), ("security", "Security"), ("dev", "Dev"), ("uni", "Uni"), ("meta", "Upkeep"),
    ]

    /// By category in a fixed order; empty groups left out.
    public static func grouped(_ list: [RoutineSuggestion]) -> [(title: String, items: [RoutineSuggestion])] {
        categories.compactMap { key, word in
            let items = list.filter { $0.category == key }
            return items.isEmpty ? nil : (word, items)
        }
    }

    /// "Sundays at 04:10"; a webhook-only routine says so; anything else as written.
    public static func when(_ schedule: String) -> String {
        let s = schedule.trimmingCharacters(in: .whitespaces)
        if s.hasPrefix("@once 2099") { return "When its webhook is called" }
        let p = Schedules.parse(s)
        let at = String(format: "%02d:%02d", p.hour, p.minute)
        switch p.kind {
        case .daily: return "Every day at \(at)"
        case .weekdays: return "Weekdays at \(at)"
        case .weekly:
            let days = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"]
            return "\(days[p.weekday]) at \(at)"
        case .every:
            if p.every % 60 == 0 { return p.every == 60 ? "Every hour" : "Every \(p.every / 60) hours" }
            return "Every \(p.every) minutes"
        case .once: return "Once, \(p.date) at \(at)"
        case .custom: return s
        }
    }

    /// The description without its leading schedule ("Sundays 04:10 on the workstation: reads ..." -> "Reads ...").
    public static func what(_ description: String) -> String {
        let rest = description.replacingOccurrences(of: #"^[^:]{0,80}?\d{1,2}:\d{2}[^:]{0,60}:\s*"#, with: "", options: .regularExpression)
        return rest.prefix(1).uppercased() + rest.dropFirst()
    }

    /// "Basic Memory MCP server (0.24 or newer)" -> "Basic Memory".
    public static func shortNeed(_ label: String) -> String {
        label.replacingOccurrences(of: #"\s*\(.*?\)\s*"#, with: " ", options: .regularExpression)
            .replacingOccurrences(of: #"\s+MCP server\b"#, with: "", options: [.regularExpression, .caseInsensitive])
            .replacingOccurrences(of: #",.*$"#, with: "", options: .regularExpression)
            .trimmingCharacters(in: .whitespaces)
    }

    /// Needs not met yet, optional ones left out: "Needs Basic Memory and GITHUB_TOKEN."
    public static func missing(_ s: RoutineSuggestion) -> String? {
        let words = s.missing.filter { !$0.optional }.map { shortNeed($0.label) }
        return words.isEmpty ? nil : "Needs \(words.joined(separator: " and "))."
    }

    private static func matches(_ role: String, _ d: Device) -> Bool {
        let name = d.name
        let host = d.info?.hostname ?? ""
        let platform = d.info?.platform ?? ""
        func has(_ re: String, _ s: String) -> Bool { s.range(of: re, options: [.regularExpression, .caseInsensitive]) != nil }
        switch role {
        case "proxmox": return has(#"^(pve|proxmox)\b"#, name) || has(#"^(pve|proxmox)\b"#, host)
        case "workstation": return has(#"desktop|workstation|arch|tower|\bpc\b"#, name) && platform != "darwin"
        case "laptop": return has(#"mac|book|laptop"#, name) || platform == "darwin"
        default: return false
        }
    }

    /// The device a role means: hub is the hub itself ("local"); a workstation falls back to the first
    /// online device that is not the hub, then the hub; a Proxmox host or a laptop has no stand-in.
    public static func roleDevice(_ role: String, _ devices: [Device]) -> Device? {
        let hub = devices.first { $0.id == "local" }
        if role == "hub" { return hub ?? devices.first }
        if role == "each" { return nil }
        let others = devices.filter { $0.id != "local" }
        if let found = others.first(where: { matches(role, $0) && $0.online }) ?? others.first(where: { matches(role, $0) }) { return found }
        return role == "workstation" ? (others.first { $0.online } ?? hub) : nil
    }

    /// Every device, except the hub for one that reads code repos when the hub has none.
    public static func offered(_ s: RoutineSuggestion, _ devices: [Device], hubRepos: Bool) -> [Device] {
        s.hubNeedsRepos && !hubRepos ? devices.filter { $0.id != "local" } : devices
    }

    /// The devices ticked when the sheet opens.
    public static func defaults(_ s: RoutineSuggestion, _ devices: [Device], hubRepos: Bool) -> [String] {
        let offered = offered(s, devices, hubRepos: hubRepos)
        guard s.deviceRole == "each" else { return roleDevice(s.deviceRole, offered).map { [$0.id] } ?? [] }
        guard let roles = s.eachOf, !roles.isEmpty else { return offered.filter(\.online).map(\.id) }
        var out: [String] = []
        for r in roles { if let d = roleDevice(r, offered), !out.contains(d.id) { out.append(d.id) } }
        return out
    }

    /// "on arch-desktop", "on pve and arch-desktop", "on each machine".
    public static func whereWords(_ s: RoutineSuggestion, _ devices: [Device], hubRepos: Bool) -> String {
        let offered = offered(s, devices, hubRepos: hubRepos)
        if s.deviceRole == "each" {
            let names = (s.eachOf?.isEmpty ?? true) ? [] : defaults(s, devices, hubRepos: hubRepos).compactMap { id in offered.first { $0.id == id }?.name }
            if names.isEmpty { return "on each machine" }
            return "on " + (names.count == 1 ? names[0] : names.dropLast().joined(separator: ", ") + " and " + names[names.count - 1])
        }
        if let d = roleDevice(s.deviceRole, offered) { return "on \(d.name)" }
        let role = ["hub": "the hub", "proxmox": "the Proxmox host", "workstation": "your workstation", "laptop": "your laptop"]
        return "on \(role[s.deviceRole] ?? s.deviceRole)"
    }

    /// The row's meta line: "Sundays at 04:10, librarian, on arch-desktop".
    public static func meta(_ s: RoutineSuggestion, _ devices: [Device], hubRepos: Bool) -> String {
        [when(s.schedule), s.agent ?? "assistant", whereWords(s, devices, hubRepos: hubRepos)].joined(separator: ", ")
    }

    /// Why Add cannot run yet, or nil when it can.
    public static func blockers(_ s: RoutineSuggestion, devices: [String], cwd: String, scheduleBad: Bool) -> String? {
        var out: [String] = []
        if !s.waitingOn.isEmpty { out.append("a hub update") }
        if devices.isEmpty { out.append(s.deviceRole == "each" ? "at least one device" : "a device") }
        if s.askCwd != nil && cwd.trimmingCharacters(in: .whitespaces).isEmpty { out.append("a folder") }
        if scheduleBad { out.append("a schedule the hub can read") }
        return out.isEmpty ? nil : "Needs \(out.joined(separator: " and "))."
    }

    /// The Add body: only what changed goes into overrides; a folder only when the suggestion asks for one.
    public static func addInput(_ s: RoutineSuggestion, devices: [String], cwd: String, enabled: Bool, schedule: String, prompt: String,
                                notify: String, allow: [String], timezone: String) -> AddSuggestionInput {
        var o = AddSuggestionInput.Overrides()
        o.notify = notify
        o.timezone = timezone
        let sched = schedule.trimmingCharacters(in: .whitespaces)
        if sched != s.schedule { o.schedule = sched }
        if prompt != s.prompt { o.prompt = prompt }
        if allow.count != s.allow.count { o.allow = allow }
        let folder = cwd.trimmingCharacters(in: .whitespaces)
        return AddSuggestionInput(devices: devices, cwd: s.askCwd != nil ? folder : nil, enabled: enabled, overrides: o)
    }
}
