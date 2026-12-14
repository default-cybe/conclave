import ConclaveKit
import SwiftUI

/// Settings > Updates (web settings/updates.tsx), the owner only: the running version against the newest
/// release with Check now, what is new, Update now with its progress (Update anyway or when idle when
/// work runs), how this hub is installed, and Install updates automatically, when idle or at night.
struct UpdatesView: View {
    let hub: HubModel
    @State private var s: HubUpdateStatus?
    @State private var busy: String?
    @State private var blocked: String?
    @State private var error: String?

    var body: some View {
        Page(title: "Updates", sub: "The hub's version and how it updates") {
            if let error { ErrorBox(message: error) { Task { await load() } } }
            if let s { content(s) } else if error == nil { LoadingLine(text: "Reading the hub's version") }
        }
        .task {
            await load()
            // opening the page looks at the newest release, as the web's About does
            if let next = try? await hub.client.checkUpdate() { s = next }
        }
        // the job's progress, every 2 s while it runs
        .task(id: UpdateWords.running(s?.job)) {
            while UpdateWords.running(s?.job), !Task.isCancelled {
                try? await Task.sleep(for: .seconds(2))
                if let next = try? await hub.client.updateStatus() { s = next }
            }
        }
    }

    @ViewBuilder private func content(_ s: HubUpdateStatus) -> some View {
        CardSection(title: "Conclave") {
            CardRow("Running", s.current, mono: true)
            CardRow(label: "Newest release", detail: lookedLine(s)) {
                // stacked: side by side, "Check now" was cut to "Check…" on iPhone
                VStack(alignment: .trailing, spacing: 2) {
                    Text(UpdateWords.latest(s)).font(.sans(13.5)).foregroundStyle(Tone.fg).multilineTextAlignment(.trailing)
                    Button(busy == "check" ? "Checking" : "Check now") { Task { await call("check") { try await hub.client.checkUpdate() } } }
                        .buttonStyle(CVButton(look: .quiet, height: 30)).fixedSize().disabled(busy != nil || s.checking)
                }
            }
            if let l = s.latest, s.available, !l.notes.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    Text("What is new in \(l.version)").font(.sans(14)).foregroundStyle(Tone.fg)
                    Text(l.notes).font(.sans(13)).foregroundStyle(Tone.fg2).lineLimit(12).fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
                }
                .padding(.horizontal, 14).padding(.vertical, 10)
            }
            if let j = s.job {
                CardRow(UpdateWords.running(j) ? "Updating" : "Last update", UpdateWords.job(j))
            }
            if let l = s.latest, s.available, UpdateWords.cannot(s) == nil, !UpdateWords.running(s.job) {
                CardRow(label: "Update to \(l.version)", detail: "The hub restarts on its own; the app reconnects.") {
                    Button(busy == "apply" ? "Starting" : "Update now") { Task { await apply(l.version) } }
                        .buttonStyle(CVButton(look: .solid, height: 32)).disabled(busy != nil)
                }
            }
            if let blocked, let l = s.latest {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Work is running").font(.sans(14)).foregroundStyle(Tone.fg)
                    Text("\(blocked) The restart would stop it.").font(.sans(12.5)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
                    HStack(spacing: 8) {
                        Button("Update when idle") { Task { await call("apply") { try await hub.client.applyUpdate(l.version, whenIdle: true) }; self.blocked = nil } }
                            .buttonStyle(CVButton(look: .solid, height: 32)).disabled(busy != nil)
                        Button("Update anyway") { Task { await call("apply") { try await hub.client.applyUpdate(l.version, force: true) }; self.blocked = nil } }
                            .buttonStyle(CVButton(look: .quietFault, height: 32)).disabled(busy != nil)
                    }
                }
                .padding(.horizontal, 14).padding(.vertical, 10)
            }
            if let why = UpdateWords.cannot(s) {
                VStack(alignment: .leading, spacing: 6) {
                    Text("How to update").font(.sans(14)).foregroundStyle(Tone.fg)
                    Text(why).font(.sans(12.5)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
                    if let cmd = s.install.command {
                        Text(cmd).font(.mono(12.5)).foregroundStyle(Tone.fg).textSelection(.enabled).padding(10)
                            .frame(maxWidth: .infinity, alignment: .leading).panel(Tone.sunk, radius: Radius.r2, border: Tone.rule2)
                    }
                }
                .padding(.horizontal, 14).padding(.vertical, 10)
            }
            CardRow(label: "Installed as", detail: s.install.dir) { Text(UpdateWords.install(s.install)).font(.sans(13.5)).foregroundStyle(Tone.fg) }
        }
        if s.install.canUpdate {
            CardSection(title: "Automatic updates") {
                Toggle(isOn: Binding(get: { s.auto.on }, set: { v in Task { await call("auto") { try await hub.client.setAutoUpdate(["auto": .bool(v)]) } } })) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Install updates automatically").font(.sans(14)).foregroundStyle(Tone.fg)
                        Text("Updates install by themselves when nothing is running. Device daemons update too, each when nothing runs on it.").font(.sans(12)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
                    }
                }
                .disabled(busy != nil).padding(.horizontal, 14).padding(.vertical, 10)
                if s.auto.on {
                    CardRow(label: "When", detail: s.auto.window == "idle" ? "As soon as nothing has run for a while." : "At night, \(s.auto.hours) on the hub's clock, when nothing runs.") {
                        Segmented(options: [("idle", "When idle"), ("night", "At night")], selection: Binding(get: { s.auto.window }, set: { v in Task { await call("window") { try await hub.client.setAutoUpdate(["window": .string(v)]) } } }))
                    }
                }
            }
        }
    }

    /// "Looked 1h ago. The hub looks once a day."
    private func lookedLine(_ s: HubUpdateStatus) -> String {
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        let looked: String = s.checkedAt.map { "Looked " + AppWords.ago($0, now: now) + ". " } ?? ""
        let often: String = s.auto.on && s.auto.window == "idle" ? "every hour" : "once a day"
        return looked + "The hub looks " + often + "."
    }

    private func load() async {
        do {
            s = try await hub.client.updateStatus()
            error = nil
        } catch {
            if error is CancellationError || (error as? URLError)?.code == .cancelled { return }
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }

    private func call(_ what: String, _ op: () async throws -> HubUpdateStatus) async {
        busy = what
        defer { busy = nil }
        do { s = try await op() } catch { self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription }
    }

    /// Update now; a 409 says what work runs, and offers Update when idle or anyway.
    private func apply(_ version: String) async {
        busy = "apply"
        defer { busy = nil }
        do {
            s = try await hub.client.applyUpdate(version)
            blocked = nil
        } catch let e as ConclaveAPIError where e.status == 409 {
            blocked = e.message
        } catch {
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }
}
