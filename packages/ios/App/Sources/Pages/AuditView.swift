import ConclaveKit
import CoreTransferable
import SwiftUI
import UniformTypeIdentifiers

/// Settings > Audit log (web settings/app.tsx AuditSection): the last 500 things people and sessions
/// did, filtered by device and session, newest first, with Download CSV of what is shown.
struct AuditView: View {
    let hub: HubModel
    @State private var rows: [AuditEntry]?
    @State private var error: String?
    @State private var device: String?
    @State private var session: String?

    var body: some View {
        let all = rows ?? []
        let shown = AuditLog.filter(all, device: device, session: session)
        Page(title: "Audit log", sub: "Approvals, sign-ins, pairings and changes, newest first") {
            ShareLink(item: CSVFile(text: AuditLog.csv(shown, session: title, device: deviceName), name: fileName),
                      preview: SharePreview(fileName)) { Text("Download CSV") }
                .buttonStyle(CVButton(look: .outline, height: 32))
                .disabled(shown.isEmpty)
                .accessibilityIdentifier("audit-csv")
        } content: {
            if let error { ErrorBox(message: error) { Task { await load() } } }
            if rows != nil {
                HStack(spacing: 8) {
                    filter("Device", device, AuditLog.ids(all, \.device), name: deviceName) { device = $0 }
                    filter("Session", session, AuditLog.ids(all, \.sessionId), name: title) { session = $0 }
                    Spacer(minLength: 0)
                }
                CardSection(title: shown.isEmpty ? "Entries" : "Entries, \(shown.count)", note: shown.isEmpty ? (all.isEmpty ? "Nothing yet." : "Nothing matches these filters.") : nil) {
                    ForEach(shown) { row($0) }
                }
            } else if error == nil {
                LoadingLine(text: "Reading the audit log")
            }
        }
        .refreshable { await load() }
        .task { await load() }
    }

    private var fileName: String { "conclave-audit-\(Date().formatted(.iso8601.year().month().day())).csv" }

    private func deviceName(_ id: String?) -> String { id.map { d in hub.devices.first { $0.id == d }?.name ?? d } ?? "" }
    private func title(_ id: String?) -> String { id.map { s in hub.session(s)?.title ?? s } ?? "" }

    private func row(_ r: AuditEntry) -> some View {
        let when = Date(timeIntervalSince1970: r.ts / 1000).formatted(.dateTime.day().month(.abbreviated).hour().minute())
        let place: String = [deviceName(r.device), title(r.sessionId)].filter { !$0.isEmpty }.joined(separator: " · ")
        return VStack(alignment: .leading, spacing: 3) {
            HStack(spacing: 8) {
                Text(r.action).font(.mono(12.5, .medium)).foregroundStyle(Tone.fg)
                Text(AuditLog.actor(r.actor)).font(.sans(13)).foregroundStyle(Tone.fg2).lineLimit(1)
                Spacer(minLength: 4)
                Text(when).font(.sans(12)).foregroundStyle(Tone.fg3).monospacedDigit()
            }
            if !r.detail.isEmpty { Text(r.detail).font(.sans(13)).foregroundStyle(Tone.fg2).lineLimit(3) }
            if !place.isEmpty { Text(place).font(.sans(12)).foregroundStyle(Tone.fg3).lineLimit(1) }
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func filter(_ label: String, _ picked: String?, _ ids: [String], name: @escaping (String?) -> String, pick: @escaping (String?) -> Void) -> some View {
        Menu {
            Button("Every \(label.lowercased())") { pick(nil) }
            ForEach(ids, id: \.self) { id in
                Button { pick(id) } label: { if id == picked { Label(name(id), systemImage: "checkmark") } else { Text(name(id)) } }
            }
        } label: {
            HStack(spacing: 6) {
                Text(picked.map { name($0) } ?? "Every \(label.lowercased())").font(.sans(13, .medium)).foregroundStyle(picked == nil ? Tone.fg2 : Tone.fg).lineLimit(1)
                Image(systemName: "chevron.up.chevron.down").font(.system(size: 10, weight: .semibold)).foregroundStyle(Tone.fg3)
            }
            .padding(.horizontal, 10).frame(height: 30)
            .panel(.clear, radius: Radius.r2, border: Tone.rule2)
        }
        .accessibilityLabel(label)
        .accessibilityIdentifier("audit-\(label.lowercased())")
    }

    private func load() async {
        do { rows = try await hub.client.audit(limit: 500); error = nil } catch {
            if error is CancellationError { return }
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }
}

/// A CSV the share sheet saves as a file with its name.
struct CSVFile: Transferable {
    let text: String
    let name: String

    static var transferRepresentation: some TransferRepresentation {
        DataRepresentation(exportedContentType: .commaSeparatedText) { Data($0.text.utf8) }
            .suggestedFileName { $0.name }
    }
}
