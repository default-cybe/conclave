import ConclaveKit
import SwiftUI

/// The Security desk page (web features/review/SecurityPage.tsx): findings from every Security session,
/// by project, without opening a session first. Read from the hub; nothing is scanned.
struct SecurityDeskPage: View {
    let hub: HubModel
    let open: (String) -> Void
    @State private var tab = ReviewBoardView.Tab.inbox
    @State private var tools = false

    var body: some View {
        Page(title: "Security desk", sub: "Findings from every Security session, by project. Read from your hub; nothing is scanned.") {
            Button("Local tools", systemImage: "wrench.and.screwdriver") { tools = true }.buttonStyle(CVButton(look: .quiet))
        } content: {
            VStack(alignment: .leading, spacing: 14) {
                Segmented(options: ReviewBoardView.Tab.allCases.map { ($0, $0.label) }, selection: $tab, id: "security-view")
                ReviewBoardView(hub: hub, tab: tab) { row, w in
                    // the session's desk opens this finding (or the chat at it) when it opens
                    hub.review.focus[row.sessionId] = (row.id, w)
                    open(row.sessionId)
                }
            }
        }
        .sheet(isPresented: $tools) { LocalToolsSheet() }
    }
}
