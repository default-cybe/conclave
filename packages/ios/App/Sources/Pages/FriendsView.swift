import ConclaveKit
import SwiftUI
import VisionKit

/// Friends (Android FriendsScreen and FriendScreen, web features/friends): other people's Conclave
/// hubs this one trades signed, sealed notes with. Requests to answer first, then friends with their
/// state. A friend opens their notes, a note box, the safety code to compare, and Remove. Add makes a
/// one-time link to send, or uses a link a friend sent, or asks a hub by its address. Under them the
/// shared projects, each opening its page here.
struct FriendsView: View {
    let hub: HubModel
    /// Opens the Shares page.
    let shares: () -> Void
    /// Opens Settings > Remote access, from the line that says friends cannot reach this hub.
    var remote: () -> Void = {}
    /// Opens a session.
    let open: (String) -> Void
    @State private var list: [Friend]?
    @State private var projects: [SharedProject] = []
    /// The shared project whose page shows.
    @State private var project: String?
    @State private var sharing = false
    @State private var seeded = false
    @State private var error: String?
    @State private var shown: Friend?
    @State private var adding = false
    @State private var line: String?
    @State private var reach: FriendReachability?
    /// The blocked friend whose new key the owner is about to confirm, or remove.
    @State private var confirming: Friend?
    @State private var removingFriend: Friend?

    var body: some View {
        if let id = project {
            SharedProjectPage(hub: hub, id: id, back: { project = nil }, open: open, shares: shares)
        } else {
            page
        }
    }

    private var page: some View {
        Page(title: "Friends", sub: "Other people's hubs you trade notes and shares with") {
            HStack(spacing: 8) {
                Button("Shares") { shares() }.buttonStyle(CVButton(look: .outline, height: 32)).accessibilityIdentifier("open-shares")
                Button("Add") { adding = true }.buttonStyle(CVButton(look: .solid, height: 32)).accessibilityIdentifier("add-friend")
            }
        } content: {
            if let error { ErrorBox(message: error) { Task { await load() } } }
            if let line { Text(line).font(.sans(12.5)).foregroundStyle(Tone.fg2) }
            if let reach { reachLine(reach) }
            if let list {
                let ordered = FriendWords.ordered(list)
                CardSection(title: "Friends", note: "Notes are signed by each hub and sealed for the other. Compare the safety code once, by voice or in person.") {
                    if ordered.isEmpty { EmptyLine(text: "No friends yet. Add makes a link to send to a friend.") }
                    ForEach(ordered) { f in row(f) }
                }
                SharedProjectsSection(list: projects, openProject: { project = $0 }) { sharing = true }
            } else if error == nil {
                LoadingLine()
            }
        }
        .refreshable { await load() }
        .task(id: hub.openSharedProject) { await load() }
        .sheet(isPresented: $sharing) { ShareProjectSheet(hub: hub) { project = $0 } }
        .sheet(item: $shown) { f in FriendSheet(hub: hub, friend: f) { Task { await load() } } }
        .sheet(isPresented: $adding) { AddFriendSheet(hub: hub) { Task { await load() } } }
        .alert("Take \(confirming?.name ?? "their")'s new key?", isPresented: Binding(get: { confirming != nil }, set: { if !$0 { confirming = nil } }), presenting: confirming) { f in
            Button("Confirm new key") { Task { await act("Took \(f.name)'s new key. Compare the new safety code with them.") { _ = try await hub.client.confirmFriendKey(f.id) } } }
            Button("Cancel", role: .cancel) {}
        } message: { f in
            Text("Only if \(f.name) told you they set their hub up again. What waits for them is sealed for the new key, and the safety code changes: compare the new one with \(f.name).")
        }
        .alert("Remove \(removingFriend?.name ?? "this friend")?", isPresented: Binding(get: { removingFriend != nil }, set: { if !$0 { removingFriend = nil } }), presenting: removingFriend) { f in
            Button("Remove", role: .destructive) { Task { await act("Removed \(f.name).") { try await hub.client.removeFriend(f.id) } } }
            Button("Cancel", role: .cancel) {}
        } message: { f in
            Text("\(f.name)'s hub is asked to stop too, and what waits to go to them is cancelled. Nothing more goes either way. Notes you have stay here.")
        }
    }

    /// Can friends reach this hub (web friends parts.tsx ReachLine): one quiet line when they can,
    /// a warning with Open Remote access when they cannot.
    @ViewBuilder private func reachLine(_ r: FriendReachability) -> some View {
        let w = FriendWords.reach(r)
        if w.ok {
            Text([w.title, w.detail].compactMap { $0 }.joined(separator: " ")).font(.sans(13)).foregroundStyle(Tone.fg2)
                .fixedSize(horizontal: false, vertical: true)
        } else {
            VStack(alignment: .leading, spacing: 4) {
                reachTitle(w.title, w.why)
                if let d = w.detail { Text(d).font(.sans(13)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true) }
                Button("Open Remote access") { remote() }.font(.sans(13.5, .medium)).foregroundStyle(Tone.signal)
                    .padding(.top, 2).accessibilityIdentifier("friends-open-remote")
            }
            .accessibilityElement(children: .contain).accessibilityIdentifier("friends-reach")
        }
    }

    private func reachTitle(_ title: String, _ why: String?) -> some View {
        let t = Text(title).foregroundColor(Tone.warn)
        let w = Text(why.map { " " + $0 } ?? "").foregroundColor(Tone.fg)
        return (t + w).font(.sans(15)).fixedSize(horizontal: false, vertical: true)
    }

    /// A friend's hub answered with a key its old key did not sign (web parts.tsx KeyChange): nothing
    /// moves until the owner confirms the new key, after asking the friend, or removes the friend.
    private func keyChange(_ f: Friend) -> some View {
        let name = f.name.isEmpty ? "This friend" : f.name
        let why = f.blockedReason ?? "\(name)'s hub answers with a new key its old key did not sign. Nothing is sent or taken until you confirm it."
        return VStack(alignment: .leading, spacing: 6) {
            Text("\(name)'s hub has a new key").font(.sans(14, .semibold)).foregroundStyle(Tone.fault)
            Text("\(why) Ask \(name) if they set their hub up again. If they did not, someone else may hold the address.")
                .font(.sans(13)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
            keys(f)
            HStack(spacing: 8) {
                Button("Confirm new key") { confirming = f }.buttonStyle(CVButton(look: .outline, height: 32))
                    .accessibilityIdentifier("friend-confirm-key:\(f.id)")
                Button("Remove \(name)") { removingFriend = f }.buttonStyle(CVButton(look: .quietFault, height: 32))
            }
            .padding(.top, 4)
        }
        .padding(.leading, 12)
        .overlay(alignment: .leading) { Rectangle().fill(Tone.fault).frame(width: 2) }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .accessibilityElement(children: .contain).accessibilityIdentifier("friend-key:\(f.id)")
    }

    private func keys(_ f: Friend) -> some View {
        Grid(alignment: .leading, horizontalSpacing: 12, verticalSpacing: 2) {
            GridRow {
                Text("Old key").foregroundStyle(Tone.fg3)
                Text(FriendWords.shortKey(f.fingerprint)).font(.mono(12)).foregroundStyle(Tone.fg2)
            }
            if let p = f.pendingFingerprint {
                GridRow {
                    Text("New key").foregroundStyle(Tone.fg3)
                    Text(FriendWords.shortKey(p)).font(.mono(12)).foregroundStyle(Tone.fg)
                }
            }
        }
        .font(.sans(12))
    }

    @ViewBuilder private func row(_ f: Friend) -> some View {
        if f.status == "blocked" { keyChange(f) } else { plainRow(f) }
    }

    private func plainRow(_ f: Friend) -> some View {
        let st = FriendWords.state(f)
        return HStack(spacing: 10) {
            Button { if f.status == "active" { shown = f } } label: {
                VStack(alignment: .leading, spacing: 3) {
                    Text(f.name.isEmpty ? "A hub" : f.name).font(.sans(14, .medium)).foregroundStyle(Tone.fg)
                    Text([st.0, f.unread.flatMap { $0 > 0 ? "\($0) new" : nil }, f.lastError].compactMap { $0 }.joined(separator: ". "))
                        .font(.sans(12)).foregroundStyle(meetingTone(st.1)).lineLimit(2)
                }
                .frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            if f.asked {
                Button("Accept") { Task { await act("\(f.name) is a friend now.") { _ = try await hub.client.acceptFriend(f.id) } } }.buttonStyle(CVButton(look: .solid, height: 32))
                Button("Decline") { Task { await act("Declined.") { try await hub.client.declineFriend(f.id) } } }.buttonStyle(CVButton(look: .quiet, height: 32))
            } else if f.status == "active" {
                Image(systemName: "chevron.right").font(.system(size: 12, weight: .semibold)).foregroundStyle(Tone.fg3)
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
    }

    private func act(_ ok: String, _ op: () async throws -> Void) async {
        do { try await op(); line = ok; await load() } catch { line = "That did not work. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription) }
    }

    private func load() async {
        do {
            list = try await hub.client.friends()
            // a hub from before shared projects answers 404: none
            projects = (try? await hub.client.sharedProjects()) ?? []
            reach = try? await hub.client.friendReachability()
            error = nil
            if let p = hub.openSharedProject { project = p; hub.openSharedProject = nil }
            #if DEBUG
            // CI shots open a project's page with `-openProject <id>`
            if !seeded, let p = UserDefaults.standard.string(forKey: "openProject") { project = p }
            seeded = true
            #endif
        } catch {
            if error is CancellationError { return }
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }
}

/// One friend: notes both ways, newest last, a box to send one, the safety code and Remove.
private struct FriendSheet: View {
    let hub: HubModel
    @State var friend: Friend
    let changed: () -> Void
    @State private var notes: [(Int64, String, Bool)] = []
    @State private var draft = ""
    @State private var line: String?
    @State private var removing = false
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    CardSection(title: "Safety code", note: "Read it to them. When theirs matches, mark it verified.") {
                        CardRow(label: friend.safetyCode.isEmpty ? "No code yet" : friend.safetyCode, detail: friend.verified ? "Verified" : "Not verified") {
                            Toggle("Verified", isOn: Binding(get: { friend.verified }, set: { v in Task { await verify(v) } })).labelsHidden().tint(Tone.signal)
                        }
                    }
                    if let line { Text(line).font(.sans(12.5)).foregroundStyle(Tone.fg2) }
                    if notes.isEmpty { EmptyLine(text: "No notes yet.") }
                    ForEach(Array(notes.enumerated()), id: \.offset) { _, n in
                        Text(n.1).font(.sans(14)).foregroundStyle(Tone.fg)
                            .padding(.horizontal, 12).padding(.vertical, 8)
                            .panel(n.2 ? Tone.surface2 : Tone.raise, radius: Radius.r3, border: Tone.rule)
                            .frame(maxWidth: .infinity, alignment: n.2 ? .trailing : .leading)
                    }
                    HStack(spacing: 8) {
                        TextField("A note to \(friend.name)", text: $draft, axis: .vertical).font(.sans(14)).lineLimit(1...4)
                            .padding(.horizontal, 12).padding(.vertical, 8).panel(Tone.sunk, radius: Radius.r2, border: Tone.rule2)
                        Button("Send") { Task { await send() } }.buttonStyle(CVButton(look: .solid, height: 36))
                            .disabled(draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    }
                }
                .padding(20)
            }
            .background(Tone.bg)
            .navigationTitle(friend.name.isEmpty ? "Friend" : friend.name).navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
                ToolbarItem(placement: .destructiveAction) { Button("Remove", role: .destructive) { removing = true } }
            }
            .alert("Remove \(friend.name)?", isPresented: $removing) {
                Button("Remove", role: .destructive) { Task { await remove() } }
                Button("Cancel", role: .cancel) {}
            } message: { Text("Their hub can no longer send you notes or shares. You can ask again later.") }
        }
        .task { await loadNotes() }
    }

    private func loadNotes() async {
        let inbox = (try? await hub.client.friendInbox(friend.id)) ?? []
        let outbox = (try? await hub.client.friendOutbox(friend.id)) ?? []
        notes = (inbox.compactMap { i in i.text.map { (i.receivedAt, $0, false) } } + outbox.compactMap { o in o.text.map { (o.createdAt, $0, true) } })
            .sorted { $0.0 < $1.0 }
    }

    private func send() async {
        let t = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        do {
            _ = try await hub.client.sendFriendNote(friend.id, text: t)
            draft = ""
            await loadNotes()
        } catch { line = "Not sent. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription) }
    }

    private func verify(_ v: Bool) async {
        do { friend = try await hub.client.verifyFriend(friend.id, v); changed() } catch { line = error.localizedDescription }
    }

    private func remove() async {
        do { try await hub.client.removeFriend(friend.id); changed(); dismiss() } catch { line = "Could not remove. " + error.localizedDescription }
    }
}

/// Add a friend: by their hub's address (web AddByAddress), a one-time link to send them, or the link
/// they sent. Then your own address for friends, and whether hubs that know only it may ask.
private struct AddFriendSheet: View {
    let hub: HubModel
    let added: () -> Void
    @State private var invite: FriendInvite?
    @State private var link = ""
    @State private var line: String?
    @State private var address = ""
    @State private var email = ""
    @State private var name = ""
    @State private var checking = false
    @State private var result: AddFriendResult?
    @State private var settings: FriendSettings?
    /// The camera reading a friend's invite code (web QrScan in UseLinkRow).
    @State private var scanning = false
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("https://hub.example.com", text: $address).font(.mono(13)).keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                        .accessibilityIdentifier("friend-address")
                    TextField("Their email (optional)", text: $email).keyboardType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled()
                    TextField("Their name (optional)", text: $name)
                    Button(checking ? "Checking" : "Send request") { Task { await byAddress() } }
                        .disabled(checking || address.trimmingCharacters(in: .whitespaces).isEmpty)
                    if let result { resultView(result) }
                } header: { Text("Add by address") } footer: {
                    Text("Their hub's address and, if you like, their email. The request lands in their Inbox, and they accept or decline it. Only your hub's name and address go with it. The email stays on your hub.")
                }
                Section {
                    if let invite {
                        // web InvitePanel: the link as a QR code for a friend to scan, white behind it in dark too
                        if let img = PairSheet.qr(invite.link) {
                            Image(uiImage: img).interpolation(.none).resizable().scaledToFit()
                                .frame(width: 200, height: 200).padding(16)
                                .background(Color.white, in: RoundedRectangle(cornerRadius: Radius.r2))
                                .frame(maxWidth: .infinity)
                                .accessibilityLabel("QR code of the invite link")
                                .accessibilityIdentifier("friend-qr")
                        }
                        Text("Send it to one person, or let them scan the code.").font(.sans(12.5)).foregroundStyle(Tone.fg3)
                        Text(invite.link).font(.mono(12)).textSelection(.enabled)
                        ShareLink(item: invite.link) { Label("Send the link", systemImage: "square.and.arrow.up") }
                        if let w = invite.warning { Text(w).foregroundStyle(Tone.warn) }
                    } else {
                        Button("Make a link") { Task { await make() } }
                    }
                } header: { Text("Your link") } footer: { Text("Good for 24 hours and for one friend.") }
                Section {
                    TextField("conclave://friend?...", text: $link).font(.mono(13)).textInputAutocapitalization(.never).autocorrectionDisabled()
                    Button("Ask to be friends") { Task { await accept() } }.disabled(!FriendWords.linkOK(link))
                    Button("Scan QR code") {
                        if DataScannerViewController.isSupported && DataScannerViewController.isAvailable { scanning = true }
                        else { line = "There is no camera this page can use here. Paste the link your friend sent instead." }
                    }
                    .accessibilityIdentifier("friend-scan")
                } header: { Text("A link a friend sent") }
                if let settings {
                    Section {
                        Toggle("Requests by address", isOn: Binding(get: { settings.requestsByAddress }, set: { v in Task { await setByAddress(v) } })).tint(Tone.signal)
                        if let a = settings.address {
                            HStack {
                                Text(a).font(.mono(12.5)).textSelection(.enabled).lineLimit(1)
                                Spacer()
                                Button("Copy") { UIPasteboard.general.string = a }
                            }
                        }
                    } header: { Text("Your hub") } footer: {
                        Text(settings.requestsByAddress ? "Hubs that know your address can ask to be friends. Each request waits for you; a few an hour at most." : "Off: friends need an invite from you.")
                    }
                }
                if let line { Text(line).foregroundStyle(Tone.fg2) }
            }
            .task { settings = try? await hub.client.friendSettings() }
            .sheet(isPresented: $scanning) {
                NavigationStack {
                    QRScanner { code in
                        scanning = false
                        let t = code.trimmingCharacters(in: .whitespacesAndNewlines)
                        if FriendWords.linkOK(t) { link = t; line = nil } else { line = "That is not a Conclave friend invite." }
                    }
                    .ignoresSafeArea()
                    .safeAreaInset(edge: .bottom) {
                        Text("Point the camera at the code in your friend's Settings, Friends.")
                            .font(.sans(14)).foregroundStyle(.white).padding(12)
                            .background(.black.opacity(0.6), in: Capsule()).padding(.bottom, 24)
                    }
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) { Button("Paste the link instead") { scanning = false } }
                    }
                }
            }
            .navigationTitle("Add a friend").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
    }

    @ViewBuilder private func resultView(_ r: AddFriendResult) -> some View {
        if r.sent, let f = r.friend {
            let active = f.status == "active"
            Text(active ? "You are friends. They had asked you too." : "Request sent. It waits in their Inbox until they accept.").foregroundStyle(Tone.ok)
            if !f.safetyCode.isEmpty {
                LabeledContent("Safety code to compare") { Text(f.safetyCode).font(.mono(12.5)) }
            }
        } else {
            Text("Not sent. " + (r.reason ?? "")).foregroundStyle(Tone.warn)
            if let m = r.mailto, m.lowercased().hasPrefix("mailto:"), let url = URL(string: m), let link = r.inviteLink {
                Link("Email them an invite", destination: url)
                Button("Copy the invite") { UIPasteboard.general.string = link }
            } else {
                Text("Add their email to get an invite you can mail them, or make a link below.").font(.sans(12)).foregroundStyle(Tone.fg3)
            }
        }
    }

    private func byAddress() async {
        checking = true
        result = nil
        do {
            let r = try await hub.client.addFriendByAddress(address: address.trimmingCharacters(in: .whitespaces), email: email.trimmingCharacters(in: .whitespaces), name: name.trimmingCharacters(in: .whitespaces))
            result = r
            if r.sent {
                address = ""
                name = ""
                added()
            }
        } catch { line = "That did not work. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription) }
        checking = false
    }

    private func setByAddress(_ on: Bool) async {
        do { settings = try await hub.client.setFriendSettings(requestsByAddress: on) } catch { line = "Not saved. " + error.localizedDescription }
    }

    private func make() async {
        do { invite = try await hub.client.createFriendInvite() } catch { line = "No link. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription) }
    }

    private func accept() async {
        do {
            let f = try await hub.client.acceptFriendInvite(link)
            line = "Asked \(f.name.isEmpty ? "their hub" : f.name). They see it on their hub."
            link = ""
            added()
        } catch { line = "That did not work. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription) }
    }
}
