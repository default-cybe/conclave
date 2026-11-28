import ConclaveKit
import SwiftUI

/// The hub's agents (Android agents/AgentsScreen.kt, web features/agents): agents one starts, then
/// subagents; each row its name, description and default model. A tap opens the agent's editor
/// (AgentEditor.swift); New makes one.
struct AgentsView: View {
    let hub: HubModel
    let open: (String) -> Void
    /// The editor's agent; nil inside means a new one.
    @State private var editing: Editing?
    @State private var loaded = false

    struct Editing: Identifiable {
        let agent: AgentDef?
        var id: String { agent?.name ?? "+new" }
    }

    var body: some View {
        let (primary, sub) = AgentPicks.sections(hub.agents)
        Page(title: "Agents", sub: loaded ? "\(primary.count + sub.count) agents" : nil) {
            Button("New") { editing = Editing(agent: nil) }
                .buttonStyle(CVButton(look: .solid, height: 32))
                .accessibilityIdentifier("agent-new")
        } content: {
            if !loaded {
                LoadingLine(text: "Reading the hub's agents")
            } else if hub.agents.isEmpty {
                EmptyLine(text: "No agents. Agents are markdown files on the hub (.claude/agents style).")
            } else {
                if !primary.isEmpty { section("Agents", primary) }
                if !sub.isEmpty { section("Subagents", sub) }
            }
        }
        .refreshable { await hub.loadAgents(force: true) }
        .task {
            await hub.loadAgents(force: true)
            loaded = true
            #if DEBUG
            // CI shots: `-openAgent <name>` opens its editor, `-openAgent new` a new one
            if let n = UserDefaults.standard.string(forKey: "openAgent"), editing == nil {
                editing = Editing(agent: n == "new" ? nil : hub.agents.first { $0.name == n })
            }
            #endif
        }
        .sheet(item: $editing) { e in AgentEditor(hub: hub, agent: e.agent) { id in editing = nil; open(id) } }
    }

    private func section(_ title: String, _ list: [AgentDef]) -> some View {
        CardSection(title: title) {
            ForEach(list) { a in
                Button { editing = Editing(agent: a) } label: {
                    HStack(spacing: 12) {
                        VStack(alignment: .leading, spacing: 3) {
                            Text(AgentPicks.label(a.name)).font(.sans(14, .medium)).foregroundStyle(Tone.fg).lineLimit(1)
                            if !a.description.isEmpty { Text(a.description).font(.sans(12.5)).foregroundStyle(Tone.fg2).lineLimit(2) }
                            Text(a.model.map(ModelRefs.displayName) ?? "Hub default model").font(.sans(12)).foregroundStyle(Tone.fg3).lineLimit(1)
                        }
                        Spacer(minLength: 8)
                        Image(systemName: "chevron.right").font(.system(size: 12)).foregroundStyle(Tone.fg4)
                    }
                    .padding(.horizontal, 14).padding(.vertical, 10)
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .contentShape(Rectangle())
                }
                .buttonStyle(QuietPress(radius: 0))
                .accessibilityIdentifier("agent-\(a.name)")
            }
        }
    }
}
