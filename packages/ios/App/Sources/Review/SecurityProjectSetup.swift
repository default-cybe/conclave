import ConclaveKit
import SwiftUI

// The Setup tab of a Security project (web features/review/ProjectSetup.tsx) and the forms over its pages.
// A login's password and header values live in the open form only: never in the store, a log or an error.

struct ProjectSetup: View {
    let hub: HubModel
    let d: SecurityProjectDetail
    let editBrief: () -> Void
    let save: (SecurityProjectPatch) async -> String?
    @State private var form: RoleLoginForm.Start?
    @State private var removing: SecurityLogin?
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 28) {
            DeskSection(title: "Brief", action: ("Edit brief", editBrief)) {
                if d.project.brief.isEmpty { quiet("No brief yet. New chats start with it: the goal, and what to leave alone.") }
                else { Text(verbatim: d.project.brief).font(.sans(15)).foregroundStyle(Tone.fg2).textSelection(.enabled).padding(.top, 12) }
            }
            DeskSection(title: "Scope") {
                if d.scope.state == .ok {
                    VStack(alignment: .leading, spacing: 10) {
                        hosts("In scope", d.scope.inScope)
                        hosts("Out of scope", d.scope.outOfScope)
                        hosts("Lab", d.scope.lab)
                        hosts("Until", d.scope.expires.map { [String($0.prefix(10))] } ?? [])
                    }
                    .padding(.top, 12)
                }
                quiet("Read from scope.yaml in the project's folder. Change it there.")
            }
            if let logins = d.logins, hub.me?.isMember == false { loginSection(logins) }
            if let inbox = d.project.inbox { TestInbox(hub: hub, project: d.project, inbox: inbox, save: save) }
        }
        .frame(maxWidth: 720, alignment: .leading)
        .sheet(item: $form) { start in
            RoleLoginForm(login: start.login) { await hub.securityProjects.saveLogin(d.project.id, $0, loginId: start.login?.id) }
        }
        .alert("Remove the login \(removing?.label ?? "")?", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }), presenting: removing) { l in
            Button("Remove", role: .destructive) { Task { error = await hub.securityProjects.removeLogin(d.project.id, l) } }
            Button("Cancel", role: .cancel) {}
        } message: { _ in Text("Its password and headers are deleted from the hub. Chats can no longer act as this account.") }
    }

    private func quiet(_ s: String) -> some View {
        Text(s).font(.sans(13.5)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true).padding(.top, 12)
    }

    @ViewBuilder private func hosts(_ label: String, _ list: [String]) -> some View {
        if !list.isEmpty {
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                Text(label).font(.sans(14)).foregroundStyle(Tone.fg3).frame(width: 96, alignment: .leading)
                Text(verbatim: list.joined(separator: "\n")).font(.mono(13)).foregroundStyle(Tone.fg2).textSelection(.enabled)
            }
            .accessibilityElement(children: .combine)
        }
    }

    private func loginSection(_ logins: [SecurityLogin]) -> some View {
        DeskSection(title: "Role logins", count: logins.count, action: ("Add login", { form = .init(login: nil) })) {
            quiet("Chats use a login by its label and never see its password or header values.")
            if let error { Text(verbatim: error).font(.sans(13.5)).foregroundStyle(Tone.fault).padding(.top, 8) }
            ForEach(logins) { l in
                let saved = (l.password ? ["password"] : []) + l.headers.map { "\($0) header" }
                HStack(alignment: .top, spacing: 4) {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(verbatim: l.label).font(.sans(14.5, .medium)).foregroundStyle(Tone.fg)
                        if !l.username.isEmpty { Text(verbatim: l.username).font(.sans(13)).foregroundStyle(Tone.fg2) }
                        Text(verbatim: l.hosts.joined(separator: ", ")).font(.mono(12)).foregroundStyle(Tone.fg3)
                        Text(verbatim: "Saved: \(saved.isEmpty ? "nothing" : saved.joined(separator: ", "))").font(.sans(12.5)).foregroundStyle(Tone.fg3)
                    }
                    .padding(.vertical, 10)
                    Spacer(minLength: 0)
                    Button("Edit") { form = .init(login: l) }.buttonStyle(CVButton(look: .quiet, height: 44))
                        .accessibilityLabel("Edit \(l.label)").accessibilityIdentifier("login-edit-" + l.label)
                    Button("Remove") { removing = l }.buttonStyle(CVButton(look: .quietFault, height: 44)).accessibilityLabel("Remove \(l.label)")
                }
                .overlay(alignment: .bottom) { Rectangle().fill(Tone.rule).frame(height: 1) }
            }
        }
    }
}

/// The mail account its chats sign test accounts up with.
private struct TestInbox: View {
    let hub: HubModel
    let project: SecurityProject
    let inbox: String
    let save: (SecurityProjectPatch) async -> String?
    @State private var accounts: [PimAccount]?
    @State private var unread: String?
    @State private var error: String?
    @State private var busy = false

    var body: some View {
        DeskSection(title: "Test inbox") {
            VStack(alignment: .leading, spacing: 8) {
                Text("Chats get a separate plus address for each test account and read only mail sent to those addresses.")
                    .font(.sans(13.5)).foregroundStyle(Tone.fg3)
                if let unread {
                    ErrorBox(message: "The mail accounts could not be read: \(unread).") { Task { await load() } }
                } else if let accounts {
                    if accounts.isEmpty, inbox.isEmpty {
                        Text("No mail account is connected. Add one in Settings, Calendar and mail.").font(.sans(13.5)).foregroundStyle(Tone.fg3)
                    } else {
                        picker(accounts)
                    }
                } else {
                    LoadingLine(text: "Loading the mail accounts")
                }
                if let error { Text(verbatim: error).font(.sans(13.5)).foregroundStyle(Tone.fault) }
            }
            .padding(.top, 12)
        }
        .task { await load() }
    }

    private func picker(_ accounts: [PimAccount]) -> some View {
        let known = accounts.first { $0.id == inbox }?.label
        return Menu {
            Picker("Mail account", selection: Binding(get: { inbox }, set: { v in Task { await pick(v) } })) {
                Text("None").tag("")
                ForEach(accounts) { Text(verbatim: $0.label).tag($0.id) }
                if !inbox.isEmpty, known == nil { Text("An account no longer connected").tag(inbox) }
            }
        } label: {
            HStack(spacing: 8) {
                Text(verbatim: busy ? "Saving…" : inbox.isEmpty ? "None" : known ?? "An account no longer connected").font(.sans(14)).foregroundStyle(Tone.fg)
                Spacer(minLength: 8)
                Image(systemName: "chevron.up.chevron.down").font(.system(size: 11)).foregroundStyle(Tone.fg3)
            }
            .deskField().frame(maxWidth: 340)
        }
        .disabled(busy)
        .accessibilityLabel("Mail account").accessibilityIdentifier("test-inbox")
    }

    private func load() async {
        unread = nil
        do { accounts = try await hub.client.pimSettings().accounts.filter { $0.mail == true } } catch {
            if !(error is CancellationError), (error as? URLError)?.code != .cancelled { unread = ReviewStore.words(error) }
        }
    }

    private func pick(_ v: String) async {
        guard !busy, v != inbox else { return }
        busy = true
        error = await save(.init(inbox: v, updatedAt: project.updatedAt))
        busy = false
    }
}

extension View {
    /// A text box of the desk's forms. It grows with the text size.
    func deskField() -> some View {
        font(.sans(15)).padding(.horizontal, 12).padding(.vertical, 10).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .panel(Tone.raise, radius: Radius.r2, border: Tone.rule2)
    }
}

/// A label over its field, with help under it, or what is wrong.
struct DeskField<Content: View>: View {
    let label: String
    var optional = false
    var help: String?
    var error: String?
    @ViewBuilder let content: () -> Content
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                Text(label).font(.sans(13, .medium)).foregroundStyle(Tone.fg2)
                if optional { Text("optional").font(.sans(13)).foregroundStyle(Tone.fg3) }
            }
            .accessibilityHidden(true)
            content()
            if let t = error ?? help { Text(verbatim: t).font(.sans(12.5)).foregroundStyle(error == nil ? Tone.fg3 : Tone.fault).fixedSize(horizontal: false, vertical: true) }
        }
    }
}

/// Cancel, a title, the fields and the button that saves: every form of the desk.
struct DeskForm<Content: View>: View {
    let title: String
    let action: String
    let busy: String?
    let submit: () -> Void
    @ViewBuilder let content: () -> Content
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) { content() }.padding(20)
            }
            .background(Tone.bg)
            .scrollDismissesKeyboard(.interactively)
            .navigationTitle(title).navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button(busy ?? action, action: submit).disabled(busy != nil).accessibilityIdentifier("form-save") }
            }
        }
        .interactiveDismissDisabled(busy != nil)
    }
}

/// Add or edit a role login. The secret fields take no part in state restoration (plain @State) and name
/// themselves as one-time codes, so iOS does not offer to keep a target's password in iCloud Keychain.
struct RoleLoginForm: View {
    struct Start: Identifiable {
        let login: SecurityLogin?
        var id: String { login?.id ?? "new" }
    }
    private struct Header: Identifiable { let id = UUID(); var name = ""; var value = "" }
    private enum Field { case label, hosts, headers, hub }

    let login: SecurityLogin?
    let save: (SecurityLoginInput) async -> String?
    @State private var label: String
    @State private var hosts: String
    @State private var username: String
    @State private var password = ""
    @State private var dropPassword = false
    /// Nil: untouched, so the saved ones stay.
    @State private var headers: [Header]?
    @State private var problem: (at: Field, text: String)?
    @State private var busy = false
    @Environment(\.dismiss) private var dismiss

    init(login: SecurityLogin?, save: @escaping (SecurityLoginInput) async -> String?) {
        self.login = login
        self.save = save
        _label = State(initialValue: login?.label ?? "")
        _hosts = State(initialValue: login?.hosts.joined(separator: "\n") ?? "")
        _username = State(initialValue: login?.username ?? "")
    }

    var body: some View {
        DeskForm(title: login.map { "Edit \($0.label)" } ?? "Add login", action: "Save", busy: busy ? "Saving" : nil, submit: { Task { await submit() } }) {
            DeskField(label: "Label", help: "One word for the role, like viewer or tenant-b.", error: wrong(.label)) {
                TextField("Label", text: $label, prompt: Text("viewer")).plainEntry().deskField().accessibilityIdentifier("login-label")
            }
            DeskField(label: "Hosts", help: "One per line. The login is sent to these only.", error: wrong(.hosts)) {
                TextField("Hosts", text: $hosts, prompt: Text(verbatim: "app.acme.test"), axis: .vertical).lineLimit(2...6).plainEntry().deskField()
            }
            DeskField(label: "Username", optional: true) {
                TextField("Username", text: $username, prompt: Text("")).plainEntry().deskField()
            }
            DeskField(label: "Password", optional: login?.password != true,
                      help: login?.password != true ? nil : dropPassword ? "The saved password is removed when you save." : "A password is saved. Type a new one to replace it.") {
                SecureField("Password", text: $password, prompt: Text(login?.password == true ? "Leave empty to keep it" : "")).secretEntry().deskField().disabled(dropPassword)
                    .accessibilityIdentifier("login-password")
                if login?.password == true {
                    Button(dropPassword ? "Keep the saved password" : "Remove the saved password") { password = ""; dropPassword.toggle() }
                        .buttonStyle(CVButton(look: .quiet, height: 44)).padding(.leading, -8)
                }
            }
            headerFields
            if let e = wrong(.hub) { Text(verbatim: e).font(.sans(13.5)).foregroundStyle(Tone.fault) }
        }
    }

    private var headerFields: some View {
        let saved = login?.headers ?? []
        let names = saved.joined(separator: ", ")
        return DeskField(label: "Headers", optional: saved.isEmpty,
                         help: saved.isEmpty ? nil : headers == nil ? "Saved: \(names). The values stay on the hub." : "Saving replaces all the saved headers: \(names).",
                         error: wrong(.headers)) {
            ForEach(headers ?? []) { h in
                HStack(spacing: 8) {
                    TextField("Header name", text: bind(h.id, \.name), prompt: Text(verbatim: "Cookie")).plainEntry().deskField()
                    SecureField("Header value", text: bind(h.id, \.value), prompt: Text("Value")).secretEntry().deskField()
                    Button { headers?.removeAll { $0.id == h.id } } label: {
                        Image(systemName: "xmark").font(.system(size: 13)).foregroundStyle(Tone.fg3).frame(width: 36, height: 44).contentShape(Rectangle())
                    }
                    .accessibilityLabel("Remove header \(h.name)")
                }
            }
            HStack(spacing: 8) {
                if !saved.isEmpty, headers == nil {
                    Button("Replace headers") { headers = saved.map { Header(name: $0) } }.buttonStyle(CVButton(look: .outline, height: 44))
                } else {
                    Button("Add header") { headers = (headers ?? []) + [Header()] }.buttonStyle(CVButton(look: .outline, height: 44))
                        .disabled((headers?.count ?? 0) >= SecurityLogin.headersMax)
                    if !saved.isEmpty { Button("Keep the saved headers") { headers = nil }.buttonStyle(CVButton(look: .quiet, height: 44)) }
                }
            }
        }
    }

    private func bind(_ id: UUID, _ path: WritableKeyPath<Header, String>) -> Binding<String> {
        Binding(get: { headers?.first { $0.id == id }?[keyPath: path] ?? "" },
                set: { v in if let i = headers?.firstIndex(where: { $0.id == id }) { headers?[i][keyPath: path] = v } })
    }

    private func wrong(_ f: Field) -> String? { problem?.at == f ? problem?.text : nil }

    private func submit() async {
        guard !busy else { return }
        let name = label.trimmingCharacters(in: .whitespaces)
        let to = SecurityProjects.hosts(hosts)
        let typed = (headers ?? []).map { (name: $0.name.trimmingCharacters(in: .whitespaces), value: $0.value) }.filter { !$0.name.isEmpty || !$0.value.isEmpty }
        if name.isEmpty { problem = (.label, "Give the login a label."); return }
        if to.isEmpty { problem = (.hosts, "Name at least one host. The login is sent nowhere else."); return }
        if let p = SecurityProjects.headerProblem(typed) { problem = (.headers, p); return }
        problem = nil
        busy = true
        let input = SecurityLoginInput(
            label: name, hosts: to, username: username.trimmingCharacters(in: .whitespaces),
            password: !password.isEmpty ? .set(password) : dropPassword ? .remove : .keep,
            headers: headers == nil || (login == nil && typed.isEmpty) ? nil : Dictionary(typed.map { ($0.name, $0.value) }) { $1 })
        let failed = await save(input)
        busy = false
        if let failed { problem = (.hub, failed) } else { dismiss() }
    }
}

extension View {
    func plainEntry() -> some View { textInputAutocapitalization(.never).autocorrectionDisabled() }
    fileprivate func secretEntry() -> some View { textContentType(.oneTimeCode).textInputAutocapitalization(.never).autocorrectionDisabled() }
}

/// Rename, and Edit brief: one field, saved over the copy it was typed on.
struct ProjectEditForm: View {
    enum What: String, Identifiable { case name, brief; var id: String { rawValue } }
    let what: What
    let save: (SecurityProjectPatch) async -> String?
    /// The project as the hub has it now, read again after a 409.
    let current: () -> SecurityProject?
    @State private var from: SecurityProject
    @State private var text: String
    @State private var error: String?
    @State private var busy = false
    @Environment(\.dismiss) private var dismiss

    init(what: What, project: SecurityProject, save: @escaping (SecurityProjectPatch) async -> String?, current: @escaping () -> SecurityProject?) {
        self.what = what
        self.save = save
        self.current = current
        _from = State(initialValue: project)
        _text = State(initialValue: Self.value(what, project))
    }

    private static func value(_ w: What, _ p: SecurityProject) -> String { w == .name ? p.name : p.brief }

    var body: some View {
        DeskForm(title: what == .name ? "Rename project" : "Edit brief", action: "Save", busy: busy ? "Saving" : nil, submit: { Task { await submit() } }) {
            if what == .name {
                DeskField(label: "Name", help: "Bugs are matched to the project by this name.", error: error) { TextField("Name", text: $text).deskField() }
            } else {
                DeskField(label: "What every chat of this project is told", help: "New chats start with it.", error: error) {
                    TextField("Brief", text: $text, prompt: Text("The goal, the test accounts to use, what to leave alone."), axis: .vertical).lineLimit(8...16).deskField()
                }
            }
        }
    }

    private func submit() async {
        let v = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let most = what == .name ? SecurityProject.nameMax : SecurityProject.briefMax
        if what == .name, v.isEmpty { error = "Give the project a name."; return }
        if v.utf16.count > most { error = "At most \(most) characters. This has \(v.utf16.count)."; return }
        busy = true
        let failed = await save(what == .name ? .init(name: v, updatedAt: from.updatedAt) : .init(brief: v, updatedAt: from.updatedAt))
        busy = false
        guard let failed else { return dismiss() }
        let now = current() ?? from
        let theirs = Self.value(what, now)
        error = theirs == Self.value(what, from) ? failed : "It changed while you were editing, and now reads: \(theirs.isEmpty ? "(empty)" : theirs) Save again to replace it with yours."
        from = now
    }
}

/// A target's name, folder and hosts, and what every chat of it is told. The hub makes the folder and its
/// scope.yaml when they are missing. A folder that is a project already offers that project.
struct NewProjectForm: View {
    private enum Field { case name, folder, inside, outside, brief, hub }
    let hub: HubModel
    let open: (String) -> Void
    @State private var name = ""
    @State private var device = "local"
    @State private var folder = ""
    @State private var inside = ""
    @State private var outside = ""
    @State private var brief = ""
    @State private var problem: (at: Field, text: String, held: String?)?
    @State private var busy = false
    @State private var browsing = false
    @Environment(\.dismiss) private var dismiss

    private var computers: [Device] { FolderWords.computers(hub.devices).filter { $0.id != "local" || hub.me?.isMember != true } }

    var body: some View {
        DeskForm(title: "New project", action: "Create", busy: busy ? "Creating" : nil, submit: { Task { await create() } }) {
            DeskField(label: "Name", error: wrong(.name)) {
                TextField("Name", text: $name, prompt: Text(verbatim: "Acme Invoices")).autocorrectionDisabled().deskField().accessibilityIdentifier("project-name")
            }
            DeskField(label: "Device and folder", help: "Every Security chat in this folder belongs to the project.", error: wrong(.folder)) {
                Menu {
                    Picker("Device", selection: $device) { ForEach(computers) { Text(verbatim: FolderWords.placeName($0)).tag($0.id) } }
                } label: {
                    HStack {
                        Text(verbatim: computers.first { $0.id == device }.map(FolderWords.placeName) ?? device).foregroundStyle(Tone.fg)
                        Spacer(minLength: 8)
                        Image(systemName: "chevron.up.chevron.down").font(.system(size: 11)).foregroundStyle(Tone.fg3)
                    }
                    .deskField()
                }
                .accessibilityLabel("Device")
                HStack(spacing: 8) {
                    TextField("Folder", text: $folder, prompt: Text(verbatim: "~/hunts/acme")).plainEntry().deskField().accessibilityIdentifier("project-folder")
                    Button("Browse") { browsing = true }.buttonStyle(CVButton(look: .outline, height: 44))
                }
            }
            DeskField(label: "In scope", optional: true, error: wrong(.inside)) {
                TextField("In scope", text: $inside, prompt: Text(verbatim: "app.acme.test\n*.api.acme.test"), axis: .vertical).lineLimit(2...8).plainEntry().deskField()
            }
            DeskField(label: "Out of scope", optional: true,
                      help: "One host per line. A host that is not listed is asked about before any call, and a scope.yaml already in the folder is kept as it is.", error: wrong(.outside)) {
                TextField("Out of scope", text: $outside, prompt: Text(verbatim: "pay.acme.test"), axis: .vertical).lineLimit(2...8).plainEntry().deskField()
            }
            DeskField(label: "What every chat of this project is told", optional: true, error: wrong(.brief)) {
                TextField("Brief", text: $brief, prompt: Text("The goal, the test accounts to use, what to leave alone."), axis: .vertical).lineLimit(3...10).deskField()
            }
            if let p = problem, p.at == .hub {
                Text(verbatim: p.text).font(.sans(13.5)).foregroundStyle(Tone.fault)
                if let held = p.held { Button("Open it") { dismiss(); open(held) }.buttonStyle(CVButton(look: .outline, height: 44)) }
            }
        }
        .onAppear { if !computers.contains(where: { $0.id == device }), let first = computers.first { device = first.id } }
        // a folder belongs to its computer
        .onChange(of: device) { folder = "" }
        .sheet(isPresented: $browsing) { FolderBrowser(client: hub.client, device: device, start: folder.isEmpty ? nil : folder) { folder = $0 } }
    }

    private func wrong(_ f: Field) -> String? { problem?.at == f ? problem?.text : nil }

    private func check() -> (Field, String)? {
        let n = name.trimmingCharacters(in: .whitespaces)
        if n.isEmpty { return (.name, "Give the project a name.") }
        if n.utf16.count > SecurityProject.nameMax { return (.name, "At most \(SecurityProject.nameMax) characters.") }
        if folder.trimmingCharacters(in: .whitespaces).isEmpty { return (.folder, "Pick a folder for the project.") }
        for (at, text) in [(Field.inside, inside), (.outside, outside)] {
            let list = SecurityProjects.hosts(text)
            if list.count > 100 { return (at, "At most 100 hosts. This list has \(list.count).") }
            if let long = list.first(where: { $0.utf16.count > 253 }) { return (at, "\(long.prefix(40))… is too long for a host name.") }
        }
        if brief.utf16.count > SecurityProject.briefMax { return (.brief, "At most \(SecurityProject.briefMax) characters. This has \(brief.utf16.count).") }
        return nil
    }

    private func create() async {
        guard !busy else { return }
        if let (at, text) = check() { problem = (at, text, nil); return }
        problem = nil
        busy = true
        defer { busy = false }
        let place = folder.trimmingCharacters(in: .whitespaces)
        do {
            let made = try await hub.securityProjects.create(.init(
                name: name.trimmingCharacters(in: .whitespaces), device: device, cwd: place, brief: brief.trimmingCharacters(in: .whitespacesAndNewlines),
                inScope: SecurityProjects.hosts(inside), outOfScope: SecurityProjects.hosts(outside)))
            dismiss()
            open(made.id)
        } catch {
            let words = ReviewStore.words(error)
            guard ReviewSupport.stale(error) else {
                problem = (.hub, ReviewSupport.missing(error) ? "This hub does not keep Security projects yet. Update the hub." : words, nil)
                return
            }
            // the folder is a project already: the list says which
            await hub.securityProjects.load()
            let held = hub.securityProjects.items.first { ($0.project.device == device && $0.project.cwd == place) || words.contains($0.id) }?.project
            problem = (.hub, held.map { "This folder is the project \($0.name) already\($0.archived ? ", in Archived" : "")." } ?? words, held?.id)
        }
    }
}
