import ConclaveKit
import SwiftUI

/// The Next look's Home hero on iPad and iPhone (web features/next/home, simplified): a calm lake in the
/// palette's colours with the greeting, a live line about the devices, and each computer as a boat that
/// says how it is ("needs you", "working", "online", "away"). Owner only: HomeStart draws it only while
/// NextLook is on.
struct NextHomeHero: View {
    let hub: HubModel
    let inbox: () -> Void
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let boats = NextHomeWords.boats(hub.devices, hub.sessions)
        ZStack(alignment: .bottom) {
            lake
            VStack(spacing: 10) {
                Spacer(minLength: 18)
                KnotMark(size: 40)
                TimelineView(.everyMinute) { ctx in
                    Text(NewChat.greeting(NewChat.name(hub.me, uiName: hub.uiName), hour: Calendar.current.component(.hour, from: ctx.date)))
                        .font(.sans(26, .semibold)).foregroundStyle(Tone.fg)
                        .multilineTextAlignment(.center)
                        .accessibilityAddTraits(.isHeader)
                }
                Text(NextHomeWords.liveLine(boats, waiting: hub.approvals.count + hub.questions.count))
                    .font(.sans(13.5)).foregroundStyle(Tone.fg2).multilineTextAlignment(.center)
                    .accessibilityIdentifier("next-home-live")
                if let need = NewChat.needWords(hub.approvals.count + hub.questions.count) {
                    Button(need) { inbox() }
                        .font(.sans(13, .medium)).foregroundStyle(Tone.signal).buttonStyle(.plain)
                        .padding(.horizontal, 12).frame(minHeight: 32)
                        .background(Capsule().fill(Tone.raise.opacity(0.85)))
                        .accessibilityIdentifier("home-need")
                }
                Spacer(minLength: 8)
                // the boats on the water, at most four (the Devices page lists the rest)
                HStack(spacing: 8) {
                    ForEach(boats.prefix(4), id: \.id) { b in boat(b) }
                }
                .padding(.bottom, 14)
            }
            .padding(.horizontal, 16)
        }
        .frame(maxWidth: .infinity)
        .frame(height: 300)
        .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("next-home-hero")
    }

    /// Sky to water in the palette's accent, two soft hills and a few ripple lines; no image assets.
    private var lake: some View {
        let dark = scheme == .dark
        return ZStack(alignment: .bottom) {
            LinearGradient(colors: [Tone.signal.opacity(dark ? 0.30 : 0.16), Tone.raise], startPoint: .top, endPoint: .bottom)
            Ellipse().fill(Tone.signal.opacity(dark ? 0.22 : 0.12)).frame(width: 520, height: 180).offset(x: -170, y: -70)
            Ellipse().fill(Tone.signal.opacity(dark ? 0.16 : 0.09)).frame(width: 600, height: 200).offset(x: 200, y: -60)
            Rectangle().fill(LinearGradient(colors: [Tone.signal.opacity(dark ? 0.26 : 0.14), Tone.signal.opacity(dark ? 0.12 : 0.06)], startPoint: .top, endPoint: .bottom))
                .frame(height: 96)
            VStack(spacing: 14) {
                ForEach(0..<3, id: \.self) { i in
                    Capsule().fill(Tone.raise.opacity(0.35)).frame(width: CGFloat(60 + i * 26), height: 2)
                        .offset(x: CGFloat(i % 2 == 0 ? -90 : 110))
                }
            }
            .padding(.bottom, 22)
        }
        .accessibilityHidden(true)
    }

    private func boat(_ b: NextHomeWords.Boat) -> some View {
        let ink: Color = switch b.state {
        case .needsYou: Tone.warn
        case .working: Tone.signal
        case .online: Tone.ok
        case .away: Tone.fg4
        }
        return HStack(spacing: 6) {
            Circle().fill(ink).frame(width: 7, height: 7)
            Text(b.name).font(.sans(12.5, .medium)).foregroundStyle(Tone.fg).lineLimit(1)
            Text(b.words).font(.sans(12)).foregroundStyle(b.state == .needsYou ? Tone.warn : Tone.fg3).lineLimit(1)
        }
        .padding(.horizontal, 10).frame(minHeight: 30)
        .background(Capsule().fill(Tone.raise.opacity(0.92)))
        .overlay(Capsule().strokeBorder(Tone.rule, lineWidth: 1))
        .accessibilityElement(children: .combine)
    }
}

/// "Pick up where you left off" (web features/next/home PickUp): the three latest top-level conversations,
/// each a tile with its mode letter, title and how long ago.
struct NextPickUp: View {
    let hub: HubModel
    let open: (String) -> Void

    var body: some View {
        let recent = NextHomeWords.recent(hub.sessions)
        if !recent.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                Text("Pick up where you left off").font(.sans(13, .semibold)).foregroundStyle(Tone.fg2)
                ForEach(recent, id: \.id) { s in
                    Button { open(s.id) } label: {
                        HStack(spacing: 10) {
                            Text(String((s.title.isEmpty ? "C" : s.title).prefix(1)).uppercased())
                                .font(.sans(13, .semibold)).foregroundStyle(Tone.signal)
                                .frame(width: 30, height: 30)
                                .background(RoundedRectangle(cornerRadius: 8).fill(Tone.signal.opacity(0.14)))
                            Text(s.title.isEmpty ? "New conversation" : s.title).font(.sans(13.5)).foregroundStyle(Tone.fg).lineLimit(1)
                            Spacer(minLength: 0)
                            if s.status == .waitingApproval || s.status == .waitingInput {
                                Text("Waiting").font(.sans(11.5, .medium)).foregroundStyle(Tone.warn)
                            } else if s.status == .running {
                                Text("Running").font(.sans(11.5, .medium)).foregroundStyle(Tone.signal)
                            }
                        }
                        .padding(.horizontal, 10).frame(minHeight: 44).contentShape(Rectangle())
                    }
                    .buttonStyle(QuietPress(radius: Radius.r2))
                }
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("next-pickup")
        }
    }
}

/// The hero's words, pure so they read the same everywhere.
enum NextHomeWords {
    enum State: Equatable { case needsYou, working, online, away }

    struct Boat: Equatable {
        let id: String
        let name: String
        let state: State
        var words: String {
            switch state {
            case .needsYou: "needs you"
            case .working: "working"
            case .online: "online"
            case .away: "away"
            }
        }
    }

    /// Each computer and how it is: a conversation on it waiting on the owner beats one that runs.
    static func boats(_ devices: [Device], _ sessions: [Session]) -> [Boat] {
        let rank: [State: Int] = [.needsYou: 0, .working: 1, .online: 2, .away: 3]
        return devices.map { d in
            let on = sessions.filter { $0.device == d.id && !$0.archived }
            let state: State = on.contains { $0.status == .waitingApproval || $0.status == .waitingInput } ? .needsYou
                : on.contains { $0.status == .running } ? .working
                : d.online || d.id == "local" ? .online : .away
            return Boat(id: d.id, name: d.name.isEmpty ? d.id : d.name, state: state)
        }
        .sorted { (rank[$0.state] ?? 9) < (rank[$1.state] ?? 9) }
    }

    /// "2 devices online · MacBook needs you".
    static func liveLine(_ boats: [Boat], waiting: Int) -> String {
        let online = boats.filter { $0.state != .away }.count
        var parts = [online == 1 ? "1 device online" : "\(online) devices online"]
        if let need = boats.first(where: { $0.state == .needsYou }) { parts.append("\(need.name) needs you") } else if let run = boats.first(where: { $0.state == .working }) { parts.append("\(run.name) is working") } else if waiting == 0 { parts.append("all quiet") }
        return parts.joined(separator: " · ")
    }

    static func recent(_ sessions: [Session]) -> [Session] {
        Array(sessions.filter { !$0.archived && $0.parentId == nil }.sorted { $0.updatedAt > $1.updatedAt }.prefix(3))
    }
}
