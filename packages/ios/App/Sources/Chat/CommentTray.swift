import ConclaveKit
import SwiftUI

/// The comments left on diff lines (web CommentTray): one quiet line ("3 comments on the diff", Send
/// to agent) that opens to the list, each comment editable and removable. Send to agent posts them as
/// one message, queued while a turn runs.
struct CommentTray: View {
    let chat: ChatModel
    let busy: Bool
    @State private var open = false
    @State private var sending = false
    @State private var editing: String?
    @State private var text = ""
    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        if !chat.comments.isEmpty {
            let phone = Metrics(sizeClass).compact
            let n = chat.comments.count
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 8) {
                    Button { open.toggle() } label: {
                        HStack(spacing: 6) {
                            Image(systemName: open ? "chevron.down" : "chevron.right").font(.system(size: 9, weight: .semibold)).foregroundStyle(Tone.fg4)
                            Text("\(n) \(n == 1 ? "comment" : "comments") \(LineComments.whereWords(chat.comments))").font(.sans(phone ? 14 : 13)).foregroundStyle(Tone.fg2).lineLimit(1)
                            Spacer(minLength: 0)
                        }
                        .frame(minHeight: phone ? 44 : 30).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("comment-tray")
                    .accessibilityValue(open ? "open" : "closed")
                    Button(sending ? "Sending" : busy ? "Queue for agent" : "Send to agent") {
                        sending = true
                        Task {
                            await chat.sendComments(busy: busy)
                            sending = false
                            if chat.comments.isEmpty { open = false }
                        }
                    }
                    .buttonStyle(CVButton(look: .solid, height: phone ? 36 : 26, size: phone ? 14 : 12.5))
                    .disabled(sending)
                }
                .padding(.leading, 12).padding(.trailing, 6)
                if open {
                    Rectangle().fill(Tone.rule).frame(height: 1)
                    ScrollView {
                        VStack(alignment: .leading, spacing: 0) {
                            ForEach(chat.comments) { c in item(c, phone) }
                        }
                        .padding(.horizontal, 12)
                    }
                    .frame(maxHeight: 280)
                    .fixedSize(horizontal: false, vertical: true)
                }
            }
            .panel(Tone.raise, radius: Radius.r2, border: Tone.rule)
            .rise()
        }
    }

    private func item(_ c: LineComment, _ phone: Bool) -> some View {
        let place = LineComments.place(c)
        return VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 8) {
                Text(place).font(.mono(12)).foregroundStyle(Tone.fg3).lineLimit(1).truncationMode(.head)
                Spacer(minLength: 0)
                if editing != c.id {
                    Button("Edit") { text = c.text; editing = c.id }
                        .buttonStyle(CVButton(look: .quiet, height: 26, size: 12))
                        .accessibilityLabel("Edit the comment on \(place)")
                }
                Button { chat.removeComments([c.id]) } label: { Image(systemName: "xmark").font(.system(size: 10, weight: .semibold)) }
                    .buttonStyle(CVButton(look: .quiet, height: 26))
                    .accessibilityLabel("Remove the comment on \(place)")
            }
            // a pick's quote is the hub's fenced page text: the place says enough
            if c.pick != true { Text(c.quote).font(.mono(12)).foregroundStyle(Tone.fg2).lineLimit(2) }
            if editing == c.id {
                TextField("Comment", text: $text, axis: .vertical)
                    .font(.sans(phone ? 15 : 13)).lineLimit(2...8)
                    .padding(8).panel(Tone.sunk, radius: Radius.r1, border: Tone.rule)
                HStack(spacing: 6) {
                    Button("Save") { chat.editComment(c.id, text: text); editing = nil }.buttonStyle(CVButton(look: .outline, height: 26, size: 12.5))
                    Button("Cancel") { editing = nil }.buttonStyle(CVButton(look: .quiet, height: 26, size: 12.5))
                }
            } else {
                Text(c.text).font(.sans(phone ? 14 : 13)).foregroundStyle(Tone.fg).fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.vertical, 8)
        .overlay(alignment: .bottom) { Rectangle().fill(Tone.rule).frame(height: 1).opacity(c.id == chat.comments.last?.id ? 0 : 1) }
    }
}
