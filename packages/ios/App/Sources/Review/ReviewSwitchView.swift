import ConclaveKit
import SwiftUI

/// A Security session with the mode on opens on its review desk; the chat is one tab away (Review,
/// Chat, and Side by side on a roomy iPad). Both panes stay alive once shown, so a typed draft, a
/// pending approval and Stop are never lost. The chat opens by itself when a request or a queued
/// message waits, when the session waits on you, and after you send (web ReviewSwitch.tsx).
struct ReviewSwitchView<Chat: View>: View {
    let hub: HubModel
    let chat: ChatModel
    let session: Session
    let openSession: (String) -> Void
    @ViewBuilder let chatView: () -> Chat
    @State private var view = ReviewDesk.View.review
    @State private var mounted: Set<ReviewDesk.View> = []
    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        let t = chat.transcript
        let asks = t.approvals.count + t.questions.count
        let needs = ReviewDesk.needsChat(asks: asks, queued: t.pending.count, status: session.status)
        let shown = ReviewDesk.shown(view, roomy: sizeClass == .regular)
        let findings = t.messages.filter(ReviewDesk.isFinding).count
        let sent = t.messages.last { $0.role == .user }?.id
        VStack(spacing: 0) {
            Segmented(options: options(findings: findings, asks: asks), selection: setter, id: "review-switch")
                .padding(.horizontal, 16).padding(.vertical, 6)
            Divider().overlay(Tone.rule)
            if needs, shown == .review {
                HStack {
                    Text(asks > 0 ? "A request waits on you in the chat." : t.pending.isEmpty ? "The session waits on you in the chat." : "Your queued message is in the chat.")
                        .font(.sans(13)).foregroundStyle(Tone.warn)
                    Spacer()
                    Button("Open chat") { setter.wrappedValue = .chat }.buttonStyle(CVButton(look: .outline))
                }
                .padding(.horizontal, 16).padding(.vertical, 8)
            }
            HStack(spacing: 0) {
                if mounted.contains(.review) || shown != .chat {
                    ReviewDeskView(hub: hub, chat: chat, session: session, showInChat: showInChat, openSession: openSession)
                        .frame(maxWidth: shown == .chat ? 0 : .infinity).opacity(shown == .chat ? 0 : 1)
                        .accessibilityHidden(shown == .chat)
                }
                if shown == .split { Rectangle().fill(Tone.rule).frame(width: 1) }
                // always alive: its live updates, approvals, Stop and draft must keep working behind the desk
                chatView()
                    .frame(maxWidth: shown == .review ? 0 : .infinity).opacity(shown == .review ? 0 : 1)
                    .accessibilityHidden(shown == .review)
                    .allowsHitTesting(shown != .review)
            }
        }
        .background(Tone.bg)
        .onAppear {
            // a finding opened from the Security page asks for its tab
            if let f = hub.review.focus[session.id], f.to == .chat { view = .chat } else { view = hub.review.views[session.id] ?? .review }
            mounted.insert(ReviewDesk.shown(view, roomy: sizeClass == .regular))
        }
        .onChange(of: shown) { _, v in mounted.insert(v == .split ? .review : v); if v == .split { mounted.insert(.chat) } }
        .onChange(of: needs) { was, now in if now, !was, shown == .review { setter.wrappedValue = .chat } }
        // only after the first load: opening the session keeps the desk
        .onChange(of: sent) { old, new in if chat.loaded, old != nil, new != old, shown == .review { setter.wrappedValue = .chat } }
    }

    private func options(findings: Int, asks: Int) -> [(ReviewDesk.View, String)] {
        var o: [(ReviewDesk.View, String)] = [(.review, "Review \(findings)"), (.chat, asks > 0 ? "Chat \(asks)" : "Chat")]
        if sizeClass == .regular { o.append((.split, "Side by side")) }
        return o
    }

    private var setter: Binding<ReviewDesk.View> {
        Binding(get: { ReviewDesk.shown(view, roomy: sizeClass == .regular) }, set: { view = $0; hub.review.views[session.id] = $0 })
    }

    private func showInChat(_ id: String?) {
        if ReviewDesk.shown(view, roomy: sizeClass == .regular) == .review { setter.wrappedValue = .chat }
        if let id { chat.focus = id }
    }
}
