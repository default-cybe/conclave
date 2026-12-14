import ConclaveKit
import SwiftUI

/// All conversations (web features/chat/SessionList.tsx): a filter (Return searches every message),
/// List options (Group by Recent, Project, Device, Agent or Task; Pinned only; Archived; Import past
/// chats), the "Archived sessions, by project. Reset" line and "N archived sessions match". Rows:
/// title and time, a meta line and the state word; a long press has the session menu.
struct ConversationsView: View {
    let hub: HubModel
    let open: (String) -> Void
    /// Return in the filter: the Search page with these words.
    let search: (String) -> Void
    @AppStorage("listGroup") private var byWire = Conversations.By.recent.rawValue
    @AppStorage("listSort") private var sortWire = SortBy.activity.rawValue
    @AppStorage("listPinnedOnly") private var pinnedOnly = false
    @AppStorage("listArchived") private var archived = false
    @State private var query = ""
    /// The archive, read when Archived is on or a filter counts its matches.
    @State private var archive: [Session]?
    @State private var tasks: [String: String] = [:]
    @State private var importing = false
    @State private var sheets = SessionSheets()
    @Environment(\.horizontalSizeClass) private var sizeClass

    private var by: Conversations.By { Conversations.By.from(byWire) }
    private var sort: SortBy { SortBy.from(sortWire) }

    var body: some View {
        let m = Metrics(sizeClass)
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
        // what the hub list holds, and the archive once read; the hub's copy wins (an unarchive)
        let held = Set(hub.sessions.map(\.id))
        let all = hub.sessions + (archive ?? []).filter { !held.contains($0.id) }
        let groups = Conversations.groups(all, by: by, sort: sort, archived: archived, pinnedOnly: pinnedOnly, query: q,
                                          projects: hub.projects, devices: hub.devices, tasks: tasks)
        let archivedHits = q.isEmpty || archived ? 0 : (archive ?? []).filter { Conversations.shown($0, archived: true, pinnedOnly: false, query: q) && Conversations.matches($0, q) }.count
        Page(title: "All conversations") {
            optionsMenu
        } content: {
            field(m)
            if by != .recent || sort != .activity || pinnedOnly || archived { note }
            if groups.isEmpty {
                EmptyLine(text: q.isEmpty ? (archived ? "Nothing is archived." : "No conversations yet.") : "No \(archivedHits > 0 ? "open " : "")title matches \"\(q)\". Press Return to search inside messages.")
            }
            ForEach(groups) { g in
                CardSection(title: g.counted ? "\(g.title)  \(g.items.count)" : g.title) {
                    ForEach(g.items) { s in row(s, g, m) }
                }
            }
            if !archived && (q.isEmpty || archivedHits > 0) {
                Button(q.isEmpty ? "Show archived" : "\(archivedHits) archived \(archivedHits == 1 ? "session matches" : "sessions match")") { archived = true }
                    .font(.sans(13)).foregroundStyle(Tone.signal)
                    .accessibilityIdentifier("show-archived")
            }
        }
        .sessionActionSheets(hub: hub, sheets: sheets)
        .sheet(isPresented: $importing) { MemoryImportView(hub: hub) { importing = false } }
        .task(id: archived || !q.isEmpty) {
            guard archived || !q.isEmpty, archive == nil else { return }
            archive = (try? await hub.client.topLevelSessions(archived: true)) ?? []
        }
        // an archive or unarchive from a row menu: read the archive again
        .task(id: hub.sessions.count) { if archive != nil { archive = (try? await hub.client.topLevelSessions(archived: true)) ?? archive } }
        .task(id: by) {
            guard by == .task, tasks.isEmpty, let list = try? await hub.client.tasks() else { return }
            tasks = Dictionary(list.map { ($0.id, $0.title) }, uniquingKeysWith: { a, _ in a })
        }
    }

    private var optionsMenu: some View {
        Menu {
            Picker("Group by", selection: $byWire) {
                ForEach(Conversations.By.allCases, id: \.self) { Text($0.label).tag($0.rawValue) }
            }
            .pickerStyle(.menu)
            Picker("Sort by", selection: $sortWire) {
                ForEach(SortBy.allCases, id: \.self) { Text($0.label).tag($0.rawValue) }
            }
            .pickerStyle(.menu)
            Section {
                Toggle("Pinned only", isOn: $pinnedOnly)
                Toggle("Archived", isOn: $archived)
            }
            Button("Import past chats", systemImage: "square.and.arrow.down") { importing = true }
        } label: {
            Image(systemName: "ellipsis").font(.system(size: 15, weight: .medium)).foregroundStyle(Tone.fg2)
                .frame(width: 36, height: 36).contentShape(Rectangle())
        }
        .accessibilityLabel("List options")
        .accessibilityIdentifier("list-options")
    }

    private var note: some View {
        let order = sort != .activity ? ", \(sort.label.lowercased())" : ""
        let words = (archived ? "Archived sessions" : "All sessions") + (by != .recent ? ", by \(by.words)" : "") + order + (pinnedOnly ? ", pinned only" : "") + "."
        return HStack(spacing: 6) {
            Text(words).font(.sans(13)).foregroundStyle(Tone.fg3)
            Button("Reset") { byWire = Conversations.By.recent.rawValue; sortWire = SortBy.activity.rawValue; pinnedOnly = false; archived = false }
                .font(.sans(13)).foregroundStyle(Tone.signal)
        }
    }

    private func field(_ m: Metrics) -> some View {
        HStack(spacing: 10) {
            Image(systemName: "line.3.horizontal.decrease").font(.system(size: 14)).foregroundStyle(Tone.fg3)
            TextField("Filter, or Return to search messages", text: $query)
                .font(.sans(m.compact ? 16 : 14)).foregroundStyle(Tone.fg)
                .submitLabel(.search)
                .autocorrectionDisabled()
                .textInputAutocapitalization(.never)
                .onSubmit { let q = query.trimmingCharacters(in: .whitespaces); if !q.isEmpty { search(q) } }
                .accessibilityIdentifier("conversations-filter")
        }
        .padding(.horizontal, 12)
        .frame(height: m.compact ? 46 : 38)
        .panel(Tone.raise, radius: m.compact ? Radius.tile : Radius.r3, border: Tone.rule2)
    }

    /// Title and time; the meta line (device when by project, agent or Routine, model; a jury's verdict;
    /// an imported chat's source and date) and the state word.
    private func row(_ s: Session, _ g: Conversations.Group, _ m: Metrics) -> some View {
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        let unread = Panel.unread(s)
        let state = Self.state(s)
        return Button { open(s.id) } label: {
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    Text(Panel.title(s)).font(.sans(m.compact ? 15 : 14, unread ? .semibold : .regular)).foregroundStyle(Tone.fg).lineLimit(1)
                    Spacer(minLength: 8)
                    Text(Ago.short(s.updatedAt, now: now)).font(.sans(12)).monospacedDigit().foregroundStyle(Tone.fg3)
                }
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    Text(meta(s, g, now: now)).font(.sans(12.5)).foregroundStyle(Tone.fg3).lineLimit(1)
                    Spacer(minLength: 8)
                    if let state { Text(state.0).font(.sans(12.5)).monospacedDigit().foregroundStyle(state.1) }
                }
            }
            .padding(.horizontal, 14).padding(.vertical, 9)
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(QuietPress(radius: 0))
        .accessibilityValue(unread ? "unread" : "")
        .accessibilityIdentifier("conv-\(s.id)")
        .contextMenu {
            Button("Open", systemImage: "arrow.up.right") { open(s.id) }
            SessionMenu(hub: hub, session: s, sheets: sheets) { id in if let id { open(id) } }
        }
    }

    private func meta(_ s: Session, _ g: Conversations.Group, now: Int64) -> String {
        if g.key == Imported.key { return Imported.label(s, now: now) }
        let model = ModelRefs.displayName(s.model)
        if s.mode == .jury {
            let n = s.modeConfig?["jury"]?["jurors"]?.array?.count ?? 0
            return (["Jury of \(n)"] + [Conversations.verdict(s).map { "verdict \($0)" }].compactMap { $0 }).joined(separator: ", ")
        }
        if s.mode == .debate { return ["Debate", Conversations.verdict(s).map { "verdict \($0)" }].compactMap { $0 }.joined(separator: ", ") }
        let device = by == .project ? hub.devices.first { $0.id == s.device }?.name ?? (s.device == "local" ? "Hub" : s.device) : nil
        let who = s.routineId != nil ? "Routine" : device != nil && s.tags.contains("imported") ? "imported" : s.isChat ? nil : s.agent
        return [device, who, model].compactMap { $0?.isEmpty == false ? $0 : nil }.joined(separator: ", ")
    }

    private static func state(_ s: Session) -> (String, Color)? {
        switch Panel.dot(s) {
        case .approve: ("approve", Tone.warn)
        case .answer: ("answer", Tone.warn)
        case .failed: ("failed", Tone.fault)
        case .running: ("running", Tone.signal)
        case .resumes(let at): (resumesWord(at), Tone.fg3)
        case .waiting, .none: nil
        }
    }
}
