import SwiftUI
import UIKit

/// The composer's text, a UITextView: SwiftUI's TextField cannot tell Return from Shift+Return, nor take a
/// pasted picture. Return and Cmd+Return send on a hardware keyboard, Shift+Return makes a new line; the
/// on-screen keyboard's Return is a new line (Send is the button). Scribble works as in any text view.
struct ComposerField: UIViewRepresentable {
    @Binding var text: String
    let placeholder: String
    let onSend: () -> Void
    /// Set while a running turn takes Steer: Cmd+Return steers instead of sending (web Composer).
    var onSteer: (() -> Void)? = nil
    let onPasteImages: ([UIImage]) -> Void
    /// ↑/↓ on a hardware keyboard (up, caret on the first or last line): whether it recalls a sent
    /// message (ChatModel recallTakes), and the recall. False leaves the key to the caret.
    var recallTakes: (Bool, Bool) -> Bool = { _, _ in false }
    var onRecall: (Bool, Bool) -> String? = { _, _ in nil }
    /// Shift+Up in an empty box: edit your last message (web ChatComposer).
    var onEditLast: (() -> Void)? = nil
    /// A change puts the cursor in the box (ChatModel.focusBox).
    var focusTick = 0
    /// The caret, in characters: the field reports it; a new `caretTick` moves the field's caret to it.
    @Binding var caret: Int
    var caretTick = 0
    private static let maxHeight: CGFloat = 200

    func makeUIView(context: Context) -> Field {
        let v = Field()
        v.delegate = context.coordinator
        v.adjustsFontForContentSizeCategory = true
        v.backgroundColor = .clear
        v.textColor = UIColor(Tone.fg)
        v.tintColor = UIColor(Tone.signal)
        v.textContainerInset = UIEdgeInsets(top: 8, left: 0, bottom: 8, right: 0)
        v.textContainer.lineFragmentPadding = 0
        v.isScrollEnabled = false
        v.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        v.accessibilityIdentifier = "composer"
        v.placeholder.text = placeholder
        v.focusTick = focusTick
        return v
    }

    func updateUIView(_ v: Field, context: Context) {
        // the reading size, Mona Sans: 16 on a phone, 15 wider (the web's --read-base)
        let size: CGFloat = Metrics(context.environment.horizontalSizeClass).compact ? 16 : 15
        if v.font?.pointSize != UIFontMetrics(forTextStyle: .body).scaledValue(for: size) {
            let f = UIFontMetrics(forTextStyle: .body).scaledFont(for: UIFont(name: "MonaSans-Regular", size: size) ?? .systemFont(ofSize: size))
            v.font = f
            v.placeholder.font = f
        }
        if v.text != text {
            v.text = text
            // set from outside (a pick, a recall): UIKit puts the caret at the end and does not say so
            if v.caretTick == caretTick {
                let end = text.count, bind = $caret
                DispatchQueue.main.async { if bind.wrappedValue != end { bind.wrappedValue = end } }
            }
        }
        if v.caretTick != caretTick {
            v.caretTick = caretTick
            let at = min(max(caret, 0), text.count)
            // UITextView counts UTF-16 units; the binding counts characters
            let units = text.utf16.distance(from: text.startIndex, to: text.index(text.startIndex, offsetBy: at))
            if let p = v.position(from: v.beginningOfDocument, offset: units) { v.selectedTextRange = v.textRange(from: p, to: p) }
        }
        v.placeholder.text = placeholder
        v.placeholder.isHidden = !text.isEmpty
        v.onSend = onSend
        v.onSteer = onSteer
        v.onPasteImages = onPasteImages
        v.recallTakes = recallTakes
        v.onRecall = onRecall
        v.onEditLast = onEditLast
        if v.focusTick != focusTick {
            v.focusTick = focusTick
            DispatchQueue.main.async { v.becomeFirstResponder() }
        }
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView v: Field, context: Context) -> CGSize? {
        let width = proposal.width ?? 300
        let fit = v.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height
        v.isScrollEnabled = fit > Self.maxHeight
        return CGSize(width: width, height: min(fit, Self.maxHeight))
    }

    func makeCoordinator() -> Coordinator { Coordinator(text: $text, caret: $caret) }

    final class Coordinator: NSObject, UITextViewDelegate {
        let text: Binding<String>
        let caret: Binding<Int>
        init(text: Binding<String>, caret: Binding<Int>) { self.text = text; self.caret = caret }
        func textViewDidChange(_ v: UITextView) {
            text.wrappedValue = v.text
            (v as? Field)?.placeholder.isHidden = !v.text.isEmpty
            v.invalidateIntrinsicContentSize()
            report(v)
        }
        func textViewDidChangeSelection(_ v: UITextView) { report(v) }

        /// The caret's place in characters, for the "@" token before it (web Composer caret).
        private func report(_ v: UITextView) {
            guard let r = v.selectedTextRange else { return }
            let units = v.offset(from: v.beginningOfDocument, to: r.start)
            let s = v.text ?? ""
            guard let i = s.utf16.index(s.startIndex, offsetBy: units, limitedBy: s.endIndex) else { return }
            let at = s.distance(from: s.startIndex, to: i)
            if caret.wrappedValue != at { caret.wrappedValue = at }
        }
    }

    final class Field: UITextView {
        var onSend: () -> Void = {}
        var onSteer: (() -> Void)?
        var onPasteImages: ([UIImage]) -> Void = { _ in }
        var recallTakes: (Bool, Bool) -> Bool = { _, _ in false }
        var onRecall: (Bool, Bool) -> String? = { _, _ in nil }
        var onEditLast: (() -> Void)?
        var focusTick = 0
        var caretTick = 0
        let placeholder = UILabel()

        override init(frame: CGRect, textContainer: NSTextContainer?) {
            super.init(frame: frame, textContainer: textContainer)
            placeholder.textColor = UIColor(Tone.fg3)
            placeholder.adjustsFontForContentSizeCategory = true
            placeholder.translatesAutoresizingMaskIntoConstraints = false
            addSubview(placeholder)
            NSLayoutConstraint.activate([
                placeholder.leadingAnchor.constraint(equalTo: leadingAnchor),
                placeholder.topAnchor.constraint(equalTo: topAnchor, constant: 8),
            ])
        }

        required init?(coder: NSCoder) { fatalError("not from a storyboard") }

        override var keyCommands: [UIKeyCommand]? {
            let plain = UIKeyCommand(input: "\r", modifierFlags: [], action: #selector(send))
            let cmd = UIKeyCommand(title: onSteer == nil ? "Send" : "Steer", action: #selector(sendCmd), input: "\r", modifierFlags: .command)
            // else the text view's own Return (a newline) wins
            plain.wantsPriorityOverSystemBehavior = true
            cmd.wantsPriorityOverSystemBehavior = true
            // while composing CJK text Return confirms the word, not a send
            guard markedTextRange == nil else { return [] }
            var out = [plain, cmd]
            // only when it recalls: otherwise the arrow moves the caret as usual
            if recallTakes(true, onFirstLine) { out.append(arrow(UIKeyCommand.inputUpArrow, #selector(recallUp))) }
            if recallTakes(false, onLastLine) { out.append(arrow(UIKeyCommand.inputDownArrow, #selector(recallDown))) }
            if onEditLast != nil, text.isEmpty {
                let k = UIKeyCommand(title: "Edit last message", action: #selector(editLast), input: UIKeyCommand.inputUpArrow, modifierFlags: .shift)
                k.wantsPriorityOverSystemBehavior = true
                out.append(k)
            }
            return out
        }

        private func arrow(_ input: String, _ action: Selector) -> UIKeyCommand {
            let k = UIKeyCommand(input: input, modifierFlags: [], action: action)
            k.wantsPriorityOverSystemBehavior = true
            return k
        }

        /// The caret is on the box's first (last) line: its top matches the start's (end's).
        private var onFirstLine: Bool {
            guard let r = selectedTextRange else { return false }
            return caretRect(for: r.start).minY <= caretRect(for: beginningOfDocument).minY + 1
        }
        private var onLastLine: Bool {
            guard let r = selectedTextRange else { return false }
            return caretRect(for: r.end).minY >= caretRect(for: endOfDocument).minY - 1
        }

        @objc private func send() { onSend() }
        @objc private func sendCmd() { (onSteer ?? onSend)() }
        @objc private func editLast() { onEditLast?() }
        @objc private func recallUp() { show(onRecall(true, onFirstLine)) }
        @objc private func recallDown() { show(onRecall(false, onLastLine)) }

        /// The recalled words now (the binding already has them), with the caret at the end as in a shell.
        private func show(_ words: String?) {
            guard let words else { return }
            text = words
            placeholder.isHidden = !words.isEmpty
            selectedTextRange = textRange(from: endOfDocument, to: endOfDocument)
            invalidateIntrinsicContentSize()
        }

        override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
            if action == #selector(paste(_:)), UIPasteboard.general.hasImages { return true }
            return super.canPerformAction(action, withSender: sender)
        }

        override func paste(_ sender: Any?) {
            let board = UIPasteboard.general
            if board.hasImages, let images = board.images, !images.isEmpty {
                onPasteImages(images)
                // a picture copied with its caption keeps the words too
                if board.hasStrings, let s = board.string { insertText(s) }
            } else {
                super.paste(sender)
            }
        }
    }
}
