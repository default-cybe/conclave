import ConclaveKit
import SwiftUI

/// The conversation's sheet, a tap on its title (Android conversation/ConversationSheet.kt, MOBILE-V2 5):
/// the agent, model, device, folder, tokens, cost and when it started. Tokens and cost live here, not in
/// the transcript. The actions stay in the session menu (⋯) next to the title.
struct ConversationSheet: View {
    let hub: HubModel
    let session: Session
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                HStack(alignment: .firstTextBaseline) {
                    Text(session.title.isEmpty ? (session.isChat ? "New chat" : "New session") : session.title)
                        .font(.sans(18, .semibold)).foregroundStyle(Tone.fg).lineLimit(2).accessibilityAddTraits(.isHeader)
                    Spacer()
                    Button("Done") { dismiss() }.buttonStyle(CVButton(look: .quiet))
                }
                CardSection(title: "This conversation") {
                    if !session.agent.isEmpty { CardRow("Agent", AgentPicks.label(session.agent)) }
                    CardRow("Model", session.model.isEmpty ? "Hub default" : hub.models.flatMap(\.models).first { $0.ref == session.model }?.name ?? ModelRefs.displayName(session.model))
                    if !session.isChat {
                        CardRow("Device", hub.devices.first { $0.id == session.device }?.name ?? (session.device == "local" ? "This hub" : session.device))
                        CardRow("Folder", session.cwd.isEmpty ? "~" : session.cwd, mono: true)
                    }
                    let st = session.stats
                    CardRow("Tokens", "\(UsageWords.tokens(st.inputTokens)) in, \(UsageWords.tokens(st.outputTokens)) out")
                    // a plan's session bills $0: what its calls are worth at API prices goes beside it
                    CardRow("Cost", UsageWords.usd(st.costUsd) + (ApiValue.worthLine(st.costUsd, st.apiValueUsd).map { ", " + $0 } ?? ""))
                    if session.createdAt > 0 { CardRow("Started", Self.started(session.createdAt)) }
                }
            }
            .padding(24).frame(maxWidth: 560).frame(maxWidth: .infinity)
        }
        .background(Tone.bg.ignoresSafeArea())
        // tall enough for all seven rows; the medium detent cut off Cost and Started on iPad
        .presentationDetents([.height(600), .large])
    }

    /// "Today, 8:53 PM" or "17 October, 8:53 PM".
    static func started(_ ts: Int64) -> String {
        let d = Date(timeIntervalSince1970: Double(ts) / 1000)
        let day = Calendar.current.isDateInToday(d) ? "Today" : d.formatted(.dateTime.day().month(.wide))
        return "\(day), \(d.formatted(date: .omitted, time: .shortened))"
    }
}
