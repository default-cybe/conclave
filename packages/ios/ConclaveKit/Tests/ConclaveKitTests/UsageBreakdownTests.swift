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

// By model on plans (web UsagePage worth sort and cacheRate): $0 bills rank by value, then calls, with each row's cache read share.
struct UsageModelRowsTests {
    private func b(_ key: String, cost: Double = 0, value: Double? = nil, calls: Int64, input: Int64 = 0, read: Int64 = 0, write: Int64 = 0) -> UsageBucket {
        var x = UsageBucket(key: key, inputTokens: input, costUsd: cost, apiValueUsd: value, calls: calls)
        x.cacheReadTokens = read
        x.cacheWriteTokens = write
        return x
    }

    @Test func plansRankByValueThenCalls() {
        let rows = UsageWords.modelRows([
            b("billed", cost: 0.5, calls: 3),
            b("plan-big", value: 40, calls: 900),
            b("plan-busy", calls: 5000),
            b("plan-quiet", calls: 10),
            b("idle", calls: 0),
        ])
        // by bill alone "billed" came first and the plans kept their hub order
        #expect(rows.map(\.key) == ["plan-big", "billed", "plan-busy", "plan-quiet"])
        #expect(UsageWords.modelRows((0..<20).map { b("m\($0)", calls: Int64($0 + 1)) }).count == 12)
    }

    @Test func eachRowShowsItsCacheReadShare() {
        let r = b("gpt", calls: 4, input: 300, read: 600, write: 100)
        #expect(UsageWords.cacheShare(r) == 0.6)
        #expect(UsageWords.modelLine(r) == "4 calls, 300 in, 0 out, 60% read from cache")
        #expect(UsageWords.cacheShare(b("none", calls: 1)) == nil)
        #expect(UsageWords.modelLine(b("none", calls: 1)) == "1 calls, 0 in, 0 out")
    }
}
