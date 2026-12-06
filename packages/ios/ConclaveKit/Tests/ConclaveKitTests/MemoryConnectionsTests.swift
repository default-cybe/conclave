import Foundation
import Testing
@testable import ConclaveKit

// The web's memory words.ts and Notes.tsx tagParts, on iOS.
struct MemoryConnectionsTests {
    @Test func originAndProfileFirst() {
        let bm = MemoryConnection(id: "bm", name: "Basic Memory", type: "basic-memory")
        #expect(MemoryConnectionWords.origin(["imported", "source:bm", "homelab"], connections: [bm]).from == "Basic Memory")
        #expect(MemoryConnectionWords.origin(["imported", "source:bm", "homelab"], connections: [bm]).tags == ["homelab"])
        let goals = MemoryConnectionWords.origin(["goal", "source:@goals", "imported"], connections: [])
        #expect(goals.from == "Goals")
        #expect(goals.tags.isEmpty)
        #expect(MemoryConnectionWords.origin(["codex", "x"], connections: []).from == "Codex memory files")
        #expect(MemoryConnectionWords.origin(["x"], connections: []).from == nil)
        var a = MemoryEntry(id: "a"); a.kind = .fact
        var b = MemoryEntry(id: "b"); b.kind = .profile; b.importance = 0.2
        var c = MemoryEntry(id: "c"); c.kind = .profile; c.importance = 0.9
        #expect(MemoryConnectionWords.ordered([a, b, c]).map(\.id) == ["c", "b", "a"])
    }

    @Test func connectionWordsAndDecode() throws {
        let json = #"[{"id":"m","name":"mem0","type":"mem0","mode":"read","options":{"userId":"kai"},"capabilities":{"search":true,"pull":true},"status":{"state":"backoff","failures":3,"retryAt":5000,"lastError":"401","imported":2}}]"#
        let list = try JSONDecoder().decode([MemoryConnection].self, from: Data(json.utf8))
        let c = list[0]
        #expect(MemoryConnectionWords.whereOf(c) == "api.mem0.ai")
        #expect(MemoryConnectionWords.capabilities(c.capabilities) == "search, import")
        #expect(MemoryConnectionWords.state(c.status, now: 1000).word.hasPrefix("resting"))
        #expect(MemoryConnectionWords.state(c.status, now: 9000).word == "failed")
        #expect(MemoryConnectionWords.mode(c.mode).words == "Search and import only")
        #expect(MemoryConnectionWords.sync(MemorySyncResult(added: 1, updated: 0, removed: 0, unchanged: 4, skipped: 2)) == "1 added, 0 updated, 0 removed, 4 unchanged, 2 skipped")
    }
}
