import ConclaveKit
import SwiftUI
import UserNotifications

/// Settings > Notifications on this device (Android "Notify this device"): a banner for an approval,
/// a question or a failed turn, posted from the hub's live stream. A free Apple ID has no push, and
/// iOS stops the stream once the app is in the background, so these come while Conclave is open
/// (another chat, another page, Split View or Slide Over); the Inbox holds the rest.
/// shortcut: no delivery while the app is closed, until the app is signed for APNs and the hub sends push (#490).
@MainActor
final class DeviceNotices: NSObject, UNUserNotificationCenterDelegate {
    static let shared = DeviceNotices()
    static let key = "notify.device"

    /// Per window in front (MainSplitView): `open` opens the chat a tapped banner names; `resolve` answers
    /// an approval from its banner's Allow or Deny with the hub's client, and says whether the hub took it.
    struct Route {
        let open: (String) -> Void
        let resolve: (String, ApprovalResponse) async -> Bool
    }

    private var routes = SceneRoutes<Route>()

    /// Window `id` came to the front; a banner tapped before any window was ready opens now.
    func route(_ id: UUID, open: @escaping (String) -> Void, resolve: @escaping (String, ApprovalResponse) async -> Bool) {
        if let waiting = routes.add(id, Route(open: open, resolve: resolve)) { open(waiting) }
    }

    /// Window `id` went to the background or closed: its taps go to another window.
    func unroute(_ id: UUID) { routes.remove(id) }

    var enabled: Bool { UserDefaults.standard.bool(forKey: Self.key) }

    /// Allow and Deny on an approval banner (Android's notification actions). Both ask to unlock first:
    /// a tool run is not allowed from a locked screen.
    func install() {
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        center.setNotificationCategories([UNNotificationCategory(
            identifier: NoticeActions.approvalCategory,
            actions: [
                UNNotificationAction(identifier: NoticeActions.allow, title: "Allow", options: [.authenticationRequired]),
                UNNotificationAction(identifier: NoticeActions.deny, title: "Deny", options: [.authenticationRequired, .destructive]),
            ],
            intentIdentifiers: []
        )])
    }

    /// Settings' Send a test: a banner as the hub's would look; false when iOS has them off.
    func sendTest() async -> Bool {
        guard await requestPermission() else { return false }
        let c = UNMutableNotificationContent()
        c.title = NoticeActions.testTitle
        c.body = NoticeActions.testBody
        c.sound = .default
        try? await UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "test-\(UUID().uuidString)", content: c, trigger: nil))
        return true
    }

    /// False when no hub is open yet to answer it, or the hub did not take it: the chat opens instead,
    /// where the approval still waits.
    private func answer(_ id: String, _ r: ApprovalResponse) async -> Bool {
        guard let resolve = routes.current?.resolve else { return false }
        return await resolve(id, r)
    }

    /// Ask iOS once; false when the owner said no (Settings then says where to change it).
    func requestPermission() async -> Bool {
        (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge])) ?? false
    }

    /// `shown`: the chats on screen in a window in front; nothing is posted for them.
    func post(_ e: EngineEvent, shown: Set<String>, title: (String) -> String) {
        guard enabled, let (sid, body, id) = Self.words(e), !shown.contains(sid) else { return }
        let c = UNMutableNotificationContent()
        c.title = title(sid)
        c.body = body
        c.sound = .default
        c.threadIdentifier = sid
        c.userInfo = ["session": sid]
        if case .approvalRequested(let a) = e {
            c.categoryIdentifier = NoticeActions.approvalCategory
            c.userInfo["approval"] = a.id
        }
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: id, content: c, trigger: nil))
    }

    /// The session, the line and a stable id for the events worth a banner; nil for the rest.
    nonisolated static func words(_ e: EngineEvent) -> (String, String, String)? {
        switch e {
        case .approvalRequested(let a):
            return (a.sessionId, "Asks to run \(a.tool.isEmpty ? "a tool" : a.tool)" + (a.summary.isEmpty ? "." : ": \(a.summary)"), "approval-\(a.id)")
        case .questionAsked(let q):
            return (q.sessionId, q.questions.first?.question ?? "Has a question for you.", "question-\(q.id)")
        case .sessionUpdated(let s) where s.status == .error:
            return (s.id, "The turn failed. Open the chat to retry.", "error-\(s.id)-\(s.updatedAt)")
        default:
            return nil
        }
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner, .list, .sound]
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        let info = response.notification.request.content.userInfo
        if let id = info["approval"] as? String, let reply = NoticeActions.response(response.actionIdentifier),
           await answer(id, reply) {
            return
        }
        guard let sid = info["session"] as? String else { return }
        await MainActor.run { routes.open(sid)?.open(sid) }
    }
}
