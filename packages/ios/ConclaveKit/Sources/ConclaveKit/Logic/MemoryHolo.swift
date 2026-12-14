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
    /// Timeline: time runs along x and areas are lanes round the axis (web holo-model 'timeline').
    public var timeline = false
    /// Timeline: month starts along the axis, x and label ("Mar 26", or the year in January).
    public var ticks: [(x: Double, label: String)] = []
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

    /// Timeline: the axis length, as the web's SPAN.
    public static let span = 1800.0

    /// A small stable hash in [0, 1) (web holo-model hash).
    static func hash(_ i: Int, _ s: Int) -> Double {
        var x = Int32(truncatingIfNeeded: i &* 374_761_393 &+ s &* 668_265_263)
        x = (x ^ Int32(bitPattern: UInt32(bitPattern: x) >> 13)) &* 1_274_126_177
        return Double(UInt32(bitPattern: x ^ Int32(bitPattern: UInt32(bitPattern: x) >> 16))) / 4_294_967_296
    }

    /// Timeline x of a time: half its place in the span, half its rank among the dated items (web timeX).
    public static func timeX(_ times: [Int64], _ t: Int64) -> Double {
        guard let lo = times.first, let hi = times.last else { return 0 }
        let rank = times.firstIndex { $0 >= t } ?? times.count
        let lin = hi > lo ? Double(t - lo) / Double(hi - lo) : 0.5
        let r = times.count > 1 ? Double(rank) / Double(times.count - 1) : 0.5
        return -span / 2 + (0.5 * min(1, max(0, lin)) + 0.5 * min(1, r)) * span
    }

    /// Month starts after `lo` and before `hi`: "Mar 26", or the year on January (web monthTicks).
    public static func monthTicks(_ lo: Int64, _ hi: Int64, calendar: Calendar = .current) -> [(t: Int64, label: String)] {
        guard hi > lo else { return [] }
        let start = calendar.dateInterval(of: .month, for: Date(timeIntervalSince1970: Double(lo) / 1000))?.start ?? Date()
        let months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
        var out: [(t: Int64, label: String)] = []
        var d = calendar.date(byAdding: .month, value: 1, to: start) ?? start
        while Int64(d.timeIntervalSince1970 * 1000) < hi, out.count < 240 {
            let c = calendar.dateComponents([.year, .month], from: d)
            let y = c.year ?? 0, m = (c.month ?? 1) - 1
            out.append((t: Int64(d.timeIntervalSince1970 * 1000), label: m == 0 ? String(y) : "\(months[m]) \(String(y).suffix(2))"))
            d = calendar.date(byAdding: .month, value: 1, to: d) ?? d.addingTimeInterval(86400 * 31)
        }
        return out
    }

    /// Timeline (web holo-model 'timeline'): time along x, oldest left; undated items wait just before
    /// the start. Each area a lane at its own angle round the axis; hubs ride close to it.
    public static func timeline(_ g: MemoryGraph) -> HoloLayout {
        let areas = g.areas()
        let times = g.nodes.compactMap(\.at).filter { $0 > 0 }.sorted()
        let ring = 210.0, tau = 2 * Double.pi
        let lanes = max(1, areas.count)
        var pos = [HoloPoint](repeating: HoloPoint(0, 0, 0), count: g.nodes.count)
        var out: [(name: String, center: HoloPoint, radius: Double)] = []
        for (k, a) in areas.enumerated() {
            let lane = Double(k) / Double(lanes) * tau
            for i in a.items {
                let n = g.nodes[i]
                let t = n.at ?? 0
                let x = t > 0 ? timeX(times, t) : -span / 2 - 70 - hash(i, 3) * 40
                let rho = 40 + (ring - 40) * hash(i, 1).squareRoot() / (1 + 0.12 * log2(1 + Double(n.degree)))
                let th = lane + (hash(i, 2) - 0.5) * (tau / Double(lanes)) * 0.8
                pos[i] = HoloPoint(x, cos(th) * rho, sin(th) * rho)
            }
            // lane names at the oldest end, where a flight along history starts
            out.append((name: a.name, center: HoloPoint(-span / 2 - 40, cos(lane) * (ring + 40), sin(lane) * (ring + 40)), radius: 0))
        }
        let ticks = monthTicks(times.first ?? 0, times.last ?? 0).map { (x: timeX(times, $0.t), label: $0.label) }
        return HoloLayout(pos: pos, areas: out, extent: span / 2 + 120, timeline: true, ticks: ticks)
    }

    /// A link as points: straight inside an area, bent through the core (Timeline: the time spine) between areas.
    public static func link(_ h: HoloLayout, _ g: MemoryGraph, _ a: Int, _ b: Int, steps: Int = 8) -> [HoloPoint] {
        let p = h.pos[a], q = h.pos[b]
        if g.nodes[a].area == g.nodes[b].area { return [p, q] }
        let mid = h.timeline ? HoloPoint((p.x + q.x) / 2, 0, 0) : (p + q) * 0.5 * 0.25
        return (0...steps).map { s in
            let t = Double(s) / Double(steps)
            let u = 1 - t
            return p * (u * u) + mid * (2 * u * t) + q * (t * t)
        }
    }
}
