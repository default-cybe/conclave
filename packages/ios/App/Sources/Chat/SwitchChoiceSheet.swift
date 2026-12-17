import ConclaveKit
import SwiftUI

/// The step a model switch takes in a big chat (web SwitchChoice, Android SwitchSheet): what the switch
/// costs once and when it pays back, Full history (the default) or Short handover, and Ask once, one
/// answer from that model without switching. Short handover is remembered on this device once picked;
/// Full history forgets it.
struct SwitchChoiceSheet: View {
    let hub: HubModel
    let step: HubModel.SwitchStep
    @AppStorage("switchBrief") private var rememberBrief = false
    @State private var brief = false
    @State private var busy = false
    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        let phone = Metrics(sizeClass).compact
        let name = ModelRefs.displayName(step.model)
        if let e = step.estimate { priced(e, phone: phone, name: name) } else { unknown(phone: phone, name: name) }
    }

    /// The price check failed: nothing switches on its own. Stay, Full history at an unknown cost, or Retry.
    private func unknown(phone: Bool, name: String) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Switch to \(name)").font(.sans(phone ? 17 : 15, .semibold)).foregroundStyle(Tone.fg)
            Text(SwitchWords.unknownLine).font(.sans(phone ? 14 : 13)).foregroundStyle(Tone.fg3)
                .fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 8) {
                Button("Stay") { hub.switchStep = nil }
                    .buttonStyle(CVButton(look: .solid, height: phone ? 44 : 30))
                Button(busy ? "Switching" : "Full history") {
                    busy = true
                    Task { await hub.switchModel(step.sessionId, step.model, brief: false) }
                }
                .buttonStyle(CVButton(look: .quiet, height: phone ? 44 : 30))
                Spacer(minLength: 0)
                Button("Retry") {
                    busy = true
                    hub.switchStep = nil
                    Task { await hub.pickModel(step.sessionId, step.model) }
                }
                .buttonStyle(CVButton(look: .quiet, height: phone ? 44 : 30))
            }
            .disabled(busy)
            .padding(.top, 2)
            Spacer(minLength: 0)
        }
        .padding(phone ? 20 : 16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Tone.bg)
        .accessibilityIdentifier("switch-choice")
    }

    private func priced(_ e: SwitchEstimate, phone: Bool, name: String) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 10) {
                Text("Switch to \(name)").font(.sans(phone ? 17 : 15, .semibold)).foregroundStyle(Tone.fg)
                Text(SwitchWords.sizeLine(e, name: name)).font(.sans(phone ? 14 : 13)).foregroundStyle(Tone.fg3)
                    .fixedSize(horizontal: false, vertical: true)
                VStack(spacing: 0) {
                    how("Full history", SwitchWords.priceLine(e.full) + ".", on: !brief, phone) { brief = false }
                    if let b = e.brief {
                        Rectangle().fill(Tone.rule).frame(height: 1)
                        how("Short handover", SwitchWords.priceLine(b) + ". " + SwitchWords.briefDetail, on: brief, phone) { brief = true }
                    }
                }
                .panel(Tone.raise, radius: Radius.r2, border: Tone.rule)
                if let s = SwitchWords.suggestion(e, briefPicked: brief) {
                    Text(s).font(.sans(phone ? 13 : 12)).foregroundStyle(Tone.fg3)
                }
                buttons(e, phone, name: name)
                Text(SwitchWords.askLine(e, name: name)).font(.sans(phone ? 13 : 12)).foregroundStyle(Tone.fg3)
            }
            .padding(phone ? 20 : 16)
        }
        .background(Tone.bg)
        .onAppear { brief = e.brief != nil && rememberBrief }
        .accessibilityIdentifier("switch-choice")
    }

    private func buttons(_ e: SwitchEstimate, _ phone: Bool, name: String) -> some View {
        HStack(spacing: 8) {
            Button(busy ? "Switching" : "Switch") {
                let useBrief = brief && e.brief != nil
                if e.brief != nil { rememberBrief = brief }
                busy = true
                Task { await hub.switchModel(step.sessionId, step.model, brief: useBrief) }
            }
            .buttonStyle(CVButton(look: .solid, height: phone ? 44 : 30))
            Button("Ask once") {
                busy = true
                Task { await hub.askOnce(step.sessionId, step.model) }
            }
            .buttonStyle(CVButton(look: .quiet, height: phone ? 44 : 30))
            Spacer(minLength: 0)
            Button("Cancel") { hub.switchStep = nil }
                .buttonStyle(CVButton(look: .quiet, height: phone ? 44 : 30))
        }
        .disabled(busy)
        .padding(.top, 2)
    }

    /// One way to switch: its name, its price line under it, a check on the chosen one.
    private func how(_ label: String, _ detail: String, on: Bool, _ phone: Bool, pick: @escaping () -> Void) -> some View {
        Button(action: pick) {
            HStack(alignment: .top, spacing: 10) {
                VStack(alignment: .leading, spacing: 3) {
                    Text(label).font(.sans(phone ? 15 : 13.5, .medium)).foregroundStyle(on ? Tone.fg : Tone.fg2)
                    Text(detail).font(.sans(phone ? 13 : 12)).foregroundStyle(Tone.fg3)
                        .multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 0)
                if on { Image(systemName: "checkmark").font(.system(size: 12, weight: .semibold)).foregroundStyle(Tone.fg) }
            }
            .padding(.horizontal, 12).padding(.vertical, 10)
            .frame(minHeight: phone ? 56 : 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(QuietPress(radius: 0))
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}
