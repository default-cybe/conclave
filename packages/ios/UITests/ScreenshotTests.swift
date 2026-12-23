import UIKit
import XCTest

/// CI screenshots, run by the Screenshots scheme. simctl cannot turn the simulator and an iPad app
/// cannot turn itself, so the UI test turns the device. One test per shot: each gets its own time
/// allowance, and a slow launch fails one shot, not the run.
/// Settings come from xcodebuild's TEST_RUNNER_ variables: SHOTS (output folder), SHOT_PREFIX,
/// SHOT_ORIENTATIONS and SHOT_APPEARANCES (comma lists), SHOT_CONNECT (1: the connect screen too),
/// SHOT_ONLY (comma list of keys; empty runs them all). A test's key is its name without "test" and
/// the Light or Dark at the end, lowercased: testMapsSettingsDark is mapssettings.
final class ScreenshotTests: XCTestCase {
    private let env = ProcessInfo.processInfo.environment

    override func setUpWithError() throws {
        continueAfterFailure = false
        executionTimeAllowance = 120
        let only = Set(list("SHOT_ONLY", "").map { $0.trimmingCharacters(in: .whitespaces).lowercased() }.filter { !$0.isEmpty })
        if !only.isEmpty, !only.contains(Self.key(name)) { throw XCTSkip("not in SHOT_ONLY") }
    }

    /// "-[ScreenshotTests testMapsSettingsDark]" is "mapssettings".
    static func key(_ testName: String) -> String {
        var n = testName.split(separator: " ").last.map(String.init) ?? testName
        n = n.trimmingCharacters(in: CharacterSet(charactersIn: "]"))
        if n.hasPrefix("test") { n.removeFirst(4) }
        for end in ["Light", "Dark"] where n.hasSuffix(end) { n.removeLast(end.count) }
        return n.lowercased()
    }

    // the mock hub's chat: sidebar, transcript, approval and question cards, composer with a file
    @MainActor func testLandscapeLight() throws { try chat("landscape", "light") }
    @MainActor func testLandscapeDark() throws { try chat("landscape", "dark") }
    @MainActor func testPortraitLight() throws { try chat("portrait", "light") }
    @MainActor func testPortraitDark() throws { try chat("portrait", "dark") }

    /// The model picker open from the composer's chip, makers with their logos (iPad landscape).
    @MainActor func testPickerLight() throws { try picker("light") }
    @MainActor func testPickerDark() throws { try picker("dark") }

    /// The chat from its first message: your bubble, the work row open to its steps, the code block
    /// and the table (iPad landscape).
    @MainActor func testTopLight() throws { try top("light") }
    @MainActor func testTopDark() throws { try top("dark") }

    @MainActor
    private func top(_ appearance: String) throws {
        let dir = try folder()
        guard prefix == "ipad", list("SHOT_APPEARANCES", "light,dark").contains(appearance) else { throw XCTSkip("not asked for") }
        try shoot(dir, "\(prefix)-top-\(appearance)", "landscape", appearance, ["-mockHub", "-openChat", "s1", "-scrollTop"]) { app in
            // the thought and the calls are one work row; open it
            let fold = app.buttons.matching(identifier: "fold").element(boundBy: 0)
            if fold.waitForExistence(timeout: 12) { sleep(1); fold.tap() }
            return app.staticTexts["The plan"]
        }
    }

    /// An Edit call open inside the work row: the path and the red and green lines (iPad landscape).
    @MainActor func testDiffLight() throws { try diff("light") }
    @MainActor func testDiffDark() throws { try diff("dark") }

    @MainActor
    private func diff(_ appearance: String) throws {
        let dir = try folder()
        guard prefix == "ipad", list("SHOT_APPEARANCES", "light,dark").contains(appearance) else { throw XCTSkip("not asked for") }
        try shoot(dir, "\(prefix)-diff-\(appearance)", "landscape", appearance, ["-mockHub", "-openChat", "s1", "-scrollTop"]) { app in
            let group = app.buttons.matching(identifier: "fold").element(boundBy: 0)
            if group.waitForExistence(timeout: 12) { sleep(1); group.tap() }
            let edit = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Edit '")).firstMatch
            if edit.waitForExistence(timeout: 5) { edit.tap(); sleep(1) }
            return app.staticTexts["The plan"]
        }
    }

    /// The answer's end: the list, the code block, the table and the quote (iPad landscape).
    @MainActor func testAnswerLight() throws { try answer("light") }
    @MainActor func testAnswerDark() throws { try answer("dark") }

    @MainActor
    private func answer(_ appearance: String) throws {
        let dir = try folder()
        guard prefix == "ipad", list("SHOT_APPEARANCES", "light,dark").contains(appearance) else { throw XCTSkip("not asked for") }
        try shoot(dir, "\(prefix)-answer-\(appearance)", "landscape", appearance, ["-mockHub", "-openChat", "s1", "-scrollTo", "m2"]) { app in
            // the answer's end (m2: code block, table, quote) just above the composer
            // the composer's chip is always there; the wait lets the scroll to the answer's end land
            let chip = app.buttons["Model"]
            if chip.waitForExistence(timeout: 12) { sleep(2) }
            return chip
        }
    }

    // phase 4 screens: iPad landscape light and dark, iPhone portrait light
    @MainActor func testViewerLight() throws { try viewer("light") }
    @MainActor func testViewerDark() throws { try viewer("dark") }
    @MainActor func testFilesLight() throws { try page("files", "light", ["-openChat", "s1", "-inspectorTab", "files"]) { $0.staticTexts["ipad-plan.pdf"] } }
    @MainActor func testFilesDark() throws { try page("files", "dark", ["-openChat", "s1", "-inspectorTab", "files"]) { $0.staticTexts["ipad-plan.pdf"] } }
    @MainActor func testTasksLight() throws { try page("tasks", "light", ["-openChat", "s1", "-inspectorTab", "tasks"]) { $0.staticTexts["4 tasks, 2 running, 1 failed"] } }
    @MainActor func testTasksDark() throws { try page("tasks", "dark", ["-openChat", "s1", "-inspectorTab", "tasks"]) { $0.staticTexts["4 tasks, 2 running, 1 failed"] } }
    // the session panel's Details (web ContextPanel): Context, Environment, Plan, Changes; then its end
    // (Connectors, Memory used); and s2's Tasks with its background shell
    @MainActor func testSessionPanelLight() throws { try page("sessionpanel", "light", ["-openChat", "s2", "-inspectorTab", "details"]) { $0.buttons["panel-change:packages/web/src/auth/redirect.ts"] } }
    @MainActor func testSessionPanelDark() throws { try page("sessionpanel", "dark", ["-openChat", "s2", "-inspectorTab", "details"]) { $0.buttons["panel-change:packages/web/src/auth/redirect.ts"] } }
    @MainActor func testSessionPanelEndLight() throws { try panelEnd("light") }
    @MainActor func testSessionPanelEndDark() throws { try panelEnd("dark") }
    @MainActor func testSessionShellsLight() throws { try page("sessionshells", "light", ["-openChat", "s2", "-inspectorTab", "tasks"]) { $0.descendants(matching: .any)["shell-row"].firstMatch } }
    @MainActor func testSessionShellsDark() throws { try page("sessionshells", "dark", ["-openChat", "s2", "-inspectorTab", "tasks"]) { $0.descendants(matching: .any)["shell-row"].firstMatch } }

    @MainActor
    private func panelEnd(_ appearance: String) throws {
        try page("sessionpanelend", appearance, ["-openChat", "s2", "-inspectorTab", "details"]) { app in
            let pane = app.scrollViews["details-pane"]
            if app.buttons["panel-change:packages/web/src/auth/redirect.ts"].waitForExistence(timeout: 15) {
                for _ in 0..<4 { pane.exists ? pane.swipeUp() : app.staticTexts["Checkpoints"].firstMatch.swipeUp() }
            }
            return app.buttons["Edit memory"]
        }
    }

    @MainActor func testInboxLight() throws { try page("inbox", "light", ["-openPage", "inbox"]) { $0.buttons["Open chat"].firstMatch } }
    @MainActor func testInboxDark() throws { try page("inbox", "dark", ["-openPage", "inbox"]) { $0.buttons["Open chat"].firstMatch } }
    /// iPad landscape: the list beside the selected item with the session's last words and tool calls;
    /// one approval checked shows Deny selected. A phone keeps one column (skipped there).
    @MainActor func testInboxWideLight() throws {
        guard prefix == "ipad" else { throw XCTSkip("one column on a phone") }
        try page("inboxwide", "light", ["-openPage", "inbox"]) { app in
            let box = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'inbox-check:'")).firstMatch
            if box.waitForExistence(timeout: 12) { sleep(1); box.tap() }
            return app.buttons["inbox-deny-selected"]
        }
    }
    /// A jury run as one block from the chat's top: the ballot, the verdict with its tally, the dissent.
    // jy2 is the run's row (it gathers at its first juror): its end, the verdict, above the box
    @MainActor func testJuryVerdictLight() throws { try page("juryverdict", "light", ["-openChat", "j1", "-scrollTo", "jy2"]) { $0.staticTexts["Verdict"] } }
    @MainActor func testJuryVerdictDark() throws { try page("juryverdict", "dark", ["-openChat", "j1", "-scrollTo", "jy2"]) { $0.staticTexts["Verdict"] } }
    /// A Security finding at the chat's top: the oracle's runs and evidence, the refuter, the assumptions.
    @MainActor func testFindingCardLight() throws { try page("findingcard", "light", ["-openChat", "j1", "-scrollTop"]) { $0.staticTexts["Refuter"] } }
    @MainActor func testFindingCardDark() throws { try page("findingcard", "dark", ["-openChat", "j1", "-scrollTop"]) { $0.staticTexts["Refuter"] } }

    // MARK: Security review desk (MockHub+Review: h2 and h3 hunt one project, f1 saves, f2 answers 409)

    /// h2 opens on its review desk, not the chat; f1's evidence picked.
    @MainActor func testReviewDeskLight() throws { try reviewDesk("light") }
    @MainActor func testReviewDeskDark() throws { try reviewDesk("dark") }
    /// iPad: the desk and the live chat side by side (the chat's box keeps its draft).
    @MainActor func testReviewSplitLight() throws { try reviewSplit("light") }
    @MainActor func testReviewSplitDark() throws { try reviewSplit("dark") }
    /// The Security desk's first tab: the projects, one offline, one never worked in, one archived.
    @MainActor func testSecurityProjectsLight() throws { try page("securityprojects", "light", ["-openPage", "security"]) { $0.buttons["project-prj1"] } }
    @MainActor func testSecurityProjectsDark() throws { try page("securityprojects", "dark", ["-openPage", "security"]) { $0.buttons["project-prj1"] } }
    /// A hub without projects keeps the findings views alone.
    @MainActor func testSecurityOldHubLight() throws { try page("securityoldhub", "light", ["-openPage", "security", "-oldHub"]) { $0.buttons["review-row-f1"] } }
    @MainActor func testProjectNewLight() throws { try projectNew("light") }
    @MainActor func testProjectNewDark() throws { try projectNew("dark") }
    @MainActor func testProjectOverviewLight() throws { try project("projectoverview", "light", nil) { $0.buttons["review-row-pf1"] } }
    @MainActor func testProjectOverviewDark() throws { try project("projectoverview", "dark", nil) { $0.buttons["review-row-pf1"] } }
    /// The largest text most people pick: nothing cut off or on top of another.
    @MainActor func testProjectBigTextLight() throws {
        try page("projectbigtext", "light", ["-openPage", "security", "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityL"]) { app in
            Self.tap(app.buttons["project-prj1"])
            return app.buttons["project-new-chat"]
        }
    }
    /// The device is offline: New chat says so and starts nothing.
    @MainActor func testProjectOfflineLight() throws {
        try project("projectoffline", "light", nil, id: "prj2") { app in
            Self.tap(app.buttons["project-new-chat"])
            return app.staticTexts["project-refusal"]
        }
    }
    @MainActor func testProjectFindingsLight() throws { try project("projectfindings", "light", "Findings") { $0.buttons["review-row-pf1"] } }
    @MainActor func testProjectFindingsDark() throws { try project("projectfindings", "dark", "Findings") { $0.buttons["review-row-pf1"] } }
    /// Closed ones, with why.
    @MainActor func testProjectClosedLight() throws {
        try project("projectclosed", "light", "Findings") { app in
            Self.tap(app.buttons["finding-status-Closed"])
            return app.buttons["review-row-pf5"]
        }
    }
    @MainActor func testProjectFindingLight() throws { try projectFinding("projectfinding", "light") { $0.buttons["finding-dismiss"] } }
    @MainActor func testProjectFindingDark() throws { try projectFinding("projectfinding", "dark") { $0.buttons["finding-dismiss"] } }
    @MainActor func testProjectFixedLight() throws {
        try projectFinding("projectfixed", "light") { app in
            Self.tap(app.buttons["finding-fixed"])
            return app.buttons["finding-reopen"]
        }
    }
    @MainActor func testProjectDismissLight() throws {
        try projectFinding("projectdismiss", "light") { app in
            Self.tap(app.buttons["finding-dismiss"])
            return app.staticTexts["Dismiss finding"]
        }
    }
    @MainActor func testProjectEndpointsLight() throws { try project("projectendpoints", "light", "Endpoints") { $0.buttons["endpoint-POST /api/uploads"] } }
    @MainActor func testProjectEndpointsDark() throws { try project("projectendpoints", "dark", "Endpoints") { $0.buttons["endpoint-POST /api/uploads"] } }
    /// One entry point's tests: vulnerable as one role, clean as another. Its evidence stays plain text.
    @MainActor func testProjectTestsLight() throws { try projectTests("light") }
    @MainActor func testProjectTestsDark() throws { try projectTests("dark") }
    @MainActor func testProjectUntestedLight() throws {
        try project("projectuntested", "light", "Endpoints") { app in
            Self.tap(app.buttons["endpoint-filter-Not tested"])
            return app.buttons["endpoint-DELETE /api/invoices/{id}"]
        }
    }
    @MainActor func testProjectWeaknessesLight() throws { try project("projectweaknesses", "light", "Weaknesses") { $0.buttons["review-row-pf1"] } }
    @MainActor func testProjectWeaknessesDark() throws { try project("projectweaknesses", "dark", "Weaknesses") { $0.buttons["review-row-pf1"] } }
    @MainActor func testProjectBugsLight() throws { try project("projectbugs", "light", "Bugs") { $0.buttons["bug-bug1"] } }
    @MainActor func testProjectBugLight() throws { try projectBug("light") }
    @MainActor func testProjectBugDark() throws { try projectBug("dark") }
    @MainActor func testProjectChatsLight() throws { try project("projectchats", "light", "Chats") { $0.buttons["project-chat-hp1"] } }
    @MainActor func testProjectChatsDark() throws { try project("projectchats", "dark", "Chats") { $0.buttons["project-chat-hp1"] } }
    @MainActor func testProjectSetupLight() throws { try project("projectsetup", "light", "Setup") { $0.buttons["login-edit-viewer"] } }
    @MainActor func testProjectSetupDark() throws { try project("projectsetup", "dark", "Setup") { $0.buttons["login-edit-viewer"] } }
    /// Edit a role login: the saved values are named, never shown.
    @MainActor func testProjectLoginLight() throws { try projectLogin("light") }
    @MainActor func testProjectLoginDark() throws { try projectLogin("dark") }
    /// The Bug dashboard: the list, a bug open, one status, and the states around the list.
    @MainActor func testBugsLight() throws { try bugs("bugs", "light") { $0.buttons["bug-d1"] } }
    @MainActor func testBugsDark() throws { try bugs("bugs", "dark") { $0.buttons["bug-d1"] } }
    @MainActor func testBugOpenLight() throws { try bugOpen("light") }
    @MainActor func testBugOpenDark() throws { try bugOpen("dark") }
    @MainActor func testBugsReportedLight() throws {
        try bugs("bugsreported", "light") { app in
            Self.tap(app.buttons["bugs-Reported"])
            return app.buttons["bug-d4"]
        }
    }
    @MainActor func testBugsBigTextLight() throws {
        try bugs("bugsbigtext", "light", ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityL"]) { app in
            Self.tap(app.buttons["bug-d1"])
            return Self.text(app, "Two tenants, one viewer role")
        }
    }
    @MainActor func testBugsEmptyLight() throws { try bugs("bugsempty", "light", ["-noBugs"]) { Self.text($0, "No bugs yet.") } }
    @MainActor func testBugsErrorLight() throws { try bugs("bugserror", "light", ["-bugsFail"]) { $0.buttons["Try again"] } }
    @MainActor func testBugsOldHubLight() throws { try bugs("bugsoldhub", "light", ["-oldHub"]) { Self.text($0, "Update the hub") } }

    /// The Security desk page: every finding across projects, one picked with its notes.
    @MainActor func testSecurityDeskLight() throws { try securityDesk("securitydesk", "light", nil) { $0.buttons["review-open-session"] } }
    @MainActor func testSecurityDeskDark() throws { try securityDesk("securitydesk", "dark", nil) { $0.buttons["review-open-session"] } }
    /// Assets by documented location; findings with none stay apart.
    @MainActor func testReviewAssetsLight() throws { try securityDesk("reviewassets", "light", "Assets") { $0.staticTexts["packages/server/src/routes/files.ts"] } }
    @MainActor func testReviewAssetsDark() throws { try securityDesk("reviewassets", "dark", "Assets") { $0.staticTexts["packages/server/src/routes/files.ts"] } }
    /// h3 against h2: a repeat, a state change, one new, one not seen (not fixed).
    @MainActor func testReviewCompareLight() throws { try securityDesk("reviewcompare", "light", "Compare") { $0.staticTexts["Not seen in the later session (1)"] } }
    @MainActor func testReviewCompareDark() throws { try securityDesk("reviewcompare", "dark", "Compare") { $0.staticTexts["Not seen in the later session (1)"] } }
    /// h2's evidence map: its project, location, findings and the shared fix.
    @MainActor func testReviewGraphLight() throws { try reviewGraph("light") }
    @MainActor func testReviewGraphDark() throws { try reviewGraph("dark") }
    /// A note saved over f1's revision.
    @MainActor func testReviewSaveLight() throws { try reviewNote("reviewsave", "f1") { $0.staticTexts["Saved on the hub."] } }
    /// f2 was saved elsewhere: 409, the saved text beside what was typed, nothing overwritten.
    @MainActor func testReviewConflictLight() throws {
        try reviewNote("reviewconflict", "f2") { $0.staticTexts["These notes were saved elsewhere while you typed. Nothing was overwritten."] }
    }
    /// Open in its session: h3's desk opens on f3.
    @MainActor func testReviewOpenLight() throws {
        try securityDesk("reviewopen", "light", nil, row: "f3") { app in
            Self.tap(app.buttons["review-open-session"])
            return app.staticTexts["Review desk"]
        }
    }
    /// The chat's end: a second opinion as its last word, with Continue with and Dismiss.
    @MainActor func testSecondOpinionLight() throws { try page("secondopinion", "light", ["-openChat", "j1"]) { $0.buttons["Dismiss"] } }
    @MainActor func testSecondOpinionDark() throws { try page("secondopinion", "dark", ["-openChat", "j1"]) { $0.buttons["Dismiss"] } }
    @MainActor func testInboxWideDark() throws {
        guard prefix == "ipad" else { throw XCTSkip("one column on a phone") }
        try page("inboxwide", "dark", ["-openPage", "inbox"]) { $0.descendants(matching: .any)["inbox-context"] }
    }
    /// The Inbox on Alerts: a stuck turn with Stop and Keep waiting, a file conflict with Dismiss.
    @MainActor func testInboxAlertsLight() throws { try page("inboxalerts", "light", ["-openPage", "inbox", "-inboxFilter", "alerts"]) { $0.buttons["Keep waiting"].firstMatch } }
    /// The Inbox on Results: what finished or failed today (the mock's sessions are hours old, so which
    /// rows are "today" depends on the clock; the wait is on the filter).
    @MainActor func testInboxEarlierLight() throws { try page("inboxearlier", "light", ["-openPage", "inbox", "-inboxFilter", "results"]) { $0.buttons["Results"].firstMatch } }
    /// A session at its usage limit: the stop card with its resume time and Switch model.
    @MainActor func testStopCardLight() throws { try page("stopcard", "light", ["-openChat", "s15"]) { $0.staticTexts["Usage limit"] } }
    @MainActor func testStopCardDark() throws { try page("stopcard", "dark", ["-openChat", "s15"]) { $0.staticTexts["Usage limit"] } }
    /// s2's three subagents as one card, the plan strip and "1 running task" above the composer.
    @MainActor func testFanOutLight() throws {
        try page("fanout", "light", ["-openChat", "s2", "-emptyComposer"]) { $0.staticTexts["3 subagents, 1 running, 1 failed"] }
    }
    @MainActor func testFanOutDark() throws {
        try page("fanout", "dark", ["-openChat", "s2", "-emptyComposer"]) { $0.staticTexts["3 subagents, 1 running, 1 failed"] }
    }
    /// The running tasks list opened from its line: the delegated subagent with Open session.
    @MainActor func testRunningTasksLight() throws {
        try page("runningtasks", "light", ["-openChat", "s2", "-emptyComposer"]) { app in
            let line = app.buttons["running-tasks"]
            if line.waitForExistence(timeout: 12) { sleep(1); line.tap(); sleep(1) }
            return app.staticTexts["Subagent coder: Run the Safari repro on the Mac"]
        }
    }
    /// A model switch in a big chat: its price, Full history or Short handover, and Ask once.
    @MainActor func testSwitchChoiceLight() throws {
        try page("switchchoice", "light", ["-openChat", "s1", "-switchTo", "openai/gpt-5.5"]) { $0.buttons["Ask once"] }
    }
    @MainActor func testSwitchChoiceDark() throws {
        try page("switchchoice", "dark", ["-openChat", "s1", "-switchTo", "openai/gpt-5.5"]) { $0.buttons["Ask once"] }
    }
    /// Two comments on diff lines in the tray over the composer, opened, with Send to agent.
    @MainActor func testCommentTrayLight() throws { try commentTray("light") }
    @MainActor func testCommentTrayDark() throws { try commentTray("dark") }

    @MainActor
    private func commentTray(_ appearance: String) throws {
        try page("commenttray", appearance, ["-openChat", "s1", "-emptyComposer", "-lineComments"]) { app in
            let tray = app.buttons["comment-tray"]
            if tray.waitForExistence(timeout: 12) { sleep(1); tray.tap(); sleep(1) }
            return app.staticTexts["Keep this guard."]
        }
    }
    /// A subagent's report row open at the chat's end: the report and Open session.
    @MainActor func testAgentResultLight() throws {
        try page("agentresult", "light", ["-openChat", "s1", "-scrollTo", "m5"]) { app in
            let row = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Message from subagent'")).firstMatch
            if row.waitForExistence(timeout: 12) { sleep(1); row.tap(); sleep(1) }
            return app.buttons["Open session"]
        }
    }
    @MainActor func testDevicesLight() throws { try page("devices", "light", ["-openPage", "devices"]) { Self.text($0, "MacBook Pro") } }
    @MainActor func testDevicesDark() throws { try page("devices", "dark", ["-openPage", "devices"]) { Self.text($0, "MacBook Pro") } }
    /// A device's page: the import offer, coding agents, roots, folders, the daemon update.
    @MainActor func testDeviceDetailLight() throws {
        try page("devicedetail", "light", ["-openPage", "devices"]) { app in
            let row = app.buttons["device-row-d1"]
            if row.waitForExistence(timeout: 12) { row.tap() }
            return app.otherElements["import-offer"]
        }
    }
    @MainActor func testPairLight() throws { try pair("light") }
    @MainActor func testPairDark() throws { try pair("dark") }
    /// The owner's Next look (`-next`): chat folders over the list, the Orbit palette, the model chip.
    /// A phone starts on the list, and an open chat would hide it, so the phone opens none.
    @MainActor func testNextSideLight() throws { try page("nextside", "light", ["-next", "-sideMode", "chat"] + (prefix == "ipad" ? ["-openChat", "s13"] : [])) { $0.buttons["folder-f1"] } }
    @MainActor func testNextSideDark() throws { try page("nextside", "dark", ["-next", "-sideMode", "chat", "-openChat", "s13"]) { $0.buttons["folder-f1"] } }
    /// Folder FSE paper open, on the Lichen palette.
    @MainActor func testNextFolderLight() throws {
        try page("nextfolder", "light", ["-next", "-nextTheme", "lichen", "-sideMode", "chat", "-nextOpenFolders", "f1"]) { Self.text($0, "FSE paper: rewrite threats to validity") }
    }
    @MainActor func testNextFolderDark() throws {
        try page("nextfolder", "dark", ["-next", "-nextTheme", "lichen", "-sideMode", "chat", "-nextOpenFolders", "f1"]) { Self.text($0, "FSE paper: rewrite threats to validity") }
    }
    /// Settings > Look: Next look, Palette (Classic and five), Adaptive accent.
    @MainActor func testNextSettingsLight() throws { try page("nextsettings", "light", ["-next", "-openPage", "settings"]) { $0.buttons["palette-lichen"] } }
    @MainActor func testNextSettingsDark() throws { try page("nextsettings", "dark", ["-next", "-openPage", "settings"]) { $0.buttons["palette-lichen"] } }
    /// Home under the Next look: Classic's Home (greeting, what needs you, the box) in the Next palette.
    /// iPad only: a phone starts on the list (the collapsed split view's sidebar), so Home never shows there.
    @MainActor func testNextHomeLight() throws {
        guard prefix == "ipad" else { throw XCTSkip("a phone starts on the list, not Home") }
        try page("nexthome", "light", ["-next", "-sideMode", "chat"]) { Self.text($0, "Good ") }
    }
    @MainActor func testNextHomeDark() throws { try page("nexthome", "dark", ["-next", "-sideMode", "chat"]) { Self.text($0, "Good ") } }

    /// Assistant in the mode switch opens its one chat (a1) at once.
    @MainActor func testNextAssistantLight() throws {
        try page("nextassistant", "light", ["-next", "-sideMode", "chat"]) { app in
            let b = app.buttons["mode-assistant"]
            if b.waitForExistence(timeout: 12) { b.tap() }
            return app.buttons["composer-send"].exists ? app.buttons["composer-send"] : app.textViews.firstMatch
        }
    }
    @MainActor func testSettingsLight() throws { try page("settings", "light", ["-openPage", "settings"]) { $0.staticTexts["0.4.107"] } }
    @MainActor func testSettingsDark() throws { try page("settings", "dark", ["-openPage", "settings"]) { $0.staticTexts["0.4.107"] } }

    /// The account row's menu: the person (Kai, Owner, conclave), Settings, Devices, Appearance, versions, Sign out.
    @MainActor func testAccountLight() throws { try account("light") }
    @MainActor func testAccountDark() throws { try account("dark") }
    /// The Code and Assistant modes' own lists.
    @MainActor func testCodeLight() throws { try mode("Code", "light") }
    @MainActor func testAssistantLight() throws { try mode("Assistant", "light") }

    // parity batch 1: iPad landscape light and dark, iPhone portrait light
    @MainActor func testSearchLight() throws { try search("light") }
    @MainActor func testSearchDark() throws { try search("dark") }
    /// Search as the palette: "se" lists Pages (Settings) and actions, best group first.
    @MainActor func testPaletteLight() throws { try palette("light") }
    @MainActor func testPaletteDark() throws { try palette("dark") }
    @MainActor private func palette(_ appearance: String) throws {
        try page("palette", appearance, ["-openPage", "search"]) { app in
            let field = app.textFields["search-field"]
            if field.waitForExistence(timeout: 12) { field.tap(); field.typeText("se") }
            return app.buttons["search-go:settings"]
        }
    }
    @MainActor func testNewSessionLight() throws { try newSession("light") }
    @MainActor func testNewSessionDark() throws { try newSession("dark") }
    @MainActor func testMemoryLight() throws { try page("memory", "light", ["-openPage", "memory"]) { Self.text($0, "The owner prefers pnpm") } }
    @MainActor func testMemoryDark() throws { try page("memory", "dark", ["-openPage", "memory"]) { Self.text($0, "The owner prefers pnpm") } }
    @MainActor func testUsageLight() throws { try page("usage", "light", ["-openPage", "usage"]) { Self.text($0, "Claude Max 20x") } }
    @MainActor func testUsageDark() throws { try page("usage", "dark", ["-openPage", "usage"]) { Self.text($0, "Claude Max 20x") } }
    /// Memory > Connections with Basic Memory open: details, On, Test, Sync, Edit, Clear, Remove.
    @MainActor func testMemoryConnectionsLight() throws {
        try page("memoryconnections", "light", ["-openPage", "memory"]) { app in
            let tab = app.buttons["memorytab-Connections"]
            if tab.waitForExistence(timeout: 12) { tab.tap() }
            let row = app.buttons["connection-bm"]
            if row.waitForExistence(timeout: 8) { row.tap() }
            return Self.text(app, "Sync now")
        }
    }
    /// Memory > Connections > Add a connection: mem0 self-hosted picked and tested.
    @MainActor func testConnectionAddLight() throws {
        try page("connectionadd", "light", ["-openPage", "memory"]) { app in
            let tab = app.buttons["memorytab-Connections"]
            if tab.waitForExistence(timeout: 12) { tab.tap() }
            let add = app.buttons["connection-add"]
            if add.waitForExistence(timeout: 8) { add.tap() }
            let pick = app.buttons["connpreset-mem0-self-hosted"]
            if pick.waitForExistence(timeout: 8) { pick.tap() }
            let test = app.buttons["connection-add-test"]
            if test.waitForExistence(timeout: 8) { test.tap() }
            return Self.text(app, "Works, 148 ms")
        }
    }
    /// Memory > Share: the hub's MCP endpoint, its tools and the per-CLI setup.
    @MainActor func testMemoryShareLight() throws {
        try page("memoryshare", "light", ["-openPage", "memory"]) { app in
            let tab = app.buttons["memorytab-Share"]
            if tab.waitForExistence(timeout: 12) { tab.tap() }
            return Self.text(app, "memory_search")
        }
    }
    /// Memory > Import & export after Preview: files found, new notes, a change, and Import.
    @MainActor func testMemoryExportLight() throws {
        try page("memoryexport", "light", ["-openPage", "memory"]) { app in
            let tab = app.buttons["memorytab-Import & export"]
            if tab.waitForExistence(timeout: 12) { tab.tap() }
            let preview = app.buttons["memfiles-preview"]
            if preview.waitForExistence(timeout: 8) { preview.tap() }
            return app.buttons["memfiles-import"]
        }
    }
    /// Import past chats with a project open to its chats, one picked on its own.
    @MainActor func testImportChatsLight() throws {
        try page("importchats", "light", ["-openPage", "memory"]) { app in
            let open = app.buttons["memory-import"]
            if open.waitForExistence(timeout: 12) { open.tap() }
            let show = app.buttons["import-show-fse-paper"]
            if show.waitForExistence(timeout: 8) { show.tap() }
            let chat = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Rebuttal draft")).firstMatch
            if chat.waitForExistence(timeout: 8) { chat.tap() }
            return Self.text(app, "What to do with 1 chat")
        }
    }
    /// The 14-day recap: spend and requests stacked per provider.
    @MainActor func testUsageRecapLight() throws { try usageAt("usagerecap", "light", "Last 14 days") }
    @MainActor func testUsageRecapDark() throws { try usageAt("usagerecap", "dark", "Last 14 days") }
    /// By source, By purpose and Automatic switches at the page's end.
    @MainActor func testUsageBreakdownLight() throws { try usageAt("usagebreakdown", "light", "Automatic switches") }
    @MainActor func testBoardLight() throws { try page("board", "light", ["-openPage", "tasks"]) { Self.text($0, "Ship iPad search") } }
    @MainActor func testBoardDark() throws { try page("board", "dark", ["-openPage", "tasks"]) { Self.text($0, "Ship iPad search") } }
    /// A task open: title, status, description, fields, its session, Start and Review with a model.
    @MainActor func testTaskDetailLight() throws {
        try page("taskdetail", "light", ["-openPage", "tasks"]) { app in
            let t = app.buttons["task-t1"]
            if t.waitForExistence(timeout: 12) { t.tap() }
            return app.textFields["task-title"]
        }
    }
    /// The board filtered by the "widget" label: one task left.
    @MainActor func testTaskFilterLight() throws {
        try page("taskfilter", "light", ["-openPage", "tasks"]) { app in
            let area = app.buttons["tasks-area"]
            if area.waitForExistence(timeout: 12) { area.tap() }
            let w = app.buttons["widget"]
            if w.waitForExistence(timeout: 5) { w.tap() }
            // the words show only once a filter is on
            return app.buttons["Clear filters"]
        }
    }
    @MainActor func testRunLight() throws { try page("run", "light", ["-openPage", "workflows", "-openRun", "wfr_parity"]) { Self.text($0, "Porting 2 pages in parallel.") } }
    @MainActor func testRunDark() throws { try page("run", "dark", ["-openPage", "workflows", "-openRun", "wfr_parity"]) { Self.text($0, "Porting 2 pages in parallel.") } }
    @MainActor func testSessionMenuLight() throws { try sessionMenu("light") }
    @MainActor func testSessionMenuDark() throws { try sessionMenu("dark") }

    // parity batch 2
    @MainActor func testAgentsLight() throws { try page("agents", "light", ["-openPage", "agents"]) { Self.text($0, "researcher") } }
    @MainActor func testAgentsDark() throws { try page("agents", "dark", ["-openPage", "agents"]) { Self.text($0, "researcher") } }
    /// The agent editor: a user agent (editable), a built-in one (read only, Duplicate), a new one.
    @MainActor func testAgentEditLight() throws { try page("agentedit", "light", ["-openPage", "agents", "-openAgent", "researcher"]) { Self.text($0, "System prompt") } }
    @MainActor func testAgentEditDark() throws { try page("agentedit", "dark", ["-openPage", "agents", "-openAgent", "researcher"]) { Self.text($0, "System prompt") } }
    /// Preview with memory: the prompt, the owner's profile notes and the skill it loads.
    @MainActor func testAgentPromptLight() throws {
        try page("agentprompt", "light", ["-openPage", "agents", "-openAgent", "researcher"]) { app in
            let b = app.buttons["agent-preview"]
            if b.waitForExistence(timeout: 12) { sleep(1); b.tap() }
            return app.staticTexts["agent-prompt-text"]
        }
    }
    @MainActor func testAgentBuiltinLight() throws { try page("agentbuiltin", "light", ["-openPage", "agents", "-openAgent", "coder"]) { Self.text($0, "Built in agents are read only") } }
    @MainActor func testAgentNewLight() throws { try page("agentnew", "light", ["-openPage", "agents", "-openAgent", "new"]) { Self.text($0, "New agent") } }
    @MainActor func testTodayLight() throws { try page("today", "light", ["-openPage", "today"]) { Self.text($0, "Recruiter call") } }
    @MainActor func testTodayDark() throws { try page("today", "dark", ["-openPage", "today"]) { Self.text($0, "Recruiter call") } }
    /// A calendar proposal on Today, first on the page.
    @MainActor func testProposalLight() throws { try page("proposal", "light", ["-openPage", "today"]) { Self.text($0, "Add to Personal?") } }
    @MainActor func testProposalDark() throws { try page("proposal", "dark", ["-openPage", "today"]) { Self.text($0, "Add to Personal?") } }
    /// The plan's question: on iPhone the options stack; the shot shows them before a tap.
    @MainActor func testPlanQuestionLight() throws { try page("planquestion", "light", ["-openPage", "today"]) { Self.text($0, "Skip today") } }
    @MainActor func testRoutinesLight() throws { try page("routines", "light", ["-openPage", "routines"]) { Self.text($0, "Morning brief") } }
    @MainActor func testRoutinesDark() throws { try page("routines", "dark", ["-openPage", "routines"]) { Self.text($0, "Morning brief") } }
    /// Routines with a watch, then the watch's items: a new one, a price drop, a sold one.
    @MainActor func testWatchLight() throws {
        try page("watch", "light", ["-openPage", "routines"]) { app in
            let row = app.buttons["watch-r1"]
            if row.waitForExistence(timeout: 12) { row.tap() }
            return Self.text(app, "2018 Toyota Tacoma SR5")
        }
    }
    /// Suggested routines under the list: Homelab and Dev groups, a missing MCP server, Add.
    @MainActor func testRoutineSuggestedLight() throws {
        try page("routinesuggested", "light", ["-openPage", "routines"]) { app in
            let add = app.buttons["suggest-add-backup-check"]
            if add.waitForExistence(timeout: 12) { app.swipeUp(); sleep(1) }
            return add
        }
    }
    /// The Add sheet for a suggestion: device, schedule, the rules it runs without asking, prompt.
    @MainActor func testRoutineAddLight() throws {
        try page("routineadd", "light", ["-openPage", "routines"]) { app in
            let add = app.buttons["suggest-add-backup-check"]
            if add.waitForExistence(timeout: 12) { if !add.isHittable { app.swipeUp() }; add.tap() }
            return app.buttons["suggest-confirm"]
        }
    }
    /// Templates: the hub's starter routines, each with Use.
    @MainActor func testRoutineTemplatesLight() throws {
        try page("routinetemplates", "light", ["-openPage", "routines"]) { app in
            let b = app.buttons["routine-templates-open"]
            if b.waitForExistence(timeout: 12) { b.tap() }
            return Self.text(app, "Weekly review")
        }
    }
    @MainActor func testGoalsLight() throws { try page("goals", "light", ["-openPage", "goals"]) { Self.text($0, "Ship the FSE paper") } }
    @MainActor func testGoalsDark() throws { try page("goals", "dark", ["-openPage", "goals"]) { Self.text($0, "Ship the FSE paper") } }
    /// Extensions: MCP servers (a failed one, a plugin's one), skills agents wrote, plugins, hooks.
    @MainActor func testExtensionsLight() throws { try page("extensions", "light", ["-openPage", "extensions"]) { Self.text($0, "401 from the server") } }
    @MainActor func testExtensionsDark() throws { try page("extensions", "dark", ["-openPage", "extensions"]) { Self.text($0, "401 from the server") } }
    @MainActor func testExtPluginsLight() throws { try page("extplugins", "light", ["-openPage", "extensions", "-extTab", "plugins"]) { Self.text($0, "docs-pack 1.2.0") } }
    @MainActor func testExtHooksLight() throws { try page("exthooks", "light", ["-openPage", "extensions", "-extTab", "hooks"]) { Self.text($0, "Matches Bash") } }
    @MainActor func testExtSkillsLight() throws { try page("extskills", "light", ["-openPage", "extensions", "-extTab", "skills"]) { Self.text($0, "Written by agents") } }
    @MainActor func testExtDiscoverLight() throws { try page("extdiscover", "light", ["-openPage", "extensions", "-extTab", "discover"]) { Self.text($0, "Basic Memory") } }
    @MainActor func testExtCommandsLight() throws { try page("extcommands", "light", ["-openPage", "extensions", "-extTab", "commands"]) { Self.text($0, "/compact [instructions]") } }
    @MainActor func testExtSourcesLight() throws { try page("extsources", "light", ["-openPage", "extensions", "-extTab", "sources"]) { Self.text($0, "Codex (~/.codex)") } }
    /// Discover: an item's preview with its steps, needs, an input and Add.
    @MainActor func testExtPreviewLight() throws {
        try page("extpreview", "light", ["-openPage", "extensions", "-extTab", "discover"]) { app in
            let row = app.buttons["discover-mcp:basic-memory"]
            if row.waitForExistence(timeout: 12) { row.tap() }
            return Self.text(app, "Notes folder")
        }
    }
    /// Discover: an installed plugin with a newer commit: changes file by file, diffs, Update anyway.
    @MainActor func testExtUpdateLight() throws {
        try page("extupdate", "light", ["-openPage", "extensions", "-extTab", "discover"]) { app in
            let row = app.buttons["discover-plugin:hookify"]
            if row.waitForExistence(timeout: 12) { row.tap() }
            return Self.text(app, "scripts/check.sh")
        }
    }
    /// Hooks: Test with the sample input, run once: what each handler did.
    @MainActor func testHookTestLight() throws {
        try page("hooktest", "light", ["-openPage", "extensions", "-extTab", "hooks"]) { app in
            let b = app.buttons["hook-test"]
            if b.waitForExistence(timeout: 12) { b.tap() }
            let run = app.buttons["Run"]
            if run.waitForExistence(timeout: 6) { run.tap() }
            return Self.text(app, "The tool runs as asked")
        }
    }
    /// Hooks > Recipes: the starter set and a recipe's sheet (where it goes, tunables, what it adds, tests).
    @MainActor func testHookRecipesLight() throws {
        try page("hookrecipes", "light", ["-openPage", "extensions", "-extTab", "hooks"]) { app in
            let seg = app.buttons["Recipes"]
            if seg.waitForExistence(timeout: 12) { seg.tap() }
            let row = app.buttons["recipe-secrets-firewall"]
            if row.waitForExistence(timeout: 8) { row.tap() }
            return Self.text(app, "SECRETS_EXTRA")
        }
    }
    /// Extensions with a project picked: the Project picker, the trust banner and a project hook under Hooks.
    @MainActor func testExtProjectLight() throws {
        try page("extproject", "light", ["-openPage", "extensions", "-extTab", "hooks", "-extCwd", "/home/kai/code/capstone"]) { app in
            _ = app.buttons["trust-folder"].waitForExistence(timeout: 12)
            return Self.text(app, "lint-staged.sh")
        }
    }
    /// Hooks > Built in: memory recall, compaction, file recall with on/off and cost.
    @MainActor func testHookBuiltinLight() throws {
        try page("hookbuiltin", "light", ["-openPage", "extensions", "-extTab", "hooks"]) { app in
            let seg = app.buttons["Built in"]
            if seg.waitForExistence(timeout: 12) { seg.tap() }
            return Self.text(app, "Memory recall")
        }
    }
    /// Discover: an item missing a program on the hub, Install on the hub run once, with its output.
    @MainActor func testHubSetupLight() throws {
        try page("hubsetup", "light", ["-openPage", "extensions", "-extTab", "discover"]) { app in
            let row = app.buttons["discover-skill:pdf"]
            if row.waitForExistence(timeout: 12) { row.tap() }
            let b = app.buttons["hub-setup"]
            for _ in 0..<4 where !(b.exists && b.isHittable) { app.swipeUp() }
            if b.waitForExistence(timeout: 6) { b.tap() }
            let run = app.buttons["hub-setup-run"]
            if run.waitForExistence(timeout: 6) { run.tap() }
            return Self.text(app, "Installed. Ready to add.")
        }
    }
    /// Sources: Sync to other CLIs, previewed.
    @MainActor func testExtSyncLight() throws {
        try page("extsync", "light", ["-openPage", "extensions", "-extTab", "sources"]) { app in
            let b = app.buttons["Preview"]
            for _ in 0..<6 where !(b.exists && b.isHittable) { app.swipeUp() }
            if b.exists { b.tap() }
            return Self.text(app, "Would write 3 files")
        }
    }
    /// Hooks: the add form (event, matcher, command or prompt, timeout).
    @MainActor func testExtHookFormLight() throws {
        try page("exthookform", "light", ["-openPage", "extensions", "-extTab", "hooks"]) { app in
            let add = app.buttons["hook-add"]
            if add.waitForExistence(timeout: 12) { add.tap() }
            return Self.text(app, "Exit 2 blocks")
        }
    }
    /// Hooks: the hub's lint warns about an exact MCP tool name in the matcher and offers the fix.
    @MainActor func testExtHookLintLight() throws {
        try page("exthooklint", "light", ["-openPage", "extensions", "-extTab", "hooks"]) { app in
            let add = app.buttons["hook-add"]
            if add.waitForExistence(timeout: 12) { add.tap() }
            let field = app.textFields["hook-matcher"]
            // Return drops the keyboard, which otherwise covers Warnings on a phone
            if field.waitForExistence(timeout: 8) { field.tap(); field.typeText("mcp__github\n") }
            let fix = app.buttons["hook-lint-fix"]
            _ = fix.waitForExistence(timeout: 8)
            for _ in 0..<4 where !(fix.exists && fix.isHittable) { app.swipeUp() }
            return fix
        }
    }
    /// MCP servers: editing github shows its command and environment from the config.
    @MainActor func testExtMcpEditLight() throws {
        try page("extmcpedit", "light", ["-openPage", "extensions", "-extTab", "mcp"]) { app in
            let edit = app.buttons["mcp-edit-github"]
            if edit.waitForExistence(timeout: 12) { edit.tap() }
            return Self.text(app, "Edit github")
        }
    }
    /// A goal's detail: what done looks like, the progress log, subgoals.
    @MainActor func testGoalLight() throws { try page("goal", "light", ["-openPage", "goals", "-openGoal", "g1"]) { Self.text($0, "Ten mock interviews") } }
    /// The composer's context ring, opened: what fills the window, tokens, cost, Compact now.
    @MainActor func testContextLight() throws {
        // iPad: taps and presses at the ring's spot in landscape are lost in the simulator (runs 46257589992,
        // 46260413116, 47630741842), so iPad opens the panel with -openContext; the phone still taps
        try page("context", "light", ["-openChat", "s1", "-emptyComposer"] + (prefix == "ipad" ? ["-openContext"] : [])) { app in
            let ring = app.buttons["context-ring"]
            if prefix != "ipad", ring.waitForExistence(timeout: 12) { sleep(1); ring.press(forDuration: 0.05) }
            // the panel's first row: "Compact now" sits under the fold of a half-height sheet on a phone
            return Self.text(app, "345K of 1M")
        }
    }
    /// The same on s2, a running turn: its updatedAt moves on every refresh, which used to cancel the
    /// ring's read (empty ring) and keep the panel from opening. The ring must say its share first.
    @MainActor func testContextRunningLight() throws {
        try page("contextrunning", "light", ["-openChat", "s2", "-emptyComposer"] + (prefix == "ipad" ? ["-openContext"] : [])) { app in
            let ring = app.buttons.matching(NSPredicate(format: "identifier == 'context-ring' AND label CONTAINS '% used'")).firstMatch
            if prefix != "ipad", ring.waitForExistence(timeout: 12) { sleep(1); ring.press(forDuration: 0.05) }
            return Self.text(app, "345K of 1M")
        }
    }
    /// Generation speed: s2 running with "· 42 tok/s" on its live line (`-liveSpeed` feeds the estimate).
    /// The finished reply's exact "61 tok/s" (1220 tokens in 20 s, MockHub) shows under s1's m2 in the answer shot.
    @MainActor func testLiveSpeedLight() throws {
        try page("livespeed", "light", ["-openChat", "s2", "-emptyComposer", "-liveSpeed"]) { Self.text($0, "tok/s") }
    }
    @MainActor func testLiveSpeedDark() throws {
        try page("livespeed", "dark", ["-openChat", "s2", "-emptyComposer", "-liveSpeed"]) { Self.text($0, "tok/s") }
    }
    /// The context panel itself, opened by `-openContext` (no tap): its picture on iPad and iPhone.
    @MainActor func testContextPanelLight() throws {
        try page("contextpanel", "light", ["-openChat", "s1", "-emptyComposer", "-openContext"]) { Self.text($0, "345K of 1M") }
    }
    /// The composer's Options on a coding session: working style, permissions, memory, Same model, Security.
    @MainActor func testComposerOptionsLight() throws {
        try page("composeroptions", "light", ["-openChat", "s2", "-emptyComposer", "-openOptions"]) { Self.text($0, "Agent") }
    }
    /// The row chips under the box: permissions, folder and device, the plan's limits; the near-limit line above it.
    @MainActor func testComposerChipsDark() throws {
        try page("composerchips", "dark", ["-openChat", "s2", "-emptyComposer", "-nearLimit"]) { app in
            XCTAssertTrue(app.buttons["folder-chip"].waitForExistence(timeout: 10))
            XCTAssertTrue(app.descendants(matching: .any)["plan-chip"].waitForExistence(timeout: 10))
            return Self.text(app, "92% used")
        }
    }
    /// Code's "+": Design direction, its sheet with the six directions.
    @MainActor func testDesignDirectionLight() throws {
        try page("designdirection", "light", ["-openChat", "s2", "-emptyComposer", "-openDesign"]) { Self.text($0, "No direction") }
    }
    /// "@" in the box lists the files on the session's device.
    @MainActor func testFileMentionDark() throws {
        try page("filemention", "dark", ["-openChat", "s2", "-emptyComposer", "-composerText", "@"]) { Self.text($0, "package.json") }
    }
    /// A jury's setup chip and its panel: jurors, how the judge decides, the judge, the two switches.
    @MainActor func testModeSetupLight() throws {
        try page("modesetup", "light", ["-openChat", "j1", "-emptyComposer", "-openSetup"]) { Self.text($0, "How the judge decides") }
    }
    /// The sidebar grouped by project from the project list, with "Group by" by the list heading.
    @MainActor func testSidebarGroupLight() throws {
        try page("sidebargroup", "light", ["-sideMode", "code", "-drawerGroup", "project"]) { Self.text($0, "kener-theme") }
    }
    /// The same list by device: the hub, then the NAS.
    @MainActor func testSidebarDeviceLight() throws {
        try page("sidebardevice", "light", ["-sideMode", "code", "-drawerGroup", "device"]) { Self.text($0, "NAS") }
    }
    /// The conclave project folded (its count shown) with its "+ New session here" button.
    @MainActor func testSidebarFoldLight() throws {
        try page("sidebarfold", "light", ["-sideMode", "code", "-drawerGroup", "project", "-sideFolded", "code:p:p1"]) { $0.buttons["group-new-p:p1"] }
    }
    /// Chat mode by device with the hub's group folded: Pinned, Imported (source and date) and
    /// Delegated work (who and where, from which chat) all on one screen.
    @MainActor func testSidebarDelegatedLight() throws {
        try page("sidebardelegated", "light", ["-sideMode", "chat", "-drawerGroupChat", "device", "-sideFolded", "chat:d:local"]) { $0.buttons["group-delegated"] }
    }
    /// Shared with you, after Delegated work: Maya's chat, and Jon's invite with Accept and Decline.
    @MainActor func testSharedChatsLight() throws {
        try page("sharedchats", "light", ["-sideMode", "chat", "-drawerGroupChat", "device", "-sideFolded", "chat:d:local"]) { $0.buttons["Accept"] }
    }
    @MainActor func testSharedChatsDark() throws {
        try page("sharedchats", "dark", ["-sideMode", "chat", "-drawerGroupChat", "device", "-sideFolded", "chat:d:local"]) { $0.buttons["Accept"] }
    }
    /// The people list of s1, the owner's view: Maya with access and earlier messages, Jon invited, Add people.
    @MainActor func testParticipantsLight() throws { try page("participants", "light", ["-openChat", "s1", "-openPeople"]) { $0.buttons["people-add"] } }
    @MainActor func testParticipantsDark() throws { try page("participants", "dark", ["-openChat", "s1", "-openPeople"]) { $0.buttons["people-add"] } }
    /// A Security hunt: "Lane RE · also exploit" and "Live api.target.example 37/500" over the composer.
    @MainActor func testSecurityLaneLight() throws { try page("securitylane", "light", ["-openChat", "h1"]) { $0.buttons["grant-chip"] } }
    @MainActor func testSecurityLaneDark() throws { try page("securitylane", "dark", ["-openChat", "h1"]) { $0.buttons["grant-chip"] } }
    /// All conversations, Recent: Waiting on you, Running, Waiting for reset, Pinned, then by time; Imported last.
    @MainActor func testConversationsLight() throws {
        try page("conversations", "light", ["-openPage", "conversations", "-listGroup", "date", "-listArchived", "NO"]) { $0.buttons["conv-s3"] }
    }
    @MainActor func testConversationsDark() throws {
        try page("conversations", "dark", ["-openPage", "conversations", "-listGroup", "date", "-listArchived", "NO"]) { $0.buttons["conv-s3"] }
    }
    /// The archive, with the "Archived sessions. Reset" line.
    @MainActor func testConversationsArchivedLight() throws {
        try page("conversationsarchived", "light", ["-openPage", "conversations", "-listGroup", "date", "-listArchived", "YES"]) { $0.buttons["conv-ar1"] }
    }
    /// By project, each row leading with its device; the List options menu open.
    @MainActor func testConversationsGroupLight() throws {
        try page("conversationsgroup", "light", ["-openPage", "conversations", "-listGroup", "project", "-listArchived", "NO"]) { app in
            let b = app.buttons["list-options"]
            if b.waitForExistence(timeout: 12) { sleep(1); b.tap() }
            return app.buttons["Pinned only"]
        }
    }
    /// Chat mode: a chat that finished since it was last opened has a bold title.
    /// `-sideMode chat`: the mode is saved, and testModeSwitch leaves it on Assistant (run 49543647984)
    @MainActor func testSidebarUnreadLight() throws {
        try page("sidebarunread", "light", ["-sideMode", "chat"]) { $0.buttons.matching(NSPredicate(format: "value == 'unread'")).firstMatch }
    }
    /// Chat mode sorted by Date created, the Sort and group menu open: Group by, Sort by, Show.
    @MainActor func testSidebarSortLight() throws {
        try page("sidebarsort", "light", ["-sideMode", "chat", "-drawerSortChat", "created"]) { app in
            let b = app.buttons["group-by"]
            if b.waitForExistence(timeout: 12) { sleep(1); b.tap() }
            return app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Sort by'")).firstMatch
        }
    }
    /// Chats grouped by project, A to Z: fse-paper's two chats, the rest under Chats.
    @MainActor func testSidebarChatProjectLight() throws {
        try page("sidebarchatproject", "light", ["-sideMode", "chat", "-drawerGroupChat", "project", "-drawerSortChat", "name"]) { Self.text($0, "fse-paper") }
    }
    /// Show: Unread only (the summary reads Unread in signal), and the Archived row at the list's end.
    @MainActor func testSidebarFilterLight() throws {
        try page("sidebarfilter", "light", ["-sideMode", "chat", "-drawerGroupChat", "time", "-drawerShowChat", "unread"]) { $0.buttons["side-archived"] }
    }
    /// The composer's button row takes touches: the voice button next to the ring counts its taps in
    /// the mock hub (it does not start dictation there), and the shot waits for the count.
    @MainActor func testComposerTapsLight() throws {
        try page("composertaps", "light", ["-openChat", "s1", "-emptyComposer"]) { app in
            let voice = app.buttons["voice"]
            if voice.waitForExistence(timeout: 12) { sleep(1); voice.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap() }
            return app.buttons.matching(NSPredicate(format: "identifier == 'voice' AND value == '1 taps'")).firstMatch
        }
    }
    /// iPad crash 0.83 (SIGTRAP on a mode switch): Assistant to every other mode and back, twice, with a
    /// chat open; the shot is the last stop, back on Assistant.
    @MainActor func testModeSwitchLight() throws {
        guard prefix == "ipad" else { throw XCTSkip("iPad only: the phone's chat hides the switch") }
        try page("modeswitch", "light", ["-openChat", "s1", "-sideMode", "assistant"]) { app in
            let home = app.buttons["mode-assistant"]
            guard home.waitForExistence(timeout: 12) else { return home }
            for _ in 0..<2 {
                for m in ["chat", "code", "security", "canvas"] {
                    let b = app.buttons["mode-" + m]
                    guard b.exists else { continue }
                    b.tap()
                    home.tap()
                }
            }
            XCTAssertEqual(app.state, .runningForeground, "the app quit during the mode switches")
            return app.buttons.matching(NSPredicate(format: "identifier == 'mode-assistant' AND selected == true")).firstMatch
        }
    }
    /// iPad crash 0.83 with the mic: real dictation (`-realVoice`), its permission asks answered, a
    /// mode switch while it may run, then Stop. The Simulator has no mic: an error line is fine, a crash is not.
    @MainActor func testModeMicLight() throws {
        guard prefix == "ipad" else { throw XCTSkip("iPad only") }
        try page("modemic", "light", ["-openChat", "s1", "-emptyComposer", "-realVoice"]) { app in
            let voice = app.buttons["voice"]
            guard voice.waitForExistence(timeout: 12) else { return voice }
            voice.tap()
            Self.allowAsks()
            app.buttons["mode-code"].tap()
            app.buttons["mode-assistant"].tap()
            app.buttons["mode-chat"].tap()
            // the chat is still open: Stop when it still listens (a real mic), else nothing runs
            if voice.waitForExistence(timeout: 5), voice.label == "Stop dictation" { voice.tap() }
            XCTAssertEqual(app.state, .runningForeground, "the app quit with the mic")
            return app.buttons.matching(NSPredicate(format: "identifier == 'voice' AND label == 'Dictate'")).firstMatch
        }
    }
    /// Taps Allow or OK on the Speech and Microphone asks, when iOS shows them.
    @MainActor private static func allowAsks() {
        let board = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        for _ in 0..<3 {
            let b = board.buttons.matching(NSPredicate(format: "label IN {'Allow', 'OK'}")).firstMatch
            guard b.waitForExistence(timeout: 3) else { return }
            b.tap()
        }
    }
    @MainActor func testLibraryLight() throws { try page("library", "light", ["-openPage", "workflows"]) { Self.text($0, "nightly-notes") } }
    @MainActor func testLibraryDark() throws { try page("library", "dark", ["-openPage", "workflows"]) { Self.text($0, "nightly-notes") } }
    @MainActor func testLaunchLight() throws { try page("launch", "light", ["-openPage", "workflows", "-openWorkflow", "review-changes"]) { Self.text($0, "ios branch") } }
    @MainActor func testLaunchDark() throws { try page("launch", "dark", ["-openPage", "workflows", "-openWorkflow", "review-changes"]) { Self.text($0, "ios branch") } }
    /// A race run: the winner with Keep winner, the other racers, and the kept branches with their git actions.
    @MainActor func testRaceLight() throws { try page("race", "light", ["-openPage", "workflows", "-openRun", "wfr_race"]) { $0.buttons["keep-winner"] } }
    @MainActor func testRaceDark() throws { try page("race", "dark", ["-openPage", "workflows", "-openRun", "wfr_race"]) { $0.buttons["keep-winner"] } }
    @MainActor func testWorktreesLight() throws {
        try page("worktrees", "light", ["-openPage", "workflows", "-openRun", "wfr_race"]) { app in
            let b = app.descendants(matching: .any)["run-branches"]
            if b.waitForExistence(timeout: 12) { app.swipeUp(); sleep(1) }
            return b
        }
    }
    @MainActor func testFindingsLight() throws { try page("findings", "light", ["-openPage", "workflows", "-openRun", "wfr_review"]) { Self.text($0, "Refuters dropped") } }
    @MainActor func testFindingsDark() throws { try page("findings", "dark", ["-openPage", "workflows", "-openRun", "wfr_review"]) { Self.text($0, "Refuters dropped") } }
    @MainActor func testProvidersLight() throws { try page("providers", "light", ["-openPage", "providers"]) { Self.text($0, "Rejected, 401") } }
    @MainActor func testProvidersDark() throws { try page("providers", "dark", ["-openPage", "providers"]) { Self.text($0, "Rejected, 401") } }
    @MainActor func testSubscriptionsLight() throws { try page("subscriptions", "light", ["-openPage", "subscriptions"]) { Self.text($0, "work account") } }
    @MainActor func testSubscriptionsDark() throws { try page("subscriptions", "dark", ["-openPage", "subscriptions"]) { Self.text($0, "work account") } }
    /// Add a custom provider: Find models listed two, exp-large tested and ticked.
    @MainActor func testCustomProviderLight() throws {
        try page("customprovider", "light", ["-openPage", "providers"]) { app in
            let add = app.buttons["add-custom-provider"]
            for _ in 0..<4 where !(add.exists && add.isHittable) { app.swipeUp() }
            if add.waitForExistence(timeout: 12) { add.tap() }
            let base = app.textFields["custom-base"]
            if base.waitForExistence(timeout: 8) { base.tap(); base.typeText("https://api.explabs.dev/v1") }
            let name = app.textFields["Experiential Labs"]
            if name.exists { name.tap(); name.typeText("Exp Labs") }
            let find = app.buttons["custom-find"]
            if find.exists { find.tap() }
            let test = app.buttons["custom-test-exp-large"]
            if test.waitForExistence(timeout: 8) { test.tap() }
            return Self.text(app, "Works")
        }
    }
    /// Subscriptions, scrolled to the owner's setup: mode, models, version with Update.
    @MainActor func testSubscriptionsSetupLight() throws {
        try page("subscriptionssetup", "light", ["-openPage", "subscriptions"]) { app in
            let up = app.buttons["Update to v6.9.4"]
            for _ in 0..<6 where !(up.exists && up.isHittable) { app.swipeUp() }
            return up
        }
    }
    @MainActor func testRepoLight() throws { try page("repo", "light", ["-openChat", "s2", "-emptyComposer"]) { Self.text($0, "fix-login-ab12") } }
    @MainActor func testRepoDark() throws { try page("repo", "dark", ["-openChat", "s2", "-emptyComposer"]) { Self.text($0, "fix-login-ab12") } }
    // a failed check on the open pull request: Fix failing checks in the repo bar
    @MainActor func testRepoFixChecksLight() throws { try page("repofixchecks", "light", ["-openChat", "s2", "-emptyComposer", "-repoFailed"]) { $0.buttons["repo-fix-checks"] } }
    @MainActor func testRepoFixChecksDark() throws { try page("repofixchecks", "dark", ["-openChat", "s2", "-emptyComposer", "-repoFailed"]) { $0.buttons["repo-fix-checks"] } }
    /// The notes strip under the chat's title.
    @MainActor func testNotesLight() throws { try page("notes", "light", ["-openChat", "s4", "-emptyComposer"]) { Self.text($0, "2 to do: Call the bank") } }
    /// The location banner above the composer: s3's computer is offline.
    @MainActor func testLocationLight() throws { try page("location", "light", ["-openChat", "s3", "-emptyComposer"]) { Self.text($0, "Run on MacBook") } }
    @MainActor func testLocationDark() throws { try page("location", "dark", ["-openChat", "s3", "-emptyComposer"]) { Self.text($0, "Run on MacBook") } }
    /// Choose folder: the folder is missing, Look again finds none, the sheet lists the closest folders; one with another history offers Use once.
    @MainActor func testFolderChooserLight() throws { try folderChooser("light") }
    @MainActor func testFolderChooserDark() throws { try folderChooser("dark") }
    @MainActor private func folderChooser(_ appearance: String) throws {
        try page("folderchooser", appearance, ["-openChat", "s3", "-emptyComposer", "-folderMissing"]) { app in
            let again = app.buttons["Look again"]
            if again.waitForExistence(timeout: 12) { again.tap() }
            let old = app.buttons.containing(NSPredicate(format: "label CONTAINS %@", "/srv/scripts-old")).firstMatch
            if old.waitForExistence(timeout: 8) { old.tap() }
            return app.buttons["Use and remember"]
        }
    }
    /// The conversation sheet, a tap on the chat's title.
    @MainActor func testFactsLight() throws { try page("facts", "light", ["-openChat", "s2", "-openFacts"]) { Self.text($0, "This conversation") } }
    @MainActor func testFactsDark() throws { try page("facts", "dark", ["-openChat", "s2", "-openFacts"]) { Self.text($0, "This conversation") } }
    @MainActor func testReflectLight() throws { try page("reflect", "light", ["-openPage", "reflect"]) { Self.text($0, "no, use pnpm here") } }
    @MainActor func testRemoteLight() throws { try page("remote", "light", ["-openPage", "remote"]) { Self.text($0, "Wi-Fi 192.168.1.20") } }
    @MainActor func testPeopleLight() throws { try page("people", "light", ["-openPage", "people"]) { Self.text($0, "Sam Lee") } }
    /// Settings, then Accounts: the owner's Check now, a saved reset's Use and the window starter.
    @MainActor func testAccountsLight() throws { try accounts("light") }
    @MainActor func testAccountsDark() throws { try accounts("dark") }
    @MainActor private func accounts(_ appearance: String) throws {
        try page("accounts", appearance, ["-openPage", "settings"]) { app in
            Self.openAccounts(app)
            XCTAssertTrue(app.buttons["accounts-check"].waitForExistence(timeout: 12), "Check now")
            XCTAssertTrue(app.staticTexts["Window starter"].waitForExistence(timeout: 5), "the owner's window starter")
            return Self.text(app, "At its limit")
        }
    }
    /// A member's Accounts: their plans without Check now, the window starter or "Use when a model refuses",
    /// which the hub refuses for them (routes-accounts.ts).
    @MainActor func testAccountsMemberLight() throws {
        try page("accountsmember", "light", ["-openPage", "settings", "-member"]) { app in
            Self.openAccounts(app)
            // the plan repeats in each per model order, so its menu button does too
            let actions = app.buttons["personal actions"].firstMatch
            XCTAssertTrue(actions.waitForExistence(timeout: 12), "the plan's actions")
            XCTAssertFalse(app.buttons["accounts-check"].exists, "Check now is the owner's")
            // the exact title: work's short name help mentions "Window starter" too
            XCTAssertFalse(app.staticTexts["Window starter"].exists, "the starter is the owner's")
            actions.tap()
            let rename = app.buttons["Rename"]
            XCTAssertTrue(rename.waitForExistence(timeout: 5), "the menu")
            XCTAssertFalse(app.buttons["Use when a model refuses"].exists, "the refusal switch is the owner's")
            return rename
        }
    }
    /// A failed saved reset keeps its error, not "saved reset used".
    @MainActor func testAccountsResetFailLight() throws {
        try page("accountsresetfail", "light", ["-openPage", "accounts", "-resetFails"]) { app in
            let use = app.buttons["Use…"]
            if use.waitForExistence(timeout: 12) {
                for _ in 0..<6 where !use.isHittable { app.swipeUp() }
                use.tap()
            }
            let ok = app.buttons["Use reset"]
            if ok.waitForExistence(timeout: 5) { ok.tap() }
            return Self.text(app, "No saved reset left on this plan.")
        }
    }
    /// Check now finds work's sign-in broken: the plan row says so, not only the counts.
    @MainActor func testAccountsCheckLight() throws {
        try page("accountscheck", "light", ["-openPage", "accounts"]) { app in
            let check = app.buttons["accounts-check"]
            if check.waitForExistence(timeout: 12) { sleep(1); check.tap() }
            return app.staticTexts["Not working"]
        }
    }
    /// Sign in and API keys stay on Accounts: stacked on an iPad, a sheet over the page on a phone.
    @MainActor func testAccountsLinksLight() throws {
        try page("accountslinks", "light", ["-openPage", "accounts"]) { app in
            if prefix == "ipad" {
                let custom = app.buttons["add-custom-provider"]
                for _ in 0..<12 where !(custom.exists && custom.isHittable) { app.swipeUp() }
                return custom
            }
            let link = app.buttons["accounts-subscriptions"]
            if link.waitForExistence(timeout: 12) { link.tap() }
            let title = app.staticTexts["Subscriptions"]
            XCTAssertTrue(title.waitForExistence(timeout: 8), "the sheet")
            title.swipeDown(velocity: .fast)
            XCTAssertTrue(app.buttons["accounts-check"].waitForExistence(timeout: 8), "back on Accounts")
            return link
        }
    }
    /// A key's Change form open: the other keys cannot move or go, so Save never lands on the wrong key.
    @MainActor func testProviderKeyEditLight() throws {
        try page("providerkeyedit", "light", ["-openPage", "providers"]) { app in
            let row = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Anthropic'")).firstMatch
            if row.waitForExistence(timeout: 12) { row.tap() }
            let first = app.buttons["Key 1 actions"]
            XCTAssertTrue(first.waitForExistence(timeout: 8), "the keys")
            first.tap()
            let change = app.buttons["Change"]
            if change.waitForExistence(timeout: 5) { change.tap() }
            let second = app.buttons["Key 2 actions"]
            XCTAssertTrue(app.secureTextFields["Anthropic API key"].waitForExistence(timeout: 5), "the form")
            XCTAssertFalse(second.isEnabled, "key 2 locked while key 1's form is open")
            return second
        }
    }

    /// Settings' Accounts row, as a person gets there.
    @MainActor private static func openAccounts(_ app: XCUIApplication) {
        let row = app.buttons["settings-accounts"]
        guard row.waitForExistence(timeout: 12) else { return }
        for _ in 0..<6 where !row.isHittable { app.swipeUp() }
        row.tap()
    }
    /// Plan order scrolled to Per model and Add an order for a model; the key's budget line above.
    @MainActor func testBudgetsLight() throws {
        try page("budgets", "light", ["-openPage", "accounts"]) { app in
            let add = app.buttons["accounts-add-model"]
            if add.waitForExistence(timeout: 12) { app.swipeUp() }
            return Self.text(app, "Budget $100 a month")
        }
    }
    /// Sam's sheet: the hub's keys with a cap, and the Computers section with Unpair.
    @MainActor func testPersonCapsLight() throws {
        try page("personcaps", "light", ["-openPage", "people"]) { app in
            let row = app.buttons["person-m1"]
            if row.waitForExistence(timeout: 12) { row.tap() }
            return Self.text(app, "sam-laptop")
        }
    }
    /// Reflect's report for the week: headline, numbers, heatmap.
    @MainActor func testReflectReportLight() throws { try page("reflectreport", "light", ["-openPage", "reflect"]) { Self.text($0, "A heavy iOS week") } }
    @MainActor func testReflectReportDark() throws { try page("reflectreport", "dark", ["-openPage", "reflect"]) { Self.text($0, "A heavy iOS week") } }
    @MainActor func testSecretsLight() throws { try page("secrets", "light", ["-openPage", "secrets"]) { Self.text($0, "github-token") } }
    @MainActor func testHubSettingsLight() throws { try hubSettings("light") }
    @MainActor func testHubSettingsDark() throws { try hubSettings("dark") }

    /// Settings scrolled to the v0.4.112 hub rows: tiers, limits, steps.
    @MainActor
    private func hubSettings(_ appearance: String) throws {
        try page("hubsettings", appearance, ["-openPage", "settings"]) { app in
            let tiers = app.staticTexts["Model tiers"]
            for _ in 0..<6 where !(tiers.exists && tiers.isHittable) { app.swipeUp() }
            return app.staticTexts["Spend and time limits"]
        }
    }

    /// Settings scrolled to Memory: the Daily digest row with its time and switch, last note.
    @MainActor func testMemoryDigestLight() throws {
        executionTimeAllowance = 300 // the long Settings page makes each swipe's text query slow; took ~140 s
        try page("memorydigest", "light", ["-openPage", "settings"]) { app in
            let row = Self.text(app, "Last note: 2026-12-05")
            // a long page: Memory sits below Notify me about, out of reach of 12 slow swipes on a phone
            for _ in 0..<30 where !(row.exists && row.isHittable) { app.swipeUp(velocity: .fast) }
            return row
        }
    }

    @MainActor func testMapLight() throws { try page("map", "light", ["-openPage", "map"]) { Self.text($0, "Fix login redirect") } }
    @MainActor func testMapDark() throws { try page("map", "dark", ["-openPage", "map"]) { Self.text($0, "Fix login redirect") } }
    /// A node's details: a column beside the iPad map, a sheet over the phone's list.
    @MainActor func testMapNodeLight() throws { try page("mapnode", "light", ["-openPage", "map", "-mapSelect", "s2"]) { Self.text($0, "Recent tools") } }
    @MainActor func testMapNodeDark() throws { try page("mapnode", "dark", ["-openPage", "map", "-mapSelect", "s2"]) { Self.text($0, "Recent tools") } }
    // "files" is the inspector's tab (testFilesLight above): the Files page is "browse"
    @MainActor func testBrowseLight() throws { try page("browse", "light", ["-openPage", "files"]) { Self.text($0, "Up") } }
    @MainActor func testBrowseDark() throws { try page("browse", "dark", ["-openPage", "files"]) { Self.text($0, "Up") } }
    @MainActor func testCanvasListLight() throws { try page("canvaslist", "light", ["-openPage", "canvas"]) { Self.text($0, "Recent runs") } }
    @MainActor func testCanvasProgramLight() throws { try canvasProgram("light") }
    @MainActor func testCanvasProgramDark() throws { try canvasProgram("dark") }
    /// Canvas in the mode switch: the sidebar lists programs and workflows (iPad: the Canvas page beside it).
    @MainActor func testCanvasModeLight() throws {
        try page("canvasmode", "light", ["-sideMode", "canvas"]) { $0.buttons["side-canvas-prog:s2:triage"] }
    }
    /// A program block's inspector: the wire picker on "input", its last value, Remove block.
    @MainActor func testCanvasBlockLight() throws {
        try page("canvasblock", "light", ["-openPage", "canvas"]) { app in
            let row = app.buttons["canvas-prog:s2:triage"]
            if row.waitForExistence(timeout: 12) { row.tap() }
            let block = app.buttons["block-sorted"]
            if block.waitForExistence(timeout: 8) { block.tap() }
            return app.buttons["block-remove"]
        }
    }

    /// A workflow of yours, its agent step open: label, model, agent, prompt.
    @MainActor func testCanvasStepLight() throws {
        try page("canvasstep", "light", ["-openPage", "canvas"]) { app in
            let row = app.buttons["canvas-wf:nightly-notes"]
            if row.waitForExistence(timeout: 12) { row.tap() }
            let step = app.buttons["step-w2"]
            if step.waitForExistence(timeout: 8) { step.tap() }
            // a text field's value is not its label: wait on the model menu's word
            return Self.text(app, "Sonnet 5.5")
        }
    }

    /// A program with Select on and two blocks picked: Copy 2, Delete 2, Done.
    @MainActor func testCanvasMultiLight() throws {
        try page("canvasmulti", "light", ["-openPage", "canvas"]) { app in
            let row = app.buttons["canvas-prog:s2:triage"]
            if row.waitForExistence(timeout: 12) { row.tap() }
            let select = app.buttons["canvas-select"]
            if select.waitForExistence(timeout: 8) { select.tap() }
            for id in ["block-issues", "block-sorted"] {
                let b = app.buttons[id]
                if b.waitForExistence(timeout: 5) { b.tap() }
            }
            return Self.text(app, "2 blocks picked")
        }
    }

    @MainActor
    private func canvasProgram(_ appearance: String) throws {
        try page("canvasprogram", appearance, ["-openPage", "canvas"]) { app in
            let row = app.buttons["canvas-prog:s2:triage"]
            if row.waitForExistence(timeout: 12) { row.tap() }
            return Self.text(app, "3 high, 9 low")
        }
    }
    /// A library workflow opens read only with Duplicate, which makes it yours to edit.
    @MainActor func testCanvasLibraryLight() throws {
        try page("canvaslibrary", "light", ["-openPage", "canvas"]) { app in
            let row = app.buttons["canvas-wf:bug-hunt"]
            for _ in 0..<3 where !(row.exists && row.isHittable) { app.swipeUp() }
            if row.waitForExistence(timeout: 12) { row.tap() }
            let dup = app.buttons["workflow-duplicate"]
            if dup.waitForExistence(timeout: 8) { dup.tap() }
            return Self.text(app, "Duplicated. The copy is yours to edit.")
        }
    }
    @MainActor func testCanvasRunDark() throws { try canvasRun("dark") }
    @MainActor func testCanvasRunLight() throws { try canvasRun("light") }

    /// Canvas, then the review-changes run: its blocks under phase headers.
    @MainActor
    private func canvasRun(_ appearance: String) throws {
        try page("canvasrun", appearance, ["-openPage", "canvas"]) { app in
            let row = app.buttons["canvas-run:wfr_review"]
            if row.waitForExistence(timeout: 12) { row.tap() }
            return Self.text(app, "Refute each finding")
        }
    }

    @MainActor func testMemoryMapLight() throws { try memoryMap("light") }
    @MainActor func testMemoryMapDark() throws { try memoryMap("dark") }
    /// Memory, then Import: the projects on the hub and a running batch.
    @MainActor func testMemoryImportLight() throws {
        try page("memoryimport", "light", ["-openPage", "memory"]) { app in
            let b = app.buttons["memory-import"]
            if b.waitForExistence(timeout: 12) { b.tap() }
            return Self.text(app, "fse-paper")
        }
    }
    @MainActor func testMemoryRingsLight() throws { try memoryMap("light", name: "memoryrings", view: "rings") }
    /// The 3D map (SceneKit clusters) with its time slider.
    @MainActor func testMemory3DLight() throws { try memoryMap("light", name: "memory3d", view: "3d") }
    @MainActor func testMemory3DDark() throws { try memoryMap("dark", name: "memory3d", view: "3d") }

    /// Memory, then its Map button: the tree (or the rings, with `view`).
    @MainActor
    private func memoryMap(_ appearance: String, name: String = "memorymap", view: String = "tree") throws {
        try page(name, appearance, ["-openPage", "memory", "-memoryMapView", view]) { app in
            let b = app.buttons["memory-map"]
            if b.waitForExistence(timeout: 12) { b.tap() }
            return Self.text(app, "7 items")
        }
    }

    @MainActor func testMeetingsLight() throws { try page("meetings", "light", ["-openPage", "meetings"]) { Self.text($0, "Capstone sync") } }
    @MainActor func testMeetingsDark() throws { try page("meetings", "dark", ["-openPage", "meetings"]) { Self.text($0, "Capstone sync") } }
    /// A ready meeting's prep: the new-draft banner, then Compare with Mine and New.
    @MainActor func testMeetingPrepLight() throws {
        try page("meetingprep", "light", ["-openPage", "meetings"]) { app in
            let row = Self.text(app, "Capstone sync")
            if row.waitForExistence(timeout: 12) { row.tap() }
            let compare = app.buttons["prep-compare"]
            if compare.waitForExistence(timeout: 10) { compare.tap() }
            return Self.text(app, "Keep mine")
        }
    }
    /// A live meeting another app listens to: its answers, the newest still streaming, and Answer now.
    @MainActor func testMeetingLiveLight() throws {
        try page("meetinglive", "light", ["-openPage", "meetings"]) { app in
            let row = Self.listRow(app, "Standup with Maya")
            if row.waitForExistence(timeout: 12) { row.tap() }
            return Self.text(app, "Is the demo ready for Friday?")
        }
    }
    @MainActor func testMeetingLiveDark() throws {
        try page("meetinglive", "dark", ["-openPage", "meetings"]) { app in
            let row = Self.listRow(app, "Standup with Maya")
            if row.waitForExistence(timeout: 12) { row.tap() }
            return Self.text(app, "Is the demo ready for Friday?")
        }
    }
    /// The Steering tab: presets, the text, answer length, Answers from.
    @MainActor func testMeetingSteeringLight() throws {
        try page("meetingsteering", "light", ["-openPage", "meetings"]) { app in
            let row = Self.text(app, "Capstone sync")
            if row.waitForExistence(timeout: 12) { row.tap() }
            let tab = app.buttons["meeting-tab-Steering"]
            if tab.waitForExistence(timeout: 10) { tab.tap() }
            return app.buttons["steering-save"]
        }
    }
    /// An ended meeting's page: the notes as sections, the answer with its timings, the transcript, the file.
    @MainActor func testMeetingDetailLight() throws { try meetingDetail("light") }
    @MainActor func testMeetingDetailDark() throws { try meetingDetail("dark") }
    @MainActor
    private func meetingDetail(_ appearance: String) throws {
        try page("meetingdetail", appearance, ["-openPage", "meetings"]) { app in
            let row = Self.text(app, "Lab meeting")
            for _ in 0..<4 where row.waitForExistence(timeout: 8) && !row.isHittable { app.swipeUp() }
            if row.exists { row.tap() }
            return Self.text(app, "My action items (1)")
        }
    }
    /// A scheduled meeting whose calendar event moved, on an offline device, then its Edit meeting form.
    @MainActor func testMeetingEditLight() throws {
        try page("meetingedit", "light", ["-openPage", "meetings"]) { app in
            let row = Self.text(app, "Capstone sync")
            if row.waitForExistence(timeout: 12) { row.tap() }
            _ = app.otherElements["meeting-moved"].waitForExistence(timeout: 10)
            let edit = app.buttons["meeting-edit"]
            if edit.waitForExistence(timeout: 6) { edit.tap() }
            return app.buttons["meeting-form-save"]
        }
    }
    /// The same meeting's page before the form: the moved event's Move / Keep and the offline line.
    @MainActor func testMeetingMovedLight() throws {
        try page("meetingmoved", "light", ["-openPage", "meetings"]) { app in
            let row = Self.text(app, "Capstone sync")
            if row.waitForExistence(timeout: 12) { row.tap() }
            return Self.text(app, "Move")
        }
    }
    @MainActor func testFriendsLight() throws { try page("friends", "light", ["-openPage", "friends"]) { Self.text($0, "Sam's hub") } }
    @MainActor func testFriendsDark() throws { try page("friends", "dark", ["-openPage", "friends"]) { Self.text($0, "Sam's hub") } }
    /// Friends: the line that friends cannot reach this hub (Tailscale), and Lee's new key with Confirm and Remove.
    @MainActor func testFriendKeyLight() throws {
        try page("friendkey", "light", ["-openPage", "friends"]) { app in
            let b = app.buttons["friend-confirm-key:f4"]
            for _ in 0..<4 where b.waitForExistence(timeout: 6) && !b.isHittable { app.swipeUp() }
            return b
        }
    }
    @MainActor func testFriendKeyDark() throws { try page("friendkey", "dark", ["-openPage", "friends"]) { $0.buttons["friend-confirm-key:f4"] } }
    /// Today scrolled to Travel: when to leave for the dentist, and a place the maps did not find.
    @MainActor func testLeaveByLight() throws {
        try page("leaveby", "light", ["-openPage", "today"]) { app in
            let row = Self.text(app, "Leave for Dentist at 18:00, 24 min by transit")
            for _ in 0..<8 where !(row.exists && row.isHittable) { app.swipeUp() }
            return row
        }
    }
    /// The Map three hours ago: the replay line with Back to live.
    @MainActor func testMapReplayLight() throws { try page("mapreplay", "light", ["-openPage", "map", "-mapReplay"]) { $0.buttons["map-live"] } }
    /// A shared project's page: notes, a memory, a chat, members, the repo's pull requests, settings.
    @MainActor func testSharedProjectLight() throws { try page("sharedproject", "light", ["-openPage", "friends", "-openProject", "sp1"]) { Self.text($0, "Demo plan") } }
    @MainActor func testSharedProjectDark() throws { try page("sharedproject", "dark", ["-openPage", "friends", "-openProject", "sp1"]) { Self.text($0, "Demo plan") } }
    /// Add a friend: by address, a link, and your hub's address setting.
    @MainActor func testAddFriendLight() throws {
        try page("addfriend", "light", ["-openPage", "friends"]) { app in
            let b = app.buttons["add-friend"]
            if b.waitForExistence(timeout: 12) { sleep(1); b.tap() }
            return app.textFields["friend-address"]
        }
    }
    @MainActor func testAssistantSettingsLight() throws { try page("assistantsettings", "light", ["-openPage", "assistant"]) { Self.text($0, "Never tell me about") } }
    @MainActor func testAssistantSettingsDark() throws { try page("assistantsettings", "dark", ["-openPage", "assistant"]) { Self.text($0, "Never tell me about") } }
    @MainActor func testCalMailLight() throws { try page("calmail", "light", ["-openPage", "calmail"]) { Self.text($0, "US Holidays") } }
    @MainActor func testCalMailDark() throws { try page("calmail", "dark", ["-openPage", "calmail"]) { Self.text($0, "US Holidays") } }
    /// Calendar and mail scrolled to Sign in with Google: the four switches and the button.
    @MainActor func testGoogleSignInLight() throws {
        try page("googlesignin", "light", ["-openPage", "calmail"]) { app in
            let b = app.buttons["google-signin"]
            _ = Self.text(app, "US Holidays").waitForExistence(timeout: 12)
            for _ in 0..<8 where !(b.exists && b.isHittable) { app.swipeUp() }
            return b
        }
    }
    /// MCP servers: an OAuth server that is not signed in has Connect.
    @MainActor func testMcpConnectLight() throws { try page("mcpconnect", "light", ["-openPage", "extensions", "-extTab", "mcp"]) { $0.buttons["mcp-connect-linear"] } }
    @MainActor func testSiteLoginsLight() throws { try page("sitelogins", "light", ["-openPage", "sitelogins"]) { Self.text($0, "default-cybe") } }
    @MainActor func testSiteLoginsDark() throws { try page("sitelogins", "dark", ["-openPage", "sitelogins"]) { Self.text($0, "default-cybe") } }
    @MainActor func testGatewayLight() throws { try page("gateway", "light", ["-openPage", "gateway"]) { Self.text($0, "MacBook Claude Code") } }
    @MainActor func testMemberDefaultsLight() throws { try page("memberdefaults", "light", ["-openPage", "memberdefaults"]) { Self.text($0, "Save what sessions learn") } }
    @MainActor func testBackupLight() throws { try page("backup", "light", ["-openPage", "backup"]) { Self.text($0, "Make the backup") } }
    @MainActor func testUpdatesLight() throws { try page("updates", "light", ["-openPage", "updates"]) { Self.text($0, "What is new in 0.4.112") } }
    @MainActor func testSttLight() throws { try page("stt", "light", ["-openPage", "meetingsettings"]) { Self.text($0, "Recommended") } }
    @MainActor func testMapsSettingsLight() throws { try page("mapssettings", "light", ["-openPage", "maps"]) { Self.text($0, "12 of 300 calls") } }
    @MainActor func testMapsSettingsDark() throws { try page("mapssettings", "dark", ["-openPage", "maps"]) { Self.text($0, "12 of 300 calls") } }
    @MainActor func testWebSearchLight() throws { try page("websearch", "light", ["-openPage", "websearch"]) { Self.text($0, "Out of credit") } }
    @MainActor func testWebSearchDark() throws { try page("websearch", "dark", ["-openPage", "websearch"]) { Self.text($0, "Out of credit") } }
    @MainActor func testAppsLight() throws { try page("apps", "light", ["-openPage", "apps"]) { Self.text($0, "chatgpt.com") } }
    @MainActor func testSharesLight() throws { try page("shares", "light", ["-openPage", "shares"]) { Self.text($0, "Fix flaky auth test") } }
    @MainActor func testShareOpenLight() throws { try page("shareopen", "light", ["-openPage", "shares", "-openShare", "rs2"]) { Self.text($0, "Continue as a fork") } }
    @MainActor func testSharesDark() throws { try page("shares", "dark", ["-openPage", "shares"]) { Self.text($0, "Fix flaky auth test") } }
    @MainActor func testSignedInLight() throws { try settingsAt("signedin", "light", "Pixel 8") }
    /// Settings scrolled to the GitHub, Logs and Browser rows (the last of the v0.4.112 hub rows).
    @MainActor func testHubRowsLight() throws { try settingsAt("hubrows", "light", "Profile folder") }
    @MainActor func testSecRolesLight() throws { try settingsAt("secroles", "light", "Use its own") }
    @MainActor func testRefusalOrderLight() throws { try settingsAt("refusalorder", "light", "Tried first: Z.ai on GLM.") }
    @MainActor func testPrivacyLight() throws { try settingsAt("privacy", "light", "Lock with Face ID") }
    @MainActor func testPrivacyDark() throws { try settingsAt("privacy", "dark", "Lock with Face ID") }
    @MainActor func testAppearanceLight() throws { try settingsAt("appearance", "light", "Live transcripts, answers") }
    @MainActor func testAppearanceDark() throws { try settingsAt("appearance", "dark", "Live transcripts, answers") }
    @MainActor func testNotifyDevicesLight() throws { try settingsAt("notifications", "light", "Chrome on macOS") }
    /// Sites and logins: engines with Install on the hub and the missing library, each profile's engine.
    @MainActor func testBrowserEnginesLight() throws { try page("browserengines", "light", ["-openPage", "sitelogins"]) { $0.buttons["Install on the hub"] } }
    /// Sites and logins scrolled to the hub's proxy: DataImpulse, Japan by default, and Test.
    @MainActor func testBrowserProxyLight() throws {
        try page("browserproxy", "light", ["-openPage", "sitelogins"]) { app in
            if app.buttons["Install on the hub"].waitForExistence(timeout: 12) { app.swipeUp(); app.swipeUp(); app.swipeUp() }
            return app.buttons["Test"]
        }
    }
    /// Remote access, Stable address picked: the saved token's domain and Set up conclave.dymnitguys.com.
    @MainActor func testRemoteStableLight() throws {
        try page("remotestable", "light", ["-openPage", "remote"]) { app in
            let row = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Stable address'")).firstMatch
            if row.waitForExistence(timeout: 12) { row.tap() }
            return app.buttons["Set up conclave.dymnitguys.com"]
        }
    }
    @MainActor func testAuditLight() throws { try page("audit", "light", ["-openPage", "audit"]) { Self.text($0, "Paired MacBook") } }
    @MainActor func testLimitFallbackLight() throws { try page("limitfallback", "light", ["-openPage", "limitfallback"]) { Self.text($0, "Use this list") } }
    @MainActor func testMoveToCodeLight() throws { try moveToCode("light") }
    @MainActor func testMoveToCodeDark() throws { try moveToCode("dark") }
    @MainActor func testSendFriendLight() throws { try sendFriend("light") }
    @MainActor func testSendFriendDark() throws { try sendFriend("dark") }
    /// Move to hub from s2's menu: what it copies, where, and the size line.
    @MainActor func testHubCopyLight() throws { try page("hubcopy", "light", ["-openChat", "s2", "-openHubCopy"]) { $0.buttons["Copy and move"] } }

    /// New session: the style, agent and model, where it runs, memory and the first message.
    @MainActor func testNewChatLight() throws { try page("newchat", "light", ["-openNewChat", "agent"]) { Self.text($0, "First message") } }
    @MainActor func testNewChatDark() throws { try page("newchat", "dark", ["-openNewChat", "agent"]) { Self.text($0, "First message") } }
    /// New session in the Jury style: the jurors and the judge.
    @MainActor func testNewChatJuryLight() throws { try page("newchatjury", "light", ["-openNewChat", "jury"]) { Self.text($0, "jurors:") } }
    /// Incognito on in a new chat: what is not kept, memory at Use only.
    @MainActor func testIncognitoLight() throws { try page("incognito", "light", ["-openNewChat", "chat", "-incognito"]) { Self.text($0, "Not kept") } }
    /// iPad with nothing open: the knot, "Good evening, Kai.", "2 need you" and the box.
    @MainActor func testGreetingLight() throws { try greeting("light") }
    @MainActor func testGreetingDark() throws { try greeting("dark") }

    /// Side by side: s2 and s3 as columns on iPad, each with its own bar and composer; rows on a phone.
    @MainActor func testSideBySideLight() throws { try page("sidebyside", "light", ["-openPage", "split"]) { Self.text($0, "Backup script for PBS") } }
    @MainActor func testSideBySideDark() throws { try page("sidebyside", "dark", ["-openPage", "split"]) { Self.text($0, "Backup script for PBS") } }

    /// Maps cards in s4: two coffee places, the route with leave-by, and the map picture.
    @MainActor func testMapsCardLight() throws { try page("mapscard", "light", ["-openChat", "s4"]) { Self.text($0, "Leave by 17:36") } }
    @MainActor func testMapsCardDark() throws { try page("mapscard", "dark", ["-openChat", "s4"]) { Self.text($0, "Leave by 17:36") } }

    /// s18: a browser screenshot as a thumbnail under its call, and the watch card of 7 bikes with Watch this daily.
    @MainActor func testWatchCardLight() throws { try page("watchcard", "light", ["-openChat", "s18"]) { $0.buttons["watch-daily"] } }
    @MainActor func testWatchCardDark() throws { try page("watchcard", "dark", ["-openChat", "s18"]) { $0.buttons["watch-daily"] } }

    /// s19: a folded stretch of work that ended in ShareFile of an .mp4: the contact sheet as a thumbnail, the reel as a file card under the fold.
    @MainActor func testChatFilesLight() throws { try page("chatfiles", "light", ["-openChat", "s19"]) { $0.buttons["file-card"] } }
    @MainActor func testChatFilesDark() throws { try page("chatfiles", "dark", ["-openChat", "s19"]) { $0.buttons["file-card"] } }

    /// s10: "Browser open on wholefoodsmarket.com" over the composer, and Watch with the page live.
    @MainActor func testBrowserLineLight() throws { try page("browserline", "light", ["-openChat", "s10"]) { $0.buttons["browser-live"] } }
    @MainActor func testBrowserLiveLight() throws { try page("browserlive", "light", ["-openChat", "s10", "-openBrowser"]) { Self.text($0, "Watching") } }
    @MainActor func testBrowserLiveDark() throws { try page("browserlive", "dark", ["-openChat", "s10", "-openBrowser"]) { Self.text($0, "Watching") } }

    /// s2's Preview: the login page live, the passkey button picked with a note, the console open.
    @MainActor func testCodePreviewLight() throws { try page("codepreview", "light", ["-openChat", "s2", "-emptyComposer", "-openPreview", "-previewPick"]) { $0.descendants(matching: .any)["pick-card"].firstMatch } }
    @MainActor func testCodePreviewDark() throws { try page("codepreview", "dark", ["-openChat", "s2", "-emptyComposer", "-openPreview", "-previewPick"]) { $0.descendants(matching: .any)["pick-card"].firstMatch } }

    /// s8: the SVG code block opened in the sandboxed preview.
    @MainActor func testPreviewLight() throws { try preview("light") }
    @MainActor func testPreviewDark() throws { try preview("dark") }
    @MainActor private func preview(_ appearance: String) throws {
        // diagrams off: the SVG stays a code block with its Preview button
        try page("preview", appearance, ["-openChat", "s8", "-diagrams", "NO"]) { app in
            let b = app.buttons["code-preview"]
            if b.waitForExistence(timeout: 12) { sleep(1); b.tap() }
            return app.staticTexts["Allow scripts"]
        }
    }

    /// sdg: a flowchart and a sequence diagram drawn from mermaid, and a broken one left as code with its line.
    @MainActor func testChatDiagramsLight() throws { try diagrams("light") }
    @MainActor func testChatDiagramsDark() throws { try diagrams("dark") }
    @MainActor private func diagrams(_ appearance: String) throws {
        try page("chatdiagrams", appearance, ["-openChat", "sdg", "-emptyComposer"]) { app in
            // mermaid draws offscreen after the chat opens: wait for both pictures and the failed one's line
            _ = app.buttons.matching(identifier: "diagram").element(boundBy: 1).waitForExistence(timeout: 30)
            return app.staticTexts["Could not draw this diagram"]
        }
    }

    @MainActor
    private func greeting(_ appearance: String) throws {
        let dir = try folder()
        guard prefix == "ipad", list("SHOT_APPEARANCES", "light,dark").contains(appearance) else { throw XCTSkip("not asked for") }
        try shoot(dir, "\(prefix)-greeting-\(appearance)", "landscape", appearance, ["-mockHub", "-sideMode", "chat"]) { Self.text($0, "Good ") }
    }

    /// Send to friend: Sam picked, then the review with what was taken out.
    @MainActor
    private func sendFriend(_ appearance: String) throws {
        try page("sendfriend", appearance, ["-openChat", "s1", "-openSend"]) { app in
            let sam = Self.text(app, "Sam's hub")
            if sam.waitForExistence(timeout: 12) { sleep(1); sam.tap() }
            let next = app.buttons["Next"]
            if next.waitForExistence(timeout: 4) { next.tap() }
            return Self.text(app, "A private path") // the "Taken out" header label is uppercased
        }
    }

    /// Usage scrolled until `text` is on screen.
    @MainActor
    private func usageAt(_ name: String, _ appearance: String, _ text: String) throws {
        try page(name, appearance, ["-openPage", "usage"]) { app in
            let row = Self.text(app, text)
            _ = Self.text(app, "Claude Max 20x").waitForExistence(timeout: 12)
            for _ in 0..<10 where !(row.exists && row.isHittable) { app.swipeUp() }
            return row
        }
    }

    /// Settings scrolled until `text` is on screen.
    @MainActor
    private func settingsAt(_ name: String, _ appearance: String, _ text: String) throws {
        try page(name, appearance, ["-openPage", "settings"]) { app in
            let row = Self.text(app, text)
            for _ in 0..<8 where !(row.exists && row.isHittable) { app.swipeUp() }
            return row
        }
    }

    /// A chat's menu, Move to Code: agent, device, folder, mode.
    @MainActor
    private func moveToCode(_ appearance: String) throws {
        try page("movecode", appearance, ["-openChat", "s1"]) { app in
            let b = app.buttons["session-menu"]
            if b.waitForExistence(timeout: 12) { sleep(1); b.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap() }
            let item = app.buttons["Move to Code"]
            if item.waitForExistence(timeout: 6) { item.tap() }
            return Self.text(app, "Keep this chat in Chats")
        }
    }

    @MainActor func testSlashLight() throws { try slash("light") }
    @MainActor func testSlashDark() throws { try slash("dark") }
    @MainActor func testCheckpointsLight() throws { try checkpoints("light") }
    @MainActor func testCheckpointsDark() throws { try checkpoints("dark") }

    /// "/" typed in the composer: /btw, then the hub's commands.
    @MainActor
    private func slash(_ appearance: String) throws {
        // an empty box, so "/" is the whole draft and the menu opens
        try page("slash", appearance, ["-openChat", "s7", "-emptyComposer"]) { app in
            let box = app.textViews["composer"]
            if box.waitForExistence(timeout: 12) { sleep(1); box.tap(); box.typeText("/") }
            let row = Self.text(app, "Use /compact")
            // the keyboard slides in and the composer rides up with it: let both settle before the shot
            if row.waitForExistence(timeout: 8) { sleep(2) }
            return row
        }
    }

    /// The session menu's Checkpoints, each with Restore files only.
    @MainActor
    private func checkpoints(_ appearance: String) throws {
        try page("checkpoints", appearance, ["-openChat", "s2"]) { app in
            let b = app.buttons["session-menu"]
            if b.waitForExistence(timeout: 12) { sleep(1); b.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap() }
            let item = app.buttons["Checkpoints"]
            if item.waitForExistence(timeout: 6) { item.tap() }
            return app.buttons["Restore files only"].firstMatch
        }
    }

    /// Any element whose label holds `s`: a row's title may be a Button's label, not a StaticText.
    @MainActor private static func text(_ app: XCUIApplication, _ s: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", s)).firstMatch
    }
    /// A meeting row on the page, not the sidebar's Meetings row ("Meetings, <live title> listening").
    @MainActor private static func listRow(_ app: XCUIApplication, _ s: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@ AND identifier != 'nav-meetings'", s)).firstMatch
    }

    /// Search with "passkey": the title hit, then the message hits.
    @MainActor
    private func search(_ appearance: String) throws {
        try page("search", appearance, ["-openPage", "search"]) { app in
            let field = app.textFields["search-field"]
            if field.waitForExistence(timeout: 12) { field.tap(); field.typeText("passkey") }
            return Self.text(app, "Move auth middleware to jose")
        }
    }

    /// New session in Code: computer, Recent folders, agent.
    @MainActor
    private func newSession(_ appearance: String) throws {
        try page("newsession", appearance, ["-sideMode", "code"]) { app in
            let b = app.buttons["nav-new"]
            if b.waitForExistence(timeout: 12) { sleep(1); b.tap() }
            return app.staticTexts["Recent"]
        }
    }

    /// The chat's "…" menu: Rename, Pin, Fork, Model, Archive, Delete.
    @MainActor
    private func sessionMenu(_ appearance: String) throws {
        try page("sessionmenu", appearance, ["-openChat", "s1"]) { app in
            let b = app.buttons["session-menu"]
            // a toolbar Menu refuses the AX scroll-to-visible of tap(); a coordinate tap opens it
            if b.waitForExistence(timeout: 12) { sleep(1); b.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap() }
            return app.buttons["Fork"]
        }
    }

    @MainActor
    private func account(_ appearance: String) throws {
        try page("account", appearance, prefix == "ipad" ? ["-openChat", "s1"] : []) { app in
            let row = app.buttons["account"]
            if row.waitForExistence(timeout: 12) { sleep(1); row.tap() }
            return app.buttons["Sign out"]
        }
    }

    @MainActor
    private func mode(_ name: String, _ appearance: String) throws {
        guard prefix == "ipad" else { throw XCTSkip("iPad only") }
        // the mode as a launch argument, not a tap: a tap would be saved and every later shot would open in it
        try page(name.lowercased(), appearance, ["-openChat", name == "Code" ? "s2" : "a1", "-sideMode", name.lowercased()]) { app in
            // the row's Button label now carries its state too ("…, resumes Thu"), so wait on the title text
            name == "Code" ? app.staticTexts["Kener status page theme"] : app.staticTexts["History"]
        }
    }

    /// Waits for an element, then taps it; a missing one is left for `ready` to report.
    @MainActor
    private static func tap(_ e: XCUIElement) { if e.waitForExistence(timeout: 10) { e.tap() } }

    @MainActor
    private func reviewDesk(_ appearance: String) throws {
        try page("reviewdesk", appearance, ["-openChat", "h2"]) { app in
            Self.tap(app.buttons["desk-item-f:f1"])
            return app.buttons["Show in chat"]
        }
    }

    @MainActor
    private func reviewGraph(_ appearance: String) throws {
        try page("reviewgraph", appearance, ["-openChat", "h2"]) { app in
            Self.tap(app.buttons["desk-view-Map"])
            return app.descendants(matching: .any)["Evidence map"]
        }
    }

    @MainActor
    private func reviewSplit(_ appearance: String) throws {
        guard prefix == "ipad" else { throw XCTSkip("iPad only") }
        try page("reviewsplit", appearance, ["-openChat", "h2"]) { app in
            Self.tap(app.buttons["review-switch-Side by side"])
            Self.tap(app.buttons["desk-item-f:f1"])
            return app.buttons["Show in chat"]
        }
    }

    /// The Security desk page; `tab` picks a view, else `row` is opened in All findings.
    @MainActor
    private func securityDesk(_ name: String, _ appearance: String, _ tab: String?, row: String = "f1",
                              ready: (XCUIApplication) -> XCUIElement) throws {
        try page(name, appearance, ["-openPage", "security"]) { app in
            Self.tap(app.buttons["security-view-" + (tab ?? "All findings")])
            if tab == nil { Self.tap(app.buttons["review-row-" + row]) }
            return ready(app)
        }
    }

    /// Acme Invoices (or `id`) on one of its tabs; nil stays on Overview.
    @MainActor
    private func project(_ name: String, _ appearance: String, _ tab: String?, id: String = "prj1", ready: (XCUIApplication) -> XCUIElement) throws {
        try page(name, appearance, ["-openPage", "security"]) { app in
            Self.tap(app.buttons["project-" + id])
            if let tab { Self.tap(app.buttons["project-tab-" + tab]) }
            return ready(app)
        }
    }

    @MainActor
    private func projectNew(_ appearance: String) throws {
        try page("projectnew", appearance, ["-openPage", "security"]) { app in
            Self.tap(app.buttons["project-new"])
            return app.textFields["project-name"]
        }
    }

    @MainActor
    private func projectFinding(_ name: String, _ appearance: String, ready: (XCUIApplication) -> XCUIElement) throws {
        try project(name, appearance, "Findings") { app in
            Self.tap(app.buttons["review-row-pf1"])
            return ready(app)
        }
    }

    @MainActor
    private func projectTests(_ appearance: String) throws {
        try project("projecttests", appearance, "Endpoints") { app in
            Self.tap(app.buttons["endpoint-GET /api/invoices/{id}"])
            return app.staticTexts["as tenant-b, 3h"]
        }
    }

    @MainActor
    private func bugs(_ name: String, _ appearance: String, _ args: [String] = [], ready: (XCUIApplication) -> XCUIElement) throws {
        try page(name, appearance, ["-sideMode", "security", "-openPage", "bugs"] + args, ready: ready)
    }

    @MainActor
    private func bugOpen(_ appearance: String) throws {
        try bugs("bugopen", appearance) { app in
            Self.tap(app.buttons["bug-d3"])
            return app.descendants(matching: .any)["bug-link"].firstMatch
        }
    }

    @MainActor
    private func projectBug(_ appearance: String) throws {
        try project("projectbug", appearance, "Bugs") { app in
            Self.tap(app.buttons["bug-bug1"])
            return app.staticTexts["Retests"]
        }
    }

    @MainActor
    private func projectLogin(_ appearance: String) throws {
        try project("projectlogin", appearance, "Setup") { app in
            Self.tap(app.buttons["login-edit-viewer"])
            return app.secureTextFields["login-password"]
        }
    }

    /// Types a note on `row` and saves it.
    @MainActor
    private func reviewNote(_ name: String, _ row: String, ready: (XCUIApplication) -> XCUIElement) throws {
        try securityDesk(name, "light", nil, row: row) { app in
            let notes = app.descendants(matching: .any)["review-notes"].firstMatch
            if notes.waitForExistence(timeout: 10) {
                notes.tap()
                app.typeText(" Checked again on the fixed build.")
            }
            Self.tap(app.buttons["Save notes"])
            return ready(app)
        }
    }

    /// A screen of phase 4: iPad landscape in light and dark, iPhone portrait in light only.
    @MainActor
    private func page(_ name: String, _ appearance: String, _ args: [String], ready: (XCUIApplication) -> XCUIElement) throws {
        let dir = try folder()
        guard list("SHOT_APPEARANCES", "light,dark").contains(appearance), prefix == "ipad" || appearance == "light" else { throw XCTSkip("not asked for") }
        try shoot(dir, "\(prefix)-\(name)-\(appearance)", prefix == "ipad" ? "landscape" : "portrait", appearance, ["-mockHub"] + args, ready: ready)
    }

    /// The media viewer, opened by a tap on the picture at the chat's end.
    /// `-scrollTo m4`: on a phone the approval and question cards push m4 (the picture) off screen,
    /// and the lazy transcript never builds a row that far up, so there is nothing to tap.
    @MainActor
    private func viewer(_ appearance: String) throws {
        try page("viewer", appearance, ["-openChat", "s1", "-scrollTo", "m4"]) { app in
            let pic = app.buttons.matching(identifier: "picture").firstMatch
            // on a phone the scroll can still land on the lazy stack's estimate below m4 (run 49543647984):
            // drag the transcript down a little at a time until the picture's row is built
            if !pic.waitForExistence(timeout: 10) {
                for _ in 0..<5 where !pic.exists { app.swipeDown(velocity: .slow); sleep(1) }
            }
            if pic.exists { sleep(1); pic.tap() }
            return app.buttons["Save to Photos"]
        }
    }

    /// Devices, then Pair a device: the QR code, the code and its countdown.
    @MainActor
    private func pair(_ appearance: String) throws {
        try page("pair", appearance, ["-openPage", "devices"]) { app in
            let b = app.buttons["pair-device"]
            if b.waitForExistence(timeout: 12) { b.tap() }
            return app.staticTexts["K7QM-4XPD"]
        }
    }

    /// The chat list with no chat open: on iPhone the drawer, as Android's side panel.
    @MainActor func testDrawerLight() throws { try drawer("light") }
    @MainActor func testDrawerDark() throws { try drawer("dark") }

    /// The first screen, with no hub paired (the simulator's keychain is empty).
    @MainActor func testConnectLight() throws { try connect("light") }
    @MainActor func testConnectDark() throws { try connect("dark") }

    /// Connect's Join sheet on an invite link for Maya (nothing paired, the mock hub behind the link).
    @MainActor func testInviteLight() throws {
        let dir = try folder()
        guard list("SHOT_APPEARANCES", "light,dark").contains("light") else { throw XCTSkip("not asked for") }
        try shoot(dir, "\(prefix)-invite-light", "portrait", "light", ["-mockInvite", "-invite", "https://hub.mock.test/invite/k3x9"]) { $0.staticTexts["Join conclave"] }
    }

    /// Inbox under All: the import offer card and From friends (Ria's request, Sam's share and notes, Maya's project invite).
    /// They sit above the approvals, so no scroll: two swipes put them off screen on iPhone (run 47671320187).
    @MainActor func testInboxFriendsLight() throws {
        try page("inboxfriends", "light", ["-openPage", "inbox"]) { $0.buttons["friend-accept-request:f1"] }
    }

    /// First-run setup over the mock hub: the Welcome screen, then the Hub step.
    @MainActor func testSetupLight() throws { try page("setup", "light", ["-setup"]) { $0.buttons["setup-start"] } }
    @MainActor func testSetupDark() throws { try page("setup", "dark", ["-setup"]) { $0.buttons["setup-start"] } }
    @MainActor func testSetupHubLight() throws {
        try page("setuphub", "light", ["-setup"]) { app in
            let b = app.buttons["setup-start"]
            if b.waitForExistence(timeout: 12) { b.tap() }
            return app.textFields["setup-name"]
        }
    }

    @MainActor
    private func chat(_ orientation: String, _ appearance: String) throws {
        let dir = try folder()
        guard list("SHOT_ORIENTATIONS", "landscape,portrait").contains(orientation),
              list("SHOT_APPEARANCES", "light,dark").contains(appearance) else { throw XCTSkip("not asked for") }
        // the last things the transcript draws: the approval and question cards from the mock hub
        try shoot(dir, "\(prefix)-\(orientation)-\(appearance)", orientation, appearance, ["-mockHub", "-openChat", "s1"]) { $0.buttons["Allow once"] }
    }

    @MainActor
    private func picker(_ appearance: String) throws {
        let dir = try folder()
        guard prefix == "ipad", list("SHOT_ORIENTATIONS", "landscape,portrait").contains("landscape"),
              list("SHOT_APPEARANCES", "light,dark").contains(appearance) else { throw XCTSkip("not asked for") }
        try shoot(dir, "\(prefix)-picker-\(appearance)", "landscape", appearance, ["-mockHub", "-openChat", "s1"]) { app in
            let chip = app.buttons["Model"]
            if chip.waitForExistence(timeout: 10) { chip.tap() }
            return app.staticTexts["OpenAI"]
        }
    }

    @MainActor
    private func drawer(_ appearance: String) throws {
        let dir = try folder()
        guard prefix == "iphone", list("SHOT_APPEARANCES", "light,dark").contains(appearance) else { throw XCTSkip("not asked for") }
        try shoot(dir, "\(prefix)-drawer-\(appearance)", "portrait", appearance, ["-mockHub"]) { $0.buttons["New chat"] }
    }

    @MainActor
    private func connect(_ appearance: String) throws {
        let dir = try folder()
        guard env["SHOT_CONNECT"] == "1", list("SHOT_APPEARANCES", "light,dark").contains(appearance) else { throw XCTSkip("not asked for") }
        try shoot(dir, "\(prefix)-connect-\(appearance)", "portrait", appearance, []) { $0.staticTexts["Connect to your hub"] }
    }

    private var prefix: String { env["SHOT_PREFIX"] ?? "ipad" }
    private func list(_ key: String, _ fallback: String) -> [String] { (env[key] ?? fallback).split(separator: ",").map(String.init) }

    private func folder() throws -> String {
        guard let dir = env["SHOTS"] else { throw XCTSkip("SHOTS is not set") }
        return dir
    }

    /// Launches, waits at most 15 s for `ready`, then writes NAME.png and NAME.txt (element frames,
    /// to check layout in CI without a Mac). On a miss: fail-NAME.png and an attachment, then fail.
    @MainActor
    private func shoot(_ dir: String, _ name: String, _ orientation: String, _ appearance: String,
                       _ args: [String], ready: (XCUIApplication) -> XCUIElement) throws {
        XCUIDevice.shared.appearance = appearance == "dark" ? .dark : .light
        XCUIDevice.shared.orientation = orientation == "landscape" ? .landscapeLeft : .portrait
        let app = XCUIApplication()
        app.launchArguments = args + ["-appearance", appearance]
        app.launch()
        let folder = URL(fileURLWithPath: dir)
        guard ready(app).waitForExistence(timeout: 15) else {
            let screen = XCUIScreen.main.screenshot()
            let shot = XCTAttachment(screenshot: screen)
            shot.name = "fail-\(name)"
            shot.lifetime = .keepAlways
            add(shot)
            add(XCTAttachment(string: app.debugDescription))
            // also in the shots artifact, which is easier to open than the xcresult: the picture and
            // the element tree (frames, values) at the moment it gave up
            try? Self.upright(screen.image).write(to: folder.appendingPathComponent("fail-\(name).png"))
            try? app.debugDescription.write(to: folder.appendingPathComponent("fail-\(name).txt"), atomically: true, encoding: .utf8)
            XCTFail("\(name): what it waits for did not show in 15 s")
            return
        }
        sleep(2)
        try Self.upright(XCUIScreen.main.screenshot().image).write(to: folder.appendingPathComponent("\(name).png"))
        try app.debugDescription.write(to: folder.appendingPathComponent("\(name).txt"), atomically: true, encoding: .utf8)
    }

    /// The screen's pixels stay portrait with an EXIF turn; drawing applies it, so a landscape shot is landscape.
    private static func upright(_ image: UIImage) -> Data {
        let format = UIGraphicsImageRendererFormat()
        format.scale = image.scale
        return UIGraphicsImageRenderer(size: image.size, format: format).pngData { _ in image.draw(at: .zero) }
    }
}
