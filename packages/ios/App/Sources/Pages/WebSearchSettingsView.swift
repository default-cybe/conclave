import ConclaveKit
import SwiftUI

/// Settings > Web search (web settings/websearch.tsx): which engine WebSearch uses, and for the one
/// picked its sign-up steps, its keys in the order WebSearch tries them (label and last 4 only, with
/// their state; Test, up, down, Remove; Add a key), or the SearXNG address. A member sees only their
/// own keys and their own proxy; the engine choice and the SearXNG address are the owner's.
struct WebSearchSettingsView: View {
    let hub: HubModel
    @State private var s: WebSearchSettings?
    @State private var picked: String?
    @State private var error: String?
    @State private var line: String?
    @State private var busy: String?
    @State private var newKey = ""
    @State private var newLabel = ""

    private var member: Bool { hub.me?.isMember == true }

    var body: some View {
        Page(title: "Web search", sub: "The engines WebSearch can use, and their keys") {
            if let error { ErrorBox(message: error) { Task { await load() } } }
            if let line { Text(line).font(.sans(12.5)).foregroundStyle(Tone.fg2) }
            if let s { content(s) } else if error == nil { LoadingLine(text: "Reading the web search settings") }
            if member { MemberProxySection(hub: hub) }
        }
        .task { await load() }
    }

    @ViewBuilder private func content(_ s: WebSearchSettings) -> some View {
        let shown: String = picked ?? (s.chosen == "auto" ? s.active : s.chosen)
        CardSection(title: "Engine", note: WebSearchWords.activeLine(s)) {
            if !member {
                CardRow(label: "WebSearch uses") {
                    Menu {
                        Button("The first with a key") { Task { await call("engine") { try await hub.client.setWebSearchSettings(["provider": .string("auto")]) } } }
                        ForEach(s.providers) { p in
                            Button(p.name) { Task { await call("engine") { try await hub.client.setWebSearchSettings(["provider": .string(p.id)]) } } }
                        }
                    } label: { MenuLabel(text: s.chosen == "auto" ? "The first with a key" : (s.providers.first { $0.id == s.chosen }?.name ?? s.chosen)) }
                }
            }
            if member, let allowed = s.hubAllowed {
                CardRow("The hub's search", allowed ? "Used when you have no key of your own." : "Not shared with you. Add your own key.")
            }
            CardRow(label: "Show the setup of") {
                Menu {
                    ForEach(s.providers) { p in Button(p.name + (p.keySet ? ", set" : "")) { picked = p.id } }
                } label: { MenuLabel(text: s.providers.first { $0.id == shown }?.name ?? shown) }
            }
        }
        if let p = s.providers.first(where: { $0.id == shown }) { provider(p, s) }
    }

    @ViewBuilder private func provider(_ p: WebSearchSettings.Provider, _ s: WebSearchSettings) -> some View {
        CardSection(title: p.name, note: p.free) {
            if !p.steps.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    ForEach(Array(p.steps.enumerated()), id: \.offset) { i, st in
                        if let u = st.url, let url = URL(string: u) {
                            Link("\(i + 1). \(st.text)", destination: url).font(.sans(13)).foregroundStyle(Tone.signal)
                        } else {
                            Text("\(i + 1). \(st.text)").font(.sans(13)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
                        }
                    }
                }
                // the card centres a narrower child: full width keeps the steps at the left edge
                .padding(.horizontal, 14).padding(.vertical, 10)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            if p.needs == "url", !member {
                TextRow(label: "SearXNG address", help: s.urlFrom == "env" ? "From the hub environment." : "Your SearXNG server, with JSON output turned on.", placeholder: "https://searx.example.org", mono: true, saved: s.url ?? "") { v in
                    await call("url") { try await hub.client.setWebSearchSettings(["url": v.isEmpty ? .null : .string(v)]) }
                }
            }
            if p.needs == "key" {
                ForEach(Array(p.keys.enumerated()), id: \.offset) { i, k in keyRow(p, k, i) }
                if p.keyFrom == "env" { CardRow("Key", "Set in the hub environment.") }
                VStack(alignment: .leading, spacing: 8) {
                    Text(p.keys.isEmpty ? "Add a key" : "Add another key").font(.sans(14)).foregroundStyle(Tone.fg)
                    HStack(spacing: 8) {
                        SecureField("Key", text: $newKey).font(.mono(13)).textInputAutocapitalization(.never).autocorrectionDisabled()
                            .padding(.horizontal, 10).frame(height: 34).panel(Tone.sunk, radius: Radius.r2, border: Tone.rule2).accessibilityLabel("\(p.name) key")
                        TextField("Label", text: $newLabel).font(.sans(13)).frame(maxWidth: 120)
                            .padding(.horizontal, 10).frame(height: 34).panel(Tone.sunk, radius: Radius.r2, border: Tone.rule2)
                        Button(busy == "add" ? "Saving" : "Add") {
                            Task {
                                var body: JSONObject = ["provider": .string(p.id), "key": .string(newKey.trimmingCharacters(in: .whitespaces)), "add": .bool(true)]
                                if !newLabel.isEmpty { body["label"] = .string(newLabel) }
                                if await call("add", { try await hub.client.setWebSearchKey(body) }) { newKey = ""; newLabel = "" }
                            }
                        }
                        .buttonStyle(CVButton(look: .solid, height: 34)).disabled(newKey.trimmingCharacters(in: .whitespaces).isEmpty || busy != nil)
                    }
                    Text("Keys stay on the hub; only the label and the last 4 characters come back.").font(.sans(12)).foregroundStyle(Tone.fg3)
                }
                .padding(.horizontal, 14).padding(.vertical, 10)
            }
        }
    }

    private func keyRow(_ p: WebSearchSettings.Provider, _ k: WebSearchSettings.Key, _ i: Int) -> some View {
        let bad: Bool = k.status != "working"
        return HStack(spacing: 6) {
            // the key on one line, its state under it: one wrapped line split "…a1b2" off on iPhone
            let parts: [String] = WebSearchWords.keyLine(k, i).components(separatedBy: ": ")
            let state: String = parts.dropFirst().joined(separator: ": ")
            VStack(alignment: .leading, spacing: 1) {
                Text(parts.first ?? "").font(.sans(13)).foregroundStyle(Tone.fg).lineLimit(1).truncationMode(.middle)
                Text(state.prefix(1).uppercased() + state.dropFirst()).font(.sans(12)).foregroundStyle(bad ? Tone.warn : Tone.fg3)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Button(busy == "test\(i)" ? "Testing" : "Test") { Task { await test(p.id, i) } }.buttonStyle(CVButton(look: .outline, height: 28)).disabled(busy != nil)
            Button { Task { await call("move") { try await hub.client.patchWebSearchKeys(["provider": .string(p.id), "order": .array(WebSearchWords.moved(count: p.keys.count, i, by: -1).map { .number(Double($0)) })]) } } } label: {
                Image(systemName: "chevron.up").frame(width: 28, height: 28)
            }
            .buttonStyle(QuietPress()).disabled(i == 0).accessibilityLabel("Move up")
            Button { Task { await call("rm") { try await hub.client.setWebSearchKey(["provider": .string(p.id), "key": .null, "index": .number(Double(i))]) } } } label: {
                Image(systemName: "xmark").frame(width: 28, height: 28)
            }
            .buttonStyle(QuietPress()).accessibilityLabel("Remove key \(i + 1)")
        }
        .padding(.horizontal, 14).padding(.vertical, 8)
    }

    private func load() async {
        do {
            s = try await hub.client.webSearchSettings()
            error = nil
        } catch {
            if error is CancellationError || (error as? URLError)?.code == .cancelled { return }
            self.error = "Could not load the web search settings. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }

    @discardableResult
    private func call(_ what: String, _ op: () async throws -> WebSearchSettings) async -> Bool {
        busy = what
        defer { busy = nil }
        do {
            s = try await op()
            line = nil
            return true
        } catch {
            line = "Could not save. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
            return false
        }
    }

    private func test(_ provider: String, _ i: Int) async {
        busy = "test\(i)"
        defer { busy = nil }
        do {
            let r = try await hub.client.testWebSearch(provider, index: i)
            line = (r.ok ? "Works. " : "Failed. ") + r.message
            await load()
        } catch {
            line = "The test did not run. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }
}

/// A menu's closed look: the value and the up-down chevron, as the model menus.
private struct MenuLabel: View {
    let text: String
    var body: some View {
        HStack(spacing: 6) {
            Text(text).font(.sans(13, .medium)).foregroundStyle(Tone.fg).lineLimit(1)
            Image(systemName: "chevron.up.chevron.down").font(.system(size: 10, weight: .semibold)).foregroundStyle(Tone.fg3)
        }
        .padding(.horizontal, 10).frame(height: 30)
        .panel(.clear, radius: Radius.r2, border: Tone.rule2)
    }
}
