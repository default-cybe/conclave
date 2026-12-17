import ConclaveKit
import PhotosUI
import SwiftUI

/// Settings essentials (Android SettingsScreen, web Settings): Account, Defaults (your own, from
/// /api/me, as members have since 0.4.106), Appearance and About. Cards, not an iOS grouped Form.
struct SettingsView: View {
    let hub: HubModel
    /// Opens a page Settings leads to (Providers, Subscriptions).
    var open: (SidePage) -> Void = { _ in }
    @Environment(AppModel.self) private var model
    @AppStorage("theme") private var theme = "system"
    @AppStorage("motion") private var motion: String?
    @AppStorage("reduceMotion") private var legacyReduce = false
    @AppStorage(ToolPictures.settingKey) private var toolPictures = true
    @AppStorage(Speed.settingKey) private var showSpeed = true
    @AppStorage(Diagrams.settingKey) private var diagrams = true
    @AppStorage("textSize") private var textSize = "default"
    @AppStorage("density") private var density = "comfortable"
    @AppStorage("logos") private var logos = "brand"
    @State private var name: String?
    @AppStorage("privacy.lock") private var lock = false
    @AppStorage("privacy.hide") private var hide = false
    @AppStorage(DeviceNotices.key) private var notify = false
    @State private var notifyDenied = false
    @State private var tested = false
    /// Your account (web YourAccountSection): picture, a member's password, and your usage.
    @State private var avatarItem: PhotosPickerItem?
    @State private var password = ""
    @State private var busy: String?
    @State private var usage: AccountUsage?
    @State private var saved: String?
    @State private var error: String?
    @State private var confirmForget = false
    @State private var setupAgain = false
    /// Set up later (web SetupLaterGroup): every item and whether it is set up; owner only.
    @State private var later: [(step: Setup.Step, done: Bool)] = []

    static let sourceURL = "https://github.com/default-cybe/conclave/releases/download/ios-preview/sidestore-source.json"
    static let releaseURL = URL(string: "https://github.com/default-cybe/conclave/releases/tag/ios-preview")!

    var body: some View {
        Page(title: "Settings") {
            CardSection(title: "Account") {
                CardRow("Signed in as", me.map { "\(account.name), \($0.isMember ? "member" : "owner")" } ?? "…")
                if let email = me?.email, !email.isEmpty { CardRow("Email", email) }
                if let m = me { pictureRow(m) }
                if me?.isMember == true { passwordRow }
                CardRow("Hub", info?.name.isEmpty == false ? info!.name : model.pairing?.hubName ?? "Conclave")
                CardRow("Address", model.pairing?.addresses.first ?? "", mono: true)
                CardRow(label: "Sign out", detail: "Signs this device out on the hub and forgets it here. Pair again to come back.") {
                    Button("Sign out") { confirmForget = true }.buttonStyle(CVButton(look: .quietFault))
                        .accessibilityIdentifier("sign-out")
                }
            }
            CardSection(title: "Defaults", note: "Your own default, used for new chats. Empty uses the hub's default.") {
                CardRow(label: "Default model", detail: me?.preferences.defaultModel == nil ? info.map { "Hub default: \(ModelRefs.displayName($0.defaultModel))" } : nil) {
                    modelMenu
                }
                // a member's other defaults are theirs alone (web member-defaults.tsx); the owner's are the hub's
                if me?.isMember == true { link("More of your defaults", "Agent, computer, small and second opinion models, hidden models, memory", .memberdefaults) }
            }
            if let usage {
                CardSection(title: "Your usage", note: "Every model call of yours. Weeks start Monday.") {
                    CardRow("This week", ProfileWords.periodLine(usage.week))
                    CardRow("This month", ProfileWords.periodLine(usage.month))
                }
            }
            SignedInSection(hub: hub)
            if me?.isMember == false {
                CardSection(title: "This hub") {
                    link("Remote access", "How phones and computers reach the hub from anywhere", .remote)
                    link("People", "Members, invites, passwords and which hub keys each may use", .people)
                    link("Audit log", "Approvals, sign-ins, pairings and changes, by device and session", .audit)
                    Button { setupAgain = true } label: {
                        CardRow(label: "Run setup again", detail: "Hub, Connect a model, Make it yours") { Image(systemName: "chevron.right").font(.system(size: 12, weight: .semibold)).foregroundStyle(Tone.fg3) }
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(QuietPress(radius: 0))
                    .accessibilityIdentifier("settings-setup")
                }
                if !later.isEmpty { laterSection }
            }
            CardSection(title: "Models and plans") {
                if me?.isMember == false {
                    link("Accounts", "Plans and API keys: limits, resets, health, models, CLIProxyAPI and model API keys", .accounts)
                    link("Gateway keys", "Let CLIs on other machines use the hub's models", .gateway)
                    link("Workflows and subagents", "Routes, overflow to other families, hub load and runaway guards", .workflowsettings)
                } else if me?.isMember == true {
                    // a member's own plans (web member-plans.tsx): the same page, on their own CLIProxyAPI
                    link("Accounts", "Your own plans: sign in, usage and order", .accounts)
                }
                link("Usage fallback", "Which model takes over when one is at its limit on every account", .limitfallback)
                // the owner's refusal list (with accounts) is in Hub settings; a member's own is models only
                if me?.isMember == true { link("Refusal fallback", "Which model to try when one refuses", .refusalfallback) }
                link("Secrets", "Tokens MCP servers use by name", .secrets)
            }
            CardSection(title: "Assistant") {
                link("What reaches you", "What the assistant tells you on its own, message hours, heartbeat", .assistant)
                link("Reflect", "Nightly reflection and the learnings waiting for you", .reflect)
                link("Calendar and mail", "Accounts the assistant reads, and where it may propose", .calmail)
                link("Meetings", "Speech to text for meetings, and its key", .meetingsettings)
                link("Maps", "Places and directions: provider, key, home and travel mode", .maps)
                link("Web search", "The engine WebSearch uses, and its keys", .websearch)
                link("Connected apps", "Chatbots that reach your memory, and how to add one", .apps)
                if me?.isMember == false { link("Sites and logins", "What each browser profile is signed in to, and saved logins", .sitelogins) }
            }
            // the hub's own settings: a member sees none of them (v0.4.112)
            if me?.isMember == false { HubSettingsSections(hub: hub) }
            // the owner's Next look, only where the hub opened it; nothing for anyone else
            NextLookSection(hub: hub)
            CardSection(title: "Appearance") {
                CardRow(label: "Theme") {
                    Segmented(options: [("system", "System"), ("light", "Light"), ("dark", "Dark")], selection: $theme)
                }
                CardRow(label: "Reduce motion", detail: "Cards and messages appear without moving. System follows the iPad's setting.") {
                    Segmented(options: AppearanceWords.motions, selection: Binding(get: { AppearanceWords.motion(motion, legacy: legacyReduce) }, set: { motion = $0 }))
                        .accessibilityIdentifier("setting-motion")
                }
                CardRow(label: "Show pictures from tools", detail: "Screenshots and pictures a tool returned, as thumbnails under its work. Pictures shared with you always show.") {
                    Toggle("Show pictures from tools", isOn: $toolPictures).labelsHidden().tint(Tone.signal)
                }
                CardRow(label: "Show generation speed", detail: "Tokens per second while a reply streams, and the exact figure under a finished reply.") {
                    Toggle("Show generation speed", isOn: $showSpeed).labelsHidden().tint(Tone.signal)
                        .accessibilityIdentifier("setting-speed")
                }
                CardRow(label: "Draw diagrams in chat", detail: "Mermaid diagrams and SVG pictures in a reply draw as pictures. Off shows their code.") {
                    Toggle("Draw diagrams in chat", isOn: $diagrams).labelsHidden().tint(Tone.signal)
                        .accessibilityIdentifier("setting-diagrams")
                }
                AppearanceRows(textSize: $textSize, density: $density, logos: $logos)
            }
            CardSection(title: "Every device") { nameRow }
            CardSection(title: "Modes", note: "Chat, Assistant and Code are always on. Off hides a mode from the sidebar and menus on every device; what you made in it still opens.") {
                ForEach(AppearanceWords.modes, id: \.key) { m in
                    CardRow(label: m.label, detail: m.line) {
                        Toggle(m.label, isOn: Binding(get: { me?.modeOn(m.key) ?? true }, set: { v in Task { await setMode(m.key, v) } }))
                            .labelsHidden().tint(Tone.signal)
                            .accessibilityIdentifier("mode-\(m.key)")
                    }
                }
            }
            CardSection(title: "This device", note: notifyDenied ? "iOS has notifications off for Conclave. Turn them on in the Settings app, Notifications, Conclave." : nil) {
                CardRow(label: "Notify on this device", detail: "Approvals, questions and failed turns, while Conclave is open on another chat or page. A free Apple ID cannot get push, so the Inbox keeps the rest.") {
                    Toggle("Notify on this device", isOn: Binding(get: { notify }, set: { on in
                        guard on else { notify = false; return }
                        Task { let ok = await DeviceNotices.shared.requestPermission(); notify = ok; notifyDenied = !ok }
                    })).labelsHidden().tint(Tone.signal)
                }
                CardRow(label: "Send a test", detail: tested ? "Sent. It shows as a banner, or in Notification Center." : "A banner as the hub's would look.") {
                    Button("Send a test") { Task { let ok = await DeviceNotices.shared.sendTest(); tested = ok; notifyDenied = !ok } }
                        .buttonStyle(CVButton(look: .outline, height: 28))
                        .accessibilityIdentifier("notify-test")
                }
            }
            CardSection(title: "Privacy", note: "The hub token is kept in the iOS Keychain on this device only and is never in a backup.") {
                CardRow(label: "Lock with Face ID", detail: PrivacyCover.canLock ? "Ask for Face ID, Touch ID or the passcode when you come back to the app." : "Set a passcode on this device first.") {
                    Toggle("Lock with Face ID", isOn: $lock).labelsHidden().tint(Tone.signal).disabled(!PrivacyCover.canLock && !lock)
                }
                CardRow(label: "Hide content", detail: "Blank the app in the app switcher.") {
                    Toggle("Hide content", isOn: $hide).labelsHidden().tint(Tone.signal)
                }
            }
            CardSection(title: "About") {
                CardRow("App version", AppLogs.version)
                CardRow("Hub version", info?.version.isEmpty == false ? info!.version : "…")
                if me?.isMember == false {
                    link("Hub updates", "The newest release, Update now, and automatic updates", .updates)
                    link("Backup and restore", "The hub's settings, memory and sessions as one file", .backup)
                    link("Logs", "The hub's log files, errors, debug lines and Download logs", .logs)
                }
                CardRow(label: "Updates", detail: "SideStore updates the app from the Conclave source.") {
                    Link("Check for updates", destination: Self.releaseURL).font(.sans(13, .medium)).foregroundStyle(Tone.signal)
                }
                CardRow(label: "SideStore source") {
                    Button {
                        UIPasteboard.general.string = Self.sourceURL
                    } label: {
                        Text("Copy").font(.sans(13, .medium))
                    }
                    .buttonStyle(CVButton(look: .outline, height: 28))
                }
            }
            if let saved { Text(saved).font(.sans(12.5)).foregroundStyle(Tone.fg2) }
            if let error { Text(error).font(.sans(12.5)).foregroundStyle(Tone.fault) }
        }
        .task {
            await hub.loadModels()
            await hub.loadAccount()
            usage = try? await hub.client.myUsage()
            await loadLater()
        }
        .onChange(of: avatarItem) { _, item in
            guard let item else { return }
            avatarItem = nil
            Task {
                await account("picture", done: "Picture saved.") {
                    guard let raw = try await item.loadTransferable(type: Data.self) else { throw ProfileWords.ProfileError.unreadable }
                    // HEIC, a big PNG: a JPEG of 512 px off the main thread, under the hub's 512 KB
                    let jpeg = try await Task.detached { try ProfileWords.avatarJPEG(raw) }.value
                    _ = try await hub.client.setAvatar(jpeg)
                }
            }
        }
        .refreshable { await hub.loadAccount() }
        .fullScreenCover(isPresented: $setupAgain) { SetupView(hub: hub) { setupAgain = false } }
        .confirmationDialog("Sign out of this hub?", isPresented: $confirmForget, titleVisibility: .visible) {
            Button("Sign out", role: .destructive) { Task { await model.signOut() } }
        } message: {
            Text("The hub stops accepting this device's token and the app forgets the hub. Chats stay on the hub.")
        }
    }

    private func pictureRow(_ m: Me) -> some View {
        // PhotosPicker's label closure is Sendable: the word is worked out here, on the main actor
        let word = busy == "picture" ? "Saving" : m.avatarVersion == nil ? "Upload" : "Change"
        return CardRow(label: "Picture", detail: "People on this hub see it. Any picture works; the app makes it small.") {
            HStack(spacing: 8) {
                PersonInitial(name: account.name, size: 32, picture: PeopleControl.picture(hub, m.id, m.avatarVersion))
                PhotosPicker(selection: $avatarItem, matching: .images) {
                    Text(word).font(.sans(13, .medium))
                }
                .buttonStyle(CVButton(look: .outline, height: 28)).disabled(busy != nil)
                .accessibilityIdentifier("avatar-pick")
                if m.avatarVersion != nil {
                    Button("Remove") { Task { await account("picture", done: "Picture removed.") { try await hub.client.removeAvatar() } } }
                        .buttonStyle(CVButton(look: .quietFault, height: 28)).disabled(busy != nil)
                }
            }
        }
    }

    /// A member's own password (PUT /api/auth/password); the owner's is in Remote access, with the hub token.
    private var passwordRow: some View {
        CardRow(label: "Password", detail: "At least \(InviteLink.minPassword) characters. Your other apps stay signed in.") {
            HStack(spacing: 8) {
                SecureField("New password", text: $password)
                    .font(.sans(14)).textContentType(.newPassword).frame(maxWidth: 180)
                    .accessibilityIdentifier("member-password")
                Button(busy == "password" ? "Saving" : "Change") {
                    Task { await account("password", done: "Password changed.") { _ = try await hub.client.setHubPassword(password); password = "" } }
                }
                .buttonStyle(CVButton(look: .solid, height: 28))
                .disabled(password.count < InviteLink.minPassword || busy != nil)
            }
        }
    }

    /// One account change: busy while it runs, the account read again after, its line or the hub's words.
    private func account(_ what: String, done: String, _ run: () async throws -> Void) async {
        busy = what
        defer { busy = nil }
        do {
            try await run()
            await hub.loadAccount()
            saved = done
            error = nil
        } catch {
            saved = nil
            self.error = "Could not save. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }

    private var me: Me? { hub.me }
    private var info: HubInfo? { hub.info }
    private var account: AccountLabel { AccountLabel.of(me, uiName: hub.uiName, hubName: info?.name ?? "") }

    private var modelMenu: some View {
        let current = me?.preferences.defaultModel
        return Menu {
            Button("Hub default") { Task { await set(nil) } }
            ForEach(hub.models.filter { $0.enabled && $0.configured }, id: \.provider) { g in
                Section(g.name.isEmpty ? g.provider : g.name) {
                    ForEach(g.models) { m in
                        Button { Task { await set(m.ref) } } label: {
                            if m.ref == current { Label(m.name, systemImage: "checkmark") } else { Text(m.name) }
                        }
                    }
                }
            }
        } label: {
            HStack(spacing: 6) {
                Text(current.map { ref in hub.models.flatMap(\.models).first { $0.ref == ref }?.name ?? ModelRefs.displayName(ref) } ?? "Hub default")
                    .font(.sans(13, .medium)).foregroundStyle(Tone.fg).lineLimit(1)
                Image(systemName: "chevron.up.chevron.down").font(.system(size: 10, weight: .semibold)).foregroundStyle(Tone.fg3)
            }
            .padding(.horizontal, 10).frame(height: 28)
            .panel(.clear, radius: Radius.r2, border: Tone.rule2)
        }
        .accessibilityIdentifier("default-model")
    }

    private var laterSection: some View {
        CardSection(title: "Set up later") {
            ForEach(later, id: \.step.id) { row in
                CardRow(label: row.step.name, detail: row.done ? row.step.line + ". Set up." : row.step.line) {
                    // Defaults and Notifications live on this page
                    if SetupLater.page(row.step.id) != .settings {
                        Button(row.done ? "Change" : "Set up") { open(SetupLater.page(row.step.id)) }
                            .buttonStyle(CVButton(look: .outline, height: 28))
                            .accessibilityIdentifier("settings-later-" + row.step.id)
                    }
                }
            }
        }
    }

    private func loadLater() async {
        guard me?.isMember == false, let config = try? await hub.client.hubConfig() else { return }
        let facts = await SetupLater.facts(hub, config)
        later = Setup.later.map { ($0, Setup.laterDone($0.id, facts, config: config)) }
    }

    private func link(_ label: String, _ detail: String, _ to: SidePage) -> some View {
        Button { open(to) } label: {
            CardRow(label: label, detail: detail) { Image(systemName: "chevron.right").font(.system(size: 12, weight: .semibold)).foregroundStyle(Tone.fg3) }
                .contentShape(Rectangle())
        }
        .buttonStyle(QuietPress(radius: 0))
        .accessibilityIdentifier("settings-\(to.rawValue)")
    }

    /// The owner's name is the hub's ui.name (web NameRow); a member's greeting is their display name.
    @ViewBuilder private var nameRow: some View {
        if me?.isMember == true {
            CardRow("Your name", me?.personName ?? "Not set")
        } else {
            let saved = hub.uiName ?? ""
            let text = Binding(get: { name ?? saved }, set: { name = $0 })
            CardRow(label: "Your name", detail: "The Chat page greets you by it. Leave it empty for no name.") {
                HStack(spacing: 8) {
                    TextField("Kai", text: text)
                        .font(.sans(14)).multilineTextAlignment(.trailing).textContentType(.name)
                        .frame(maxWidth: 180).onSubmit { Task { await saveName() } }
                        .accessibilityIdentifier("ui-name")
                    if let name, name.trimmingCharacters(in: .whitespaces) != saved.trimmingCharacters(in: .whitespaces) {
                        Button("Save") { Task { await saveName() } }.buttonStyle(CVButton(look: .solid, height: 28))
                    }
                }
            }
        }
    }

    private func saveName() async {
        guard let name else { return }
        let trimmed = String(name.trimmingCharacters(in: .whitespaces).prefix(60))
        do {
            try await hub.client.patchConfig(.object(["ui": .object(["name": .string(trimmed)])]))
            await hub.loadAccount()
            self.name = nil
            error = nil
        } catch {
            self.error = "Could not save. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }

    /// On screen at once, then on the hub; the account is read back after (web saveModes).
    private func setMode(_ key: String, _ on: Bool) async {
        guard var m = me else { return }
        var modes = ModesPreference(security: m.modeOn("security"), canvas: m.modeOn("canvas"), meetings: m.modeOn("meetings"))
        switch key {
        case "security": modes.security = on
        case "canvas": modes.canvas = on
        default: modes.meetings = on
        }
        m.preferences.modes = modes
        hub.setMe(m)
        do {
            try await hub.client.updateMe(["modes": .object([key: .bool(on)])])
            error = nil
        } catch {
            self.error = "Could not save. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
        if let fresh = try? await hub.client.me() { hub.setMe(fresh) }
    }

    private func set(_ ref: String?) async {
        do {
            try await hub.client.setDefaultModel(ref)
            hub.setMe(try await hub.client.me())
            error = nil
        } catch {
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }
}
