import Foundation

// Maps cards in a chat (web features/maps/words.ts, core maps/words.ts, Android MapsCards.kt):
// the card a maps tool result carries in meta.maps, and its words.

public struct PlaceCard: Sendable, Hashable, Codable, Identifiable {
    public var id: String
    public var name: String
    public var address: String?
    public var lat: Double
    public var lng: Double
    public var rating: Double?
    public var ratings: Int?
    public var openNow: Bool?
    public var price: Int?
    public var mapsUrl: String
    public var directionsUrl: String
    public var distanceMeters: Double?
}

public struct RouteEnd: Sendable, Hashable, Codable {
    public var label: String
    public var lat: Double
    public var lng: Double
}

public struct RouteCard: Sendable, Hashable, Codable {
    public var id: String
    public var from: RouteEnd
    public var to: RouteEnd
    /// walk, transit, drive or bicycle
    public var mode: String
    public var asked: String?
    public var durationSec: Double
    public var trafficSec: Double?
    public var distanceMeters: Double
    public var departText: String
    public var arriveText: String
    public var leaveByText: String?
    public var arriveLocal: String?
    public var summary: String?
    public var note: String?
    public var directionsUrl: String
}

public struct MapImageCard: Sendable, Hashable, Codable {
    public var id: String
    public var width: Double
    public var height: Double
    public var alt: String
}

/// ToolResultMeta.maps: places, a route or a map picture.
public struct MapsCard: Sendable, Hashable, Codable {
    /// places, route or map
    public var kind: String
    /// google or apple: which app the links open
    public var links: String?
    public var places: [PlaceCard]?
    public var route: RouteCard?
    public var image: MapImageCard?
    public var attribution: String?
}

extension ConclaveClient {
    /// A map card's picture (GET /api/maps/image/:id): a PNG from Google or an SVG from OpenStreetMap tiles.
    public func mapImage(_ id: String) async throws -> (Data, String?) {
        let (data, res) = try await request("GET", ["api", "maps", "image", id])
        return (data, res.value(forHTTPHeaderField: "Content-Type"))
    }

    /// Today's calendar events with a place and when to leave home for them (GET /api/maps/leave-by).
    public func leaveBy() async throws -> LeaveBy { try await get(["api", "maps", "leave-by"]) }
}

/// GET /api/maps/leave-by (core maps/types.ts LeaveByDto). No items without a calendar, a home or such events.
public struct LeaveBy: Sendable, Hashable, Decodable {
    public struct Item: Sendable, Hashable, Decodable {
        public var title = ""
        public var start: Int64 = 0
        public var startText = ""
        public var location = ""
        public var mode = "transit"
        public var durationSec: Double?
        /// "17:40".
        public var leaveByText: String?
        /// Why there is no time: the place was not found, the cap, no route.
        public var error: String?
    }
    public var items: [Item] = []
    /// Why there are no items when events with places exist.
    public var reason: String?

    /// "Leave for Dentist at 18:00, 24 min by transit" (web maps/LeaveBy.tsx leaveWords).
    public static func words(_ i: Item) -> String {
        guard i.leaveByText != nil else { return "\(i.title) at \(i.startText): no travel time. \(i.error ?? "")".trimmingCharacters(in: .whitespaces) }
        return "Leave for \(i.title) at \(i.startText), \(Maps.duration(i.durationSec ?? 0)) \(Maps.modeBy[i.mode] ?? i.mode)"
    }
}

public enum Maps {
    public static let tools: Set<String> = ["PlaceSearch", "PlaceDetails", "Directions", "MapImage"]

    public static func isTool(_ name: String) -> Bool { tools.contains(name) }

    /// The card a result carries, when it is one the app can draw (web mapsCardOf).
    public static func card(_ result: ToolResultBlock?) -> MapsCard? {
        guard let r = result, !r.isError, let v = r.meta?["maps"],
              let data = try? JSONEncoder().encode(v),
              let c = try? JSONDecoder().decode(MapsCard.self, from: data) else { return nil }
        switch c.kind {
        case "places": return c.places?.isEmpty == false ? c : nil
        case "route": return c.route != nil ? c : nil
        case "map": return c.image != nil ? c : nil
        default: return nil
        }
    }

    /// "Open in Google Maps".
    public static func openWords(_ c: MapsCard) -> String { "Open in \(c.links == "apple" ? "Apple Maps" : "Google Maps")" }

    /// "4 min", "1 h", "1 h 5 min". Under a minute is "1 min".
    public static func duration(_ sec: Double) -> String {
        let min = max(1, Int((sec / 60).rounded()))
        if min < 60 { return "\(min) min" }
        let h = min / 60, m = min % 60
        return m > 0 ? "\(h) h \(m) min" : "\(h) h"
    }

    /// "850 m", "5.1 km", "120 km".
    public static func distance(_ m: Double) -> String {
        if m < 950 { return "\(max(10, Int((m / 10).rounded()) * 10)) m" }
        let km = m / 1000
        if km >= 20 { return "\(Int(km.rounded())) km" }
        let s = String(format: "%.1f", km)
        return (s.hasSuffix(".0") ? String(s.dropLast(2)) : s) + " km"
    }

    static let modeBy = ["walk": "on foot", "transit": "by transit", "drive": "by car", "bicycle": "by bicycle"]

    /// A fact on a place's line, with its tone.
    public struct Fact: Sendable, Hashable {
        public var text: String
        /// ok (open now), dim (closed now) or nil
        public var tone: String?
    }

    /// "4.6 stars (1,203)", "Open now", "$$": what Google knows. OpenStreetMap places have none.
    public static func facts(_ p: PlaceCard) -> [Fact] {
        var out: [Fact] = []
        if let r = p.rating {
            let n = p.ratings.map { " (\($0.formatted(.number.grouping(.automatic).locale(Locale(identifier: "en_US")))))" } ?? ""
            out.append(Fact(text: String(format: "%.1f stars", r) + n))
        }
        if let o = p.openNow { out.append(o ? Fact(text: "Open now", tone: "ok") : Fact(text: "Closed now", tone: "dim")) }
        if let pr = p.price { out.append(Fact(text: pr <= 0 ? "Free" : String(repeating: "$", count: min(4, pr)))) }
        return out
    }

    /// "24 min by transit".
    public static func headline(_ r: RouteCard) -> String { "\(duration(r.durationSec)) \(modeBy[r.mode] ?? r.mode)" }

    /// "Leave by 17:36, arrive 18:00", or "Leaving 17:12, arriving 17:36".
    public static func times(_ r: RouteCard) -> String {
        if let l = r.leaveByText { return "Leave by \(l), arrive \(r.arriveText)" }
        return "Leaving \(r.departText), arriving \(r.arriveText)" + (r.arriveLocal.map { " (\($0))" } ?? "")
    }

    /// "Home to Café Linde, 5.1 km".
    public static func where_(_ r: RouteCard) -> String { "\(r.from.label) to \(r.to.label), \(distance(r.distanceMeters))" }

    /// The lines taken, traffic, what the provider could not do.
    public static func extra(_ r: RouteCard) -> String {
        var bits: [String] = []
        if let s = r.summary, !s.isEmpty { bits.append(s.hasPrefix("via ") ? "V\(s.dropFirst())." : "\(s).") }
        if let t = r.trafficSec, t > 0 { bits.append("Traffic adds \(duration(t)).") }
        if let n = r.note, !n.isEmpty { bits.append(n) }
        return bits.joined(separator: " ")
    }

    /// The line of a maps call: "Found 3 places for coffee", "Directions to Café Linde", "Drew a map".
    public static func line(_ name: String, _ input: JSONObject, _ c: MapsCard?) -> String {
        let q = input["query"]?.string ?? input["type"]?.string?.replacingOccurrences(of: "_", with: " ") ?? ""
        let forQ = q.isEmpty ? "" : " for \(q)"
        switch name {
        case "PlaceSearch":
            let n = c?.kind == "places" ? c?.places?.count ?? 0 : 0
            return n > 0 ? "Found \(n == 1 ? "1 place" : "\(n) places")\(forQ)" : "No places found\(forQ)"
        case "PlaceDetails":
            return c?.places?.first.map { "Looked up \($0.name)" } ?? "Looked up a place"
        case "Directions":
            return c?.route.map { "Directions to \($0.to.label)" } ?? "Directions"
        default:
            return "Drew a map"
        }
    }

    /// What a failed call says: "Map failed", "Directions failed", "Place search failed".
    public static func failed(_ name: String) -> String {
        name == "MapImage" ? "Map failed" : name == "Directions" ? "Directions failed" : "Place search failed"
    }

    /// What runs now: "Searching places", "Getting directions".
    public static func working(_ name: String) -> String {
        switch name {
        case "PlaceSearch": "Searching places"
        case "PlaceDetails": "Looking up a place"
        case "Directions": "Getting directions"
        default: "Drawing a map"
        }
    }
}
