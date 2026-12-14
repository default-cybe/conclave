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

    @Test func apiKeyBody() {
        let b = GatewayWords.apiKeyBody(name: " n8n ", models: "a, b", days: 2, net: "both", period: "week", requests: 500, tokens: nil, share: 150, now: now)
        #expect(b["name"] == .string("n8n") && b["kind"] == .string("owner"))
        #expect(b["models"] == .array([.string("a"), .string("b")]))
        #expect(b["network"] == .array([.string("tailscale"), .string("lan")]))
        #expect(b["expires"] == .number(Double(now + 2 * 86_400_000)))
        #expect(b["budget"] == .object(["period": .string("week"), "maxRequests": .number(500), "maxWindowShare": .number(1)]))
        let open = GatewayWords.apiKeyBody(name: "x", models: "", days: nil, net: "any", period: "day", requests: nil, tokens: nil, share: nil, now: now)
        #expect(open["models"] == nil && open["expires"] == .null && open["network"] == .array([.string("any")]))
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
        hub.enqueue(#"{"extras":[],"existingIds":[],"templates":[]}"#)
        _ = try await c.removeModelExtra(vendor: "zai", id: "glm-5.1")
        let rm = try #require(hub.take())
        #expect(rm.method == "DELETE" && rm.path == "/api/subscriptions/models/extra/zai/glm-5.1")
        hub.enqueue(#"{"keys":[{"last4":"a1b2","status":"working"}]}"#)
        _ = try await c.editProviderKeys("openai", ["index": 0, "retry": true])
        let k = try #require(hub.take())
        #expect(k.method == "PATCH" && k.path == "/api/providers/openai/keys")
    }
}
