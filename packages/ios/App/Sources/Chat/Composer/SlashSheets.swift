import ConclaveKit
import SwiftUI

/// The sheets a "/" command opens (web features/chat/sheets SessionSheets): /help, /mcp, /hooks,
/// /permissions, /agents, /skills, /memory, /resume. /context, /cost and /status open the context
/// panel, /model the model menu and /design its sheet (ComposerView.runApp).
struct SlashSheetView: View {
    let sheet: SlashSheet
    let hub: HubModel
    let chat: ChatModel
    let session: Session
    let open: (String) -> Void
    /// A row of /help or /skills picked: it runs as if picked in the menu.
    let pick: (SlashItem) -> Void
    @State private var line: String?
    @State private var mcp: [NamedItem]?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            content
                .navigationTitle(sheet.title)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
        .presentationDetents([.medium, .large])
        .accessibilityIdentifier("slash-sheet-\(sheet.rawValue)")
    }

    @ViewBuilder private var content: some View {
        switch sheet {
        case .help: itemList(chat.items.filter { $0.section == .commands }, empty: "No commands.")
        case .skills: itemList(chat.items.filter { $0.section == .skills }, empty: "This agent has no skills.")
        case .permissions:
            List(PermissionMode.allCases, id: \.self) { m in
                row(m.rawValue, on: session.permissionMode == m) {
                    Task { await hub.update(session.id, SessionPatch(permissionMode: m)); dismiss() }
                }
            }
        case .agents:
            List(hub.agents.filter { $0.subagent != true }, id: \.name) { a in
                row(a.name, a.description, on: session.agent == a.name) {
                    Task {
                        if let e = await hub.place(session.id, SessionPlacePatch(agent: a.name)) { chat.sendError = e }
                        dismiss()
                    }
                }
            }
        case .resume:
            let earlier = hub.sessions.filter { $0.id != session.id && $0.parentId == nil && $0.isChat == session.isChat }.prefix(30)
            List(Array(earlier), id: \.id) { s in
                row(s.title.isEmpty ? "Untitled" : s.title, s.cwd, on: false) { dismiss(); open(s.id) }
            }
        case .mcp:
            List {
                if let mcp {
                    if mcp.isEmpty { Text("No MCP servers. Add them in Extensions.").foregroundStyle(Tone.fg3) }
                    ForEach(mcp) { s in
                        LabeledContent(s.name, value: s.status ?? "")
                    }
                } else { LoadingLine() }
            }
            .task { mcp = (try? await hub.client.mcpServers()) ?? [] }
        case .hooks:
            ScrollView { ExtensionsHooksTab(hub: hub, line: $line, cwd: session.isChat ? nil : session.cwd).padding(14) }
        case .memory:
            MemoryView(hub: hub) { id in dismiss(); open(id) }
        case .context, .cost, .status, .model, .design:
            // opened elsewhere (ComposerView.runApp); kept for a complete switch
            ContextPanelSheet(hub: hub, session: session)
        }
    }

    private func itemList(_ items: [SlashItem], empty: String) -> some View {
        List {
            if items.isEmpty { Text(empty).foregroundStyle(Tone.fg3) }
            ForEach(items) { it in
                row("/" + it.name + (it.arg.map { " " + $0 } ?? ""), it.description, on: false) { pick(it) }
            }
        }
    }

    private func row(_ title: String, _ sub: String = "", on: Bool, _ act: @escaping () -> Void) -> some View {
        Button(action: act) {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(.sans(14)).foregroundStyle(Tone.fg)
                    if !sub.isEmpty { Text(sub).font(.sans(12)).foregroundStyle(Tone.fg3).lineLimit(2) }
                }
                Spacer()
                if on { Image(systemName: "checkmark").foregroundStyle(Tone.fg) }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}
