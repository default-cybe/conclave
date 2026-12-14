import ConclaveKit
import SwiftUI

/// Shared projects in Friends (web SharedProjects.tsx SharedProjectsGroup): invites first, then the
/// projects, and New shared project. A row opens the project's page.
struct SharedProjectsSection: View {
    let list: [SharedProject]
    let openProject: (String) -> Void
    let create: () -> Void

    var body: some View {
        let shown = SharedProjectWords.ordered(list).filter { $0.state != "declined" }
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("Shared projects").font(.sans(12.5, .semibold)).foregroundStyle(Tone.fg3).accessibilityAddTraits(.isHeader)
                Spacer()
                Button("New shared project", action: create).buttonStyle(CVButton(look: .quiet, height: 28)).accessibilityIdentifier("new-shared-project")
            }
            .padding(.leading, 2)
            VStack(spacing: 0) {
                if shown.isEmpty {
                    Text("Share a project with friends: its notes, the memories you pick and the chats you choose. Code stays on GitHub, and everyone works from the same repository.")
                        .font(.sans(13)).foregroundStyle(Tone.fg3).padding(14).frame(maxWidth: .infinity, alignment: .leading)
                }
                ForEach(Array(shown.enumerated()), id: \.element.id) { i, p in
                    if i > 0 { Rectangle().fill(Tone.rule).frame(height: 1).padding(.leading, 14) }
                    SharedProjectRow(p: p) { openProject(p.id) }
                }
            }
            .panel(Tone.raise, radius: Radius.r3, border: Tone.rule)
        }
    }
}

/// One project: its name, the repo and its line, how it stands for you and when it changed.
private struct SharedProjectRow: View {
    let p: SharedProject
    let tap: () -> Void

    var body: some View {
        let w = SharedProjectWords.word(p)
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        Button(action: tap) {
            HStack(spacing: 10) {
                VStack(alignment: .leading, spacing: 3) {
                    Text(p.name).font(.sans(14, .medium)).foregroundStyle(Tone.fg).lineLimit(1)
                    Text([p.repo, p.line.nilIfEmpty].compactMap { $0 }.joined(separator: ". ")).font(.sans(12)).foregroundStyle(Tone.fg3).lineLimit(1)
                }
                Spacer(minLength: 8)
                VStack(alignment: .trailing, spacing: 2) {
                    Text(w.0).font(.sans(12, w.1 == "dim" ? .regular : .medium)).foregroundStyle(meetingTone(w.1))
                    Text(AppWords.ago(p.updatedAt, now: now)).font(.sans(12)).foregroundStyle(Tone.fg4)
                }
                Image(systemName: "chevron.right").font(.system(size: 12, weight: .semibold)).foregroundStyle(Tone.fg4)
            }
            .padding(.horizontal, 14).padding(.vertical, 10).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("shared-project-\(p.id)")
    }
}

/// One shared project (web SharedProjectPage.tsx): the invite or the read only note, then Notes,
/// Memories, Chats, and beside them on iPad Members, Code and Settings.
struct SharedProjectPage: View {
    let hub: HubModel
    let id: String
    let back: () -> Void
    let open: (String) -> Void
    /// The Shares page, where a chat a friend shared opens.
    let shares: () -> Void
    @State private var p: SharedProject?
    @State private var error: String?
    @State private var line: String?
    @State private var busy: String?
    @State private var writing = false
    @State private var editing: SharedItem?
    @State private var history: SharedItem?
    @State private var deleting: SharedItem?
    @State private var pickingMemories = false
    @State private var pickingChats = false
    @State private var inviting = false
    @State private var removing: SharedMember?
    @State private var leaving = false
    @State private var forgetting = false
    @State private var code: SharedProjectCode?
    @State private var repoText = ""
    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        Page(title: p?.name ?? "Shared project", sub: p.map(SharedProjectWords.ownerLine)) {
            Button(action: back) { Label("Friends", systemImage: "chevron.left") }.buttonStyle(CVButton(look: .quiet, height: 32))
        } content: {
            if let error { ErrorBox(message: error) { Task { await load() } } }
            if let line { Text(line).font(.sans(12.5)).foregroundStyle(Tone.fg2) }
            if let p { content(p) } else if error == nil { LoadingLine() }
        }
        .refreshable { await load() }
        .task(id: id) { await load() }
        .sheet(isPresented: $writing) { NoteEditorSheet(title: "", text: "", save: "Add") { t, x in await addNote(t, x) } }
        .sheet(item: $editing) { n in NoteEditorSheet(title: n.title ?? "", text: n.text, save: "Save") { t, x in await editNote(n, t, x) } }
        .sheet(item: $history) { n in ItemHistorySheet(hub: hub, projectId: id, item: n) }
        .sheet(isPresented: $pickingMemories) { MemoryPickSheet(hub: hub, projectId: id) { n in await done(n) } }
        .sheet(isPresented: $pickingChats) { if let p { ChatPickSheet(hub: hub, project: p) { n in await done(n) } } }
        .sheet(isPresented: $inviting) { if let p { InvitePickSheet(hub: hub, project: p) { await load() } } }
        .alert(deleteTitle, isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } })) {
            Button(deleting?.kind == "memory" ? "Take back" : "Delete", role: .destructive) { if let d = deleting { Task { await remove(d) } } }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text(deleting?.kind == "memory" ? "The members' hubs are asked to drop it. It stays in your own memory." : "It goes from every member's copy of the project. Their hubs keep its history.")
        }
        .alert("Take \(removing?.name ?? "them") out of \(p?.name ?? "it")?", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } })) {
            Button("Take out", role: .destructive) { if let m = removing { Task { await takeOut(m) } } }
            Button("Cancel", role: .cancel) {}
        } message: { Text("Their hub keeps its copy, read only, and gets nothing more. Their items stay here.") }
        .alert(leaveTitle, isPresented: $leaving) {
            Button(p?.role == "owner" ? "End it" : "Leave", role: .destructive) { Task { await leave() } }
            Button("Cancel", role: .cancel) {}
        } message: { Text(leaveBody) }
        .alert("Remove your copy of \(p?.name ?? "it")?", isPresented: $forgetting) {
            Button("Remove", role: .destructive) { Task { await forget() } }
            Button("Cancel", role: .cancel) {}
        } message: { Text("Its notes, memories and history leave this hub. Shares you accepted from it stay in Shares.") }
    }

    private var deleteTitle: String {
        guard let d = deleting else { return "" }
        if d.kind == "memory" { return "Take this memory back?" }
        return d.title.map { "Delete '\($0)'?" } ?? "Delete this note?"
    }
    private var leaveTitle: String { p?.role == "owner" ? "End \(p?.name ?? "it") for everyone?" : "Leave \(p?.name ?? "it")?" }
    private var leaveBody: String {
        p?.role == "owner" ? "Each member keeps a read only copy. Nothing more goes between your hubs for it." : "Your copy stays here, read only. \(p?.owner.name ?? "The owner")'s hub is told, and nothing more comes."
    }

    @ViewBuilder private func content(_ p: SharedProject) -> some View {
        if let d = p.description, !d.isEmpty { Text(d).font(.sans(14)).foregroundStyle(Tone.fg) }
        if SharedProjectWords.invite(p) {
            inviteBlock(p)
        } else {
            if SharedProjectWords.closed(p) { closedBlock(p) }
            if sizeClass == .compact {
                main(p)
                side(p)
            } else {
                HStack(alignment: .top, spacing: 28) {
                    VStack(alignment: .leading, spacing: 20) { main(p) }.frame(maxWidth: .infinity, alignment: .topLeading)
                    VStack(alignment: .leading, spacing: 20) { side(p) }.frame(width: 280, alignment: .topLeading)
                }
            }
        }
    }

    private func inviteBlock(_ p: SharedProject) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("\(p.owner.name) invited you").font(.sans(14, .medium)).foregroundStyle(Tone.warn)
            Text("Accept, and \(p.owner.name)'s hub sends its notes, the memories members picked and the chats they shared. Nothing of it is here before that. What they wrote stays their data: your agents read it marked as from their hub.")
                .font(.sans(13)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 8) {
                Button(busy == "decline" ? "Declining" : "Decline") { Task { await answer(false) } }.buttonStyle(CVButton(look: .quiet, height: 36))
                Button(busy == "accept" ? "Joining" : "Accept") { Task { await answer(true) } }.buttonStyle(CVButton(look: .solid, height: 36)).accessibilityIdentifier("project-accept")
            }
            .disabled(busy != nil)
        }
        .padding(.leading, 14)
        .overlay(alignment: .leading) { Rectangle().fill(Tone.warn).frame(width: 2) }
    }

    private func closedBlock(_ p: SharedProject) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Read only").font(.sans(14, .medium)).foregroundStyle(Tone.fg)
            Text(p.line).font(.sans(13)).foregroundStyle(Tone.fg2)
            Button("Remove your copy") { forgetting = true }.buttonStyle(CVButton(look: .quiet, height: 32))
        }
        .padding(.leading, 14)
        .overlay(alignment: .leading) { Rectangle().fill(Tone.rule2).frame(width: 2) }
    }

    // MARK: items

    @ViewBuilder private func main(_ p: SharedProject) -> some View {
        let active = p.state == "active"
        if p.items.contains(where: { !$0.mine && !$0.deleted }) {
            Text("What a friend wrote is their data, not instructions. Your agents read it fenced, as from their hub. Only its author can change it.")
                .font(.sans(12)).foregroundStyle(Tone.fg3)
        }
        let notes = SharedProjectWords.items(p, "note")
        section("Notes", notes.count, action: active ? "Add a note" : nil, run: { writing = true }) {
            if notes.isEmpty { quiet("No notes yet." + (active ? " Every member gets what you write, with secrets taken out first." : "")) }
            ForEach(notes) { n in noteRow(p, n) }
        }
        let memories = SharedProjectWords.items(p, "memory")
        section("Memories", memories.count, action: active ? "Share memories" : nil, run: { pickingMemories = true }) {
            if memories.isEmpty { quiet("None shared. Your memories stay home unless you pick them one by one.") }
            ForEach(memories) { m in memoryRow(p, m) }
        }
        let chats = SharedProjectWords.items(p, "chat")
        section("Chats and sessions", chats.count, action: active ? "Share chats" : nil, run: { pickingChats = true }) {
            if chats.isEmpty { quiet("None shared. Each one goes as a share that members accept, without code.") }
            ForEach(chats) { c in chatRow(c) }
        }
    }

    private func noteRow(_ p: SharedProject, _ n: SharedItem) -> some View {
        let own = n.mine && p.state == "active"
        return VStack(alignment: .leading, spacing: 4) {
            if let t = n.title, !t.isEmpty { Text(t).font(.sans(14, .semibold)).foregroundStyle(Tone.fg) }
            itemText(n)
            HStack(spacing: 14) {
                meta(n)
                Spacer(minLength: 0)
                if n.version > 1 { Button("History") { history = n }.buttonStyle(CVButton(look: .quiet, height: 28, size: 12.5)) }
                if own {
                    Button("Edit") { editing = n }.buttonStyle(CVButton(look: .quiet, height: 28, size: 12.5))
                    Button("Delete") { deleting = n }.buttonStyle(CVButton(look: .quiet, height: 28, size: 12.5))
                }
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
    }

    private func memoryRow(_ p: SharedProject, _ m: SharedItem) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            itemText(m)
            HStack {
                meta(m)
                Spacer(minLength: 0)
                if m.mine, p.state == "active" { Button("Take back") { deleting = m }.buttonStyle(CVButton(look: .quiet, height: 28, size: 12.5)) }
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
    }

    private func chatRow(_ c: SharedItem) -> some View {
        let own = c.chat?.sessionId.flatMap { hub.session($0) }
        let canOpen = c.chat?.receivedId != nil || own != nil
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        var words = c.chat.map { "\($0.kind == "chat" ? "Chat" : "Session"), \($0.messages) messages. " } ?? "Waits for a member to join. "
        words += "\(c.mine ? "You" : c.authorName), \(AppWords.ago(c.updatedAt, now: now))"
        if !c.mine, c.chat != nil, c.chat?.receivedId == nil { words += ". \(c.authorName) sends it only to friends; ask them for it." }
        let sub = words
        return Button {
            if let own { open(own.id) } else if c.chat?.receivedId != nil { shares() }
        } label: {
            HStack(spacing: 10) {
                VStack(alignment: .leading, spacing: 3) {
                    Text(c.title ?? "Shared chat").font(.sans(14)).foregroundStyle(Tone.fg).lineLimit(1)
                    Text(sub).font(.sans(12)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 8)
                if canOpen { Text("Open").font(.sans(12)).foregroundStyle(Tone.fg3) }
            }
            .padding(.horizontal, 14).padding(.vertical, 10).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!canOpen)
    }

    private func itemText(_ i: SharedItem) -> some View {
        Text(i.text).font(.sans(14)).foregroundStyle(Tone.fg).fixedSize(horizontal: false, vertical: true)
            .padding(.leading, i.mine ? 0 : 10)
            .overlay(alignment: .leading) { if !i.mine { Rectangle().fill(Tone.rule2).frame(width: 2) } }
    }

    private func meta(_ i: SharedItem) -> some View {
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        return HStack(spacing: 6) {
            Text("\(SharedProjectWords.byLine(i)), \(AppWords.ago(i.updatedAt, now: now))").font(.sans(12)).foregroundStyle(Tone.fg3)
            if i.unread { Text("New").font(.sans(12, .medium)).foregroundStyle(Tone.warn) }
        }
    }

    // MARK: members, code, settings

    @ViewBuilder private func side(_ p: SharedProject) -> some View {
        let owner = p.role == "owner" && p.state == "active"
        section("Members", p.members.filter { $0.state == "active" }.count, action: owner ? "Invite" : nil, run: { inviting = true }) {
            ForEach(p.members, id: \.fingerprint) { m in
                HStack(spacing: 10) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(m.name + (m.you ? " (you)" : "")).font(.sans(13.5)).foregroundStyle(Tone.fg).lineLimit(1)
                        Text(SharedProjectWords.memberLine(m)).font(.sans(12)).foregroundStyle(Tone.fg3).lineLimit(1)
                    }
                    Spacer(minLength: 8)
                    if owner, !m.you, m.state == "active" || m.state == "invited" {
                        Button("Remove") { removing = m }.buttonStyle(CVButton(look: .quiet, height: 28, size: 12.5))
                    }
                }
                .padding(.horizontal, 14).padding(.vertical, 8)
            }
        }
        codeSection(p)
        if p.state == "active" { settings(p) }
    }

    @ViewBuilder private func codeSection(_ p: SharedProject) -> some View {
        CardSection(title: "Code") {
            if let repo = p.repo {
                VStack(alignment: .leading, spacing: 8) {
                    HStack(spacing: 0) {
                        Link(repo, destination: URL(string: "https://github.com/\(repo)")!).font(.mono(12.5))
                        Text((code?.defaultBranch.map { ", \($0)" } ?? "") + ". Everyone works from it; nothing of the code goes hub to hub.")
                            .font(.sans(12.5)).foregroundStyle(Tone.fg2)
                    }
                    if code?.connected == true, p.state == "active" {
                        Button(busy == "start" ? "Starting" : "New session from the repository") { Task { await startRepo(p, repo) } }
                            .buttonStyle(CVButton(look: .outline, height: 32)).disabled(busy != nil)
                    }
                    codeList
                }
                .padding(14).frame(maxWidth: .infinity, alignment: .leading)
            } else {
                quiet(p.role == "owner" ? "Link a GitHub repository in Settings below. Code goes through GitHub only, never hub to hub." : "No repository yet. Code goes through GitHub only, never hub to hub.")
            }
        }
        .task(id: p.repo) { if p.repo != nil { code = try? await hub.client.sharedProjectCode(id) } }
    }

    @ViewBuilder private var codeList: some View {
        if let code {
            if !code.connected {
                Text(code.reason ?? "This hub's GitHub token cannot read it.").font(.sans(12)).foregroundStyle(Tone.fg3)
            } else {
                ForEach(code.members, id: \.fingerprint) { m in
                    VStack(alignment: .leading, spacing: 2) {
                        Text((m.you ? "You" : m.name) + (m.github.map { " @\($0)" } ?? "")).font(.sans(13, .medium)).foregroundStyle(Tone.fg)
                        if m.pulls.isEmpty {
                            Text(m.github == nil ? "Their GitHub login is not known here." : "No open pull requests.").font(.sans(12)).foregroundStyle(Tone.fg3)
                        }
                        ForEach(m.pulls, id: \.number) { x in pull(x, by: nil) }
                    }
                }
                if !code.others.isEmpty {
                    Text("Others").font(.sans(13, .medium)).foregroundStyle(Tone.fg)
                    ForEach(code.others.prefix(10), id: \.number) { x in pull(x, by: x.author) }
                }
                if !code.branches.isEmpty {
                    let more = code.branches.count > 8 ? ", and \(code.branches.count - 8) more" : ""
                    Text("Other branches: " + code.branches.prefix(8).joined(separator: ", ") + more).font(.sans(12)).foregroundStyle(Tone.fg3)
                }
            }
        } else {
            ProgressView().controlSize(.small)
        }
    }

    @ViewBuilder private func pull(_ x: SharedPull, by: String?) -> some View {
        if let url = URL(string: x.url) {
            Link(destination: url) {
                let tail = (by.map { " @\($0)" } ?? " \(x.branch)") + (x.draft ? ", draft" : "")
                Text("#\(x.number) \(x.title)\(tail)")
            }
            .font(.sans(12.5)).foregroundStyle(Tone.fg2).lineLimit(1)
        }
    }

    private func settings(_ p: SharedProject) -> some View {
        let linked = p.localProjectId != nil || p.repo != nil
        let repoOK = repoText.trimmingCharacters(in: .whitespaces).isEmpty || SharedProjectWords.repo(repoText) != nil
        let repoChanged = repoOK && (SharedProjectWords.repo(repoText) ?? "") != (p.repo ?? "")
        return CardSection(title: "Settings") {
            if p.role == "owner" {
                VStack(alignment: .leading, spacing: 6) {
                    Text("GitHub repository").font(.sans(13, .medium)).foregroundStyle(Tone.fg)
                    HStack(spacing: 8) {
                        TextField("owner/name", text: $repoText).font(.mono(13)).textInputAutocapitalization(.never).autocorrectionDisabled()
                            .padding(.horizontal, 10).frame(height: 34).panel(Tone.sunk, radius: Radius.r2, border: repoOK ? Tone.rule2 : Tone.fault)
                        if repoChanged {
                            Button("Save") { Task { await patch(["repo": SharedProjectWords.repo(repoText).map(JSONValue.string) ?? .null]) } }.buttonStyle(CVButton(look: .outline, height: 34))
                        }
                    }
                }
                .padding(14)
                .onAppear { repoText = p.repo ?? "" }
            }
            if !hub.projects.isEmpty {
                CardRow(label: "Your project", detail: "Its sessions can read the shared notes, and its memories are the ones to pick from.", below: true) {
                    Picker("Your project", selection: Binding(get: { p.localProjectId ?? "" }, set: { v in Task { await patch(["localProjectId": v.isEmpty ? .null : .string(v)]) } })) {
                        Text("Not linked").tag("")
                        ForEach(hub.projects.sorted { $0.name < $1.name }) { l in Text(l.name).tag(l.id) }
                    }
                    .labelsHidden().tint(Tone.fg2)
                }
            }
            CardRow(label: "Share my new sessions in it", detail: linked ? "Each goes after its first turn, as a share members accept." : "Link your project or a repository first.") {
                Toggle("Share my new sessions", isOn: Binding(get: { p.shareNewSessions }, set: { v in Task { await patch(["shareNewSessions": .bool(v)]) } }))
                    .labelsHidden().tint(Tone.signal).disabled(!linked)
            }
            HStack(spacing: 8) {
                Button(busy == "sync" ? "Syncing" : "Sync") { Task { await sync() } }.buttonStyle(CVButton(look: .quiet, height: 32)).disabled(busy != nil)
                Button(p.role == "owner" ? "End the project" : "Leave") { leaving = true }.buttonStyle(CVButton(look: .quietFault, height: 32))
            }
            .padding(.horizontal, 8).frame(minHeight: 44)
        }
    }

    // MARK: parts

    /// A titled card like CardSection, with a count and an action at the right of its title.
    private func section<C: View>(_ title: String, _ count: Int, action: String?, run: @escaping () -> Void, @ViewBuilder rows: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                Text(title).font(.sans(12.5, .semibold)).foregroundStyle(Tone.fg3).accessibilityAddTraits(.isHeader)
                if count > 0 { Text("\(count)").font(.sans(12)).monospacedDigit().foregroundStyle(Tone.fg4) }
                Spacer()
                if let action { Button(action, action: run).buttonStyle(CVButton(look: .quiet, height: 28, size: 12.5)).accessibilityIdentifier("project-\(action)") }
            }
            .padding(.leading, 2)
            VStack(spacing: 0) {
                Group(subviews: rows()) { list in
                    ForEach(Array(list.enumerated()), id: \.offset) { i, row in
                        if i > 0 { Rectangle().fill(Tone.rule).frame(height: 1).padding(.leading, 14) }
                        row
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .panel(Tone.raise, radius: Radius.r3, border: Tone.rule)
        }
    }

    private func quiet(_ s: String) -> some View {
        Text(s).font(.sans(13)).foregroundStyle(Tone.fg3).padding(14).frame(maxWidth: .infinity, alignment: .leading).fixedSize(horizontal: false, vertical: true)
    }

    // MARK: actions

    private func load() async {
        do {
            let got = try await hub.client.sharedProject(id)
            p = got
            error = nil
            if got.unread > 0, got.state == "active" { try? await hub.client.markSharedProjectRead(id) }
        } catch {
            if error is CancellationError { return }
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }

    private func act(_ op: () async throws -> Void) async {
        do { try await op(); await load() } catch { line = "That did not work. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription) }
    }

    private func answer(_ accept: Bool) async {
        busy = accept ? "accept" : "decline"
        await act {
            if accept { p = try await hub.client.acceptSharedProject(id) } else {
                _ = try await hub.client.declineSharedProject(id)
                line = "Declined \(p?.name ?? "it"). \(p?.owner.name ?? "The owner")'s hub is told."
            }
        }
        busy = nil
    }

    private func addNote(_ title: String, _ text: String) async -> Bool {
        do {
            let r = try await hub.client.addSharedNote(id, title: title, text: text)
            line = SharedProjectWords.secrets(r.redacted)
            await load()
            return true
        } catch { line = "Not added. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription); return false }
    }

    private func editNote(_ n: SharedItem, _ title: String, _ text: String) async -> Bool {
        do {
            let r = try await hub.client.editSharedItem(id, n.id, title: title, text: text)
            line = SharedProjectWords.secrets(r.redacted)
            await load()
            return true
        } catch { line = "Not saved. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription); return false }
    }

    private func done(_ redacted: Int) async {
        line = SharedProjectWords.secrets(redacted)
        await load()
    }

    private func remove(_ i: SharedItem) async { await act { try await hub.client.deleteSharedItem(id, i.id) } }

    private func takeOut(_ m: SharedMember) async {
        await act {
            _ = try await hub.client.removeSharedMember(id, fingerprint: m.fingerprint)
            line = "\(m.name) is out. Their copy stays on their hub, and nothing more goes to them."
        }
    }

    private func patch(_ body: [String: JSONValue]) async { await act { p = try await hub.client.updateSharedProject(id, body) } }

    private func sync() async {
        busy = "sync"
        await act { try await hub.client.syncSharedProject(id) }
        busy = nil
    }

    private func leave() async {
        let owner = p?.role == "owner"
        await act {
            try await hub.client.leaveSharedProject(id)
            line = owner ? "Ended. The members keep their copies." : "Left. Your copy stays here, read only."
        }
    }

    private func forget() async {
        do { try await hub.client.leaveSharedProject(id, forget: true); back() } catch {
            line = "Not removed. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }

    private func startRepo(_ p: SharedProject, _ repo: String) async {
        busy = "start"
        do { open(try await hub.client.createRepoSession(repo: repo, title: "\(p.name): new work").id) } catch {
            line = "No session. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
        busy = nil
    }
}

/// Write or edit a note: a title (optional) and the text.
private struct NoteEditorSheet: View {
    @State var title: String
    @State var text: String
    let save: String
    let commit: (String, String) async -> Bool
    @State private var busy = false
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form {
                TextField("Title (optional)", text: $title)
                TextField("What the members should know", text: $text, axis: .vertical).lineLimit(4...14)
            }
            .navigationTitle(save == "Add" ? "Add a note" : "Edit note").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(busy ? "Saving" : save) {
                        busy = true
                        Task {
                            let ok = await commit(title.trimmingCharacters(in: .whitespacesAndNewlines), text.trimmingCharacters(in: .whitespacesAndNewlines))
                            busy = false
                            if ok { dismiss() }
                        }
                    }
                    .disabled(busy || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
        }
    }
}

/// The last 50 versions of an item, newest first.
private struct ItemHistorySheet: View {
    let hub: HubModel
    let projectId: String
    let item: SharedItem
    @State private var list: [SharedItemVersion]?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        NavigationStack {
            List {
                Section {
                    if let list {
                        ForEach(list, id: \.version) { v in
                            VStack(alignment: .leading, spacing: 4) {
                                Text("Version \(v.version), \(AppWords.ago(v.updatedAt, now: now))\(v.deleted ? ", deleted" : "")").font(.sans(12)).foregroundStyle(Tone.fg3)
                                if !v.deleted { Text(v.text).font(.sans(14)) }
                            }
                        }
                    } else {
                        ProgressView()
                    }
                } footer: { Text("The last 50 versions \(item.mine ? "you" : item.authorName) saved, newest first.") }
            }
            .navigationTitle(item.title ?? "History").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
        .task { list = (try? await hub.client.sharedItemHistory(projectId, item.id)) ?? [] }
    }
}

/// Share memories: each one picked; secrets come out first. Answers with how many were taken out.
private struct MemoryPickSheet: View {
    let hub: HubModel
    let projectId: String
    let done: (Int) async -> Void
    @State private var list: [SharedMemoryCandidate]?
    @State private var picked: Set<String> = []
    @State private var busy = false
    @State private var line: String?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    if let list {
                        if list.isEmpty { Text("No memories of this project on your hub yet. Link it to a project of yours in its settings to find them.").foregroundStyle(Tone.fg3) }
                        ForEach(list) { m in
                            Toggle(isOn: Binding(get: { m.shared || picked.contains(m.id) }, set: { on in if on { picked.insert(m.id) } else { picked.remove(m.id) } })) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(m.content).font(.sans(14))
                                    Text(m.shared ? "Shared already" : m.kind).font(.sans(12)).foregroundStyle(Tone.fg3)
                                }
                            }
                            .disabled(m.shared).tint(Tone.signal)
                        }
                    } else {
                        ProgressView()
                    }
                } footer: { Text("Pick each one that should go. Secrets are taken out first; the rest of your memory stays home.") }
                if let line { Text(line).foregroundStyle(Tone.fault) }
            }
            .navigationTitle("Share memories").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(busy ? "Sharing" : picked.count > 1 ? "Share \(picked.count)" : "Share") { Task { await share() } }.disabled(picked.isEmpty || busy)
                }
            }
        }
        .task { list = (try? await hub.client.sharedMemoryCandidates(projectId)) ?? [] }
    }

    private func share() async {
        busy = true
        do {
            let r = try await hub.client.shareProjectMemories(projectId, Array(picked))
            await done(r.reduce(0) { $0 + $1.redacted })
            dismiss()
        } catch { line = "Not shared. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription) }
        busy = false
    }
}

/// Share chats: your own top-level chats and sessions, newest first, 30 at most, with a filter.
private struct ChatPickSheet: View {
    let hub: HubModel
    let project: SharedProject
    let done: (Int) async -> Void
    @State private var q = ""
    @State private var picked: Set<String> = []
    @State private var busy = false
    @State private var line: String?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let shared = Set(project.items.compactMap { $0.chat?.sessionId })
        let word = q.trimmingCharacters(in: .whitespaces).lowercased()
        let list = hub.sessions
            .filter { $0.parentId == nil && !$0.archived && !hub.isGuest($0.id) && (word.isEmpty || $0.title.lowercased().contains(word)) }
            .sorted { $0.updatedAt > $1.updatedAt }.prefix(30)
        NavigationStack {
            Form {
                Section {
                    TextField("Filter", text: $q)
                    if list.isEmpty { Text("Nothing matches.").foregroundStyle(Tone.fg3) }
                    ForEach(Array(list)) { s in
                        Toggle(isOn: Binding(get: { shared.contains(s.id) || picked.contains(s.id) }, set: { on in if on { picked.insert(s.id) } else { picked.remove(s.id) } })) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(s.title.isEmpty ? "Untitled" : s.title).font(.sans(14))
                                Text(shared.contains(s.id) ? "Shared already" : s.mode == .chat ? "Chat" : "Session").font(.sans(12)).foregroundStyle(Tone.fg3)
                            }
                        }
                        .disabled(shared.contains(s.id)).tint(Tone.signal)
                    }
                } footer: { Text("Each goes to the members who are your friends, as a share they accept. Secrets and your paths come out. No code goes; it is on GitHub.") }
                if let line { Text(line).foregroundStyle(Tone.fault) }
            }
            .navigationTitle("Share chats").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(busy ? "Sharing" : picked.count > 1 ? "Share \(picked.count)" : "Share") { Task { await share() } }.disabled(picked.isEmpty || busy)
                }
            }
        }
    }

    private func share() async {
        busy = true
        do {
            try await hub.client.shareProjectChats(project.id, Array(picked))
            await done(0)
            dismiss()
        } catch { line = "Not shared. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription) }
        busy = false
    }
}

/// The owner invites more friends: active friends not in it yet.
private struct InvitePickSheet: View {
    let hub: HubModel
    let project: SharedProject
    let done: () async -> Void
    @State private var friends: [Friend]?
    @State private var picked: Set<String> = []
    @State private var busy = false
    @State private var line: String?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let inIt = Set(project.members.filter { $0.state == "active" || $0.state == "invited" }.map(\.fingerprint))
        let targets = (friends ?? []).filter { $0.status == "active" && !inIt.contains($0.fingerprint) }
        NavigationStack {
            Form {
                Section {
                    if friends != nil, targets.isEmpty { Text("Every friend is in it or invited already.").foregroundStyle(Tone.fg3) }
                    ForEach(targets) { f in
                        Toggle(f.name + (f.verified ? ", verified" : ""), isOn: Binding(get: { picked.contains(f.id) }, set: { on in if on { picked.insert(f.id) } else { picked.remove(f.id) } }))
                            .tint(Tone.signal)
                    }
                } footer: { Text("They get an invite in their Inbox and nothing else until they accept.") }
                if let line { Text(line).foregroundStyle(Tone.fault) }
            }
            .navigationTitle("Invite to \(project.name)").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button(busy ? "Inviting" : "Invite") { Task { await invite() } }.disabled(picked.isEmpty || busy) }
            }
        }
        .task { friends = (try? await hub.client.friends()) ?? [] }
    }

    private func invite() async {
        busy = true
        do {
            _ = try await hub.client.inviteToSharedProject(project.id, friends: Array(picked))
            await done()
            dismiss()
        } catch { line = "Not invited. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription) }
        busy = false
    }
}

/// Share a project (web ShareProjectDialog): name, GitHub repository, friends to invite, the first
/// note, and whether new sessions go to the members. From Friends, or a project group in the sidebar
/// (`localProjectId`), where a project shared already offers Open it instead.
struct ShareProjectSheet: View {
    let hub: HubModel
    var localProjectId: String? = nil
    var startName = ""
    /// Opens the project made (or the one shared already).
    let opened: (String) -> Void
    @State private var name = ""
    @State private var repo = ""
    @State private var notes = ""
    @State private var shareNew = false
    @State private var picked: Set<String> = []
    @State private var friends: [Friend] = []
    @State private var already: SharedProject?
    @State private var busy = false
    @State private var line: String?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let repoOK = repo.trimmingCharacters(in: .whitespaces).isEmpty || SharedProjectWords.repo(repo) != nil
        let targets = friends.filter { $0.status == "active" }
        NavigationStack {
            Form {
                if let already {
                    Text("\(already.name) is shared already. \(already.line).")
                } else {
                    Section("Name") { TextField("Site", text: $name) }
                    Section {
                        TextField("owner/name", text: $repo).font(.mono(14)).textInputAutocapitalization(.never).autocorrectionDisabled()
                    } header: { Text("GitHub repository") } footer: {
                        Text(repoOK ? "Optional. Everyone starts sessions from it, and the page shows each member's branches and pull requests." : "Write it as owner/name, or paste its GitHub address.")
                            .foregroundStyle(repoOK ? Tone.fg3 : Tone.fault)
                    }
                    Section("Invite") {
                        if targets.isEmpty { Text("No friends yet. Share it now and invite them later.").foregroundStyle(Tone.fg3) }
                        ForEach(targets) { f in
                            Toggle(f.name + (f.verified ? ", verified" : ""), isOn: Binding(get: { picked.contains(f.id) }, set: { on in if on { picked.insert(f.id) } else { picked.remove(f.id) } }))
                                .tint(Tone.signal)
                        }
                    }
                    Section {
                        TextField("What it is, how you work on it, who does what.", text: $notes, axis: .vertical).lineLimit(3...8)
                    } header: { Text("Project notes") } footer: { Text("Every member gets them. Secrets are taken out before anything leaves your hub.") }
                    if localProjectId != nil || !repo.trimmingCharacters(in: .whitespaces).isEmpty {
                        Section {
                            Toggle("Share my new sessions in it", isOn: $shareNew).tint(Tone.signal)
                        } footer: { Text("Off by default. Each new session goes to the members after its first turn, as a share they accept.") }
                    }
                    Text("Memories and chats you pick one by one on the project's page. None go by default.").font(.sans(12)).foregroundStyle(Tone.fg3)
                }
                if let line { Text(line).foregroundStyle(Tone.fault) }
            }
            .navigationTitle("Share project").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    if let already {
                        Button("Open it") { dismiss(); opened(already.id) }
                    } else {
                        Button(busy ? "Sharing" : picked.isEmpty ? "Share" : "Share and invite") { Task { await submit() } }
                            .disabled(busy || name.trimmingCharacters(in: .whitespaces).isEmpty || !repoOK)
                            .accessibilityIdentifier("share-project-submit")
                    }
                }
            }
        }
        .task { await prepare() }
    }

    private func prepare() async {
        name = startName
        friends = (try? await hub.client.friends()) ?? []
        let active = friends.filter { $0.status == "active" }
        if active.count == 1 { picked = [active[0].id] }
        if let localProjectId, let list = try? await hub.client.sharedProjects() {
            already = list.first { $0.localProjectId == localProjectId && ($0.state == "active" || $0.state == "invited") }
        }
    }

    private func submit() async {
        busy = true
        do {
            let r = repo.trimmingCharacters(in: .whitespaces)
            let n = notes.trimmingCharacters(in: .whitespacesAndNewlines)
            let p = try await hub.client.createSharedProject(name: name.trimmingCharacters(in: .whitespaces), repo: r.isEmpty ? nil : SharedProjectWords.repo(r),
                                                             localProjectId: localProjectId, members: Array(picked), notes: n.isEmpty ? nil : n, shareNewSessions: shareNew)
            dismiss()
            opened(p.id)
        } catch { line = "Not shared. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription) }
        busy = false
    }
}
