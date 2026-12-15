import Testing
@testable import ConclaveKit

// web settings/app.tsx (Appearance, AuditSection csv), usage-fallback.tsx moveItem
struct SettingsWordsTests {
    @Test func textSizeAndDensitySteps() {
        #expect(AppearanceWords.textSteps("small") == -1)
        #expect(AppearanceWords.textSteps("larger") == 2)
        #expect(AppearanceWords.textSteps("odd") == 0)
        #expect(AppearanceWords.densitySteps("compact") == -1)
        #expect(AppearanceWords.densitySteps("comfortable") == 0)
    }

    @Test func reduceMotionThreeWay() {
        // only System reads the OS; Off moves even when iOS asks for less
        #expect(AppearanceWords.reduceMotion("system", system: true))
        #expect(!AppearanceWords.reduceMotion("system", system: false))
        #expect(AppearanceWords.reduceMotion("on", system: false))
        #expect(!AppearanceWords.reduceMotion("off", system: true))
        // the old Boolean: true is On, false is System, until a choice is stored
        #expect(AppearanceWords.motion(nil, legacy: true) == "on")
        #expect(AppearanceWords.motion(nil, legacy: false) == "system")
        #expect(AppearanceWords.motion("off", legacy: true) == "off")
        #expect(AppearanceWords.motion("odd", legacy: false) == "system")
    }

    @Test func auditFiltersAndCSV() {
        let rows = [
            AuditEntry(id: "1", ts: 0, sessionId: "s1", device: "d1", actor: "Kai · phone", action: "approve", detail: "Bash(\"ls\"), ok"),
            AuditEntry(id: "2", ts: 1000, sessionId: "s2", device: "d1", actor: "hub", action: "run", detail: "x"),
            AuditEntry(id: "3", ts: 2000, device: "d2", actor: "hub", action: "pair", detail: "y"),
        ]
        #expect(AuditLog.filter(rows, device: "d1", session: nil).map(\.id) == ["1", "2"])
        #expect(AuditLog.filter(rows, device: "d1", session: "s2").map(\.id) == ["2"])
        #expect(AuditLog.ids(rows, \.device) == ["d1", "d2"])
        #expect(AuditLog.actor("Kai · phone") == "Kai, phone")
        let csv = AuditLog.csv([rows[0]], session: { $0 ?? "" }, device: { $0 == "d1" ? "Mac" : "" })
        #expect(csv == "time,actor,action,detail,device,session\n1970-01-01T00:00:00.000Z,Kai · phone,approve,\"Bash(\"\"ls\"\"), ok\",Mac,s1")
    }

    @Test func moveStaysInsideTheList() {
        #expect(ListMove.move(["a", "b", "c"], 0, 1) == ["b", "a", "c"])
        #expect(ListMove.move(["a", "b"], 1, 2) == ["a", "b"])
        #expect(ListMove.move(["a", "b"], 0, -1) == ["a", "b"])
    }
}
