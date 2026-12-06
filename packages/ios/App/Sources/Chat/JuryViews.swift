import SwiftUI
import ConclaveKit

/// A jury run as one block (web chat/Group.tsx JuryGroup): who judged, the ballot (a table on iPad,
/// rows on a phone), the verdict sentence with the tally, the rest, the dissent, Save as a note, and
/// each juror's full answer behind its own button.
struct JuryGroupView: View {
    let group: JuryGroup
    let session: Session?
    let running: Bool
    let chat: ChatModel
    @State private var open: Set<String> = []
    @State private var saved = false
    @State private var saving = false
    @State private var rerunning = false
    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        let rows = group.rows(running: running)
        let t = group.tally(rows)
        let compact = Metrics(sizeClass).compact
        VStack(alignment: .leading, spacing: 0) {
            heading
            Group {
                if compact { phoneBallot(rows) } else { ballot(rows) }
            }
            .padding(.top, 6)
            verdictBlock(rows, tally: t.tally, winner: t.winner, compact: compact)
            answers(rows)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityIdentifier("jury-group")
    }

    private var heading: some View {
        let n = group.members.count
        var words = "\(n) \(n == 1 ? "juror" : "jurors")"
        if let judge = group.verdict?.model { words += ", judged by \(ModelRefs.displayName(judge))" }
        return HStack(spacing: 8) {
            Text("Jury").font(.sans(13, .semibold)).foregroundStyle(Tone.fg)
            Text(words).font(.sans(13)).foregroundStyle(Tone.fg3)
        }
    }

    private func modelLabel(_ ref: String?, size: CGFloat = 14) -> some View {
        HStack(spacing: 6) {
            MakerLogo(key: ModelPicks.makerOf(ref ?? "") ?? "").frame(width: size, height: size)
            Text(ModelRefs.displayName(ref)).font(.sans(size, .medium)).foregroundStyle(Tone.fg).lineLimit(1)
        }
    }

    private func pickText(_ r: JuryGroup.Row) -> some View {
        let word = r.running ? "Answering" : r.failed ? "failed" : (r.pick ?? "")
        return Text(word)
            .font(.sans(14, r.failed || r.running ? .regular : .semibold))
            .foregroundStyle(r.failed ? Tone.fault : r.running ? Tone.fg3 : Tone.fg)
    }

    /// iPad: Model, Pick, Main reason, as the web's table.
    private func ballot(_ rows: [JuryGroup.Row]) -> some View {
        Grid(alignment: .leadingFirstTextBaseline, horizontalSpacing: 16, verticalSpacing: 0) {
            GridRow {
                Text("Model")
                Text("Pick")
                Text("Main reason")
            }
            .font(.sans(12, .medium)).foregroundStyle(Tone.fg3)
            .padding(.vertical, 6)
            ForEach(rows) { r in
                Divider().overlay(Tone.rule)
                GridRow {
                    modelLabel(r.message.model)
                    pickText(r)
                    Text(r.running ? "" : r.reason).font(.sans(13.5)).foregroundStyle(Tone.fg2)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                .padding(.vertical, 8)
            }
        }
    }

    /// A phone: each juror as a row, the pick on the right, the reason under it.
    private func phoneBallot(_ rows: [JuryGroup.Row]) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(rows) { r in
                VStack(alignment: .leading, spacing: 4) {
                    HStack(alignment: .firstTextBaseline, spacing: 12) {
                        modelLabel(r.message.model, size: 15).frame(maxWidth: .infinity, alignment: .leading)
                        pickText(r)
                    }
                    if !r.running { Text(r.reason).font(.sans(14)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true) }
                }
                .padding(.vertical, 10)
                .overlay(alignment: .top) { Rectangle().fill(Tone.rule).frame(height: 1) }
            }
        }
        .overlay(alignment: .bottom) { Rectangle().fill(Tone.rule).frame(height: 1) }
    }

    @ViewBuilder
    private func verdictBlock(_ rows: [JuryGroup.Row], tally: [(pick: String, models: [String])], winner: String?, compact: Bool) -> some View {
        let parts = JuryWords.split(group.verdict.map(JuryWords.text) ?? "")
        if group.verdict != nil, !parts.sentence.isEmpty {
            let dissent = rows.filter { $0.pick != nil && winner != nil && $0.pick != winner && !$0.running }
            VStack(alignment: .leading, spacing: 10) {
                Text("Verdict").font(.sans(compact ? 13 : 12)).foregroundStyle(Tone.fg3)
                Text(parts.sentence).font(.sans(parts.sentence.count <= 48 ? 24 : 18, .semibold)).foregroundStyle(Tone.fg)
                    .fixedSize(horizontal: false, vertical: true)
                tallyRow(tally, winner: winner)
                if !parts.rest.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { MarkdownView(parts.rest) }
                if let d = dissent.first { dissentQuote(d, all: dissent) }
                actions(parts, rows: rows, compact: compact)
            }
            .padding(.top, 14)
            .overlay(alignment: .top) { Rectangle().fill(Tone.fg).frame(height: 2) }
            .padding(.top, 20)
        } else if running {
            let pending = rows.filter(\.running).count
            Text(pending > 0 ? "Waiting for \(pending) of \(rows.count) jurors" : "Judging")
                .font(.sans(13)).foregroundStyle(Tone.fg3)
                .padding(.top, 12)
                .overlay(alignment: .top) { Rectangle().fill(Tone.rule2).frame(height: 2) }
                .padding(.top, 16)
        }
    }

    /// "3 [logos]   1 [logo] Traefik": the winner first, its name left out (the sentence says it).
    private func tallyRow(_ tally: [(pick: String, models: [String])], winner: String?) -> some View {
        let label = tally.map { "\($0.models.count) for \($0.pick)" }.joined(separator: ", ")
        return HStack(alignment: .firstTextBaseline, spacing: 20) {
            ForEach(Array(tally.enumerated()), id: \.offset) { _, item in
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text("\(item.models.count)").font(.sans(20, .semibold)).foregroundStyle(Tone.fg2)
                    HStack(spacing: -3) {
                        ForEach(Array(item.models.enumerated()), id: \.offset) { _, m in
                            MakerLogo(key: ModelPicks.makerOf(m) ?? "").frame(width: 14, height: 14)
                        }
                    }
                    if item.pick != winner { Text(item.pick).font(.sans(13)).foregroundStyle(Tone.fg3) }
                }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label)
    }

    private func dissentQuote(_ d: JuryGroup.Row, all: [JuryGroup.Row]) -> some View {
        let who = all.map { ModelRefs.displayName($0.message.model) }.joined(separator: ", ")
        return VStack(alignment: .leading, spacing: 4) {
            Text(d.reason).font(.sans(13.5)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
            Text("\(who) picked \(d.pick ?? "").").font(.sans(12.5)).foregroundStyle(Tone.fg3)
        }
        .padding(.leading, 12)
        .overlay(alignment: .leading) { Rectangle().fill(Tone.rule2).frame(width: 2) }
    }

    /// Save as a note, Ask all N a follow-up (puts the cursor in the box), Rerun (sends the question again).
    private func actions(_ parts: (sentence: String, rest: String), rows: [JuryGroup.Row], compact: Bool) -> some View {
        let layout = compact ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4)) : AnyLayout(HStackLayout(spacing: 8))
        return layout {
            Button(saved ? "Saved as a note" : saving ? "Saving" : "Save as a note") {
                Task { await save(parts) }
            }
            .buttonStyle(CVButton(look: .outline))
            .disabled(saved || saving)
            Button("Ask \(JuryWords.followWord(rows)) a follow-up") { chat.focusBox += 1 }
                .buttonStyle(CVButton(look: .quiet))
            if let q = group.question {
                Button(rerunning ? "Starting" : "Rerun") { Task { await rerun(q) } }
                    .buttonStyle(CVButton(look: .quiet))
                    .disabled(running || rerunning)
            }
        }
        .padding(.top, 4)
    }

    private func rerun(_ q: Message) async {
        rerunning = true
        defer { rerunning = false }
        _ = try? await chat.client.send(chat.sessionId, SendInput(text: JuryWords.text(q)))
    }

    /// The web's Save as a note: the title, the verdict and its first paragraph as one fact.
    private func save(_ parts: (sentence: String, rest: String)) async {
        saving = true
        defer { saving = false }
        let para = parts.rest.components(separatedBy: "\n\n").first?
            .replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespaces) ?? ""
        let extra = para.isEmpty || para.hasPrefix("|") ? "" : " " + para
        let title = session?.title ?? "Jury"
        if (try? await chat.client.saveMemory(MemoryInput(content: "\(title): \(parts.sentence)\(extra)", kind: .fact))) != nil { saved = true }
    }

    /// "Read GPT-5.5's answer" for each juror that answered; open ones show below.
    @ViewBuilder
    private func answers(_ rows: [JuryGroup.Row]) -> some View {
        let done = rows.filter { !$0.running && !$0.failed }
        // a phone stacks the buttons; iPad's column fits four in a row
        let layout = Metrics(sizeClass).compact ? AnyLayout(VStackLayout(alignment: .leading, spacing: 0)) : AnyLayout(HStackLayout(spacing: 4))
        if !done.isEmpty {
            layout {
                ForEach(done) { r in
                    let on = open.contains(r.id)
                    Button {
                        if on { open.remove(r.id) } else { open.insert(r.id) }
                    } label: {
                        HStack(spacing: 6) {
                            MakerLogo(key: ModelPicks.makerOf(r.message.model ?? "") ?? "").frame(width: 14, height: 14)
                            Text("\(on ? "Hide" : "Read") \(ModelRefs.displayName(r.message.model))'s answer")
                        }
                    }
                    .buttonStyle(CVButton(look: .quiet, height: Metrics(sizeClass).compact ? 44 : 30))
                }
            }
            .padding(.top, 16)
            ForEach(done.filter { open.contains($0.id) }) { r in
                VStack(alignment: .leading, spacing: 6) {
                    modelLabel(r.message.model, size: 13)
                    MarkdownView(JuryWords.text(r.message), scrollId: r.id)
                }
                .padding(.top, 12)
            }
        }
    }
}

/// A debate run (web DebateGroup): who argued what, each round's turns, then where they ended up.
struct DebateGroupView: View {
    let group: JuryGroup
    let session: Session?
    let running: Bool

    var body: some View {
        let sides = Self.sides(group.members)
        let rounds = Self.rounds(group.members)
        VStack(alignment: .leading, spacing: 16) {
            HStack(spacing: 8) {
                Text("Debate").font(.sans(13, .semibold)).foregroundStyle(Tone.fg)
                Text(sides.map { "\(ModelRefs.displayName($0.model)) for \($0.side)" }.joined(separator: ", "))
                    .font(.sans(13)).foregroundStyle(Tone.fg3).lineLimit(1)
            }
            ForEach(Array(rounds.enumerated()), id: \.offset) { i, list in
                VStack(alignment: .leading, spacing: 10) {
                    Text("Round \(i + 1) of \(rounds.count)").font(.sans(12, .semibold)).foregroundStyle(Tone.fg3)
                    ForEach(list) { m in turn(m, side: sides.first { $0.model == m.model }?.side) }
                }
            }
            ending(sides)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityIdentifier("debate-group")
    }

    private func turn(_ m: Message, side: String?) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 6) {
                MakerLogo(key: ModelPicks.makerOf(m.model ?? "") ?? "").frame(width: 13, height: 13)
                Text(ModelRefs.displayName(m.model)).font(.sans(13, .medium)).foregroundStyle(Tone.fg)
                if let side { Text("for \(side)").font(.sans(13)).foregroundStyle(Tone.fg3) }
            }
            MarkdownView(JuryWords.text(m), scrollId: m.id)
        }
    }

    @ViewBuilder
    private func ending(_ sides: [(model: String, side: String)]) -> some View {
        let parts = JuryWords.split(group.verdict.map(JuryWords.text) ?? "")
        if let v = group.verdict, !parts.sentence.isEmpty {
            VStack(alignment: .leading, spacing: 10) {
                Text("Where they ended up" + (v.model.map { ", judged by \(ModelRefs.displayName($0))" } ?? ""))
                    .font(.sans(12)).foregroundStyle(Tone.fg3)
                Text(parts.sentence).font(.sans(parts.sentence.count <= 48 ? 24 : 18, .semibold)).foregroundStyle(Tone.fg)
                    .fixedSize(horizontal: false, vertical: true)
                ForEach(Array(sides.enumerated()), id: \.offset) { _, s in
                    Text("\(ModelRefs.displayName(s.model)) argued \(s.side)").font(.sans(13)).foregroundStyle(Tone.fg2)
                }
                if !parts.rest.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { MarkdownView(parts.rest) }
                if let d = v.meta?["dissent"]?.string {
                    Text(d).font(.sans(13.5)).foregroundStyle(Tone.fg2).padding(.leading, 12)
                        .overlay(alignment: .leading) { Rectangle().fill(Tone.rule2).frame(width: 2) }
                }
            }
            .padding(.top, 14)
            .overlay(alignment: .top) { Rectangle().fill(Tone.fg).frame(height: 2) }
        } else if running {
            Text("Judging").font(.sans(13)).foregroundStyle(Tone.fg3)
        }
    }

    /// Each model's side, from meta.side, else the session's debate stances.
    static func sides(_ members: [Message]) -> [(model: String, side: String)] {
        var out: [(model: String, side: String)] = []
        for m in members {
            guard let model = m.model, let side = m.meta?["side"]?.string, !out.contains(where: { $0.model == model }) else { continue }
            out.append((model, side))
        }
        return out
    }

    /// Turns by round: "Round 2" in the author, else two turns a round.
    static func rounds(_ members: [Message]) -> [[Message]] {
        var out: [Int: [Message]] = [:]
        for (i, m) in members.enumerated() {
            let word = m.author?.range(of: #"(?i)round\s*\d+"#, options: .regularExpression).map { String(m.author![$0]).filter(\.isNumber) }
            let n = word.flatMap { Int($0) } ?? i / 2 + 1
            out[n, default: []].append(m)
        }
        return out.keys.sorted().map { out[$0]! }
    }
}

/// A second opinion (web Reply.tsx AsideView): its heading, the answer behind a rule, and while it is
/// the last word, Continue with that model and Dismiss. Dismissed ones stay folded on this device.
struct AsideView: View {
    let message: Message
    let session: Session?
    let pending: Bool
    let hub: HubModel
    @AppStorage("dismissedAsides") private var dismissedRaw = ""
    @Environment(\.horizontalSizeClass) private var sizeClass

    private var dismissed: Bool { dismissedRaw.split(separator: ",").contains { $0 == message.id } }

    private func setDismissed(_ on: Bool) {
        var ids = dismissedRaw.split(separator: ",").map(String.init).filter { $0 != message.id }
        if on { ids.append(message.id) }
        // the newest 200 are enough
        dismissedRaw = ids.suffix(200).joined(separator: ",")
    }

    var body: some View {
        let model = message.model ?? message.meta?["reviewer"]?.string
        let name = model.map { ModelRefs.displayName($0) } ?? "another model"
        let size: CGFloat = Metrics(sizeClass).compact ? 13.5 : 12.5
        let text = JuryWords.text(message)
        if dismissed {
            HStack(spacing: 6) {
                Text("Second opinion from \(name), dismissed.").foregroundStyle(Tone.fg3)
                Button("Show") { setDismissed(false) }.foregroundStyle(Tone.signal)
            }
            .font(.sans(size))
        } else {
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 6) {
                    Text("Second opinion from").foregroundStyle(Tone.fg2)
                    if let model { MakerLogo(key: ModelPicks.makerOf(model) ?? "").frame(width: 13, height: 13) }
                    Text(name).foregroundStyle(Tone.fg2)
                }
                .font(.sans(size, .semibold))
                Group {
                    if text.isEmpty {
                        HStack(spacing: 6) { ProgressView().controlSize(.mini); Text("Reading the reply") }
                            .font(.sans(13)).foregroundStyle(Tone.fg3)
                    } else {
                        MarkdownView(text, scrollId: message.id)
                    }
                }
                .padding(.leading, 12)
                .overlay(alignment: .leading) { Rectangle().fill(Tone.rule2).frame(width: 1) }
                if pending, !text.isEmpty { actions(model, name) }
            }
            .accessibilityElement(children: .contain)
            .accessibilityLabel("Second opinion from \(name)")
        }
    }

    private func actions(_ model: String?, _ name: String) -> some View {
        let h: CGFloat = Metrics(sizeClass).compact ? 44 : 28
        return HStack(spacing: 4) {
            if let model, let session, model != session.model {
                Button("Continue with \(name)") { Task { await hub.pickModel(session.id, model) } }
                    .buttonStyle(CVButton(look: .quiet, height: h))
            }
            Button("Dismiss") { setDismissed(true) }
                .buttonStyle(CVButton(look: .quiet, height: h))
        }
        .padding(.top, 4)
        .padding(.leading, -8)
    }
}
