import ConclaveKit
import SwiftUI

/// The composer's context ring (web ComposerParts ContextRing): how full the model's window is, warn
/// colour past 80%. A tap opens what fills it (system, tools, messages, tool output), the tokens and cost
/// of the session, and Compact, which summarises older messages into one (the /compact command).
struct ContextRing: View {
    let hub: HubModel
    /// The id, not the Session: the button is always in the row and keeps one identity while the
    /// sessions list refreshes. Behind `if let session` it was torn down and rebuilt whenever the
    /// session dropped out for a moment, which ends a press before its action runs.
    let sessionId: String
    /// Kept by the composer, which outlives the ring: on iPad the ring's own state was lost between the
    /// tap and the panel (its tap count read 0 while the voice button's, kept by the composer, read 1).
    @Binding var open: Bool
    /// Mock hub only: taps the action saw, as the accessibility value (kept by the composer too).
    @Binding var taps: Int
    @State private var usage: ContextUsage?
    private static let probe = ProcessInfo.processInfo.arguments.contains("-mockHub")

    private var session: Session? { hub.session(sessionId) }

    var body: some View {
        let share: Double = usage?.share ?? 0
        Button { taps += 1; open = true } label: {
            // one plain 32 pt view takes the touch, the ring is drawn over it and takes none: on iPad a
            // label of stroked shapes never ran the action, the voice button's single Image beside it did
            Color.clear.frame(width: 32, height: 32).contentShape(Rectangle())
                .overlay {
                    ZStack {
                        Circle().stroke(Tone.rule2, lineWidth: 1.5)
                        Circle().trim(from: 0, to: share).stroke(share > 0.8 ? Tone.warn : Tone.fg2, style: StrokeStyle(lineWidth: 1.5, lineCap: .round))
                            .rotationEffect(.degrees(-90))
                    }
                    .frame(width: 14, height: 14)
                    .allowsHitTesting(false)
                }
        }
        .buttonStyle(QuietPress(radius: Radius.r1))
        .accessibilityLabel(usage.map { $0.used > 0 ? "Context, \(Int(($0.share * 100).rounded()))% used" : "Context, nothing used yet" } ?? "Context")
        .accessibilityIdentifier("context-ring")
        .accessibilityValue(Self.probe ? "\(taps) taps" : "")
        // again when a turn starts or ends or a message lands, not on every updatedAt (see reloadKey);
        // a failed or cancelled read keeps the last numbers, so the ring never draws empty
        .task(id: session.map(ContextWords.reloadKey) ?? sessionId) {
            if let u = try? await hub.client.contextUsage(sessionId) { usage = u }
        }
        // the popover hangs on a zero-size sibling behind the button, not on the button: on iPad a tap on
        // the button never ran its action while the popover was anchored on that same view
        .background(alignment: .top) {
            Color.clear.frame(width: 1, height: 1).allowsHitTesting(false).popover(isPresented: $open, arrowEdge: .bottom) { panel }
        }
    }

    private var panel: some View {
        Group {
            if let session { ContextPanelSheet(hub: hub, session: session) } else { LoadingLine(text: "Reading the session") }
        }
        .frame(idealWidth: 360, idealHeight: 520)
        .presentationCompactAdaptation(.sheet)
        .presentationDetents([.medium, .large])
    }
}

/// What fills the window, the session's tokens and cost, and Compact (shown by ChatView).
struct ContextPanelSheet: View {
    let hub: HubModel
    let session: Session
    @State private var usage: ContextUsage?
    @State private var busy = false
    @State private var line: String?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    LabeledContent("Context", value: usage.map(ContextWords.line) ?? "Reading")
                    if let u = usage, u.used > 0 {
                        LabeledContent("Instructions", value: ContextWords.compact(u.parts.system))
                        LabeledContent("Tools", value: ContextWords.compact(u.parts.tools))
                        LabeledContent("Messages", value: ContextWords.compact(u.parts.messages))
                        LabeledContent("Tool output", value: ContextWords.compact(u.parts.toolOutput))
                        LabeledContent("Tools loaded", value: ContextWords.tools(u))
                        LabeledContent("In the window", value: ContextWords.messages(u))
                    }
                    if let u = usage, !u.systemKnown {
                        Text("The computer is offline, so its instruction files are not counted.").font(.sans(12)).foregroundStyle(Tone.fg3)
                    }
                } footer: {
                    if let u = usage, u.compactAt > 0 { Text("Compaction runs on its own at \(Int((u.compactAt * 100).rounded()))% of the window." + (u.summarized ? " A summary already stands in for older messages." : "")) }
                }
                Section {
                    LabeledContent("Tokens", value: "\(ContextWords.compact(Int(session.stats.inputTokens))) in, \(ContextWords.compact(Int(session.stats.outputTokens))) out")
                    LabeledContent("Cost", value: UsageWords.usd(session.stats.costUsd))
                }
                Section {
                    Button(busy ? "Compacting" : "Compact now") { Task { await compact() } }.disabled(busy || (usage?.used ?? 0) == 0)
                } footer: {
                    Text(line ?? "Summarises the older messages into one, so the model has room again. The transcript keeps every message.")
                }
            }
            .navigationTitle("Context").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
        // fresh numbers each time it opens; the ring's are from the last turn
        .task {
            if let u = try? await hub.client.contextUsage(session.id) { usage = u }
        }
    }

    private func compact() async {
        busy = true
        defer { busy = false }
        do {
            let r = try await hub.client.runCommand(session.id, line: "/compact")
            line = r.output?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty ?? "Compacted."
            if let u = try? await hub.client.contextUsage(session.id) { usage = u }
        } catch {
            line = "Could not compact. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }
}
