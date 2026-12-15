import ConclaveKit
import SwiftUI

/// Settings > Usage fallback (web settings/usage-fallback.tsx): when a model is at its limit on every
/// account, the next model here takes over on its own account order. Every change saves at once; the
/// owner's list is the hub's (models.limitFallback), a member's is their own (PATCH /api/me usageFallback).
/// `refusal` is a member's own Refusal fallback (web settings/refusal.tsx for a member): models only, no
/// accounts, saved as PATCH /api/me refusalFallback; the owner's list with accounts is in Hub settings.
struct LimitFallbackView: View {
    let hub: HubModel
    var refusal = false
    @State private var own: JSONObject?
    @State private var error: String?
    @State private var line: String?

    private var configKey: String { refusal ? "refusalFallback" : "limitFallback" }

    var body: some View {
        // refusal entries are { model, account? } or a bare ref (core session/refusal-entries.ts)
        let models: [String] = refusal ? (own?["entries"]?.array ?? []).compactMap { $0.string ?? $0["model"]?.string } : own?["models"]?.arrayStrings ?? []
        Page(title: refusal ? "Refusal fallback" : "Usage fallback", sub: refusal ? "Which model to try when one refuses" : "Which model takes over when one is at its limit on every account") {
            if let error { ErrorBox(message: error) { Task { await load() } } }
            if let line { Text(line).font(.sans(12.5)).foregroundStyle(Tone.fault) }
            if own != nil {
                if refusal {
                    CardSection(title: "When a model refuses") {
                        switchRow("Try the next model on its own", "Off: a refused reply shows Try the next model instead.", "enabled")
                        switchRow("Stay on the model that answered", "Off: the next message goes to the chat's own model again.", "stay")
                    }
                } else {
                    CardSection(title: "When a model is at its limit") {
                        switchRow("Use this list", "When a model is at its limit on every account, the next model here takes over, on its own account order.", "enabled")
                    }
                }
                CardSection(title: models.isEmpty ? "Order" : "Order, \(models.count)",
                            note: models.isEmpty ? (refusal ? "No models yet. Add the ones to try when a model refuses, in order." : "No models yet. Off or empty: a limit uses the Refusal fallback list.") : refusal ? "First tried first." : nil) {
                    ForEach(Array(models.enumerated()), id: \.offset) { i, m in step(i, m, models) }
                    HStack {
                        ConfigModelMenu(hub: hub, current: nil, empty: "Add a model", label: "Add a model") { m in if let m { set(models + [m]) } }
                        Spacer()
                    }
                    .padding(.horizontal, 14).padding(.vertical, 10)
                }
            } else if error == nil {
                LoadingLine()
            }
        }
        .task {
            await hub.loadModels()
            await load()
        }
    }

    private func step(_ i: Int, _ m: String, _ models: [String]) -> some View {
        HStack(spacing: 8) {
            Text("\(i + 1)").font(.mono(12.5)).foregroundStyle(Tone.fg3).frame(width: 16, alignment: .trailing)
            ConfigModelMenu(hub: hub, current: m, empty: "Pick a model", label: "Step \(i + 1) model") { ref in
                if let ref { var l = models; l[i] = ref; set(l) }
            }
            Spacer(minLength: 4)
            Button { set(ListMove.move(models, i, i - 1)) } label: { Image(systemName: "chevron.up").frame(width: 32, height: 32) }
                .buttonStyle(QuietPress()).disabled(i == 0).opacity(i == 0 ? 0.3 : 1).accessibilityLabel("Move up")
            Button { set(ListMove.move(models, i, i + 1)) } label: { Image(systemName: "chevron.down").frame(width: 32, height: 32) }
                .buttonStyle(QuietPress()).disabled(i == models.count - 1).opacity(i == models.count - 1 ? 0.3 : 1).accessibilityLabel("Move down")
            Button { var l = models; l.remove(at: i); set(l) } label: { Image(systemName: "xmark").frame(width: 32, height: 32) }
                .buttonStyle(QuietPress()).accessibilityLabel("Remove")
        }
        .padding(.horizontal, 14).padding(.vertical, 8)
    }

    private func switchRow(_ label: String, _ help: String, _ key: String) -> some View {
        CardRow(label: label, detail: help) {
            Toggle(label, isOn: Binding(get: { own?[key]?.bool == true }, set: { v in write([key: .bool(v)]) }))
                .labelsHidden().tint(Tone.signal)
        }
    }

    private func set(_ models: [String]) {
        write(refusal ? ["entries": .array(models.map { .object(["model": .string($0)]) })] : ["models": .array(models.map(JSONValue.string))])
    }

    /// The whole list with the change, on screen at once; a refusal reads the saved one back.
    private func write(_ patch: JSONObject) {
        let next = (own ?? [:]).merging(patch) { $1 }
        own = next
        Task {
            do {
                if hub.me?.isMember == true {
                    try await hub.client.updateMe([refusal ? "refusalFallback" : "usageFallback": .object(next)])
                } else {
                    try await hub.client.patchConfig(.object(["models": .object([configKey: .object(next)])]))
                }
                line = nil
            } catch {
                line = "Could not save. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
                await load()
            }
        }
    }

    private func load() async {
        do {
            let c = try await hub.client.hubConfig()
            own = c["models"]?[configKey]?.object ?? [:]
            error = nil
        } catch {
            if error is CancellationError { return }
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }
}

/// A model picker over the hub's configured models, with an empty choice first (Settings rows).
struct ConfigModelMenu: View {
    let hub: HubModel
    let current: String?
    let empty: String
    let label: String
    let pick: (String?) -> Void

    var body: some View {
        Menu {
            Button(empty) { pick(nil) }
            ForEach(hub.models.filter { $0.enabled && $0.configured }, id: \.provider) { g in
                Section(g.name.isEmpty ? g.provider : g.name) {
                    ForEach(g.models) { m in
                        Button { pick(m.ref) } label: { if m.ref == current { Label(m.name, systemImage: "checkmark") } else { Text(m.name) } }
                    }
                }
            }
        } label: {
            HStack(spacing: 6) {
                Text(current.map { ref in hub.models.flatMap(\.models).first { $0.ref == ref }?.name ?? ModelRefs.displayName(ref) } ?? empty)
                    .font(.sans(13, .medium)).foregroundStyle(current == nil ? Tone.fg3 : Tone.fg).lineLimit(1)
                Image(systemName: "chevron.up.chevron.down").font(.system(size: 10, weight: .semibold)).foregroundStyle(Tone.fg3)
            }
            .padding(.horizontal, 10).frame(height: 28)
            .panel(.clear, radius: Radius.r2, border: Tone.rule2)
        }
        .accessibilityLabel(label)
    }
}
