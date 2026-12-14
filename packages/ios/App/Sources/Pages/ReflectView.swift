import ConclaveKit
import SwiftUI

/// Reflect (web ReflectPage, reflect.tsx and reflectLearnings.tsx): the Nightly reflection switch,
/// and the learnings caught from what you typed, each with the quote, Save (to memory, or another
/// place the hub offers) and Skip. Above them your report (ReflectReportSection); below, skill ideas.
struct ReflectView: View {
    let hub: HubModel
    let back: () -> Void
    var open: (String) -> Void = { _ in }
    @State private var settings: ReflectSettings?
    @State private var list: LearningsList?
    @State private var busy: String?
    @State private var line: String?
    @State private var error: String?

    var body: some View {
        Page(title: "Reflect", sub: "What the assistant learns each night about how you like to work") {
            SettingsBack(back: back)
        } content: {
            ReflectReportSection(hub: hub, open: open)
            if let error { ErrorBox(message: error) { Task { await load() } } }
            if let line { Text(line).font(.sans(12.5)).foregroundStyle(Tone.fg2) }
            if let s = settings {
                CardSection(title: "Nightly reflection") {
                    CardRow(label: "Reflect each night", detail: "Never takes a note from an email, a web page or a tool result. Chats with agents that read those are left out." + (s.time.map { " Runs at \($0)." } ?? "")) {
                        Toggle("Reflect each night", isOn: Binding(get: { s.enabled }, set: { v in Task { await setOn(v) } })).labelsHidden().tint(Tone.signal)
                    }
                }
            }
            if let list {
                CardSection(title: "Learnings", note: list.pending == 0 ? "Nothing waits. Corrections, preferences and \"remember: ...\" show here after you type them." : "Nothing is written until you press Save.") {
                    ForEach(list.items.filter { $0.status == "pending" }) { l in learning(l) }
                }
                ideas(list)
            } else if error == nil {
                LoadingLine()
            }
        }
        .task { await load() }
    }

    /// Skill ideas (web reflectLearnings.tsx): requests made three times or more in 14 days.
    private func ideas(_ list: LearningsList) -> some View {
        let note = list.ideasAt.map { "Looked \(Ago.short($0, now: Int64(Date().timeIntervalSince1970 * 1000))) ago at your last 14 days." }
            ?? "Requests you made three times or more in the last 14 days, as a skill or routine you can save."
        return CardSection(title: "Skill ideas", note: note) {
            CardRow(label: list.ideasAt != nil && list.ideas.isEmpty ? "No request came up often enough." : "Look through your chats") {
                Button(busy == "find" ? "Looking" : list.ideasAt == nil ? "Look for ideas" : "Look again") { Task { await idea("find") { try await hub.client.findIdeas() } } }
                    .buttonStyle(CVButton(look: .outline, height: 30)).disabled(busy != nil)
            }
            ForEach(list.ideas) { i in
                VStack(alignment: .leading, spacing: 4) {
                    (Text(i.kind == "skill" ? "Skill " : "Routine ").foregroundColor(Tone.fg3) + Text(i.name).font(.mono(13.5))).font(.sans(13.5)).foregroundStyle(Tone.fg)
                    Text(i.description).font(.sans(13)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
                    if !i.examples.isEmpty { Text("From: " + i.examples.joined(separator: ", ")).font(.sans(12)).foregroundStyle(Tone.fg3) }
                    HStack(spacing: 8) {
                        Button(i.kind == "skill" ? "Save skill" : "Save routine") { Task { await idea(i.id, "Saved.") { try await hub.client.saveIdea(i.id) } } }
                            .buttonStyle(CVButton(look: .solid, height: 30))
                        Button("Skip") { Task { await idea(i.id) { try await hub.client.skipIdea(i.id) } } }.buttonStyle(CVButton(look: .quiet, height: 30))
                        if busy == i.id { ProgressView().controlSize(.small) }
                    }
                    .disabled(busy != nil)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 14).padding(.vertical, 10)
            }
        }
    }

    private func idea(_ id: String, _ done: String? = nil, _ op: () async throws -> LearningsList) async {
        busy = id
        defer { busy = nil }
        do { list = try await op(); line = done } catch { line = "Failed. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription) }
    }

    private func learning(_ l: Learning) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 8) {
                Text(l.kindWord).font(.sans(12, .semibold)).foregroundStyle(Tone.fg3)
                if l.count > 1 { Text("\(l.count) times").font(.sans(12)).foregroundStyle(Tone.fg3) }
                if let t = l.sessionTitle { Text(t).font(.sans(12)).foregroundStyle(Tone.fg3).lineLimit(1) }
            }
            Text(l.fact).font(.sans(14)).foregroundStyle(Tone.fg).fixedSize(horizontal: false, vertical: true)
            if !l.quote.isEmpty { Text("\u{201C}\(l.quote)\u{201D}").font(.sans(12.5)).italic().foregroundStyle(Tone.fg3).lineLimit(3) }
            HStack(spacing: 8) {
                let usable = l.targets.filter { $0.refused == nil }
                if usable.count > 1 {
                    Menu("Save") {
                        ForEach(usable, id: \.target) { t in Button(t.label) { Task { await save(l, t.target) } } }
                    }
                    .buttonStyle(CVButton(look: .solid, height: 32))
                } else {
                    Button("Save") { Task { await save(l, usable.first?.target ?? "memory") } }.buttonStyle(CVButton(look: .solid, height: 32))
                }
                Button("Skip") { Task { await skip(l) } }.buttonStyle(CVButton(look: .quiet, height: 32))
                if busy == l.id { ProgressView().controlSize(.small) }
            }
            .disabled(busy != nil)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 14).padding(.vertical, 10)
    }

    private func load() async {
        do {
            async let s = hub.client.reflect()
            async let l = hub.client.learnings()
            settings = try? await s
            list = try await l
            error = nil
        } catch {
            if error is CancellationError { return }
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }

    private func setOn(_ v: Bool) async {
        do { settings = try await hub.client.setReflect(["enabled": .bool(v)]) } catch { line = "Failed. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription) }
    }

    private func save(_ l: Learning, _ target: String) async {
        busy = l.id
        defer { busy = nil }
        do {
            list = try await hub.client.saveLearning(l.id, target: target, text: l.text(for: target))
            line = "Saved."
        } catch { line = "Failed. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription) }
    }

    private func skip(_ l: Learning) async {
        busy = l.id
        defer { busy = nil }
        do { list = try await hub.client.skipLearning(l.id) } catch { line = "Failed. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription) }
    }
}
