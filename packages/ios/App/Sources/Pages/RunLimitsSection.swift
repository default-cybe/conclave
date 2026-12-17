import ConclaveKit
import SwiftUI

/// A run's limits in the run view (web workflows/RunLimits.tsx, #419): the strip of calls waiting on a
/// route, and the run's own controls, live at once: other families when busy, priority, agents at once.
/// Unset follows the hub. Controls show to the owner while the run is live.
struct RunLimitsSection: View {
    let hub: HubModel
    let run: WorkflowRun
    let changed: (WorkflowRun) -> Void
    @State private var text: String?
    /// models.overflow.mode is not "off"; nil until the hub config is read.
    @State private var hubOverflow: Bool?
    @State private var err: String?

    var body: some View {
        let lines = WorkflowLimits.waitStrip(run.waits)
        if !lines.isEmpty {
            Text(lines.joined(separator: ". ") + ".").font(.sans(13)).foregroundStyle(Tone.warn).fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("run-waits")
        }
        if hub.me?.isMember == false, WorkflowWords.isLive(run.status) { controls }
    }

    private var controls: some View {
        let c = run.controls ?? RunControls()
        let typed = text ?? c.concurrency.map(String.init) ?? ""
        let value = WorkflowLimits.limitValue(WorkflowLimits.rows[0], typed)
        let dirty: Bool = {
            switch value { case .value(let n): return n != c.concurrency; case .clear: return c.concurrency != nil; case .invalid: return true }
        }()
        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Text("Other families when busy").font(.sans(13)).foregroundStyle(Tone.fg3)
                Toggle("Other families when busy", isOn: Binding(get: { c.overflow ?? hubOverflow ?? true }, set: { v in set(WorkflowLimits.overflowPatch(v, hub: hubOverflow)) }))
                    .labelsHidden().tint(Tone.signal)
            }
            HStack(spacing: 8) {
                Text("Priority").font(.sans(13)).foregroundStyle(Tone.fg3)
                Picker("Priority", selection: Binding(get: { c.priority ?? "normal" }, set: { set(WorkflowLimits.priorityPatch($0)) })) {
                    Text("Low").tag("low"); Text("Normal").tag("normal"); Text("High").tag("high")
                }
                .pickerStyle(.segmented).fixedSize()
            }
            HStack(spacing: 8) {
                Text("At once").font(.sans(13)).foregroundStyle(Tone.fg3)
                TextField("No cap", text: Binding(get: { typed }, set: { text = $0 }))
                    .font(.mono(13)).keyboardType(.numberPad).frame(width: 72)
                    .padding(.horizontal, 8).frame(height: 30)
                    .panel(Tone.sunk, radius: Radius.r2, border: value == .invalid ? Tone.fault : Tone.rule2)
                    .accessibilityLabel("Agents at once in this run")
                if dirty {
                    Button("Save") {
                        if case .value(let n) = value { set(["concurrency": .number(Double(n))]) } else if value == .clear { set(["concurrency": .null]) }
                    }
                    .buttonStyle(CVButton(look: .solid, height: 30)).disabled(value == .invalid)
                }
            }
            if let err { Text(err).font(.sans(12.5)).foregroundStyle(Tone.fault) }
        }
        .accessibilityIdentifier("run-limits")
        // the hub's setting is where the run starts from (models.overflow.mode)
        .task { if let cfg = try? await hub.client.hubConfig() { hubOverflow = ConfigPath.value(cfg, "models.overflow.mode")?.string != "off" } }
    }

    private func set(_ patch: JSONObject) {
        Task {
            do {
                changed(try await hub.client.setWorkflowControls(run.id, patch))
                text = nil
                err = nil
            } catch {
                err = "Could not save. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
            }
        }
    }
}
