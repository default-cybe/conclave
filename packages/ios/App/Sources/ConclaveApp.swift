import ConclaveKit
import SwiftUI

@main
struct ConclaveApp: App {
    @State private var model = ConclaveApp.makeModel()
    /// Settings > Appearance: system, light or dark.
    @AppStorage("theme") private var theme = "system"
    /// Settings > Appearance > Reduce motion: System, On or Off; reduced, every animation becomes a short linear one (Motion.of's).
    @AppStorage("motion") private var motion: String?
    /// The Boolean before System/On/Off: true reads as On until a choice is made.
    @AppStorage("reduceMotion") private var legacyReduce = false
    /// Settings > Appearance > Density: compact is a step smaller everywhere.
    @AppStorage("density") private var density = "comfortable"

    var body: some Scene {
        WindowGroup { root(nil) }
        // "Open in new window": a window that starts on that chat, then keeps its own selection
        WindowGroup(for: String.self) { $id in root(id) }
        // a sidebar row dragged out on iPad: the drop carries ChatWindow.provider's chat id
        WindowGroup(id: ChatWindow.type) { DraggedWindow { root($0) } }
            .handlesExternalEvents(matching: [ChatWindow.type])
    }

    private func root(_ chat: String?) -> some View {
        RootView(chat: chat)
            .environment(model)
            .onOpenURL { model.open($0) }
            .preferredColorScheme(scheme)
            .modifier(TypeSteps(steps: AppearanceWords.densitySteps(density)))
            .transaction { t in
                // shortcut: views that read the OS's accessibilityReduceMotion still follow it under Off; SwiftUI cannot override that value
                let reduce = AppearanceWords.reduceMotion(AppearanceWords.motion(motion, legacy: legacyReduce), system: UIAccessibility.isReduceMotionEnabled)
                if reduce, t.animation != nil { t.animation = .linear(duration: Motion.dur1) }
            }
            .modifier(PrivacyCover())
            // the Next look's switch sweep; nothing is mounted unless a switch runs
            .modifier(NextSeamLayer())
    }

    private var scheme: ColorScheme? {
        #if DEBUG
        // CI screenshots: `-appearance dark|light` (XCUIDevice.appearance left every shot light)
        if let a = UserDefaults.standard.string(forKey: "appearance") { return a == "dark" ? .dark : .light }
        #endif
        return theme == "dark" ? .dark : theme == "light" ? .light : nil
    }

    @MainActor
    private static func makeModel() -> AppModel {
        DeviceNotices.shared.install()
        #if DEBUG
        // CI screenshots: a scripted hub with fixtures, no network (MockHub.swift)
        if ProcessInfo.processInfo.arguments.contains("-mockHub") { return MockHub.appModel() }
        if ProcessInfo.processInfo.arguments.contains("-mockInvite") { return MockHub.inviteModel() }
        #endif
        return AppModel(store: KeychainStore())
    }
}

/// Drag a chat out to a new window (iPadOS): an NSUserActivity aimed at the dragged-window scene.
enum ChatWindow {
    static let type = "dev.conclave.app.chat"

    static func provider(_ id: String) -> NSItemProvider {
        let a = NSUserActivity(activityType: type)
        a.targetContentIdentifier = type
        a.userInfo = ["id": id]
        a.title = "Chat"
        return NSItemProvider(object: a)
    }
}

/// The scene a dragged row opens: its chat once the activity arrives.
private struct DraggedWindow<Content: View>: View {
    @ViewBuilder let content: (String?) -> Content
    @State private var id: String?

    var body: some View {
        content(id).id(id)
            .onContinueUserActivity(ChatWindow.type) { id = $0.userInfo?["id"] as? String }
    }
}

struct RootView: View {
    /// The chat a new window opens on.
    var chat: String?
    @Environment(AppModel.self) private var model
    @Environment(\.scenePhase) private var phase
    /// This window, for AppModel.scene.
    @State private var scene = UUID()

    var body: some View {
        Group {
            if let address = model.notYourHub {
                NotYourHubView(address: address)
            } else if model.pairing == nil {
                ConnectView()
            } else {
                // a switched account starts with a fresh selection and pages, not the last hub's
                MainSplitView(chat: chat).id(model.pairing?.token)
                    // first run: an owner whose hub is not set up gets the four steps (web /welcome)
                    .modifier(SetupGate(hub: chat == nil ? model.hub : nil))
            }
        }
        .sheet(isPresented: Binding(get: { model.newSignIn != nil }, set: { if !$0 { model.newSignIn = nil } })) {
            FingerprintSheet(fingerprint: model.newSignIn ?? "", hubName: model.pairing?.hubName) { model.newSignIn = nil }
        }
        // the socket runs while the app is on screen: that is the hub's presence signal. It stops once
        // no window is in front: one iPad window going to the background leaves the others live
        .onChange(of: phase, initial: true) { _, now in
            if now == .active { model.scene(scene, foreground: true) } else if now == .background { model.scene(scene, foreground: false) }
        }
        .onDisappear { model.scene(scene, foreground: false) }
        .onChange(of: model.hub.map(ObjectIdentifier.init)) { if phase == .active { model.hub?.start() } }
    }
}
