import Foundation
import Testing
@testable import ConclaveKit

// web settings/workflows.tsx, workflows/RunLimits.tsx and words.ts waitStrip; extensions Tools, Marketplace and hooks model
struct WorkflowLimitsTests {
    @Test func limitValueMatchesTheWeb() {
        let conc = WorkflowLimits.rows[0], hub = WorkflowLimits.rows[2]
        #expect(WorkflowLimits.limitValue(conc, "") == .clear)
        #expect(WorkflowLimits.limitValue(hub, "") == .invalid)
        #expect(WorkflowLimits.limitValue(conc, "12") == .value(12))
        #expect(WorkflowLimits.limitValue(conc, "0") == .invalid)
        #expect(WorkflowLimits.limitValue(conc, "1001") == .invalid)
        #expect(WorkflowLimits.limitValue(hub, "1.5") == .invalid)
    }

    @Test func waitStripGroupsByRoute() {
        let w = [RunWait(seq: 1, route: "a", label: "Claude plans", ahead: 0, pauseMs: 39_200), RunWait(seq: 2, route: "a", label: "Claude plans", ahead: 1), RunWait(seq: 3, route: "b", label: "GPT plans", ahead: 0)]
        #expect(WorkflowLimits.waitStrip(w) == ["2 waiting on Claude plans, backing off 40 s", "1 waiting on GPT plans"])
        #expect(WorkflowLimits.waitStrip(nil).isEmpty)
    }

    @Test func familiesAndPatches() {
        let f = WorkflowLimits.familyOrder(["zai", "nope", "openai"])
        #expect(f.prefix(3).map(\.id) == ["zai", "openai", "anthropic"])
        #expect(f.count == 8)
        #expect(WorkflowLimits.moveFamily(["a", "b", "c"], from: 2, to: 0) == ["c", "a", "b"])
        #expect(WorkflowLimits.overflowPatch(true, hub: true)["overflow"] == .null)
        #expect(WorkflowLimits.overflowPatch(false, hub: true)["overflow"] == .bool(false))
        #expect(WorkflowLimits.priorityPatch("normal")["priority"] == .null)
        #expect(WorkflowLimits.secs(800) == "800 ms")
        #expect(WorkflowLimits.secs(4200) == "4 s")
    }

    @Test func migrationLine() {
        #expect(WorkflowLimits.migrationLine(nil) == nil)
        #expect(WorkflowLimits.migrationLine(["concurrency": 8, "hubMax": 16]) == "Limits are adaptive now. Your old caps of 8 agents at once per run and 16 on the hub were the old maximums, so they were cleared: no per-run cap and up to 128 live agents. Undo puts them back.")
    }

    @Test func routesDecodeFractionalTimes() throws {
        let json = #"{"routes":[{"key":"k","label":"Claude plans","limit":6,"ceiling":16,"inFlight":5,"queued":3,"p50Ms":4200.6,"state":"ok","rateLimitsHour":1,"overflowsHour":2}],"liveAgents":7,"hubMax":128,"migration":{"prev":{"hubMax":16}}}"#
        let r = try JSONDecoder().decode(WorkflowRoutes.self, from: Data(json.utf8))
        #expect(r.routes.first?.p50Ms == 4201)
        // a migration without done still keeps its old caps
        #expect(r.migration.prev == ["hubMax": 16])
    }

    // server routes-workflows.ts GET /api/workflows/routes: host from core limits/host.ts, migration from limits/migrate.ts
    @Test func routesDecodeHostAndMigration() throws {
        let json = #"{"adaptive":false,"routes":[],"host":{"load1":3.4,"cores":2,"memAvailable":2469606195.2,"memTotal":8589934592,"rss":1,"at":1,"commands":{"running":3,"waiting":1,"cap":4},"admission":{"waiting":2,"busy":true}},"liveAgents":27,"hubMax":128,"migration":{"done":true,"prev":{"concurrency":8}}}"#
        let r = try JSONDecoder().decode(WorkflowRoutes.self, from: Data(json.utf8))
        #expect(r.adaptive == false)
        #expect(r.host?.commands.cap == 4)
        #expect(r.host?.admission.busy == true)
        #expect(r.migration.prev == ["concurrency": 8])
        let none = try JSONDecoder().decode(WorkflowRoutes.self, from: Data(#"{"routes":[],"host":null,"migration":{"done":true}}"#.utf8))
        #expect(none.host == nil)
        #expect(none.migration.done && none.migration.prev == nil)
    }

    @Test func toolWords() throws {
        let perms: JSONValue = .object(["allow": .array([.string("Bash"), .string("Read")]), "deny": .array([.string("Edit")])])
        let moved = ExtensionToolWords.moveRule(perms, tool: "Bash", to: "deny")
        #expect(moved["allow"] == .array([.string("Read")]))
        #expect(moved["deny"] == .array([.string("Edit"), .string("Bash")]))
        #expect(moved["ask"] == .array([]))
        #expect(ExtensionToolWords.moveRule(perms, tool: "Bash", to: nil)["deny"] == .array([.string("Edit")]))
        #expect(ExtensionToolWords.marketplaceSourceError("anthropics/skills") == nil)
        #expect(ExtensionToolWords.marketplaceSourceError("~/mkt") == nil)
        #expect(ExtensionToolWords.marketplaceSourceError("skills") != nil)
        #expect(ExtensionToolWords.marketplaceErrorHint("fatal: Repository not found").hasPrefix("The repo does not exist"))
        #expect(ExtensionToolWords.runDuration(84) == "84ms")
        #expect(ExtensionToolWords.runDuration(1430) == "1.4s")
        #expect(ExtensionToolWords.runDuration(125_000) == "2m 5s")
        #expect(ExtensionToolWords.checkError(tool: "Foo", "unknown tool Foo") == "Foo is not a tool on this hub. Pick one from the list.")
        #expect(ExtensionToolWords.sentence("Changes files") == "Changes files.")
    }

    @Test func toolsGroupAndHookRuns() throws {
        let tools = try JSONDecoder().decode([ToolDetail].self, from: Data(#"[{"name":"mcp__linear__x","kind":"mcp","group":"linear","server":"linear"},{"name":"Bash","source":"builtin","group":"shell"},{"name":"Read","group":"file","agents":[{"name":"a","visible":true},{"name":"b","visible":false}]}]"#.utf8))
        #expect(ExtensionToolWords.groups(tools).map(\.id) == ["file", "shell", "linear"])
        #expect(ExtensionToolWords.groups(tools).last?.mcp == true)
        #expect(ExtensionToolWords.agentsWord(tools[2], single: nil) == "1 of 2 agents")
        #expect(ExtensionToolWords.agentsWord(tools[2], single: "b") == "b cannot")
        let ev = try JSONDecoder().decode(HookEvent.self, from: Data(#"{"event":"PreToolUse","groups":[{"source":"plugin","plugin":"p","hooks":[{"type":"command","command":"/x/run.sh","args":["--fast"],"plugin":"p","pluginRoot":"/x"}]}],"last":[{"at":1,"sessionId":"test","event":"PreToolUse","type":"command","label":"/x/run.sh --fast","plugin":"p","durationMs":12.4,"result":"block","exitCode":2},{"at":2,"sessionId":"s","event":"PreToolUse","type":"command","label":"other","durationMs":3,"result":"noop"}]}"#.utf8))
        let h = try #require(ev.groups.first?.hooks.first)
        #expect(ExtensionToolWords.runLabel(h) == "/x/run.sh --fast")
        #expect(ExtensionToolWords.runsFor(ev.last, h).count == 1)
        #expect(ExtensionToolWords.pluginRoots([ev]) == ["p": "/x"])
        #expect(ExtensionToolWords.withPluginRoot("/x/run.sh", "/x") == "${CLAUDE_PLUGIN_ROOT}/run.sh")
        #expect(ExtensionToolWords.lastRunLine(ev.last[0], now: 60_001) == "blocked, exit 2, 12ms, 1m ago")
        #expect(ExtensionToolWords.recentRuns(1) == "1 recent run")
    }

    // #563 review: Undo moves back only the changed tool, on the rules as they are now
    @Test func undoKeepsRulesAddedSince() {
        let before: JSONValue = .object(["allow": .array([.string("Bash")])])
        let was = ExtensionToolWords.ruleList(before, tool: "Bash")
        #expect(was == "allow")
        #expect(ExtensionToolWords.ruleList(before, tool: "Edit") == nil)
        // Bash moved to deny here, then Read denied elsewhere
        let now: JSONValue = .object(["allow": .array([]), "deny": .array([.string("Bash"), .string("Read")])])
        let back = ExtensionToolWords.moveRule(now, tool: "Bash", to: was)
        #expect(back["allow"] == .array([.string("Bash")]))
        #expect(back["deny"] == .array([.string("Read")]))
    }

    // #563 review: Last runs shows the web's duration, not whole seconds
    @Test func lastRunsTime() throws {
        let runs = try JSONDecoder().decode([HookRun].self, from: Data(#"[{"durationMs":1430},{"durationMs":30000,"timedOut":true}]"#.utf8))
        #expect(ExtensionToolWords.runTime(runs[0]) == "1.4s")
        #expect(ExtensionToolWords.runTime(runs[1]) == "timed out")
    }

    // #563 review: before the hub mode is read, a flip is sent as is, never as "follow the hub"
    @Test func overflowPatchBeforeHubRead() {
        #expect(WorkflowLimits.overflowPatch(true, hub: nil)["overflow"] == .bool(true))
        #expect(WorkflowLimits.overflowPatch(false, hub: nil)["overflow"] == .bool(false))
        #expect(WorkflowLimits.overflowPatch(false, hub: false)["overflow"] == .null)
    }
}
