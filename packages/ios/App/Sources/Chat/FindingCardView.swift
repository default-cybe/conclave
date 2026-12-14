import SwiftUI
import ConclaveKit

/// A Security mode finding in the transcript (web chat/FindingCard.tsx): a notice with meta.type
/// "finding". The oracle's runs and evidence, the refuter's votes, the untested assumptions. The hub
/// sends "confirmed" only when the oracle passed, so the state is taken as sent.
struct FindingCardView: View {
    let meta: JSONObject
    @Environment(\.horizontalSizeClass) private var sizeClass

    static func isFinding(_ m: Message) -> Bool { m.meta?["type"]?.string == "finding" }

    var body: some View {
        let compact = Metrics(sizeClass).compact
        let state = ["confirmed", "refuted"].contains(meta["state"]?.string ?? "") ? meta["state"]!.string! : "partial"
        let n = meta["n"]?.number.map { Int($0) } ?? 0
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                (Text("Finding \(n) ").foregroundStyle(Tone.fg3) + Text(meta["title"]?.string ?? "").fontWeight(.semibold).foregroundStyle(Tone.fg))
                    .font(.sans(compact ? 15 : 14)).frame(maxWidth: .infinity, alignment: .leading)
                Text(state).font(.sans(13, .medium)).foregroundStyle(tone(state))
            }
            (Text((meta["summary"]?.string ?? "") + " ").foregroundStyle(Tone.fg2) + Text(meta["where"]?.string ?? "").font(.mono(12.5)).foregroundStyle(Tone.fg3))
                .font(.sans(compact ? 14.5 : 13.5))
            oracle(state)
            refuter
            assumptions
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Finding \(n), \(state)")
        .accessibilityIdentifier("finding-card")
    }

    private func tone(_ word: String) -> Color {
        switch word {
        case "confirmed", "pass", "checked": Tone.ok
        case "partial", "in proof plan": Tone.warn
        case "refuted", "fail": Tone.fault
        default: Tone.fg3
        }
    }

    private func part<C: View>(_ title: String, _ note: Text?, @ViewBuilder _ content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(title).font(.sans(13, .semibold)).foregroundStyle(Tone.fg)
                if let note { note.font(.sans(12)).foregroundStyle(Tone.fg3) }
            }
            .padding(.bottom, 6)
            .overlay(alignment: .bottom) { Rectangle().fill(Tone.rule).frame(height: 1) }
            content()
        }
        .padding(.top, 14)
    }

    private func row(_ k: String, _ v: Text, _ state: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Text(k).foregroundStyle(Tone.fg2).frame(width: Metrics(sizeClass).compact ? 96 : 132, alignment: .leading)
            v.foregroundStyle(Tone.fg3).frame(maxWidth: .infinity, alignment: .leading)
            Text(state).font(.sans(12, .medium)).foregroundStyle(tone(state))
        }
        .font(.sans(13))
        .padding(.vertical, 7)
    }

    @ViewBuilder private func oracle(_ state: String) -> some View {
        if let o = meta["oracle"]?.object {
            let note = ["sec-validator", o["model"]?.string.map { ModelRefs.displayName($0) }, o["on"]?.string.map { "on \($0)" }].compactMap { $0 }.joined(separator: ", ")
            part("Run and confirm", Text(note)) {
                ForEach(Array((o["runs"]?.array ?? []).enumerated()), id: \.offset) { _, r in
                    let pass = r.object?["pass"]?.bool == true
                    row(r.object?["label"]?.string ?? "", Text(r.object?["detail"]?.string ?? ""), pass ? "pass" : "fail")
                }
                if let ev = o["evidence"]?.string {
                    Text(ev).font(.mono(12)).foregroundStyle(Tone.fg2).lineLimit(12).textSelection(.enabled)
                        .padding(10).frame(maxWidth: .infinity, alignment: .leading)
                        .background(Tone.sunk, in: RoundedRectangle(cornerRadius: Radius.r2)).padding(.top, 8)
                }
                if let res = o["result"]?.string {
                    (Text("Saved to ") + Text(res).font(.mono(12)) + Text(". Auth headers redacted."))
                        .font(.sans(12)).foregroundStyle(Tone.fg3).padding(.top, 6)
                }
                if state != "confirmed", let next = meta["next"]?.string { Text(next).font(.sans(12)).foregroundStyle(Tone.warn).padding(.top, 6) }
            }
        } else {
            part("Run and confirm", Text("not run")) {
                Text(meta["next"]?.string ?? "").font(.sans(13)).foregroundStyle(Tone.fg3).padding(.vertical, 7)
            }
        }
    }

    private var refuter: some View {
        let r = meta["refuter"]?.object
        let note = "sec-refuter, one call, three lenses" + (r?["model"]?.string.map { ", " + ModelRefs.displayName($0) } ?? "")
        return part("Refuter", Text(note)) {
            ForEach(Array((r?["votes"]?.array ?? []).enumerated()), id: \.offset) { _, v in
                let o = v.object
                row(o?["lens"]?.string ?? "", Text(o?["reason"]?.string ?? ""), o?["vote"]?.string ?? "")
            }
            Text("Votes never mark a finding confirmed. Only the run above does.").font(.sans(12)).foregroundStyle(Tone.fg3).padding(.top, 4)
        }
    }

    @ViewBuilder private var assumptions: some View {
        let list = meta["refuter"]?.object?["assumptions"]?.array ?? []
        if !list.isEmpty {
            let untested = list.filter { $0.object?["tested"]?.bool != true }.count
            part("Assumptions", untested > 0 ? Text("\(untested) untested").foregroundColor(Tone.warn) : Text("all tested")) {
                ForEach(Array(list.enumerated()), id: \.offset) { _, a in
                    let o = a.object
                    let tested = o?["tested"]?.bool == true
                    row(tested ? "tested" : "untested",
                        Text(o?["text"]?.string ?? "").foregroundColor(Tone.fg) + Text(" " + (o?["how"]?.string ?? "")),
                        tested ? "checked" : "in proof plan")
                }
            }
        }
    }
}
