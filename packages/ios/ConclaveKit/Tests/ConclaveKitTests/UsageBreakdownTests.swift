import Foundation
import Testing
@testable import ConclaveKit

// The web's BySource, ByPurpose, AutoSwitches and test/usage-recap.test.ts, on iOS.
struct UsageBreakdownTests {
    @Test func purposesMergeJuriesAndDebates() {
        let rows = [
            UsageBucket(key: "jury", costUsd: 1, calls: 2),
            UsageBucket(key: "debate", costUsd: 2, calls: 3),
            UsageBucket(key: "", costUsd: 5, calls: 10),
            UsageBucket(key: "title", costUsd: 0, apiValueUsd: 0.4, calls: 4),
            UsageBucket(key: "memory"),
        ]
        let out = UsageBreakdown.purposes(rows)
        #expect(out.map(\.label) == ["Session turns", "Juries and debates", "Titles"])
        #expect(out[1].bucket.calls == 5)
        #expect(out[1].bucket.costUsd == 3)
        #expect(UsageBreakdown.source("gateway").name == "Gateway")
        #expect(UsageBreakdown.source("ollama").name == "Ollama")
        #expect(UsageBreakdown.source("ollama").help == nil)
    }

    @Test func autoSwitchesInRangeNewestFirst() {
        var s = Session(id: "s1")
        s.meta = ["autoSwitches": .array([
            .object(["at": .number(1000), "from": .string("anthropic/claude-opus-5-5"), "to": .string("openai/gpt-5.5"), "estimateUsd": .number(0.04), "paid": .bool(true)]),
            .object(["at": .number(5000), "from": .string("openai/gpt-5.5"), "to": .string("claude-code/default")]),
            .object(["at": .number(99_000), "from": .string("a/b"), "to": .string("c/d")]),
        ])]
        let out = UsageBreakdown.autoSwitches([s, Session(id: "s2")], from: 0, to: 10_000)
        #expect(out.map(\.at) == [5000, 1000])
        #expect(out[0].sessionId == "s1")
        #expect(UsageBreakdown.switchWords(out[0], now: 5000).title == "Claude Code (external harness) ← \(ModelRefs.displayName("openai/gpt-5.5"))")
        #expect(UsageBreakdown.switchWords(out[1], now: 1000 + 3 * 3_600_000).detail == "about $0.04, paid · 3h ago")
    }

    @Test func recapBucketsByLocalDayAndProvider() {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "UTC")!
        let now = Date(timeIntervalSince1970: 1_780_000_000)
        let today = Int64(cal.startOfDay(for: now).timeIntervalSince1970 * 1000)
        let day: Int64 = 86_400_000
        let records = [
            UsageRecord(ts: today + 1000, provider: "anthropic", costUsd: 0, apiValueUsd: 2),
            UsageRecord(ts: today - day + 5, provider: "openai", costUsd: 1),
            UsageRecord(ts: today - 2 * day, provider: "anthropic", costUsd: 0.5),
            UsageRecord(ts: today - 20 * day, provider: "zai", costUsd: 9),
        ]
        let r = UsageBreakdown.recap(records, now: now, calendar: cal)
        #expect(r.days.count == 14)
        #expect(r.providers.map(\.provider) == ["anthropic", "openai"])
        #expect(r.providers[0].spend[13] == 2)
        #expect(r.providers[0].spend[11] == 0.5)
        #expect(r.providers[0].totalCalls == 2)
        #expect(r.providers[1].calls[12] == 1)
        #expect(!r.truncated)
    }
}
