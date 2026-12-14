import ConclaveKit
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// Under the transcript: what waits in the queue, the files, the text, the model, and Send or Stop.
struct ComposerView: View {
    @Bindable var chat: ChatModel
    let hub: HubModel
    @State private var photos: [PhotosPickerItem] = []
    @State private var showPhotos = false
    @State private var showFiles = false
    @State private var showCamera = false
    @State private var dropping = false
    @State private var voice = VoiceInput()
    /// Mock hub only: taps the voice button's action saw, as its accessibility value; the button does
    /// not start dictation then. Tells a row that gets no touches from one button that does not.
    @State private var voiceTaps = 0
    /// The context ring's panel and tap count, here and not in the ring (see ContextRing.open).
    @State private var contextOpen = false
    @State private var contextTaps = 0
    @State private var plans = PlanWatch()
    @State private var design = false
    /// `-realVoice`: the mock hub's mic test runs real dictation (permission asks, Simulator without a mic).
    private static let probe = ProcessInfo.processInfo.arguments.contains("-mockHub") && !ProcessInfo.processInfo.arguments.contains("-realVoice")
    @Environment(\.horizontalSizeClass) private var sizeClass
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var reduce

    private var session: Session? { hub.session(chat.sessionId) }

    var body: some View {
        // your turns in someone else's chat run on your seat
        let guest = hub.isGuest(chat.sessionId)
        let busy = chat.busy(guest ? hub.seats[chat.sessionId] : session)
        let talk = chat.shared && chat.justTalk
        // Stop while it runs and the box is empty, as Android; with words in it, Send queues them
        let stops = busy && !chat.canSend && chat.outgoing == nil
        // Steer, as on the web: a Code session's running turn takes the words at its next step; Cmd+Return is Steer then
        let steers = !guest && !talk && PendingQueue.canSteer(session, ready: chat.canSend)
        VStack(alignment: .leading, spacing: 8) {
            if let session, !guest { LimitHeadsUpLine(watch: plans, session: session) { chat.openModel += 1 } }
            BtwCards(chat: chat)
            QueueRows(chat: chat)
            if let lost = chat.lostFile {
                HStack {
                    Text(lost).font(.sans(12.5)).foregroundStyle(Tone.warn)
                    Button("Send without it") { Task { await chat.send(busy: busy, dropLost: true) } }.buttonStyle(CVButton(look: .quiet, height: 26, size: 12.5))
                }
            } else if let e = chat.sendError {
                Text(e).font(.sans(12.5)).foregroundStyle(Tone.fault)
            } else if let n = chat.notice {
                HStack(alignment: .firstTextBaseline) {
                    Text(n).font(.sans(13)).foregroundStyle(Tone.fg2).textSelection(.enabled).lineLimit(8)
                    Spacer()
                    Button { chat.notice = nil } label: { Image(systemName: "xmark").font(.system(size: 10, weight: .semibold)) }
                        .buttonStyle(CVButton(look: .quiet, height: 26)).accessibilityLabel("Close")
                }
            }
            let slash = Slash.matches(chat.draft, chat.commands)
            if !slash.isEmpty { SlashMenu(matches: slash) { chat.draft = "/" + $0.name + " " } }
            // "@" lists files on the session's device (web Composer); a chat has none
            else if let session, !session.isChat, let q = Slash.atQuery(chat.draft) {
                FileMentionMenu(hub: hub, session: session, query: q) { chat.draft = Slash.insertFile(chat.draft, $0, cwd: session.cwd) }
            }
            let phone = Metrics(sizeClass).compact
            // web desktop: radius 5, rule-2 line, sunk; phone (PhoneBox, Android): radius 24 on surface-2, a line only in light
            let radius = phone ? Radius.box : Radius.r2
            let line = dropping ? Tone.signal : phone ? (scheme == .light ? Tone.rule : Color.clear) : Tone.rule2
            VStack(alignment: .leading, spacing: 0) {
                if !chat.files.isEmpty { FileChips(files: $chat.files).padding(.horizontal, 12).padding(.top, 12) }
                ComposerField(
                    text: $chat.draft,
                    placeholder: talk ? "Message everyone, no AI reply" : busy ? "Reply, it will be sent when this one finishes" : "Reply",
                    onSend: { Task { await chat.send(busy: busy) } },
                    onSteer: steers ? { _ = Task { await chat.send(busy: true, steer: true) } } : nil,
                    onPasteImages: { add($0.compactMap { $0.jpegData(compressionQuality: 1).flatMap { Attachments.image($0, name: "pasted.jpg") } }) },
                    recallTakes: { [chat] up, edge in chat.recallTakes(up: up, edge: edge) },
                    onRecall: { [chat] up, edge in chat.recallMove(up: up, edge: edge) },
                    onEditLast: guest ? nil : { [chat] in chat.editLast += 1 },
                    focusTick: chat.focusBox
                )
                .padding(.horizontal, phone ? 16 : 14)
                .padding(.top, 12)
                .padding(.bottom, 4)
                HStack(spacing: 4) {
                    attachMenu(phone)
                    // the web's ChatComposer row: + then the model pick ({talk}), send at the right
                    // "Just talk": your words go to the others and start no AI turn (web ChatComposer)
                    if chat.shared { justTalk(phone) }
                    if guest {
                        // your turns run on your own account and model: said, not picked here
                        Text("Your turns: " + (hub.seats[chat.sessionId].flatMap { $0.model.isEmpty ? nil : ModelRefs.displayName($0.model) } ?? "your default model"))
                            .font(.sans(12)).foregroundStyle(Tone.fg3).lineLimit(1)
                    } else if let session {
                        ModelMenu(hub: hub, session: session, openTick: chat.openModel)
                        // how a turn runs: style, permissions, memory, Same model, Security (web OptionsChip)
                        OptionsMenu(hub: hub, session: session)
                    }
                    Spacer()
                    // how full the window is, with Compact (web ComposerParts ContextRing)
                    ContextRing(hub: hub, sessionId: chat.sessionId, open: $contextOpen, taps: $contextTaps)
                    if let e = voice.error { Text(e).font(.sans(11.5)).foregroundStyle(Tone.fault).lineLimit(2) }
                    Button {
                        if Self.probe { voiceTaps += 1; return }
                        Task { await voice.toggle(prefix: chat.draft) { chat.draft = $0 } }
                    } label: {
                        Image(systemName: voice.listening ? "mic.fill" : "mic")
                            .font(.system(size: phone ? 17 : 15)).foregroundStyle(voice.listening ? Tone.signal : Tone.fg2)
                            .frame(width: phone ? 40 : 32, height: phone ? 40 : 32).contentShape(Rectangle())
                            .symbolEffect(.pulse, isActive: voice.listening && !reduce)
                    }
                    .buttonStyle(QuietPress())
                    .accessibilityLabel(voice.listening ? "Stop dictation" : "Dictate")
                    .accessibilityIdentifier("voice")
                    .accessibilityValue(Self.probe ? "\(voiceTaps) taps" : "")
                    // a side question while the turn runs (/btw), next to Stop (web AskAside)
                    if busy && !guest && chat.files.isEmpty && !chat.draft.lowercased().hasPrefix("/btw") {
                        Button("Ask aside") {
                            let rest = chat.draft.drop { $0.isWhitespace }
                            chat.draft = "/btw " + rest
                            chat.focusBox += 1
                        }
                        .buttonStyle(CVButton(look: .quiet, height: phone ? 36 : 26, size: phone ? 14 : 12))
                        .accessibilityHint("Ask a side question. The running turn never sees it")
                        .accessibilityIdentifier("ask-aside")
                    }
                    if steers {
                        Button("Steer") { voice.stop(); Task { await chat.send(busy: true, steer: true) } }
                            .buttonStyle(CVButton(look: .quiet, height: phone ? 36 : 30, size: phone ? 15 : 13))
                            .keyboardShortcut(.return, modifiers: .command)
                            .accessibilityHint("Add this to the running turn now")
                            .accessibilityIdentifier("steer")
                    }
                    SendStop(stops: stops, ready: chat.canSend, phone: phone, shortcut: !steers) {
                        voice.stop()
                        Task { if stops { await chat.stop() } else { await chat.send(busy: busy) } }
                    }
                }
                .padding(.horizontal, phone ? 6 : 8)
                .padding(.bottom, phone ? 6 : 8)
                // the buttons' row above the text field in hit order: the field is a UIKit text view, and
                // on iPad a tap on the ring never reached its action (screenshot run 46240360994)
                .contentShape(Rectangle())
                .zIndex(1)
            }
            .background(phone ? Tone.surface2 : Tone.sunk, in: RoundedRectangle(cornerRadius: radius, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: radius, style: .continuous).strokeBorder(line, lineWidth: dropping ? 2 : 1))
            .animation(Motion.of(Motion.ease(Motion.dur1), reduce: reduce), value: dropping)
            // web Composer's row chips: permissions, the mode's setup, folder and device; the plans' limits at the right
            if let session, !guest {
                HStack(spacing: 4) {
                    if !session.isChat && SessionModes.showsPermissions(session) { PermissionChip(hub: hub, session: session) }
                    ModeSetupChip(hub: hub, session: session)
                    if !session.isChat { FolderChip(hub: hub, chat: chat, session: session) }
                    Spacer(minLength: 0)
                    PlanChip(watch: plans, session: session)
                }
                .padding(.horizontal, 2)
            }
        }
        .onDrop(of: [.item], isTargeted: $dropping) { providers in
            Task {
                for p in providers { if let a = await Attachments.load(p) { add([a]) } }
            }
            return true
        }
        .task(id: chat.sessionId) {
            let agent = hub.agents.first { $0.name == session?.agent }
            await chat.loadCommands(chat: session?.isChat ?? false, agent: agent)
        }
        // CI screenshots: `-openContext` opens the context panel once the composer is laid out, so the
        // panel has its picture on both devices apart from the tap shots
        .task {
            let args = ProcessInfo.processInfo.arguments
            guard args.contains("-openContext") || args.contains("-openDesign") || args.contains("-composerText") else { return }
            try? await Task.sleep(for: .seconds(2))
            if args.contains("-openContext") { contextOpen = true }
            if args.contains("-openDesign") { design = true }
            // `-composerText @`: the box holds that text, for the "@" files menu's picture
            if let i = args.firstIndex(of: "-composerText"), i + 1 < args.count { chat.draft = args[i + 1] }
        }
        .task { await plans.run(hub.client) }
        .onDisappear { voice.stop() }
        .sheet(isPresented: $design) {
            if let session { DesignSheet(hub: hub, chat: chat, session: session) }
        }
        .sheet(item: Binding(get: { chat.exported.map(ExportedText.init(text:)) }, set: { chat.exported = $0?.text })) { e in
            ShareSheet(items: [e.text]).presentationDetents([.medium, .large])
        }
        .photosPicker(isPresented: $showPhotos, selection: $photos, matching: .images)
        .onChange(of: photos) { _, items in
            guard !items.isEmpty else { return }
            photos = []
            Task {
                for i in items {
                    if let d = try? await i.loadTransferable(type: Data.self) { add([Attachments.image(d, name: nil)].compactMap { $0 }) }
                }
            }
        }
        .fileImporter(isPresented: $showFiles, allowedContentTypes: [.item], allowsMultipleSelection: true) { r in
            if case .success(let urls) = r { add(urls.compactMap(Attachments.file(at:))) }
        }
        .fullScreenCover(isPresented: $showCamera) {
            CameraPicker { add([$0.jpegData(compressionQuality: 1).flatMap { Attachments.image($0, name: "photo.jpg") }].compactMap { $0 }) }
                .ignoresSafeArea()
        }
    }

    private func justTalk(_ phone: Bool) -> some View {
        Button { chat.justTalk.toggle() } label: {
            Text("Just talk").font(.sans(phone ? 14 : 12, .medium))
                .foregroundStyle(chat.justTalk ? Tone.fg : Tone.fg3)
                .padding(.horizontal, 10).frame(height: phone ? 36 : 26)
                .background(chat.justTalk ? Tone.hover : .clear, in: Capsule())
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(chat.justTalk ? .isSelected : [])
        .accessibilityHint(chat.justTalk ? "On: sends to everyone, no AI reply" : "Send to everyone without an AI reply")
        .accessibilityIdentifier("just-talk")
    }

    /// The web's PlusMenu: a round + that opens photos, camera and files.
    private func attachMenu(_ phone: Bool) -> some View {
        Menu {
            Button { showPhotos = true } label: { Label("Photos", systemImage: "photo.on.rectangle") }
            if CameraPicker.available {
                Button { showCamera = true } label: { Label("Camera", systemImage: "camera") }
            }
            Button { showFiles = true } label: { Label("Files", systemImage: "folder") }
            // Code's design direction (web Composer plus)
            if let session, StartMode.of(session) == .code, !hub.isGuest(chat.sessionId) {
                Button { design = true } label: {
                    Text("Design direction…")
                    Text(DesignDirections.plusDetail(session.meta))
                }
                .accessibilityIdentifier("plus-design")
            }
        } label: {
            Image(systemName: "plus")
                .font(.system(size: phone ? 20 : 16, weight: .regular))
                .foregroundStyle(Tone.fg2)
                .frame(width: phone ? 44 : 30, height: phone ? 44 : 30)
                .contentShape(Circle())
        }
        .accessibilityLabel("Add photos or files")
    }

    /// Files join while the message stays under what the hub reads in one request.
    private func add(_ new: [Attachment]) {
        for a in new {
            if let why = Attach.refusal(chat.files, a) { chat.sendError = why; return }
            chat.files.append(a)
        }
    }
}

/// Send, and Stop while a reply runs with the box empty: the web's SendStopButton. iPad: a 30 pt
/// square, radius 3, ink when there is something to send, a hover fill when not. Phone: Android's
/// 36 pt circle, signal when ready, an fg-4 ring when empty. The arrow turns into the square in place.
private struct SendStop: View {
    let stops: Bool
    let ready: Bool
    let phone: Bool
    /// Cmd+Return sends; off while Steer has it.
    var shortcut = true
    let action: () -> Void
    @Environment(\.accessibilityReduceMotion) private var reduce

    var body: some View {
        let solid = stops || ready
        let face: CGFloat = phone ? 36 : 30
        let shape = RoundedRectangle(cornerRadius: phone ? face / 2 : Radius.r1, style: .continuous)
        let fill = phone ? Tone.signal : Tone.solid
        Button(action: action) {
            Image(systemName: stops ? "stop.fill" : "arrow.up")
                .font(.system(size: stops ? (phone ? 13 : 11) : (phone ? 17 : 15), weight: .semibold))
                .contentTransition(.symbolEffect(.replace))
                .foregroundStyle(solid ? Tone.bg : Tone.fg4)
                .frame(width: face, height: face)
                .background(solid ? fill : (phone ? .clear : Tone.hover), in: shape)
                .overlay(shape.strokeBorder(solid ? .clear : (phone ? Tone.fg4 : Tone.rule), lineWidth: phone ? 1.5 : 1))
                .frame(width: phone ? 48 : 30, height: phone ? 48 : 30)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!solid)
        .keyboardShortcut(stops ? KeyboardShortcut(".", modifiers: .command) : shortcut ? KeyboardShortcut(.return, modifiers: .command) : nil)
        .accessibilityLabel(stops ? "Stop" : "Send")
        .animation(Motion.of(Motion.ease(Motion.dur1), reduce: reduce), value: solid)
        .animation(Motion.of(.spring(response: 0.28, dampingFraction: 0.8), reduce: reduce), value: stops)
    }
}

/// The files in the composer (the web's AttachmentStrip, Android's chips): a 44 pt raised chip with a
/// hairline, the picture's thumbnail or a file glyph, the name over its size; a small round x at the corner.
private struct FileChips: View {
    @Binding var files: [Attachment]
    @Environment(\.accessibilityReduceMotion) private var reduce

    var body: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 8) {
                ForEach(Array(files.enumerated()), id: \.offset) { i, f in
                    HStack(spacing: 8) {
                        if let img = Attachments.thumbnail(f, side: 72) {
                            Image(uiImage: img).resizable().scaledToFill()
                                .frame(width: 34, height: 34)
                                .clipShape(RoundedRectangle(cornerRadius: Radius.r1, style: .continuous))
                        } else {
                            Image(systemName: "doc.text").font(.system(size: 14)).foregroundStyle(Tone.fg3).frame(width: 20)
                        }
                        VStack(alignment: .leading, spacing: 1) {
                            Text(f.name ?? (f.mediaType.hasPrefix("image/") ? "Picture" : "File")).font(.sans(13)).foregroundStyle(Tone.fg2).lineLimit(1)
                            // base64 carries 3 bytes in every 4 characters
                            if let d = f.data {
                                Text(ByteCountFormatter.string(fromByteCount: Int64(d.utf8.count / 4 * 3), countStyle: .file)).font(.sans(11.5)).monospacedDigit().foregroundStyle(Tone.fg3)
                            }
                        }
                        .frame(maxWidth: 170, alignment: .leading)
                    }
                    .padding(.leading, 5).padding(.trailing, 14)
                    .frame(height: 44)
                    .panel(Tone.raise, radius: Radius.r2, border: Tone.rule)
                    .overlay(alignment: .topTrailing) {
                        Button { withAnimation(Motion.of(Motion.ease(Motion.dur2), reduce: reduce)) { _ = files.remove(at: i) } } label: {
                            Image(systemName: "xmark").font(.system(size: 8, weight: .bold)).foregroundStyle(Tone.bg)
                                .frame(width: 18, height: 18).background(Tone.fg2, in: Circle())
                                .frame(width: 30, height: 30).contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .offset(x: 10, y: -10)
                        .accessibilityLabel("Remove \(f.name ?? "file")")
                    }
                    .padding(.top, 6).padding(.trailing, 6)
                    .transition(.opacity.combined(with: .scale(scale: 0.9)))
                }
            }
        }
        .scrollIndicators(.hidden)
    }
}

/// The "/" menu over the box (Android SlashMenu): each command with its argument hint and line; a tap
/// puts "/name " in the box, and Send runs it on the hub.
private struct SlashMenu: View {
    let matches: [CommandDef]
    let pick: (CommandDef) -> Void

    var body: some View {
        ScrollView {
            VStack(spacing: 0) {
                ForEach(matches) { c in
                    Button { pick(c) } label: {
                        HStack(spacing: 10) {
                            (Text("/" + c.name).foregroundStyle(Tone.fg) + Text(c.argumentHint.map { " " + $0 } ?? "").foregroundStyle(Tone.fg3))
                                .font(.mono(13.5)).lineLimit(1).layoutPriority(1)
                            if let d = c.description { Text(d).font(.sans(12.5)).foregroundStyle(Tone.fg3).lineLimit(1) }
                            Spacer(minLength: 0)
                        }
                        .padding(.horizontal, 14).frame(minHeight: 44).contentShape(Rectangle())
                    }
                    .buttonStyle(QuietPress(radius: 0))
                    .accessibilityLabel("Use /\(c.name)")
                }
            }
            .padding(.vertical, 4)
        }
        // a set height, rows times 44 up to about five: fixedSize sized it to every row and the
        // menu ran past the header with the keyboard up
        .frame(height: min(CGFloat(matches.count) * 44 + 8, 228))
        .panel(Tone.raise, radius: Radius.r3, border: Tone.rule2)
        .accessibilityIdentifier("slash-menu")
    }
}

/// /btw answers over the composer: each dismissible, never part of the transcript the agent reads (web BtwCards).
private struct BtwCards: View {
    let chat: ChatModel

    var body: some View {
        ForEach(chat.btws) { c in
            VStack(alignment: .leading, spacing: 2) {
                Text("btw: " + c.question).font(.sans(12)).foregroundStyle(Tone.fg3)
                if let a = c.answer { MarkdownView(a, scrollId: "btw") } else { Text("Thinking").font(.sans(14)).foregroundStyle(Tone.fg3) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 12).padding(.vertical, 8).padding(.trailing, 20)
            .panel(Tone.raise, radius: Radius.r2, border: Tone.rule)
            .overlay(alignment: .topTrailing) {
                Button { chat.btws.removeAll { $0.id == c.id } } label: {
                    Image(systemName: "xmark").font(.system(size: 11, weight: .medium)).foregroundStyle(Tone.fg3)
                        .frame(width: 28, height: 28).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Dismiss")
            }
            .accessibilityIdentifier("btw-card")
        }
    }
}

/// Messages waiting while the session works: each says how it waits, and can be edited or taken off.
private struct QueueRows: View {
    let chat: ChatModel

    var body: some View {
        ForEach(chat.transcript.pending) { q in
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(q.text.isEmpty ? Attach.filesWord(q.attachments.count) : q.text).font(.sans(13.5)).foregroundStyle(Tone.fg).lineLimit(2)
                    Text(PendingQueue.pendingWord(q.whenBusy, held: q.held)).font(.sans(12)).foregroundStyle(Tone.fg3)
                }
                Spacer()
                // Send now: a message Stop held runs next (web SendHeld)
                if q.held { Button("Send") { Task { await chat.sendHeld(q) } }.buttonStyle(CVButton(look: .quiet, height: 26, size: 12.5)) }
                Button("Edit") { Task { await chat.unqueue(q, edit: true) } }.buttonStyle(CVButton(look: .quiet, height: 26, size: 12.5))
                Button { Task { await chat.unqueue(q, edit: false) } } label: { Image(systemName: "xmark").font(.system(size: 11, weight: .medium)) }
                    .buttonStyle(CVButton(look: .quiet, height: 26, size: 12.5))
                    .accessibilityLabel("Remove from queue")
            }
            .padding(.horizontal, 12).padding(.vertical, 8)
            .panel(Tone.raise, radius: Radius.r2, border: Tone.rule)
            .rise()
        }
    }
}
