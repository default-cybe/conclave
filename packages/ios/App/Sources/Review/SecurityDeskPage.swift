import ConclaveKit
import SwiftUI

/// The Security desk page (web features/review/SecurityPage.tsx): your targets, and findings from every
/// Security session, without opening a session first. Read from the hub; nothing is scanned.
/// A hub without Security projects keeps the findings views alone.
struct SecurityDeskPage: View {
    let hub: HubModel
    let open: (String) -> Void
    /// Nil: the projects.
    @State private var tab: ReviewBoardView.Tab?
    @State private var tools = false
    @State private var making = false
    @State private var project: String?
    @Environment(\.horizontalSizeClass) private var sizeClass

    init(hub: HubModel, open: @escaping (String) -> Void) {
        self.hub = hub
        self.open = open
        // back from a chat of a project: that project
        _project = State(initialValue: hub.securityProjects.last)
    }

    private var store: SecurityProjectStore { hub.securityProjects }

    var body: some View {
        if let project {
            SecurityProjectPage(hub: hub, id: project, back: { show(nil) }, open: open).id(project)
        } else {
            desk
        }
    }

    private func show(_ id: String?) {
        store.last = id
        project = id
    }

    private var desk: some View {
        let projects = store.status != .unavailable
        let compact = Metrics(sizeClass).compact
        return Page(title: "Security desk", sub: projects ? "Your targets, and the findings from every Security session. Read from your hub; nothing is scanned."
             : "Findings from every Security session, by project. Read from your hub; nothing is scanned.") {
            if !projects { toolsButton(30) } else if !compact { buttons }
        } content: {
            VStack(alignment: .leading, spacing: 14) {
                if projects {
                    if compact { buttons }
                    LineTabs(options: [(nil, "Projects", 0)] + ReviewBoardView.Tab.allCases.map { ($0 as ReviewBoardView.Tab?, $0.label, 0) }, selection: $tab, id: "security-view")
                } else {
                    Segmented(options: ReviewBoardView.Tab.allCases.map { ($0, $0.label) }, selection: Binding(get: { tab ?? .inbox }, set: { tab = $0 }), id: "security-view")
                }
                if projects, tab == nil {
                    SecurityProjectList(hub: hub) { show($0) }
                } else {
                    ReviewBoardView(hub: hub, tab: tab ?? .inbox) { row, w in
                        // the session's desk opens this finding (or the chat at it) when it opens
                        hub.review.focus[row.sessionId] = (row.id, w)
                        open(row.sessionId)
                    }
                }
            }
        }
        .refreshable { await store.load() }
        .task { await store.load() }
        .sheet(isPresented: $tools) { LocalToolsSheet() }
        .sheet(isPresented: $making) { NewProjectForm(hub: hub) { show($0) } }
    }

    private var buttons: some View {
        HStack(spacing: 8) {
            Button("New project") { making = true }.buttonStyle(CVButton(look: .solid, height: 44)).accessibilityIdentifier("project-new")
            toolsButton(44)
        }
    }

    private func toolsButton(_ height: CGFloat) -> some View {
        Button("Local tools", systemImage: "wrench.and.screwdriver") { tools = true }.buttonStyle(CVButton(look: .quiet, height: height))
    }
}
