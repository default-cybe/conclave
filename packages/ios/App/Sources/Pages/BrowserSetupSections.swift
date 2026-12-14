import ConclaveKit
import SwiftUI

/// Settings > Browser, owner parts (web settings/browserParts.tsx): the engines with Install on the hub,
/// the system libraries they miss, and the hub's proxy. Shown on the Sites and logins page.
struct BrowserEnginesSection: View {
    let hub: HubModel
    let s: BrowserStatus
    let onStatus: (BrowserStatus) -> Void
    @State private var installing: BrowserEngine?
    @State private var libsOpen = false

    var body: some View {
        CardSection(title: "Engines", note: BrowserSetupWords.enginesHelp + " " + BrowserSetupWords.newProfile(s.newProfileEngine)) {
            ForEach(s.engines ?? []) { e in engineRow(e) }
            if let head = BrowserSetupWords.libs(s.libs) { libsNote(head) }
        }
        .sheet(item: $installing) { e in
            InstallSheet(
                title: "Install \(e.label) on the hub", intro: BrowserSetupWords.confirm(e.setup),
                steps: Array(zip(e.setup.steps.map(\.say), e.setup.lines)),
                note: "The downloads are a few hundred MB, so this can take some minutes.",
                run: { try await hub.client.browserSetup(e.engine, lines: e.setup.lines) },
                words: { BrowserSetupWords.result($0, label: e.label) },
                reload: { try? await hub.client.browserStatus() }, done: onStatus
            )
        }
        .sheet(isPresented: $libsOpen) {
            if let l = s.libs, let setup = l.setup {
                InstallSheet(
                    title: "Install system libraries", intro: BrowserSetupWords.libsConfirm(l),
                    steps: setup.lines.map { (setup.say, $0) },
                    note: "apt-get downloads about 150 MB, so this can take a few minutes.",
                    run: { try await hub.client.browserLibs(lines: setup.lines) },
                    words: { r in BrowserSetupWords.libsResult(r) },
                    reload: { try? await hub.client.browserStatus() }, done: onStatus
                )
            }
        }
    }

    private func engineRow(_ e: BrowserEngine) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            HStack(alignment: .firstTextBaseline) {
                Text(e.label).font(.sans(14, .medium)).foregroundStyle(Tone.fg)
                Spacer(minLength: 8)
                Text(BrowserSetupWords.status(e)).font(.sans(12.5)).foregroundStyle(e.installed ? Tone.ok : Tone.fg3).multilineTextAlignment(.trailing)
            }
            Text(BrowserSetupWords.help(e)).font(.sans(12)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
            if e.setup.canRun {
                Button("Install on the hub") { installing = e }.buttonStyle(CVButton(look: .outline, height: 30))
            } else if !e.installed, let why = e.setup.why {
                Text(why).font(.sans(12)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func libsNote(_ head: String) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(head).font(.sans(13)).foregroundStyle(Tone.warn).fixedSize(horizontal: false, vertical: true)
            if s.libs?.setup != nil {
                Button("Install system libraries") { libsOpen = true }.buttonStyle(CVButton(look: .outline, height: 30))
            }
            ForEach(Array(BrowserSetupWords.libsChoices(s.libs).enumerated()), id: \.offset) { _, c in
                Text("\(c.title). \(c.text)").font(.sans(12.5)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
                SnippetBox(text: c.command)
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// The confirm with every step exactly as it will run, then the answer and the last lines of output.
private struct InstallSheet: View {
    let title: String
    let intro: String
    let steps: [(String, String)]
    let note: String
    let run: () async throws -> BrowserSetupResult
    let words: (BrowserSetupResult) -> String
    let reload: () async -> BrowserStatus?
    let done: (BrowserStatus) -> Void
    @State private var running = false
    @State private var result: BrowserSetupResult?
    @State private var error: String?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    if let r = result {
                        Text(words(r)).font(.sans(14)).foregroundStyle(r.ok ? Tone.ok : Tone.fault).fixedSize(horizontal: false, vertical: true)
                        if !r.tail.isEmpty { SnippetBox(text: r.tail) }
                    } else {
                        Text(intro).font(.sans(13)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
                        if let error { Text(error).font(.sans(13)).foregroundStyle(Tone.fault) }
                        ForEach(Array(steps.enumerated()), id: \.offset) { i, st in
                            Text("\(i + 1). \(st.0)").font(.sans(13)).foregroundStyle(Tone.fg2)
                            SnippetBox(text: st.1)
                        }
                        if running { Text("Installing on the hub. " + note).font(.sans(13)).foregroundStyle(Tone.signal) }
                    }
                }
                .padding(16)
            }
            .navigationTitle(title).navigationBarTitleDisplayMode(.inline)
            .interactiveDismissDisabled(running)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(result == nil ? "Cancel" : "Close") { dismiss() }.disabled(running)
                }
                if result == nil {
                    ToolbarItem(placement: .confirmationAction) {
                        Button(running ? "Installing" : "Install") { Task { await go() } }.disabled(running)
                    }
                }
            }
        }
    }

    private func go() async {
        running = true
        error = nil
        do {
            result = try await run()
            if let next = await reload() { done(next) }
        } catch {
            // shortcut: a refused plan (409) shows the hub's words; reopen the sheet for its fresh steps
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
        running = false
    }
}

/// A profile's engine (web ProfileEngine): CloakBrowser only once installed; a profile that has run asks first.
struct ProfileEngineMenu: View {
    let hub: HubModel
    let profile: BrowserProfile
    let s: BrowserStatus
    let onStatus: (BrowserStatus) -> Void
    let failed: (String) -> Void
    @State private var asking: String?

    var body: some View {
        let cloak = s.engines?.first { $0.engine == "cloak" }?.installed == true
        Menu {
            Button("CloakBrowser" + (cloak ? "" : " (not installed)")) { pick("cloak") }.disabled(!cloak)
            Button("Chromium") { pick("chromium") }
        } label: {
            Text("Engine: " + BrowserSetupWords.engineName(profile.engine)).font(.sans(12.5, .medium)).foregroundStyle(Tone.fg2)
                .padding(.horizontal, 10).frame(height: 30).panel(Tone.raise, radius: Radius.r2, border: Tone.rule2)
        }
        .accessibilityLabel("Engine of \(profile.name)")
        .confirmationDialog("Move \(profile.name) to \(BrowserSetupWords.engineName(asking ?? ""))?", isPresented: Binding(get: { asking != nil }, set: { if !$0 { asking = nil } }), titleVisibility: .visible) {
            Button("Move") { if let e = asking { Task { await set(e) } } }
        } message: { Text(BrowserSetupWords.moveEngine) }
    }

    private func pick(_ e: String) {
        guard e != profile.engine else { return }
        if profile.folder { asking = e } else { Task { await set(e) } }
    }

    private func set(_ e: String) async {
        do { onStatus(try await hub.client.setBrowserEngine(profile.name, engine: e)) } catch {
            failed("Could not change the engine. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription))
        }
        asking = nil
    }
}

/// The hub's proxy (web ProxyGroup): None saves at once; a provider saves with its fields; Test once saved.
struct BrowserProxySection: View {
    let hub: HubModel
    let px: BrowserProxySettings
    let onStatus: (BrowserStatus) -> Void
    @State private var provider = "none"
    @State private var login = ""
    @State private var password = ""
    @State private var country = ""
    @State private var host = ""
    @State private var port = ""
    @State private var url = ""
    @State private var customPw = ""
    @State private var testCountry = ""
    @State private var busy = false
    @State private var line: (text: String, ok: Bool)?

    var body: some View {
        CardSection(title: "Proxy", note: BrowserSetupWords.proxyHelp) {
            CardRow(label: "Provider", detail: BrowserSetupWords.provider(px), below: true) {
                Segmented(options: [("none", "None"), ("dataimpulse", "DataImpulse"), ("custom", "Custom")], selection: Binding(get: { provider }, set: { v in choose(v) }), id: "proxy")
            }
            if provider == "dataimpulse" {
                field("Login", px.dataimpulse.login ? "Saved" : "Login", $login, secure: false)
                field("Password", px.dataimpulse.password ? "Saved" : "Password", $password, secure: true)
                field("Default country", "JP, or Japan", $country, secure: false)
                field("Address", "gw.dataimpulse.com", $host, secure: false)
                field("Port", "823", $port, secure: false)
            }
            if provider == "custom" {
                field("Address", "socks5://user@203.0.113.5:1080", $url, secure: false)
                field("Password", px.custom.password ? "Saved" : "Password", $customPw, secure: true)
            }
            if provider != "none" {
                CardRow(label: "Save", detail: saved ? "Saved settings stay until you change them." : "Nothing is used until you save.") {
                    Button(busy ? "Saving" : "Save") { Task { await save(provider) } }.buttonStyle(CVButton(look: .outline, height: 30)).disabled(busy)
                }
            }
            if saved { testRow }
            if let line { Text(line.text).font(.sans(12.5)).foregroundStyle(line.ok ? Tone.ok : Tone.fault).padding(14).fixedSize(horizontal: false, vertical: true) }
        }
        .onAppear { fill() }
        .onChange(of: px) { fill() }
    }

    private var saved: Bool { px.provider != "none" && px.provider == provider }

    private var testRow: some View {
        CardRow(label: "Test", detail: "Goes out through the proxy once and shows the address and country a site would see. Opens no browser.", below: true) {
            HStack(spacing: 8) {
                TextField(provider == "dataimpulse" ? "Country, or empty" : "No country choice", text: $testCountry)
                    .font(.sans(13)).textInputAutocapitalization(.characters).autocorrectionDisabled().disabled(provider != "dataimpulse")
                    .padding(.horizontal, 10).frame(width: 150, height: 30).panel(Tone.sunk, radius: Radius.r2, border: Tone.rule2)
                Button(busy ? "Testing" : "Test") { Task { await test() } }.buttonStyle(CVButton(look: .outline, height: 30)).disabled(busy)
            }
        }
    }

    private func field(_ label: String, _ hint: String, _ text: Binding<String>, secure: Bool) -> some View {
        CardRow(label: label) {
            Group {
                if secure { SecureField(hint, text: text) } else { TextField(hint, text: text).textInputAutocapitalization(.never).autocorrectionDisabled() }
            }
            .font(.mono(13)).multilineTextAlignment(.trailing).frame(maxWidth: 260)
            .accessibilityLabel("Proxy \(label.lowercased())")
        }
    }

    private func fill() {
        provider = px.provider
        country = px.dataimpulse.country ?? ""
        host = px.dataimpulse.host
        port = String(px.dataimpulse.port)
        url = px.custom.url ?? ""
    }

    private func choose(_ p: String) {
        provider = p
        line = nil
        if p == "none", px.provider != "none" { Task { @MainActor in await save("none") } }
    }

    private func save(_ next: String) async {
        busy = true
        defer { busy = false }
        var body: JSONObject = ["provider": .string(next)]
        if next == "dataimpulse" {
            var d: JSONObject = ["host": host.isEmpty ? .null : .string(host), "country": country.isEmpty ? .null : .string(country)]
            if let n = Int(port), n > 0 { d["port"] = .number(Double(n)) } else { d["port"] = .null }
            if !login.isEmpty { d["login"] = .string(login) }
            if !password.isEmpty { d["password"] = .string(password) }
            body["dataimpulse"] = .object(d)
        }
        if next == "custom" {
            var c: JSONObject = ["url": url.isEmpty ? .null : .string(url)]
            if !customPw.isEmpty { c["password"] = .string(customPw) }
            body["custom"] = .object(c)
        }
        do {
            onStatus(try await hub.client.setBrowserProxy(body))
            (login, password, customPw) = ("", "", "")
            line = (next == "none" ? "The proxy is off. Chats cannot use one until you pick a provider." : "Saved.", true)
        } catch {
            line = ((error as? ConclaveAPIError)?.message ?? error.localizedDescription, false)
        }
    }

    private func test() async {
        busy = true
        defer { busy = false }
        do {
            let r = try await hub.client.testBrowserProxy(country: testCountry.trimmingCharacters(in: .whitespaces))
            line = (BrowserSetupWords.test(r), r.ok)
        } catch {
            line = ((error as? ConclaveAPIError)?.message ?? error.localizedDescription, false)
        }
    }
}

/// A member's own proxy for blocked WebFetch and WebSearch requests (web websearch.tsx MemberProxyGroup).
struct MemberProxySection: View {
    let hub: HubModel
    @State private var p: MemberProxy?
    @State private var kind = "none"
    @State private var url = ""
    @State private var country = ""
    @State private var login = ""
    @State private var password = ""
    @State private var busy = false
    @State private var line: String?

    var body: some View {
        // a VStack, not a Group: .task on an empty Group never runs
        VStack(alignment: .leading, spacing: 0) {
            if let p {
                CardSection(title: "Proxy", note: BrowserSetupWords.memberProxyHelp) {
                    CardRow(label: "Proxy", detail: BrowserSetupWords.memberProxy(p), below: true) {
                        Segmented(options: [("none", "None"), ("dataimpulse", "DataImpulse"), ("custom", "Custom")], selection: $kind, id: "memberproxy")
                    }
                    if kind == "custom" { input("Address", "http://user@proxy.example.com:8080", $url, secure: false) }
                    if kind == "dataimpulse" {
                        input("Login", p.loginSet ? "Saved" : "Not saved", $login, secure: true)
                        input("Country", "US", $country, secure: false)
                    }
                    if kind != "none" { input("Password", p.passwordSet ? "Saved" : "Not saved", $password, secure: true) }
                    CardRow(label: line ?? "Save") {
                        Button(busy ? "Saving" : kind == "none" ? "Remove proxy" : "Save proxy") { Task { await save() } }
                            .buttonStyle(CVButton(look: .solid, height: 30)).disabled(busy)
                    }
                }
            }
        }
        .task {
            if let x = try? await hub.client.memberProxy() { fill(x) }
        }
    }

    private func input(_ label: String, _ hint: String, _ text: Binding<String>, secure: Bool) -> some View {
        CardRow(label: label) {
            Group {
                if secure { SecureField(hint, text: text) } else { TextField(hint, text: text).textInputAutocapitalization(.never).autocorrectionDisabled() }
            }
            .font(.mono(13)).multilineTextAlignment(.trailing).frame(maxWidth: 260)
            .accessibilityLabel("Proxy \(label.lowercased())")
        }
    }

    private func fill(_ x: MemberProxy) {
        p = x
        kind = x.provider
        url = x.url ?? ""
        country = x.country ?? ""
        (login, password) = ("", "")
    }

    private func save() async {
        busy = true
        defer { busy = false }
        var b: JSONObject = ["provider": .string(kind)]
        if kind == "custom" { b["url"] = .string(url.trimmingCharacters(in: .whitespaces)) }
        if kind == "dataimpulse" {
            let c = country.trimmingCharacters(in: .whitespaces)
            b["country"] = c.isEmpty ? .null : .string(c)
            if !login.isEmpty { b["login"] = .string(login) }
        }
        if kind != "none", !password.isEmpty { b["password"] = .string(password) }
        do {
            fill(try await hub.client.setMemberProxy(b))
            line = "Saved."
        } catch {
            line = "Could not save. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }
}
