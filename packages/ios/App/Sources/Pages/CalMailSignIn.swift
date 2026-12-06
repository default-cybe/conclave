import ConclaveKit
import SwiftUI

/// Sign in with Google (web settings/calmail.tsx GoogleSignIn, GoogleSetup). The page opens in Safari; the hub
/// finishes the sign-in itself (its https callback, or the relay's Continue) and this card follows the flow.
/// With only the loopback client, Google lands on 127.0.0.1, which does not load on an iPad: paste that address back.
struct GoogleSignInCard: View {
    let hub: HubModel
    let status: PimSettings.Google
    let done: () async -> Void
    @Environment(\.openURL) private var openURL
    @State private var mail = true
    @State private var drafts = false
    @State private var calendar = false
    @State private var calWrite = false
    @State private var flow: PimSignInFlow?
    @State private var busy = false
    @State private var err: String?
    @State private var pasted = ""
    @State private var setup: Bool?

    private var owner: Bool { !(hub.me?.isMember ?? false) }

    var body: some View {
        let choice = GoogleSignIn.choice(status)
        CardSection(title: "Sign in with Google", note: "Gmail, and Google Calendar if you want it. " + (status.how ?? "")) {
            VStack(alignment: .leading, spacing: 10) {
                Toggle("Read mail", isOn: $mail).font(.sans(13.5))
                Toggle("Save drafts (adds gmail.compose)", isOn: Binding(get: { mail && drafts }, set: { drafts = $0 })).font(.sans(13.5)).disabled(!mail)
                Toggle("Calendar", isOn: $calendar).font(.sans(13.5))
                Toggle("Propose events", isOn: Binding(get: { calendar && calWrite }, set: { calWrite = $0 })).font(.sans(13.5)).disabled(!calendar)
                startRow(choice)
                if flow?.state == "waiting", case .client(_, true) = choice { pasteRow }
                flowLine(choice)
                if let err { Text(err).font(.sans(12.5)).foregroundStyle(Tone.fault).fixedSize(horizontal: false, vertical: true) }
                setupToggle
                if owner && (setup ?? (status.ready != true)) { GoogleSetupForm(hub: hub, status: status, done: done) }
            }
            .padding(14)
        }
        .task(id: flow?.id) { await follow() }
    }

    @ViewBuilder private func startRow(_ choice: GoogleSignIn.Choice) -> some View {
        switch choice {
        case .client(let kind, _):
            Button(busy ? "Opening Google" : "Sign in with Google") { Task { await start(kind) } }
                .buttonStyle(CVButton(look: .solid, height: 34)).disabled(busy || (!mail && !calendar) || flow?.state == "waiting")
                .accessibilityIdentifier("google-signin")
        case .missing(let why):
            Text(why).font(.sans(13)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
        }
    }

    private var pasteRow: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Address of the page Google opened").font(.sans(13)).foregroundStyle(Tone.fg)
            TextField("http://127.0.0.1:…/api/pim/oauth/google/callback?state=…", text: $pasted, axis: .vertical)
                .font(.mono(12.5)).lineLimit(1...4).textInputAutocapitalization(.never).autocorrectionDisabled()
                .padding(8).panel(Tone.sunk, radius: Radius.r2, border: Tone.rule2).accessibilityLabel("Address of the page Google opened")
            Text("After you allow, Google opens a page at 127.0.0.1 that does not load. Copy its whole address from Safari's address bar and paste it here.")
                .font(.sans(12)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
            Button(busy ? "Finishing" : "Finish sign-in") { Task { await finish() } }
                .buttonStyle(CVButton(look: .solid, height: 32)).disabled(busy || pasted.trimmingCharacters(in: .whitespaces).isEmpty)
        }
    }

    @ViewBuilder private func flowLine(_ choice: GoogleSignIn.Choice) -> some View {
        if let f = flow {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                switch f.state {
                case "waiting": Text(GoogleSignIn.waitWords(choice)).foregroundStyle(Tone.fg2)
                case "done": Text("Signed in.").foregroundStyle(Tone.ok)
                default: Text(f.error ?? "The sign-in failed.").foregroundStyle(Tone.fault)
                }
                Spacer(minLength: 6)
                if f.state == "waiting" {
                    if let u = f.url.flatMap(URL.init(string:)) { Button("Open again") { openURL(u) }.buttonStyle(CVButton(look: .quiet, height: 28)) }
                    Button("Cancel") { Task { await cancel(f.id) } }.buttonStyle(CVButton(look: .quiet, height: 28))
                }
            }
            .font(.sans(13)).fixedSize(horizontal: false, vertical: true)
        }
    }

    @ViewBuilder private var setupToggle: some View {
        if owner {
            let open = setup ?? (status.ready != true)
            Button(open ? "Hide the setup steps" : status.ready == true ? "Use your own Google app instead" : "Show the setup steps") { setup = !open }
                .font(.sans(12.5)).foregroundStyle(Tone.fg3).buttonStyle(.plain)
        } else if status.ready != true {
            Text("The owner of this hub sets up its Google app first.").font(.sans(12.5)).foregroundStyle(Tone.fg3)
        }
    }

    private func start(_ kind: String) async {
        busy = true
        defer { busy = false }
        do {
            let origin = kind == "relay" ? GoogleSignIn.origin(hub.client.baseURL) : nil
            let f = try await hub.client.startGoogleSignIn(client: kind, origin: origin, mail: mail, drafts: drafts, calendar: calendar, calendarWrite: calWrite)
            flow = f
            err = nil
            // only an https page; the hub builds it, but a bad config should not open something else
            if let s = f.url, s.lowercased().hasPrefix("https://"), let u = URL(string: s) { openURL(u) }
        } catch {
            err = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }

    private func finish() async {
        guard let cb = GoogleSignIn.pasted(pasted) else {
            err = "That is not the address Google opened. Copy the whole address of the page that did not load."
            return
        }
        busy = true
        defer { busy = false }
        do {
            flow = try await hub.client.finishGoogleSignIn(cb)
            pasted = ""
            err = nil
            if flow?.state == "done" { await done() }
        } catch {
            err = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }

    private func cancel(_ id: String) async {
        try? await hub.client.cancelPimSignIn(id)
        flow = nil
    }

    /// Every 2 s while it waits, as the web.
    private func follow() async {
        guard let id = flow?.id else { return }
        while !Task.isCancelled, flow?.state == "waiting" {
            try? await Task.sleep(for: .seconds(2))
            guard !Task.isCancelled, let next = try? await hub.client.pimSignIn(id), flow?.id == id else { return }
            flow = next
            if next.state == "done" { await done() }
        }
    }
}

/// The hub's own Google app, once per hub (owner). Secrets go to the hub secret store and never come back.
private struct GoogleSetupForm: View {
    let hub: HubModel
    let status: PimSettings.Google
    let done: () async -> Void
    @State private var webId: String
    @State private var webSecret = ""
    @State private var deskId: String
    @State private var deskSecret = ""
    @State private var busy = false
    @State private var line: String?

    init(hub: HubModel, status: PimSettings.Google, done: @escaping () async -> Void) {
        self.hub = hub
        self.status = status
        self.done = done
        _webId = State(initialValue: status.hub?.webClientId ?? "")
        _deskId = State(initialValue: status.hub?.desktopClientId ?? "")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Your own Google app, once per hub").font(.sans(13.5, .medium)).foregroundStyle(Tone.fg)
            steps
            if let web = status.redirect?.web {
                CopyLine(label: "Redirect URI for a Web application client", value: web)
            } else {
                Text("This hub has no https address, so a Web application client cannot work here yet. A Desktop app client works: its loopback address is \(status.redirect?.loopback ?? "http://127.0.0.1").")
                    .font(.sans(12)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
            }
            CopyLine(label: "Scopes", value: GoogleSignIn.scopes.joined(separator: "\n"))
            SetupField(label: "Web client id", text: $webId)
            SetupField(label: status.hub?.webSecret == true ? "Web client secret (stored; empty keeps it)" : "Web client secret", text: $webSecret, secure: true)
            SetupField(label: "Desktop client id", text: $deskId)
            SetupField(label: status.hub?.desktopSecret == true ? "Desktop client secret (stored; empty keeps it)" : "Desktop client secret", text: $deskSecret, secure: true)
            if let line { Text(line).font(.sans(12.5)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true) }
            Button(busy ? "Saving" : "Save the Google app") { Task { await save() } }
                .buttonStyle(CVButton(look: .outline, height: 32)).disabled(busy)
        }
        .padding(12).panel(Tone.sunk, radius: Radius.r2, border: Tone.rule2)
    }

    private var steps: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("1. In console.cloud.google.com create a project, then enable the Gmail API (and the Google Calendar API for calendars).")
            Text("2. OAuth consent screen: External. Add yourself as a test user, or publish it. Add the scopes below.")
            Text("3. Credentials, Create OAuth client ID. With an https hub address: type Web application, with the redirect URI below. Without one: type Desktop app.")
            Text("4. Paste the client id and secret here. The secret goes to the hub secret store.")
        }
        .font(.sans(12.5)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
    }

    private func save() async {
        busy = true
        defer { busy = false }
        var body: JSONObject = ["googleWebClientId": .string(webId), "googleDesktopClientId": .string(deskId)]
        if !webSecret.isEmpty { body["googleWebSecret"] = .string(webSecret) }
        if !deskSecret.isEmpty { body["googleDesktopSecret"] = .string(deskSecret) }
        do {
            _ = try await hub.client.setOAuthClients(body)
            webSecret = ""
            deskSecret = ""
            line = "Saved. The secrets are in the hub secret store."
            await done()
        } catch {
            line = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }
}

/// Use your own Microsoft app (web MicrosoftSignIn setup): a public client, no redirect and no secret.
struct MicrosoftSetupForm: View {
    let hub: HubModel
    let current: String?
    let done: () async -> Void
    @State private var clientId = ""
    @State private var busy = false
    @State private var line: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            VStack(alignment: .leading, spacing: 4) {
                Text("1. In entra.microsoft.com, App registrations, New registration. Accounts in any organizational directory and personal Microsoft accounts.")
                Text("2. Authentication: turn on Allow public client flows. No redirect URI and no secret are needed.")
                Text("3. API permissions, Microsoft Graph, delegated: Mail.Read and offline_access; Mail.ReadWrite for drafts, Mail.Send for sending.")
                Text("4. Paste the Application (client) id here.")
            }
            .font(.sans(12.5)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
            SetupField(label: "Application (client) id", text: $clientId)
            if let line { Text(line).font(.sans(12.5)).foregroundStyle(Tone.fg2) }
            Button(busy ? "Saving" : "Save the Microsoft app") { Task { await save() } }
                .buttonStyle(CVButton(look: .outline, height: 32)).disabled(busy)
        }
        .padding(12).panel(Tone.sunk, radius: Radius.r2, border: Tone.rule2)
        .onAppear { if clientId.isEmpty { clientId = current ?? "" } }
    }

    private func save() async {
        busy = true
        defer { busy = false }
        do {
            _ = try await hub.client.setOAuthClients(["microsoftClientId": .string(clientId.trimmingCharacters(in: .whitespaces))])
            line = "Saved."
            await done()
        } catch {
            line = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }
}

/// A value to copy, in mono, with its label.
private struct CopyLine: View {
    let label: String
    let value: String

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label).font(.sans(12.5)).foregroundStyle(Tone.fg)
            HStack(alignment: .top) {
                Text(value).font(.mono(11.5)).foregroundStyle(Tone.fg2).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 6)
                Button("Copy") { UIPasteboard.general.string = value }.buttonStyle(CVButton(look: .outline, height: 26))
            }
        }
    }
}

private struct SetupField: View {
    let label: String
    @Binding var text: String
    var secure = false

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label).font(.sans(12.5)).foregroundStyle(Tone.fg)
            Group {
                if secure { SecureField("", text: $text) } else { TextField("", text: $text) }
            }
            .font(.mono(12.5)).textInputAutocapitalization(.never).autocorrectionDisabled()
            .padding(.horizontal, 10).frame(height: 32).panel(Tone.bg, radius: Radius.r2, border: Tone.rule2)
            .accessibilityLabel(label)
        }
    }
}
