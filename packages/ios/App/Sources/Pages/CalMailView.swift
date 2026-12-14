import ConclaveKit
import SwiftUI

/// Settings > Calendar and mail (web settings/calmail.tsx): the accounts the assistant reads, with Test
/// and Remove, which calendars it may read and write, drafts, sending, saving drafts without asking and the
/// signature per mail account; then adding a CalDAV calendar, Sign in with Google (CalMailSignIn.swift),
/// Outlook mail by Microsoft's device code, or mail over IMAP; the owner sets up the hub's own apps.
struct CalMailView: View {
    let hub: HubModel
    @State private var s: PimSettings?
    @State private var error: String?
    @State private var line: String?
    @State private var busy: String?
    @State private var removing: PimAccount?
    @State private var signatures: [String: String] = [:]

    var body: some View {
        Page(title: "Calendar and mail", sub: "What the assistant reads, and where it may propose events and messages") {
            if let error { ErrorBox(message: "Could not load calendar and mail. " + error) { Task { await load() } } }
            if let line { Text(line).font(.sans(12.5)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true) }
            if let s {
                CardSection(title: "Accounts", note: "The assistant reads only the calendars marked Read, and proposes events only in the ones marked Write. Every new event, change and message waits for your approval. Mail is read only by the email agent, as untrusted text.") {
                    if s.accounts.isEmpty { Text("No calendar or mail yet. Add one below.").font(.sans(13)).foregroundStyle(Tone.fg3).padding(14) }
                    ForEach(s.accounts) { a in account(a) }
                }
                AddCaldav(presets: s.presets.caldav) { body in await add("Finding calendars") { try await hub.client.addCaldav(body) } }
                GoogleSignInCard(hub: hub, status: s.oauth.google ?? .init()) { await load() }
                MicrosoftSignIn(hub: hub, status: s.oauth.microsoft) { await load() }
                AddImap(presets: s.presets.mail) { body in await add("Logging in") { try await hub.client.addImap(body) } }
            } else if error == nil {
                LoadingLine(text: "Reading calendar and mail")
            }
        }
        .refreshable { await load() }
        .task { await load() }
        .confirmationDialog("\(removing?.isOAuth == true ? "Disconnect" : "Remove") \(removing?.label ?? "")?", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }), titleVisibility: .visible, presenting: removing) { a in
            Button(a.isOAuth ? "Disconnect" : "Remove", role: .destructive) { Task { await run("rm") { try await hub.client.removePimAccount(a.id) } } }
        } message: { a in Text(PimWords.removeBody(a)) }
    }

    @ViewBuilder private func account(_ a: PimAccount) -> some View {
        let check = PimWords.check(a)
        let granted = PimWords.scopes(a.scopes)
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .top, spacing: 10) {
                VStack(alignment: .leading, spacing: 3) {
                    Text(a.label).font(.sans(14, .medium)).foregroundStyle(Tone.fg)
                    Text(kindLine(a, granted)).font(.sans(12)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Text(check.0).font(.sans(12.5, .medium)).foregroundStyle(checkColor(check.1))
                        if let d = check.2 { Text(d).font(.sans(12.5)).foregroundStyle(Tone.fg2).lineLimit(2) }
                    }
                }
                Spacer(minLength: 6)
                Button(busy == "test\(a.id)" ? "Testing" : "Test") { Task { await run("test\(a.id)") { _ = try await hub.client.testPimAccount(a.id) } } }
                    .buttonStyle(CVButton(look: .outline, height: 30)).disabled(busy != nil)
                Button(a.isOAuth ? "Disconnect" : "Remove") { removing = a }.buttonStyle(CVButton(look: .quietFault, height: 30))
            }
            if a.calendar == true || a.kind == "caldav", let cals = a.calendars, !cals.isEmpty {
                ForEach(cals) { c in calendarRow(a, c) }
            }
            if a.mail == true || a.kind == "imap" || a.kind == "microsoft" { mailRows(a) }
        }
        .padding(.horizontal, 14).padding(.vertical, 12)
    }

    private func calendarRow(_ a: PimAccount, _ c: PimCalendar) -> some View {
        HStack(spacing: 10) {
            Circle().fill(c.color.flatMap(Color.init(hexString:)) ?? Tone.fg4).frame(width: 8, height: 8)
            Text(c.name + (c.writable ? "" : ", read only")).font(.sans(13)).foregroundStyle(Tone.fg).lineLimit(1)
            Spacer(minLength: 6)
            Toggle("Read", isOn: Binding(get: { c.read }, set: { v in Task { await setCal(a, c, ["read": .bool(v)]) } }))
                .toggleStyle(.button).font(.sans(12.5)).disabled(busy != nil)
            Toggle("Write", isOn: Binding(get: { c.write }, set: { v in Task { await setCal(a, c, ["write": .bool(v)]) } }))
                .toggleStyle(.button).font(.sans(12.5)).disabled(busy != nil || !c.writable || !c.read)
        }
        .accessibilityElement(children: .contain)
    }

    @ViewBuilder private func mailRows(_ a: PimAccount) -> some View {
        Toggle(isOn: Binding(get: { a.drafts == true }, set: { v in Task { await patch(a, ["drafts": .bool(v)]) } })) {
            label("Drafts", a.kind == "imap" ? "Approved messages go to the Drafts folder. You send them yourself." : "Needs more access from the provider: sign in again to change it.")
        }
        .disabled(busy != nil || a.kind != "imap")
        Toggle(isOn: Binding(get: { a.autoDraft == true }, set: { v in Task { await patch(a, ["autoDraft": .bool(v)]) } })) { label("Save drafts without asking", PimWords.autoDraftHelp) }
            .disabled(busy != nil || !(a.drafts == true || a.kind == "imap"))
        Toggle(isOn: Binding(get: { a.send == true }, set: { v in Task { await patch(a, ["send": .bool(v)], ok: v ? "Sending is on. Each message still waits for your approval." : nil) } })) {
            label("Sending", "Off: the assistant can only save drafts. On: an approved message may go out at once. Each message still needs your approval.")
        }
        .disabled(busy != nil)
        let saved = a.signature ?? ""
        let sig = signatures[a.id] ?? saved
        VStack(alignment: .leading, spacing: 6) {
            label("Signature", "HTML added to the end of every draft. Allowed: table, tr, td, span, b, strong, a, br, div, p, and color and font styles.")
            TextField("<table>…</table>", text: Binding(get: { sig }, set: { signatures[a.id] = $0 }), axis: .vertical)
                .font(.mono(12.5)).lineLimit(3...8).textInputAutocapitalization(.never).autocorrectionDisabled()
                .padding(8).panel(Tone.sunk, radius: Radius.r2, border: Tone.rule2).accessibilityLabel("Signature of \(a.label)")
            if sig != saved {
                HStack(spacing: 8) {
                    Button("Save signature") { Task { await patch(a, ["signature": .string(sig)], ok: "Signature saved."); signatures[a.id] = nil } }
                        .buttonStyle(CVButton(look: .solid, height: 30)).disabled(busy != nil)
                    Button("Cancel") { signatures[a.id] = nil }.buttonStyle(CVButton(look: .quiet, height: 30))
                }
            }
        }
    }

    /// "iCloud calendar. May read calendars, change events"
    private func kindLine(_ a: PimAccount, _ granted: [String]) -> String {
        let kind: String = PimWords.kind(a)
        if granted.isEmpty { return kind }
        return kind + ". May " + granted.joined(separator: ", ")
    }

    private func checkColor(_ ok: Bool?) -> Color {
        guard let ok else { return Tone.fg3 }
        return ok ? Tone.ok : Tone.fault
    }

    private func label(_ title: String, _ help: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title).font(.sans(13.5)).foregroundStyle(Tone.fg)
            Text(help).font(.sans(12)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
        }
    }

    private func load() async {
        do {
            s = try await hub.client.pimSettings()
            error = nil
        } catch {
            if error is CancellationError || (error as? URLError)?.code == .cancelled { return }
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }

    private func run(_ key: String, ok: String? = nil, _ op: () async throws -> Void) async {
        busy = key
        defer { busy = nil }
        do {
            try await op()
            line = ok
            await load()
        } catch {
            line = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }

    private func patch(_ a: PimAccount, _ p: JSONObject, ok: String? = nil) async {
        await run("patch\(a.id)", ok: ok) { _ = try await hub.client.updatePimAccount(a.id, p) }
    }

    private func setCal(_ a: PimAccount, _ c: PimCalendar, _ p: JSONObject) async {
        var one = p
        one["remoteId"] = .string(c.remoteId)
        await patch(a, ["calendars": .array([.object(one)])])
    }

    /// Adds an account; the form keeps its fields and shows the hub's words when it fails.
    private func add(_ what: String, _ op: () async throws -> PimAccount) async -> String? {
        do {
            let a = try await op()
            line = "\(a.label) connected. \(a.lastCheck?.detail ?? "")".trimmingCharacters(in: .whitespaces)
            await load()
            return nil
        } catch {
            return (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }
}

/// Add a calendar: CalDAV with an app password, from a preset (Nextcloud, iCloud, Fastmail, Other).
private struct AddCaldav: View {
    let presets: [PimSettings.CaldavPreset]
    let add: (JSONObject) async -> String?
    @State private var preset = ""
    @State private var url = ""
    @State private var user = ""
    @State private var pass = ""
    @State private var busy = false
    @State private var err: String?

    var body: some View {
        let info = presets.first { $0.id == preset } ?? presets.first
        CardSection(title: "Add a calendar", note: "CalDAV with an app password. Google Calendar no longer takes app passwords: use Sign in with Google below.") {
            VStack(alignment: .leading, spacing: 10) {
                Picker("Server", selection: $preset) { ForEach(presets) { p in Text(p.id == "other" ? "Other" : p.label).tag(p.id) } }
                    .pickerStyle(.segmented)
                    .onChange(of: preset, initial: true) {
                        if preset.isEmpty { preset = presets.first?.id ?? "" }
                        url = presets.first { $0.id == preset }?.url ?? url
                        err = nil
                    }
                FormField(label: "Server address", help: preset == "nextcloud" ? "Your Nextcloud address with /remote.php/dav at the end." : nil, text: $url, mono: true)
                FormField(label: "User name", help: info?.username, text: $user)
                FormField(label: "App password", help: info?.password, text: $pass, secure: true)
                if let err { Text(err).font(.sans(12.5)).foregroundStyle(Tone.fault) }
                Button(busy ? "Finding calendars" : "Connect") {
                    Task {
                        busy = true
                        err = await add(["preset": .string(preset), "serverUrl": .string(url), "username": .string(user), "password": .string(pass)])
                        if err == nil { user = ""; pass = "" }
                        busy = false
                    }
                }
                .buttonStyle(CVButton(look: .solid, height: 34)).disabled(busy || url.isEmpty || user.isEmpty || pass.isEmpty)
            }
            .padding(14)
        }
    }
}

/// Outlook mail: Microsoft's device code, typed at microsoft.com/devicelogin on any device.
private struct MicrosoftSignIn: View {
    let hub: HubModel
    let status: PimSettings.Microsoft
    let done: () async -> Void
    @State private var setup: Bool?
    @State private var drafts = false
    @State private var sending = false
    @State private var flow: PimSignInFlow?
    @State private var busy = false
    @State private var err: String?

    var body: some View {
        CardSection(title: "Sign in with Microsoft", note: "Outlook.com, Hotmail and Microsoft 365 mail. It works from any device: you type a code at Microsoft.") {
            VStack(alignment: .leading, spacing: 10) {
                if !status.ready {
                    Text(hub.me?.isMember == true ? "The owner of this hub sets up its Microsoft app first." : "The hub has no Microsoft app yet. Follow the steps below once.").font(.sans(13)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
                } else {
                    Toggle("Save drafts (adds Mail.ReadWrite)", isOn: Binding(get: { drafts || sending }, set: { drafts = $0 })).font(.sans(13.5)).disabled(sending)
                    Toggle("Send (adds Mail.Send)", isOn: $sending).font(.sans(13.5))
                    Button(busy ? "Asking Microsoft" : "Sign in with Microsoft") { Task { await start() } }
                        .buttonStyle(CVButton(look: .solid, height: 34)).disabled(busy || flow?.state == "waiting")
                }
                if let f = flow, f.state == "waiting", let code = f.userCode {
                    Text("Open the page below on any device, type this code and sign in. This page updates when it is done.").font(.sans(13)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
                    HStack {
                        Text(code).font(.mono(20, .semibold)).foregroundStyle(Tone.fg).textSelection(.enabled)
                        Spacer()
                        Button("Copy") { UIPasteboard.general.string = code }.buttonStyle(CVButton(look: .outline, height: 30))
                    }
                    .padding(12).panel(Tone.sunk, radius: Radius.r2, border: Tone.rule2)
                    if let url = URL(string: f.verificationUri ?? "https://microsoft.com/devicelogin") {
                        Link("Open microsoft.com/devicelogin", destination: url).font(.sans(13.5, .medium)).foregroundStyle(Tone.signal)
                    }
                }
                if let f = flow, f.state != "waiting" {
                    Text(f.state == "done" ? "Signed in." : (f.error ?? "The sign-in failed.")).font(.sans(13)).foregroundStyle(f.state == "done" ? Tone.ok : Tone.fault)
                }
                if let err { Text(err).font(.sans(12.5)).foregroundStyle(Tone.fault) }
                if hub.me?.isMember != true {
                    let open = setup ?? !status.ready
                    Button(open ? "Hide the setup steps" : "Use your own Microsoft app instead") { setup = !open }
                        .font(.sans(12.5)).foregroundStyle(Tone.fg3).buttonStyle(.plain)
                    if open { MicrosoftSetupForm(hub: hub, current: status.hubClientId, done: done) }
                }
            }
            .padding(14)
        }
        // the hub answers the flow's state; every 2 s while it waits, as the web
        .task(id: flow?.id) {
            guard let id = flow?.id else { return }
            while !Task.isCancelled, flow?.state == "waiting" {
                try? await Task.sleep(for: .seconds(2))
                guard let next = try? await hub.client.pimSignIn(id) else { return }
                flow = next
                if next.state == "done" { await done() }
            }
        }
    }

    private func start() async {
        busy = true
        defer { busy = false }
        do {
            flow = try await hub.client.startMicrosoftSignIn(drafts: drafts, send: sending)
            err = nil
        } catch {
            err = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }
}

/// Mail over IMAP with an app password, from a preset; sending over SMTP is opt-in.
private struct AddImap: View {
    let presets: [PimSettings.MailPreset]
    let add: (JSONObject) async -> String?
    @State private var preset = ""
    @State private var host = ""
    @State private var port = ""
    @State private var security = "tls"
    @State private var user = ""
    @State private var address = ""
    @State private var pass = ""
    @State private var sending = false
    @State private var busy = false
    @State private var err: String?

    var body: some View {
        let info = presets.first { $0.id == preset } ?? presets.first
        CardSection(title: "Add mail over IMAP", note: "For any other provider: IMAP with an app password. Read only. Approved drafts go to the Drafts folder.") {
            VStack(alignment: .leading, spacing: 10) {
                Picker("Provider", selection: $preset) { ForEach(presets) { p in Text(p.id == "other" ? "Other" : p.label.replacingOccurrences(of: " Mail", with: "")).tag(p.id) } }
                    .pickerStyle(.menu)
                    .onChange(of: preset, initial: true) {
                        if preset.isEmpty { preset = presets.first?.id ?? "" }
                        if let x = presets.first(where: { $0.id == preset }) { host = x.imap.host; port = String(x.imap.port); security = x.imap.security }
                        err = nil
                    }
                if let n = info?.note { Text(n).font(.sans(12)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true) }
                FormField(label: "IMAP server", text: $host, mono: true)
                HStack(spacing: 10) {
                    FormField(label: "Port", text: $port, mono: true).frame(maxWidth: 90)
                    Picker("Security", selection: $security) { Text("TLS").tag("tls"); Text("STARTTLS").tag("starttls") }.pickerStyle(.segmented)
                }
                FormField(label: "User name", help: info?.username, text: $user)
                FormField(label: "Email address", help: "The From line of drafts. Left empty, the user name when it is an address.", text: $address)
                FormField(label: "App password", help: info?.password, text: $pass, secure: true)
                Toggle("Allow sending over SMTP at \(info?.smtp.host.isEmpty == false ? info!.smtp.host : "the provider")", isOn: $sending).font(.sans(13.5))
                if let err { Text(err).font(.sans(12.5)).foregroundStyle(Tone.fault) }
                Button(busy ? "Logging in" : "Connect") { Task { await connect(info) } }
                    .buttonStyle(CVButton(look: .solid, height: 34)).disabled(busy || host.isEmpty || user.isEmpty || pass.isEmpty)
            }
            .padding(14)
        }
    }

    private func connect(_ info: PimSettings.MailPreset?) async {
        busy = true
        defer { busy = false }
        var body: JSONObject = ["preset": .string(preset), "host": .string(host), "port": .number(Double(port) ?? 993), "security": .string(security),
                                "username": .string(user), "password": .string(pass)]
        if !address.isEmpty { body["address"] = .string(address) }
        if sending, let s = info?.smtp {
            body["send"] = .bool(true)
            body["smtp"] = .object(["host": .string(s.host), "port": .number(Double(s.port)), "security": .string(s.security)])
        }
        err = await add(body)
        if err == nil { pass = "" }
    }
}

private extension Color {
    /// A calendar's "#2e7d32"; nil for anything else.
    init?(hexString s: String) {
        let h = s.hasPrefix("#") ? String(s.dropFirst()) : s
        guard h.count == 6, let v = UInt32(h, radix: 16) else { return nil }
        self.init(red: Double((v >> 16) & 0xFF) / 255, green: Double((v >> 8) & 0xFF) / 255, blue: Double(v & 0xFF) / 255)
    }
}

/// A labelled text box with its help line, for the add forms.
private struct FormField: View {
    let label: String
    var help: String?
    @Binding var text: String
    var mono = false
    var secure = false

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label).font(.sans(13)).foregroundStyle(Tone.fg)
            Group {
                if secure { SecureField("", text: $text) } else { TextField("", text: $text) }
            }
            .font(mono ? .mono(13) : .sans(14)).textInputAutocapitalization(.never).autocorrectionDisabled()
            .padding(.horizontal, 10).frame(height: 34).panel(Tone.sunk, radius: Radius.r2, border: Tone.rule2)
            .accessibilityLabel(label)
            if let help, !help.isEmpty { Text(help).font(.sans(12)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true) }
        }
    }
}
