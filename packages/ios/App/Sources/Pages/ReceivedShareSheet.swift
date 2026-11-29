import ConclaveKit
import SwiftUI

/// An accepted share, opened (web friends/ShareReview.tsx, ShareActions.tsx): who it is from and
/// whether its signature checked out, the conversation read only as quoted data, the code it carries,
/// and what to do with it: Continue as a fork, Hand off (a fresh session from an edited brief), Keep
/// as a reference, or Apply the code to a repository on one of your computers (plan, then approve).
struct ReceivedShareSheet: View {
    let hub: HubModel
    let share: ReceivedShare
    /// Opens a session made from the share.
    let open: (String) -> Void
    @State private var view: ShareView?
    @State private var error: String?
    @State private var busy: String?
    @State private var line: String?
    @State private var brief: String?
    @State private var applying = false
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    if let error { ErrorBox(message: error) { Task { await load() } } }
                    if let line { Text(line).font(.sans(13)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true) }
                    if let v = view { content(v) } else if error == nil { LoadingLine(text: "Reading the share") }
                }
                .padding(20).frame(maxWidth: 720).frame(maxWidth: .infinity)
            }
            .background(Tone.bg.ignoresSafeArea())
            .navigationTitle(share.title.isEmpty ? "Share" : share.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } } }
        }
        .task { await load() }
        .sheet(isPresented: Binding(get: { brief != nil }, set: { if !$0 { brief = nil } })) { handoff }
        .sheet(isPresented: $applying) { ApplyCodeSheet(hub: hub, share: share) { msg in line = msg } }
    }

    @ViewBuilder private func content(_ v: ShareView) -> some View {
        let ok: Bool = v.verified.ok
        VStack(alignment: .leading, spacing: 4) {
            Text(v.provenance).font(.sans(13)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
            Text(ok ? "Signature checked against \(share.friendName)'s key." : "Signature not checked: \(v.verified.reason ?? "unknown").")
                .font(.sans(12.5)).foregroundStyle(ok ? Tone.ok : Tone.fault)
        }
        actions(v)
        ForEach(v.sessions, id: \.id) { s in
            CardSection(title: s.parentId == nil ? s.title : "Subagent: \(s.title)") {
                ForEach(Array(s.messages.enumerated()), id: \.offset) { _, m in message(m) }
            }
        }
        if let c = v.code {
            CardSection(title: c.kind == "diff" ? "Code, as a diff" : "Code, as a git bundle", note: c.branch.map { "Branch \($0)." }) {
                ForEach(c.files, id: \.self) { f in Text(f).font(.mono(12.5)).foregroundStyle(Tone.fg2).padding(.horizontal, 14).padding(.vertical, 6) }
                if let d = c.diff, !d.isEmpty {
                    ScrollView(.horizontal) {
                        Text(d.count > 20_000 ? String(d.prefix(20_000)) + "\n…" : d).font(.mono(11.5)).foregroundStyle(Tone.fg).textSelection(.enabled)
                    }
                    .padding(12)
                }
            }
        }
    }

    @ViewBuilder private func message(_ m: ShareView.Message) -> some View {
        let text: String = m.text
        if !text.isEmpty {
            VStack(alignment: .leading, spacing: 3) {
                Text(m.role == .user ? m.from : "Assistant, \(m.from)").font(.sans(11.5, .medium)).foregroundStyle(Tone.fg3)
                Text(text).font(.sans(14)).foregroundStyle(Tone.fg).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
            }
            .padding(.horizontal, 14).padding(.vertical, 8)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func actions(_ v: ShareView) -> some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 8) { actionButtons(v) }
            VStack(alignment: .leading, spacing: 8) { actionButtons(v) }
        }
    }

    @ViewBuilder private func actionButtons(_ v: ShareView) -> some View {
        Button(busy == "fork" ? "Starting" : "Continue as a fork") { Task { await fork() } }
            .buttonStyle(CVButton(look: .solid, height: 32)).disabled(busy != nil)
        Button(busy == "handoff" ? "Reading" : "Hand off") { Task { await startHandoff() } }
            .buttonStyle(CVButton(look: .outline, height: 32)).disabled(busy != nil)
        Button(busy == "reference" ? "Keeping" : "Keep as reference") { Task { await reference() } }
            .buttonStyle(CVButton(look: .outline, height: 32)).disabled(busy != nil)
        if v.code != nil {
            Button("Apply the code") { applying = true }.buttonStyle(CVButton(look: .outline, height: 32)).disabled(busy != nil)
        }
    }

    private var handoff: some View {
        NavigationStack {
            Form {
                Section { Text("The new session starts from this brief. Edit it first; the friend's chat is not read again.").font(.sans(13)).foregroundStyle(Tone.fg2) }
                Section("Brief") {
                    TextField("Brief", text: Binding(get: { brief ?? "" }, set: { brief = $0 }), axis: .vertical).lineLimit(8...20)
                }
            }
            .navigationTitle("Hand off").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { brief = nil } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(busy == "start" ? "Starting" : "Start") { Task { await finishHandoff() } }
                        .disabled(busy != nil || (brief ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
        }
    }

    private func load() async {
        do {
            view = try await hub.client.viewShare(share.id)
            error = nil
        } catch {
            if error is CancellationError || (error as? URLError)?.code == .cancelled { return }
            self.error = "Could not open the share. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }

    private func made(_ op: () async throws -> Session, _ what: String) async {
        busy = what
        defer { busy = nil }
        do {
            let s = try await op()
            hub.apply(.sessionCreated(s))
            dismiss()
            open(s.id)
        } catch {
            line = "Could not do that. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }

    private func fork() async { await made({ try await hub.client.forkShare(share.id) }, "fork") }
    private func reference() async { await made({ try await hub.client.referenceShare(share.id) }, "reference") }

    private func startHandoff() async {
        busy = "handoff"
        defer { busy = nil }
        do { brief = try await hub.client.handoffDraft(share.id).brief } catch {
            line = "Could not read the brief. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }

    private func finishHandoff() async {
        let text = brief ?? ""
        brief = nil
        await made({ try await hub.client.handoffShare(share.id, brief: text) }, "start")
    }
}

/// Apply a share's code: pick a computer and a folder in the repository, see the plan (branch, files,
/// files that can run code), then approve. Nothing changes before Approve.
private struct ApplyCodeSheet: View {
    let hub: HubModel
    let share: ReceivedShare
    let done: (String) -> Void
    @State private var device = "local"
    @State private var cwd = ""
    @State private var plan: ApplySharePlan?
    @State private var busy = false
    @State private var err: String?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form {
                Section("Where") {
                    Picker("Computer", selection: $device) {
                        ForEach(hub.devices) { d in Text(d.id == "local" ? "The hub" : d.name).tag(d.id) }
                    }
                    TextField("A folder in the repository", text: $cwd).font(.mono(13)).textInputAutocapitalization(.never).autocorrectionDisabled()
                }
                if let p = plan {
                    Section("Plan") {
                        LabeledContent("Branch", value: p.branch)
                        LabeledContent("Repository", value: p.root)
                        if let b = p.base { LabeledContent("From", value: b) }
                        ForEach(p.files, id: \.self) { Text($0).font(.mono(12.5)) }
                    }
                    if !p.runsCode.isEmpty {
                        Section("Read these first") {
                            Text("These files can run code once checked out or built.").font(.sans(12.5)).foregroundStyle(Tone.warn)
                            ForEach(p.runsCode, id: \.self) { Text($0).font(.mono(12.5)).foregroundStyle(Tone.warn) }
                        }
                    }
                    if !p.check.ok { Section { Text(p.check.error ?? "It does not apply cleanly.").foregroundStyle(Tone.fault) } }
                }
                if let err { Section { Text(err).foregroundStyle(Tone.fault) } }
            }
            .navigationTitle("Apply the code").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    if let p = plan, p.check.ok {
                        Button(busy ? "Applying" : "Approve") { Task { await apply(p) } }.disabled(busy)
                    } else {
                        Button(busy ? "Checking" : "Check") { Task { await check() } }.disabled(busy || cwd.trimmingCharacters(in: .whitespaces).isEmpty)
                    }
                }
            }
            .onChange(of: device) { plan = nil }
            .onChange(of: cwd) { plan = nil }
        }
    }

    private func check() async {
        busy = true
        defer { busy = false }
        do {
            plan = try await hub.client.planApplyShare(share.id, device: device, cwd: cwd.trimmingCharacters(in: .whitespaces))
            err = nil
        } catch {
            err = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }

    private func apply(_ p: ApplySharePlan) async {
        busy = true
        defer { busy = false }
        do {
            let r = try await hub.client.applyShare(share.id, planId: p.planId)
            done("Applied on branch \(r.branch) in \(r.root), commit \(String(r.commit.prefix(8))).")
            dismiss()
        } catch {
            err = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }
}
