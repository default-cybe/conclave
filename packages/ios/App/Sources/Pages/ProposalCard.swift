import ConclaveKit
import SwiftUI

/// A calendar change or a message the assistant proposed (web home/proposals.tsx): exactly what the hub
/// will write, then Approve once or Decline. On a phone the buttons stack at full width.
struct ProposalCard: View {
    let hub: HubModel
    let proposal: Proposal
    let zone: String?
    @State private var done: Proposal?
    @State private var busy: String?
    @State private var error: String?
    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        let p = done ?? proposal
        let phone = sizeClass == .compact
        VStack(alignment: .leading, spacing: 6) {
            Text(ProposalWords.question(p)).font(.sans(12.5, .medium)).foregroundStyle(Tone.fg3)
            if let e = p.event { event(p, e) }
            if let m = p.mail { mail(m) }
            if p.status != "pending" {
                Text(ProposalWords.outcome(p)).font(.sans(13.5, .medium)).foregroundStyle(outcomeColor(p.status)).padding(.top, 4)
            } else {
                if let error { Text(error).font(.sans(12.5)).foregroundStyle(Tone.fault) }
                if phone {
                    VStack(spacing: 8) { buttons(p, phone: true) }.padding(.top, 4)
                } else {
                    HStack(spacing: 8) { buttons(p, phone: false) }.padding(.top, 4)
                }
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .panel(Tone.raise, radius: Radius.r2, border: Tone.rule2)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Proposal: \(p.summary)")
    }

    @ViewBuilder private func buttons(_ p: Proposal, phone: Bool) -> some View {
        let h: CGFloat = phone ? 44 : 32
        let approve: String = busy == "approve" ? "Writing" : ProposalWords.approve(p)
        Button(approve) { Task { await decide(true) } }
            .buttonStyle(CVButton(look: .solid, height: h, full: phone)).disabled(busy != nil)
        Button(busy == "decline" ? "Declining" : "Decline") { Task { await decide(false) } }
            .buttonStyle(CVButton(look: .outline, height: h, full: phone)).disabled(busy != nil)
    }

    private func outcomeColor(_ status: String) -> Color {
        switch status {
        case "applied": Tone.ok
        case "failed": Tone.fault
        default: Tone.fg3
        }
    }

    @ViewBuilder private func event(_ p: Proposal, _ e: Proposal.Event) -> some View {
        Text(e.title).font(.sans(15.5, .medium)).foregroundStyle(Tone.fg).strikethrough(p.action == "delete", color: Tone.fg3)
        Text(ProposalWords.when(start: e.start, end: e.end, allDay: e.allDay, zone: zone)).font(.sans(13.5)).monospacedDigit().foregroundStyle(Tone.fg2)
        if let b = p.before, p.action == "update" {
            Text(wasLine(b, e))
                .font(.sans(12.5)).foregroundStyle(Tone.fg3)
        }
        Text(eventPlace(e)).font(.sans(12.5)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
        if let d = e.description, !d.isEmpty { Text(d).font(.sans(12.5)).foregroundStyle(Tone.fg3).lineLimit(2) }
        if let inv = ProposalWords.invites(p) { Text(inv).font(.sans(12.5)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true) }
    }

    private func wasLine(_ b: Proposal.Before, _ e: Proposal.Event) -> String {
        let when: String = ProposalWords.when(start: b.start, end: b.end, allDay: b.allDay, zone: zone)
        return b.title != e.title ? "Was \(when), \(b.title)" : "Was \(when)"
    }

    private func toLine(_ m: Proposal.Mail) -> String {
        let to: String = "To " + m.to.joined(separator: ", ")
        return m.cc.isEmpty ? to : to + ", cc " + m.cc.joined(separator: ", ")
    }

    private func eventPlace(_ e: Proposal.Event) -> String {
        var s = "\(e.calendar), \(e.account)"
        if let l = e.location, !l.isEmpty { s += ". \(l)" }
        if let pr = e.project, !pr.isEmpty { s += ". Booked on \(pr)" }
        return s
    }

    @ViewBuilder private func mail(_ m: Proposal.Mail) -> some View {
        Text(toLine(m)).font(.sans(13.5)).foregroundStyle(Tone.fg2)
        Text(m.subject).font(.sans(15.5, .medium)).foregroundStyle(Tone.fg)
        ScrollView { Text(m.body).font(.sans(13.5)).foregroundStyle(Tone.fg).frame(maxWidth: .infinity, alignment: .leading).textSelection(.enabled) }
            .frame(maxHeight: 200).padding(12).panel(Tone.sunk, radius: 12, border: .clear)
        Text("From \(m.from)").font(.sans(12.5)).foregroundStyle(Tone.fg3)
    }

    private func decide(_ approve: Bool) async {
        busy = approve ? "approve" : "decline"
        defer { busy = nil }
        do {
            let next = approve ? try await hub.client.approveProposal(proposal.id) : try await hub.client.declineProposal(proposal.id)
            done = next
            error = nil
        } catch {
            self.error = "Could not \(approve ? "approve" : "decline") it. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }
}
