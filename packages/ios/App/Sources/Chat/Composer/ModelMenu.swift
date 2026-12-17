import ConclaveKit
import SwiftUI

/// The composer's model chip, as the web's ModelPick: the maker's logo, the model's name and its effort
/// in 13 pt fg-2, a small chevron. It opens the picker: a popover on iPad, a sheet on a phone. A pick
/// is the chat's default from now on.
struct ModelMenu: View {
    let hub: HubModel
    let session: Session
    /// A change opens the picker (the near-limit line's Switch model).
    var openTick = 0
    @State private var open = false
    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        let groups = ModelPicks.groups(hub.models)
        let current = ModelPicks.shownRow(groups, hub.models, session.model.isEmpty ? nil : session.model)
        let row = groups.lazy.flatMap(\.rows).first { $0.ref == current }
        let phone = Metrics(sizeClass).compact
        Button { open = true } label: {
            if NextLook.shared.on { nextChip(row, phone: phone) } else {
                HStack(spacing: 6) {
                    // Same model for all work is on: the web's SameModelDot, a 6 pt signal dot
                    if session.chat?.sameModel == true { Circle().fill(Tone.signal).frame(width: 6, height: 6) }
                    if let row { MakerLogo(key: row.harness ? ModelPicks.agents : (ModelPicks.makerOf(row.model) ?? "")).frame(width: 14, height: 14) }
                    Text(Effort.words(session.model.isEmpty ? nil : session.model, session.chat?.thinking, row?.model.effort)).lineLimit(1)
                    Image(systemName: "chevron.down").font(.system(size: 9, weight: .semibold)).foregroundStyle(Tone.fg4)
                }
                .font(.sans(phone ? 14 : 13))
                .foregroundStyle(Tone.fg2)
                .padding(.horizontal, 8)
                .frame(height: phone ? 44 : 30)
                .contentShape(Rectangle())
            }
        }
        .buttonStyle(QuietPress(radius: NextLook.shared.on ? 8 : Radius.r1))
        .accessibilityLabel("Model")
        .accessibilityValue(session.chat?.sameModel == true ? "Same model for all work" : "")
        .onChange(of: openTick) { open = true }
        .popover(isPresented: $open, arrowEdge: .bottom) {
            ModelPicker(hub: hub, session: session, groups: groups, current: current) { open = false }
                .frame(idealWidth: 340, idealHeight: 520)
                .presentationCompactAdaptation(.sheet)
                .presentationDetents([.medium, .large])
        }
        .task { await hub.loadModels() }
    }

    /// The Next look's chip (web features/next/chat/ModelChip.tsx): the maker's mark, the name in ink and the
    /// effort in fg-3, no chevron, no box. A narrow row shortens the name first, never the effort.
    private func nextChip(_ row: ModelPicks.Row?, phone: Bool) -> some View {
        let name = ModelRefs.displayName(session.model.isEmpty ? nil : session.model)
        let e = row?.model.effort
        let level = e.flatMap { $0.levels.count > 1 ? Effort.shown(session.chat?.thinking, $0) : nil }
        return HStack(spacing: 6) {
            if session.chat?.sameModel == true { Circle().fill(Tone.signal).frame(width: 6, height: 6) }
            if let row { MakerLogo(key: row.harness ? ModelPicks.agents : (ModelPicks.makerOf(row.model) ?? "")).frame(width: 16, height: 16) }
            Text(name.isEmpty ? "Choose a model" : name).font(.sans(phone ? 14 : 13, .medium)).foregroundStyle(Tone.fg).lineLimit(1)
            if let level, level != .off {
                Text(Effort.label(level, e)).font(.sans(phone ? 13 : 12)).foregroundStyle(Tone.fg3).fixedSize()
            }
        }
        .padding(.horizontal, 6)
        .frame(height: phone ? 44 : 28)
        .contentShape(Rectangle())
    }
}

/// The web's ModelPicker: effort on top as a row of choices, then each maker under its logo and
/// name, its models by family (Mythos, Fable, Opus, Sonnet, Haiku; GPT, mini and nano...), the
/// chosen one with a check. Rows 32 pt (44 on a phone), 13.5 pt, family headings 12 pt fg-3.
private struct ModelPicker: View {
    let hub: HubModel
    let session: Session
    let groups: [ModelPicks.Group]
    let current: String?
    let done: () -> Void
    @Environment(\.horizontalSizeClass) private var sizeClass
    @Environment(\.accessibilityReduceMotion) private var reduce

    var body: some View {
        let m = Metrics(sizeClass)
        let effort = groups.lazy.flatMap(\.rows).first { $0.ref == current }?.model.effort
        let choices = Effort.choices(effort)
        let level = effort.flatMap { Effort.shown(session.chat?.thinking, $0) }
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                if let effort, !choices.isEmpty {
                    Text("Effort").font(.sans(12, .medium)).foregroundStyle(Tone.fg3).padding(.horizontal, 12).padding(.bottom, 6)
                    HStack(spacing: 2) {
                        ForEach(choices, id: \.self) { l in
                            let on = l == level
                            Button {
                                Task { await hub.update(session.id, SessionPatch(chat: ChatSettingsPatch(thinking: l))) }
                            } label: {
                                Text(Effort.label(l, effort)).font(.sans(12.5, on ? .medium : .regular)).lineLimit(1).minimumScaleFactor(0.8)
                                    .foregroundStyle(on ? Tone.fg : Tone.fg3)
                                    .frame(maxWidth: .infinity).frame(height: m.compact ? 36 : 28)
                                    .background(on ? Tone.raise : .clear, in: RoundedRectangle(cornerRadius: Radius.r1, style: .continuous))
                                    .overlay(RoundedRectangle(cornerRadius: Radius.r1, style: .continuous).strokeBorder(on ? Tone.rule : .clear))
                                    .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .accessibilityAddTraits(on ? .isSelected : [])
                        }
                    }
                    .padding(2)
                    .background(Tone.sunk, in: RoundedRectangle(cornerRadius: Radius.r2, style: .continuous))
                    .padding(.horizontal, 8)
                    .animation(Motion.of(Motion.ease(Motion.dur1), reduce: reduce), value: level)
                    Rectangle().fill(Tone.rule).frame(height: 1).padding(.vertical, 10)
                }
                sameModelRow(m)
                Rectangle().fill(Tone.rule).frame(height: 1).padding(.bottom, 6)
                if hub.models.isEmpty {
                    Text("Loading models").font(.sans(13)).foregroundStyle(Tone.fg3).padding(12)
                }
                ForEach(groups, id: \.key) { g in
                    HStack(spacing: 8) {
                        MakerLogo(key: g.key).frame(width: 14, height: 14).foregroundStyle(Tone.fg)
                        Text(g.name).font(.sans(13, .semibold)).foregroundStyle(Tone.fg)
                    }
                    .padding(.horizontal, 12).padding(.top, 10).padding(.bottom, 4)
                    .accessibilityAddTraits(.isHeader)
                    ForEach(ModelFamilies.split(g.rows), id: \.name) { f in
                        if !f.name.isEmpty, f.name != g.name {
                            Text(f.name).font(.sans(12)).foregroundStyle(Tone.fg3).padding(.horizontal, 12).padding(.top, 6).padding(.bottom, 2)
                        }
                        ForEach(f.rows, id: \.ref) { r in row(r, m, maker: g.name) }
                    }
                }
            }
            .padding(.vertical, 12)
            .padding(.horizontal, 4)
        }
        .background(Tone.raise)
    }

    /// "Use this model for all subagents" (chat.sameModel), the web's SameModelRow: a member on a model
    /// their account may not use gets it off, with the hub's reason in place of the subtitle.
    private func sameModelRow(_ m: Metrics) -> some View {
        let on = session.chat?.sameModel == true
        let refused = hub.models.lazy.flatMap(\.models).first { $0.fullRef == session.model }?.unavailable
        let why = SessionModes.sameModelRefusal(member: hub.me?.role == "member", unavailable: refused, on: on, name: ModelRefs.displayName(session.model))
        return HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Use this model for all subagents").font(.sans(m.compact ? 15 : 13)).foregroundStyle(why == nil ? Tone.fg : Tone.fg3)
                Text(why ?? "Same model for all work").font(.sans(m.compact ? 13 : 11.5)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
            Toggle("Use this model for all subagents", isOn: Binding(
                get: { on },
                set: { v in Task { await hub.update(session.id, SessionPatch(chat: ChatSettingsPatch(sameModel: v))) } }
            ))
            .labelsHidden().tint(Tone.signal).controlSize(m.compact ? .regular : .mini)
            .disabled(why != nil)
        }
        .padding(.horizontal, 12).padding(.vertical, 6)
        .accessibilityIdentifier("same-model")
    }

    /// `maker`: the header the row sits under; a route named the same says nothing new.
    @ViewBuilder private func row(_ r: ModelPicks.Row, _ m: Metrics, maker: String) -> some View {
        let on = r.ref == current
        Button {
            Task { await hub.pickModel(session.id, r.ref) }
            done()
        } label: {
            HStack(spacing: 8) {
                Text(r.label).font(.sans(m.compact ? 15 : 13.5)).foregroundStyle(r.model.unavailable == nil ? Tone.fg : Tone.fg4).lineLimit(1)
                if let via = r.via, via.caseInsensitiveCompare(maker) != .orderedSame { Text(via).font(.sans(12)).foregroundStyle(Tone.fg3).lineLimit(1) }
                Spacer(minLength: 0)
                if on { Image(systemName: "checkmark").font(.system(size: 11, weight: .semibold)).foregroundStyle(Tone.fg) }
            }
            .padding(.horizontal, 12)
            .frame(height: m.compact ? 44 : 32)
            .contentShape(Rectangle())
        }
        .buttonStyle(QuietPress(radius: Radius.r1, selected: on, selectedFill: Tone.hover))
        .disabled(r.model.unavailable != nil)
        .accessibilityAddTraits(on ? .isSelected : [])
        // the other ways to the same model, behind the current row (Android ModelRow): a plan's prefix, another provider, an effort variant
        if on && r.routes.count > 1 { routes(r, m) }
    }

    /// The current row's routes as chips; a tap submits that exact ref.
    private func routes(_ r: ModelPicks.Row, _ m: Metrics) -> some View {
        let picked = ModelPicks.pickedRoute(r, session.model.isEmpty ? nil : session.model)
        return ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                ForEach(r.routes, id: \.ref) { rt in
                    let sel = rt.ref == picked
                    Button {
                        Task { await hub.pickModel(session.id, rt.ref) }
                        done()
                    } label: {
                        Text(rt.first ? "Default, \(rt.label)" : "via \(rt.label)").font(.sans(m.compact ? 13 : 12)).lineLimit(1)
                            .foregroundStyle(sel ? Tone.fg : Tone.fg3)
                            .padding(.horizontal, 10).frame(height: m.compact ? 36 : 26)
                            .background(sel ? Tone.hover : .clear, in: Capsule())
                            .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(sel ? .isSelected : [])
                }
            }
            .padding(.leading, 20).padding(.trailing, 12)
        }
        .padding(.bottom, 6)
    }
}

/// A maker's mark from @lobehub/icons (MIT, the web's components/logo), in the text's color; a
/// neutral glyph when there is none.
struct MakerLogo: View {
    let key: String

    private static let assets: [String: String] = [
        "anthropic": "logo-claude", "openai": "logo-openai", "google": "logo-gemini", "gemini": "logo-gemini", "zai": "logo-zai",
        "deepseek": "logo-deepseek", "qwen": "logo-qwen", "moonshot": "logo-kimi", "mistral": "logo-mistral",
        "xai": "logo-grok", "meta": "logo-meta", "ollama": "logo-ollama", "openrouter": "logo-openrouter",
    ]

    /// Settings > Appearance > Logos: brand colors where the maker has one, or the text's color.
    @AppStorage("logos") private var logos = "brand"

    var body: some View {
        if let name = Self.assets[key] {
            let image = Image(name).renderingMode(.template).resizable().scaledToFit()
            if logos == "brand", let c = AppearanceWords.brandColors[key] { image.foregroundStyle(Color(Tone.rgb(c))) } else { image }
        } else {
            Image(systemName: key == ModelPicks.agents ? "terminal" : "cube").resizable().scaledToFit()
        }
    }
}
