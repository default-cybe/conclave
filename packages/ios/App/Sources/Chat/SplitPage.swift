import ConclaveKit
import SwiftUI

/// Side by side (web SplitPage): two to four sessions as columns on iPad, each its own transcript,
/// approvals and composer under its own bar (title, session menu, Remove). A phone has no columns:
/// the picked sessions are rows that open each one.
struct SplitPage: View {
    let hub: HubModel
    let open: (String) -> Void
    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        let ids = hub.split
        Group {
            if Metrics(sizeClass).compact {
                Page(title: "Side by side", sub: "The sessions you watch side by side on an iPad or a computer.") {
                    if ids.isEmpty {
                        EmptyLine(text: "On an iPad or a computer, pick sessions to watch side by side. They show here too.")
                    } else {
                        CardSection(title: "Sessions") {
                            ForEach(ids, id: \.self) { id in
                                Button { open(id) } label: {
                                    CardRow(label: hub.session(id).map(Panel.title) ?? id, detail: hub.session(id)?.agent) {
                                        Image(systemName: "chevron.right").font(.system(size: 12, weight: .semibold)).foregroundStyle(Tone.fg3)
                                    }
                                    .contentShape(Rectangle())
                                }
                                .buttonStyle(QuietPress(radius: 0))
                            }
                        }
                    }
                    addMenu(ids)
                }
            } else {
                VStack(spacing: 0) {
                    header(ids)
                    Rectangle().fill(Tone.rule).frame(height: 1)
                    if ids.isEmpty {
                        EmptyLine(text: "Pick two to four sessions to watch and steer side by side. Each column keeps its own composer and approvals.")
                            .padding(32)
                            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                    } else {
                        columns(ids)
                    }
                }
            }
        }
        .background(Tone.bg.ignoresSafeArea())
    }

    private func header(_ ids: [String]) -> some View {
        HStack(spacing: 12) {
            Text("Side by side").font(.sans(15, .semibold)).foregroundStyle(Tone.fg).accessibilityAddTraits(.isHeader)
            Spacer()
            Text("\(ids.count) of \(Split.max)").font(.sans(12)).monospacedDigit().foregroundStyle(Tone.fg3)
            addMenu(ids)
        }
        .padding(.horizontal, 16)
        .frame(height: 48)
    }

    private func columns(_ ids: [String]) -> some View {
        HStack(spacing: 0) {
            ForEach(Array(ids.enumerated()), id: \.element) { i, id in
                if i > 0 { Rectangle().fill(Tone.rule).frame(width: 1) }
                // its own stack: each column's bar holds its own title and menus
                NavigationStack {
                    ChatView(chat: hub.chat(id), hub: hub, title: hub.session(id).map(Panel.title) ?? "") { next in
                        if let next { open(next) } else { Task { await hub.saveSplit(Split.remove(ids, id)) } }
                    }
                    .toolbar {
                        ToolbarItem(placement: .topBarLeading) {
                            Button { Task { await hub.saveSplit(Split.remove(ids, id)) } } label: {
                                Image(systemName: "xmark").font(.system(size: 13, weight: .medium)).frame(width: 32, height: 32)
                            }
                            .accessibilityLabel("Remove \(hub.session(id).map(Panel.title) ?? "it") from Side by side")
                            .accessibilityIdentifier("split-remove-\(id)")
                        }
                    }
                }
                .frame(maxWidth: .infinity)
                .id(id)
            }
        }
    }

    /// Add session: the recent sessions not on screen yet; when full the leftmost column makes room.
    private func addMenu(_ ids: [String]) -> some View {
        let picks = Split.picks(hub.sessions, ids)
        return Menu {
            if ids.count >= Split.max { Text("The leftmost column makes room.") }
            ForEach(picks) { s in
                Button(Panel.title(s)) { Task { await hub.saveSplit(Split.add(ids, s.id)) } }
            }
        } label: {
            Text("Add session").font(.sans(13, .medium))
        }
        .buttonStyle(CVButton(look: .outline))
        .disabled(picks.isEmpty)
        .accessibilityIdentifier("split-add")
    }
}

extension EnvironmentValues {
    /// Opens Side by side in this window (the session menu's Side by side).
    @Entry var showSplit: () -> Void = {}
}
