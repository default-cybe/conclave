import ConclaveKit
import SwiftUI

/// Security mode's row over the composer (web chat/Security.tsx LaneChip, chat/GrantChip.tsx): the lane
/// the first message set, with a menu of matched lanes first and each lane's routing line, and
/// "Live: host 37/500" while a scope grant is live, whose menu revokes it. Nothing for other sessions.
struct SecurityChips: View {
    let hub: HubModel
    let session: Session
    /// Settings > Security > Roles: role name to model. Owner only; a member reads nothing.
    @State private var roles: [String: String] = [:]
    @State private var grants: [ScopeGrant] = []
    @State private var error: String?
    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        let on = session.chat?.security == true
        let lane = Lanes.of(session.meta)
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        let live = grants.filter { $0.live(now: now) }
        if on, lane != nil || !live.isEmpty {
            HStack(spacing: 6) {
                if let lane { laneMenu(lane.lane, lane.detected) }
                if let first = live.first { grantMenu(first, live) }
                if let error { Text(error).font(.sans(11.5)).foregroundStyle(Tone.fault).lineLimit(1) }
                Spacer(minLength: 0)
            }
            .task(id: session.id) {
                if hub.me?.role != "member", let cfg = try? await hub.client.hubConfig(), case .object(let r)? = cfg["security"]?["roles"] {
                    roles = r.compactMapValues { $0["model"]?.string }
                }
            }
            // the egress gateway counts requests: read again every 15 s, as the web chip
            .task(id: "grants|\(session.id)") {
                while !Task.isCancelled {
                    if let g = try? await hub.client.grants(session.id) { grants = g }
                    try? await Task.sleep(for: .seconds(15))
                }
            }
        } else if on {
            // no lane yet: still learn of a grant once the hunt asks for one
            Color.clear.frame(height: 0)
                .task(id: "grants|\(session.id)") { if let g = try? await hub.client.grants(session.id) { grants = g } }
        }
    }

    private var phone: Bool { Metrics(sizeClass).compact }

    private func laneMenu(_ lane: String, _ detected: [String]) -> some View {
        let agents = Dictionary(hub.agents.compactMap { a in (a.resolved == nil ? a.model : a.resolved?.first).map { (a.name, $0) } }, uniquingKeysWith: { a, _ in a })
        let order = Lanes.order(detected: detected)
        return Menu {
            if !detected.isEmpty {
                Section("Matched in your message") { ForEach(order.prefix(detected.count), id: \.self) { laneRow($0, current: lane, agents: agents) } }
            }
            Section(detected.isEmpty ? "Lanes" : "Other lanes") { ForEach(order.dropFirst(detected.count), id: \.self) { laneRow($0, current: lane, agents: agents) } }
            if hub.me?.role != "member" {
                Section { Text("Change roles in Settings > Security > Roles") }
            }
        } label: {
            chip("Lane", Lanes.chipText(lane: lane, detected: detected))
        }
        .accessibilityLabel("Lane, \(Lanes.def(lane)?.label ?? lane)")
        .accessibilityIdentifier("lane-chip")
    }

    private func laneRow(_ v: String, current: String, agents: [String: String]) -> some View {
        let line = Lanes.routing(v, sameModel: session.chat?.sameModel == true, sessionModel: session.model, roles: roles, agents: agents)
        return Button { pick(v) } label: {
            if v == current { Label(Lanes.def(v)?.label ?? v, systemImage: "checkmark") } else { Text(Lanes.def(v)?.label ?? v) }
            Text(line)
        }
    }

    private func grantMenu(_ first: ScopeGrant, _ live: [ScopeGrant]) -> some View {
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        return Menu {
            ForEach(live) { g in
                Section(g.hosts.joined(separator: ", ")) {
                    Text("\(g.used ?? 0) of \(g.requestBudget) requests, \(g.rateRps.formatted())/s")
                    Text("Expires in " + Duration.seconds(max(0, g.expiresAt - now) / 1000).formatted(.units(allowed: [.hours, .minutes], width: .abbreviated)))
                    Button("Revoke grant", role: .destructive) { revoke(g) }
                }
            }
        } label: {
            chip("Live", first.chipText + (live.count > 1 ? " +\(live.count - 1)" : ""))
        }
        .accessibilityLabel("Live grant, \(first.hosts.first ?? ""), \(first.used ?? 0) of \(first.requestBudget) requests")
        .accessibilityIdentifier("grant-chip")
    }

    private func chip(_ prefix: String, _ text: String) -> some View {
        HStack(spacing: 4) {
            Text(prefix).foregroundStyle(Tone.fg3)
            Text(text).foregroundStyle(Tone.fg2).lineLimit(1)
            Image(systemName: "chevron.down").font(.system(size: 8, weight: .semibold)).foregroundStyle(Tone.fg3)
        }
        .font(.sans(phone ? 14 : 12))
        .padding(.horizontal, 8).frame(height: phone ? 36 : 24)
        .background(Tone.sunk, in: Capsule())
        .overlay(Capsule().strokeBorder(Tone.rule))
        .contentShape(Capsule())
    }

    private func pick(_ lane: String) {
        Task {
            var p = SessionPatch()
            p.lane = lane
            await hub.update(session.id, p)
        }
    }

    private func revoke(_ g: ScopeGrant) {
        Task {
            do {
                try await hub.client.revokeGrant(session.id, g.id)
                grants = (try? await hub.client.grants(session.id)) ?? grants
                error = nil
            } catch {
                self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
            }
        }
    }
}
