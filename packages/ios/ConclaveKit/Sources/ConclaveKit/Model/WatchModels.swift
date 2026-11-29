import Foundation

// Watches (core watches/types.ts; web features/watches): a routine that keeps a site's listings, what each
// run changed (new, gone, price drops), and the items with their price history. Lenient decoders.

public struct WatchCounts: Sendable, Hashable, Decodable {
    public var new = 0
    public var gone = 0
    public var priceDown = 0
    public var priceUp = 0
    public var changed = 0
    public var still = 0

    public init() {}
    private enum K: String, CodingKey { case new, gone, priceDown, priceUp, changed, still }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        new = (try? c.or(.new, 0)) ?? 0
        gone = (try? c.or(.gone, 0)) ?? 0
        priceDown = (try? c.or(.priceDown, 0)) ?? 0
        priceUp = (try? c.or(.priceUp, 0)) ?? 0
        changed = (try? c.or(.changed, 0)) ?? 0
        still = (try? c.or(.still, 0)) ?? 0
    }
}

public struct WatchRun: Sendable, Hashable, Decodable {
    public var at: Int64 = 0
    public var total = 0
    /// "3 new, 1 gone, 1 price drop", or "No change".
    public var words = ""
    public var counts = WatchCounts()

    private enum K: String, CodingKey { case at, total, words, counts }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        at = (try? c.or(.at, Int64(0))) ?? 0
        total = (try? c.or(.total, 0)) ?? 0
        words = (try? c.or(.words, "")) ?? ""
        counts = (try? c.or(.counts, WatchCounts())) ?? WatchCounts()
    }
}

public struct WatchSummary: Sendable, Hashable, Decodable, Identifiable {
    public var routineId = ""
    public var count = 0
    public var newCount = 0
    public var last: WatchRun?
    public var id: String { routineId }

    private enum K: String, CodingKey { case routineId, count, newCount, last }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        routineId = (try? c.or(.routineId, "")) ?? ""
        count = (try? c.or(.count, 0)) ?? 0
        newCount = (try? c.or(.newCount, 0)) ?? 0
        last = try? c.opt(.last)
    }
}

public struct WatchItem: Sendable, Hashable, Decodable, Identifiable {
    public struct Event: Sendable, Hashable, Decodable {
        public var at: Int64 = 0
        /// seen, price, status, gone or back
        public var kind = "seen"
        public var price: Double?
        public var from: Double?
        public var status: String?

        private enum K: String, CodingKey { case at, kind, price, from, status }
        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: K.self)
            at = (try? c.or(.at, Int64(0))) ?? 0
            kind = (try? c.or(.kind, "seen")) ?? "seen"
            price = try? c.opt(.price)
            from = try? c.opt(.from)
            status = try? c.opt(.status)
        }
    }

    public var id: String
    public var title = ""
    public var price: Double?
    public var priceText: String?
    public var location: String?
    public var url: String?
    public var image: String?
    /// available, pending, sold or gone
    public var status = "available"
    public var fields: [String: String] = [:]
    public var present = true
    /// new, still, gone, price_down, price_up or changed
    public var mark = "still"
    public var firstSeen: Int64 = 0
    public var lastSeen: Int64 = 0
    public var history: [Event] = []

    private enum K: String, CodingKey { case id, title, price, priceText, location, url, image, status, fields, present, mark, firstSeen, lastSeen, history }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        id = try c.decode(String.self, forKey: .id)
        title = (try? c.or(.title, "")) ?? ""
        price = try? c.opt(.price)
        priceText = try? c.opt(.priceText)
        location = try? c.opt(.location)
        url = try? c.opt(.url)
        image = try? c.opt(.image)
        status = (try? c.or(.status, "available")) ?? "available"
        fields = (try? c.or(.fields, [String: String]())) ?? [:]
        present = (try? c.or(.present, true)) ?? true
        mark = (try? c.or(.mark, "still")) ?? "still"
        firstSeen = (try? c.or(.firstSeen, Int64(0))) ?? 0
        lastSeen = (try? c.or(.lastSeen, Int64(0))) ?? 0
        history = (try? c.or(.history, [Event]())) ?? []
    }
}

public struct WatchDetail: Sendable, Hashable, Decodable {
    public struct Spec: Sendable, Hashable, Decodable {
        public var url = ""
        public var currency: String?

        public init() {}
        private enum K: String, CodingKey { case url, currency }
        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: K.self)
            url = (try? c.or(.url, "")) ?? ""
            currency = try? c.opt(.currency)
        }
    }

    public var routineId = ""
    public var count = 0
    public var last: WatchRun?
    public var spec = Spec()
    public var items: [WatchItem] = []
    public var runs: [WatchRun] = []

    private enum K: String, CodingKey { case routineId, count, last, spec, items, runs }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        routineId = (try? c.or(.routineId, "")) ?? ""
        count = (try? c.or(.count, 0)) ?? 0
        last = try? c.opt(.last)
        spec = (try? c.or(.spec, Spec())) ?? Spec()
        items = (try? c.or(.items, [WatchItem]())) ?? []
        runs = (try? c.or(.runs, [WatchRun]())) ?? []
    }
}

public enum WatchWords {
    /// The filter chips (web WatchPage): all, new, price changes, still there, gone.
    public static let filters: [(String, String)] = [("all", "All"), ("new", "New"), ("price", "Price changes"), ("still", "Still there"), ("gone", "Gone")]

    public static func matches(_ i: WatchItem, _ f: String) -> Bool {
        switch f {
        case "new": return i.mark == "new"
        case "price": return i.mark == "price_down" || i.mark == "price_up"
        case "still": return i.present && i.mark != "new"
        case "gone": return !i.present
        default: return true
        }
    }

    /// "$6,500", "Free", or nil.
    public static func price(_ v: Double?, text: String?, currency: String?) -> String? {
        if let text, !text.isEmpty { return text }
        guard let v else { return nil }
        return v.formatted(.currency(code: currency ?? "USD").precision(.fractionLength(0)))
    }

    /// The price before the last change, when the item's price moved.
    public static func was(_ i: WatchItem) -> Double? {
        guard i.mark == "price_down" || i.mark == "price_up" else { return nil }
        return i.history.last { $0.kind == "price" }?.from
    }

    /// new, Price down, Price up, Gone (sold), or nil for an item still there.
    public static func markWord(_ i: WatchItem) -> String? {
        if !i.present { return i.status == "sold" ? "Sold" : "Gone" }
        switch i.mark {
        case "new": return "New"
        case "price_down": return "Price down"
        case "price_up": return "Price up"
        case "changed": return "Changed"
        default: return i.status == "pending" ? "Pending" : nil
        }
    }

    /// "24 listed. Last run 2h ago: 3 new, 1 gone."
    public static func line(_ count: Int, _ last: WatchRun?, now: Int64) -> String {
        guard let last else { return "\(count) listed. Not run yet." }
        return "\(count) listed. Last run \(AppWords.ago(last.at, now: now)): \(last.words)"
    }
}

extension ConclaveClient {
    public func watches() async throws -> [WatchSummary] { try await get(["api", "watches"]) }
    public func watch(_ id: String) async throws -> WatchDetail { try await get(["api", "watches", id]) }
    /// An item's photo, through the hub (the site's own address may need the hub's sign-in).
    public func watchImage(_ routineId: String, itemId: String) async throws -> Data {
        try await request("GET", ["api", "watches", routineId, "items", itemId, "image"]).0
    }
}
