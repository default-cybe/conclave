import ConclaveKit
import SwiftUI

/// Chats with more than one person (web features/chat/shared.tsx). The header's pill shows the
/// people's initials and count and opens the list: the owner sets each person's access (Viewer or
/// Participant) and "Sees earlier messages", and removes them; anyone but the owner can leave.
struct PeopleControl: View {
    let chat: ChatModel
    let hub: HubModel
    let session: Session
    var leave: () -> Void
    @State private var open = false
    @State private var adding = false
    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        let shown = SharedChats.shown(chat.people ?? [])
        if !shown.isEmpty {
            Button { open = true } label: {
                HStack(spacing: 6) {
                    HStack(spacing: -6) {
                        ForEach(shown.prefix(3)) { r in PersonInitial(name: r.name, size: 20, picture: Self.picture(hub, r.accountId, r.avatarVersion)) }
                    }
                    Text("\(shown.count + 1)").font(.sans(12)).monospacedDigit().foregroundStyle(Tone.fg3)
                }
                .padding(.horizontal, 6).frame(height: 32).contentShape(Rectangle())
            }
            .buttonStyle(QuietPress())
            .accessibilityLabel("People in this chat, \(shown.count + 1)")
            .accessibilityIdentifier("chat-people")
            // a popover on iPad; iOS shows it as a sheet on a phone
            .popover(isPresented: $open) {
                PeopleList(hub: hub, session: session, add: { open = false; adding = true }, leave: { open = false; leave() })
                    .frame(minWidth: 340, minHeight: 280)
                    .presentationDetents([.medium, .large])
            }
            .sheet(isPresented: $adding) { AddPeopleSheet(hub: hub, session: session) }
            #if DEBUG
            .task { if ProcessInfo.processInfo.arguments.contains("-openPeople") { try? await Task.sleep(for: .seconds(1)); open = true } }
            #endif
        }
    }
}

/// The list in a sheet: the guest's session menu opens it.
struct PeopleSheet: View {
    let hub: HubModel
    let session: Session
    var leave: () -> Void = {}
    @State private var adding = false
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            PeopleList(hub: hub, session: session, add: { adding = true }, leave: { dismiss(); leave() })
                .navigationTitle("People in this chat")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } } }
        }
        .presentationDetents([.medium, .large])
        .sheet(isPresented: $adding) { AddPeopleSheet(hub: hub, session: session) }
    }
}

/// A person's initial in a ringed circle (web Avatar's fallback).
extension PeopleControl {
    /// The picture to load, when the account has one (web useAvatar: nothing without a version).
    static func picture(_ hub: HubModel, _ accountId: String, _ version: Int?) -> PersonInitial.Picture? {
        version.map { PersonInitial.Picture(client: hub.client, accountId: accountId, version: $0) }
    }
}

/// A person's profile picture (GET /api/avatars), or their initial until it loads or when they have none.
struct PersonInitial: View {
    struct Picture {
        let client: ConclaveClient
        let accountId: String
        let version: Int
        var key: String { "\(accountId):\(version)" }
    }

    let name: String
    var size: CGFloat = 24
    var picture: Picture? = nil
    @State private var image: UIImage?
    /// One fetch per account and version for the app's life, as web keeps them.
    @MainActor private static var cache: [String: UIImage] = [:]

    var body: some View {
        ZStack {
            if let image {
                Image(uiImage: image).resizable().scaledToFill()
            } else {
                Text(name.trimmingCharacters(in: .whitespaces).prefix(1).uppercased())
                    .font(.sans(size * 0.45, .medium)).foregroundStyle(Tone.fg2)
            }
        }
        .frame(width: size, height: size)
        .background(Tone.sunk)
        .clipShape(Circle())
        .overlay(Circle().strokeBorder(Tone.rule2))
        .accessibilityHidden(true)
        .task(id: picture?.key) { await load() }
    }

    @MainActor private func load() async {
        guard let p = picture else { image = nil; return }
        if let hit = Self.cache[p.key] { image = hit; return }
        guard let data = try? await p.client.avatar(p.accountId, version: p.version), let ui = UIImage(data: data) else { return }
        Self.cache[p.key] = ui
        image = ui
    }
}

/// The owner first (not a participant row), then each person; the owner's controls under their rows,
/// then Add people… for the owner or Leave this chat… for anyone else.
private struct PeopleList: View {
    let hub: HubModel
    let session: Session
    let add: () -> Void
    let leave: () -> Void
    @State private var rows: [ChatParticipant]?
    @State private var removing: ChatParticipant?
    @State private var error: String?

    var body: some View {
        let shown = SharedChats.shown(rows ?? [])
        let ownerView = SharedChats.mine(shown, meId: hub.me?.id) == nil
        let owner = ownerView ? "You" : (hub.sharedCards[session.id]?.owner ?? "Owner")
        ScrollView {
            VStack(alignment: .leading, spacing: 4) {
                personRow(owner, "Owner")
                ForEach(shown) { r in
                    VStack(alignment: .leading, spacing: 6) {
                        personRow(r.name + (r.accountId == hub.me?.id ? " (you)" : ""), SharedChats.line(r), picture: PeopleControl.picture(hub, r.accountId, r.avatarVersion))
                        if ownerView { controls(r) }
                    }
                }
                if let error { Text(error).font(.sans(12.5)).foregroundStyle(Tone.fault) }
                Rectangle().fill(Tone.rule).frame(height: 1).padding(.vertical, 6)
                if ownerView {
                    Button("Add people…", action: add).buttonStyle(CVButton(look: .outline, height: 32))
                        .accessibilityIdentifier("people-add")
                } else {
                    Button("Leave this chat…", action: leave).buttonStyle(CVButton(look: .quietFault, height: 32))
                }
            }
            .padding(14)
        }
        .background(Tone.raise)
        .task(id: hub.peopleTick) { rows = (try? await hub.client.chatParticipants(session.id)) ?? rows ?? [] }
        .confirmationDialog(removeTitle, isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }), titleVisibility: .visible, presenting: removing) { r in
            Button(r.state == "invited" ? "Cancel invite" : "Remove", role: .destructive) { change { try await hub.client.removeChatParticipant(session.id, r.accountId) } }
        } message: { r in
            Text(r.state == "invited" ? "The invite goes away. You can invite them again later." : "Their messages stay, with their name. They cannot rejoin without a new invite.")
        }
    }

    private var removeTitle: String {
        guard let r = removing else { return "" }
        return r.state == "invited" ? "Cancel \(r.name)'s invite?" : "Remove \(r.name) from this chat?"
    }

    private func personRow(_ name: String, _ line: String, picture: PersonInitial.Picture? = nil) -> some View {
        HStack(spacing: 10) {
            PersonInitial(name: name, picture: picture)
            VStack(alignment: .leading, spacing: 1) {
                Text(name).font(.sans(14)).foregroundStyle(Tone.fg).lineLimit(1)
                Text(line).font(.sans(12.5)).foregroundStyle(Tone.fg3)
            }
            Spacer(minLength: 0)
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine)
    }

    /// Access, earlier messages and Remove, for the owner; an invite has Cancel invite only.
    @ViewBuilder private func controls(_ r: ChatParticipant) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            if r.state == "active" {
                Picker("Access for \(r.name)", selection: Binding(get: { r.access }, set: { v in change { try await hub.client.updateChatParticipant(session.id, r.accountId, access: v) } })) {
                    Text("Viewer").tag("viewer")
                    Text("Participant").tag("participant")
                }
                .pickerStyle(.segmented)
                Toggle("Sees earlier messages", isOn: Binding(get: { r.history == "all" }, set: { v in change { try await hub.client.updateChatParticipant(session.id, r.accountId, history: v ? "all" : "joined") } }))
                    .font(.sans(13)).tint(Tone.signal)
            }
            Button(r.state == "invited" ? "Cancel invite…" : "Remove…") { removing = r }
                .buttonStyle(CVButton(look: .quietFault, height: 28, size: 12.5))
        }
        .padding(.leading, 34)
    }

    private func change(_ act: @escaping () async throws -> Void) {
        Task {
            do {
                try await act()
                error = nil
                await hub.peopleChanged()
            } catch {
                self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
            }
        }
    }
}

/// Pick a contact, their access and whether they see earlier messages (web AddPeopleDialog).
struct AddPeopleSheet: View {
    let hub: HubModel
    let session: Session
    @State private var contacts: [Contact]?
    @State private var taken: [ChatParticipant] = []
    @State private var pick: String?
    @State private var access = "participant"
    @State private var history = false
    @State private var busy = false
    @State private var error: String?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    if let contacts {
                        if contacts.isEmpty { Text("No contacts yet. People with an account on this hub appear here.").font(.sans(13.5)).foregroundStyle(Tone.fg3) }
                        ForEach(contacts) { c in contactRow(c) }
                    } else {
                        LoadingLine()
                    }
                } header: {
                    Text("Who to add")
                } footer: {
                    Text("Everyone added reads this chat. Their turns run on their own account, their models, paid by them.")
                }
                Section {
                    Picker("Access", selection: $access) {
                        Text("Participant").tag("participant")
                        Text("Viewer").tag("viewer")
                    }
                    .pickerStyle(.segmented)
                    Toggle("See earlier messages", isOn: $history).tint(Tone.signal)
                } footer: {
                    Text(access == "viewer" ? "Viewer reads only. " : "Participant reads and writes; turns on their own account. ")
                        + Text(history ? "They see the whole chat." : "Off: their history starts when they accept.")
                }
                if let error { Text(error).foregroundStyle(Tone.fault) }
            }
            .scrollContentBackground(.hidden)
            .background(Tone.bg)
            .navigationTitle("Add people")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(busy ? "Adding…" : "Add") { Task { await addPick() } }.disabled(pick == nil || busy)
                }
            }
            .task {
                async let c = try? hub.client.contacts()
                async let p = try? hub.client.chatParticipants(session.id)
                let (cs, ps) = await (c, p)
                contacts = cs ?? []
                taken = SharedChats.shown(ps ?? [])
            }
        }
    }

    private func contactRow(_ c: Contact) -> some View {
        // someone already in the chat, or invited, is not picked twice
        let row = taken.first { "account:\($0.accountId)" == c.party }
        return Button { pick = c.party } label: {
            HStack(spacing: 10) {
                PersonInitial(name: c.name, picture: c.party.hasPrefix("account:") ? PeopleControl.picture(hub, String(c.party.dropFirst(8)), c.avatarVersion) : nil)
                Text(c.name).font(.sans(15)).foregroundStyle(row == nil ? Tone.fg : Tone.fg3)
                Spacer()
                if let row {
                    Text(row.state == "invited" ? "Invited" : "In this chat").font(.sans(13)).foregroundStyle(Tone.fg3)
                } else if pick == c.party {
                    Image(systemName: "checkmark").foregroundStyle(Tone.signal)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(row != nil)
        .accessibilityAddTraits(pick == c.party ? .isSelected : [])
    }

    private func addPick() async {
        guard let pick else { return }
        busy = true
        defer { busy = false }
        do {
            try await hub.client.inviteChatParticipant(session.id, party: pick, access: access, history: history ? "all" : "joined")
            await hub.peopleChanged()
            dismiss()
        } catch {
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }
}
