import Foundation
import Testing
@testable import ConclaveKit

// The memory map's time scrubber and 3D layout (web TimeScrubber.tsx, holo-model.ts).
struct MemoryHoloTests {
    let g: MemoryGraph = try! JSONDecoder().decode(MemoryGraph.self, from: Data(#"{"nodes":[{"id":"a","area":"Work","degree":3,"at":1000},{"id":"b","area":"Work","degree":1,"at":5000},{"id":"c","area":"Home","degree":1,"at":9000},{"id":"d","area":"Home"}],"edges":[[0,1,0],[0,2,0]],"labels":["about"]}"#.utf8))

    @Test func timeCut() {
        #expect(g.timeSpan?.lo == 1000)
        #expect(g.timeSpan?.hi == 9000)
        #expect(g.existed(nil) == 4)
        #expect(g.existed(5000) == 3)
        #expect(g.isAfter(2, 5000))
        #expect(!g.isAfter(3, 0))
        #expect(MemoryTimeWords.settle(8990, lo: 1000, hi: 9000) == nil)
        #expect(MemoryTimeWords.settle(4000, lo: 1000, hi: 9000) == 4000)
        #expect(MemoryTimeWords.label(nil) == "Everything")
        #expect(MemoryTimeWords.label(1_764_000_000_000).hasPrefix("Up to "))
    }

    @Test func clustersLayout() {
        let h = MemoryHolo.layout(g)
        #expect(h.pos.count == 4)
        #expect(h.areas.map(\.name).sorted() == ["Home", "Work"])
        // every item inside its area's ball, and everything inside the extent
        for (i, n) in g.nodes.enumerated() {
            let a = h.areas.first { $0.name == n.area }!
            let d = HoloPoint(h.pos[i].x - a.center.x, h.pos[i].y - a.center.y, h.pos[i].z - a.center.z).length
            #expect(d <= a.radius + 0.001)
            #expect(h.pos[i].length < h.extent)
        }
        #expect(MemoryHolo.link(h, g, 0, 1).count == 2)
        let bent = MemoryHolo.link(h, g, 0, 2)
        #expect(bent.count == 9)
        #expect(bent.first == h.pos[0])
        #expect(bent.last == h.pos[2])
    }
}
