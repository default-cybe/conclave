import Foundation
import Testing
@testable import ConclaveKit

// A Map node's details (web map/Drawer.tsx, model.ts) and the iPad map's places.
struct MapDetailTests {
    @Test func decodesTheFullNode() throws {
        let s = try JSONDecoder().decode(MapSnapshot.self, from: Data(#"""
        {"at":5000000,"hub":{"name":"conclave"},"groups":[{"id":"p1","kind":"project","name":"conclave","device":"local"}],"devices":[],
         "nodes":[{"id":"ses_ab12","kind":"session","title":"Fix login","state":"running","device":"local","group":"p1","startedAt":1000000,"lastActivityAt":4990000,
           "tools":[{"name":"Edit","target":"auth.ts","startedAt":4000000,"durationMs":1200,"error":true}],"usage":{"inputTokens":1200,"outputTokens":300,"cacheReadTokens":0,"cacheWriteTokens":0,"costUsd":0.04},
           "tokensPerMin":12.5,"rate":3.2,"stuckSince":4640000,"folded":{"done":12,"failed":1,"usage":{"inputTokens":0,"outputTokens":0,"cacheReadTokens":0,"cacheWriteTokens":0,"costUsd":0.5},"nodes":[{"id":"x","title":"Scan","state":"failed"}]}}]}
        """#.utf8))
        let n = try #require(s.nodes.first)
        #expect(s.hubName == "conclave" && s.at == 5_000_000 && n.group == "p1" && n.tools.first?.error == true && n.tokensPerMin == 12.5)
        #expect(MapWords.folded(n.folded) == "12 agents done, 1 failed")
        #expect(MapWords.stuck(n, now: 5_000_000) == "No progress 6m")
        #expect(MapWords.shortId(n.id) == "ab12" && MapWords.shortId("wf:run_9xyz1") == "xyz1")
        #expect(MapWords.when(n, at: 5_000_000) == "for 1h 6m" && MapWords.lastActivity(n, at: 5_000_000) == "just now")
        #expect(MapWords.now(n) == "Writing" && MapWords.canStop(n))
    }

    @Test func placesNeverShareARow() {
        var s = MapSnapshot(
            nodes: [
                MapNode(id: "a", title: "Fix login redirect after passkey sign in", state: "running"),
                MapNode(id: "a1", kind: "subagent", title: "Explore", state: "running", parentId: "a"),
                MapNode(id: "a2", kind: "subagent", title: "Review", parentId: "a"),
                MapNode(id: "b", kind: "chat", title: "Plan"),
                MapNode(id: "c", title: "Backup", state: "waiting", device: "d1"),
            ],
            groups: [MapGroup(id: "p", kind: "project", name: "conclave"), MapGroup(id: "chats", kind: "chats", name: "Chats")])
        s.nodes[0].group = "p"
        s.nodes[3].group = "chats"
        let p = MapLayout.places(s)
        #expect(p.count == 9)
        #expect(p.first { $0.id == "hub" }?.state == "waiting")
        let leaves = p.filter(\.leaf)
        for side in [1, -1] {
            let ys = leaves.filter { $0.side == side }.map(\.y)
            #expect(Set(ys).count == ys.count)
        }
        let a = p.first { $0.id == "a" }!, a1 = p.first { $0.id == "a1" }!, a2 = p.first { $0.id == "a2" }!
        #expect(a.y == (a1.y + a2.y) / 2 && a1.x == a.x + Double(a.side) * MapLayout.column)
        #expect(a.title == "Fix login redirect after" && p.first { $0.id == "g:p" }?.meta == "1 agent, 1 running")
        #expect(p.first { $0.id == "d:d1" }?.parent == "hub")
        let narrow = MapLayout.places(s, oneSide: true)
        #expect(narrow.count == 9 && narrow.allSatisfy { $0.x >= 0 && $0.side >= 0 })
        let ys = narrow.filter(\.leaf).map(\.y)
        #expect(Set(ys).count == ys.count)
    }

    @Test func streamsFollowTheFlow() {
        var a = MapNode(id: "a", title: "Fix", state: "running")
        a.rate = 12
        var a1 = MapNode(id: "a1", kind: "subagent", title: "Explore", state: "running", parentId: "a")
        a1.rate = 3
        let p = MapLayout.places(MapSnapshot(nodes: [a, a1, MapNode(id: "b", title: "Old")]))
        #expect(p.first { $0.id == "a" }?.flow == 15 && p.first { $0.id == "a1" }?.flow == 3)
        #expect(MapWords.streamDots(flow: 15, state: "running") == 7 && MapWords.streamDots(flow: 99, state: "running") == 8)
        #expect(MapWords.streamDots(flow: 0, state: "waiting") == 1 && MapWords.streamDots(flow: 9, state: "idle") == 0)
    }

    @Test func labelDropsNoiseLikeTheWeb() {
        let path = MapNode(id: "a", title: "conclave - fix the flaky upload test in /home/k/src/web/upload.ts (again)")
        #expect(MapWords.label(path, group: "conclave") == "Fix the flaky upload test")
        let prompt = MapNode(id: "b", kind: "chat", title: "so can you check why ses_ab12cd34ef fails?")
        #expect(MapWords.label(prompt) == "Check why fails")
        #expect(MapWords.label(MapNode(id: "c", kind: "chat", title: "New chat"), device: "laptop") == "Chat on laptop")
        #expect(MapWords.label(MapNode(id: "d", kind: "agent", title: "nightly / summarize-notes")) == "Summarize notes")
        var sec = MapNode(id: "e", title: "")
        sec.agent = "security-review"
        #expect(MapWords.modeWord(sec) == "Security review" && MapWords.label(sec, device: "hub") == "Security review chat on hub")
    }

    @Test func conflictsDecodeAndNameTheOther() throws {
        let s = try Wire.decoder().decode(MapSnapshot.self, from: Data(#"""
        {"at":1,"nodes":[{"id":"a","kind":"session","title":"Fix login","state":"running","device":"local","startedAt":1},
         {"id":"b","kind":"session","title":"Review auth","state":"running","device":"local","startedAt":1}],
         "conflicts":[{"a":"a","b":"b","file":"src/auth.ts","since":1}]}
        """#.utf8))
        #expect(s.conflicts == [MapConflict(a: "a", b: "b", file: "src/auth.ts")])
        #expect(MapWords.conflicts(s, "b") == ["Both change src/auth.ts with Fix login"])
        #expect(MapWords.conflicts(s, "x").isEmpty)
    }
}
