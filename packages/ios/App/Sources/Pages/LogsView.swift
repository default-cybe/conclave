import ConclaveKit
import SwiftUI

/// Settings > Logs (web settings/logs.tsx), the owner only; the account menu's Report a problem opens
/// it. How big the files are, the errors of today and this week, debug lines for a while, and
/// Download logs: one zip handed to the share sheet. Keep for and Keep at most are in Settings > Hub.
struct LogsView: View {
    let hub: HubModel
    @State private var status: LogsStatus?
    @State private var error: String?
    @State private var days = 7
    @State private var busy: String?
    @State private var file: URL?
    @State private var line: String?
    @State private var failed = false

    var body: some View {
        Page(title: "Logs", sub: "The hub's log files, to hand to a developer") {
            if let line { Text(line).font(.sans(13)).foregroundStyle(failed ? Tone.fault : Tone.fg2).fixedSize(horizontal: false, vertical: true) }
            if let s = status {
                sections(s)
            } else if let error {
                ErrorBox(message: "Could not read the logs. \(error)") { Task { await load() } }
            } else {
                LoadingLine()
            }
        }
        .task { await load() }
        // the zip lives only while the page is open
        .onDisappear { drop() }
    }

    /// Removes the last zip and its folder.
    private func drop() {
        if let file { try? FileManager.default.removeItem(at: file.deletingLastPathComponent()) }
        file = nil
    }

    @ViewBuilder private func sections(_ s: LogsStatus) -> some View {
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        let debugOn = (s.debugUntil ?? 0) > now
        CardSection(title: "Files", note: "The hub writes what it does to a file a day: turns, tool calls, devices, errors. Never chat text, keys or passwords.") {
            CardRow("Size", LogsWords.files(s))
            CardRow(label: "Folder", detail: "On the hub.") {
                Text(s.dir).font(.mono(12.5)).foregroundStyle(Tone.fg2).textSelection(.enabled).lineLimit(2)
            }
            if let p = s.problem {
                CardRow(label: "Problem", detail: p) { Text("Not writing").font(.sans(13, .medium)).foregroundStyle(Tone.fault) }
            }
        }
        CardSection(title: "Errors") {
            CardRow(label: "Today") {
                (Text(LogsWords.plural(s.errorsToday, "error")).foregroundStyle(s.errorsToday > 0 ? Tone.fault : Tone.fg)
                    + Text(", \(LogsWords.plural(s.warningsToday, "warning"))").foregroundStyle(Tone.fg3))
                    .font(.sans(14))
            }
            CardRow(label: "This week") {
                Text(LogsWords.plural(s.errorsWeek, "error")).font(.sans(14)).foregroundStyle(s.errorsWeek > 0 ? Tone.fault : Tone.fg)
            }
        }
        CardSection(title: "Debug") {
            CardRow(label: "Debug lines", detail: LogsWords.debugHelp(s, now: now)) {
                Toggle("", isOn: Binding(get: { debugOn }, set: { on in Task { await setDebug(on) } }))
                    .labelsHidden().tint(Tone.signal).disabled(busy == "debug")
                    .accessibilityLabel("Debug lines")
            }
        }
        CardSection(title: "Download") {
            CardRow(label: "Days", detail: "The log files of these days, a summary, your settings without keys, and each online device's recent log, in one zip.", below: true) {
                Segmented(options: [(1, "1 day"), (7, "7 days"), (28, "28 days")], selection: $days, id: "logs-days")
            }
            CardRow(label: "Download logs", detail: "Give the file to a developer to see what went wrong.") {
                HStack(spacing: 10) {
                    if let file {
                        ShareLink(item: file) { Label("Save or send", systemImage: "square.and.arrow.up") }.font(.sans(13.5, .medium))
                    }
                    Button(busy == "download" ? "Preparing" : "Download logs") { Task { await download() } }
                        .buttonStyle(CVButton(look: .solid, height: 32)).disabled(busy != nil)
                        .accessibilityIdentifier("logs-download")
                }
            }
        }
    }

    private func load() async {
        do {
            status = try await hub.client.logs()
            error = nil
        } catch {
            if error is CancellationError { return }
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }

    private func setDebug(_ on: Bool) async {
        busy = "debug"
        defer { busy = nil }
        do {
            status = try await hub.client.setLogsDebug(on ? LogsWords.debugHours : 0)
        } catch {
            show("Could not change it. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription), fault: true)
        }
    }

    private func download() async {
        busy = "download"
        defer { busy = nil }
        do {
            let r = try await hub.client.exportLogs(days: days)
            drop()
            // a folder of its own in tmp, so the name the hub gives cannot reach another file
            let dir = FileManager.default.temporaryDirectory.appending(path: "logs-\(UUID().uuidString)", directoryHint: .isDirectory)
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            let url = dir.appending(path: r.name)
            try r.data.write(to: url, options: [.atomic, .completeFileProtection])
            file = url
            show("Logs saved. Save them to Files or send them.", fault: false)
            await load()
        } catch {
            show("Could not download the logs. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription), fault: true)
        }
    }

    private func show(_ s: String, fault: Bool) {
        line = s
        failed = fault
    }
}
