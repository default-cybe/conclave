import ConclaveKit
import SwiftUI
import UniformTypeIdentifiers

/// Settings > Sites and logins (web settings/sitesLogins.tsx): per browser profile, each site it is
/// signed in to or has a saved login for, with Edit or Save login, Forget and Delete login; Add a
/// login; Import cookies from a file; each profile's engine; Delete profile (not the default). Above
/// them the engines with Install on the hub, below them the hub's proxy (BrowserSetupSections).
struct SiteLoginsView: View {
    let hub: HubModel
    @State private var s: BrowserStatus?
    @State private var error: String?
    @State private var line: String?
    @State private var form: LoginForm.Start?
    @State private var forgetting: (profile: String, row: BrowserLoginWords.Row)?
    @State private var dropping: BrowserLogin?
    @State private var deleting: BrowserProfile?
    @State private var closing: BrowserProfile?
    @State private var cookiesFor: String?
    @State private var pickingCookies = false

    var body: some View {
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        Page(title: "Sites and logins", sub: BrowserLoginWords.help) {
            Button("Add a login") { form = LoginForm.Start(profile: s?.profiles.first { $0.isDefault }?.name ?? s?.profiles.first?.name) }
                .buttonStyle(CVButton(look: .solid, height: 32)).disabled(s?.profiles.isEmpty ?? true)
        } content: {
            if let error { ErrorBox(message: "Could not load the browser. " + error) { Task { await load() } } }
            if let line { Text(line).font(.sans(12.5)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true) }
            if let s {
                if !s.available, let r = s.reason { Text(r).font(.sans(13)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true) }
                if s.engines != nil { BrowserEnginesSection(hub: hub, s: s) { self.s = $0 } }
                ForEach(s.profiles) { p in profile(p, now: now) }
                if let px = s.proxy { BrowserProxySection(hub: hub, px: px) { self.s = $0 } }
            } else if error == nil {
                LoadingLine(text: "Reading the browser profiles")
            }
        }
        .refreshable { await load() }
        .task { await load() }
        .sheet(item: $form) { start in
            LoginForm(start: start, profiles: s?.profiles.map(\.name) ?? []) { id, body in
                do {
                    s = try await hub.client.saveBrowserLogin(id: id, body)
                    line = id == nil ? "Saved the login." : "Changed the login."
                    form = nil
                    return nil
                } catch {
                    return (error as? ConclaveAPIError)?.message ?? error.localizedDescription
                }
            }
        }
        .confirmationDialog("Forget \(forgetting?.row.host ?? "")?", isPresented: Binding(get: { forgetting != nil }, set: { if !$0 { forgetting = nil } }), titleVisibility: .visible) {
            Button("Forget", role: .destructive) {
                if let f = forgetting { Task { await run("\(f.row.host) is forgotten in \(f.profile).") { try await hub.client.forgetBrowserSite(f.profile, host: f.row.host) } } }
            }
        } message: { Text("Its cookies and storage in this profile go, so the site signs out. A saved login stays.") }
        .confirmationDialog("Delete the saved login for \(dropping?.host ?? "")?", isPresented: Binding(get: { dropping != nil }, set: { if !$0 { dropping = nil } }), titleVisibility: .visible) {
            Button("Delete login", role: .destructive) {
                if let l = dropping { Task { await run("Deleted the saved login for \(l.host).") { try await hub.client.deleteBrowserLogin(l.id) } } }
            }
        } message: { Text("The username, password and 2FA key go from the hub. The site stays signed in until you forget it.") }
        .confirmationDialog("Delete profile \(deleting?.name ?? "")?", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), titleVisibility: .visible, presenting: deleting) { p in
            Button("Delete profile", role: .destructive) { Task { await deleteProfile(p, close: false) } }
        } message: { p in Text(BrowserLoginWords.deleteProfile(p)) }
        .confirmationDialog("Close it and delete?", isPresented: Binding(get: { closing != nil }, set: { if !$0 { closing = nil } }), titleVisibility: .visible, presenting: closing) { p in
            Button("Close and delete", role: .destructive) { Task { await deleteProfile(p, close: true) } }
        } message: { _ in Text("A session has this profile open now.") }
        .alert("Import cookies into \(cookiesFor ?? "")", isPresented: Binding(get: { cookiesFor != nil && !pickingCookies }, set: { if !$0, !pickingCookies { cookiesFor = nil } })) {
            Button("Pick a file") { pickingCookies = true }
            Button("Cancel", role: .cancel) { cookiesFor = nil }
        } message: { Text(BrowserSetupWords.cookiesHelp + " " + BrowserSetupWords.cookiesWarning) }
        .fileImporter(isPresented: $pickingCookies, allowedContentTypes: [.json, .plainText, .text]) { r in
            let profile = cookiesFor
            cookiesFor = nil
            guard case .success(let url) = r, let profile else { return }
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            guard let d = try? Data(contentsOf: url), let text = String(data: d, encoding: .utf8) else { line = "Could not read that file."; return }
            guard d.count <= 5 * 1024 * 1024 else { line = "The file is over 5 MB."; return }
            Task { await importCookies(profile, text) }
        }
    }

    private func importCookies(_ profile: String, _ text: String) async {
        do {
            let r = try await hub.client.importBrowserCookies(profile, file: text)
            line = BrowserSetupWords.imported(r, profile: profile)
            await load()
        } catch {
            line = "Could not import. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }

    private func profile(_ p: BrowserProfile, now: Int64) -> some View {
        let rows = BrowserLoginWords.rows(p)
        return CardSection(title: p.name, note: BrowserLoginWords.profileLine(p)) {
            if rows.isEmpty { Text("No sites yet.").font(.sans(13)).foregroundStyle(Tone.fg3).padding(14) }
            ForEach(rows) { r in
                VStack(alignment: .leading, spacing: 6) {
                    Text(r.host).font(.sans(14, .medium)).foregroundStyle(Tone.fg)
                    Text(BrowserLoginWords.line(r, now: now)).font(.sans(12.5)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
                    if let pr = r.login?.problem { Text(pr).font(.sans(12.5)).foregroundStyle(Tone.fault).fixedSize(horizontal: false, vertical: true) }
                    HStack(spacing: 8) {
                        if let l = r.login {
                            Button("Edit login") { form = LoginForm.Start(login: l) }.buttonStyle(CVButton(look: .outline, height: 30))
                        } else {
                            Button("Save login") { form = LoginForm.Start(profile: p.name, host: r.host) }.buttonStyle(CVButton(look: .outline, height: 30))
                        }
                        if r.signedIn != nil { Button("Forget") { forgetting = (p.name, r) }.buttonStyle(CVButton(look: .quiet, height: 30)) }
                        if let l = r.login { Button("Delete login") { dropping = l }.buttonStyle(CVButton(look: .quietFault, height: 30)) }
                    }
                }
                .padding(.horizontal, 14).padding(.vertical, 10)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            HStack(spacing: 8) {
                if let st = s, st.engines != nil {
                    ProfileEngineMenu(hub: hub, profile: p, s: st, onStatus: { s = $0 }, failed: { line = $0 })
                }
                Button("Import cookies") { cookiesFor = p.name }.buttonStyle(CVButton(look: .outline, height: 30))
                if !p.isDefault { Button("Delete profile") { deleting = p }.buttonStyle(CVButton(look: .quietFault, height: 30)) }
            }
            .padding(.horizontal, 14).padding(.vertical, 8)
        }
    }

    private func load() async {
        do {
            s = try await hub.client.browserStatus()
            error = nil
        } catch {
            if error is CancellationError || (error as? URLError)?.code == .cancelled { return }
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }

    private func run(_ ok: String, _ op: () async throws -> BrowserStatus) async {
        do {
            s = try await op()
            line = ok
        } catch {
            line = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
        forgetting = nil
        dropping = nil
    }

    private func deleteProfile(_ p: BrowserProfile, close: Bool) async {
        do {
            s = try await hub.client.deleteBrowserProfile(p.name, close: close)
            line = "Deleted profile \(p.name)."
        } catch let e as ConclaveAPIError where e.status == 409 && !close {
            closing = p
        } catch {
            line = "Could not delete \(p.name). " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
        deleting = nil
    }
}

/// Add or edit a login: site, username, password, 2FA key, subdomains. Edit leaves the password and
/// 2FA key empty: empty keeps the saved ones.
private struct LoginForm: View {
    struct Start: Identifiable {
        var login: BrowserLogin?
        var profile: String?
        var host: String?
        var id: String { login?.id ?? "new:\(profile ?? ""):\(host ?? "")" }
    }

    let start: Start
    let profiles: [String]
    let save: (String?, JSONObject) async -> String?
    @State private var profile = ""
    @State private var site = ""
    @State private var username = ""
    @State private var password = ""
    @State private var totp = ""
    @State private var removeTotp = false
    @State private var subdomains = false
    @State private var busy = false
    @State private var err: String?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let editing = start.login != nil
        NavigationStack {
            Form {
                Section { Text(BrowserLoginWords.formHelp).font(.sans(13)).foregroundStyle(Tone.fg2) }
                Section("Site") {
                    if !editing, profiles.count > 1 {
                        Picker("Profile", selection: $profile) { ForEach(profiles, id: \.self) { Text($0).tag($0) } }
                    }
                    TextField("facebook.com", text: $site).textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL).disabled(editing)
                    Toggle("Subdomains too", isOn: $subdomains)
                    Text(BrowserLoginWords.subdomainsHelp).font(.sans(12)).foregroundStyle(Tone.fg3)
                }
                Section("Account") {
                    TextField("Username or email", text: $username).textInputAutocapitalization(.never).autocorrectionDisabled().textContentType(.username)
                    SecureField(editing ? "Password (empty keeps the saved one)" : "Password", text: $password).textContentType(.password)
                }
                Section("2FA key") {
                    SecureField(editing && start.login?.totp == true ? "Empty keeps the saved key" : "Optional", text: $totp)
                    if editing, start.login?.totp == true { Toggle("Remove the saved key", isOn: $removeTotp) }
                    Text(BrowserLoginWords.totpHelp).font(.sans(12)).foregroundStyle(Tone.fg3)
                }
                if let err { Section { Text(err).foregroundStyle(Tone.fault) } }
            }
            .navigationTitle(editing ? "Edit login" : "Add a login")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(busy ? "Saving" : "Save") { Task { await submit() } }
                        .disabled(busy || username.isEmpty || (!editing && (site.isEmpty || password.isEmpty)))
                }
            }
            .onAppear {
                profile = start.login?.profile ?? start.profile ?? profiles.first ?? ""
                site = start.login?.host ?? start.host ?? ""
                username = start.login?.username ?? ""
                subdomains = start.login?.subdomains ?? false
            }
        }
    }

    private func submit() async {
        busy = true
        defer { busy = false }
        var body: JSONObject = ["username": .string(username), "subdomains": .bool(subdomains)]
        if start.login == nil { body["profile"] = .string(profile); body["site"] = .string(site) }
        if !password.isEmpty { body["password"] = .string(password) }
        if removeTotp { body["totp"] = .null } else if !totp.isEmpty { body["totp"] = .string(totp) }
        err = await save(start.login?.id, body)
    }
}
