import Foundation

// Memory map time and 3D (web memory/TimeScrubber.tsx, MemoryMap.tsx span/existed, holo-model.ts
// Clusters). Time: items changed after the handle step back, the right end is everything. 3D: each
// area a ball on a golden spiral around the core, an item's height its recency in the area, the most
// linked nearest the ball's middle; links across areas bend through the core.

extension MemoryGraph {
    /// The first and last dates of dated items; nil when fewer than two distinct dates.
    public var timeSpan: (lo: Int64, hi: Int64)? {
        let ts = nodes.compactMap(\.at)
        guard let lo = ts.min(), let hi = ts.max(), hi > lo else { return nil }
        return (lo, hi)
    }

    /// True when item `i` was written after `cut` (undated items always count as there).
    public func isAfter(_ i: Int, _ cut: Int64?) -> Bool {
        guard let cut, let t = nodes[i].at else { return false }
        return t > cut
    }

    /// Items there on `cut`; every item when cut is nil.
    public func existed(_ cut: Int64?) -> Int { nodes.indices.filter { !isAfter($0, cut) }.count }
}

public enum MemoryTimeWords {
    /// A handle within 1% of the right end means everything (nil).
    public static func settle(_ t: Int64, lo: Int64, hi: Int64) -> Int64? { Double(hi - t) < Double(hi - lo) * 0.01 ? nil : t }

    /// "Up to Mar 4, 2026" or "Everything".
    public static func label(_ cut: Int64?) -> String {
        guard let cut else { return "Everything" }
        return "Up to " + Date(timeIntervalSince1970: Double(cut) / 1000).formatted(.dateTime.month(.abbreviated).day().year())
    }
}

public struct HoloPoint: Sendable, Hashable {
    public var x: Double
    public var y: Double
    public var z: Double
    public init(_ x: Double, _ y: Double, _ z: Double) { self.x = x; self.y = y; self.z = z }
    static func + (a: HoloPoint, b: HoloPoint) -> HoloPoint { HoloPoint(a.x + b.x, a.y + b.y, a.z + b.z) }
    static func * (a: HoloPoint, k: Double) -> HoloPoint { HoloPoint(a.x * k, a.y * k, a.z * k) }
    public var length: Double { (x * x + y * y + z * z).squareRoot() }
}

public struct HoloLayout: Sendable {
    /// Per node index.
    public var pos: [HoloPoint]
    /// Per area: where its label hangs, and its ball's radius.
    public var areas: [(name: String, center: HoloPoint, radius: Double)]
    /// Radius of a sphere that holds everything.
    public var extent: Double
}

public enum MemoryHolo {
    static let gold = Double.pi * (3 - 5.0.squareRoot())
    /// The core's radius, as the web's CORE_R.
    public static let core = 60.0

    /// Unit vector k of n on a golden spiral (top to bottom).
    static func spiral(_ k: Int, _ n: Int) -> HoloPoint {
        let y = n <= 1 ? 0 : 1 - 2 * (Double(k) + 0.5) / Double(n)
        let r = max(0, 1 - y * y).squareRoot()
        let a = gold * Double(k)
        return HoloPoint(r * cos(a), y, r * sin(a))
    }

    public static func layout(_ g: MemoryGraph) -> HoloLayout {
        let areas = g.areas()
        var pos = [HoloPoint](repeating: HoloPoint(0, 0, 0), count: g.nodes.count)
        var out: [(String, HoloPoint, Double)] = []
        // areas written more recently sit higher: order by newest item first
        let newest = { (items: [Int]) in items.compactMap { g.nodes[$0].at }.max() ?? 0 }
        let order = areas.sorted { newest($0.items) > newest($1.items) }
        let biggest = Double(order.map(\.items.count).max() ?? 1)
        let shell = core * 3.2 + 14 * biggest.squareRoot()
        for (k, a) in order.enumerated() {
            let ball = 18 + 9 * Double(a.items.count).squareRoot()
            let c = spiral(k, order.count) * (order.count == 1 ? 0 : shell)
            // newest highest inside the ball; undated lowest
            let byTime = a.items.sorted { (g.nodes[$0].at ?? 0) > (g.nodes[$1].at ?? 0) }
            let maxDeg = Double(a.items.map { g.nodes[$0].degree }.max() ?? 1)
            for (j, i) in byTime.enumerated() {
                let d = spiral(j, byTime.count)
                // the most linked sit nearest the middle
                let pull = 0.45 + 0.55 * (1 - Double(g.nodes[i].degree) / max(1, maxDeg))
                pos[i] = c + d * (ball * pull)
            }
            out.append((a.name, c, ball))
        }
        let extent = (pos.map(\.length).max() ?? core) + 20
        return HoloLayout(pos: pos, areas: out.map { (name: $0.0, center: $0.1, radius: $0.2) }, extent: max(extent, core * 2))
    }

    /// A link as points: straight inside an area, bent through the core between areas.
    public static func link(_ h: HoloLayout, _ g: MemoryGraph, _ a: Int, _ b: Int, steps: Int = 8) -> [HoloPoint] {
        let p = h.pos[a], q = h.pos[b]
        if g.nodes[a].area == g.nodes[b].area { return [p, q] }
        let mid = (p + q) * 0.5 * 0.25
        return (0...steps).map { s in
            let t = Double(s) / Double(steps)
            let u = 1 - t
            return p * (u * u) + mid * (2 * u * t) + q * (t * t)
        }
    }
}
