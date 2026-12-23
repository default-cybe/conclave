import ConclaveKit
import SwiftUI

/// The Projects tab of the Security desk (web features/review/ProjectList.tsx): one row per target, last
/// worked in first, as the hub sends them. Archived ones are behind a link.
struct SecurityProjectList: View {
    let hub: HubModel
    let open: (String) -> Void
    @State private var archived = false
    @State private var query = ""
    @Environment(\.horizontalSizeClass) private var sizeClass
    /// More projects than this get a search box.
    private static let searchFrom = 8

    private var store: SecurityProjectStore { hub.securityProjects }

    var body: some View {
        switch store.status {
        case .error(let e): ErrorBox(message: "The projects could not be read: \(e).") { Task { await store.load() } }
        case .ready: rows
        default: LoadingLine()
        }
    }

    private var rows: some View {
        let kept = store.items.filter { $0.project.archived == archived }
        let others = store.items.count - kept.count
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        let shown = kept.filter { q.isEmpty || "\($0.project.name)\n\($0.project.cwd)\n\($0.project.device)".lowercased().contains(q) }
        return VStack(alignment: .leading, spacing: 10) {
            if let e = store.stale { ErrorBox(message: "The last read failed, so this may be old: \(e).") { Task { await store.load() } } }
            if archived { Text("Archived").font(.sans(15, .semibold)).foregroundStyle(Tone.fg).accessibilityAddTraits(.isHeader) }
            if kept.count > Self.searchFrom { SearchBox(prompt: "Search projects", text: $query) }
            if shown.isEmpty {
                EmptyLine(text: !kept.isEmpty ? "No project matches." : archived ? "Nothing is archived." : others > 0 ? "Every project is archived."
                    : "No projects yet. A project is one target: its folder and scope, and every chat, finding and entry point on it.")
            } else {
                LazyVStack(spacing: 0) { ForEach(shown) { i in RuledRow { row(i) } } }
            }
            if archived || others > 0 {
                Button(archived ? "Back to projects" : "Archived (\(others))") { archived.toggle(); query = "" }
                    .buttonStyle(CVButton(look: .quiet, height: 44)).accessibilityIdentifier("projects-archived")
            }
        }
    }

    private func row(_ i: SecurityProjectItem) -> some View {
        Button { open(i.id) } label: {
            VStack(alignment: .leading, spacing: 4) {
                HStack(alignment: .firstTextBaseline) {
                    Text(verbatim: i.project.name).font(.sans(15.5, .semibold)).foregroundStyle(Tone.fg).multilineTextAlignment(.leading)
                    Spacer(minLength: 8)
                    if i.running > 0 { StateWord(text: "running", color: Tone.signal) }
                    else { Text(verbatim: i.sessions == 0 ? "not yet" : ago(i.lastAt)).font(.sans(12.5)).foregroundStyle(Tone.fg3) }
                }
                ProjectPlace(hub: hub, project: i.project)
                Text(verbatim: "\(i.confirmed) confirmed · \(i.partial) partial · \(plural(i.entries, "entry point")) · \(plural(i.sessions, "chat"))")
                    .font(.sans(13)).monospacedDigit().foregroundStyle(Tone.fg2).multilineTextAlignment(.leading)
            }
            .padding(.horizontal, 8).padding(.vertical, 10)
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(Rectangle())
        }
        .buttonStyle(QuietPress(radius: Radius.r2))
        .accessibilityIdentifier("project-" + i.id)
    }
}
