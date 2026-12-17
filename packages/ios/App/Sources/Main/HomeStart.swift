import ConclaveKit
import SwiftUI

/// The knot and "Good evening, Kai." by the local time (web Greeting); a page left open says when it turns.
struct Greeting: View {
    let hub: HubModel

    var body: some View {
        TimelineView(.everyMinute) { ctx in
            VStack(spacing: 18) {
                KnotMark(size: 56)
                Text(NewChat.greeting(NewChat.name(hub.me, uiName: hub.uiName), hour: Calendar.current.component(.hour, from: ctx.date)))
                    .font(.sans(26, .semibold)).foregroundStyle(Tone.fg)
                    .multilineTextAlignment(.center)
                    .accessibilityAddTraits(.isHeader)
            }
        }
    }
}

/// The detail column with nothing open (web Home): the greeting, what waits on you, and a box that
/// starts a conversation in the sidebar's mode, with Incognito and its memory, and Options (the New
/// session sheet with the words typed so far).
struct HomeStart: View {
    let hub: HubModel
    let open: (String) -> Void
    let inbox: () -> Void
    var page: (SidePage) -> Void = { _ in }
    @AppStorage("sideMode") private var sideMode = "chat"
    @State private var later: [Setup.Step] = []
    @State private var text = ""
    @State private var form = NewChat.Form()
    @State private var sending = false
    @State private var options = false

    private var mode: StartMode { StartMode(rawValue: sideMode) ?? .chat }
    private var words: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

    /// The Next look keeps Classic's Home too (owner, 2026-12-17); it takes the palette through Tone.
    var body: some View { classicBody }

    /// Not shown (body above): the lake hero with the boats, the box on its lower edge, then Pick up. Kept for a theme pack's own Home (web useNextHome).
    private var nextBody: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                NextHomeHero(hub: hub, inbox: inbox)
                box.padding(.horizontal, 16).padding(.top, -34)
                NextPickUp(hub: hub, open: open).padding(.top, 24)
                if !later.isEmpty { laterList.padding(.top, 24) }
            }
            .padding(.horizontal, 20).padding(.vertical, 16)
            .frame(maxWidth: 760)
            .frame(maxWidth: .infinity)
        }
        .task(id: hub.deviceTick) { later = await SetupLater.left(hub) }
        .sheet(isPresented: $options) {
            NewChatSheet(hub: hub, form: sheetForm) { open($0) }
        }
        .accessibilityIdentifier("next-home")
    }

    private var classicBody: some View {
        VStack(spacing: 0) {
            Spacer()
            Greeting(hub: hub)
            if let need = NewChat.needWords(hub.approvals.count + hub.questions.count) {
                Button(need) { inbox() }
                    .font(.sans(14, .medium)).foregroundStyle(Tone.signal).buttonStyle(.plain)
                    .padding(.top, 10)
                    .accessibilityIdentifier("home-need")
            }
            box.padding(.top, 28)
            if !later.isEmpty { laterList.padding(.top, 28) }
            Spacer()
            Spacer()
        }
        .task(id: hub.deviceTick) { later = await SetupLater.left(hub) }
        .padding(.horizontal, 32)
        .frame(maxWidth: 720)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .sheet(isPresented: $options) {
            NewChatSheet(hub: hub, form: sheetForm) { open($0) }
        }
        #if DEBUG
        .onAppear { if ProcessInfo.processInfo.arguments.contains("-incognito"), !form.incognito { form.toggleIncognito() } }
        #endif
    }

    /// The box's words and privacy, in the sidebar mode's style.
    private var sheetForm: NewChat.Form {
        var f = form
        f.prompt = text
        if mode == .chat { f.mode = .chat }
        return f
    }

    private var box: some View {
        VStack(alignment: .leading, spacing: 10) {
            TextField("Ask anything", text: $text, axis: .vertical)
                .lineLimit(1...8)
                .font(.sans(15)).foregroundStyle(Tone.fg)
                .accessibilityIdentifier("home-box")
            HStack(spacing: 6) {
                Button { form.toggleIncognito() } label: {
                    Image(systemName: "eyeglasses").font(.system(size: 15, weight: form.incognito ? .semibold : .regular))
                        .foregroundStyle(form.incognito ? Tone.fg : Tone.fg3)
                        .frame(width: 32, height: 32).contentShape(Rectangle())
                }
                .buttonStyle(QuietPress(radius: Radius.r2, selected: form.incognito, selectedFill: Tone.hover))
                .accessibilityLabel("Incognito")
                .accessibilityValue(form.incognito ? "on" : "off")
                .accessibilityIdentifier("home-incognito")
                if form.incognito {
                    Picker("Memory", selection: $form.memory) {
                        ForEach(SessionModes.memories, id: \.memory) { Text("Memory: " + $0.label).tag($0.memory) }
                    }
                    .pickerStyle(.menu).font(.sans(13)).tint(Tone.fg2)
                }
                Spacer(minLength: 0)
                Button("Options") { options = true }
                    .buttonStyle(CVButton(look: .quiet))
                    .accessibilityIdentifier("home-options")
                Button { Task { await send() } } label: {
                    Image(systemName: "arrow.up").font(.system(size: 14, weight: .semibold)).foregroundStyle(Tone.bg)
                        .frame(width: 32, height: 32).background(Circle().fill(words.isEmpty ? Tone.fg4 : Tone.fg))
                }
                .buttonStyle(.plain)
                .keyboardShortcut(.return, modifiers: .command)
                .disabled(words.isEmpty || sending)
                .accessibilityLabel("Send")
                .accessibilityIdentifier("home-send")
            }
            if form.incognito {
                Text("Incognito. " + (mode.inFolders ? NewChat.codeIncognitoLine : NewChat.incognitoLine))
                    .font(.sans(12)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(14)
        .panel(Tone.raise, radius: Radius.tile, border: Tone.rule2)
    }

    /// Set up later (web SetupLaterSection): the old setup pages still to do, until hidden.
    private var laterList: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text("Set up later").font(.sans(13, .semibold)).foregroundStyle(Tone.fg2)
                Text("\(later.count)").font(.sans(12)).foregroundStyle(Tone.fg3)
                Spacer()
                Button("Hide") { Task { await hide() } }
                    .buttonStyle(CVButton(look: .quiet))
                    .accessibilityIdentifier("home-later-hide")
            }
            .padding(.bottom, 4)
            ForEach(later, id: \.id) { s in
                Button { page(SetupLater.page(s.id)) } label: {
                    HStack(alignment: .firstTextBaseline, spacing: 16) {
                        Text(s.name).font(.sans(13.5, .medium)).foregroundStyle(Tone.fg)
                        Spacer(minLength: 0)
                        Text(s.line).font(.sans(12.5)).foregroundStyle(Tone.fg3).lineLimit(1)
                    }
                    .padding(.vertical, 10).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("home-later-" + s.id)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("home-later")
    }

    private func hide() async {
        if (try? await hub.client.patchConfig(Setup.hideLaterPatch)) != nil { later = [] }
    }

    private func send() async {
        guard !words.isEmpty, !sending else { return }
        sending = true
        if let id = await hub.newSession(mode, prompt: words, incognito: form.incognito, memory: form.incognito ? form.memory : .save) {
            text = ""
            form = NewChat.Form()
            open(id)
        }
        sending = false
    }
}

/// Set up later's facts from the hub, and the page each item opens.
enum SetupLater {
    /// Owner only; empty when loading fails.
    @MainActor static func left(_ hub: HubModel) async -> [Setup.Step] {
        guard hub.me?.role == "owner", let config = try? await hub.client.hubConfig() else { return [] }
        return Setup.laterLeft(config, await facts(hub, config))
    }

    @MainActor static func facts(_ hub: HubModel, _ config: JSONValue?) async -> Setup.LaterFacts {
        async let routines = try? hub.client.routines()
        async let channels = try? hub.client.notifyDevices()
        let model = ConfigPath.value(config, "defaultModel")?.string ?? hub.info?.defaultModel
        return Setup.LaterFacts(
            logins: Setup.logins(config),
            defaultUsable: Setup.modelUsable(model, hub.models),
            imported: hub.sessions.filter { $0.tags.contains("imported") }.count,
            devices: hub.devices.count,
            channels: (await channels)?.count ?? 0,
            routines: (await routines)?.count ?? 0)
    }

    static func page(_ id: String) -> SidePage {
        switch id {
        case "extensions": .extensions
        case "agents": .agents
        case "import": .memory
        case "devices": .devices
        case "routines": .routines
        default: .settings
        }
    }
}
