import ConclaveKit
import SwiftUI

/// A meeting's prep and steering (web features/meeting/Prep.tsx): Prepare, progress, the 500k OK,
/// the brief with Edit, Drop my edits and Re-run, the new-draft banner with Compare, Also include chats,
/// and the Steering tab with its preview. After the meeting the prep is read-only.
struct MeetingPrepPanel: View {
    let hub: HubModel
    let meeting: Meeting
    /// Before the start: everything can change.
    let ahead: Bool
    @State private var prep: PrepView?
    @State private var tab = "prep"
    @State private var editing: String?
    @State private var ask: Ask?
    @State private var compare = false
    @State private var side = "mine"
    @State private var kept: Int64?
    @State private var saved = false
    @State private var line: String?
    @Environment(\.horizontalSizeClass) private var sizeClass

    enum Ask: String, Identifiable { case rerun, discard, new; var id: String { rawValue } }

    private var listening: Bool { meeting.status == "live" || meeting.status == "paused" }
    private var showTabs: Bool { ahead || listening }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            if showTabs {
                Segmented(options: [("prep", "Prep"), ("steering", "Steering")], selection: $tab, id: "meeting-tab")
            } else if prep?.text != nil {
                Text("Prep").font(.sans(16, .semibold)).foregroundStyle(Tone.fg)
            }
            if let line { Text(line).font(.sans(13)).foregroundStyle(Tone.fault) }
            if tab == "prep" { prepTab } else { MeetingSteering(hub: hub, meeting: meeting, listening: listening) }
        }
        .task(id: hub.meetingTick) { await load() }
        .alert(askTitle, isPresented: Binding(get: { ask != nil }, set: { if !$0 { ask = nil } }), presenting: ask) { a in
            Button(a == .rerun ? "Re-run" : a == .new ? "Use new draft" : "Drop my edits", role: a == .rerun ? nil : .destructive) {
                Task { if a == .rerun { await run() } else { await revert() } }
            }
            Button("Cancel", role: .cancel) {}
        } message: { a in
            Text(a == .rerun ? "Your edited brief stays until the new draft is done; then you pick which one the meeting uses." : "Your edited brief is deleted and the meeting uses the generated draft.")
        }
    }

    private var askTitle: String {
        switch ask {
        case .rerun: "Re-run the prep?"
        case .new: "Use the new draft?"
        default: "Drop your edits?"
        }
    }

    @ViewBuilder private var prepTab: some View {
        if let prep {
            if !ahead && prep.text == nil {
                Text("This meeting had no prep.").font(.sans(14)).foregroundStyle(Tone.fg3)
            }
            if ahead && (prep.state == "none" || prep.state == "cancelled") && prep.text == nil { prepareOffer }
            if ahead, prep.state == "waiting", let e = prep.estimate { approval(e) }
            if prep.busy { progress(prep) }
            if prep.state == "failed" { failed(prep) }
            let fresh = ahead && PrepWords.newDraft(prep, kept: kept)
            if fresh { newDraftBanner(prep) }
            if fresh, compare, editing == nil { comparePanes(prep) }
            if let text = prep.text, editing == nil, !(fresh && compare) { brief(text, prep, fresh: fresh) }
            if editing != nil { editor }
            if ahead, editing == nil { MeetingExtraChats(hub: hub, meeting: meeting, ticked: prep.extra) }
        } else {
            LoadingLine()
        }
    }

    private var prepareOffer: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Prepare reads every chat on this folder and below it, its workflows, the code and the git history, and writes a brief for the meeting: what you did, the evidence and numbers, likely questions, and weak spots. You can edit it before the meeting.")
                .font(.sans(14)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
            Button("Prepare") { Task { await run() } }.buttonStyle(CVButton(look: .solid, height: 34)).accessibilityIdentifier("prep-run")
        }
    }

    private func approval(_ e: PrepEstimate) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(PrepWords.approval(e)).font(.sans(14)).foregroundStyle(Tone.fg).fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 8) {
                Button("Continue") { Task { await run(approve: true) } }.buttonStyle(CVButton(look: .solid, height: 34))
                Button("Cancel") { Task { await cancel() } }.buttonStyle(CVButton(look: .quiet, height: 34))
            }
        }
        .accessibilityElement(children: .contain).accessibilityIdentifier("prep-approval")
    }

    private func progress(_ p: PrepView) -> some View {
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        let pr = p.progress
        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 10) {
                Text(PrepWords.progress(pr, now: now)).font(.sans(13)).foregroundStyle(Tone.fg)
                Spacer(minLength: 8)
                if ahead { Button("Cancel") { Task { await cancel() } }.buttonStyle(CVButton(look: .outline, height: 30)) }
            }
            ProgressView(value: Double(pr?.done ?? 0), total: Double(max(1, pr?.total ?? 1))).tint(Tone.signal)
        }
        .accessibilityElement(children: .contain).accessibilityIdentifier("prep-progress")
    }

    private func failed(_ p: PrepView) -> some View {
        HStack(spacing: 8) {
            Text(p.error ?? "The prep failed.").font(.sans(14)).foregroundStyle(Tone.fault)
            if ahead { Button("Try again") { Task { await run() } }.buttonStyle(CVButton(look: .quiet, height: 30)) }
        }
    }

    private var compareButton: some View {
        Button(compare ? "Hide compare" : "Compare") { compare.toggle() }.buttonStyle(CVButton(look: .outline, height: 32))
            .fixedSize().accessibilityIdentifier("prep-compare")
    }
    private var useNewButton: some View {
        Button("Use new draft") { ask = .new }.buttonStyle(CVButton(look: .outline, height: 32)).fixedSize()
    }
    private func keepButton(_ p: PrepView) -> some View {
        Button("Keep mine") { kept = p.at; compare = false }.buttonStyle(CVButton(look: .quiet, height: 32)).fixedSize()
    }

    private func newDraftBanner(_ p: PrepView) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("A new draft is ready. Your edited version is still the one in use.").font(.sans(14)).foregroundStyle(Tone.fg)
            // a phone: Keep mine drops to its own row before "Hide compare" gets cut
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 8) { compareButton; useNewButton; keepButton(p) }
                VStack(alignment: .leading, spacing: 8) {
                    HStack(spacing: 8) { compareButton; useNewButton }
                    keepButton(p)
                }
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .panel(Tone.sunk, radius: Radius.r2, border: Tone.rule)
    }

    @ViewBuilder private func comparePanes(_ p: PrepView) -> some View {
        let mine = p.edited ?? ""
        let new = p.draft ?? ""
        if sizeClass == .compact {
            VStack(alignment: .leading, spacing: 10) {
                Segmented(options: [("mine", "Mine"), ("new", "New")], selection: $side, id: "prep-side")
                article(side == "mine" ? mine : new)
            }
        } else {
            HStack(alignment: .top, spacing: 14) {
                pane("Mine", mine)
                pane("New", new)
            }
        }
    }

    private func pane(_ title: String, _ md: String) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title).font(.sans(12, .medium)).foregroundStyle(Tone.fg2)
            article(md)
        }
        .frame(maxWidth: .infinity, alignment: .topLeading)
    }

    private func article(_ md: String) -> some View {
        MarkdownView(blocks: MarkdownBlocks.parse(md))
            .padding(.horizontal, 16).padding(.vertical, 12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .overlay(RoundedRectangle(cornerRadius: Radius.r2, style: .continuous).strokeBorder(Tone.rule))
    }

    private func brief(_ text: String, _ p: PrepView, fresh: Bool) -> some View {
        let meta = PrepWords.meta(p, now: Int64(Date().timeIntervalSince1970 * 1000))
        return VStack(alignment: .leading, spacing: 8) {
            Text((saved ? "Saved. " : "") + meta).font(.sans(12)).foregroundStyle(Tone.fg3)
            if ahead { briefButtons(text, p, fresh: fresh) }
            article(text).accessibilityIdentifier("prep-brief")
        }
    }

    private func briefButtons(_ text: String, _ p: PrepView, fresh: Bool) -> some View {
        HStack(spacing: 6) {
            Button("Edit brief") { editing = text }.buttonStyle(CVButton(look: .outline, height: 30)).accessibilityIdentifier("prep-edit")
            if p.edited != nil, p.draft != nil, !fresh {
                Button("Drop my edits") { ask = .discard }.buttonStyle(CVButton(look: .quiet, height: 30))
            }
            Button("Re-run") { if p.edited != nil { ask = .rerun } else { Task { await run() } } }
                .buttonStyle(CVButton(look: .quiet, height: 30)).disabled(p.busy)
        }
    }

    private var editor: some View {
        VStack(alignment: .leading, spacing: 8) {
            TextEditor(text: Binding(get: { editing ?? "" }, set: { editing = String($0.prefix(60_000)) }))
                .font(.mono(13)).scrollContentBackground(.hidden)
                .frame(minHeight: 320)
                .padding(8)
                .overlay(RoundedRectangle(cornerRadius: Radius.r2, style: .continuous).strokeBorder(Tone.rule))
                .accessibilityIdentifier("prep-editor")
            HStack(spacing: 8) {
                Button("Save") { Task { await save() } }.buttonStyle(CVButton(look: .solid, height: 34))
                Button("Cancel") { editing = nil }.buttonStyle(CVButton(look: .quiet, height: 34))
            }
        }
    }

    // MARK: calls

    private func load() async {
        do { prep = try await hub.client.meetingPrep(meeting.id) } catch {
            if error is CancellationError { return }
            prep = prep ?? PrepView()
        }
    }

    private func attempt(_ f: () async throws -> Void) async {
        do { try await f(); line = nil } catch { line = (error as? ConclaveAPIError)?.message ?? error.localizedDescription }
    }

    private func run(approve: Bool = false) async {
        await attempt { try await hub.client.runMeetingPrep(meeting.id, approve: approve) }
        await load()
    }

    private func cancel() async {
        await attempt { try await hub.client.cancelMeetingPrep(meeting.id) }
        await load()
    }

    private func save() async {
        guard let text = editing else { return }
        await attempt {
            prep = try await hub.client.saveMeetingPrep(meeting.id, markdown: text)
            editing = nil
            saved = true
        }
    }

    private func revert() async {
        await attempt { try await hub.client.revertMeetingPrep(meeting.id) }
        compare = false
        await load()
    }
}

/// "Also include chats": imported claude.ai and ChatGPT chats are not on the folder; a tick adds one.
private struct MeetingExtraChats: View {
    let hub: HubModel
    let meeting: Meeting
    let ticked: [String]
    @State private var extra: [String]?
    @State private var q = ""
    @State private var found: [Session]?
    @State private var titles: [String: String] = [:]

    private var name: String {
        let first = meeting.title.split(whereSeparator: { $0 == " " || $0 == "," }).first.map(String.init) ?? ""
        return first.isEmpty ? MeetingWords.folderName(meeting.cwd) : first
    }

    var body: some View {
        let on = extra ?? ticked
        let rows = PrepWords.extraRows(ticked: on, found: found ?? [], titles: titles)
        CardSection(title: on.isEmpty ? "Also include chats" : "Also include chats (\(on.count))",
                    note: "Chats imported from claude.ai or ChatGPT are not on this folder. Tick the ones the prep should read too.") {
            TextField("Search chats, e.g. \(name)", text: $q)
                .font(.sans(14)).padding(.horizontal, 14).frame(minHeight: 44)
                .accessibilityIdentifier("prep-extra-search")
            if found != nil, rows.isEmpty {
                Text("No chats match.").font(.sans(13)).foregroundStyle(Tone.fg3).padding(.horizontal, 14).frame(minHeight: 40)
            }
            ForEach(rows, id: \.id) { r in
                Toggle(r.title.isEmpty ? "Untitled chat" : r.title, isOn: Binding(get: { on.contains(r.id) }, set: { toggle(r.id, $0) }))
                    .font(.sans(14)).tint(Tone.signal).padding(.horizontal, 14).frame(minHeight: 44)
            }
        }
        .task(id: q) { await search() }
    }

    private func search() async {
        if !q.isEmpty { try? await Task.sleep(for: .milliseconds(250)) }
        if Task.isCancelled { return }
        let term = q.trimmingCharacters(in: .whitespaces)
        guard let l = try? await hub.client.listSessions(search: term.isEmpty ? name : term, limit: 10, kind: .chat) else { found = []; return }
        found = l
        for s in l { titles[s.id] = s.title }
    }

    private func toggle(_ id: String, _ on: Bool) {
        let cur = extra ?? ticked
        let next = on ? cur + [id] : cur.filter { $0 != id }
        extra = next
        Task { try? await hub.client.meetingPrepExtra(meeting.id, sessionIds: next) }
    }
}

/// The Steering tab: presets, the text, the answer length and model, Save and Preview.
private struct MeetingSteering: View {
    let hub: HubModel
    let meeting: Meeting
    let listening: Bool
    @State private var steering = ""
    @State private var preset: String?
    @State private var long = false
    @State private var model = ""
    @State private var savedKey = ""
    @State private var preview = false
    @State private var line: String?

    private var key: String { [steering, preset ?? "", long ? "long" : "short", model].joined(separator: "\u{1}") }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("How the live answers sound: tone, what to stress, what to avoid. " + (listening ? "Changes apply from the next answer." : "You can change it until the meeting ends."))
                .font(.sans(13)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
            SteeringFields(hub: hub, steering: $steering, preset: $preset, long: $long)
            AnswerModelMenu(hub: hub, model: $model)
            HStack(spacing: 8) {
                Button(key != savedKey ? "Save steering" : "Saved") { Task { await save() } }
                    .buttonStyle(CVButton(look: .solid, height: 34)).disabled(key == savedKey).accessibilityIdentifier("steering-save")
                Button(preview ? "Hide preview" : "Preview") { preview.toggle() }.buttonStyle(CVButton(look: .quiet, height: 34))
            }
            if let line { Text(line).font(.sans(13)).foregroundStyle(Tone.fault) }
            if preview {
                CardSection(title: "What the answers get") {
                    Text(PrepWords.framed(steering, long: long)).font(.mono(12)).foregroundStyle(Tone.fg2)
                        .textSelection(.enabled).padding(14).frame(maxWidth: .infinity, alignment: .leading)
                }
            }
        }
        .onAppear {
            steering = meeting.steering ?? ""
            preset = meeting.steeringPreset
            long = meeting.answerLength == "long"
            model = meeting.answerModel ?? ""
            savedKey = [meeting.steering ?? "", meeting.steeringPreset ?? "", meeting.answerLength == "long" ? "long" : "short", meeting.answerModel ?? ""]
                .joined(separator: "\u{1}")
        }
    }

    private func save() async {
        do {
            // "" clears it on the hub
            try await hub.client.patchMeeting(meeting.id, steering: steering.trimmingCharacters(in: .whitespacesAndNewlines), preset: preset,
                                              answerLength: long ? "long" : "short", answerModel: model)
            savedKey = key
            line = nil
        } catch {
            line = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }
}

/// Presets, the text and the answer length (web SteeringFields). Picking a preset over typed text asks first.
struct SteeringFields: View {
    let hub: HubModel
    @Binding var steering: String
    @Binding var preset: String?
    @Binding var long: Bool
    @State private var presets: [SteeringPreset] = []
    @State private var asking: SteeringPreset?
    @Environment(\.horizontalSizeClass) private var sizeClass

    private var edited: Bool { PrepWords.steeringEdited(steering, preset: preset) }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if !presets.isEmpty { presetPicker }
            TextField("Tone, what to stress, what to avoid. Pick a preset to start from.", text: Binding(get: { steering }, set: {
                steering = String($0.prefix(4000))
                preset = "custom"
            }), axis: .vertical)
                .font(.sans(14)).lineLimit(sizeClass == .compact ? 8 : 6, reservesSpace: true)
                .padding(10).overlay(RoundedRectangle(cornerRadius: Radius.r2, style: .continuous).strokeBorder(Tone.rule))
                .accessibilityIdentifier("steering-text")
            HStack(spacing: 10) {
                Text("Answer length").font(.sans(12.5, .medium)).foregroundStyle(Tone.fg2)
                Segmented(options: [(false, "Short"), (true, "Longer")], selection: $long, id: "answer-length")
            }
        }
        .task { presets = (try? await hub.client.meetingPresets()) ?? [] }
        .alert("Replace your text with the \(asking?.label.components(separatedBy: " /").first ?? "") preset?",
               isPresented: Binding(get: { asking != nil }, set: { if !$0 { asking = nil } }), presenting: asking) { p in
            Button("Replace") { pick(p) }
            Button("Cancel", role: .cancel) {}
        }
    }

    private var presetValue: String { preset.flatMap { $0 == "custom" ? nil : $0 } ?? "" }

    @ViewBuilder private var presetPicker: some View {
        let opts = presets.map { ($0.id, $0.label) } + (edited ? [("", "Custom")] : [])
        let sel = Binding(get: { presetValue }, set: { choose($0) })
        if sizeClass == .compact {
            Picker("Steering preset", selection: sel) {
                if !edited && presetValue.isEmpty { Text("Pick a preset").tag("") }
                ForEach(opts, id: \.0) { id, label in Text(label).tag(id) }
            }
            .pickerStyle(.menu).tint(Tone.fg)
        } else {
            ScrollView(.horizontal, showsIndicators: false) { Segmented(options: opts, selection: sel, id: "steering-preset") }
        }
    }

    private func choose(_ id: String) {
        guard let p = presets.first(where: { $0.id == id }) else { return }
        if edited && !steering.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { asking = p } else { pick(p) }
    }

    private func pick(_ p: SteeringPreset) {
        steering = p.text
        preset = p.id
    }
}

/// "Answers from": which model writes the live answers; Hub default is the fastest one you can use.
struct AnswerModelMenu: View {
    let hub: HubModel
    @Binding var model: String
    @State private var list: [AnswerModelChoice]?

    private var label: String {
        if model.isEmpty { return "Hub default" }
        return list?.first { $0.ref == model }?.label ?? model
    }

    var body: some View {
        HStack(spacing: 10) {
            Text("Answers from").font(.sans(12.5, .medium)).foregroundStyle(Tone.fg2)
            Menu {
                Button { model = "" } label: { item("Hub default, Fastest", model.isEmpty) }
                ForEach(list ?? []) { c in
                    Button { model = c.ref } label: { item("\(c.label), \(PrepWords.speed(c.speed))", model == c.ref) }
                }
            } label: {
                HStack(spacing: 4) {
                    Text(list == nil && !model.isEmpty ? "Loading models" : label).font(.sans(13))
                    Image(systemName: "chevron.up.chevron.down").font(.system(size: 10))
                }
                .foregroundStyle(Tone.fg)
            }
            .accessibilityIdentifier("answer-model")
        }
        .task { list = (try? await hub.client.meetingAnswerModels()) ?? [] }
    }

    @ViewBuilder private func item(_ title: String, _ on: Bool) -> some View {
        if on { Label(title, systemImage: "checkmark") } else { Text(title) }
    }
}

/// "Add to chat…": the meeting's prep, notes and transcript go into a recent chat as a message.
struct MeetingAddToChat: View {
    let hub: HubModel
    let pick: (String) -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let list = PrepWords.recentChats(hub.sessions)
        NavigationStack {
            List {
                Section {
                    if list.isEmpty { Text("No chats yet. Use Open in chat to start one.").foregroundStyle(Tone.fg3) }
                    ForEach(list) { s in
                        Button { dismiss(); pick(s.id) } label: {
                            HStack {
                                Text(s.title.isEmpty ? "Untitled" : s.title).foregroundStyle(Tone.fg).lineLimit(1)
                                Spacer()
                                Text(Ago.short(s.updatedAt, now: Int64(Date().timeIntervalSince1970 * 1000))).font(.sans(12)).foregroundStyle(Tone.fg3)
                            }
                        }
                    }
                } footer: { Text("The meeting's prep, notes and transcript go into the chat as a message. Nothing runs until you ask.") }
            }
            .navigationTitle("Add to chat").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
        }
    }
}
