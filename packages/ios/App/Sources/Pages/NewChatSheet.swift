import ConclaveKit
import SwiftUI

/// New session (web NewChatSheet): the style, who answers (agent and model, jurors and a judge, or two
/// debaters), Loop's check, where it runs, permissions, incognito and memory, and an optional first
/// message. ⌥⌘N, More and the start box's Options open it.
struct NewChatSheet: View {
    let hub: HubModel
    let created: (String) -> Void
    @State private var f: NewChat.Form
    @State private var browsing = false
    @State private var starting = false
    @State private var startError: String?
    @Environment(\.dismiss) private var dismiss
    @Environment(\.horizontalSizeClass) private var sizeClass

    init(hub: HubModel, form: NewChat.Form = NewChat.Form(), created: @escaping (String) -> Void) {
        self.hub = hub
        self.created = created
        _f = State(initialValue: form)
    }

    private var phone: Bool { Metrics(sizeClass).compact }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                HStack {
                    Text("New session").font(.sans(18, .semibold)).foregroundStyle(Tone.fg).accessibilityAddTraits(.isHeader)
                    Spacer()
                    Button("Cancel") { dismiss() }.buttonStyle(CVButton(look: .quiet))
                }
                styleField
                VStack(alignment: .leading, spacing: 10) {
                    whoFields
                    placeRow
                    if f.picksPermission { permissionRow }
                }
                privacyField
                promptField
                footer
            }
            .padding(24)
            .frame(maxWidth: 560)
            .frame(maxWidth: .infinity)
        }
        .background(Tone.bg.ignoresSafeArea())
        .task { await hub.loadAgents() }
        .sheet(isPresented: $browsing) {
            FolderBrowser(client: hub.client, device: f.device, start: f.cwd, choose: { _ in }, devices: hub.devices.filter { hub.me?.role != "member" || $0.id != "local" }, chooseOn: { f.device = $0; f.cwd = $1 })
        }
        .accessibilityIdentifier("new-chat-sheet")
    }

    // MARK: Style

    private var styleField: some View {
        let desc = SessionModes.styles.first { $0.mode == f.mode }?.line ?? ""
        let options = SessionModes.styles.map { ($0.mode, $0.label) }
        return VStack(alignment: .leading, spacing: 6) {
            label("Style")
            ScrollView(.horizontal) { Segmented(options: options, selection: $f.mode) }
                .scrollIndicators(.hidden)
                .accessibilityIdentifier("new-chat-style")
            Text(desc + ".").font(.sans(phone ? 13 : 12)).foregroundStyle(Tone.fg3)
        }
    }

    // MARK: Who answers

    @ViewBuilder private var whoFields: some View {
        switch f.mode {
        case .jury:
            row("Jurors") { jurorsMenu }
            row("Judge") { modelMenu(f.judge, none: "This session's model", id: "new-chat-judge") { f.judge = $0 } }
        case .debate:
            row("Debaters") {
                VStack(spacing: 6) {
                    modelMenu(f.debateA, none: nil, id: "new-chat-debater-a") { f.debateA = $0 ?? f.debateA }
                    modelMenu(f.debateB, none: nil, id: "new-chat-debater-b") { f.debateB = $0 ?? f.debateB }
                }
            }
            row("Rounds") {
                Stepper("\(f.rounds) \(f.rounds == 1 ? "round" : "rounds")", value: $f.rounds, in: 1...6)
                    .font(.sans(14)).foregroundStyle(Tone.fg)
            }
            row("Judge") { modelMenu(f.judge, none: "This session's model", id: "new-chat-judge") { f.judge = $0 } }
        default:
            row("Agent") { agentMenu }
            row("Model") { modelMenu(f.model, none: "The agent's model", id: "new-chat-model") { f.model = $0 } }
            if f.mode == .loop { loopRows }
        }
    }

    private var agentMenu: some View {
        Menu {
            ForEach(hub.agents.filter { $0.subagent != true }, id: \.name) { a in
                Button { pickAgent(a) } label: { checked(a.name, on: a.name == f.agent) }
            }
        } label: { field(f.agent) }
        .accessibilityIdentifier("new-chat-agent")
    }

    /// web pickAgent: the agent brings its model, computer and permissions.
    private func pickAgent(_ a: AgentDef) {
        f.agent = a.name
        if let m = a.model { f.model = m }
        if let d = a.device { f.device = d; f.cwd = nil }
        if let p = a.permissionMode.flatMap(PermissionMode.init) { f.permission = p }
    }

    private func modelName(_ ref: String) -> String {
        let n = hub.models.lazy.flatMap(\.models).first { $0.fullRef == ref }?.name ?? ""
        return n.isEmpty ? ModelRefs.displayName(ref) : n
    }

    /// A model from the hub's list, by maker; `none` is the "use the default" choice.
    private func modelMenu(_ value: String?, none: String?, id: String, _ set: @escaping (String?) -> Void) -> some View {
        Menu {
            if let none { Button { set(nil) } label: { checked(none, on: value == nil) } }
            ForEach(hub.models.filter { !$0.models.isEmpty }, id: \.provider) { g in
                Section(g.name.isEmpty ? g.provider : g.name) {
                    ForEach(g.models) { mi in
                        Button { set(mi.fullRef) } label: { checked(mi.name.isEmpty ? ModelRefs.displayName(mi.fullRef) : mi.name, on: value == mi.fullRef) }
                    }
                }
            }
        } label: { field(value.map(modelName) ?? none ?? "") }
        .accessibilityIdentifier(id)
    }

    /// Jurors: several models; the menu stays open while you tick them, and the last one stays.
    private var jurorsMenu: some View {
        let names = f.jurors.map(modelName).joined(separator: ", ")
        return Menu {
            ForEach(hub.models.filter { !$0.models.isEmpty }, id: \.provider) { g in
                Section(g.name.isEmpty ? g.provider : g.name) {
                    ForEach(g.models) { mi in
                        let on = f.jurors.contains(mi.fullRef)
                        Button {
                            if on { if f.jurors.count > 1 { f.jurors.removeAll { $0 == mi.fullRef } } } else { f.jurors.append(mi.fullRef) }
                        } label: { checked(mi.name.isEmpty ? ModelRefs.displayName(mi.fullRef) : mi.name, on: on) }
                    }
                }
            }
        } label: { field("\(f.jurors.count) \(f.jurors.count == 1 ? "juror" : "jurors"): \(names)") }
        .menuActionDismissBehavior(.disabled)
        .accessibilityIdentifier("new-chat-jurors")
    }

    @ViewBuilder private var loopRows: some View {
        row("Until") {
            TextField("A command that must pass, like bun test", text: $f.untilCommand)
                .font(.mono(13.5)).foregroundStyle(Tone.fg)
                .autocorrectionDisabled().textInputAutocapitalization(.never)
                .padding(.horizontal, 12).frame(minHeight: 38)
                .panel(Tone.raise, radius: Radius.r3, border: Tone.rule2)
                .accessibilityIdentifier("new-chat-until")
        }
        row("At most") {
            Stepper("\(f.maxIterations) rounds", value: $f.maxIterations, in: 1...50)
                .font(.sans(14)).foregroundStyle(Tone.fg)
        }
    }

    // MARK: Where and how

    private var placeRow: some View {
        let place = hub.devices.first { $0.id == f.device }.map(FolderWords.placeName) ?? (f.device == "local" ? "Hub" : f.device)
        return row("Runs on") {
            VStack(alignment: .leading, spacing: 6) {
                Menu {
                    ForEach(FolderWords.computers(hub.devices)) { d in
                        Button { f.device = d.id; f.cwd = nil } label: { checked(FolderWords.placeName(d), on: d.id == f.device) }
                    }
                } label: { field(place) }
                .accessibilityIdentifier("new-chat-device")
                HStack(spacing: 8) {
                    Button(f.cwd.map { ($0 as NSString).lastPathComponent } ?? "Choose a folder…", systemImage: "folder") { browsing = true }
                        .buttonStyle(CVButton(look: .outline))
                        .accessibilityIdentifier("new-chat-folder")
                    if f.cwd != nil { Button("No folder") { f.cwd = nil }.buttonStyle(CVButton(look: .quiet)) }
                }
            }
        }
    }

    private var permissionRow: some View {
        let cur = SessionModes.permissions.first { $0.mode == f.permission }
        return row("Permissions") {
            Menu {
                ForEach(SessionModes.permissions, id: \.mode) { p in
                    Button { f.permission = p.mode } label: { checked(p.label, on: p.mode == f.permission) }
                }
            } label: { field(cur?.label ?? "", tint: f.permission == .bypass ? Tone.fault : Tone.fg) }
            .accessibilityIdentifier("new-chat-permission")
        }
    }

    // MARK: Incognito, memory, first message

    private var privacyField: some View {
        VStack(alignment: .leading, spacing: 8) {
            Toggle(isOn: Binding(get: { f.incognito }, set: { _ in f.toggleIncognito() })) {
                Label("Incognito", systemImage: "eyeglasses").font(.sans(14, .medium)).foregroundStyle(Tone.fg)
            }
            .tint(Tone.signal)
            .accessibilityIdentifier("new-chat-incognito")
            if f.incognito {
                Text(f.picksPermission ? NewChat.codeIncognitoLine : NewChat.incognitoLine)
                    .font(.sans(phone ? 13 : 12)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
            }
            label("Memory")
            Segmented(options: SessionModes.memories.map { ($0.memory, $0.label) }, selection: $f.memory)
                .accessibilityIdentifier("new-chat-memory")
            Text(SessionModes.memories.first { $0.memory == f.memory }?.line ?? "").font(.sans(phone ? 13 : 12)).foregroundStyle(Tone.fg3)
        }
    }

    private var promptField: some View {
        VStack(alignment: .leading, spacing: 6) {
            label("First message")
            TextField("Optional. Start empty and write in the session instead.", text: $f.prompt, axis: .vertical)
                .lineLimit(3...10)
                .font(.sans(15)).foregroundStyle(Tone.fg)
                .padding(12)
                .panel(Tone.raise, radius: Radius.r3, border: Tone.rule2)
                .accessibilityIdentifier("new-chat-prompt")
        }
    }

    private var footer: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let startError { Text(startError).font(.sans(13)).foregroundStyle(Tone.fault).fixedSize(horizontal: false, vertical: true) }
            Button(starting ? "Starting…" : "Start session") { Task { await start() } }
                .buttonStyle(CVButton(look: .solid, height: 40, full: true))
                .keyboardShortcut(.return, modifiers: .command)
                .disabled(starting || (f.mode == .jury && f.jurors.isEmpty))
                .accessibilityIdentifier("new-chat-start")
            if !phone { Text("⌘↩ starts it").font(.sans(12)).foregroundStyle(Tone.fg3) }
        }
    }

    private func start() async {
        starting = true
        startError = nil
        if let id = await hub.create(f.input) {
            created(id)
            dismiss()
        } else {
            startError = hub.error ?? "The hub did not start it."
        }
        starting = false
    }

    // MARK: Parts

    private func label(_ t: String) -> some View {
        Text(t).font(.sans(phone ? 13 : 12.5, .medium)).foregroundStyle(Tone.fg2)
    }

    /// web Row: the label beside the field on iPad, over it on a phone.
    private func row<C: View>(_ t: String, @ViewBuilder _ content: () -> C) -> some View {
        let layout = phone ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4)) : AnyLayout(HStackLayout(alignment: .center, spacing: 12))
        return layout {
            label(t).frame(width: phone ? nil : 96, alignment: .leading)
            content().frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    /// A picker's face: the value and the up-down chevron, as a field.
    private func field(_ text: String, tint: Color = Tone.fg) -> some View {
        HStack(spacing: 6) {
            Text(text).font(.sans(14)).foregroundStyle(tint).lineLimit(1)
            Spacer(minLength: 6)
            Image(systemName: "chevron.up.chevron.down").font(.system(size: 10, weight: .semibold)).foregroundStyle(Tone.fg3)
        }
        .padding(.horizontal, 12)
        .frame(maxWidth: .infinity, minHeight: phone ? 44 : 38)
        .panel(Tone.raise, radius: Radius.r3, border: Tone.rule2)
        .contentShape(Rectangle())
    }

    @ViewBuilder private func checked(_ t: String, on: Bool) -> some View {
        if on { Label(t, systemImage: "checkmark") } else { Text(t) }
    }
}
