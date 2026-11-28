import Foundation
import Testing
@testable import ConclaveKit

// The hub settings rows (PATCH /api/config with one nested value; web patchAt and LimitInput).
struct ConfigPathTests {
    @Test func patchNestsAndValueReads() throws {
        #expect(ConfigPath.patch("limits.stuck.minutes", .number(7)) == .object(["limits": .object(["stuck": .object(["minutes": .number(7)])])]))
        #expect(ConfigPath.patch("cache.ttl", .null) == .object(["cache": .object(["ttl": .null])]))
        let c = try JSONDecoder().decode(JSONValue.self, from: Data(#"{"limits":{"stuck":{"minutes":5}},"cache":{"ttl":"1h"}}"#.utf8))
        #expect(ConfigPath.value(c, "limits.stuck.minutes")?.number == 5)
        #expect(ConfigPath.value(c, "cache.ttl")?.string == "1h")
        #expect(ConfigPath.value(c, "limits.nope.x") == nil)
        #expect(ConfigPath.value(nil, "a") == nil)
    }

    @Test func numberBoxRule() {
        #expect(ConfigPath.number("") == 0)
        #expect(ConfigPath.number(" 1,000,000 ") == 1_000_000)
        #expect(ConfigPath.number("2.5") == nil)
        #expect(ConfigPath.number("2.5", fraction: true) == 2.5)
        #expect(ConfigPath.number("-1") == nil)
        #expect(ConfigPath.number("lots") == nil)
    }

    /// Move to Code's PATCH (Android continueAsSession): kind agent, the place, the mode, the kept title.
    @Test func moveToCodePatch() {
        let p = SessionPlacePatch(agent: "coder", device: "local", cwd: "~", kind: .agent, permissionMode: .acceptEdits, title: "Plan")
        #expect(p.json == ["agent": .string("coder"), "device": .string("local"), "cwd": .string("~"), "kind": .string("agent"), "permissionMode": .string("acceptEdits"), "title": .string("Plan")])
        #expect(SessionPlacePatch(agent: "coder").json == ["agent": .string("coder")])
    }

    @Test func permissionRules() {
        #expect(PermissionWords.ruleOK("Bash(git push:*)"))
        #expect(PermissionWords.ruleOK("Read"))
        #expect(PermissionWords.ruleOK("mcp__github"))
        #expect(PermissionWords.ruleOK("mcp__github__create_issue"))
        #expect(!PermissionWords.ruleOK("bash"))
        #expect(!PermissionWords.ruleOK("Bash("))
        #expect(PermissionWords.help("bypass").hasPrefix("Nothing asks"))
        #expect(JSONValue.array([.string("a"), .number(1)]).arrayStrings == ["a"])
    }

    @Test func hubUpdateAndPassword() throws {
        let yes = try JSONDecoder().decode(JSONValue.self, from: Data(#"{"available":true,"latest":{"version":"0.4.112"}}"#.utf8))
        let no = try JSONDecoder().decode(JSONValue.self, from: Data(#"{"available":false,"latest":{"version":"0.4.112"}}"#.utf8))
        #expect(HubUpdateWords.available(yes) == "0.4.112")
        #expect(HubUpdateWords.available(no) == nil)
        #expect(HubUpdateWords.available(nil) == nil)
        #expect(try JSONDecoder().decode(PasswordStatus.self, from: Data(#"{"set":true}"#.utf8)).set)
        // web hiddenList: trimmed, blanks and repeats dropped, order kept
        #expect(HiddenModels.list(" cliproxy/glm-*\n\nopenai/gpt-4o\ncliproxy/glm-* \n") == ["cliproxy/glm-*", "openai/gpt-4o"])
        #expect(HiddenModels.list("") == [])
        // every cap's default sits inside its range, and the keys are the hub's
        #expect(WorkflowCaps.rows.allSatisfy { $0.def >= 1 && $0.def <= $0.max })
        #expect(WorkflowCaps.rows.map(\.key) == ["concurrency", "perProvider", "hubMax", "maxAgents", "autoApproveTokens"])
    }

    @Test func remoteWords() throws {
        let s = try JSONDecoder().decode(RemoteStatus.self, from: Data(#"{"mode":"quick","state":"on","url":"https://a.trycloudflare.com","addresses":[{"url":"https://a.trycloudflare.com","kind":"quick","label":"Cloudflare"}],"lan":{"on":true,"listening":true}}"#.utf8))
        #expect(RemoteWords.state(s) == "On. Phones and computers reach the hub at https://a.trycloudflare.com.")
        #expect(s.lan.on && s.addresses.count == 1)
        #expect(RemoteWords.label("custom") == "My own URL")
        #expect(RemoteWords.urlOK("https://madx.tail4e2a.ts.net") && !RemoteWords.urlOK("madx") && !RemoteWords.urlOK("ftp://x.y"))
    }

    @Test func configReadsInsideTheWrapper() async throws {
        let hub = MockHub()
        let c = hub.client()
        hub.enqueue(#"{"config":{"limits":{"maxSteps":250}},"user":{},"secrets":{}}"#)
        let cfg = try await c.hubConfig()
        #expect(ConfigPath.value(cfg, "limits.maxSteps")?.number == 250)
        hub.enqueue(#"{"ok":true}"#)
        _ = hub.take()
        try await c.patchConfig(ConfigPath.patch("limits.maxSteps", .number(300)))
        let r = try #require(hub.take())
        #expect(r.method == "PATCH" && r.path == "/api/config")
        #expect(r.json == .object(["limits": .object(["maxSteps": .number(300)])]))
    }
}
