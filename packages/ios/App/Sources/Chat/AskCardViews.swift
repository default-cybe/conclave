import ConclaveKit
import SwiftUI

/// An approval inline in the chat, as the web's ApprovalCard (components/inbox/ApprovalCard.tsx) and
/// Android's Cards.kt: a raised card with a rule-2 line, the question in semibold with "Waiting 2 min"
/// in amber, what it would run in a sunk box (an edit's change as a diff), the agent's reason quoted,
/// then Allow once (ink), the wider allow (outline), Deny (quiet, fault on press) and Always allow…
/// (quiet, after a confirm) at the right. An answer draws an ok rule on the left.
struct ApprovalCard: View {
    let request: ApprovalRequest
    let viewing: String
    let onAnswer: (ApprovalResponse) async -> Void
    /// A, S and D answer it from a keyboard (web ApprovalCard keys): only the first waiting card takes them.
    var keys = false
    @State private var sent: String?
    @State private var denied = false
    @State private var details = false
    @State private var confirmAlways = false
    @Environment(\.horizontalSizeClass) private var sizeClass
    @Environment(\.accessibilityReduceMotion) private var reduce

    var body: some View {
        let phone = Metrics(sizeClass).compact
        let pr = request.tool == AskCards.pullRequest
        let diff = AskCards.editDiff(request).map { Diffs.parse($0).filter { $0.kind != .meta } }
        CardFrame(from: Asks.fromLine(request, viewing: viewing), landed: sent.map { _ in denied ? Tone.fg3 : Tone.ok }) {
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                Text(pr ? "Open this pull request?" : "Allow \(request.tool)?")
                    .font(.sans(phone ? 15 : 14, .semibold))
                    .foregroundStyle(Tone.fg)
                Spacer(minLength: 0)
                Group {
                    if let sent {
                        Text(sent).foregroundStyle(Tone.fg3)
                    } else {
                        // how long it has waited, counting up (web ApprovalCard waitWords)
                        TimelineView(.periodic(from: .now, by: 1)) { ctx in
                            Text(request.createdAt > 0 ? AskCards.waitWords(Int64(ctx.date.timeIntervalSince1970 * 1000) - request.createdAt) : "Waiting")
                                .monospacedDigit()
                        }
                        .foregroundStyle(Tone.warn)
                    }
                }
                .font(.sans(phone ? 13 : 12))
                .contentTransition(.opacity)
            }
            // the file it would change, before any approval: the diff below has no header, a Write shows only its content
            if let path = AskCards.target(request) {
                Text(path).font(.mono(phone ? 13 : 12.5)).foregroundStyle(Tone.fg2).lineLimit(2).truncationMode(.head)
                    .textSelection(.enabled).padding(.top, 10)
                    .accessibilityLabel("File \(path)")
                    .accessibilityIdentifier("approval-path")
            }
            if let diff, !diff.isEmpty {
                DiffView(lines: details ? diff : Array(diff.prefix(8))).padding(.top, 12)
                if !details, diff.count > 8 {
                    Text("\(diff.count - 8) more lines in Details").font(.sans(12)).foregroundStyle(Tone.fg3).padding(.top, 4)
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
            if let reason = AskCards.reason(request) {
                Text("\u{201C}\(reason)\u{201D}")
                    .font(.sans(phone ? 14 : 13)).foregroundStyle(Tone.fg2).lineSpacing(2).lineLimit(2)
                    .padding(.top, 10)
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
            .disabled(sent != nil)
            .animation(Motion.of(Motion.ease(Motion.dur2), reduce: reduce), value: sent)
        }
        .alert("Always allow this?", isPresented: $confirmAlways) {
            Button("Always allow") { give("Always allowed", .allowAlways(rule: request.suggestedRule)) }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Conclave saves this rule to the hub's permissions and stops asking when a session matches it.\n\n\(request.suggestedRule ?? "\(request.tool)(*)")\n\nRemove it later in Settings, Permissions.")
        }
    }

    @ViewBuilder private func buttons(_ phone: Bool) -> some View {
        let h: CGFloat = phone ? 44 : 30
        answer("Allow once", "Allowed", .allowOnce, look: .solid, height: h, key: "a")
        if AskCards.wider(request) { answer(Asks.sessionLabel(request), Asks.sessionDone(request), .allowSession, look: .outline, height: h, key: "s") }
        answer("Deny", "Denied", .deny(), look: .quietFault, height: h, key: "d")
    }

    @ViewBuilder private func trailing(_ phone: Bool) -> some View {
        HStack(spacing: 4) {
            // a standing rule asks first (web ApprovalCard ConfirmDialog)
            if AskCards.wider(request) {
                Button("Always allow…") { confirmAlways = true }
                    .buttonStyle(CVButton(look: .quiet, height: phone ? 44 : 30, size: phone ? 15 : 13))
            }
            Button(details ? "Hide details" : "Details") {
                withAnimation(Motion.of(Motion.ease, reduce: reduce)) { details.toggle() }
            }
            .buttonStyle(CVButton(look: .quiet, height: phone ? 44 : 30))
        }
    }

    private func answer(_ title: String, _ done: String, _ r: ApprovalResponse, look: CVButton.Look, height: CGFloat, key: Character? = nil) -> some View {
        Button(title) { give(done, r) }
        .buttonStyle(CVButton(look: look, height: height, size: height > 40 ? 15 : 13))
        // ViewThatFits draws the buttons once, so each key has one owner
        .keyboardShortcut(keys ? key.map { KeyboardShortcut(KeyEquivalent($0), modifiers: []) } : nil)
    }

    private func give(_ done: String, _ r: ApprovalResponse) {
        sent = done
        denied = r.decision == "deny"
        Task {
            await onAnswer(r)
            // still here after a while: the answer did not land, so it can be given again
            try? await Task.sleep(for: .seconds(4))
            sent = nil
        }
    }
}

/// A question inline in the chat, as the web's QuestionCard: the question in 14 pt semibold, the
/// options as quiet rows (label 14 medium, description 13 fg-3), a ring or box that fills in signal,
/// an Other field, Send in ink. Several questions step "1 of 2", one at a time (web QuestionCard):
/// a single choice answers its step at a tap, a multiple choice or an Other answer with Send.
struct QuestionCard: View {
    let request: QuestionRequest
    let viewing: String
    let onAnswer: ([String: String]) async -> Void
    @State private var picked: [Int: Set<String>] = [:]
    @State private var other: [Int: String] = [:]
    @State private var flow = QuestionSteps()
    @Environment(\.horizontalSizeClass) private var sizeClass
    private var step: Int { flow.step }
    private var sent: Bool { flow.sent }

    var body: some View {
        let phone = Metrics(sizeClass).compact
        CardFrame(from: Asks.fromLine(request, viewing: viewing), landed: sent ? Tone.ok : nil) {
            if request.questions.indices.contains(step) {
                let i = step
                let q = request.questions[i]
                VStack(alignment: .leading, spacing: 2) {
                    HStack(alignment: .firstTextBaseline, spacing: 12) {
                        Text(q.header ?? "Question").font(.sans(phone ? 13 : 12)).foregroundStyle(Tone.fg3)
                        Spacer(minLength: 0)
                        Text(sent ? "answered" : "waiting").font(.sans(phone ? 13 : 12)).foregroundStyle(sent ? Tone.fg3 : Tone.warn)
                    }
                    (Text(q.question).font(.sans(phone ? 16 : 14, .semibold)).foregroundStyle(Tone.fg)
                        + Text(AskCards.stepWords(i, of: request.questions.count).map { "  " + $0 } ?? "").font(.sans(phone ? 14 : 12)).foregroundStyle(Tone.fg3))
                        .padding(.top, 2)
                    if q.multiSelect { Text("Pick any").font(.sans(12)).foregroundStyle(Tone.fg3) }
                    VStack(spacing: phone ? 8 : 0) {
                        ForEach(q.options, id: \.label) { o in option(i, q, o, phone) }
                    }
                    .padding(.top, 8)
                    .padding(.horizontal, phone ? 0 : -12)
                    TextField("Other answer", text: Binding(get: { other[i] ?? "" }, set: { other[i] = $0 }))
                        .font(.sans(phone ? 16 : 14))
                        .foregroundStyle(Tone.fg)
                        .padding(.horizontal, 12)
                        .frame(height: phone ? 48 : 32)
                        .panel(phone ? Tone.surface2 : Tone.sunk, radius: phone ? Radius.tile : Radius.r2, border: Tone.rule)
                        .padding(.top, 8)
                }
                .padding(.bottom, 8)
                // sent: no second answer from the options or the field
                .disabled(sent)
                let value = AskCards.answer(q, picked: picked[i] ?? [], other: other[i] ?? "")
                Button(sent ? "Sent" : "Send") { if let value { commit(q, value) } }
                    .buttonStyle(CVButton(look: .solid, height: phone ? 48 : 30, radius: phone ? Radius.tile : Radius.r2, size: phone ? 16 : 13, full: phone))
                    .disabled(sent || value == nil)
                    .padding(.top, 4)
            }
        }
    }

    /// A step's answer: the next question, or after the last, every answer goes.
    private func commit(_ q: Question, _ value: String) {
        var next = flow
        let all = next.commit(q.question, value, total: request.questions.count)
        withAnimation(.easeOut(duration: 0.15)) { flow = next }
        guard let all else { return }
        Task {
            await onAnswer(all)
            // still here after a while: the answer did not land, so it can be given again
            try? await Task.sleep(for: .seconds(4))
            flow.reopen()
        }
    }

    private func option(_ i: Int, _ q: Question, _ o: QuestionOption, _ phone: Bool) -> some View {
        let on = picked[i]?.contains(o.label) == true
        return Button {
            picked[i] = AskCards.tap(picked[i] ?? [], o.label, multi: q.multiSelect)
            // a single choice answers its step (web QuestionCard commit)
            if !q.multiSelect { commit(q, o.label) }
        } label: {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Image(systemName: q.multiSelect ? (on ? "checkmark.square.fill" : "square") : (on ? "largecircle.fill.circle" : "circle"))
                    .font(.system(size: 14))
                    .foregroundStyle(on ? Tone.signal : Tone.fg4)
                    .contentTransition(.symbolEffect(.replace))
                VStack(alignment: .leading, spacing: 2) {
                    Text(o.label).font(.sans(phone ? 16 : 14, .medium)).foregroundStyle(Tone.fg)
                    if let d = o.description { Text(d).font(.sans(phone ? 14 : 13)).foregroundStyle(Tone.fg3) }
                }
                Spacer(minLength: 0)
            }
            .multilineTextAlignment(.leading)
            .padding(.horizontal, 12).padding(.vertical, phone ? 12 : 8)
            .contentShape(Rectangle())
        }
        .buttonStyle(QuietPress(radius: phone ? Radius.tile : Radius.r2))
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
