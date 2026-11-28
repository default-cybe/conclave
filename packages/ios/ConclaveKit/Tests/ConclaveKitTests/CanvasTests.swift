import Foundation
import Testing
@testable import ConclaveKit

// Canvas read only: the file list's groups and a graph's phase sections (Android Canvas logic).
struct CanvasTests {
    @Test func filesAndGroups() throws {
        let lib = try JSONDecoder().decode([WorkflowSummary].self, from: Data(#"[{"id":"z-mine","name":"zeta","source":"user"},{"id":"b","name":"review-changes","source":"builtin"},{"id":"a-mine","name":"alpha","source":"project"}]"#.utf8))
        let runs = try JSONDecoder().decode([WorkflowRun].self, from: Data(#"[{"id":"r1","name":"review-changes","status":"running","createdAt":5},{"id":"r2","name":"alpha","status":"failed","createdAt":9}]"#.utf8))
        let f = CanvasWords.files(lib, runs: runs)
        // yours by name, then the library's, then runs newest first
        #expect(f.map(\.title) == ["alpha", "zeta", "review-changes", "alpha", "review-changes"])
        #expect(CanvasWords.groups(f).map(\.0) == ["Your workflows", "Library workflows", "Recent runs"])
        #expect(f[3].failed && f[4].live)
    }

    @Test func sectionsAndPhaseState() throws {
        let g = try JSONDecoder().decode(WorkflowGraph.self, from: Data(#"{"nodes":[{"id":"1","phase":"Read"},{"id":"2","phase":"Read"},{"id":"h","fn":true},{"id":"3","phase":"Review"},{"id":"4","phase":"Read"}]}"#.utf8))
        let s = CanvasWords.sections(g)
        // helpers are no card; a phase that comes back starts a new section
        #expect(s.map(\.0) == ["Read", "Review", "Read"])
        #expect(s[0].1.map(\.id) == ["1", "2"])
        let calls = try JSONDecoder().decode([WorkflowCall].self, from: Data(#"[{"seq":1,"phase":"Read","state":"done"},{"seq":2,"phase":"Review","state":"running"}]"#.utf8))
        #expect(CanvasWords.phaseState("Read", calls: calls) == "done")
        #expect(CanvasWords.phaseState("Review", calls: calls) == "running")
        #expect(CanvasWords.phaseState("Verify", calls: calls) == nil)
    }
}
