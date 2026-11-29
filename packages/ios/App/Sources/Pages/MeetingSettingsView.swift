import ConclaveKit
import SwiftUI

/// Settings > Meetings (web settings/meetings.tsx): which service turns a meeting's speech into text, and
/// for the one open its sign-up link, its key (kept on the hub) with Test, and Use this one. A member's
/// meetings use their own first saved key, so the choice row is the owner's. The overlay placement is the
/// desktop app's own setting and is not here.
struct MeetingSettingsView: View {
    let hub: HubModel
    @State private var chosen: String?
    @State private var saved: [String] = []
    @State private var open: String?
    @State private var key = ""
    @State private var busy: String?
    @State private var test: SttTestResult?
    @State private var error: String?
    @State private var line: String?

    private var member: Bool { hub.me?.isMember == true }

    var body: some View {
        Page(title: "Meetings", sub: "Where what is said in a meeting becomes text") {
            if let error { ErrorBox(message: "Could not load the meeting settings. " + error) { Task { await load() } } }
            if let line { Text(line).font(.sans(12.5)).foregroundStyle(Tone.fg2) }
            if let chosen {
                let keyed: (String) -> Bool = { p in p == "local" || saved.contains(SttWords.secret(p)) }
                let shown = open ?? chosen
                CardSection(title: "Speech to text", note: "A cloud service is faster and more accurate; the desktop app streams the audio straight to it with a short-lived token, and your key stays on the hub.") {
                    // the in-use sentence is long: under its label, wrapped, not a one-line row value (cut on iPhone)
                    VStack(alignment: .leading, spacing: 3) {
                        Text("In use").font(.sans(14)).foregroundStyle(Tone.fg)
                        Text(SttWords.inUse(chosen, keyed: keyed)).font(.sans(12.5)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
                    }
                    .padding(.horizontal, 14).padding(.vertical, 10)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    ForEach(SttWords.choices) { c in choiceRow(c, chosen: chosen, shown: shown, keyed: keyed(c.id)) }
                }
                if let c = SttWords.choices.first(where: { $0.id == shown }) { detail(c, chosen: chosen, keyed: keyed(c.id)) }
            } else if error == nil {
                LoadingLine(text: "Reading the meeting settings")
            }
        }
        .task { await load() }
    }

    private func choiceRow(_ c: SttWords.Choice, chosen: String, shown: String, keyed: Bool) -> some View {
        Button { open = c.id; key = ""; test = nil } label: {
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 8) {
                    Text(c.name).font(.sans(14, .medium)).foregroundStyle(Tone.fg)
                    if c.recommended { Text("Recommended").font(.sans(12, .medium)).foregroundStyle(Tone.fg2) }
                    if c.id == chosen { Text("Chosen").font(.sans(12)).foregroundStyle(Tone.ok) }
                    if c.id != "local", keyed { Text("Key saved").font(.sans(12)).foregroundStyle(Tone.fg3) }
                }
                Text(c.line + (c.free.map { " " + $0 } ?? "")).font(.sans(12.5)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
            }
            .padding(.horizontal, 14).padding(.vertical, 10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(c.id == shown ? Tone.hover : .clear)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(c.id == shown ? .isSelected : [])
    }

    @ViewBuilder private func detail(_ c: SttWords.Choice, chosen: String, keyed: Bool) -> some View {
        CardSection(title: c.name, note: c.id == "local" ? "The model downloads in the desktop app the first time you pick Local, never before." : nil) {
            if let s = c.signup, let url = URL(string: s) {
                CardRow(label: "Get a key", detail: "Sign up, then copy the API key from the dashboard.") {
                    Link(url.host ?? s, destination: url).font(.sans(13.5)).foregroundStyle(Tone.signal)
                }
            }
            if c.id != "local" {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Key").font(.sans(14)).foregroundStyle(Tone.fg)
                    Text(keyed ? "Saved on the hub. Paste a new one to replace it." : "Not saved.").font(.sans(12)).foregroundStyle(Tone.fg3)
                    HStack(spacing: 8) {
                        SecureField(keyed ? "Paste a new key" : "API key", text: $key).font(.mono(13)).textInputAutocapitalization(.never).autocorrectionDisabled()
                            .padding(.horizontal, 10).frame(height: 34).panel(Tone.sunk, radius: Radius.r2, border: Tone.rule2).accessibilityLabel("\(c.name) API key")
                        Button(busy == "key" ? "Saving" : "Save") { Task { if await run("key", { try await hub.client.setSecret(SttWords.secret(c.id), key.trimmingCharacters(in: .whitespaces), member: member) }) { key = "" } } }
                            .buttonStyle(CVButton(look: .solid, height: 34)).disabled(key.trimmingCharacters(in: .whitespaces).isEmpty || busy != nil)
                        if keyed {
                            Button(busy == "rm" ? "Removing" : "Remove") { Task { await run("rm") { try await hub.client.setSecret(SttWords.secret(c.id), nil, member: member) } } }
                                .buttonStyle(CVButton(look: .quietFault, height: 34)).disabled(busy != nil)
                        }
                    }
                }
                .padding(.horizontal, 14).padding(.vertical, 10)
                CardRow(label: "Test", detail: "Opens a short stream with the saved key.") {
                    Button(busy == "test" ? "Testing" : "Test") { Task { await runTest(c.id) } }.buttonStyle(CVButton(look: .outline, height: 32)).disabled(!keyed || busy != nil)
                }
                if let test {
                    Text((test.ok ? "Works. " : "Failed. ") + test.message).font(.sans(13)).foregroundStyle(test.ok ? Tone.ok : Tone.fault)
                        .padding(.horizontal, 14).padding(.bottom, 10).fixedSize(horizontal: false, vertical: true)
                }
            }
            if !member, c.id != chosen {
                CardRow(label: "Use for meetings") {
                    Button(busy == "use" ? "Saving" : "Use \(c.name)") { Task { await run("use") { try await hub.client.patchConfig(ConfigPath.patch("meetings.stt", .string(c.id))) } } }
                        .buttonStyle(CVButton(look: .solid, height: 32)).disabled(busy != nil)
                }
            }
        }
    }

    private func load() async {
        do {
            let c = try await hub.client.hubConfig()
            saved = try await hub.client.secrets(member: member).map(\.name)
            let set = ConfigPath.value(c, "meetings.stt")?.string
            chosen = member || set == nil ? SttWords.fallback(saved) : set
            error = nil
        } catch {
            if error is CancellationError || (error as? URLError)?.code == .cancelled { return }
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }

    @discardableResult
    private func run(_ what: String, _ op: () async throws -> Void) async -> Bool {
        busy = what
        defer { busy = nil }
        do {
            try await op()
            line = nil
            await load()
            return true
        } catch {
            line = "Could not save. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
            return false
        }
    }

    private func runTest(_ p: String) async {
        busy = "test"
        defer { busy = nil }
        do { test = try await hub.client.sttTest(p) } catch { test = SttTestResult(ok: false, message: (error as? ConclaveAPIError)?.message ?? error.localizedDescription) }
    }
}
