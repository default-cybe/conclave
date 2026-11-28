import Foundation

// Settings > Maps (core maps/types.ts MapsSettingsDto; web settings/maps.tsx).

/// GET /api/maps.
public struct MapsSettings: Sendable, Hashable, Decodable {
    public struct Google: Sendable, Hashable, Decodable {
        public var keySet = false
        /// hub, env or own (a member's own key)
        public var keyFrom: String?
    }

    public struct Osm: Sendable, Hashable, Decodable {
        public var email: String?
        public var nominatimUrl = ""
        public var osrmUrl = ""
        public var tileUrl = ""
        public var publicServers = true
    }

    public struct Home: Sendable, Hashable, Decodable {
        public var address = ""
        public var lat = 0.0
        public var lng = 0.0
        public var zone: String?
    }

    public struct Today: Sendable, Hashable, Decodable {
        public var calls = 0
        public var byApi: [String: Int] = [:]
    }

    /// google or osm
    public var provider = "osm"
    /// The provider set in Settings; nil means Google with a key, else OpenStreetMap.
    public var chosen: String?
    public var google = Google()
    public var osm = Osm()
    public var home: Home?
    /// walk, transit, drive or bicycle
    public var mode = "drive"
    /// google or apple
    public var links = "google"
    public var dailyCap = 0
    public var today = Today()
}

public struct MapsTestResult: Sendable, Hashable, Decodable {
    public struct Step: Sendable, Hashable, Decodable {
        public var api = ""
        public var name = ""
        public var ok = false
        public var message = ""
    }

    public var ok = false
    public var steps: [Step] = []
}

public enum MapsWords {
    private static let apiWords = ["places": "places", "routes": "routes", "geocode": "address lookups", "timezone": "time zones", "staticmap": "maps", "nominatim": "searches", "osrm": "routes", "tiles": "tile checks"]

    /// "12 of 300 calls: places 4, routes 6." (web todayWords), the APIs in name order.
    public static func today(_ s: MapsSettings) -> String {
        let parts = s.today.byApi.filter { $0.value > 0 }.sorted { $0.key < $1.key }.map { "\(apiWords[$0.key] ?? $0.key) \($0.value)" }
        return "\(s.today.calls) of \(s.dailyCap) calls" + (parts.isEmpty ? "" : ": " + parts.joined(separator: ", ")) + "."
    }

    /// The key row's line under "Key".
    public static func keyLine(_ s: MapsSettings, member: Bool) -> String {
        guard s.google.keySet else { return member ? "Not set. Maps do not work for you until you add one." : "Not set." }
        switch s.google.keyFrom {
        case "env": return "Set in the hub environment (GOOGLE_MAPS_API_KEY)."
        case "own": return "Set, stored in your account."
        default: return "Set, stored on the hub."
        }
    }
}

extension ConclaveClient {
    public func mapsSettings() async throws -> MapsSettings { try await get(["api", "maps"]) }
    public func setMapsSettings(_ patch: JSONObject) async throws -> MapsSettings { try await send("PATCH", ["api", "maps"], JSONValue.object(patch)) }
    /// nil removes the key.
    public func setMapsKey(_ key: String?) async throws -> MapsSettings {
        try await send("PUT", ["api", "maps", "key"], JSONValue.object(["key": key.map(JSONValue.string) ?? .null]))
    }
    public func testMaps() async throws -> MapsTestResult { try await call("POST", ["api", "maps", "test"]) }
}
