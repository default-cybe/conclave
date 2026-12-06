import ConclaveKit
import SwiftUI

/// "Why this turn stopped" at the end of a transcript (web StopCardView, Android StopCard): the reason,
/// the evidence and the next step, with what the next step needs: Try the next model after a refusal,
/// Retry with another model after a provider error, Switch model at a limit or any other stop.
struct StopCardView: View {
    let card: StopCard
    let hub: HubModel
    let chat: ChatModel
    let session: Session
    @State private var busy = false
    @State private var failure: String?
    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        let phone = Metrics(sizeClass).compact
        let tone = card.kind == "provider" || card.kind == "refusal" ? Tone.fault : card.kind == "limit" || card.kind == "stalled" ? Tone.warn : Tone.fg3
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                Circle().fill(tone).frame(width: 6, height: 6)
                Text(card.title).font(.sans(phone ? 15 : 13, .semibold)).foregroundStyle(Tone.fg)
            }
            Text(card.evidence).font(.sans(phone ? 14 : 13)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
            Text(card.next).font(.sans(phone ? 14 : 13)).foregroundStyle(Tone.fg3)
            actions.padding(.top, 4)
            if let failure { Text(failure).font(.sans(12.5)).foregroundStyle(Tone.fault) }
        }
        .padding(phone ? 14 : 12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .panel(Tone.raise, radius: phone ? Radius.phoneCard : Radius.r2, border: Tone.rule)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("stop-card")
        .task { await hub.loadModels() }
    }

    @ViewBuilder private var actions: some View {
        HStack(spacing: 8) {
            if card.kind == "refusal", let offer = NextModel.of(chat.transcript.messages, session.status) {
                Button(busy ? NextModel.busy : NextModel.label) {
                    run { _ = try await chat.client.tryNextModel(session.id, messageId: offer.reply.id) }
                }
                .buttonStyle(CVButton(look: .solid))
            }
            if card.kind == "provider", let n = card.notice, n.meta?["canRetry"]?.bool == true {
                models(busy ? "Retrying" : "Retry with another model") { ref in
                    run { _ = try await chat.client.retryProvider(session.id, messageId: n.id, model: ref) }
                }
            }
            if card.kind != "stalled" {
                models("Switch model") { ref in Task { await hub.update(session.id, SessionPatch(model: ref)) } }
            }
        }
        .disabled(busy)
    }

    /// The owner's configured models by maker, the current one checked.
    private func models(_ title: String, pick: @escaping (String) -> Void) -> some View {
        let groups = ModelPicks.groups(hub.models)
        return Menu {
            ForEach(groups, id: \.key) { g in
                Section(g.name) {
                    ForEach(g.rows.filter { $0.model.unavailable == nil }, id: \.ref) { r in
                        Button { pick(r.ref) } label: {
                            if r.ref == session.model { Label(r.label, systemImage: "checkmark") } else { Text(r.label) }
                        }
                    }
                }
            }
        } label: {
            Text(title)
        }
        .buttonStyle(CVButton(look: .outline))
    }

    private func run(_ work: @escaping () async throws -> Void) {
        busy = true
        failure = nil
        Task {
            do { try await work() } catch { failure = error.localizedDescription }
            busy = false
        }
    }
}

/// A background task that reported back, as one row (web AgentResultRow, Android AgentResultRow):
/// "Message from subagent count widgets, done", opening to its report and Open session.
struct AgentResultRow: View {
    let result: AgentResult
    var open: ((String) -> Void)?

    var body: some View {
        let title = result.title + ", " + result.stateWord
        Fold(title: title, tone: result.failed ? Tone.fault : Tone.fg3) {
            VStack(alignment: .leading, spacing: 8) {
                if let r = result.report, !r.isEmpty {
                    MarkdownView(r, scrollId: "report-" + result.id)
                } else {
                    Text("The report is not in this chat yet.").font(.sans(13)).foregroundStyle(Tone.fg3)
                }
                if result.type == "subagent", !result.id.isEmpty, let open {
                    Button("Open session") { open(result.id) }.buttonStyle(CVButton(look: .outline, height: 28))
                }
            }
        }
        .accessibilityIdentifier("agent-result")
    }
}
