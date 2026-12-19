import ConclaveKit
import PhotosUI
import SwiftUI

/// The plans this chat runs on and their live limits, for the limits chip and the near-limit line
/// (web PlanChips useChatFamilies). Accounts are read once, limits every 30 s while the composer shows.
@MainActor @Observable
final class PlanWatch {
    var status: AccountsStatus?
    var limits: [LimitState] = []
    var now: Int64 = 0
    /// Near-limit lines dismissed until their window resets (web sessionStorage limit-heads-up:).
    static var dismissed: Set<String> = []

    func run(_ client: ConclaveClient) async {
        if status == nil {
            status = try? await client.accounts()
            fallback = ChatLimits.usageFallback(try? await client.hubConfig())
        }
        while !Task.isCancelled {
            if let l = try? await client.limits() { limits = l }
            now = Int64(Date().timeIntervalSince1970 * 1000)
            try? await Task.sleep(for: .seconds(30))
        }
    }

    /// The owner's usage fallback models (config models.limitFallback), read with the accounts.
    var fallback: [String] = []

    func families(_ s: Session, children: [Session], defaultModel: String?) -> [ChatLimits.Family] {
        guard let status else { return [] }
        return ChatLimits.families(s, children: children, defaultModel: defaultModel, fallback: fallback, status)
    }
}

/// The near-limit line above the composer (web Notices LimitHeadsUp): warn text, Switch model, dismiss.
struct LimitHeadsUpLine: View {
    let watch: PlanWatch
    let session: Session
    var children: [Session] = []
    var defaultModel: String?
    let switchModel: () -> Void
    @State private var gone = 0

    var body: some View {
        let h = ChatLimits.headsUp(watch.families(session, children: children, defaultModel: defaultModel), watch.limits, now: watch.now)
        if let h, gone >= 0, session.status != .waitingReset, !PlanWatch.dismissed.contains(h.key) {
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                Text(h.text).font(.sans(12)).foregroundStyle(Tone.warn).frame(maxWidth: .infinity, alignment: .leading)
                Button("Switch model", action: switchModel).font(.sans(12)).foregroundStyle(Tone.fg2).buttonStyle(.plain)
                Button {
                    PlanWatch.dismissed.insert(h.key)
                    gone += 1
                } label: { Image(systemName: "xmark").font(.system(size: 10, weight: .semibold)).foregroundStyle(Tone.fg3).frame(width: 24, height: 24).contentShape(Rectangle()) }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Dismiss")
            }
            .padding(.horizontal, 4)
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("limit-heads-up")
        }
    }
}

/// The limits chip (web PlanChips): each plan in use with its fullest window, "neu-claude · 5h 42%";
/// a tap lists them all.
struct PlanChip: View {
    let watch: PlanWatch
    let session: Session
    var children: [Session] = []
    var defaultModel: String?
    @State private var open = false
    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        let shown = watch.families(session, children: children, defaultModel: defaultModel).compactMap { f in ChatLimits.tightest(f, watch.limits).map { (f, $0) } }
        if !shown.isEmpty {
            Button { open = true } label: {
                // Next look: one line with the tightest plan and +N, so several agents never crowd the row
                if NextLook.shared.on, let line = ChatLimits.usageLine(shown.map(\.0), watch.limits, now: watch.now) {
                    HStack(spacing: 6) {
                        // a phone says "62% left" beside Edits; the popover has the rest (r8 DESIGN 3)
                        Text(Metrics(sizeClass).compact ? (line.used >= 100 ? "Limit reached" : "\(100 - line.used)% left") : line.text).foregroundStyle(line.used >= 80 ? tone(line.used) : Tone.fg3).monospacedDigit().lineLimit(1)
                        if line.more > 0 { Text("+\(line.more)").foregroundStyle(Tone.fg3) }
                    }
                    .font(.sans(12)).padding(.horizontal, 6).frame(minHeight: 32).contentShape(Rectangle())
                } else {
                    HStack(spacing: 10) {
                        // a desktop has room for three, the fullest first when there are more
                        ForEach(Array(shown.sorted { $0.1.used > $1.1.used }.prefix(3)), id: \.0.vendor) { x in
                            Text(ChatLimits.chipWords(x.1, now: watch.now)).foregroundStyle(tone(x.1.used)).monospacedDigit().lineLimit(1)
                        }
                        if shown.count > 3 { Text("+\(shown.count - 3)").foregroundStyle(Tone.fg3) }
                    }
                    .font(.sans(12)).padding(.horizontal, 6).frame(height: 26).contentShape(Rectangle())
                }
            }
            .buttonStyle(QuietPress(radius: Radius.r1))
            .accessibilityLabel("Limits: " + shown.map { "\($0.0.name) \(ChatLimits.chipWords($0.1, now: watch.now))" }.joined(separator: ", "))
            .accessibilityIdentifier("plan-chip")
            .popover(isPresented: $open) {
                VStack(alignment: .leading, spacing: 10) {
                    Text("Limits").font(.sans(13, .medium)).foregroundStyle(Tone.fg)
                    ForEach(shown, id: \.0.vendor) { x in
                        let f = x.0, t = x.1
                        VStack(alignment: .leading, spacing: 2) {
                            Text(f.name).font(.sans(12, .medium)).foregroundStyle(Tone.fg2)
                            ForEach(f.uses, id: \.account.id) { u in
                                Text(ChatLimits.markedName(u.account) + (u.role == .next ? ", next" : "")).font(.sans(12)).foregroundStyle(Tone.fg3)
                            }
                            Text("\(t.window.name) \(t.used)% used" + (t.window.resetsAt.map { ", resets " + ChatLimits.resetWords($0, now: watch.now) } ?? ""))
                                .font(.sans(12)).foregroundStyle(tone(t.used)).monospacedDigit()
                        }
                    }
                }
                .padding(14)
                .frame(idealWidth: 320)
                .presentationCompactAdaptation(.popover)
            }
        }
    }

    private func tone(_ used: Int) -> Color { used >= 90 ? Tone.fault : used >= 70 ? Tone.warn : Tone.fg2 }
}

/// The permission chip (web PermissionPicker look text): the mode's label; Bypass reads red.
struct PermissionChip: View {
    let hub: HubModel
    let session: Session

    var body: some View {
        let cur = SessionModes.permissions.first { $0.mode == session.permissionMode }
        let bypass = session.permissionMode == .bypass
        Menu {
            Section("Permissions") {
                ForEach(SessionModes.permissions, id: \.mode) { p in
                    Button { if p.mode != session.permissionMode { Task { await hub.update(session.id, SessionPatch(permissionMode: p.mode)) } } } label: {
                        Text(p.label)
                        Text(p.line)
                        if p.mode == session.permissionMode { Image(systemName: "checkmark") }
                    }
                }
            }
        } label: {
            Text(cur?.label ?? "Permissions").font(.sans(12, bypass ? Font.Weight.medium : Font.Weight.regular)).lineLimit(1)
                .foregroundStyle(bypass ? Tone.fault : Tone.fg2)
                .padding(.horizontal, 6).frame(height: 26)
                .background(bypass ? Tone.fault.opacity(0.14) : .clear, in: RoundedRectangle(cornerRadius: Radius.r1))
                .contentShape(Rectangle())
        }
        .accessibilityLabel(bypass ? "Permission: Bypass" : "Permissions")
        .accessibilityValue(cur?.label ?? "")
        .accessibilityIdentifier("permission-chip")
    }
}

/// The folder and device chip (web Where FolderChip): "conclave/web · MacBook"; Choose folder, or run on another computer.
struct FolderChip: View {
    let hub: HubModel
    let chat: ChatModel
    let session: Session
    @State private var browsing = false

    private var computers: [Device] {
        let member = hub.me?.role == "member"
        return FolderWords.computers(hub.devices).filter { !member || $0.id != "local" }
    }

    private var shown: String? {
        session.cwd.isEmpty || session.cwd == "~" ? nil : ToolSummary.shortPath(session.cwd, segments: 2)
    }

    private var place: String {
        guard let d = hub.devices.first(where: { $0.id == session.device }) else { return session.device }
        return FolderWords.placeName(d)
    }

    private var spoken: String {
        let folder: String = shown == nil ? "Choose folder" : "Folder, " + session.cwd
        return computers.count > 1 ? folder + ", on " + place : folder
    }

    @ViewBuilder private var chipLabel: some View {
        let font: Font = shown == nil ? Font.sans(12) : Font.mono(12)
        let ink: Color = shown == nil ? Tone.fg : Tone.fg2
        HStack(spacing: 4) {
            Image(systemName: "folder").font(.system(size: 11)).foregroundStyle(Tone.fg3)
            Text(shown ?? "Choose folder").font(font).foregroundStyle(ink).lineLimit(1).truncationMode(.head)
            if computers.count > 1 { Text("· " + place).font(.sans(12)).foregroundStyle(Tone.fg3).lineLimit(1) }
        }
        .padding(.horizontal, 6).frame(height: 26).contentShape(Rectangle())
    }

    var body: some View {
        let devices = computers.count > 1
        Menu {
            Button { browsing = true } label: { Label("Choose folder…", systemImage: "folder") }
            if devices {
                Section("Run on") {
                    ForEach(computers) { d in
                        Button { Task { await move(d) } } label: {
                            Text(FolderWords.placeName(d))
                            if d.id == session.device { Image(systemName: "checkmark") }
                        }
                        .disabled(!d.online && d.id != "local")
                    }
                }
            }
        } label: { chipLabel }
        .accessibilityLabel(spoken)
        .accessibilityIdentifier("folder-chip")
        .sheet(isPresented: $browsing) {
            // the device row lists another computer's folders too: a folder there moves the session to it
            FolderBrowser(client: hub.client, device: session.device, start: session.cwd.isEmpty ? nil : session.cwd, choose: { _ in }, devices: computers.count > 1 ? hub.devices.filter { hub.me?.role != "member" || $0.id != "local" } : [], chooseOn: { dev, cwd in
                Task {
                    if dev == session.device {
                        if let why = await hub.place(session.id, SessionPlacePatch(cwd: cwd)) { chat.sendError = why }
                        return
                    }
                    do {
                        let r = try await hub.client.moveSession(session.id, device: dev, cwd: cwd)
                        if let s = r.session { hub.apply(.sessionUpdated(s)) }
                        if !r.resolved { chat.notice = r.line.isEmpty ? "It did not move." : r.line }
                    } catch {
                        chat.sendError = error.localizedDescription
                    }
                }
            })
        }
    }

    /// Run the session on another computer: the hub finds the same folder there, or says why not.
    private func move(_ d: Device) async {
        guard d.id != session.device else { return }
        do {
            let r = try await hub.client.moveSession(session.id, device: d.id)
            if let s = r.session { hub.apply(.sessionUpdated(s)) }
            if !r.resolved { chat.notice = r.line.isEmpty ? "It did not move." : r.line }
        } catch {
            chat.sendError = error.localizedDescription
        }
    }
}

/// Jury, Debate and Loop setup on the row (web pickers JurorsPicker, DebatersPicker, LoopPicker): the
/// chip says the setup, its popover edits it mid-session; each change saves at once.
struct ModeSetupChip: View {
    let hub: HubModel
    let session: Session
    @State private var open = false

    var body: some View {
        if let words = SessionModes.setupWords(session.mode, session.modeConfig) {
            Button { open = true } label: {
                Text(words).font(.sans(12)).foregroundStyle(Tone.fg2).lineLimit(1)
                    .padding(.horizontal, 6).frame(height: 26).contentShape(Rectangle())
            }
            .buttonStyle(QuietPress(radius: Radius.r1))
            .accessibilityLabel(session.mode == .jury ? "Jurors" : session.mode == .debate ? "Debaters" : "Loop until")
            .accessibilityValue(words)
            .accessibilityIdentifier("mode-setup-chip")
            // CI screenshots: `-openSetup` opens the panel once the composer is laid out
            .task {
                guard ProcessInfo.processInfo.arguments.contains("-openSetup") else { return }
                try? await Task.sleep(for: .seconds(2))
                open = true
            }
            .popover(isPresented: $open) {
                ModeSetupPanel(hub: hub, session: session)
                    .frame(idealWidth: 360, idealHeight: 480)
                    .presentationCompactAdaptation(.sheet)
                    .presentationDetents([.medium, .large])
            }
        }
    }
}

private struct ModeSetupPanel: View {
    let hub: HubModel
    let session: Session
    @State private var cfg: JSONObject = [:]
    /// Compares with the last setup sent, not the session, which lags while a PATCH is on its way.
    @State private var saver: DraftSaver<JSONObject>?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                switch session.mode {
                case .jury: jury
                case .debate: debate
                default: loop
                }
            }
            .padding(14)
        }
        .background(Tone.raise)
        .onAppear {
            cfg = SessionModes.setup(session.mode, session.modeConfig)
            if saver == nil { saver = DraftSaver(cfg) }
        }
        // typed text saves when the panel closes
        .onDisappear { save() }
    }

    private var rows: [ModelPicks.Row] { ModelPicks.groups(hub.models).flatMap(\.rows).filter { !$0.harness } }

    private func save() {
        guard !cfg.isEmpty, let saver else { return }
        let id = session.id, mode = session.mode, base = session.modeConfig, hub = hub
        saver.save(cfg) { v in await hub.update(id, SessionModes.setupPatch(mode, v, base)) }
    }

    private func set(_ key: String, _ v: JSONValue?, now: Bool = true) {
        cfg[key] = v
        if now { save() }
    }

    private func label(_ t: String) -> some View { Text(t).font(.sans(12, .medium)).foregroundStyle(Tone.fg2) }

    private func modelMenu(_ given: String?, _ pick: @escaping (String) -> Void) -> some View {
        // a chat with no model and no judge set: "Choose a model", as the web's ModelPicker
        let value = given?.isEmpty == false ? given : nil
        return Menu {
            ForEach(rows, id: \.ref) { r in
                Button { pick(r.ref) } label: {
                    Text(r.label)
                    if r.ref == value { Image(systemName: "checkmark") }
                }
            }
        } label: {
            HStack {
                Text(value.map { ModelRefs.displayName($0) } ?? "Choose a model").font(.sans(13)).foregroundStyle(value == nil ? Tone.fg3 : Tone.fg)
                Spacer()
                Image(systemName: "chevron.down").font(.system(size: 9, weight: .semibold)).foregroundStyle(Tone.fg4)
            }
            .padding(.horizontal, 10).frame(height: 32)
            .panel(Tone.sunk, radius: Radius.r1, border: Tone.rule)
        }
    }

    private func judgeRow() -> some View {
        HStack {
            label("Judge")
            Spacer()
            modelMenu(cfg["judge"]?.string ?? session.model) { set("judge", .string($0)) }.frame(width: 200)
        }
    }

    private func segmented(_ title: String, _ options: [(String, String)], _ value: String, _ pick: @escaping (String) -> Void) -> some View {
        Picker(title, selection: Binding(get: { value }, set: pick)) {
            ForEach(options, id: \.0) { Text($0.1).tag($0.0) }
        }
        .pickerStyle(.segmented)
        .fixedSize()
    }

    @ViewBuilder private var jury: some View {
        let jurors = (cfg["jurors"]?.array ?? []).compactMap(\.string)
        label("Jurors")
        VStack(spacing: 0) {
            ForEach(rows, id: \.ref) { r in
                let on = jurors.contains(r.ref)
                Button {
                    let next = on ? jurors.filter { $0 != r.ref } : jurors + [r.ref]
                    // a jury needs one juror at least
                    if !next.isEmpty { set("jurors", .array(next.map { .string($0) })) }
                } label: {
                    HStack {
                        Text(r.label).font(.sans(13)).foregroundStyle(Tone.fg)
                        Spacer()
                        if on { Image(systemName: "checkmark").font(.system(size: 11, weight: .semibold)).foregroundStyle(Tone.fg) }
                    }
                    .padding(.horizontal, 8).frame(minHeight: 32).contentShape(Rectangle())
                }
                .buttonStyle(QuietPress(radius: Radius.r1, selected: on, selectedFill: Tone.hover))
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
        Rectangle().fill(Tone.rule).frame(height: 1)
        HStack {
            Text("How the judge decides").font(.sans(12)).foregroundStyle(Tone.fg3)
            Spacer()
            segmented("Strategy", [("synthesize", "Merge"), ("vote", "Vote"), ("rank", "Rank")], cfg["strategy"]?.string ?? "synthesize") { set("strategy", .string($0)) }
        }
        judgeRow()
        Toggle("Hide model names from the judge", isOn: Binding(get: { cfg["anonymize"]?.bool ?? true }, set: { set("anonymize", .bool($0)) }))
            .font(.sans(13)).tint(Tone.signal)
        Toggle("Jurors may read files", isOn: Binding(get: { cfg["jurorTools"]?.string == "readonly" }, set: { set("jurorTools", .string($0 ? "readonly" : "none")) }))
            .font(.sans(13)).tint(Tone.signal)
    }

    @ViewBuilder private var debate: some View {
        ForEach(["a", "b"], id: \.self) { k in
            label(k == "a" ? "First speaker" : "Second speaker")
            HStack(spacing: 8) {
                modelMenu(cfg[k]?.string) { set(k, .string($0)) }
                let stance = k == "a" ? "stanceA" : "stanceB"
                TextField("Argues for", text: Binding(get: { cfg[stance]?.string ?? "" }, set: { set(stance, $0.isEmpty ? nil : .string($0), now: false) }))
                    .font(.sans(13)).textFieldStyle(.roundedBorder).frame(width: 120)
                    .onSubmit(save)
                    .accessibilityLabel("Argues for")
            }
        }
        HStack {
            label("Rounds")
            Spacer()
            segmented("Rounds", ["1", "2", "3", "4"].map { ($0, $0) }, String(Int(cfg["rounds"]?.number ?? 2))) { set("rounds", .number(Double($0) ?? 2)) }
        }
        judgeRow()
    }

    @ViewBuilder private var loop: some View {
        label("Until this command exits 0")
        TextField("bun test", text: Binding(get: { cfg["untilCommand"]?.string ?? "" }, set: { set("untilCommand", $0.isEmpty ? nil : .string($0), now: false) }))
            .font(.mono(13)).textFieldStyle(.roundedBorder).textInputAutocapitalization(.never).autocorrectionDisabled()
            .onSubmit(save)
        label("Or until the output contains")
        TextField("All checks passed", text: Binding(get: { cfg["untilText"]?.string ?? "" }, set: { set("untilText", $0.isEmpty ? nil : .string($0), now: false) }))
            .font(.sans(13)).textFieldStyle(.roundedBorder)
            .onSubmit(save)
        HStack {
            label("At most")
            Spacer()
            segmented("Max iterations", ["4", "8", "16", "32"].map { ($0, "\($0) runs") }, String(Int(cfg["maxIterations"]?.number ?? 8))) { set("maxIterations", .number(Double($0) ?? 8)) }
        }
    }
}

/// The device row of the "@" menu and the folder picker (web DeviceFiles.tsx DeviceRow): `current` first,
/// then the others by name, each with its dot; an offline one is greyed and cannot be picked. Shown with
/// two or more devices; phones never list files, so they are left out.
struct DevicePickRow: View {
    let devices: [Device]
    let current: String?
    let value: String
    let pick: (String) -> Void

    var body: some View {
        let list = Slash.deviceOrder(devices.filter { !["ios", "android"].contains($0.info?.platform.lowercased() ?? "") }, current: current)
        if list.count > 1 {
            ScrollView(.horizontal) {
                HStack(spacing: 4) {
                    ForEach(list) { d in
                        // the session's own device is "here" (web DeviceRow); the hub only when the session runs on it
                        let name = d.id == current ? (d.name.isEmpty ? d.id : d.name) + " (here)" : FolderWords.placeName(d)
                        Button { pick(d.id) } label: {
                            HStack(spacing: 6) {
                                Circle().fill(d.online ? Tone.ok : Tone.fg4).frame(width: 6, height: 6)
                                Text(name).font(.sans(12.5, d.id == value ? .medium : .regular))
                                    .foregroundStyle(d.id == value ? Tone.fg : Tone.fg3).lineLimit(1)
                            }
                            .padding(.horizontal, 8).frame(minHeight: 30)
                            .background(d.id == value ? Tone.hover : Color.clear, in: RoundedRectangle(cornerRadius: 6))
                            .opacity(d.online ? 1 : 0.5)
                        }
                        .buttonStyle(.plain)
                        .disabled(!d.online)
                        .accessibilityLabel(d.online ? name : "\(name) is offline")
                        .accessibilityAddTraits(d.id == value ? .isSelected : [])
                    }
                }
                .padding(.horizontal, 6).padding(.vertical, 4)
            }
            .scrollIndicators(.hidden)
        }
    }
}

/// "@" in the box lists files (web Composer useFileMatches): "src/au" lists src and filters by "au"; a tap
/// puts the path in, a folder keeps "/" to go on. The device row on top lists another device from its home;
/// `pick` gets that device for a file there (read and attached) and the folder the path is relative to.
struct FileMentionMenu: View {
    let hub: HubModel
    let session: Session
    let query: String
    let pick: (FileEntry, _ cwd: String, _ other: Device?) -> Void
    @State private var device: String?
    @State private var cache: [String: [FileEntry]] = [:]
    /// why a folder did not list (Slash.browseReason), by the same key
    @State private var failed: [String: String] = [:]

    var body: some View {
        let on = device ?? session.device
        let other: Device? = on == session.device ? nil : hub.devices.first(where: { $0.id == on }) ?? Device(id: on, name: on)
        // another device has no session folder: its home
        let cwd = other == nil ? session.cwd : "~"
        let b = Slash.browseFor(cwd: cwd, query: query)
        // ~ on one device is not ~ on another
        let key = on + ":" + b.dir
        let list = Slash.fileMatches(cache[key] ?? [], needle: b.needle)
        let many = hub.devices.filter { !["ios", "android"].contains($0.info?.platform.lowercased() ?? "") }.count > 1
        let empty = hub.devices.first(where: { $0.id == on })?.online == false ? "Offline" : failed[key] ?? (cache[key] == nil ? "Reading…" : "Nothing here matches")
        // a VStack, not a Group: an empty Group has no view, so its .task never ran and nothing listed
        VStack(spacing: 0) {
            if !list.isEmpty || many {
                VStack(spacing: 0) {
                    DevicePickRow(devices: hub.devices, current: session.device, value: on) { device = $0 }
                    if list.isEmpty {
                        Text(empty).font(.sans(12.5)).foregroundStyle(Tone.fg3).frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.horizontal, 14).frame(minHeight: 40)
                    }
                    ScrollView {
                        VStack(spacing: 0) {
                            ForEach(list) { f in
                                let attach = other != nil && f.type == "file"
                                Button { pick(f, cwd, other) } label: {
                                    HStack(spacing: 8) {
                                        Image(systemName: f.type == "dir" ? "folder" : "doc").font(.system(size: 12)).foregroundStyle(Tone.fg3).frame(width: 16)
                                        Text(Slash.relPath(f.path, cwd: cwd) + (f.type == "dir" ? "/" : "")).font(.mono(13)).foregroundStyle(Tone.fg).lineLimit(1).truncationMode(.middle)
                                        Spacer(minLength: 0)
                                        if attach { Text("attach").font(.sans(11.5)).foregroundStyle(Tone.fg3) }
                                    }
                                    .padding(.horizontal, 14).frame(minHeight: 40).contentShape(Rectangle())
                                }
                                .buttonStyle(QuietPress(radius: 0))
                                .accessibilityLabel((attach ? "Attach " : "Insert ") + f.name)
                            }
                        }
                        .padding(.vertical, list.isEmpty ? 0 : 4)
                    }
                    .frame(height: min(CGFloat(list.count) * 40 + (list.isEmpty ? 0 : 8), 248))
                }
                .panel(Tone.raise, radius: Radius.r3, border: Tone.rule2)
                .accessibilityIdentifier("file-menu")
            }
        }
        .task(id: key) {
            guard cache[key] == nil else { return }
            do {
                let got = try await hub.client.browse(device: on, path: b.dir)
                failed[key] = nil
                cache[key] = got
            } catch is CancellationError {
            } catch {
                if (error as? URLError)?.code == .cancelled || Task.isCancelled { return }
                failed[key] = Slash.browseReason(error)
                cache[key] = []
            }
        }
    }
}

/// /design and "Design direction…" in Code's +: how UI changes should look (web sheets/DesignSheet).
struct DesignSheet: View {
    let hub: HubModel
    let chat: ChatModel
    let session: Session
    @State private var pick = "none"
    @State private var url = ""
    /// data is set only for a screenshot picked here; the stored one stays on the hub
    @State private var shot: (name: String, mediaType: String, data: String?)?
    @State private var photo: PhotosPickerItem?
    @State private var busy = false
    @State private var error: String?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let reference = pick == "reference"
        let missing = reference && url.trimmingCharacters(in: .whitespaces).isEmpty && shot == nil
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    Text("How UI changes in this session should look. The agent gets it as a short brief, and so does a designer it hands work to.")
                        .font(.sans(13)).foregroundStyle(Tone.fg2)
                    VStack(alignment: .leading, spacing: 4) {
                        radio("none", "No direction", "The agent follows the project as it finds it.")
                        ForEach(DesignDirections.all) { d in
                            radio(d.id, d.label, d.detail)
                            if d.id == "reference" && reference { referenceFields }
                        }
                    }
                    HStack(spacing: 12) {
                        Button("Save") { Task { await save() } }
                            .buttonStyle(CVButton(look: .solid, height: 32, size: 13))
                            .disabled(busy || missing)
                        if missing { Text("Add a URL or a screenshot to match.").font(.sans(12)).foregroundStyle(Tone.fg3) }
                    }
                    if let error { Text(error).font(.sans(12.5)).foregroundStyle(Tone.fault) }
                }
                .padding(20)
            }
            .background(Tone.raise)
            .navigationTitle("Design direction")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
        }
        .onAppear {
            let now = DesignDirections.read(session.meta)
            pick = now?.direction ?? "none"
            url = now?.url ?? ""
            shot = now?.image.map { (name: $0, mediaType: "", data: String?.none) }
        }
        .onChange(of: photo) { _, item in
            guard let item else { return }
            photo = nil
            Task {
                guard let d = try? await item.loadTransferable(type: Data.self) else { return }
                guard d.count <= DesignDirections.imageMaxBytes, let a = Attachments.image(d, name: "screenshot") else { error = "PNG, JPEG, WebP or GIF, 5 MB at most."; return }
                shot = (a.name ?? "screenshot.jpg", a.mediaType, a.data)
            }
        }
        .accessibilityIdentifier("design-sheet")
    }

    @ViewBuilder private var referenceFields: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Page URL").font(.sans(12, .medium)).foregroundStyle(Tone.fg2)
            TextField("https://example.com", text: $url)
                .font(.mono(13)).textFieldStyle(.roundedBorder).keyboardType(.URL)
                .textInputAutocapitalization(.never).autocorrectionDisabled()
            HStack(alignment: .firstTextBaseline, spacing: 14) {
                if let shot {
                    Text(shot.name).font(.sans(13)).foregroundStyle(Tone.fg2).lineLimit(1)
                    Button("Remove") { self.shot = nil }.font(.sans(13)).buttonStyle(.plain).foregroundStyle(Tone.signal)
                } else {
                    PhotosPicker("Add a screenshot", selection: $photo, matching: .images).font(.sans(13)).foregroundStyle(Tone.signal)
                }
            }
            Text("A URL, a screenshot or both. PNG, JPEG, WebP or GIF, 5 MB at most.").font(.sans(12)).foregroundStyle(Tone.fg3)
        }
        .padding(.leading, 30).padding(.bottom, 6)
    }

    private func radio(_ id: String, _ label: String, _ detail: String) -> some View {
        Button { pick = id } label: {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Image(systemName: pick == id ? "largecircle.fill.circle" : "circle").font(.system(size: 14)).foregroundStyle(pick == id ? Tone.signal : Tone.fg3)
                VStack(alignment: .leading, spacing: 2) {
                    Text(label).font(.sans(13.5)).foregroundStyle(Tone.fg)
                    Text(detail).font(.sans(12)).foregroundStyle(Tone.fg3)
                }
                Spacer(minLength: 0)
            }
            .padding(.vertical, 6).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(pick == id ? .isSelected : [])
        .accessibilityIdentifier("design-\(id)")
    }

    private func save() async {
        busy = true
        defer { busy = false }
        let direction = pick == "none" ? nil : pick
        let reference = pick == "reference"
        let u = url.trimmingCharacters(in: .whitespaces)
        // left out keeps the stored screenshot; null drops it
        var image: JSONValue?
        if reference {
            if let s = shot, let data = s.data {
                image = .object(["name": .string(s.name), "mediaType": .string(s.mediaType), "data": .string(data)])
            } else if shot == nil {
                image = .null
            }
        }
        do {
            let s = try await hub.client.patchSession(session.id, DesignDirections.patch(direction, url: reference && !u.isEmpty ? u : nil, image: image))
            hub.apply(.sessionUpdated(s))
            chat.notice = DesignDirections.savedWords(direction)
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }
}
