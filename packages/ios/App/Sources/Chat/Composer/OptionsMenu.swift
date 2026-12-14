import ConclaveKit
import SwiftUI

/// The composer's Options chip, as the web's OptionsChip: how a turn runs. Its panel holds the working
/// style (Agent, Chat, Plan, then Jury, Debate, Loop and Ultra under "More styles"), Code's Agent,
/// Memory (permissions are their own chip on the row), then this conversation's switches (Same model for all work, Security) and Cyber
/// access where the model takes a program. The chip says "Options" at the defaults, else what changed
/// ("No memory, Security +1"). A popover on iPad, a sheet on a phone.
struct OptionsMenu: View {
    let hub: HubModel
    let session: Session
    @State private var open = false
    @Environment(\.horizontalSizeClass) private var sizeClass

    private var model: ModelInfo? { hub.models.lazy.flatMap(\.models).first { $0.fullRef == session.model } }
    private var securityOn: Bool { hub.me?.modeOn("security") != false || session.chat?.security == true }

    var body: some View {
        let phone = Metrics(sizeClass).compact
        let changes = SessionModes.changes(session, security: securityOn, cyber: !CyberAccess.choices(model).isEmpty)
        Button { open = true } label: {
            Group {
                // a phone's row stays one line: at the defaults the chip is an icon, a change is in words
                if phone && changes.isEmpty {
                    Image(systemName: "slider.horizontal.3").font(.system(size: 15))
                } else {
                    Text(SessionModes.words(changes)).lineLimit(1)
                }
            }
            .font(.sans(phone ? 14 : 13))
            .foregroundStyle(changes.contains("Bypass") ? Tone.fault : changes.isEmpty ? Tone.fg2 : Tone.fg)
            .padding(.horizontal, 8)
            .frame(height: phone ? 44 : 30)
            .contentShape(Rectangle())
        }
        .buttonStyle(QuietPress(radius: Radius.r1))
        .accessibilityLabel("Options")
        .accessibilityValue(changes.isEmpty ? "all at their defaults" : changes.joined(separator: ", "))
        .accessibilityIdentifier("options-chip")
        .popover(isPresented: $open, arrowEdge: .bottom) {
            OptionsPanel(hub: hub, session: session, model: model, securityOn: securityOn)
                .frame(idealWidth: 340, idealHeight: 560)
                .presentationCompactAdaptation(.sheet)
                .presentationDetents([.medium, .large])
        }
        // CI screenshots: `-openOptions` opens the panel once the composer is laid out
        .task {
            guard ProcessInfo.processInfo.arguments.contains("-openOptions") else { return }
            try? await Task.sleep(for: .seconds(2))
            open = true
        }
    }
}

private struct OptionsPanel: View {
    let hub: HubModel
    let session: Session
    let model: ModelInfo?
    let securityOn: Bool
    /// nil: open while a "more" style or Ultra is on; a tap sets it until the panel closes.
    @State private var fold: Bool?
    @Environment(\.horizontalSizeClass) private var sizeClass

    private var m: Metrics { Metrics(sizeClass) }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                styleSection
                if StartMode.of(session) == .code { rule; agentSection }
                if session.incognito != true { rule; memorySection }
                rule
                turnSection
                cyberSection
            }
            .padding(.vertical, 12)
            .padding(.horizontal, 4)
        }
        .background(Tone.raise)
    }

    private var rule: some View { Rectangle().fill(Tone.rule).frame(height: 1).padding(.vertical, 6) }

    private func heading(_ t: String) -> some View {
        Text(t).font(.sans(12, .medium)).foregroundStyle(Tone.fg3)
            .padding(.horizontal, 12).padding(.top, 4).padding(.bottom, 4)
            .accessibilityAddTraits(.isHeader)
    }

    /// A row with its line and a check when it is the one in use.
    private func row(_ label: String, _ line: String, on: Bool, tint: Color = Tone.fg, id: String, _ act: @escaping () -> Void) -> some View {
        Button(action: act) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(label).font(.sans(m.compact ? 15 : 13.5)).foregroundStyle(tint)
                    Text(line).font(.sans(m.compact ? 13 : 11.5)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 0)
                if on { Image(systemName: "checkmark").font(.system(size: 11, weight: .semibold)).foregroundStyle(Tone.fg) }
            }
            .multilineTextAlignment(.leading)
            .padding(.horizontal, 12).padding(.vertical, 6)
            .frame(minHeight: m.compact ? 44 : 32)
            .contentShape(Rectangle())
        }
        .buttonStyle(QuietPress(radius: Radius.r1, selected: on, selectedFill: Tone.hover))
        .accessibilityAddTraits(on ? .isSelected : [])
        .accessibilityIdentifier(id)
    }

    private func patch(_ p: SessionPatch) { Task { await hub.update(session.id, p) } }

    @ViewBuilder private var styleSection: some View {
        let ultraOk = SessionModes.takesUltra(session)
        let curMore = SessionModes.styles.first { $0.mode == session.mode }?.more ?? false
        let more = fold ?? (curMore || (ultraOk && session.ultra == true))
        heading("Working style")
        ForEach(SessionModes.styles.filter { !$0.more }, id: \.mode) { s in styleRow(s) }
        Button { fold = !more } label: {
            HStack {
                Text("More styles").font(.sans(m.compact ? 15 : 13.5)).foregroundStyle(Tone.fg2)
                Spacer()
                Image(systemName: "chevron.down").font(.system(size: 10, weight: .semibold)).foregroundStyle(Tone.fg3)
                    .rotationEffect(.degrees(more ? 180 : 0))
            }
            .padding(.horizontal, 12).frame(height: m.compact ? 44 : 32).contentShape(Rectangle())
        }
        .buttonStyle(QuietPress(radius: Radius.r1))
        .accessibilityValue(more ? "open" : "closed")
        .accessibilityIdentifier("options-more")
        if more {
            ForEach(SessionModes.styles.filter(\.more), id: \.mode) { s in styleRow(s) }
            if ultraOk {
                row("Ultra", SessionModes.ultraLine, on: session.ultra == true, id: "options-ultra") {
                    fold = true
                    patch(SessionPatch(ultra: session.ultra != true))
                }
            }
        }
    }

    private func styleRow(_ s: (mode: SessionMode, label: String, line: String, more: Bool)) -> some View {
        row(s.label, s.line, on: s.mode == session.mode, id: "options-style-\(s.mode.rawValue)") {
            if s.mode != session.mode { patch(SessionModes.modePatch(s.mode, session.modeConfig)) }
        }
    }

    /// Code's agent: the default coding agent, then the custom ones (web OptionsChip agent).
    @ViewBuilder private var agentSection: some View {
        let customs = AgentPicks.customAgents(hub.agents, picked: session.agent).filter { $0.name != StartMode.securityAgent }
        let rows = [(StartMode.codeAgent, "The default. Hands work to its subagents itself")] + customs.map { ($0.name, $0.description) }
        heading("Agent")
        ForEach(rows, id: \.0) { r in
            row(r.0, r.1, on: r.0 == session.agent, id: "options-agent-\(r.0)") {
                if r.0 != session.agent { Task { _ = await hub.place(session.id, SessionPlacePatch(agent: r.0)) } }
            }
        }
    }

    @ViewBuilder private var memorySection: some View {
        let cur = SessionModes.memory(session.chat)
        heading("Memory")
        ForEach(SessionModes.memories, id: \.memory) { x in
            row(x.label, x.line, on: x.memory == cur, id: "options-memory-\(x.memory.rawValue)") {
                if x.memory != cur { patch(SessionPatch(chat: SessionModes.memoryPatch(x.memory))) }
            }
        }
    }

    @ViewBuilder private var turnSection: some View {
        let refused = SessionModes.sameModelRefusal(member: hub.me?.role == "member", unavailable: model?.unavailable, on: session.chat?.sameModel == true, name: ModelRefs.displayName(session.model))
        heading("This conversation")
        // web ChatComposer's "+": a chat's own web search switch (session.chat.webSearch)
        if session.mode == .chat {
            toggleRow("Search the web", "Look things up and cite sources", on: session.chat?.webSearch != false, disabled: false, id: "options-web-search") {
                patch(SessionPatch(chat: ChatSettingsPatch(webSearch: $0)))
            }
        }
        toggleRow("Same model for all work", refused ?? SessionModes.sameModelLine, on: session.chat?.sameModel == true, disabled: refused != nil, id: "options-same-model") {
            patch(SessionPatch(chat: ChatSettingsPatch(sameModel: $0)))
        }
        if securityOn {
            toggleRow("Security", SessionModes.securityLine, on: session.chat?.security == true, disabled: false, id: "options-security") {
                patch(SessionPatch(chat: ChatSettingsPatch(security: $0)))
            }
        }
    }

    private func toggleRow(_ label: String, _ line: String, on: Bool, disabled: Bool, id: String, _ set: @escaping (Bool) -> Void) -> some View {
        HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                Text(label).font(.sans(m.compact ? 15 : 13.5)).foregroundStyle(disabled ? Tone.fg3 : Tone.fg)
                Text(line).font(.sans(m.compact ? 13 : 11.5)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
            Toggle(label, isOn: Binding(get: { on }, set: set))
                .labelsHidden().tint(Tone.signal).controlSize(m.compact ? .regular : .mini)
                .disabled(disabled)
        }
        .padding(.horizontal, 12).padding(.vertical, 6)
        .accessibilityIdentifier(id)
    }

    @ViewBuilder private var cyberSection: some View {
        let choices = CyberAccess.choices(model)
        if !choices.isEmpty {
            rule
            heading("Cyber access")
            ForEach(choices, id: \.self) { c in
                row(CyberAccess.label(c), c == nil ? "The model's usual access" : "This conversation runs under this program", on: session.chat?.cyber == c, id: "options-cyber-\(c ?? "default")") {
                    guard session.chat?.cyber != c else { return }
                    patch(SessionPatch(chat: c.map { ChatSettingsPatch(cyber: $0) } ?? ChatSettingsPatch(defaultCyber: true)))
                }
            }
        }
    }
}
