import ConclaveKit
import SwiftUI

/// An approval inline in the chat, as the web's ApprovalCard (components/inbox/ApprovalCard.tsx) and
/// Android's Cards.kt: a raised card with a rule-2 line, the question in semibold with "Waiting 2 min"
/// in amber (ticking each second), the file it would change, what it would run in a sunk box (an edit's
/// change as a diff), the agent's reason in curly quotes, "Show the changes" for an edit or a write,
/// then Allow once (ink), the wider allow (outline), Deny (quiet, fault on press) and Always allow…
/// (quiet, asked first with the rule it saves) at the right. An answer draws an ok rule on the left and
/// holds until its request finishes; a failed one is ready again.
struct ApprovalCard: View {
    let request: ApprovalRequest
    let viewing: String
    /// Sends the answer; false when the request failed.
    let onAnswer: (ApprovalResponse) async -> Bool
    /// A, S and D answer it from a keyboard (web ApprovalCard keys): only the first waiting card takes them.
    var keys = false
    @State private var flow = ApprovalFlow()
    @State private var details = false
    @State private var changes = false
    @Environment(\.horizontalSizeClass) private var sizeClass
    @Environment(\.accessibilityReduceMotion) private var reduce

    var body: some View {
        let phone = Metrics(sizeClass).compact
        let pr = request.tool == AskCards.pullRequest
        let line = request.summary.isEmpty ? request.tool : request.summary
        // the whole change for the sheet (a Write's content too); an edit's change inline
        let diff = AskCards.diff(request.input)
        let inline = AskCards.editDiff(request).map { Diffs.parse($0).filter { $0.kind != .meta } }
        CardFrame(from: Asks.fromLine(request, viewing: viewing), landed: flow.decided.map { $0 == .deny ? Tone.fg3 : Tone.ok }) {
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                Text(pr ? "Open this pull request?" : "Allow \(request.tool)?")
                    .font(.sans(phone ? 15 : 14, .semibold))
                    .foregroundStyle(Tone.fg)
                Spacer(minLength: 0)
                if let d = flow.decided {
                    Text(done(d)).font(.sans(phone ? 13 : 12)).foregroundStyle(Tone.fg3).contentTransition(.opacity)
                } else {
                    // how long it has waited, counting up (web ApprovalCard waitWords)
                    TimelineView(.periodic(from: .now, by: 1)) { ctx in
                        Text(request.createdAt > 0 ? AskCards.waitWords(Int64(ctx.date.timeIntervalSince1970 * 1000) - request.createdAt) : "Waiting")
                            .font(.sans(phone ? 13 : 12)).monospacedDigit().foregroundStyle(Tone.warn)
                    }
                }
            }
            // the file it would change, before any approval: the diff below has no header, a Write shows only its content
            if let path = AskCards.target(request) {
                Text(path).font(.mono(phone ? 13 : 12.5)).foregroundStyle(Tone.fg2).lineLimit(2).truncationMode(.head)
                    .textSelection(.enabled).padding(.top, 10)
                    .accessibilityLabel("File \(path)")
                    .accessibilityIdentifier("approval-path")
            }
            if let inline, !inline.isEmpty {
                DiffView(lines: details ? inline : Array(inline.prefix(8))).padding(.top, 12)
                if !details, inline.count > 8 {
                    Text("\(inline.count - 8) more lines in Details").font(.sans(12)).foregroundStyle(Tone.fg3).padding(.top, 4)
                }
            } else {
                Text(AskCards.body(request))
                    .font(pr ? .sans(13.5) : .mono(phone ? 13 : 12.5))
                    .foregroundStyle(Tone.fg)
                    .lineSpacing(3)
                    .lineLimit(details ? nil : 8)
                    .textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 12).padding(.vertical, 10)
                    .panel(Tone.sunk, radius: Radius.r2, border: Tone.rule)
                    .padding(.top, 12)
            }
            // the agent's own words for it, in curly quotes
            if let reason = AskCards.reason(request.input, line: line) {
                Text(reason)
                    .font(.sans(phone ? 14 : 13)).foregroundStyle(Tone.fg2).lineSpacing(2).lineLimit(details ? nil : 2)
                    .padding(.top, 10)
            }
            if diff != nil {
                Button("Show the changes") { changes = true }
                    .buttonStyle(CVButton(look: .quiet, height: phone ? 44 : 30))
                    .padding(.top, 6)
                    .accessibilityIdentifier("approval-changes")
            }
            if details {
                if let json = request.input.pretty { CodeBlockView(language: request.tool, text: json).padding(.top, 8) }
                if let rule = request.suggestedRule, AskCards.wider(request) {
                    Text("Always allow adds the rule \(rule)").font(.sans(12.5)).foregroundStyle(Tone.fg3).padding(.top, 6)
                }
            }
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 8) { buttons(phone); Spacer(minLength: 0); trailing(phone) }
                VStack(alignment: .leading, spacing: 8) { HStack(spacing: 8) { buttons(phone) }; trailing(phone) }
                VStack(alignment: .leading, spacing: 8) { buttons(phone); trailing(phone) }
            }
            .padding(.top, 14)
            .disabled(flow.decided != nil)
            .animation(Motion.of(Motion.ease(Motion.dur2), reduce: reduce), value: flow.decided)
        }
        // a standing rule asks first, with the rule it saves (web ApprovalCard ConfirmDialog)
        .alert("Always allow this?", isPresented: Binding(get: { flow.confirmingAlways }, set: { if !$0 { flow = flow.cancelAlways() } })) {
            Button("Always allow") { send(flow.confirmAlways(), .allowAlways(rule: request.suggestedRule)) }
            Button("Cancel", role: .cancel) { flow = flow.cancelAlways() }
        } message: {
            Text("Conclave saves this rule to the hub's permissions and stops asking when a session matches it.\n\n\(AskCards.alwaysRule(request))\n\nRemove it later in Settings, Permissions.")
        }
        .sheet(isPresented: $changes) {
            if let diff {
                NavigationStack {
                    ScrollView { DiffView(lines: Diffs.parse(diff)).padding(16) }
                        .navigationTitle((request.input["file_path"]?.string ?? request.input["path"]?.string).map { ($0 as NSString).lastPathComponent } ?? "Changes")
                        .navigationBarTitleDisplayMode(.inline)
                        .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { changes = false } } }
                }
            }
        }
    }

    private func done(_ d: ApprovalFlow.Choice) -> String {
        switch d {
        case .once: "Allowed"
        case .session: Asks.sessionDone(request)
        case .always: "Always allowed"
        case .deny: "Denied"
        }
    }

    @ViewBuilder private func buttons(_ phone: Bool) -> some View {
        let h: CGFloat = phone ? 44 : 30
        answer("Allow once", .once, .allowOnce, look: .solid, height: h, key: "a")
        if AskCards.wider(request) { answer(Asks.sessionLabel(request), .session, .allowSession, look: .outline, height: h, key: "s") }
        answer("Deny", .deny, .deny(), look: .quietFault, height: h, key: "d")
    }

    @ViewBuilder private func trailing(_ phone: Bool) -> some View {
        HStack(spacing: 4) {
            if AskCards.wider(request) {
                // asks first, with the rule it saves
                Button("Always allow…") { flow = flow.askAlways() }
                    .buttonStyle(CVButton(look: .quiet, height: phone ? 44 : 30, size: phone ? 15 : 13))
            }
            Button(details ? "Hide details" : "Details") {
                withAnimation(Motion.of(Motion.ease, reduce: reduce)) { details.toggle() }
            }
            .buttonStyle(CVButton(look: .quiet, height: phone ? 44 : 30))
        }
    }

    private func answer(_ title: String, _ c: ApprovalFlow.Choice, _ r: ApprovalResponse, look: CVButton.Look, height: CGFloat, key: Character? = nil) -> some View {
        Button(title) { send(flow.decide(c), r) }
            .buttonStyle(CVButton(look: look, height: height, size: height > 40 ? 15 : 13))
            // ViewThatFits draws the buttons once, so each key has one owner
            .keyboardShortcut(keys ? key.map { KeyboardShortcut(KeyEquivalent($0), modifiers: []) } : nil)
    }

    /// Sends a tap once; the card holds it until the request finishes, and a failed one is ready again.
    private func send(_ next: (ApprovalFlow, Bool), _ r: ApprovalResponse) {
        flow = next.0
        guard next.1 else { return }
        Task {
            let ok = await onAnswer(r)
            flow = flow.settled(ok: ok)
        }
    }
}

/// A question inline in the chat, as the web's QuestionCard: several questions in one request step
/// one at a time with "1 of 2" beside the question, the answers sent together after the last. A tap on
/// a single choice answers its step; a multiple choice picks, and Send answers (a typed Other answer
/// wins). "Other answer" has its own send arrow. Options are quiet rows (label 14 medium, description
/// 13 fg-3) with a ring or box that fills in signal, bordered tiles on a phone.
struct QuestionCard: View {
    let request: QuestionRequest
    let viewing: String
    /// Sends the answers; false when the request failed.
    let onAnswer: ([String: String]) async -> Bool
    @State private var flow: QuestionFlow
    @Environment(\.horizontalSizeClass) private var sizeClass

    init(request: QuestionRequest, viewing: String, onAnswer: @escaping ([String: String]) async -> Bool) {
        self.request = request
        self.viewing = viewing
        self.onAnswer = onAnswer
        _flow = State(initialValue: QuestionFlow(total: request.questions.count))
    }

    var body: some View {
        let phone = Metrics(sizeClass).compact
        if request.questions.indices.contains(flow.step) {
            let q = request.questions[flow.step]
            CardFrame(from: Asks.fromLine(request, viewing: viewing), landed: flow.sending ? Tone.ok : nil) {
                HStack(alignment: .firstTextBaseline, spacing: 12) {
                    Text(q.header ?? "Question").font(.sans(phone ? 13 : 12)).foregroundStyle(Tone.fg3)
                    Spacer(minLength: 0)
                    Text(flow.sending ? "sending" : "waiting").font(.sans(phone ? 13 : 12)).foregroundStyle(flow.sending ? Tone.fg3 : Tone.warn)
                }
                (Text(q.question).foregroundColor(Tone.fg)
                    + Text(AskCards.questionStep(flow.step, flow.total).map { "  \($0)" } ?? "").font(.sans(phone ? 14 : 13)).foregroundColor(Tone.fg3))
                    .font(.sans(phone ? 16 : 14, .semibold))
                    .padding(.top, 2)
                    .accessibilityIdentifier("question-text")
                if q.multiSelect { Text("Pick any").font(.sans(12)).foregroundStyle(Tone.fg3) }
                VStack(spacing: phone ? 8 : 0) {
                    ForEach(q.options, id: \.label) { o in option(q, o, phone) }
                }
                .padding(.top, 8)
                .padding(.horizontal, phone ? 0 : -12)
                let typed = flow.reply.trimmingCharacters(in: .whitespacesAndNewlines)
                HStack(spacing: 6) {
                    TextField("Other answer", text: Binding(get: { flow.reply }, set: { flow.reply = $0 }))
                        .font(.sans(phone ? 16 : 14))
                        .foregroundStyle(Tone.fg)
                        .submitLabel(.send)
                        .onSubmit { if !typed.isEmpty { commit(q, typed) } }
                    Button { commit(q, typed) } label: {
                        Image(systemName: "arrow.up").font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(typed.isEmpty ? Tone.fg4 : Tone.fg)
                            .frame(width: 32, height: 32).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .disabled(typed.isEmpty || flow.sending)
                    .accessibilityLabel("Send the answer")
                }
                .padding(.leading, 12).padding(.trailing, 4)
                .frame(height: phone ? 48 : 32)
                .panel(phone ? Tone.surface2 : Tone.sunk, radius: phone ? Radius.tile : Radius.r2, border: Tone.rule)
                .padding(.top, 8)
                .disabled(flow.sending)
                if q.multiSelect {
                    // the picks in option order, or the typed Other answer when there is one
                    let value = AskCards.answer(q, picked: Set(flow.picked), other: flow.reply)
                    Button(flow.sending ? "Sending" : "Send") { if let value { commit(q, value) } }
                        .buttonStyle(CVButton(look: .solid, height: phone ? 48 : 30, radius: phone ? Radius.tile : Radius.r2, size: phone ? 16 : 13, full: phone))
                        .disabled(flow.sending || value == nil)
                        .padding(.top, 8)
                }
            }
        }
    }

    /// Answers this step: the next one, or after the last the answers go, once.
    private func commit(_ q: Question, _ value: String) {
        let (next, send) = flow.answer(q.question, value)
        withAnimation(.easeOut(duration: 0.15)) { flow = next }
        guard let send else { return }
        Task {
            let ok = await onAnswer(send)
            flow = flow.settled(ok: ok)
        }
    }

    private func option(_ q: Question, _ o: QuestionOption, _ phone: Bool) -> some View {
        let on = flow.picked.contains(o.label)
        return Button {
            // a single choice answers its step (web QuestionCard commit)
            if q.multiSelect { flow = flow.pick(o.label) } else { commit(q, o.label) }
        } label: {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Image(systemName: q.multiSelect ? (on ? "checkmark.square.fill" : "square") : (on ? "largecircle.fill.circle" : "circle"))
                    .font(.system(size: 14))
                    .foregroundStyle(on ? Tone.signal : Tone.fg4)
                    .contentTransition(.symbolEffect(.replace))
                VStack(alignment: .leading, spacing: 2) {
                    Text(o.label).font(.sans(phone ? 16 : 14, .medium)).foregroundStyle(flow.sending ? Tone.fg3 : Tone.fg)
                    if let d = o.description { Text(d).font(.sans(phone ? 14 : 13)).foregroundStyle(Tone.fg3) }
                }
                Spacer(minLength: 0)
            }
            .multilineTextAlignment(.leading)
            .padding(.horizontal, 12).padding(.vertical, phone ? 12 : 8)
            .contentShape(Rectangle())
        }
        .buttonStyle(QuietPress(radius: phone ? Radius.tile : Radius.r2))
        .disabled(flow.sending)
        // phone: each option a bordered tile, the picked one in fg (the web's PhonePrompt)
        .overlay {
            if phone { RoundedRectangle(cornerRadius: Radius.tile, style: .continuous).strokeBorder(on ? Tone.fg : Tone.rule2) }
        }
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

/// The card: the quiet who-asks line, then a raised card, radius 5 (18 on a phone), rule-2 line.
/// `landed`: the answer went; an ok (or fg-3 for a denial) rule shows at the left edge.
private struct CardFrame<Content: View>: View {
    let from: String?
    var landed: Color?
    @ViewBuilder let content: () -> Content
    @Environment(\.horizontalSizeClass) private var sizeClass
    @Environment(\.accessibilityReduceMotion) private var reduce

    var body: some View {
        let radius = Metrics(sizeClass).compact ? Radius.phoneCard : Radius.r2
        VStack(alignment: .leading, spacing: 6) {
            if let from { Text(from).font(.sans(12.5)).foregroundStyle(Tone.fg3).lineLimit(1) }
            VStack(alignment: .leading, spacing: 0, content: content)
                .padding(.horizontal, 16).padding(.top, 14).padding(.bottom, 16)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Tone.raise)
                .overlay(alignment: .leading) {
                    Rectangle().fill(landed ?? .clear).frame(width: 2).opacity(landed == nil ? 0 : 1)
                }
                .clipShape(RoundedRectangle(cornerRadius: radius, style: .continuous))
                .hairline(Tone.rule2, radius: radius)
                .animation(Motion.of(Motion.ease(Motion.dur2), reduce: reduce), value: landed != nil)
        }
    }
}
