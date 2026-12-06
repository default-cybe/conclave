import Foundation
import Testing
@testable import ConclaveKit

// The Map's rows by computer and the memory map's links (Android MapModel and MemoryMaps).
struct MapTests {
    @Test func replayClock() {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "UTC")!
        let now: Int64 = 1_764_590_400_000 // 2025-12-01 12:00 UTC
        #expect(MapWords.clock(now - 3_300_000, now: now, calendar: cal) == "11:05")
        #expect(MapWords.clock(now - 13 * 3_600_000 - 1_200_000, now: now, calendar: cal) == "Yesterday 22:40")
    }

    @Test func byDeviceAndLines() throws {
        let s = try JSONDecoder().decode(MapSnapshot.self, from: Data(#"""
        {"devices":[{"id":"local","name":"hub"},{"id":"d1","name":"Alpha"}],
         "nodes":[{"id":"a","state":"idle","device":"local","startedAt":5},
                  {"id":"b","state":"running","device":"local","tool":{"name":"Running","target":"ls"}},
                  {"id":"c","state":"waiting","device":"d1"},
                  {"id":"b1","state":"running","device":"local","parentId":"b"}]}
        """#.utf8))
        let g = MapWords.byDevice(s)
        // the hub first; live work first; subagents are not rows
        #expect(g.map(\.1) == ["hub", "Alpha"])
        #expect(g[0].2.map(\.id) == ["b", "a"])
        #expect(MapWords.line(g[0].2[0]) == "Running ls")
        #expect(MapWords.line(g[1].2[0]) == "Waiting on you")
        #expect(MapWords.children(s, of: "b") == 1)
    }

    // Android MemoryGraphModel buildTree: areas Other last, then by size; links grouped by label
    @Test func memoryTree() throws {
        let g = try JSONDecoder().decode(MemoryGraph.self, from: Data(#"""
        {"nodes":[{"id":"a","area":"People","degree":3},{"id":"b","area":"Work","degree":1},{"id":"c","degree":0},
                  {"id":"d","area":"Work","degree":2},{"id":"e","area":"Work","degree":2}],
         "edges":[[0,1,0],[0,3,0],[0,4,1],[1,3,1]],"labels":["works on","knows"]}
        """#.utf8))
        let areas = g.areas()
        #expect(areas.map(\.name) == ["Work", "People", "Other"])
        #expect(areas[0].items == [3, 4, 1])
        let groups = g.linkGroups(0)
        #expect(groups.map(\.label) == ["works on", "knows"])
        #expect(groups[0].items == [3, 1])
    }

    // Android ImportWords: a project's line, a batch's line, the cost line
    @Test func importWords() throws {
        let g = try JSONDecoder().decode(ImportGroup.self, from: Data(#"{"key":"k","name":"conclave","sources":["claude-code","codex","gemini-cli"],"sessions":38,"imported":12}"#.utf8))
        #expect(ImportWords.group(g) == "38 chats, 12 imported, Claude Code, Codex and Gemini CLI")
        let b = try JSONDecoder().decode(ImportBatch.self, from: Data(#"{"id":"b","status":"importing","total":40,"imported":10,"updated":1,"skipped":1,"failed":0}"#.utf8))
        #expect(ImportWords.batch(b).0 == "Importing, 12 of 40." && ImportWords.running(b))
        let e = try JSONDecoder().decode(ImportEstimate.self, from: Data(#"{"sessions":36,"options":[{"model":"x/free","costUsd":0,"free":true,"usable":true}],"model":"x/free"}"#.utf8))
        #expect(ImportWords.cost(e, mode: "chats") == "36 chats. Copying costs nothing.")
        #expect(ImportWords.cost(e, mode: "learn").hasPrefix("36 chats. Free on your plan with"))
    }

    @Test func graphLinks() throws {
        let g = try JSONDecoder().decode(MemoryGraph.self, from: Data(#"{"nodes":[{"id":"a"},{"id":"b"},{"id":"c"}],"edges":[[0,1,0],[1,1,0],[0,9,0],[2,0]],"labels":["about"]}"#.utf8))
        // a self-link and one to a missing node are dropped
        #expect(g.links.count == 2)
        #expect(g.neighbours(0).map(\.0.id) == ["b", "c"])
        #expect(g.neighbours(0).first?.1 == "about")
        #expect(g.ringAngles().count == 3)
    }
}
