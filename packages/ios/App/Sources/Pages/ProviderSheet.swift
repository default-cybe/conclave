import ConclaveKit
import SwiftUI

/// One provider of Settings > Providers (web settings/providers.tsx ProviderKeys and ProviderDetail): its
/// keys in the order calls take them (GET/PUT/PATCH /api/providers/:id/keys) with Change, Try again, Remove
/// and Add another key; the provider on or off; its base URL; and which of its models the pickers show.
/// Keys go to the hub and never come back: only the last 4 and a state are shown.
struct ProviderSheet: View {
    let hub: HubModel
    let provider: KeyProvider
    let cfg: Providers.Cfg?
    let done: () -> Void
    @State private var keys: [ProviderKey]?
    /// nil: no form; -1: add a key; n: change key n.
    @State private var editing: Int?
    @State private var key = ""
    @State private var label = ""
    @State private var baseUrl = ""
    @State private var removing: Int?
    @State private var busy = false
    @State private var line: String?
    @Environment(\.dismiss) private var dismiss

    private var id: String { provider.id }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    if let line { Text(line).font(.sans(12.5)).foregroundStyle(Tone.fault).fixedSize(horizontal: false, vertical: true) }
                    keySection
                    if cfg != nil || keys?.isEmpty == false { setup }
                }
                .padding(20)
            }
            .background(Tone.bg)
            .navigationTitle(provider.name)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .task {
                baseUrl = cfg?.baseUrl ?? ""
                await load()
            }
            .alert("Remove key \((removing ?? 0) + 1)?", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }), presenting: removing) { i in
                Button("Remove key", role: .destructive) { Task { await edit(["key": .null, "index": .number(Double(i))]) } }
                Button("Cancel", role: .cancel) {}
            } message: { _ in
                Text(keys?.count == 1 ? "Sessions on \(provider.name) models stop until you add a key again." : "The next key takes its place.")
            }
        }
    }

    @ViewBuilder private var keySection: some View {
        let list = keys ?? []
        VStack(alignment: .leading, spacing: 8) {
            Text("Keys").font(.sans(13, .medium)).foregroundStyle(Tone.fg)
            if list.count > 1 {
                Text("Used in this order. A key that is refused, rate limited or out of credit is skipped until it works again.")
                    .font(.sans(12)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
            }
            if keys == nil { LoadingLine() }
            if !list.isEmpty {
                VStack(spacing: 0) { ForEach(Array(list.enumerated()), id: \.offset) { i, k in keyRow(i, k, count: list.count) } }
                    .panel(Tone.raise, radius: Radius.r3, border: Tone.rule2)
            }
            if let editing { form(editing) } else if keys != nil {
                Button(list.isEmpty ? "Add a key" : "Add another key") { start(-1) }
                    .buttonStyle(CVButton(look: .outline, height: 34)).accessibilityIdentifier("provider-add-key")
            }
        }
    }

    private func keyRow(_ i: Int, _ k: ProviderKey, count: Int) -> some View {
        let w = AccountWords.keyWord(k, now: Int64(Date().timeIntervalSince1970 * 1000))
        return HStack(spacing: 10) {
            Text("\(i + 1)").font(.mono(12.5)).foregroundStyle(Tone.fg3).frame(width: 16, alignment: .trailing)
            VStack(alignment: .leading, spacing: 2) {
                Text(k.label ?? "Key \(i + 1)").font(.sans(14)).foregroundStyle(Tone.fg).lineLimit(1)
                Text("…" + k.last4).font(.mono(12)).foregroundStyle(Tone.fg3)
            }
            Spacer(minLength: 6)
            Text(w.0).font(.sans(12.5)).foregroundStyle(keyTone(w.1)).lineLimit(1)
            Menu {
                if i > 0 { Button("Move up", systemImage: "chevron.up") { Task { await order(i, i - 1, count) } } }
                if i < count - 1 { Button("Move down", systemImage: "chevron.down") { Task { await order(i, i + 1, count) } } }
                if k.status != "working" { Button("Try again", systemImage: "arrow.clockwise") { Task { await edit(["index": .number(Double(i)), "retry": .bool(true)]) } } }
                Button("Change", systemImage: "pencil") { start(i) }
                Button("Remove", systemImage: "trash", role: .destructive) { removing = i }
            } label: { Image(systemName: "ellipsis").frame(width: 32, height: 32) }
                // locked while a key's form is open: a move or removal would point its index at another key
                .accessibilityLabel("Key \(i + 1) actions").disabled(busy || editing != nil)
        }
        .padding(.horizontal, 12).padding(.vertical, 8)
    }

    private func form(_ i: Int) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            if i >= 0 { Text("Change key \(i + 1)").font(.sans(12.5)).foregroundStyle(Tone.fg2) }
            TextField(i >= 0 ? (keys.flatMap { $0.indices.contains(i) ? $0[i].label : nil } ?? "Label, optional") : "Label, optional", text: $label)
                .font(.sans(14)).padding(.horizontal, 12).frame(height: 40).panel(Tone.sunk, radius: Radius.r2, border: Tone.rule2)
                .accessibilityLabel("\(provider.name) key label")
            SecureField(i >= 0 ? "New API key" : Providers.placeholder(id), text: $key)
                .font(.mono(13)).textInputAutocapitalization(.never).autocorrectionDisabled()
                .padding(.horizontal, 12).frame(height: 40).panel(Tone.sunk, radius: Radius.r2, border: Tone.rule2)
                .accessibilityLabel("\(provider.name) API key")
            HStack(spacing: 8) {
                Button(busy ? "Saving" : "Save") {
                    // a change keeps the key's place and, with no new label, its label
                    var u: JSONObject = ["key": .string(key.trimmingCharacters(in: .whitespacesAndNewlines))]
                    if i >= 0 { u["index"] = .number(Double(i)) } else { u["add"] = .bool(true) }
                    let l = label.trimmingCharacters(in: .whitespaces)
                    if !l.isEmpty { u["label"] = .string(String(l.prefix(40))) }
                    Task { if await edit(u) { editing = nil } }
                }
                .buttonStyle(CVButton(look: .solid, height: 34)).disabled(busy || key.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                Button("Cancel") { editing = nil }.buttonStyle(CVButton(look: .quiet, height: 34))
            }
        }
    }

    /// On or off, base URL, models in pickers (web ProviderDetail and the row menu's Turn off).
    @ViewBuilder private var setup: some View {
        let on = cfg?.enabled ?? true
        let chosen = cfg?.models ?? []
        let refs = hub.models.first { $0.provider == id }?.models.map(\.fullRef) ?? []
        let ids = Providers.pickerIds(refs, chosen: chosen, provider: id)
        Toggle(isOn: Binding(get: { on }, set: { v in Task { await patch(["enabled": .bool(v)]) } })) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Use \(provider.name)").font(.sans(14)).foregroundStyle(Tone.fg)
                Text("Off: its models leave the pickers. Its keys stay saved.").font(.sans(12)).foregroundStyle(Tone.fg3)
            }
        }
        .tint(Tone.signal).disabled(busy)
        VStack(alignment: .leading, spacing: 6) {
            Text("Base URL").font(.sans(13, .medium)).foregroundStyle(Tone.fg)
            HStack(spacing: 8) {
                TextField(Providers.hosts[id].map { "https://\($0)" } ?? "https://", text: $baseUrl)
                    .font(.mono(13)).textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
                    .padding(.horizontal, 12).frame(height: 40).panel(Tone.sunk, radius: Radius.r2, border: Tone.rule2)
                    .accessibilityLabel("Base URL")
                Button("Save") {
                    let v = baseUrl.trimmingCharacters(in: .whitespaces)
                    Task { await patch(["baseUrl": v.isEmpty ? .null : .string(v)]) }
                }
                .buttonStyle(CVButton(look: .outline, height: 34)).disabled(busy || (cfg?.baseUrl ?? "") == baseUrl.trimmingCharacters(in: .whitespaces))
            }
            Text("Leave empty for the provider's own address. Set it for a proxy or a compatible server.").font(.sans(12)).foregroundStyle(Tone.fg3)
        }
        if !ids.isEmpty {
            VStack(alignment: .leading, spacing: 6) {
                Text("Models in pickers, \(chosen.isEmpty ? "all \(ids.count)" : "\(chosen.count) of \(ids.count)")").font(.sans(13, .medium)).foregroundStyle(Tone.fg)
                VStack(spacing: 0) {
                    ForEach(ids, id: \.self) { m in
                        let isOn = chosen.isEmpty || chosen.contains(m)
                        Toggle(isOn: Binding(get: { isOn }, set: { v in
                            Task { await patch(["models": .array(Providers.toggleModel(m, on: v, ids: ids, chosen: chosen).map(JSONValue.string))]) }
                        })) {
                            Text(m).font(.mono(12.5)).foregroundStyle(Tone.fg).lineLimit(1)
                        }
                        .tint(Tone.signal).padding(.horizontal, 12).padding(.vertical, 6).disabled(busy)
                    }
                }
                .panel(Tone.raise, radius: Radius.r3, border: Tone.rule2)
            }
        }
    }

    private func start(_ i: Int) {
        key = ""
        label = ""
        editing = i
    }

    private func load() async {
        do { keys = try await hub.client.providerKeys(id) } catch {
            if error is CancellationError { return }
            keys = []
        }
    }

    private func order(_ from: Int, _ to: Int, _ count: Int) async {
        await edit(["order": .array(ListMove.move(Array(0..<count), from, to).map { .number(Double($0)) })])
    }

    @discardableResult private func edit(_ u: JSONObject) async -> Bool {
        busy = true
        defer { busy = false }
        do {
            keys = try await hub.client.editProviderKeys(id, u)
            line = nil
            await hub.loadModels(force: true)
            done()
            return true
        } catch {
            line = "Could not save. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
            return false
        }
    }

    private func patch(_ p: JSONObject) async {
        busy = true
        defer { busy = false }
        do {
            try await hub.client.patchConfig(.object(["providers": .object([id: .object(p)])]))
            line = nil
            await hub.loadModels(force: true)
            done()
        } catch {
            line = "Could not save. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }

    private func keyTone(_ t: Providers.Tone) -> Color {
        switch t {
        case .ok: Tone.ok
        case .live: Tone.signal
        case .dim: Tone.fg3
        case .warn: Tone.warn
        case .fault: Tone.fault
        }
    }
}
