import ConclaveKit
import SwiftUI

/// First run on a hub that is not set up (web features/onboarding): Welcome, Hub, Connect a model,
/// Make it yours, then Chat. Only the owner sees it; Skip setup or the last step mark it done on the hub.
struct SetupGate: ViewModifier {
    let hub: HubModel?
    @State private var shown = false
    @State private var asked = false

    func body(content: Content) -> some View {
        content
            .fullScreenCover(isPresented: $shown) {
                if let hub { SetupView(hub: hub) { shown = false } }
            }
            .task(id: hub?.me?.role) { await check() }
    }

    /// Once per launch, once the account is known: a member has nothing of the hub's to set.
    private func check() async {
        guard let hub, let me = hub.me, !asked else { return }
        asked = true
        #if DEBUG
        // CI screenshots: `-setup` opens the steps over the mock hub, which is set up
        if ProcessInfo.processInfo.arguments.contains("-setup") { shown = true; return }
        #endif
        guard !me.isMember else { return }
        let config = try? await hub.client.hubConfig()
        shown = Setup.shows(owner: true, config: config)
    }
}

struct SetupView: View {
    let hub: HubModel
    let done: () -> Void
    @Environment(AppModel.self) private var model
    @Environment(\.horizontalSizeClass) private var sizeClass
    @State private var step = 0
    @State private var busy = false
    @State private var error: String?
    @State private var name: String?
    @State private var config: JSONValue?
    @State private var picks: [String: Bool] = [:]
    @State private var sheet: SidePage?

    var body: some View {
        VStack(spacing: 0) {
            if step > 0 { strip }
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    switch step {
                    case 0: welcome
                    case 1: hubStep
                    case 2: modelStep
                    default: yoursStep
                    }
                    if let error { Text(error).font(.sans(13)).foregroundStyle(Tone.fault) }
                }
                .frame(maxWidth: 620, alignment: .leading)
                .padding(.horizontal, sizeClass == .compact ? 20 : 32).padding(.vertical, 28)
                .frame(maxWidth: .infinity)
            }
            if step > 0 { footer }
        }
        .background(Tone.bg.ignoresSafeArea())
        .task {
            config = try? await hub.client.hubConfig()
            // resume where this or another client left off (setup.progress.step)
            if step == 0 { step = Setup.resumeStep(config) }
            await hub.loadModels()
            if let me = hub.me { picks = Dictionary(uniqueKeysWithValues: AppearanceWords.modes.map { ($0.key, me.modeOn($0.key)) }) }
        }
        .sheet(item: $sheet) { page in
            NavigationStack { pageView(page) }
        }
    }

    // MARK: steps

    private var welcome: some View {
        VStack(alignment: .leading, spacing: 18) {
            KnotMark(size: 40).padding(.top, 24)
            Text("Welcome").font(.sans(34, .semibold)).tracking(-0.8).foregroundStyle(Tone.fg)
            Text("Set up \(hubName) in a few short steps. Settings changes any of it later.")
                .font(.sans(16)).foregroundStyle(Tone.fg2)
            VStack(alignment: .leading, spacing: 0) {
                ForEach(Array(Setup.steps.enumerated()), id: \.offset) { i, s in
                    HStack(alignment: .firstTextBaseline, spacing: 12) {
                        Text("\(i + 1)").font(.mono(13)).foregroundStyle(Tone.fg3).frame(width: 18)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(s.name).font(.sans(15, .medium)).foregroundStyle(Tone.fg)
                            Text(s.line).font(.sans(13)).foregroundStyle(Tone.fg3)
                        }
                    }
                    .padding(.vertical, 10)
                }
            }
            VStack(spacing: 8) {
                Button("Start setup") { step = 1 }
                    .buttonStyle(CVButton(look: .solid, height: 48, radius: 12, size: 16, full: true))
                    .accessibilityIdentifier("setup-start")
                Button("Skip setup") { Task { await finish(Setup.skipPatch) } }
                    .buttonStyle(CVButton(look: .quiet, height: 44, radius: 12, size: 15, full: true))
            }
            .frame(maxWidth: 420)
            .padding(.top, 8)
        }
    }

    private var hubStep: some View {
        let online = hub.devices.filter(\.online).map(\.name)
        return VStack(alignment: .leading, spacing: 20) {
            heading(1)
            (Text("Connected").foregroundColor(Tone.ok) + Text(" to \(hubName), version \(hub.info?.version ?? "…")."))
                .font(.sans(17)).foregroundStyle(Tone.fg)
            CardSection(title: "Hub") {
                CardRow("Address", model.pairing?.addresses.first ?? "", mono: true)
                CardRow("Machines", online.isEmpty ? "None online" : online.joined(separator: ", ") + " online")
            }
            CardSection(title: "Owner", note: "Shown on Home and to people on this hub.") {
                CardRow(label: "Your name") {
                    TextField("Kai", text: Binding(get: { name ?? hub.me?.personName ?? "" }, set: { name = $0 }))
                        .font(.sans(14)).multilineTextAlignment(.trailing).textContentType(.name).frame(maxWidth: 200)
                        .accessibilityIdentifier("setup-name")
                }
            }
            CardSection(title: "Remote access", note: "Devices on the same network can connect now. To connect from other networks, choose a method. Quick tunnel needs no setup.") {
                link("Remote access", "Quick tunnel, Tailscale or your own address", .remote)
            }
        }
    }

    private var modelStep: some View {
        let ready = hub.models.filter { $0.configured && $0.provider != "cliproxy" }.count
        let plans = hub.models.contains { $0.configured && $0.provider == "cliproxy" } ? 1 : 0
        return VStack(alignment: .leading, spacing: 20) {
            heading(2)
            Text(Setup.modelLine(accounts: plans, providers: ready)).font(.sans(15, .medium))
                .foregroundStyle(ready + plans > 0 ? Tone.ok : Tone.fg2)
            CardSection(title: "Connect") {
                link("Subscriptions", "Sign in to a Claude, ChatGPT or Gemini plan", .subscriptions)
                link("Providers", "Paste an API key for Anthropic, OpenAI, Z.ai and others", .providers)
            }
        }
        // a sign-in or key added in the sheet shows here when it closes
        .onChange(of: sheet) { _, s in if s == nil { Task { await hub.loadModels(force: true) } } }
    }

    private var yoursStep: some View {
        let memOn = ConfigPath.value(config, "memory.enabled")?.bool ?? true
        let learn = ConfigPath.value(config, "memory.autoExtract")?.bool ?? true
        return VStack(alignment: .leading, spacing: 20) {
            heading(3)
            CardSection(title: "Memory") {
                CardRow(label: "Remember me", detail: "Conclave keeps notes about you and your work, and each conversation gets the ones that matter.") {
                    Toggle("Memory", isOn: Binding(get: { memOn }, set: { v in Task { await setConfig("memory.enabled", v) } }))
                        .labelsHidden().tint(Tone.signal)
                }
                CardRow(label: "Learn from sessions", detail: "When a session ends, save the facts and procedures it found.") {
                    Toggle("Learn from sessions", isOn: Binding(get: { memOn && learn }, set: { v in Task { await setConfig("memory.autoExtract", v) } }))
                        .labelsHidden().tint(Tone.signal).disabled(!memOn)
                }
            }
            CardSection(title: "Modes", note: "Chat, Assistant and Code are always on.") {
                ForEach(AppearanceWords.modes, id: \.key) { m in
                    CardRow(label: m.label, detail: m.line) {
                        Toggle(m.label, isOn: Binding(get: { picks[m.key] ?? false }, set: { picks[m.key] = $0 }))
                            .labelsHidden().tint(Tone.signal)
                            .accessibilityIdentifier("setup-mode-\(m.key)")
                    }
                }
            }
        }
    }

    // MARK: parts

    /// The four steps across the top, the current one in ink.
    private var strip: some View {
        HStack(spacing: 14) {
            ForEach(1..<Setup.steps.count, id: \.self) { i in
                HStack(spacing: 6) {
                    Text("\(i)").font(.mono(12)).foregroundStyle(i == step ? Tone.fg : Tone.fg3)
                    if sizeClass != .compact || i == step {
                        Text(Setup.steps[i].name).font(.sans(13, i == step ? .semibold : .regular)).foregroundStyle(i == step ? Tone.fg : Tone.fg3)
                    }
                }
            }
            Spacer()
            Button("Skip setup") { Task { await finish(Setup.skipPatch) } }
                .font(.sans(13)).foregroundStyle(Tone.fg3)
        }
        .padding(.horizontal, 20).frame(height: 48)
        .overlay(alignment: .bottom) { Rectangle().fill(Tone.rule).frame(height: 1) }
    }

    private var footer: some View {
        let last = step == Setup.steps.count - 1
        return HStack(spacing: 10) {
            Button("Back") { step -= 1 }.buttonStyle(CVButton(look: .quiet, height: 44, radius: 12, size: 15))
            Spacer()
            if Setup.steps[step].skippable {
                Button("Skip for now") { Task { await advance(skipped: true) } }.buttonStyle(CVButton(look: .quiet, height: 44, radius: 12, size: 15))
            }
            Button(last ? "Open Chat" : "Continue") { Task { await next() } }
                .buttonStyle(CVButton(look: .solid, height: 44, radius: 12, size: 15))
                .disabled(busy)
                .accessibilityIdentifier("setup-continue")
        }
        .padding(.horizontal, 20).padding(.vertical, 10)
        .overlay(alignment: .top) { Rectangle().fill(Tone.rule).frame(height: 1) }
    }

    private func heading(_ i: Int) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(Setup.steps[i].name).font(.sans(28, .semibold)).tracking(-0.5).foregroundStyle(Tone.fg)
            Text(Setup.steps[i].lede).font(.sans(15)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
        }
    }

    private func link(_ label: String, _ detail: String, _ to: SidePage) -> some View {
        Button { sheet = to } label: {
            CardRow(label: label, detail: detail) { Image(systemName: "chevron.right").font(.system(size: 12, weight: .semibold)).foregroundStyle(Tone.fg3) }
                .contentShape(Rectangle())
        }
        .buttonStyle(QuietPress(radius: 0))
        .accessibilityIdentifier("setup-\(to.rawValue)")
    }

    @ViewBuilder
    private func pageView(_ page: SidePage) -> some View {
        switch page {
        case .remote: RemoteView(hub: hub) { sheet = nil }
        case .subscriptions: SubscriptionsView(hub: hub) { sheet = nil }
        default: ProvidersView(hub: hub) { sheet = nil }
        }
    }

    private var hubName: String { hub.info?.name.isEmpty == false ? hub.info!.name : model.pairing?.hubName ?? "your hub" }

    // MARK: saving

    private func next() async {
        error = nil
        switch step {
        case 1:
            // the owner's display name; the hub greets by it (web HubStep saveName)
            if let n = name?.trimmingCharacters(in: .whitespaces), !n.isEmpty, n != hub.me?.personName {
                busy = true
                defer { busy = false }
                do { try await hub.client.updateMe(["displayName": .string(String(n.prefix(60)))]); await hub.loadAccount() } catch {
                    self.error = "Could not save it. " + words(error)
                    return
                }
            }
            await advance(skipped: false)
        case Setup.steps.count - 1:
            busy = true
            defer { busy = false }
            let modes = JSONValue.object(picks.mapValues { .bool($0) })
            do { try await hub.client.updateMe(["modes": modes]) } catch {
                self.error = "Could not save the modes. " + words(error)
                return
            }
            await hub.loadAccount()
            await finish(Setup.finishPatch())
        default:
            await advance(skipped: false)
        }
    }

    /// Next step, saving on the hub which step was finished or skipped and where to resume (web recordStep).
    /// A failed save never blocks the flow.
    private func advance(skipped: Bool) async {
        let from = Setup.steps[step].id
        let to = min(step + 1, Setup.steps.count - 1)
        step = to
        let patch = Setup.progressPatch(config, step: from, skipped: skipped, resumeAt: Setup.steps[to].id)
        if (try? await hub.client.patchConfig(patch)) != nil { config = try? await hub.client.hubConfig() }
    }

    private func setConfig(_ path: String, _ on: Bool) async {
        do {
            try await hub.client.patchConfig(ConfigPath.patch(path, .bool(on)))
            config = try? await hub.client.hubConfig()
        } catch {
            self.error = "Could not save. " + words(error)
        }
    }

    /// Skip setup, or the last step: the hub stops asking on every device.
    private func finish(_ patch: JSONValue) async {
        do {
            try await hub.client.patchConfig(patch)
            done()
        } catch {
            self.error = "Could not save that setup is done. " + words(error)
        }
    }

    private func words(_ e: Error) -> String { (e as? ConclaveAPIError)?.message ?? e.localizedDescription }
}

extension SidePage: Identifiable { var id: String { rawValue } }
