import ConclaveKit
import SwiftUI

/// A workflow's agent step, edited (web graph/Inspector.tsx): its label, model, agent type and the string
/// parts of its prompt. Each field saves on its own with POST /api/workflows/:id/graph/edit; a value the
/// script builds in code shows read only with the reason. Any step also adds a step below it
/// (graph/insert) or is removed (graph/remove).
struct WorkflowStepSheet: View {
    let node: GraphNode
    let models: [ModelGroup]
    let agents: [AgentDef]
    let saving: String?
    let save: (String, String, Int?) async -> Void
    let addBelow: (String) async -> Void
    let remove: () async -> Void
    @State private var label = ""
    @State private var parts: [String] = []
    @State private var confirmRemove = false
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form {
                if node.kind == "agent" { agentFields }
                Section {
                    Menu {
                        ForEach(CanvasWords.stepKinds, id: \.kind) { k in Button(k.title) { Task { await addBelow(k.kind) } } }
                    } label: {
                        Label("Add a step below", systemImage: "plus")
                    }
                    .accessibilityIdentifier("step-addbelow")
                    Button("Remove step", role: .destructive) { confirmRemove = true }
                        .accessibilityIdentifier("step-remove")
                } footer: {
                    if node.kind != "agent" { Text("Only an agent step's fields edit here; this one edits in the script.") }
                }
            }
            .confirmationDialog(removeTitle, isPresented: $confirmRemove, titleVisibility: .visible) {
                Button("Remove", role: .destructive) { Task { await remove() } }
            } message: { Text("Its statement leaves the script. Undo puts it back.") }
            .navigationTitle(node.label.isEmpty ? "Step" : node.label).navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
                if let saving { ToolbarItem(placement: .status) { Text(saving).font(.sans(12)).foregroundStyle(saving.hasPrefix("Not") ? Tone.fault : Tone.fg3) } }
            }
            .onChange(of: node.label, initial: true) { label = node.optLabel ?? node.label }
            .onChange(of: node.promptParts, initial: true) { parts = node.promptParts }
        }
    }

    private var removeTitle: String { node.label.isEmpty ? "Remove this step?" : "Remove " + node.label + "?" }

    @ViewBuilder private var agentFields: some View {
                Section("Label") {
                    TextField("Step name", text: $label).submitLabel(.done).onSubmit { Task { await save("label", label, nil) } }
                }
                Section("Model") {
                    Menu {
                        ForEach(models.filter { $0.enabled && $0.configured }, id: \.provider) { g in
                            Section(g.name.isEmpty ? g.provider : g.name) {
                                ForEach(g.models) { m in Button(m.name) { Task { await save("model", m.ref, nil) } } }
                            }
                        }
                    } label: {
                        Text(node.optModel.map(ModelRefs.displayName) ?? "The workflow's default").foregroundStyle(Tone.fg)
                    }
                }
                Section("Agent") {
                    Menu {
                        ForEach(agents) { a in Button(AgentPicks.label(a.name)) { Task { await save("agentType", a.name, nil) } } }
                    } label: {
                        Text(node.optAgentType.map(AgentPicks.label) ?? "The workflow's default").foregroundStyle(Tone.fg)
                    }
                }
                Section {
                    if let locked = node.promptLocked {
                        Text(locked).font(.sans(13)).foregroundStyle(Tone.fg3)
                    } else {
                        ForEach(parts.indices, id: \.self) { i in
                            TextField("Prompt", text: Binding(get: { parts.indices.contains(i) ? parts[i] : "" }, set: { if parts.indices.contains(i) { parts[i] = $0 } }), axis: .vertical).lineLimit(3...12)
                            if parts[i] != (node.promptParts.indices.contains(i) ? node.promptParts[i] : "") {
                                Button("Save this part") { Task { await save("prompt", parts[i], parts.count > 1 ? i : nil) } }
                            }
                        }
                    }
                } header: { Text("Prompt") } footer: {
                    if parts.count > 1 { Text("The prompt is built from \(parts.count) parts; each saves on its own.") }
                }
    }
}
