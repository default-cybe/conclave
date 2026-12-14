import ConclaveKit
import SwiftUI

/// Settings > Your defaults, for a member (web settings/member-defaults.tsx): their own default model,
/// agent and computer, small and second opinion models, hidden models and memory switches. All saved on
/// their account with PATCH /api/me (core people/member-defaults.ts), never the hub's config; the hub
/// checks each model is one they can call. The owner sets these for the hub in Hub settings.
struct MemberDefaultsView: View {
    let hub: HubModel
    @State private var hidden: String?
    @State private var line: String?

    private var p: MePreferences { hub.me?.preferences ?? MePreferences() }

    var body: some View {
        Page(title: "Your defaults", sub: "Left empty, the hub's default. Only models you can use are offered.") {
            if let line { Text(line).font(.sans(12.5)).foregroundStyle(Tone.fault) }
            CardSection(title: "New sessions") {
                CardRow(label: "Default model", detail: "What a new chat or session runs on.") { modelMenu("defaultModel", p.defaultModel, empty: "Hub default") }
                CardRow(label: "Default agent", detail: "The agent a new code session starts with.") { agentMenu }
                CardRow(label: "Default computer", detail: "Where a new code session runs: one of your computers while it is online, else the hub.") { deviceMenu }
                CardRow(label: "Small model", detail: "Titles, summaries and memory notes.") { modelMenu("smallModel", p.smallModel, empty: "Hub default") }
                CardRow(label: "Second opinion model", detail: "Reviews an answer when you ask for a second opinion, and argues back in Debate.") { modelMenu("reviewer", p.reviewer, empty: "Not set") }
            }
            CardSection(title: "Hidden models", note: "Left out of your pickers, and never used for you. One model or pattern per line; * matches anything. The owner's hidden models stay hidden too.") {
                TextRow(label: "Hidden models", help: "Such as openrouter/* or mock/*haiku*.", placeholder: "openrouter/*", mono: true,
                        saved: (p.hiddenModels ?? []).joined(separator: "\n")) { text in
                    await save(["hiddenModels": .array(HiddenModels.list(text).map(JSONValue.string))])
                }
            }
            memory
        }
        .task { await hub.loadModels() }
    }

    @ViewBuilder private var memory: some View {
        let m = p.memory ?? MemberMemory()
        let memOn: Bool = m.enabled ?? true
        CardSection(title: "Memory", note: "How your memory works in your own sessions. Your notes are yours; nobody else's sessions read them.") {
            memToggle("Use memory", "Off: your sessions neither read nor save notes.", "enabled", m.enabled ?? true, enabled: true)
            memToggle("Give relevant notes", "Notes that match your message ride along with it.", "autoInject", m.autoInject ?? true, enabled: memOn)
            CardRow(label: "Notes per turn", detail: "More notes cost more tokens on every turn.") {
                Segmented(options: [3, 6, 10, 15].map { ($0, "\($0)") }, selection: Binding(get: { m.injectLimit ?? 6 }, set: { v in Task { await save(["memory": .object(["injectLimit": .number(Double(v))])]) } }))
                    .disabled(!memOn)
            }
            memToggle("Past session summaries", "Recall may bring back what earlier sessions did.", "recallEpisodes", m.recallEpisodes ?? false, enabled: memOn)
            memToggle("Save what sessions learn", "After a turn, new facts about you are saved as notes.", "autoExtract", m.autoExtract ?? true, enabled: memOn)
        }
    }

    private func memToggle(_ title: String, _ help: String, _ key: String, _ on: Bool, enabled: Bool) -> some View {
        Toggle(isOn: Binding(get: { on }, set: { v in Task { await save(["memory": .object([key: .bool(v)])]) } })) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.sans(14)).foregroundStyle(Tone.fg)
                Text(help).font(.sans(12)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
            }
        }
        .disabled(!enabled).padding(.horizontal, 14).padding(.vertical, 10)
    }

    private func modelMenu(_ field: String, _ current: String?, empty: String) -> some View {
        let groups = hub.models.filter { $0.enabled && $0.configured }
        let shown: String = current.map { ref in hub.models.flatMap(\.models).first { $0.ref == ref }?.name ?? ModelRefs.displayName(ref) } ?? empty
        return Menu {
            Button(empty) { Task { await save([field: .null]) } }
            ForEach(groups, id: \.provider) { g in
                Section(g.name.isEmpty ? g.provider : g.name) {
                    ForEach(g.models) { m in
                        Button { Task { await save([field: .string(m.ref)]) } } label: {
                            if m.ref == current { Label(m.name, systemImage: "checkmark") } else { Text(m.name) }
                        }
                    }
                }
            }
        } label: { menuLabel(shown) }
    }

    private var agentMenu: some View {
        let current = p.defaultAgent
        return Menu {
            Button("Hub default") { Task { await save(["defaultAgent": .null]) } }
            ForEach(AgentPicks.sections(hub.agents).0) { a in
                Button { Task { await save(["defaultAgent": .string(a.name)]) } } label: {
                    if a.name == current { Label(AgentPicks.label(a.name), systemImage: "checkmark") } else { Text(AgentPicks.label(a.name)) }
                }
            }
        } label: { menuLabel(current.map(AgentPicks.label) ?? "Hub default") }
    }

    private var deviceMenu: some View {
        let current = p.defaultDevice
        let mine = hub.devices.filter { $0.id != "local" }
        let shown: String = current.map { id in mine.first { $0.id == id }?.name ?? id } ?? "The hub"
        return Menu {
            Button("The hub") { Task { await save(["defaultDevice": .null]) } }
            ForEach(mine) { d in
                Button { Task { await save(["defaultDevice": .string(d.id)]) } } label: {
                    if d.id == current { Label(d.name, systemImage: "checkmark") } else { Text(d.name) }
                }
            }
        } label: { menuLabel(shown) }
    }

    private func menuLabel(_ text: String) -> some View {
        HStack(spacing: 6) {
            Text(text).font(.sans(13, .medium)).foregroundStyle(Tone.fg).lineLimit(1)
            Image(systemName: "chevron.up.chevron.down").font(.system(size: 10, weight: .semibold)).foregroundStyle(Tone.fg3)
        }
        .padding(.horizontal, 10).frame(height: 28)
        .panel(.clear, radius: Radius.r2, border: Tone.rule2)
    }

    private func save(_ patch: JSONObject) async {
        do {
            try await hub.client.updateMe(patch)
            if let me = try? await hub.client.me() { hub.setMe(me) }
            line = nil
        } catch {
            line = "Could not save. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }
}
