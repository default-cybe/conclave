import ConclaveKit
import SwiftUI

/// A run's race winner and the branches it kept (web Race.tsx and Worktrees.tsx): who won and why,
/// Keep winner or Open pull request, and per branch Diff, Merge, Cherry-pick and Discard. Each change
/// to the repository asks first.
struct RunBranchesSection: View {
    let hub: HubModel
    let detail: WorkflowRunDetail
    /// Read the run again after a change.
    let reload: () async -> Void
    @State private var diff: (title: String, lines: [DiffLine])?
    @State private var asking: Ask?
    @State private var busy: String?
    @State private var note: (text: String, fault: Bool)?
    @State private var repoBranch: String?

    /// A confirm waiting for the owner: a branch action (merge, cherry-pick, discard), or how to keep the winner (apply, pr).
    private struct Ask {
        let title: String
        let body: String
        let button: String
        let action: String
        var call: WorkflowCall?
        var arm: RaceResult.Arm?
    }

    var body: some View {
        let race = RunBranches.race(detail.result)
        let kept = RunBranches.kept(detail.calls)
        VStack(alignment: .leading, spacing: 20) {
            if let race { winner(race) }
            if !kept.isEmpty { branches(kept) }
            if let note { Text(note.text).font(.sans(13)).foregroundStyle(note.fault ? Tone.fault : Tone.ok) }
        }
        .sheet(isPresented: Binding(get: { diff != nil }, set: { if !$0 { diff = nil } })) {
            if let diff {
                NavigationStack {
                    ScrollView {
                        if diff.lines.isEmpty {
                            Text("The branch has no changes against where it started.").font(.sans(13)).foregroundStyle(Tone.fg3).padding(20)
                        } else {
                            DiffView(lines: diff.lines).padding(16)
                        }
                    }
                    .background(Tone.bg.ignoresSafeArea())
                    .navigationTitle(diff.title).navigationBarTitleDisplayMode(.inline)
                    .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Done") { self.diff = nil } } }
                }
            }
        }
        .confirmationDialog(asking?.title ?? "", isPresented: Binding(get: { asking != nil }, set: { if !$0 { asking = nil } }), titleVisibility: .visible, presenting: asking) { a in
            Button(a.button, role: a.action == "discard" ? .destructive : nil) { Task { await act(a) } }
            Button("Cancel", role: .cancel) {}
        } message: { a in Text(a.body) }
        .task(id: detail.run.sessionId) {
            if let sid = detail.run.sessionId { repoBranch = (try? await hub.client.repoSession(sid))?.branch }
        }
    }

    // MARK: Race

    @ViewBuilder private func winner(_ race: RaceResult) -> some View {
        let win = race.arms.first { $0.seq != nil && $0.seq == race.winner }
        let winCall = detail.calls.first { $0.seq == race.winner }
        let others = race.arms.filter { $0 != win }
        let open = others.filter { a in detail.calls.first { $0.seq == a.seq }?.worktree?.state == "kept" }.count
        VStack(alignment: .leading, spacing: 8) {
            heading("Winner")
            VStack(alignment: .leading, spacing: 10) {
                if let win {
                    Text(win.arm).font(.sans(15, .semibold)).foregroundStyle(Tone.fg)
                    Text(RunBranches.winnerLine(win, branch: winCall?.worktree?.branch, model: { ModelRefs.displayName($0) }))
                        .font(.sans(12.5)).foregroundStyle(Tone.fg3)
                    ForEach(Array(race.reasons.enumerated()), id: \.offset) { _, r in
                        Text(r).font(.sans(13.5)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
                    }
                    winnerButtons(win, winCall, open: open)
                } else {
                    Text("No racer passed the check, so there is nothing to keep. Each change is still on its branch below.")
                        .font(.sans(13.5)).foregroundStyle(Tone.fg2)
                }
                ForEach(Array(others.enumerated()), id: \.offset) { _, a in
                    HStack(alignment: .firstTextBaseline) {
                        Text(a.arm).font(.sans(13.5)).foregroundStyle(Tone.fg2).lineLimit(1)
                        Spacer(minLength: 8)
                        Text(RunBranches.armLine(a)).font(.sans(12.5)).foregroundStyle(Tone.fg3)
                    }
                    .padding(.top, 8)
                    .overlay(alignment: .top) { Rectangle().fill(Tone.rule).frame(height: 1) }
                }
            }
            .padding(14).frame(maxWidth: .infinity, alignment: .leading)
            .panel(Tone.raise, radius: Radius.r3, border: Tone.rule)
            .accessibilityElement(children: .contain) // else the id below replaces the buttons' own ids
            .accessibilityIdentifier("race-winner")
        }
    }

    @ViewBuilder private func winnerButtons(_ win: RaceResult.Arm, _ call: WorkflowCall?, open: Int) -> some View {
        let state = call?.worktree?.state
        HStack(spacing: 8) {
            if state == "kept", let call {
                Button("Diff") { Task { await showDiff(call) } }.buttonStyle(CVButton(look: .quiet))
                if repoBranch != nil {
                    Button("Open pull request") { askKeep("pr", win, open) }.buttonStyle(CVButton(look: .outline)).disabled(busy != nil)
                }
                Button("Keep winner") { askKeep("apply", win, open) }.buttonStyle(CVButton(look: .solid)).disabled(busy != nil)
                    .accessibilityIdentifier("keep-winner")
            } else if state == "merged", open > 0, repoBranch != nil {
                // applied, but the pull request did not open: try again; the merge is not redone
                Button("Open pull request") { Task { await keep("pr", win) } }.buttonStyle(CVButton(look: .outline)).disabled(busy != nil)
            } else {
                Text(state == "merged" ? "applied" : RunBranches.stateWord(state)).font(.sans(12.5, .medium)).foregroundStyle(Tone.fg3)
            }
        }
        .padding(.top, 2)
    }

    private func askKeep(_ how: String, _ win: RaceResult.Arm, _ open: Int) {
        let folder = (detail.run.cwd as NSString).lastPathComponent
        let c = RunBranches.keepConfirm(how, arm: win.arm, folder: folder, repoBranch: repoBranch, others: open)
        asking = Ask(title: c.title, body: c.body, button: how == "pr" ? "Open pull request" : "Keep winner", action: how, arm: win)
    }

    private func act(_ a: Ask) async {
        if let arm = a.arm { await keep(a.action, arm) } else if let c = a.call { await branch(c, a.action, button: a.button) }
    }

    private func keep(_ how: String, _ win: RaceResult.Arm) async {
        busy = how
        defer { busy = nil }
        do {
            let r = try await hub.client.keepRaceWinner(detail.run.id, how: how)
            note = r.ok ? (RunBranches.keptLine(r, arm: win.arm), false) : ("The winner was not kept. " + String(r.output.prefix(300)), true)
            await reload()
        } catch {
            note = ((error as? ConclaveAPIError)?.message ?? error.localizedDescription, true)
        }
    }

    // MARK: Branches

    private func branches(_ kept: [WorkflowCall]) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            heading("Branches", trailing: "\(kept.count)")
            VStack(spacing: 0) {
                ForEach(Array(kept.enumerated()), id: \.element.seq) { i, c in
                    if i > 0 { Rectangle().fill(Tone.rule).frame(height: 1).padding(.leading, 14) }
                    branchRow(c)
                }
            }
            .panel(Tone.raise, radius: Radius.r3, border: Tone.rule)
            .accessibilityIdentifier("run-branches")
        }
    }

    private func branchRow(_ c: WorkflowCall) -> some View {
        let wt = c.worktree!
        return ViewThatFits(in: .horizontal) {
            HStack(spacing: 10) { branchText(c, wt); Spacer(minLength: 8); branchActions(c, wt) }
            VStack(alignment: .leading, spacing: 8) { branchText(c, wt); branchActions(c, wt) }
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
    }

    private func branchText(_ c: WorkflowCall, _ wt: CallWorktree) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(wt.branch).font(.mono(13)).foregroundStyle(Tone.fg).lineLimit(1)
            Text(RunBranches.branchLine(c)).font(.sans(12)).foregroundStyle(Tone.fg3).lineLimit(1)
        }
    }

    @ViewBuilder private func branchActions(_ c: WorkflowCall, _ wt: CallWorktree) -> some View {
        if wt.state == "kept" {
            HStack(spacing: 4) {
                Button("Diff") { Task { await showDiff(c) } }.buttonStyle(CVButton(look: .quiet))
                ForEach(["merge", "cherry-pick"], id: \.self) { a in
                    Button(a == "merge" ? "Merge" : "Cherry-pick") { askBranch(c, a) }.buttonStyle(CVButton(look: .quiet))
                }
                Button("Discard") { askBranch(c, "discard") }.buttonStyle(CVButton(look: .quietFault))
            }
            .disabled(busy != nil)
        } else {
            Text(RunBranches.stateWord(wt.state)).font(.sans(12.5, .medium)).foregroundStyle(Tone.fg3)
        }
    }

    private func askBranch(_ c: WorkflowCall, _ action: String) {
        let branch = c.worktree?.branch ?? ""
        let w = RunBranches.confirm(action, branch: branch)
        asking = Ask(title: w.title, body: w.body, button: w.button, action: action, call: c)
    }

    private func branch(_ c: WorkflowCall, _ action: String, button: String) async {
        let branch = c.worktree?.branch ?? ""
        busy = action
        defer { busy = nil }
        do {
            let r = try await hub.client.workflowWorktree(detail.run.id, seq: c.seq, action: action)
            if r.ok {
                note = (action == "discard" ? "Deleted \(branch)." : "Applied \(branch).", false)
            } else {
                note = ("\(button) did not apply. " + String(r.output.prefix(300)), true)
            }
            await reload()
        } catch {
            note = ((error as? ConclaveAPIError)?.message ?? error.localizedDescription, true)
        }
    }

    private func showDiff(_ c: WorkflowCall) async {
        busy = "diff"
        defer { busy = nil }
        do {
            let r = try await hub.client.workflowWorktree(detail.run.id, seq: c.seq, action: "diff")
            let text = r.output.trimmingCharacters(in: .whitespacesAndNewlines)
            diff = (c.worktree?.branch ?? "Diff", text.isEmpty ? [] : Diffs.parse(r.output))
        } catch {
            note = ((error as? ConclaveAPIError)?.message ?? error.localizedDescription, true)
        }
    }

    private func heading(_ title: String, trailing: String? = nil) -> some View {
        HStack {
            Text(title).font(.sans(12.5, .semibold)).foregroundStyle(Tone.fg3).accessibilityAddTraits(.isHeader)
            Spacer()
            if let trailing { Text(trailing).font(.sans(12)).monospacedDigit().foregroundStyle(Tone.fg4) }
        }
        .padding(.horizontal, 2)
    }
}
