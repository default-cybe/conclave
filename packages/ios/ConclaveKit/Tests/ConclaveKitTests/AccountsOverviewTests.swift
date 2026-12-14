import Foundation
import Testing
@testable import ConclaveKit

// Settings > Accounts on iPad (web settings/accounts/AccountsPage.tsx): the overview answer, saved
// resets, CLIProxyAPI updates, Find new models, Add model by hand and model API keys.
struct AccountsOverviewTests {
    let now: Int64 = 1_765_000_000_000

    @Test func overviewDecodes() throws {
        let json = #"{"summary":{"ready":2,"limited":1,"attention":1},"accounts":{"management":true,"accounts":[{"id":"sub:w","kind":"subscription","vendor":"openai","resets":{"how":"api","available":2,"credits":[{"id":"c1","expiresAt":1765100000000}],"auto":false},"cooldowns":[{"model":"gpt-6","reason":"429","until":1765000600000}],"windows":[{"name":"5h","usedPercent":40},{"name":"requests / min","kind":"rate","usedPercent":3}]}],"routes":[]},"cliproxy":{"mode":"builtin","state":"on","version":"6.9.3","updater":{"channel":"off","candidate":{"tag":"v6.9.4"},"canRollback":true},"plugins":[]},"providerKeys":[{"provider":"openai","name":"OpenAI","keys":[{"last4":"a1b2","status":"cooloff","until":1765000600000}]}],"apiKeys":[{"id":"k1","name":"n8n","kind":"owner","paused":true,"maxRequests":500,"usedRequests":12}],"alerts":[{"key":"x","reason":"tos","title":"Blocked by its terms","since":1}]}"#
        let o = try JSONDecoder().decode(AccountsOverview.self, from: Data(json.utf8))
        #expect(AccountWords.summaryLine(o.summary) == "2 ready · 1 limited · 1 needs attention")
        #expect(AccountWords.cliproxyLine(try #require(o.cliproxy)) == "CLIProxyAPI 6.9.3, v6.9.4 ready")
        let a = try #require(o.accounts.accounts.first)
        #expect(a.resets?.available == 2 && a.cooldowns.first?.model == "gpt-6")
        #expect(AccountWords.rowWindows(a.windows).map(\.name) == ["5h"])
        #expect(o.providerKeys.first?.keys.first?.status == "cooloff")
        #expect(o.apiKeys?.first?.paused == true && o.alerts.first?.reason == "tos")
        // a member's overview has no CLIProxyAPI and no API keys
        let m = try JSONDecoder().decode(AccountsOverview.self, from: Data(#"{"summary":{"ready":1,"limited":0,"attention":0},"accounts":{"accounts":[],"routes":[]},"providerKeys":[],"alerts":[]}"#.utf8))
        #expect(m.cliproxy == nil && m.apiKeys == nil && AccountWords.summaryLine(m.summary) == "1 ready")
    }

    @Test func resetLine() {
        var r = AccountResets(how: "api", available: 2, credits: [.init(id: "c1", title: nil, expiresAt: now + 30 * 86_400_000)])
        let l = AccountWords.resetLine(r, now: now)
        #expect(l?.text.hasPrefix("2 saved resets, first expires ") == true && l?.use == true && l?.warn == false)
        r.available = 0
        r.credits = []
        #expect(AccountWords.resetLine(r, now: now)?.text == "No saved resets" && AccountWords.resetLine(r, now: now)?.use == false)
        r.error = "ChatGPT said no"
        #expect(AccountWords.resetLine(r, now: now)?.warn == true)
        #expect(AccountWords.resetLine(AccountResets(how: "none"), now: now) == nil)
        #expect(AccountWords.resetCode("no_credit") == "none left")
    }

    @Test func manualModelChecks() {
        let s = ModelExtras(extras: [], existingIds: ["glm-5"], templates: [ModelExtra(id: "glm-5", vendor: "zai", contextWindow: 200_000, reasoning: true)])
        #expect(AccountWords.manualModelErrors(ModelExtra(id: "glm-5.1", vendor: "zai", like: "glm-5"), s).isEmpty)
        #expect(AccountWords.manualModelErrors(ModelExtra(id: "glm-5", vendor: "zai", like: "glm-5"), s)["id"] != nil)
        #expect(AccountWords.manualModelErrors(ModelExtra(id: "/bad", vendor: "zai", like: "glm-5"), s)["id"] != nil)
        #expect(AccountWords.manualModelErrors(ModelExtra(id: "x", vendor: "zai", like: "glm-5", contextWindow: 300_000), s)["contextWindow"] != nil)
        #expect(AccountWords.manualModelErrors(ModelExtra(id: "x", vendor: "zai", like: "glm-5", vision: true), s)["flags"] != nil)
        #expect(AccountWords.manualModelErrors(ModelExtra(id: "x", vendor: "openai", like: "glm-5"), s)["vendor"] != nil)
    }

    /// Vision on from a vision template, then a template without it: the hidden toggle must not block Add.
    @Test func switchingTemplatesResetsFlags() {
        let s = ModelExtras(extras: [], existingIds: [], templates: [ModelExtra(id: "glm-5v", vendor: "zai", contextWindow: 64_000, vision: true), ModelExtra(id: "glm-5", vendor: "zai", contextWindow: 200_000, reasoning: true)])
        var m = AccountWords.choosing(ModelExtra(id: "x", vendor: "zai"), like: "glm-5v", templates: s.templates)
        #expect(m.vision == true)
        m = AccountWords.choosing(m, like: "glm-5", templates: s.templates)
        #expect(m.vision == false && m.reasoning == true && AccountWords.manualModelErrors(m, s).isEmpty)
        m = AccountWords.choosing(m, vendor: "openai", templates: s.templates)
        #expect(m.like == nil && m.vision == nil && m.reasoning == nil)
    }

    @Test func apiKeyBody() throws {
        // a trailing space from a paste still counts
        let b = try #require(GatewayWords.apiKeyBody(name: " n8n ", models: "a, b", days: "2 ", net: "both", period: "week", requests: " 500", tokens: "", share: "150", now: now).body)
        #expect(b["name"] == .string("n8n") && b["kind"] == .string("owner"))
        #expect(b["models"] == .array([.string("a"), .string("b")]))
        #expect(b["network"] == .array([.string("tailscale"), .string("lan")]))
        #expect(b["expires"] == .number(Double(now + 2 * 86_400_000)))
        #expect(b["budget"] == .object(["period": .string("week"), "maxRequests": .number(500), "maxWindowShare": .number(1)]))
        let open = try #require(GatewayWords.apiKeyBody(name: "x", models: "", days: "", net: "any", period: "day", requests: "", tokens: "", share: "", now: now).body)
        #expect(open["models"] == nil && open["expires"] == .null && open["network"] == .array([.string("any")]))
    }

    /// "1,000" or "30 days" never makes a key with no cap or no expiry; a huge number never overflows.
    @Test func apiKeyBodyRefusesBadNumbers() {
        func problem(days: String = "", requests: String = "", tokens: String = "", share: String = "") -> String? {
            GatewayWords.apiKeyBody(name: "x", models: "", days: days, net: "any", period: "day", requests: requests, tokens: tokens, share: share, now: now).problem
        }
        #expect(problem(requests: "1,000") != nil)
        #expect(problem(tokens: "40k") != nil)
        #expect(problem(days: "30 days") != nil)
        #expect(problem(days: "0") != nil)
        #expect(problem(days: "3651") != nil)
        #expect(problem(days: "9223372036854775807") != nil)
        #expect(problem(share: "-5") != nil)
        #expect(problem(days: "3650", requests: "1000", tokens: "0") == nil)
    }

    @Test func clientRoutes() async throws {
        let hub = MockHub()
        let c = hub.client()
        hub.enqueue(#"{"summary":{"ready":0,"limited":0,"attention":0},"accounts":{"accounts":[],"routes":[]},"providerKeys":[],"alerts":[]}"#)
        _ = try await c.accountsOverview()
        #expect(hub.take()?.path == "/api/accounts/overview")
        hub.enqueue(#"{"checked":[{"account":"a","label":"A","ok":false}],"skipped":2}"#)
        let h = try await c.checkAccountHealth()
        #expect(h.checked.count == 1 && h.skipped == 2 && hub.take()?.path == "/api/accounts/health")
        hub.enqueue(#"{"accounts":[],"routes":[]}"#)
        _ = try await c.useAccountReset("sub:w", credit: "c1")
        let r = try #require(hub.take())
        #expect(r.path == "/api/accounts/sub:w/reset" && r.json == .object(["creditId": .string("c1")]))
        hub.enqueue(#"{"mode":"builtin","state":"on"}"#)
        _ = try await c.updateSubscriptions(tag: "v6.9.4")
        let u = try #require(hub.take())
        #expect(u.path == "/api/cliproxy/update" && u.json == .object(["tag": .string("v6.9.4")]))
        hub.enqueue(#"{"channel":"stable","trusted":true}"#)
        #expect(try await c.setCpaChannel(auto: true).auto)
        #expect(hub.take()?.json == .object(["channel": .string("stable"), "trust": .bool(true)]))
        hub.enqueue(#"{"confirm":{"tag":"v7.0.0","major":true,"why":["new major version"]}}"#)
        let conf = try await c.updateCpaForModel("gpt-6.4")
        #expect(conf?.major == true && conf?.why == ["new major version"] && hub.take()?.path == "/api/models/discover/gpt-6.4/update")
        hub.enqueue(#"{"ok":true}"#)
        #expect(try await c.updateCpaForModel("gpt-6.4", confirm: true) == nil)
        #expect(hub.take()?.json == .object(["confirm": .bool(true)]))
        hub.enqueue(#"{"running":false,"findings":[{"id":"m","probe":"catalog_gap","waiting":true}],"gone":["old"]}"#)
        let d = try await c.discoverModels()
        #expect(d.findings.first?.gap == true && d.findings.first?.waiting == true && d.gone == ["old"])
        _ = hub.take()
        hub.enqueue(#"{"extras":[],"existingIds":[],"templates":[]}"#)
        _ = try await c.removeModelExtra(vendor: "zai", id: "glm-5.1")
        let rm = try #require(hub.take())
        #expect(rm.method == "DELETE" && rm.path == "/api/subscriptions/models/extra/zai/glm-5.1")
        hub.enqueue(#"{"keys":[{"last4":"a1b2","status":"working"}]}"#)
        _ = try await c.editProviderKeys("openai", ["index": 0, "retry": true])
        let k = try #require(hub.take())
        #expect(k.method == "PATCH" && k.path == "/api/providers/openai/keys")
    }

    @Test func providerPickerAndAccess() {
        #expect(Providers.pickerIds(["openai/gpt-5", "zai/glm", "openai/o4"], chosen: ["x"], provider: "openai") == ["gpt-5", "o4", "x"])
        // turning one off from "all" lists the rest; turning it back on is "all" again ([])
        #expect(Providers.toggleModel("a", on: false, ids: ["a", "b"], chosen: []) == ["b"])
        #expect(Providers.toggleModel("a", on: true, ids: ["a", "b"], chosen: ["b"]) == [])
        #expect(Providers.accessWords(ProviderAccess(provider: "openai", source: "own"), now: 0).0 == "Your key")
        #expect(Providers.accessWords(ProviderAccess(provider: "openai", source: "hub", monthlyUsd: 5, spentUsd: 6), now: 0).0 == "Budget used")
        #expect(Providers.accessWords(ProviderAccess(provider: "openai"), now: 0).0 == "No access")
    }

    @Test func usageParity() {
        #expect(UsageWords.delta(125, 100) == "up 25% on the range before")
        #expect(UsageWords.delta(100, 100) == "same as before")
        #expect(UsageWords.delta(5, nil) == nil)
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "UTC")!
        let now = Date(timeIntervalSince1970: 1_765_700_000) // 2025-12-14 08:13 UTC
        let b = UsageRange.week.bounds(now: now, calendar: cal)
        #expect(b.to - b.from > 6 * 86_400_000 && b.prevTo == b.from - 1 && b.from - b.prevFrom == 7 * 86_400_000)
        var s = UsageSummary()
        s.byHour = [UsageBucket(key: "2025-12-14 07:00", calls: 3)]
        let today = UsageRange.today.bounds(now: now, calendar: cal)
        let hours = UsageBreakdown.slots(s, range: .today, from: today.from, to: today.to, calendar: cal)
        #expect(hours.count == 24 && hours[7].bucket.calls == 3 && hours[9].future && !hours[8].future)
        s.byDay = [UsageBucket(key: "2025-12-13", calls: 2)]
        let days = UsageBreakdown.slots(s, range: .week, from: b.from, to: b.to, calendar: cal)
        #expect(days.count == 7 && days[5].bucket.calls == 2 && days[6].bucket.calls == 0)
        var st = AccountsStatus(accounts: [PlanAccount(id: "a", vendor: "anthropic")])
        st.now = [.init(vendor: "anthropic", vendorName: "Claude"), .init(vendor: "openai", vendorName: "ChatGPT")]
        #expect(st.blockedLines(fallback: nil, now: 0) == ["No Claude plan can take a call. Calls wait for the reset."])
    }
}
